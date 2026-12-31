"""云海斗战：齐天纪 FastAPI 子应用。"""
from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

APP_DIR = Path(__file__).resolve().parent
STATIC_DIR = APP_DIR / "static"

app = FastAPI(title="云海斗战：齐天纪 V3.0")


@app.get("/api/health")
def health():
    return {"ok": True, "game": "wukong", "version": "3.0"}


@app.get("/")
def index():
    return FileResponse(STATIC_DIR / "index.html")


app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="wukong_static")
