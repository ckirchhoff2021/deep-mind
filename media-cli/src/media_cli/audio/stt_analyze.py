"""Local SenseVoiceSmall MLX STT and cloud multimodal audio understanding (SPEECH_*)."""
from __future__ import annotations

import base64
from pathlib import Path
from typing import Any

import httpx
from openai import OpenAI

from media_cli.core.config import Settings, no_proxy_httpx_client
from media_cli.core.ffmpeg import probe_duration
from media_cli.core.output import (
    EXIT_API,
    EXIT_USAGE,
    MediaCLIError,
    default_output_path,
    log,
    make_artifact,
)
from media_cli.core.runtime import run_worker_json
from media_cli.core.services import probe_service


def _format_srt_timestamp(seconds: float) -> str:
    ms_total = max(0, int(round(seconds * 1000)))
    hours, rem = divmod(ms_total, 3_600_000)
    minutes, rem = divmod(rem, 60_000)
    secs, ms = divmod(rem, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{ms:03d}"


def transcribe_audio(
    settings: Settings,
    *,
    audio_path: str | Path,
    language: str = "auto",
    use_itn: bool = True,
    output_format: str = "json",
    output_path: str | Path | None = None,
    prefer_resident: bool = True,
) -> dict[str, Any]:
    src = Path(audio_path).expanduser().resolve()
    if not src.is_file():
        raise MediaCLIError(f"Audio file not found: {src}", code="FILE_NOT_FOUND", exit_code=EXIT_USAGE)

    res: dict[str, Any] | None = None
    backend = "worker"

    if prefer_resident:
        st = probe_service("stt", timeout=0.8)
        if st.get("running"):
            try:
                log(f"Transcribing via resident SenseVoice service ({st['url']})...")
                with httpx.Client(trust_env=False, timeout=180.0) as client:
                    with open(src, "rb") as fp:
                        resp = client.post(
                            f"{st['url']}/transcribe",
                            files={"file": (src.name, fp, "application/octet-stream")},
                            data={"language": language, "use_itn": str(use_itn).lower()},
                        )
                    if resp.status_code == 200:
                        res = resp.json()
                        backend = "resident:8101"
            except Exception as exc:
                log(f"Resident STT call failed ({exc}), falling back to isolated worker...")

    if res is None:
        log("Transcribing via isolated .venv-tts SenseVoiceSmall worker...")
        res = run_worker_json(
            settings,
            "tts",
            "sensevoice_worker.py",
            {
                "audio": str(src),
                "language": language,
                "use_itn": use_itn,
                "model_dir": str(settings.checkpoints_dir / "SenseVoiceSmall"),
            },
            timeout=300,
        )

    artifacts: list[dict[str, Any]] = []
    if output_path or output_format in ("txt", "srt"):
        ext = "srt" if output_format == "srt" else ("txt" if output_format == "txt" else "json")
        dest = default_output_path("audio/transcripts", src.stem, ext, output_path)
        if ext == "txt":
            dest.write_text(res.get("text", "") + "\n", encoding="utf-8")
        elif ext == "srt":
            dur = probe_duration(src) or 10.0
            end_ts = _format_srt_timestamp(dur)
            dest.write_text(f"1\n00:00:00,000 --> {end_ts}\n{res.get('text', '')}\n", encoding="utf-8")
        else:
            import json as _json

            dest.write_text(_json.dumps(res, ensure_ascii=False, indent=2), encoding="utf-8")
        artifacts.append(make_artifact("file", dest, extra={"format": ext}))

    return {
        "text": res.get("text", ""),
        "language": res.get("language", language),
        "emotion": res.get("emotion", "neutral"),
        "event": res.get("event", "Speech"),
        "backend": backend,
        "elapsed_sec": res.get("elapsed_sec"),
        "artifacts": artifacts,
    }


def analyze_audio(
    settings: Settings,
    *,
    audio_path: str | Path,
    prompt: str,
    model_override: str | None = None,
) -> dict[str, Any]:
    """Cloud multimodal audio understanding via Ark Responses API (SPEECH_*)."""
    src = Path(audio_path).expanduser().resolve()
    if not src.is_file():
        raise MediaCLIError(f"Audio file not found: {src}", code="FILE_NOT_FOUND", exit_code=EXIT_USAGE)

    ep = settings.speech_endpoint(model_override)
    if not ep.ready:
        raise MediaCLIError(
            "Speech analysis endpoint not configured (need SPEECH_BASE_URL, SPEECH_API_KEY, SPEECH_MODEL).",
            code="CONFIG_MISSING",
            exit_code=EXIT_USAGE,
        )

    ext = src.suffix.lstrip(".").lower() or "mp3"
    mime = "mpeg" if ext == "mp3" else ext
    b64 = base64.b64encode(src.read_bytes()).decode("utf-8")
    data_url = f"data:audio/{mime};base64,{b64}"

    client = OpenAI(
        base_url=ep.base_url,
        api_key=ep.api_key,
        timeout=180.0,
        http_client=no_proxy_httpx_client(180.0),
    )
    log(f"Analyzing audio via {ep.model}...")
    try:
        resp = client.responses.create(
            model=ep.model,
            input=[
                {
                    "role": "user",
                    "content": [
                        {"type": "input_audio", "audio_url": data_url},
                        {"type": "input_text", "text": prompt},
                    ],
                }
            ],
        )
    except Exception as exc:
        raise MediaCLIError(f"Audio analysis failed: {exc}", code="API_ERROR", exit_code=EXIT_API) from exc

    text = getattr(resp, "output_text", "") or ""
    thinking = ""
    try:
        out0 = resp.output[0]
        if getattr(out0, "summary", None):
            thinking = out0.summary[0].text
    except Exception:
        pass

    return {
        "model": ep.model,
        "audio": str(src),
        "text": text.strip(),
        "thinking": thinking.strip() if thinking else None,
        "artifacts": [],
    }
