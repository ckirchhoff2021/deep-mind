"""Resident local MLX service management (SenseVoice STT :8101 & CosyVoice TTS :8102)."""
from __future__ import annotations

import json
import os
import signal
import subprocess
import time
import urllib.request
from pathlib import Path
from typing import Any

from media_cli.core.config import Settings
from media_cli.core.output import EXIT_RUNTIME, EXIT_USAGE, MediaCLIError, log
from media_cli.core.runtime import clean_child_env

SERVICE_SPECS = {
    "stt": {
        "title": "SenseVoiceSmall MLX Resident STT",
        "venv": "tts",
        "module": "servers.stt_server",
        "port": 8101,
        "default_args": ["--preload"],
    },
    "tts": {
        "title": "CosyVoice2/3 MLX Resident TTS",
        "venv": "cosyvoice",
        "module": "servers.tts_server",
        "port": 8102,
        "default_args": ["--preload", "cosyvoice3"],
    },
}


def _pid_file(settings: Settings, name: str) -> Path:
    d = settings.output_root / ".run"
    d.mkdir(parents=True, exist_ok=True)
    return d / f"{name}.pid"


def _log_file(settings: Settings, name: str) -> Path:
    d = settings.output_root / ".run"
    d.mkdir(parents=True, exist_ok=True)
    return d / f"{name}.log"


def http_json(
    url: str,
    *,
    method: str = "GET",
    payload: dict[str, Any] | None = None,
    timeout: float = 2.0,
) -> dict[str, Any]:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"Content-Type": "application/json"} if data is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


def probe_service(name: str, timeout: float = 1.0) -> dict[str, Any]:
    spec = SERVICE_SPECS[name]
    url = f"http://127.0.0.1:{spec['port']}"
    try:
        health = http_json(f"{url}/health", timeout=timeout)
        return {
            "name": name,
            "title": spec["title"],
            "url": url,
            "running": True,
            "health": health,
        }
    except Exception as exc:
        return {
            "name": name,
            "title": spec["title"],
            "url": url,
            "running": False,
            "error": str(exc),
        }


def service_status(settings: Settings, target: str = "all") -> dict[str, Any]:
    names = ["stt", "tts"] if target == "all" else [target]
    for n in names:
        if n not in SERVICE_SPECS:
            raise MediaCLIError(f"Unknown service: {n}", code="INVALID_SERVICE", exit_code=EXIT_USAGE)
    out = {}
    for n in names:
        st = probe_service(n)
        pf = _pid_file(settings, n)
        if pf.exists():
            try:
                st["managed_pid"] = int(pf.read_text(encoding="utf-8").strip())
            except ValueError:
                pass
        st["log_file"] = str(_log_file(settings, n))
        out[n] = st
    return out


def start_service(
    settings: Settings,
    target: str,
    *,
    preload: str | None = None,
    wait_sec: float = 25.0,
) -> dict[str, Any]:
    names = ["stt", "tts"] if target == "all" else [target]
    results: dict[str, Any] = {}
    for n in names:
        if n not in SERVICE_SPECS:
            raise MediaCLIError(f"Unknown service: {n}", code="INVALID_SERVICE", exit_code=EXIT_USAGE)
        current = probe_service(n, timeout=0.8)
        if current["running"]:
            results[n] = current
            continue
        spec = SERVICE_SPECS[n]
        py = settings.venv_tts if spec["venv"] == "tts" else settings.venv_cosyvoice
        if not py.exists():
            raise MediaCLIError(
                f"Virtualenv for {n} not found: {py}",
                code="VENV_MISSING",
                exit_code=EXIT_RUNTIME,
            )
        extra = list(spec["default_args"])
        if n == "tts" and preload:
            extra = ["--preload", preload]
        cmd = [
            str(py),
            "-m",
            spec["module"],
            "--host",
            "127.0.0.1",
            "--port",
            str(spec["port"]),
            *extra,
        ]
        env = clean_child_env(py, {"PYTHONPATH": str(settings.research_root)})
        lf = _log_file(settings, n)
        log(f"Starting {n} resident service on :{spec['port']} (log: {lf})")
        with open(lf, "ab") as log_fp:
            proc = subprocess.Popen(
                cmd,
                cwd=str(settings.research_root),
                env=env,
                stdout=log_fp,
                stderr=subprocess.STDOUT,
                start_new_session=True,
            )
        _pid_file(settings, n).write_text(str(proc.pid), encoding="utf-8")

        deadline = time.time() + wait_sec
        ready = None
        while time.time() < deadline:
            st = probe_service(n, timeout=0.8)
            if st["running"]:
                ready = st
                break
            if proc.poll() is not None:
                break
            time.sleep(0.5)
        results[n] = ready or {
            "name": n,
            "running": False,
            "pid": proc.pid,
            "log_file": str(lf),
            "note": "Service launched; still warming up or failed — check log_file",
        }
    return results


def stop_service(settings: Settings, target: str) -> dict[str, Any]:
    names = ["stt", "tts"] if target == "all" else [target]
    results: dict[str, Any] = {}
    for n in names:
        if n not in SERVICE_SPECS:
            raise MediaCLIError(f"Unknown service: {n}", code="INVALID_SERVICE", exit_code=EXIT_USAGE)
        pf = _pid_file(settings, n)
        stopped = False
        pid = None
        if pf.exists():
            try:
                pid = int(pf.read_text(encoding="utf-8").strip())
                os.killpg(os.getpgid(pid), signal.SIGTERM)
                stopped = True
            except ProcessLookupError:
                stopped = True
            except Exception:
                try:
                    if pid:
                        os.kill(pid, signal.SIGTERM)
                        stopped = True
                except Exception:
                    pass
            pf.unlink(missing_ok=True)
        results[n] = {"stopped": stopped, "pid": pid, "status": probe_service(n, timeout=0.5)}
    return results
