"""Procedural stylized BGM synthesizer with dialogue ducking support."""
from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
import scipy.io.wavfile as wav

from media_cli.core.output import default_output_path, make_artifact

BGM_STYLES = ("gufeng", "urban", "suspense", "bright", "epic")


def parse_duck_ranges(spec: str | None) -> list[tuple[float, float]]:
    if not spec or not spec.strip():
        return []
    out: list[tuple[float, float]] = []
    for part in spec.split(","):
        p = part.strip()
        if "-" not in p:
            continue
        s, e = p.split("-", 1)
        out.append((float(s.strip()), float(e.strip())))
    return out


def generate_bgm(
    *,
    style: str = "gufeng",
    duration: float = 30.0,
    duck_ranges: list[tuple[float, float]] | None = None,
    sr: int = 44100,
    output_path: str | Path | None = None,
) -> dict[str, Any]:
    dur = max(3.0, float(duration))
    t = np.linspace(0, dur, int(sr * dur), endpoint=False)
    a = np.zeros_like(t)

    scale_map = {
        "gufeng": ([73.42, 82.41, 92.50, 110.0, 123.47, 146.83], [587.33, 659.25, 739.99, 880.0, 987.77]),
        "urban": ([130.81, 146.83, 164.81, 196.0, 220.0, 261.63], [523.25, 587.33, 659.25, 783.99, 880.0]),
        "suspense": ([65.41, 77.78, 87.31, 92.50, 110.0, 123.47], [261.63, 311.13, 349.23, 369.99, 440.0]),
        "bright": ([130.81, 164.81, 196.0, 220.0, 261.63, 293.66], [523.25, 659.25, 783.99, 880.0, 1046.5]),
        "epic": ([73.42, 87.31, 110.0, 130.81, 146.83, 174.61], [293.66, 349.23, 440.0, 523.25, 587.33]),
    }
    low_notes, high_notes = scale_map.get(style, scale_map["gufeng"])

    # Sustained warm pad
    for f in low_notes[:3]:
        a += 0.015 * np.sin(2 * np.pi * f * t) * (0.7 + 0.3 * np.sin(2 * np.pi * 0.12 * t))

    def _pluck(freq: float, start: float, dur_n: float, vol: float = 0.03, decay: float = 2.5) -> None:
        s = int(start * sr)
        e = int(min((start + dur_n) * sr, len(t)))
        if s >= len(t) or e <= s:
            return
        nt = np.linspace(0, (e - s) / sr, e - s, endpoint=False)
        an = max(1, int(min(0.04, dur_n * 0.3) * sr))
        dn = max(1, e - s - an)
        env = np.concatenate([np.linspace(0, 1, an), np.exp(-decay * np.linspace(0, 4, dn))])[: e - s]
        w = np.sin(2 * np.pi * freq * nt) + 0.4 * np.sin(4 * np.pi * freq * nt) + 0.18 * np.sin(6 * np.pi * freq * nt)
        a[s:e] += vol * w * env

    cur = 0.5
    step = 0.45 if style != "suspense" else 0.75
    idx = 0
    while cur < dur - 1.5:
        f = low_notes[idx % len(low_notes)]
        _pluck(f * 2, cur, step * 1.4, vol=0.025)
        if idx % 3 == 0:
            hf = high_notes[(idx // 3) % len(high_notes)]
            _pluck(hf, cur + 0.1, step * 1.8, vol=0.02, decay=1.8)
        cur += step
        idx += 1

    # Apply dialogue ducking
    vol_env = np.ones(len(t)) * 0.45
    for s_sec, e_sec in duck_ranges or []:
        si, ei = int(max(0.0, s_sec) * sr), int(min(dur, e_sec) * sr)
        dl = ei - si
        if dl > 0:
            fd = min(int(0.4 * sr), dl // 3)
            fu = min(int(0.6 * sr), dl // 3)
            mid = max(0, dl - fd - fu)
            curve = np.concatenate([
                np.linspace(1.0, 0.2, fd),
                np.ones(mid) * 0.2,
                np.linspace(0.2, 1.0, fu),
            ])[:dl]
            vol_env[si:ei] *= curve
    a *= vol_env

    # Fade in/out
    fi, fo = min(int(2.0 * sr), len(a) // 4), min(int(3.0 * sr), len(a) // 4)
    if fi > 0:
        a[:fi] *= np.linspace(0, 1, fi)
    if fo > 0:
        a[-fo:] *= np.linspace(1, 0, fo)

    peak = float(np.max(np.abs(a)))
    if peak > 0:
        a = a / peak * 0.45

    dest = default_output_path("audio/bgm", f"bgm_{style}", "wav", output_path)
    wav.write(str(dest), sr, (a * 32767).astype(np.int16))
    return {
        "style": style,
        "duration_sec": dur,
        "sample_rate": sr,
        "path": str(dest),
        "artifacts": [make_artifact("audio", dest, extra={"duration_sec": dur, "style": style})],
    }
