"""云野纪 · WINDVALE FastAPI 子应用（冒险存档 API + 静态资源）。"""
from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

APP_DIR = Path(__file__).resolve().parent
STATIC_DIR = APP_DIR / "static"
DATA_DIR = APP_DIR.parents[1] / "data"
SAVES_FILE = DATA_DIR / "windvale_saves.json"

app = FastAPI(title="云野纪 · WINDVALE — Low-poly Open World Adventure")


class SaveCreate(BaseModel):
    name: str = Field(default="冒险者", min_length=1, max_length=24)
    shrines: list[str] = Field(default_factory=list)
    motes: int = Field(default=0, ge=0, le=9999)
    hp: int = Field(default=100, ge=0, le=999)
    playtime: int = Field(default=0, ge=0, le=999_999)
    beacon: bool = False
    snapshot: dict[str, Any] = Field(default_factory=dict)


def _read_saves() -> list[dict[str, Any]]:
    if not SAVES_FILE.exists():
        return []
    try:
        data = json.loads(SAVES_FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except Exception:
        return []


def _write_saves(data: list[dict[str, Any]]) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    SAVES_FILE.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


@app.get("/api/health")
def health():
    return {"ok": True, "studio": "windvale"}


@app.get("/api/saves")
def list_saves():
    return {"saves": _read_saves()}


@app.post("/api/saves")
def create_save(body: SaveCreate):
    saves = _read_saves()
    entry = {
        "id": f"wv_{uuid.uuid4().hex[:8]}",
        "name": body.name.strip()[:24] or "冒险者",
        "shrines": body.shrines[:16],
        "motes": body.motes,
        "hp": body.hp,
        "playtime": body.playtime,
        "beacon": body.beacon,
        "snapshot": body.snapshot,
        "saved_at": datetime.now(timezone.utc).isoformat(),
    }
    saves.insert(0, entry)
    _write_saves(saves[:10])
    return {"ok": True, "save": entry}


@app.delete("/api/saves/{save_id}")
def delete_save(save_id: str):
    saves = _read_saves()
    filtered = [s for s in saves if s.get("id") != save_id]
    if len(filtered) == len(saves):
        raise HTTPException(status_code=404, detail="Save not found")
    _write_saves(filtered)
    return {"ok": True}


@app.get("/")
def index():
    return FileResponse(STATIC_DIR / "index.html")


app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="windvale_static")
