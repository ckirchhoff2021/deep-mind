"""Three.js / WebGL Demos 统一 FastAPI 入口网关。

复用 /Users/chenxiang/Downloads/Git/research-cli/.venv 运行环境，提供：
- /                  -> 3D Demos Hub 导航门户
- /apps/cosmos/      -> Cosmos Lab（螺旋星系、引力黑洞与 GPU 粒子奇观）
- /apps/hyperdrift/  -> HYPERDRIFT 3D（星轨突袭 3D 反重力射击竞速游戏）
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

ROOT_DIR = Path(__file__).resolve().parent
STATIC_DIR = ROOT_DIR / "static"

app = FastAPI(
    title="Three.js & WebGL Demos Hub",
    description="High-craft interactive Three.js / WebGL2 showcase & 3D game hub.",
)


@app.get("/api/health")
def health():
    return {
        "ok": True,
        "hub": "demos",
        "apps": [
            {"id": "cosmos", "name": "Cosmos Lab", "path": "/apps/cosmos/"},
            {"id": "hyperdrift", "name": "HYPERDRIFT 3D", "path": "/apps/hyperdrift/"},
            {"id": "pinball", "name": "CYBER PINBALL 3D", "path": "/apps/pinball/"},
            {"id": "bastion", "name": "AETHER BASTION 3D", "path": "/apps/bastion/"},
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


app.mount("/apps/cosmos", cosmos_app)
app.mount("/apps/hyperdrift", hyperdrift_app)
app.mount("/apps/pinball", pinball_app)
app.mount("/apps/bastion", bastion_app)
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="hub_static")
