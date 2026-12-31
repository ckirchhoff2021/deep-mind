"""CYBER PINBALL 3D FastAPI 子应用（弹球机本地排行榜 API）。"""
from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

APP_DIR = Path(__file__).resolve().parent
STATIC_DIR = APP_DIR / "static"
DATA_DIR = APP_DIR.parents[1] / "data"
SCORES_FILE = DATA_DIR / "pinball_scores.json"

app = FastAPI(title="CYBER PINBALL 3D · Neon Arcade Table")

SEED_SCORES: list[dict[str, Any]] = [
    {"id": "p_1", "player": "ARCADE-X", "score": 68400, "multiballs": 3, "theme": "cyber", "created_at": "2026-12-21T10:00:00Z"},
    {"id": "p_2", "player": "NEON-KID", "score": 45250, "multiballs": 2, "theme": "sakura", "created_at": "2026-12-22T15:20:00Z"},
    {"id": "p_3", "player": "MAGMA-7", "score": 31900, "multiballs": 1, "theme": "magma", "created_at": "2026-12-23T19:40:00Z"},
]


class PinballScore(BaseModel):
    player: str = Field(default="PLAYER", min_length=1, max_length=18)
    score: int = Field(..., ge=0, le=99_999_999)
    multiballs: int = Field(default=0, ge=0, le=99)
    theme: str = Field(default="cyber", pattern="^(cyber|magma|sakura)$")


def _load_scores() -> list[dict[str, Any]]:
    if not SCORES_FILE.exists():
        return list(SEED_SCORES)
    try:
        data = json.loads(SCORES_FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, list) and data else list(SEED_SCORES)
    except Exception:
        return list(SEED_SCORES)


def _save_scores(items: list[dict[str, Any]]) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    SCORES_FILE.write_text(json.dumps(items, ensure_ascii=False, indent=2), encoding="utf-8")


@app.get("/api/health")
def health():
    return {"ok": True, "studio": "pinball"}


@app.get("/api/leaderboard")
def leaderboard():
    items = _load_scores()
    items.sort(key=lambda s: s.get("score", 0), reverse=True)
    return {"scores": items[:12]}


@app.post("/api/leaderboard")
def submit_score(body: PinballScore):
    items = _load_scores()
    entry = {
        "id": f"pb_{uuid.uuid4().hex[:8]}",
        "player": body.player.strip().upper()[:16] or "PLAYER",
        "score": body.score,
        "multiballs": body.multiballs,
        "theme": body.theme,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    items.append(entry)
    items.sort(key=lambda s: s.get("score", 0), reverse=True)
    _save_scores(items[:40])
    rank = next((i + 1 for i, s in enumerate(items) if s["id"] == entry["id"]), len(items))
    return {"ok": True, "entry": entry, "rank": rank}


@app.get("/")
def index():
    return FileResponse(STATIC_DIR / "index.html")


app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="pinball_static")
