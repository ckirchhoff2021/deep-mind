"""Volcano online TTS with automatic sentence chunking and voice catalog search."""
from __future__ import annotations

import base64
import json
import re
import subprocess
import tempfile
import uuid
from pathlib import Path
from typing import Any

from media_cli.core.config import Settings, no_proxy_requests_session
from media_cli.core.ffmpeg import find_ffmpeg, probe_duration
from media_cli.core.output import (
    EXIT_API,
    EXIT_RUNTIME,
    EXIT_USAGE,
    MediaCLIError,
    default_output_path,
    log,
    make_artifact,
)

DEFAULT_ONLINE_VOICE = "zh_male_shenyeboke_moon_bigtts"
_SENT_SPLIT = re.compile(r"(?<=[。！？!?；;…\n])")


def split_tts_text(text: str, max_len: int = 320) -> list[str]:
    text = text.strip()
    if not text:
        return []
    if len(text) <= max_len:
        return [text]
    chunks: list[str] = []
    cur = ""
    for sent in _SENT_SPLIT.split(text):
        if not sent:
            continue
        if len(sent) > max_len:
            if cur:
                chunks.append(cur)
                cur = ""
            for i in range(0, len(sent), max_len):
                part = sent[i : i + max_len]
                if len(part) == max_len and i + max_len < len(sent):
                    chunks.append(part)
                else:
                    cur = part
        elif len(cur) + len(sent) <= max_len:
            cur += sent
        else:
            if cur:
                chunks.append(cur)
            cur = sent
    if cur:
        chunks.append(cur)
    return chunks


def load_online_voices(settings: Settings) -> list[dict[str, Any]]:
    vp = settings.voice_list_path
    if not vp.is_file():
        return []
    try:
        return json.loads(vp.read_text(encoding="utf-8"))
    except Exception:
        return []


def search_online_voices(
    settings: Settings,
    *,
    query: str = "",
    gender: str = "",
    limit: int = 40,
) -> list[dict[str, Any]]:
    voices = load_online_voices(settings)
    q = query.strip().lower()
    g = gender.strip().lower()
    out = []
    for v in voices:
        blob = json.dumps(v, ensure_ascii=False).lower()
        if q and q not in blob:
            continue
        if g:
            v_gender = str(v.get("gender", "")).strip().lower()
            is_male = (
                v_gender in ("male", "男", "m")
                or bool(re.search(r"(?<![a-z])male(?![a-z])", blob))
                or "男" in blob
            )
            is_female = (
                v_gender in ("female", "女", "f")
                or bool(re.search(r"(?<![a-z])female(?![a-z])", blob))
                or "女" in blob
            )
            if g in ("male", "男") and not is_male:
                continue
            if g in ("female", "女") and not is_female:
                continue
        out.append(v)
        if len(out) >= limit:
            break
    return out


def _tts_single_chunk(
    settings: Settings,
    *,
    text: str,
    voice_type: str,
    out_path: Path,
    speed_ratio: float,
    volume_ratio: float,
    pitch_ratio: float,
    encoding: str = "mp3",
) -> None:
    cfg = settings.tts_config()
    if not cfg.ready:
        raise MediaCLIError(
            "Online TTS not configured (need TTS_APPID, TTS_ACCESS_TOKEN, TTS_CLUSTER, TTS_HOST).",
            code="CONFIG_MISSING",
            exit_code=EXIT_USAGE,
        )
    payload = {
        "app": {"appid": cfg.appid, "token": "access_token", "cluster": cfg.cluster},
        "user": {"uid": cfg.uid},
        "audio": {
            "voice_type": voice_type,
            "encoding": encoding,
            "speed_ratio": float(speed_ratio),
            "volume_ratio": float(volume_ratio),
            "pitch_ratio": float(pitch_ratio),
        },
        "request": {
            "reqid": str(uuid.uuid4()),
            "text": text,
            "text_type": "plain",
            "operation": "query",
            "with_frontend": 1,
            "frontend_type": "unitTson",
        },
    }
    headers = {"Authorization": f"Bearer;{cfg.access_token}", "Content-Type": "application/json"}
    try:
        sess = no_proxy_requests_session()
        resp = sess.post(cfg.api_url, data=json.dumps(payload), headers=headers, timeout=60)
    except Exception as exc:
        raise MediaCLIError(f"TTS request failed: {exc}", code="API_ERROR", exit_code=EXIT_API) from exc

    if resp.status_code != 200:
        raise MediaCLIError(f"TTS HTTP {resp.status_code}: {resp.text[:300]}", code="API_ERROR", exit_code=EXIT_API)
    data = resp.json()
    if "data" not in data:
        msg = data.get("message") or data.get("error", {}).get("message") or str(data)[:300]
        raise MediaCLIError(f"TTS API error: {msg}", code="API_ERROR", exit_code=EXIT_API)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(base64.b64decode(data["data"]))


def synthesize_online(
    settings: Settings,
    *,
    text: str,
    voice_type: str = DEFAULT_ONLINE_VOICE,
    speed_ratio: float = 1.0,
    volume_ratio: float = 1.0,
    pitch_ratio: float = 1.0,
    output_path: str | Path | None = None,
) -> dict[str, Any]:
    chunks = split_tts_text(text, max_len=320)
    if not chunks:
        raise MediaCLIError("TTS text cannot be empty.", code="INVALID_ARGS", exit_code=EXIT_USAGE)

    dest = default_output_path("audio/tts", "tts", "mp3", output_path)
    log(f"Online TTS ({voice_type}): {len(text)} chars, {len(chunks)} chunk(s)")

    if len(chunks) == 1:
        _tts_single_chunk(
            settings,
            text=chunks[0],
            voice_type=voice_type,
            out_path=dest,
            speed_ratio=speed_ratio,
            volume_ratio=volume_ratio,
            pitch_ratio=pitch_ratio,
        )
    else:
        ff = find_ffmpeg()
        with tempfile.TemporaryDirectory(prefix="mc_tts_") as td:
            tmp = Path(td)
            parts: list[Path] = []
            for idx, chunk in enumerate(chunks, start=1):
                part = tmp / f"chunk_{idx:03d}.mp3"
                _tts_single_chunk(
                    settings,
                    text=chunk,
                    voice_type=voice_type,
                    out_path=part,
                    speed_ratio=speed_ratio,
                    volume_ratio=volume_ratio,
                    pitch_ratio=pitch_ratio,
                )
                parts.append(part)
            if ff:
                list_txt = tmp / "list.txt"
                list_txt.write_text(
                    "\n".join(f"file '{p.as_posix().replace(chr(39), chr(39) + chr(92) + chr(39) + chr(39))}'" for p in parts),
                    encoding="utf-8",
                )
                proc = subprocess.run(
                    [ff, "-y", "-hide_banner", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(list_txt), "-c", "copy", str(dest)],
                    capture_output=True,
                    text=True,
                )
                if proc.returncode != 0:
                    raise MediaCLIError(f"FFmpeg TTS concat failed: {proc.stderr[-300:]}", code="FFMPEG_ERROR", exit_code=EXIT_RUNTIME)
            else:
                dest.write_bytes(b"".join(p.read_bytes() for p in parts))

    dur = probe_duration(dest)
    return {
        "path": str(dest),
        "voice": voice_type,
        "chunks": len(chunks),
        "duration_sec": dur,
        "artifacts": [make_artifact("audio", dest, extra={"duration_sec": dur, "voice": voice_type})],
    }
