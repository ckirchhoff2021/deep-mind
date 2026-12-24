"""Cosmos Lab FastAPI 子应用（7 大宇宙奇观：引力黑洞 / 螺旋星系 / 星系碰撞 / 超新星 / 虫洞 / 脉冲星 / 双星吸积）。"""
from __future__ import annotations

import json
import math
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
PRESETS_FILE = DATA_DIR / "cosmos_presets.json"

app = FastAPI(title="Cosmos Lab · Relativistic Black Hole & Galaxy Studio")


DEFAULT_PRESETS: list[dict[str, Any]] = [
    {
        "id": "gargantua",
        "name": "卡冈图雅 · 经典黑洞",
        "mode": "blackhole",
        "builtin": True,
        "params": {
            "mass": 1.0,
            "spin": 0.72,
            "diskTemp": 1.05,
            "lensing": 1.0,
            "doppler": 0.85,
            "jetPower": 0.32,
            "bloomStrength": 0.92,
        },
    },
    {
        "id": "quasar_jet",
        "name": "高自旋类星体喷流",
        "mode": "blackhole",
        "builtin": True,
        "params": {
            "mass": 1.35,
            "spin": 0.96,
            "diskTemp": 1.45,
            "lensing": 1.18,
            "doppler": 1.0,
            "jetPower": 0.95,
            "bloomStrength": 1.15,
        },
    },
    {
        "id": "milky_way",
        "name": "银河棒旋星系 · 120K",
        "mode": "galaxy",
        "builtin": True,
        "params": {
            "arms": 4,
            "twist": 3.8,
            "coreRatio": 0.24,
            "rotSpeed": 0.55,
            "palette": "milkyway",
            "bloomStrength": 0.85,
        },
    },
    {
        "id": "hyper_wormhole",
        "name": "曲速爱因斯坦-罗森桥",
        "mode": "wormhole",
        "builtin": True,
        "params": {
            "warpSpeed": 1.3,
            "twist": 1.4,
            "bloomStrength": 1.05,
        },
    },
    {
        "id": "vela_pulsar",
        "name": "船帆座毫秒脉冲星",
        "mode": "pulsar",
        "builtin": True,
        "params": {
            "spinRate": 1.4,
            "tilt": 0.52,
            "beamPower": 1.2,
            "bloomStrength": 1.0,
        },
    },
]


class TelemetryRequest(BaseModel):
    mass_solar: float = Field(default=4_300_000.0, gt=0)
    spin: float = Field(default=0.72, ge=0.0, le=0.998)
    camera_distance_rs: float = Field(default=8.0, gt=1.01)


class PresetCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=60)
    mode: str = Field(..., pattern="^(blackhole|galaxy|collision|supernova|wormhole|pulsar|binary)$")
    params: dict[str, Any]


def _load_custom_presets() -> list[dict[str, Any]]:
    if not PRESETS_FILE.exists():
        return []
    try:
        data = json.loads(PRESETS_FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except Exception:
        return []


def _save_custom_presets(items: list[dict[str, Any]]) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    PRESETS_FILE.write_text(json.dumps(items, ensure_ascii=False, indent=2), encoding="utf-8")


@app.get("/api/health")
def health():
    return {"ok": True, "studio": "cosmos", "modes": 7}


@app.post("/api/telemetry")
def compute_telemetry(req: TelemetryRequest):
    rs_km = 2.95325 * req.mass_solar
    a = min(0.998, max(0.0, req.spin))
    z1 = 1.0 + ((1.0 - a * a) ** (1.0 / 3.0)) * (((1.0 + a) ** (1.0 / 3.0)) + ((1.0 - a) ** (1.0 / 3.0)))
    z2 = math.sqrt(3.0 * a * a + z1 * z1)
    r_isco_rg = 3.0 + z2 - math.sqrt((3.0 - z1) * (3.0 + z1 + 2.0 * z2))
    r_isco_rs = r_isco_rg / 2.0

    hawking_k = 6.169e-8 / req.mass_solar
    r_ratio = max(1.01, req.camera_distance_rs)
    time_dilation = math.sqrt(max(0.0001, 1.0 - 1.0 / r_ratio))
    v_over_c = min(0.99, math.sqrt(0.5 / max(0.51, r_isco_rs)))

    return {
        "mass_solar": req.mass_solar,
        "rs_km": round(rs_km, 2),
        "rs_au": round(rs_km / 149_597_870.7, 6),
        "photon_sphere_rs": round(1.5 - 0.35 * a, 3),
        "isco_rs": round(r_isco_rs, 3),
        "hawking_kelvin": f"{hawking_k:.2e}",
        "time_dilation": round(time_dilation, 4),
        "isco_velocity_c": round(v_over_c, 3),
    }


@app.get("/api/presets")
def list_presets():
    return {"presets": DEFAULT_PRESETS + _load_custom_presets()}


@app.post("/api/presets")
def create_preset(body: PresetCreate):
    items = _load_custom_presets()
    entry = {
        "id": f"custom_{uuid.uuid4().hex[:8]}",
        "name": body.name.strip(),
        "mode": body.mode,
        "builtin": False,
        "params": body.params,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    items.insert(0, entry)
    _save_custom_presets(items[:30])
    return {"ok": True, "preset": entry}


@app.delete("/api/presets/{preset_id}")
def delete_preset(preset_id: str):
    items = _load_custom_presets()
    filtered = [p for p in items if p.get("id") != preset_id]
    if len(filtered) == len(items):
        raise HTTPException(status_code=404, detail="Preset not found or built-in")
    _save_custom_presets(filtered)
    return {"ok": True}


@app.get("/")
def index():
    return FileResponse(STATIC_DIR / "index.html")


app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="cosmos_static")
