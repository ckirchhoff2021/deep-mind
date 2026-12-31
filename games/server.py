"""Three.js / WebGL Games 统一 FastAPI 入口网关。

复用 /Users/chenxiang/Downloads/Git/research-cli/.venv 运行环境，提供：
- /                  -> 3D Demos Hub 导航门户
- /apps/cosmos/      -> Cosmos Lab（螺旋星系、引力黑洞与 GPU 粒子奇观）
- /apps/hyperdrift/  -> HYPERDRIFT 3D（星轨突袭 3D 反重力射击竞速游戏）
- /apps/aetherpeak/  -> 凌霄战境：天穹觉醒 V2
- /apps/wukong/      -> 云海斗战：齐天纪 V3.0
"""
from __future__ import annotations

from pathlib import Path
from fastapi import FastAPI
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from apps.cosmos.server import app as cosmos_app
from apps.hyperdrift.server import app as hyperdrift_app
from apps.pinball.server import app as pinball_app
from apps.bastion.server import app as bastion_app
from apps.aetherpeak.server import app as aetherpeak_app
from apps.wukong.server import app as wukong_app
from apps.windvale.server import app as windvale_app

ROOT_DIR = Path(__file__).resolve().parent
STATIC_DIR = ROOT_DIR / "static"

app = FastAPI(
    title="Three.js & WebGL Games Hub",
    description="High-craft interactive Three.js / WebGL2 showcase & 3D game hub.",
)


@app.get("/api/health")
def health():
    return {
        "ok": True,
        "hub": "games",
        "apps": [
            {"id": "cosmos", "name": "Cosmos Lab", "path": "/apps/cosmos/"},
            {"id": "hyperdrift", "name": "HYPERDRIFT 3D", "path": "/apps/hyperdrift/"},
            {"id": "pinball", "name": "CYBER PINBALL 3D", "path": "/apps/pinball/"},
            {"id": "bastion", "name": "AETHER BASTION 3D", "path": "/apps/bastion/"},
            {"id": "aetherpeak", "name": "凌霄战境：天穹觉醒 V2", "path": "/apps/aetherpeak/"},
            {"id": "wukong", "name": "云海斗战：齐天纪 V3.0", "path": "/apps/wukong/"},
            {"id": "windvale", "name": "云野纪 · WINDVALE", "path": "/apps/windvale/"},
        ],
    }


@app.get("/")
def index():
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/apps/cosmos")
def redirect_cosmos():
    return RedirectResponse(url="/apps/cosmos/")


@app.get("/apps/hyperdrift")
def redirect_hyperdrift():
    return RedirectResponse(url="/apps/hyperdrift/")


@app.get("/apps/pinball")
def redirect_pinball():
    return RedirectResponse(url="/apps/pinball/")


@app.get("/apps/bastion")
def redirect_bastion():
    return RedirectResponse(url="/apps/bastion/")


@app.get("/apps/aetherpeak")
def redirect_aetherpeak():
    return RedirectResponse(url="/apps/aetherpeak/")


@app.get("/apps/wukong")
def redirect_wukong():
    return RedirectResponse(url="/apps/wukong/")


@app.get("/apps/windvale")
def redirect_windvale():
    return RedirectResponse(url="/apps/windvale/")


app.mount("/apps/cosmos", cosmos_app)
app.mount("/apps/hyperdrift", hyperdrift_app)
app.mount("/apps/pinball", pinball_app)
app.mount("/apps/bastion", bastion_app)
app.mount("/apps/aetherpeak", aetherpeak_app)
app.mount("/apps/wukong", wukong_app)
app.mount("/apps/windvale", windvale_app)
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="hub_static")
