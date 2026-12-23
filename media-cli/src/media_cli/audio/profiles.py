"""Reusable cloned voice profile registry (compatible with research-cli Speech Studio profiles)."""
from __future__ import annotations

import json
import re
import shutil
import time
import uuid
from pathlib import Path
from typing import Any

from media_cli.audio.stt_analyze import transcribe_audio
from media_cli.core.config import Settings
from media_cli.core.output import EXIT_USAGE, MediaCLIError, log


def _profiles_dir(settings: Settings) -> Path:
    d = settings.output_root / "audio" / "profiles"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _meta_path(settings: Settings) -> Path:
    return _profiles_dir(settings) / "voices.json"


def _read_json(path: Path) -> list[dict[str, Any]]:
    if not path.is_file():
        return []
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except Exception:
        return []


def _safe_slug(text: str) -> str:
    clean = re.sub(r"[^\w\u4e00-\u9fff-]+", "_", text.strip()).strip("_")
    return clean[:24] or "voice"


def list_profiles(settings: Settings) -> list[dict[str, Any]]:
    """List cloned voice profiles from both media-cli and research-cli Speech Studio."""
    out: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    # 1. Local media-cli profiles
    local_dir = _profiles_dir(settings)
    for item in _read_json(_meta_path(settings)):
        ap = Path(item.get("audio_path", ""))
        if not ap.is_file() and item.get("audio_rel"):
            ap = local_dir / item["audio_rel"]
        if ap.is_file():
            entry = dict(item)
            entry["audio_path"] = str(ap.resolve())
            entry["source"] = "media-cli"
            out.append(entry)
            seen_ids.add(entry["id"])

    # 2. Read-only reuse of research-cli Speech Studio profiles
    rdir = settings.research_voice_profiles_dir
    rmeta = rdir / "voices.json"
    for item in _read_json(rmeta):
        if item.get("id") in seen_ids:
            continue
        ap = rdir / item.get("audio_rel", "")
        if ap.is_file():
            out.append({
                "id": item["id"],
                "name": item.get("name", item["id"]),
                "ref_text": item.get("ref_text", ""),
                "audio_path": str(ap.resolve()),
                "source": "research-cli",
            })
    return out


def resolve_profile(settings: Settings, identifier: str) -> dict[str, Any]:
    ident = identifier.strip()
    for p in list_profiles(settings):
        if p["id"] == ident or p["name"] == ident:
            return p
    raise MediaCLIError(
        f"Voice profile not found: '{identifier}'. List available profiles via `media-cli audio profile list`.",
        code="PROFILE_NOT_FOUND",
        exit_code=EXIT_USAGE,
    )


def add_profile(
    settings: Settings,
    *,
    name: str,
    ref_audio: str | Path,
    ref_text: str = "",
) -> dict[str, Any]:
    src = Path(ref_audio).expanduser().resolve()
    if not src.is_file():
        raise MediaCLIError(f"Reference audio not found: {src}", code="FILE_NOT_FOUND", exit_code=EXIT_USAGE)

    clean_name = name.strip()
    if not clean_name:
        raise MediaCLIError("Profile --name cannot be empty.", code="INVALID_ARGS", exit_code=EXIT_USAGE)

    clean_text = ref_text.strip()
    if not clean_text:
        log("No --ref-text provided; auto-transcribing reference audio via SenseVoiceSmall...")
        tr = transcribe_audio(settings, audio_path=src)
        clean_text = tr.get("text", "").strip()
        if not clean_text:
            raise MediaCLIError(
                "Could not auto-transcribe reference audio; please pass --ref-text explicitly.",
                code="EMPTY_REF_TEXT",
                exit_code=EXIT_USAGE,
            )

    pdir = _profiles_dir(settings)
    vid = f"vp_{int(time.time())}_{uuid.uuid4().hex[:6]}"
    dest = pdir / f"{vid}_{_safe_slug(clean_name)}{src.suffix.lower() or '.wav'}"
    shutil.copy2(src, dest)

    records = _read_json(_meta_path(settings))
    entry = {
        "id": vid,
        "name": clean_name,
        "ref_text": clean_text,
        "audio_rel": dest.name,
        "audio_path": str(dest.resolve()),
        "created_at": time.time(),
    }
    records.insert(0, entry)
    _meta_path(settings).write_text(json.dumps(records, ensure_ascii=False, indent=2), encoding="utf-8")
    return entry


def remove_profile(settings: Settings, identifier: str) -> dict[str, Any]:
    records = _read_json(_meta_path(settings))
    kept = []
    removed = None
    for r in records:
        if removed is None and (r.get("id") == identifier or r.get("name") == identifier):
            removed = r
            continue
        kept.append(r)
    if removed is None:
        raise MediaCLIError(
            f"Local media-cli profile not found: '{identifier}' (research-cli profiles are read-only).",
            code="PROFILE_NOT_FOUND",
            exit_code=EXIT_USAGE,
        )
    ap = Path(removed.get("audio_path", ""))
    if ap.is_file():
        ap.unlink(missing_ok=True)
    _meta_path(settings).write_text(json.dumps(kept, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"removed": removed}
