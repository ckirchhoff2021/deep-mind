"""FastAPI routes for Multi-Agent Sessions, SSE live streaming, HITL interjection, and exports."""

from __future__ import annotations

import asyncio
import json
from typing import Any, AsyncGenerator

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import JSONResponse, PlainTextResponse, StreamingResponse

from multi_agents.container import AppContainer
from multi_agents.models import (
    CreateSessionRequest,
    HumanInterjectRequest,
    SessionDetail,
    SessionRecord,
)
from multi_agents.persistence.base import render_session_markdown
from multi_agents.sandbox.board import SharedBoard

router = APIRouter()


def _get_container(request: Request) -> AppContainer:
    return request.app.state.container


def _sse_line(payload: dict[str, Any]) -> str:
    return f"data: {json.dumps(payload, ensure_ascii=False, default=str)}\n\n"


@router.get("")
def list_sessions(request: Request) -> list[dict[str, Any]]:
    c = _get_container(request)
    return [s.model_dump() for s in c.store.list_sessions()]


@router.post("")
async def create_session(req: CreateSessionRequest, request: Request) -> dict[str, Any]:
    c = _get_container(request)
    agent_ids = req.agent_ids
    if not agent_ids:
        agent_ids = [a.id for a in c.store.list_agents()[:4]]
    title = (req.title or req.goal.strip().splitlines()[0][:60]).strip()
    session = SessionRecord(
        title=title or "未命名多 Agent 讨论",
        goal=req.goal,
        mode=req.mode,
        default_runtime=req.default_runtime,
        agent_ids=agent_ids,
        agent_runtime_overrides=req.agent_runtime_overrides,
        max_rounds=req.max_rounds,
        max_tool_steps=req.max_tool_steps,
    )
    c.store.create_session(session)
    if req.auto_start:
        c.orchestrator.start_session_background(session.id)
    return session.model_dump()


@router.get("/{session_id}")
def get_session_detail(session_id: str, request: Request) -> dict[str, Any]:
    c = _get_container(request)
    session = c.store.get_session(session_id)
    if session is None:
        raise HTTPException(status_code=404, detail=f"Session '{session_id}' not found.")

    messages = c.store.list_messages(session_id)
    verifications = c.store.list_verifications(session_id)
    board = SharedBoard(c.store.session_dir(session_id))
    agent_map = c.orchestrator.get_session_agent_map(session)
    participants = [
        agent_map[aid] for aid in session.agent_ids if aid in agent_map
    ]
    sandboxes = c.sandbox_mgr.inspect_session_sandboxes(session_id, participants)

    detail = SessionDetail(
        session=session,
        messages=messages,
        verifications=verifications,
        board_files=board.list_entries(),
        sandboxes=sandboxes,
    )
    return detail.model_dump()


@router.post("/{session_id}/start")
async def start_session(session_id: str, request: Request) -> dict[str, Any]:
    c = _get_container(request)
    session = c.store.get_session(session_id)
    if session is None:
        raise HTTPException(status_code=404, detail=f"Session '{session_id}' not found.")
    c.orchestrator.start_session_background(session_id)
    return {"started": True, "session_id": session_id}


@router.post("/{session_id}/stop")
async def stop_session(session_id: str, request: Request) -> dict[str, Any]:
    c = _get_container(request)
    session = await c.orchestrator.stop_session(session_id)
    if session is None:
        raise HTTPException(status_code=404, detail=f"Session '{session_id}' not found.")
    return session.model_dump()


@router.post("/{session_id}/interject")
async def interject(
    session_id: str, req: HumanInterjectRequest, request: Request
) -> dict[str, Any]:
    c = _get_container(request)
    try:
        msg = await c.orchestrator.interject_human(session_id, req)
        return msg.model_dump()
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.delete("/{session_id}")
async def delete_session(session_id: str, request: Request) -> dict[str, Any]:
    c = _get_container(request)
    await c.orchestrator.stop_session(session_id)
    deleted = c.store.delete_session(session_id)
    if not deleted:
        raise HTTPException(status_code=404, detail=f"Session '{session_id}' not found.")
    return {"deleted": True, "session_id": session_id}


@router.get("/{session_id}/stream")
async def stream_session(session_id: str, request: Request) -> StreamingResponse:
    c = _get_container(request)
    session = c.store.get_session(session_id)
    if session is None:
        raise HTTPException(status_code=404, detail=f"Session '{session_id}' not found.")

    queue = c.orchestrator.subscribe(session_id)

    async def event_generator() -> AsyncGenerator[str, None]:
        try:
            yield _sse_line(
                {
                    "type": "connected",
                    "session_id": session_id,
                    "status": session.status,
                }
            )
            while True:
                if await request.is_disconnected():
                    break
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield _sse_line(event)
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            c.orchestrator.unsubscribe(session_id, queue)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.get("/{session_id}/board/{kind}/{name}")
def read_board_entry(session_id: str, kind: str, name: str, request: Request) -> dict[str, Any]:
    c = _get_container(request)
    if c.store.get_session(session_id) is None:
        raise HTTPException(status_code=404, detail=f"Session '{session_id}' not found.")
    board = SharedBoard(c.store.session_dir(session_id))
    try:
        content = board.read_artifact_text(name) if kind == "artifact" else board.read_note(name)
        return {"kind": kind, "name": name, "content": content}
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/{session_id}/sandboxes/{agent_id}/file")
def read_sandbox_file(
    session_id: str,
    agent_id: str,
    request: Request,
    rel_path: str = Query(...),
) -> dict[str, Any]:
    c = _get_container(request)
    agent = c.store.get_agent(agent_id)
    if agent is None:
        raise HTTPException(status_code=404, detail=f"Agent '{agent_id}' not found.")
    sandbox = c.sandbox_mgr.get_sandbox(session_id, agent)
    try:
        content = sandbox.read_file(rel_path)
        return {"agent_id": agent_id, "rel_path": rel_path, "content": content}
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc


@router.get("/{session_id}/export/markdown")
def export_session_markdown(session_id: str, request: Request) -> PlainTextResponse:
    c = _get_container(request)
    session = c.store.get_session(session_id)
    if session is None:
        raise HTTPException(status_code=404, detail=f"Session '{session_id}' not found.")
    md = render_session_markdown(
        session,
        c.store.list_messages(session_id),
        c.store.list_verifications(session_id),
    )
    return PlainTextResponse(md, media_type="text/markdown; charset=utf-8")


@router.get("/{session_id}/export/json")
def export_session_json(session_id: str, request: Request) -> JSONResponse:
    c = _get_container(request)
    payload = c.store.export_session_snapshot(session_id)
    if payload is None:
        raise HTTPException(status_code=404, detail=f"Session '{session_id}' not found.")
    return JSONResponse(payload)
