#!/usr/bin/env python3
"""Isolated worker running inside research-cli/.venv-cosyvoice (mlx-audio-plus) for CosyVoice2/3."""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import numpy as np
import soundfile as sf

RESEARCH_ROOT = Path(os.environ.get("MEDIA_CLI_RESEARCH_ROOT", "/Users/chenxiang/Downloads/Git/research-cli"))
MODEL_REGISTRY = {
    "cosyvoice3": RESEARCH_ROOT / "checkpoints" / "CosyVoice3-0.5B-fp16",
    "cosyvoice2": RESEARCH_ROOT / "checkpoints" / "CosyVoice2-0.5B-fp16",
}


def _find_ffmpeg() -> str | None:
    found = shutil.which("ffmpeg")
    if found:
        return found
    for base in (RESEARCH_ROOT / ".venv" / "lib", RESEARCH_ROOT / ".venv-cosyvoice" / "lib"):
        if base.exists():
            for p in base.rglob("ffmpeg-macos*"):
                if p.is_file():
                    return str(p)
    return None


def _norm_audio(path: Path, td: Path, label: str) -> Path:
    if path.suffix.lower() in {".wav", ".mp3", ".flac"}:
        return path
    ff = _find_ffmpeg()
    if not ff:
        return path
    dst = td / f"{label}_norm.wav"
    subprocess.run(
        [ff, "-y", "-i", str(path), "-ar", "24000", "-ac", "1", str(dst)],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return dst


def _split_sentences(text: str, max_chars: int = 55) -> list[str]:
    cleaned = re.sub(r"\s+", " ", text.strip())
    if len(cleaned) <= max_chars:
        return [cleaned]
    raw_parts = re.split(r"(?<=[。！？!?；;\n])", cleaned)
    pieces: list[str] = []
    for part in raw_parts:
        p = part.strip()
        if not p:
            continue
        if len(p) <= max_chars:
            pieces.append(p)
        else:
            sub = re.split(r"(?<=[，,、：:])", p)
            buf = ""
            for sp in sub:
                if len(buf) + len(sp) <= max_chars:
                    buf += sp
                else:
                    if buf.strip():
                        pieces.append(buf.strip())
                    buf = sp
            if buf.strip():
                pieces.append(buf.strip())
    merged: list[str] = []
    for p in pieces:
        if merged and len(merged[-1]) + len(p) <= max_chars and (len(merged[-1]) < 18 or len(p) < 12):
            merged[-1] += p
        else:
            merged.append(p)
    return merged or [cleaned]


def _concat_with_pause(segments: list[np.ndarray], sr: int, pause_sec: float = 0.12) -> np.ndarray:
    if len(segments) == 1:
        return segments[0]
    fade = max(1, int(sr * 0.01))
    pause = np.zeros(int(sr * pause_sec), dtype=np.float32)
    out: list[np.ndarray] = []
    for idx, seg in enumerate(segments):
        s = seg.astype(np.float32, copy=True)
        if len(s) > fade * 2:
            ramp = np.linspace(0.0, 1.0, fade, dtype=np.float32)
            s[:fade] *= ramp
            s[-fade:] *= ramp[::-1]
        out.append(s)
        if idx < len(segments) - 1:
            out.append(pause)
    return np.concatenate(out)


def main() -> int:
    payload = json.loads(sys.stdin.read())
    mode = payload.get("mode", "clone")
    model_key = payload.get("model", "cosyvoice3")
    model_dir = MODEL_REGISTRY.get(model_key)
    if not model_dir or not model_dir.exists():
        raise FileNotFoundError(f"CosyVoice checkpoint not found: {model_key} -> {model_dir}")

    out_path = Path(payload["output_path"]).expanduser().resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    ref_audio = Path(payload["ref_audio"]).expanduser().resolve()
    if not ref_audio.is_file():
        raise FileNotFoundError(f"Reference audio not found: {ref_audio}")

    import mlx.core as mx
    from mlx_audio.tts.generate import load_audio
    from mlx_audio.tts.utils import load_model

    t0 = time.time()
    model = load_model(model_path=str(model_dir))
    sr = int(model.sample_rate)
    device_str = str(mx.default_device())

    with tempfile.TemporaryDirectory(prefix="mc_cv_") as td:
        tmp = Path(td)
        norm_ref = _norm_audio(ref_audio, tmp, "ref")
        ref_arr = load_audio(str(norm_ref), sample_rate=sr, volume_normalize=False)
        speed = max(0.5, min(2.0, float(payload.get("speed", 1.0))))
        lang_code = payload.get("lang_code", "zh") or "zh"
        instruct = (payload.get("instruct_text") or "").strip()

        if mode == "convert":
            src_audio = Path(payload["source_audio"]).expanduser().resolve()
            if not src_audio.is_file():
                raise FileNotFoundError(f"Source audio not found: {src_audio}")
            norm_src = _norm_audio(src_audio, tmp, "src")
            src_arr = load_audio(str(norm_src), sample_rate=sr, volume_normalize=False)
            results = model.generate(
                text="",
                speed=speed,
                lang_code=lang_code,
                ref_audio=ref_arr,
                source_audio=src_arr,
                verbose=False,
            )
            chunks = [np.asarray(r.audio, dtype=np.float32).reshape(-1) for r in results]
            if not chunks:
                raise RuntimeError("CosyVoice voice conversion returned empty audio.")
            full_audio = np.concatenate(chunks)
            chunk_count = 1
        else:
            text = (payload.get("text") or "").strip()
            ref_text = (payload.get("ref_text") or "").strip()
            sentences = _split_sentences(text, max_chars=55)
            sent_audios: list[np.ndarray] = []
            for sent in sentences:
                gen_kwargs = {
                    "text": sent,
                    "speed": speed,
                    "lang_code": lang_code,
                    "ref_audio": ref_arr,
                    "verbose": False,
                }
                if instruct:
                    gen_kwargs["instruct_text"] = instruct
                if ref_text:
                    gen_kwargs["ref_text"] = ref_text
                results = model.generate(**gen_kwargs)
                chunks = [np.asarray(r.audio, dtype=np.float32).reshape(-1) for r in results]
                if chunks:
                    sent_audios.append(np.concatenate(chunks))
            if not sent_audios:
                raise RuntimeError("CosyVoice synthesis returned empty audio.")
            full_audio = _concat_with_pause(sent_audios, sr, pause_sec=0.12)
            chunk_count = len(sentences)

        if out_path.suffix.lower() == ".mp3":
            tmp_wav = tmp / "out.wav"
            sf.write(str(tmp_wav), full_audio, sr)
            ff = _find_ffmpeg()
            if not ff:
                raise RuntimeError("ffmpeg required to export mp3 from CosyVoice worker.")
            subprocess.run(
                [ff, "-y", "-hide_banner", "-loglevel", "error", "-i", str(tmp_wav), "-b:a", "192k", str(out_path)],
                check=True,
            )
        else:
            sf.write(str(out_path), full_audio, sr)

    mx.clear_cache()
    elapsed = round(time.time() - t0, 2)
    duration = round(len(full_audio) / sr, 2)
    print(
        json.dumps(
            {
                "ok": True,
                "mode": mode,
                "model": model_key,
                "device": device_str,
                "chunks": chunk_count,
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
