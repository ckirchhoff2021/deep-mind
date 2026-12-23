"""FastAPI routes for Public Skill Library, External Support Libraries, and External Tool Approval."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel

from multi_agents.container import AppContainer
from multi_agents.models import (
    CreateExternalSourceRequest,
    CreateSkillRequest,
    ToolApprovalStatus,
    UpdateSkillRequest,
)
from multi_agents.skills.tool_loader import BUILTIN_TOOL_METADATA

router = APIRouter()


class ToggleSourceRequest(BaseModel):
    enabled: bool


class UpdateToolStatusRequest(BaseModel):
    status: ToolApprovalStatus


def _get_container(request: Request) -> AppContainer:
    return request.app.state.container


# -- Public Skill Library --
@router.get("/skills")
def list_skills(
    request: Request,
    query: str | None = Query(default=None),
    source_id: str | None = Query(default=None),
    tag: str | None = Query(default=None),
) -> list[dict[str, Any]]:
    c = _get_container(request)
    return [
        s.model_dump()
        for s in c.skill_registry.list_skills(query=query, source_id=source_id, tag=tag)
    ]


@router.post("/skills/refresh")
def refresh_skills(request: Request) -> dict[str, Any]:
    c = _get_container(request)
    skills = c.skill_registry.refresh()
    return {"refreshed": True, "skills_count": len(skills)}


@router.post("/skills")
def create_skill(req: CreateSkillRequest, request: Request) -> dict[str, Any]:
    c = _get_container(request)
    try:
        created = c.skill_registry.create_local_skill(req)
        return created.model_dump()
    except FileExistsError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/skills/file")
def read_skill_file(
    request: Request,
    skill_id: str = Query(...),
    rel_path: str = Query(default="SKILL.md"),
) -> dict[str, Any]:
    c = _get_container(request)
    try:
        content = c.skill_registry.read_skill_content(skill_id, rel_path)
        return {"skill_id": skill_id, "rel_path": rel_path, "content": content}
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc


@router.put("/skills/content")
def update_skill_content(
    req: UpdateSkillRequest,
    request: Request,
    skill_id: str = Query(...),
) -> dict[str, Any]:
    c = _get_container(request)
    try:
        updated = c.skill_registry.update_local_skill(skill_id, req.content)
        return updated.model_dump()
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc


@router.delete("/skills/item")
def delete_skill(request: Request, skill_id: str = Query(...)) -> dict[str, Any]:
    c = _get_container(request)
    try:
        deleted = c.skill_registry.delete_local_skill(skill_id)
        if not deleted:
            raise HTTPException(status_code=404, detail=f"Skill '{skill_id}' not found.")
        return {"deleted": True, "skill_id": skill_id}
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc


# -- External Support Libraries --
@router.get("/sources")
def list_sources(request: Request) -> list[dict[str, Any]]:
    c = _get_container(request)
    return [s.model_dump() for s in c.external_source_mgr.list_sources()]


@router.post("/sources")
def add_source(req: CreateExternalSourceRequest, request: Request) -> dict[str, Any]:
    c = _get_container(request)
    source = c.external_source_mgr.add_source(req)
    return source.model_dump()


@router.post("/sources/{source_id}/sync")
def sync_source(source_id: str, request: Request) -> dict[str, Any]:
    c = _get_container(request)
    try:
        source = c.external_source_mgr.sync_source(source_id)
        return source.model_dump()
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.patch("/sources/{source_id}")
def toggle_source(source_id: str, req: ToggleSourceRequest, request: Request) -> dict[str, Any]:
    c = _get_container(request)
    updated = c.external_source_mgr.toggle_source(source_id, req.enabled)
    if updated is None:
        raise HTTPException(status_code=404, detail=f"Source '{source_id}' not found.")
    return updated.model_dump()


@router.delete("/sources/{source_id}")
def delete_source(source_id: str, request: Request) -> dict[str, Any]:
    c = _get_container(request)
    try:
        deleted = c.external_source_mgr.delete_source(source_id)
        if not deleted:
            raise HTTPException(status_code=404, detail=f"Source '{source_id}' not found.")
        return {"deleted": True, "source_id": source_id}
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc


# -- Tool Catalog & External Tool Approval Gate --
@router.get("/tools/catalog")
def tools_catalog(request: Request) -> dict[str, Any]:
    c = _get_container(request)
    return {
        "builtin_tools": BUILTIN_TOOL_METADATA,
        "external_tools": [t.model_dump() for t in c.external_source_mgr.list_external_tools()],
    }


@router.post("/tools/external/status")
def set_external_tool_status(
    req: UpdateToolStatusRequest,
    request: Request,
    tool_id: str = Query(...),
) -> dict[str, Any]:
    c = _get_container(request)
    updated = c.external_source_mgr.set_tool_status(tool_id, req.status)
    if updated is None:
        raise HTTPException(status_code=404, detail=f"External tool '{tool_id}' not found.")
    return updated.model_dump()
