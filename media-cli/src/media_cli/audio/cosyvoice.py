"""Local Apple MLX CosyVoice2 / CosyVoice3 voice cloning, instruct TTS, and voice conversion."""
from __future__ import annotations

from pathlib import Path
from typing import Any

import httpx

from media_cli.audio.profiles import resolve_profile
from media_cli.audio.stt_analyze import transcribe_audio
from media_cli.core.config import Settings
from media_cli.core.ffmpeg import probe_duration
from media_cli.core.output import (
    EXIT_USAGE,
    MediaCLIError,
    default_output_path,
    log,
    make_artifact,
)
from media_cli.core.runtime import run_worker_json
from media_cli.core.services import probe_service


def clone_voice(
    settings: Settings,
    *,
    text: str,
    ref_audio: str | None = None,
    ref_text: str = "",
    voice_profile: str | None = None,
    instruct_text: str = "",
    model: str = "cosyvoice3",
    lang_code: str = "zh",
    speed: float = 1.0,
    output_path: str | Path | None = None,
    prefer_resident: bool = True,
) -> dict[str, Any]:
    clean_text = (text or "").strip()
    if not clean_text:
        raise MediaCLIError("Text to synthesize cannot be empty.", code="INVALID_ARGS", exit_code=EXIT_USAGE)

    resolved_ref = ref_audio
    resolved_ref_text = (ref_text or "").strip()
    profile_used = None
    if voice_profile:
        prof = resolve_profile(settings, voice_profile)
        profile_used = prof["id"]
        resolved_ref = prof["audio_path"]
        if not resolved_ref_text:
            resolved_ref_text = prof.get("ref_text", "")

    if not resolved_ref:
        raise MediaCLIError(
            "Provide --ref-audio or --voice-profile for voice cloning.",
            code="INVALID_ARGS",
            exit_code=EXIT_USAGE,
        )
    ref_path = Path(resolved_ref).expanduser().resolve()
    if not ref_path.is_file():
        raise MediaCLIError(f"Reference audio not found: {ref_path}", code="FILE_NOT_FOUND", exit_code=EXIT_USAGE)

    # Auto-transcribe ref_audio when ref_text is omitted (unless instruct-only mode)
    auto_transcribed = False
    if not resolved_ref_text and not instruct_text.strip():
        log("No --ref-text supplied; auto-transcribing reference audio via SenseVoiceSmall...")
        tr = transcribe_audio(settings, audio_path=ref_path)
        resolved_ref_text = tr.get("text", "").strip()
        auto_transcribed = True
        log(f"Auto-transcribed ref_text: {resolved_ref_text[:80]}")

    dest = default_output_path("audio/cloned", f"clone_{model}", "wav", output_path)
    backend = "worker"
    res: dict[str, Any] | None = None

    # Use resident CosyVoice service @8102 when available for zero cold-start latency
    can_use_resident = (
        prefer_resident
        and not instruct_text.strip()
        and dest.suffix.lower() == ".wav"
        and bool(resolved_ref_text)
    )
    if can_use_resident:
        st = probe_service("tts", timeout=0.8)
        if st.get("running"):
            try:
                log(f"Cloning via resident CosyVoice service ({st['url']}, model={model})...")
                with httpx.Client(trust_env=False, timeout=600.0) as client:
                    resp = client.post(
                        f"{st['url']}/synthesize",
                        json={
                            "model": model,
                            "text": clean_text,
                            "ref_audio": str(ref_path),
                            "ref_text": resolved_ref_text,
                            "output_path": str(dest),
                            "speed": speed,
                            "lang_code": lang_code,
                        },
                    )
                    if resp.status_code == 200:
                        res = resp.json()
                        backend = "resident:8102"
            except Exception as exc:
                log(f"Resident CosyVoice failed ({exc}), falling back to isolated worker...")

    if res is None:
        log(f"Cloning via isolated .venv-cosyvoice worker (model={model})...")
        res = run_worker_json(
            settings,
            "cosyvoice",
            "cosyvoice_worker.py",
            {
                "mode": "clone",
                "model": model,
                "text": clean_text,
                "ref_audio": str(ref_path),
                "ref_text": resolved_ref_text,
                "instruct_text": instruct_text.strip(),
                "lang_code": lang_code,
                "speed": speed,
                "output_path": str(dest),
            },
            timeout=900,
        )

    dur = res.get("duration_sec") or probe_duration(dest)
    return {
        "model": model,
        "backend": backend,
        "profile": profile_used,
        "ref_audio": str(ref_path),
        "ref_text": resolved_ref_text,
        "auto_transcribed_ref": auto_transcribed,
        "duration_sec": dur,
        "sample_rate": res.get("sample_rate"),
        "chunks": res.get("chunks"),
        "path": str(dest),
        "artifacts": [make_artifact("audio", dest, extra={"duration_sec": dur, "model": model})],
    }


def convert_voice(
    settings: Settings,
    *,
    source_audio: str | Path,
    ref_audio: str | Path | None = None,
    voice_profile: str | None = None,
    model: str = "cosyvoice2",
    output_path: str | Path | None = None,
) -> dict[str, Any]:
    src = Path(source_audio).expanduser().resolve()
    if not src.is_file():
        raise MediaCLIError(f"Source audio not found: {src}", code="FILE_NOT_FOUND", exit_code=EXIT_USAGE)

    resolved_ref = str(ref_audio) if ref_audio else ""
    if voice_profile:
        resolved_ref = resolve_profile(settings, voice_profile)["audio_path"]
    if not resolved_ref:
        raise MediaCLIError("Provide --ref-audio or --voice-profile.", code="INVALID_ARGS", exit_code=EXIT_USAGE)

    ref_path = Path(resolved_ref).expanduser().resolve()
    if not ref_path.is_file():
        raise MediaCLIError(f"Reference audio not found: {ref_path}", code="FILE_NOT_FOUND", exit_code=EXIT_USAGE)

    dest = default_output_path("audio/converted", f"vc_{model}", "wav", output_path)
    log(f"Voice conversion via isolated .venv-cosyvoice worker (model={model})...")
    res = run_worker_json(
        settings,
        "cosyvoice",
        "cosyvoice_worker.py",
        {
            "mode": "convert",
            "model": model,
            "source_audio": str(src),
            "ref_audio": str(ref_path),
            "output_path": str(dest),
        },
        timeout=600,
    )
    dur = res.get("duration_sec") or probe_duration(dest)
    return {
        "model": model,
        "source_audio": str(src),
        "ref_audio": str(ref_path),
        "duration_sec": dur,
        "path": str(dest),
        "artifacts": [make_artifact("audio", dest, extra={"duration_sec": dur, "model": model})],
    }
