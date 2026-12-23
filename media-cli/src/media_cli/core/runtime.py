"""Isolated subprocess launcher for research-cli's separate virtualenvs."""
from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path
from typing import Any

from media_cli.core.config import Settings
from media_cli.core.output import EXIT_RUNTIME, EXIT_TIMEOUT, MediaCLIError


def clean_child_env(venv_python: Path, extra_env: dict[str, str] | None = None) -> dict[str, str]:
    """Build a sanitized env so isolated venvs (.venv-tts / .venv-cosyvoice) never clash."""
    env = os.environ.copy()
    for k in ("PYTHONHOME", "PYTHONPATH", "VIRTUAL_ENV", "__PYVENV_LAUNCHER__"):
        env.pop(k, None)
    env["PATH"] = f"{venv_python.parent}{os.pathsep}{env.get('PATH', '')}"
    if extra_env:
        env.update(extra_env)
    return env


def run_worker_json(
    settings: Settings,
    venv_kind: str,
    worker_filename: str,
    payload: dict[str, Any],
    *,
    timeout: int = 600,
) -> dict[str, Any]:
    """Run one of media-cli's workers/*.py inside an isolated research-cli venv and parse JSON stdout."""
    venv_map = {
        "main": settings.venv_main,
        "tts": settings.venv_tts,
        "cosyvoice": settings.venv_cosyvoice,
    }
    py = venv_map.get(venv_kind)
    if not py or not py.exists():
        raise MediaCLIError(
            f"Required virtualenv '{venv_kind}' not found at {py}",
            code="VENV_MISSING",
            exit_code=EXIT_RUNTIME,
            details={"venv": venv_kind, "expected_path": str(py)},
        )

    worker_path = settings.workers_dir / worker_filename
    if not worker_path.is_file():
        raise MediaCLIError(
            f"Worker script not found: {worker_path}",
            code="WORKER_MISSING",
            exit_code=EXIT_RUNTIME,
        )

    env = clean_child_env(py, {"MEDIA_CLI_RESEARCH_ROOT": str(settings.research_root)})
    try:
        proc = subprocess.run(
            [str(py), str(worker_path)],
            input=json.dumps(payload, ensure_ascii=False),
            capture_output=True,
            text=True,
            env=env,
            cwd=str(settings.research_root),
            timeout=timeout,
        )
    except subprocess.TimeoutExpired as exc:
        raise MediaCLIError(
            f"Worker {worker_filename} timed out after {timeout}s",
            code="WORKER_TIMEOUT",
            exit_code=EXIT_TIMEOUT,
        ) from exc

    if proc.returncode != 0:
        err_tail = (proc.stderr or proc.stdout or "").strip()[-800:]
        if "No Metal device available" in err_tail or "Metal" in err_tail:
            raise MediaCLIError(
                f"Apple Silicon Metal GPU unavailable in this session: {err_tail}",
                code="METAL_GPU_UNAVAILABLE",
                exit_code=EXIT_RUNTIME,
            )
        raise MediaCLIError(
            f"Worker {worker_filename} failed (rc={proc.returncode}): {err_tail}",
            code="WORKER_ERROR",
            exit_code=EXIT_RUNTIME,
        )

    stdout = (proc.stdout or "").strip()
    # Parse last JSON object line in case underlying library printed warnings to stdout
    for candidate in (stdout, *reversed(stdout.splitlines())):
        candidate = candidate.strip()
        if candidate.startswith("{") and candidate.endswith("}"):
            try:
                return json.loads(candidate)
            except json.JSONDecodeError:
                continue
    raise MediaCLIError(
        f"Worker {worker_filename} returned non-JSON output: {stdout[-400:]}",
        code="WORKER_INVALID_OUTPUT",
        exit_code=EXIT_RUNTIME,
    )
