#!/usr/bin/env python3
"""Isolated worker running inside research-cli/.venv-tts (mlx-audio) for Qwen3-TTS VoiceDesign."""
from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path

import numpy as np
import soundfile as sf

RESEARCH_ROOT = Path(os.environ.get("MEDIA_CLI_RESEARCH_ROOT", "/Users/chenxiang/Downloads/Git/research-cli"))
DEFAULT_MODEL_DIR = RESEARCH_ROOT / "checkpoints" / "Qwen3-TTS-12Hz-1.7B-VoiceDesign-bf16"


def main() -> int:
    payload = json.loads(sys.stdin.read())
    text = (payload.get("text") or "").strip()
    instruct = (payload.get("instruct") or "").strip()
    language = payload.get("language") or "Chinese"
    out_path = Path(payload["output_path"]).expanduser().resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)

    model_dir = Path(payload.get("model_dir") or DEFAULT_MODEL_DIR)
    if not model_dir.exists():
        raise FileNotFoundError(f"Qwen3-TTS VoiceDesign checkpoint not found: {model_dir}")

    import mlx.core as mx
    from mlx_audio.tts.utils import load_model

    t0 = time.time()
    model = load_model(str(model_dir))
    sr = int(getattr(model, "sample_rate", 24000))

    if hasattr(model, "generate_voice_design"):
        results = model.generate_voice_design(text=text, language=language, instruct=instruct)
    else:
        results = model.generate(text=text, lang_code=language, instruct=instruct)

    chunks = [np.asarray(r.audio, dtype=np.float32).reshape(-1) for r in results]
    if not chunks:
        raise RuntimeError("Qwen3-TTS returned empty audio.")
    audio = np.concatenate(chunks)
    sf.write(str(out_path), audio, sr)
    mx.clear_cache()

    elapsed = round(time.time() - t0, 2)
    duration = round(len(audio) / sr, 2)
    print(
        json.dumps(
            {
                "ok": True,
                "model": model_dir.name,
                "output_path": str(out_path),
                "sample_rate": sr,
                "duration_sec": duration,
                "elapsed_sec": elapsed,
            },
            ensure_ascii=False,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
