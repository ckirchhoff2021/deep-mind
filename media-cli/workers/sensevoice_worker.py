#!/usr/bin/env python3
"""Isolated worker running inside research-cli/.venv-tts (mlx-audio) for SenseVoiceSmall STT."""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import wave
from pathlib import Path

RESEARCH_ROOT = Path(os.environ.get("MEDIA_CLI_RESEARCH_ROOT", "/Users/chenxiang/Downloads/Git/research-cli"))
DEFAULT_MODEL_DIR = RESEARCH_ROOT / "checkpoints" / "SenseVoiceSmall"


def _find_ffmpeg() -> str | None:
    found = shutil.which("ffmpeg")
    if found:
        return found
    for base in (RESEARCH_ROOT / ".venv" / "lib", RESEARCH_ROOT / ".venv-tts" / "lib"):
        if base.exists():
            for p in base.rglob("ffmpeg-macos*"):
                if p.is_file():
                    return str(p)
    return None


def _is_16k_mono_pcm_wav(path: Path) -> bool:
    if path.suffix.lower() != ".wav":
        return False
    try:
        with wave.open(str(path), "rb") as wf:
            return wf.getframerate() == 16000 and wf.getnchannels() == 1 and wf.getsampwidth() == 2
    except Exception:
        return False


def _ensure_wav_16k(src: Path, td: Path) -> Path:
    if _is_16k_mono_pcm_wav(src):
        return src
    ff = _find_ffmpeg()
    if not ff:
        return src
    dst = td / "norm_16k.wav"
    subprocess.run(
        [ff, "-y", "-i", str(src), "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", str(dst)],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return dst


def main() -> int:
    payload = json.loads(sys.stdin.read())
    audio_path = Path(payload["audio"]).expanduser().resolve()
    if not audio_path.is_file():
        raise FileNotFoundError(f"Audio file not found: {audio_path}")
    model_dir = Path(payload.get("model_dir") or DEFAULT_MODEL_DIR)
    if not model_dir.exists():
        raise FileNotFoundError(f"SenseVoiceSmall checkpoint not found: {model_dir}")

    language = payload.get("language", "auto")
    use_itn = bool(payload.get("use_itn", True))

    import mlx.core as mx
    from mlx_audio.stt.models.sensevoice import ModelConfig
    from mlx_audio.stt.models.sensevoice.sensevoice import SenseVoiceSmall

    t0 = time.time()
    config = ModelConfig.from_dict(json.loads((model_dir / "config.json").read_text(encoding="utf-8")))
    model = SenseVoiceSmall(config)
    weights = mx.load(str(model_dir / "model.safetensors"))
    weights = SenseVoiceSmall.sanitize(weights)
    weights = {k: v.astype(mx.float32) for k, v in weights.items()}
    model.load_weights(list(weights.items()), strict=False)
    mx.eval(model.parameters())
    model = SenseVoiceSmall.post_load_hook(model, model_dir)

    with tempfile.TemporaryDirectory(prefix="mc_sv_") as td:
        wav_path = _ensure_wav_16k(audio_path, Path(td))
        result = model.generate(str(wav_path), language=language, use_itn=use_itn)

    elapsed = round(time.time() - t0, 2)
    seg = result.segments[0] if getattr(result, "segments", None) else {}
    print(
        json.dumps(
            {
                "ok": True,
                "text": (result.text or "").strip(),
                "language": seg.get("language", language),
                "emotion": seg.get("emotion", "neutral"),
                "event": seg.get("event", "Speech"),
                "elapsed_sec": elapsed,
            },
            ensure_ascii=False,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
