"""HYPERDRIFT 3D FastAPI 子应用（排行榜与战绩统计）。"""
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
SCORES_FILE = DATA_DIR / "hyperdrift_scores.json"

app = FastAPI(title="HYPERDRIFT 3D · Starfighter Combat Racer")

SEED_SCORES: list[dict[str, Any]] = [
    {"id": "seed_1", "pilot": "NOVA-01", "mode": "classic", "score": 28450, "sector": 3, "max_combo": 8, "kills": 42, "created_at": "2026-12-20T12:00:00Z"},
    {"id": "seed_2", "pilot": "VEGA-X", "mode": "classic", "score": 19200, "sector": 2, "max_combo": 6, "kills": 29, "created_at": "2026-12-21T14:30:00Z"},
    {"id": "seed_3", "pilot": "AETHER", "mode": "endless", "score": 34100, "sector": 4, "max_combo": 8, "kills": 55, "created_at": "2026-12-22T09:15:00Z"},
    {"id": "seed_4", "pilot": "KERR-9", "mode": "boss", "score": 22600, "sector": 3, "max_combo": 5, "kills": 18, "created_at": "2026-12-23T18:45:00Z"},
]


class ScoreSubmission(BaseModel):
    pilot: str = Field(default="ACE", min_length=1, max_length=20)
    mode: str = Field(default="classic", pattern="^(classic|endless|boss)$")
    score: int = Field(..., ge=0, le=9_999_999)
    sector: int = Field(default=1, ge=1, le=99)
    max_combo: int = Field(default=1, ge=1, le=99)
    kills: int = Field(default=0, ge=0, le=99999)


def _load_scores() -> list[dict[str, Any]]:
    if not SCORES_FILE.exists():
        return list(SEED_SCORES)
    try:
        data = json.loads(SCORES_FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, list) and data else list(SEED_SCORES)
    except Exception:
        return list(SEED_SCORES)


def _save_scores(scores: list[dict[str, Any]]) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    SCORES_FILE.write_text(json.dumps(scores, ensure_ascii=False, indent=2), encoding="utf-8")


@app.get("/api/health")
def health():
    return {"ok": True, "studio": "hyperdrift"}


@app.get("/api/leaderboard")
def get_leaderboard(mode: str | None = None):
    scores = _load_scores()
    if mode in ("classic", "endless", "boss"):
        scores = [s for s in scores if s.get("mode") == mode]
    scores.sort(key=lambda s: s.get("score", 0), reverse=True)
    return {"scores": scores[:15]}


@app.post("/api/leaderboard")
def submit_score(body: ScoreSubmission):
    scores = _load_scores()
    entry = {
        "id": f"run_{uuid.uuid4().hex[:8]}",
        "pilot": body.pilot.strip().upper()[:16] or "ACE",
        "mode": body.mode,
        "score": body.score,
        "sector": body.sector,
        "max_combo": body.max_combo,
        "kills": body.kills,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    scores.append(entry)
    scores.sort(key=lambda s: s.get("score", 0), reverse=True)
    _save_scores(scores[:50])
    rank = next((i + 1 for i, s in enumerate(scores) if s["id"] == entry["id"]), len(scores))
    return {"ok": True, "entry": entry, "rank": rank}


@app.get("/")
def index():
    return FileResponse(STATIC_DIR / "index.html")


app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="hyperdrift_static")
