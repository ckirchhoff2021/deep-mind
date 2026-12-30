"""Unified Agent-first output envelope, stderr logging, and exit codes."""
from __future__ import annotations

import json
import os
import re
import sys
import time
import uuid
from pathlib import Path
from typing import Any

from media_cli.core.config import output_root

EXIT_OK = 0
EXIT_USAGE = 2
EXIT_API = 3
EXIT_TIMEOUT = 4
EXIT_RUNTIME = 5


class MediaCLIError(Exception):
    """Structured error mapped to standard exit codes and JSON error payloads."""

    def __init__(
        self,
        message: str,
        *,
        code: str = "ERROR",
        exit_code: int = EXIT_API,
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.code = code
        self.exit_code = exit_code
        self.details = details or {}


def log(msg: str) -> None:
    """Write human-readable progress exclusively to stderr."""
    print(f"[media-cli {time.strftime('%H:%M:%S')}] {msg}", file=sys.stderr, flush=True)


def make_artifact(
    artifact_type: str,
    path: str | Path,
    *,
    url: str | None = None,
    extra: dict[str, Any] | None = None,
) -> dict[str, Any]:
    p = Path(path).expanduser().resolve()
    entry: dict[str, Any] = {
        "type": artifact_type,
        "path": str(p),
    }
    if p.exists() and p.is_file():
        entry["size_bytes"] = p.stat().st_size
    if url:
        entry["url"] = url
    if extra:
        entry.update(extra)
    return entry


def safe_filename_slug(text: str, max_len: int = 40, fallback: str = "item") -> str:
    """Sanitize a string into a safe single-component filename slug."""
    cleaned = re.sub(r"[^\w\u4e00-\u9fff-]+", "_", (text or "").strip()).strip("_")
    return cleaned[:max_len] or fallback


def default_output_path(category: str, prefix: str, ext: str, explicit: str | Path | None = None) -> Path:
    """Resolve an output path under media-cli/outputs/<category>/ unless explicit path is provided."""
    if explicit:
        p = Path(explicit).expanduser().resolve()
        p.parent.mkdir(parents=True, exist_ok=True)
        return p
    d = output_root() / category
    d.mkdir(parents=True, exist_ok=True)
    ts = time.strftime("%Y%m%d_%H%M%S")
    ms = int(time.time() * 1000) % 1000
    nonce = uuid.uuid4().hex[:4]
    clean_ext = ext.lstrip(".")
    return d / f"{prefix}_{ts}_{ms:03d}_{nonce}.{clean_ext}"


def default_output_dir(category: str, prefix: str, explicit: str | Path | None = None) -> Path:
    if explicit:
        p = Path(explicit).expanduser().resolve()
        p.mkdir(parents=True, exist_ok=True)
        return p
    ts = time.strftime("%Y%m%d_%H%M%S")
    p = output_root() / category / f"{prefix}_{ts}"
    p.mkdir(parents=True, exist_ok=True)
    return p


def is_json_mode(args_json: bool) -> bool:
    if args_json:
        return True
    return os.environ.get("MEDIA_CLI_JSON", "").strip().lower() in ("1", "true", "yes")


def build_envelope(
    *,
    ok: bool,
    command: str,
    data: dict[str, Any] | None = None,
    artifacts: list[dict[str, Any]] | None = None,
    model: str | None = None,
    task_id: str | None = None,
    warnings: list[str] | None = None,
    elapsed_sec: float | None = None,
    error: dict[str, Any] | None = None,
) -> dict[str, Any]:
    env: dict[str, Any] = {
        "ok": ok,
        "command": command,
    }
    if model is not None:
        env["model"] = model
    if task_id is not None:
        env["task_id"] = task_id
    env["artifacts"] = artifacts or []
    env["data"] = data or {}
    if warnings:
        env["warnings"] = warnings
    if elapsed_sec is not None:
        env["elapsed_sec"] = round(elapsed_sec, 2)
    env["error"] = error
    return env


def emit_result(envelope: dict[str, Any], *, as_json: bool) -> None:
    """Emit structured JSON or concise human summary strictly to stdout."""
    if as_json:
        print(json.dumps(envelope, ensure_ascii=False, indent=2), flush=True)
        return

    if not envelope.get("ok"):
        err = envelope.get("error") or {}
        print(f"ERROR [{err.get('code', 'ERROR')}]: {err.get('message', 'unknown error')}", file=sys.stderr)
        return

    cmd = envelope.get("command", "")
    elapsed = envelope.get("elapsed_sec")
    header = f"OK ({cmd})" + (f" [{elapsed}s]" if elapsed is not None else "")
    if envelope.get("model"):
        header += f" model={envelope['model']}"
    if envelope.get("task_id"):
        header += f" task_id={envelope['task_id']}"
    print(header)

    for art in envelope.get("artifacts", []):
        line = f"  [{art.get('type', 'file')}] {art.get('path', '')}"
        if art.get("url"):
            line += f"  (url: {art['url']})"
        print(line)

    data = envelope.get("data") or {}
    # Print concise key fields for human mode when helpful
    for key in ("text", "status", "project_id", "final_video", "summary", "count", "total"):
        if key in data and data[key] not in (None, "", []):
            val = data[key]
            if isinstance(val, (dict, list)):
                print(f"  {key}: {json.dumps(val, ensure_ascii=False)}")
            else:
                print(f"  {key}: {val}")
    if not envelope.get("artifacts") and not any(k in data for k in ("text", "status", "project_id")):
        if data:
            print(json.dumps(data, ensure_ascii=False, indent=2))
