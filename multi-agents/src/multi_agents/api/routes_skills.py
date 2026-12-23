"""FastAPI routes for Public Skill Library, External Support Libraries, and External Tool Approval."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import HTMLResponse, PlainTextResponse
from pydantic import BaseModel

from multi_agents.container import AppContainer
from multi_agents.models import (
    CreateExternalSourceRequest,
    CreateKnowledgeBaseRequest,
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
    c.sync_capabilities_catalog()
    return {"refreshed": True, "skills_count": len(skills)}


@router.post("/skills")
def create_skill(req: CreateSkillRequest, request: Request) -> dict[str, Any]:
    c = _get_container(request)
    try:
        created = c.skill_registry.create_local_skill(req)
        c.sync_capabilities_catalog()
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
    c.sync_capabilities_catalog()
    return updated.model_dump()


# -- Unified Capabilities Catalog --
@router.get("/catalog")
def get_capabilities_catalog(request: Request) -> dict[str, Any]:
    c = _get_container(request)
    data = c.sync_capabilities_catalog()
    return {
        "catalog_file": str(c.catalog_mgr.catalog_path),
        **data,
    }


@router.get("/catalog/yaml")
def get_capabilities_catalog_yaml(request: Request) -> PlainTextResponse:
    c = _get_container(request)
    c.sync_capabilities_catalog()
    text = c.catalog_mgr.catalog_path.read_text(encoding="utf-8")
    return PlainTextResponse(text, media_type="text/yaml; charset=utf-8")


# -- External Knowledge Bases (e.g. deep-research) --
@router.get("/knowledge")
def list_knowledge_bases(request: Request) -> dict[str, Any]:
    c = _get_container(request)
    return {
        "knowledge_bases": [kb.model_dump() for kb in c.kb_manager.list_kbs()],
        "docs": [d.model_dump() for d in c.kb_manager.list_docs()],
    }


@router.post("/knowledge")
def add_knowledge_base(req: CreateKnowledgeBaseRequest, request: Request) -> dict[str, Any]:
    c = _get_container(request)
    kb = c.kb_manager.add_kb(req)
    c.sync_capabilities_catalog()
    return kb.model_dump()


@router.post("/knowledge/refresh")
def refresh_knowledge_bases(request: Request) -> dict[str, Any]:
    c = _get_container(request)
    docs = c.kb_manager.refresh()
    c.sync_capabilities_catalog()
    return {"refreshed": True, "docs_count": len(docs)}


@router.patch("/knowledge/{kb_id}")
def toggle_knowledge_base(kb_id: str, req: ToggleSourceRequest, request: Request) -> dict[str, Any]:
    c = _get_container(request)
    updated = c.kb_manager.toggle_kb(kb_id, req.enabled)
    if updated is None:
        raise HTTPException(status_code=404, detail=f"Knowledge base '{kb_id}' not found.")
    c.sync_capabilities_catalog()
    return updated.model_dump()


@router.delete("/knowledge/{kb_id}")
def delete_knowledge_base(kb_id: str, request: Request) -> dict[str, Any]:
    c = _get_container(request)
    try:
        deleted = c.kb_manager.delete_kb(kb_id)
        if not deleted:
            raise HTTPException(status_code=404, detail=f"Knowledge base '{kb_id}' not found.")
        c.sync_capabilities_catalog()
        return {"deleted": True, "kb_id": kb_id}
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc


@router.get("/knowledge/search")
def search_knowledge_bases(
    request: Request,
    q: str = Query(..., min_length=1),
    kb_id: str | None = Query(default=None),
    top_k: int = Query(default=6, ge=1, le=15),
) -> list[dict[str, Any]]:
    c = _get_container(request)
    return c.kb_manager.search(q, kb_id=kb_id, top_k=top_k)


@router.get("/knowledge/doc")
def read_knowledge_doc(
    request: Request,
    kb_id: str = Query(...),
    rel_path: str = Query(...),
    offset: int = Query(default=0, ge=0),
    max_chars: int = Query(default=12000, ge=500, le=24000),
) -> dict[str, Any]:
    c = _get_container(request)
    try:
        return c.kb_manager.read_doc(kb_id, rel_path, offset=offset, max_chars=max_chars)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc


@router.get("/knowledge/raw")
def read_knowledge_raw(
    request: Request,
    kb_id: str = Query(...),
    rel_path: str = Query(...),
):
    c = _get_container(request)
    try:
        path = c.kb_manager.get_raw_doc_path(kb_id, rel_path)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    raw = path.read_text(encoding="utf-8", errors="replace")
    if path.suffix.lower() in {".html", ".htm"}:
        return HTMLResponse(content=raw)
    return PlainTextResponse(content=raw, media_type="text/plain; charset=utf-8")
