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

from media_cli import __version__
from media_cli.core.config import Settings
from media_cli.core.ffmpeg import find_ffmpeg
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


def _pid_matches_service(pid: int, module_name: str) -> bool:
    """Verify PID still belongs to the expected resident service before signaling."""
    try:
        proc = subprocess.run(
            ["ps", "-p", str(pid), "-o", "command="],
            capture_output=True,
            text=True,
            timeout=5,
        )
        if proc.returncode != 0:
            return False
        cmdline = (proc.stdout or "").strip()
        return bool(cmdline) and module_name in cmdline
    except Exception:
        return False


def stop_service(settings: Settings, target: str) -> dict[str, Any]:
    names = ["stt", "tts"] if target == "all" else [target]
    results: dict[str, Any] = {}
    for n in names:
        if n not in SERVICE_SPECS:
            raise MediaCLIError(f"Unknown service: {n}", code="INVALID_SERVICE", exit_code=EXIT_USAGE)
        spec = SERVICE_SPECS[n]
        pf = _pid_file(settings, n)
        stopped = False
        pid = None
        skipped_reason = None
        if pf.exists():
            try:
                pid = int(pf.read_text(encoding="utf-8").strip())
                if not _pid_matches_service(pid, spec["module"]):
                    skipped_reason = "PID no longer matches service process (stale pidfile removed)"
                else:
                    try:
                        os.killpg(os.getpgid(pid), signal.SIGTERM)
                        stopped = True
                    except ProcessLookupError:
                        stopped = True
                    except Exception:
                        os.kill(pid, signal.SIGTERM)
                        stopped = True
            except (ValueError, ProcessLookupError):
                stopped = True
            except Exception as exc:
                skipped_reason = str(exc)
            pf.unlink(missing_ok=True)
        if stopped:
            deadline = time.time() + 3.0
            while time.time() < deadline:
                if not probe_service(n, timeout=0.3).get("running"):
                    break
                time.sleep(0.2)
        entry: dict[str, Any] = {"stopped": stopped, "pid": pid, "status": probe_service(n, timeout=0.5)}
        if skipped_reason:
            entry["note"] = skipped_reason
        results[n] = entry
    return results


def build_doctor_payload(settings: Settings) -> dict[str, Any]:
    """Unified diagnostic payload shared by CLI `doctor` and MCP `media_doctor`."""
    summary = settings.summary_dict()
    ff = find_ffmpeg()
    svcs = service_status(settings)
    ready_checks = {
        "env_loaded": bool(summary["paths"]["loaded_env_files"]),
        "ffmpeg": bool(ff),
        "image_seedream": summary["endpoints"]["image_seedream"]["ready"],
        "video_seedance2_6": summary["endpoints"]["video_seedance2_6"]["ready"],
        "video_seedance2_0": summary["endpoints"]["video_seedance2_0"]["ready"],
        "brain_llm": summary["endpoints"]["brain_llm"]["ready"],
        "tts_online": summary["endpoints"]["tts_online"]["ready"],
        "speech_analyze": summary["endpoints"]["speech_analyze"]["ready"],
        "local_sensevoice": summary["venvs"]["tts"]["exists"] and summary["checkpoints"]["SenseVoiceSmall"],
        "local_cosyvoice": summary["venvs"]["cosyvoice"]["exists"] and (
            summary["checkpoints"]["CosyVoice3-0.5B-fp16"] or summary["checkpoints"]["CosyVoice2-0.5B-fp16"]
        ),
    }
    return {
        "version": __version__,
        "ready": ready_checks,
        "ffmpeg": ff,
        "services": svcs,
        **summary,
    }
