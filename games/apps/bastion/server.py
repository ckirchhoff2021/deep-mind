"""AETHER BASTION 3D FastAPI 子应用（战局存读档 + 排行榜 API）。"""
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
SAVES_FILE = DATA_DIR / "bastion_saves.json"
SCORES_FILE = DATA_DIR / "bastion_scores.json"

app = FastAPI(title="AETHER BASTION 3D · Hex Strategy & Roguelite TD")

SEED_SCORES: list[dict[str, Any]] = [
    {"id": "b_1", "commander": "VALKYRIE", "score": 48200, "wave": 15, "difficulty": "hard", "victory": True, "relics": 14, "created_at": "2026-12-22T12:00:00Z"},
    {"id": "b_2", "commander": "HEX-LORD", "score": 36900, "wave": 15, "difficulty": "standard", "victory": True, "relics": 14, "created_at": "2026-12-23T16:15:00Z"},
    {"id": "b_3", "commander": "PRISM-9", "score": 21450, "wave": 11, "difficulty": "standard", "victory": False, "relics": 10, "created_at": "2026-12-24T09:30:00Z"},
]


class SaveCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=60)
    seed: int
    wave: int = Field(..., ge=1, le=999)
    difficulty: str = Field(default="standard", pattern="^(standard|hard|endless)$")
    score: int = Field(default=0, ge=0)
    snapshot: dict[str, Any]


class ScoreCreate(BaseModel):
    commander: str = Field(default="COMMANDER", min_length=1, max_length=20)
    score: int = Field(..., ge=0, le=99_999_999)
    wave: int = Field(..., ge=1, le=999)
    difficulty: str = Field(default="standard", pattern="^(standard|hard|endless)$")
    victory: bool = False
    relics: int = Field(default=0, ge=0, le=999)


def _read_json(path: Path, fallback: list[dict[str, Any]]) -> list[dict[str, Any]]:
    if not path.exists():
        return list(fallback)
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else list(fallback)
    except Exception:
        return list(fallback)


def _write_json(path: Path, data: list[dict[str, Any]]) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


@app.get("/api/health")
def health():
    return {"ok": True, "studio": "bastion"}


@app.get("/api/saves")
def list_saves():
    saves = _read_json(SAVES_FILE, [])
    return {"saves": saves}


@app.post("/api/saves")
def create_save(body: SaveCreate):
    saves = _read_json(SAVES_FILE, [])
    entry = {
        "id": f"save_{uuid.uuid4().hex[:8]}",
        "name": body.name.strip(),
        "seed": body.seed,
        "wave": body.wave,
        "difficulty": body.difficulty,
        "score": body.score,
        "snapshot": body.snapshot,
        "saved_at": datetime.now(timezone.utc).isoformat(),
    }
    saves.insert(0, entry)
    _write_json(SAVES_FILE, saves[:15])
    return {"ok": True, "save": entry}


@app.delete("/api/saves/{save_id}")
def delete_save(save_id: str):
    saves = _read_json(SAVES_FILE, [])
    filtered = [s for s in saves if s.get("id") != save_id]
    if len(filtered) == len(saves):
        raise HTTPException(status_code=404, detail="Save not found")
    _write_json(SAVES_FILE, filtered)
    return {"ok": True}


@app.get("/api/leaderboard")
def get_leaderboard():
    scores = _read_json(SCORES_FILE, SEED_SCORES)
    scores.sort(key=lambda s: s.get("score", 0), reverse=True)
    return {"scores": scores[:15]}


@app.post("/api/leaderboard")
def submit_score(body: ScoreCreate):
    scores = _read_json(SCORES_FILE, SEED_SCORES)
    entry = {
        "id": f"bs_{uuid.uuid4().hex[:8]}",
        "commander": body.commander.strip().upper()[:16] or "COMMANDER",
        "score": body.score,
        "wave": body.wave,
        "difficulty": body.difficulty,
        "victory": body.victory,
        "relics": body.relics,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    scores.append(entry)
    scores.sort(key=lambda s: s.get("score", 0), reverse=True)
    _write_json(SCORES_FILE, scores[:40])
    rank = next((i + 1 for i, s in enumerate(scores) if s["id"] == entry["id"]), len(scores))
    return {"ok": True, "entry": entry, "rank": rank}


@app.get("/")
def index():
    return FileResponse(STATIC_DIR / "index.html")


app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="bastion_static")
