"""Local Apple MLX Qwen3-TTS VoiceDesign synthesis via .venv-tts."""
from __future__ import annotations

from pathlib import Path
from typing import Any

from media_cli.core.config import Settings
from media_cli.core.output import EXIT_USAGE, MediaCLIError, default_output_path, log, make_artifact
from media_cli.core.runtime import run_worker_json


def design_voice(
    settings: Settings,
    *,
    text: str,
    instruct: str,
    language: str = "Chinese",
    output_path: str | Path | None = None,
) -> dict[str, Any]:
    if not text.strip():
        raise MediaCLIError("Text cannot be empty.", code="INVALID_ARGS", exit_code=EXIT_USAGE)
    if not instruct.strip():
        raise MediaCLIError("--instruct voice description is required.", code="INVALID_ARGS", exit_code=EXIT_USAGE)

    dest = default_output_path("audio/designed", "voice_design", "wav", output_path)
    log("Synthesizing designed voice via isolated .venv-tts Qwen3-TTS worker...")
    res = run_worker_json(
        settings,
        "tts",
        "qwen_tts_worker.py",
        {
            "text": text.strip(),
            "instruct": instruct.strip(),
            "language": language,
            "output_path": str(dest),
            "model_dir": str(settings.checkpoints_dir / "Qwen3-TTS-12Hz-1.7B-VoiceDesign-bf16"),
        },
        timeout=600,
    )
    return {
        "model": res.get("model", "Qwen3-TTS-12Hz-1.7B-VoiceDesign-bf16"),
        "duration_sec": res.get("duration_sec"),
        "sample_rate": res.get("sample_rate"),
        "path": str(dest),
        "artifacts": [make_artifact("audio", dest, extra={"duration_sec": res.get("duration_sec")})],
    }
