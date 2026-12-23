"""FastAPI routes for one-click local Apple Silicon MLX (Qwen3.5 4B / 9B) lifecycle management."""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from multi_agents.container import AppContainer

router = APIRouter()


class StartMLXRequest(BaseModel):
    variant: Literal["4b", "9b"] = "4b"
    backend: Literal["optiq", "mlx-lm"] = "optiq"
    port: int | None = None
    thinking: bool = False
    mtp: bool = True


class StopMLXRequest(BaseModel):
    variant: Literal["4b", "9b"]


def _get_container(request: Request) -> AppContainer:
    return request.app.state.container


@router.get("/status")
def mlx_status(request: Request) -> dict[str, Any]:
    c = _get_container(request)
    return {"models": c.mlx_manager.list_status()}


@router.post("/start")
def mlx_start(req: StartMLXRequest, request: Request) -> dict[str, Any]:
    c = _get_container(request)
    try:
        return c.mlx_manager.start(
            req.variant,
            backend=req.backend,
            port=req.port,
            thinking=req.thinking,
            mtp=req.mtp,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"{type(exc).__name__}: {exc}") from exc


@router.post("/stop")
def mlx_stop(req: StopMLXRequest, request: Request) -> dict[str, Any]:
    c = _get_container(request)
    return c.mlx_manager.stop(req.variant)


@router.get("/logs/{variant}")
def mlx_logs(variant: Literal["4b", "9b"], request: Request) -> dict[str, Any]:
    c = _get_container(request)
    return {"variant": variant, "logs": c.mlx_manager.read_logs(variant, max_lines=80)}
