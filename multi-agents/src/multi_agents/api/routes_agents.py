"""FastAPI routes for Agent Identity & Role CRUD, cloning, and YAML/JSON import/export."""

from __future__ import annotations

import json
import re
from typing import Any, Literal

import yaml
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel

from multi_agents.container import AppContainer
from multi_agents.models import AgentProfile, utc_now_iso

router = APIRouter()


class ImportAgentsRequest(BaseModel):
    format: Literal["yaml", "json"] = "yaml"
    content: str


class CloneAgentRequest(BaseModel):
    new_id: str | None = None
    new_name: str | None = None


def _get_container(request: Request) -> AppContainer:
    return request.app.state.container


@router.get("")
def list_agents(request: Request) -> list[dict[str, Any]]:
    c = _get_container(request)
    return [a.model_dump() for a in c.store.list_agents()]


@router.get("/export/yaml")
def export_agents_yaml(request: Request) -> PlainTextResponse:
    c = _get_container(request)
    payload = {"agents": [a.model_dump() for a in c.store.list_agents()]}
    text = yaml.safe_dump(payload, allow_unicode=True, sort_keys=False)
    return PlainTextResponse(text, media_type="text/yaml; charset=utf-8")


@router.get("/export/json")
def export_agents_json(request: Request) -> PlainTextResponse:
    c = _get_container(request)
    payload = {"agents": [a.model_dump() for a in c.store.list_agents()]}
    text = json.dumps(payload, ensure_ascii=False, indent=2)
    return PlainTextResponse(text, media_type="application/json; charset=utf-8")


@router.post("/import")
def import_agents(req: ImportAgentsRequest, request: Request) -> dict[str, Any]:
    c = _get_container(request)
    try:
        parsed = yaml.safe_load(req.content) if req.format == "yaml" else json.loads(req.content)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Parse error: {exc}") from exc

    raw_list = parsed.get("agents", []) if isinstance(parsed, dict) else parsed
    if not isinstance(raw_list, list):
        raise HTTPException(status_code=400, detail="Expected an 'agents' list or top-level array.")

    imported: list[str] = []
    for item in raw_list:
        agent = AgentProfile.model_validate(item)
        c.store.upsert_agent(agent)
        imported.append(agent.id)
    return {"imported_count": len(imported), "agent_ids": imported}


@router.post("/reset-defaults")
def reset_default_agents(request: Request) -> dict[str, Any]:
    c = _get_container(request)
    seeded = c.seed_default_agents(overwrite=True)
    return {"reset_count": len(seeded), "agent_ids": [a.id for a in seeded]}


@router.get("/{agent_id}")
def get_agent(agent_id: str, request: Request) -> dict[str, Any]:
    c = _get_container(request)
    agent = c.store.get_agent(agent_id)
    if agent is None:
        raise HTTPException(status_code=404, detail=f"Agent '{agent_id}' not found.")
    return agent.model_dump()


@router.post("")
def create_agent(agent: AgentProfile, request: Request) -> dict[str, Any]:
    c = _get_container(request)
    agent.id = re.sub(r"[^a-zA-Z0-9_\-]", "_", agent.id.strip().lower())
    if not agent.id:
        raise HTTPException(status_code=400, detail="Invalid agent id")
    agent.is_builtin = False
    saved = c.store.upsert_agent(agent)
    return saved.model_dump()


@router.put("/{agent_id}")
def update_agent(agent_id: str, agent: AgentProfile, request: Request) -> dict[str, Any]:
    c = _get_container(request)
    agent.id = agent_id
    saved = c.store.upsert_agent(agent)
    return saved.model_dump()


@router.post("/{agent_id}/clone")
def clone_agent(agent_id: str, req: CloneAgentRequest, request: Request) -> dict[str, Any]:
    c = _get_container(request)
    source = c.store.get_agent(agent_id)
    if source is None:
        raise HTTPException(status_code=404, detail=f"Agent '{agent_id}' not found.")

    base_id = req.new_id or f"{agent_id}_copy"
    new_id_clean = re.sub(r"[^a-zA-Z0-9_\-]", "_", base_id.strip().lower())
    counter = 2
    candidate = new_id_clean
    while c.store.get_agent(candidate) is not None:
        candidate = f"{new_id_clean}_{counter}"
        counter += 1

    cloned = source.model_copy(
        update={
            "id": candidate,
            "name": req.new_name or f"{source.name} (副本)",
            "is_builtin": False,
            "created_at": utc_now_iso(),
            "updated_at": utc_now_iso(),
        }
    )
    c.store.upsert_agent(cloned)
    return cloned.model_dump()


@router.delete("/{agent_id}")
def delete_agent(agent_id: str, request: Request) -> dict[str, Any]:
    c = _get_container(request)
    deleted = c.store.delete_agent(agent_id)
    if not deleted:
        raise HTTPException(status_code=404, detail=f"Agent '{agent_id}' not found.")
    return {"deleted": True, "agent_id": agent_id}
