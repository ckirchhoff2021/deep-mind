"""FFmpeg discovery and media probing utilities."""
from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path

from media_cli.core.config import research_root
from media_cli.core.output import EXIT_RUNTIME, MediaCLIError


def _ffmpeg_works(exe: str) -> bool:
    try:
        proc = subprocess.run([exe, "-version"], capture_output=True, timeout=10)
        return proc.returncode == 0
    except Exception:
        return False


def find_ffmpeg() -> str | None:
    """Locate a working ffmpeg binary (FFMPEG_PATH -> imageio_ffmpeg -> system PATH -> research-cli venv)."""
    import os

    env_ff = os.environ.get("FFMPEG_PATH", "").strip()
    if env_ff and Path(env_ff).is_file() and _ffmpeg_works(env_ff):
        return env_ff

    try:
        import imageio_ffmpeg  # type: ignore

        bundled = imageio_ffmpeg.get_ffmpeg_exe()
        if bundled and Path(bundled).is_file() and _ffmpeg_works(bundled):
            return bundled
    except Exception:
        pass

    found = shutil.which("ffmpeg")
    if found and _ffmpeg_works(found):
        return found

    rr = research_root()
    for base in (rr / ".venv" / "lib", rr / ".venv-cosyvoice" / "lib"):
        if base.exists():
            for p in base.rglob("ffmpeg-macos*"):
                if p.is_file() and _ffmpeg_works(str(p)):
                    return str(p)
    return None


def require_ffmpeg() -> str:
    ff = find_ffmpeg()
    if not ff:
        raise MediaCLIError(
            "No working ffmpeg binary found (install imageio-ffmpeg or set FFMPEG_PATH).",
            code="FFMPEG_MISSING",
            exit_code=EXIT_RUNTIME,
        )
    return ff


def probe_duration(path: str | Path, ffmpeg_exe: str | None = None) -> float:
    """Return media duration in seconds using ffmpeg -i (0.0 if unknown)."""
    ff = ffmpeg_exe or find_ffmpeg()
    if not ff:
        return 0.0
    try:
        proc = subprocess.run(
            [ff, "-hide_banner", "-i", str(path)],
            capture_output=True,
            text=True,
            timeout=20,
        )
        m = re.search(r"Duration:\s*(\d+):(\d+):(\d+\.\d+)", proc.stderr)
        if m:
            h, mm, ss = m.groups()
            return round(int(h) * 3600 + int(mm) * 60 + float(ss), 3)
    except Exception:
        pass
    return 0.0


def has_audio_stream(path: str | Path, ffmpeg_exe: str | None = None) -> bool:
    ff = ffmpeg_exe or find_ffmpeg()
    if not ff:
        return False
    try:
        proc = subprocess.run(
            [ff, "-hide_banner", "-i", str(path)],
            capture_output=True,
            text=True,
            timeout=20,
        )
        return "Audio:" in proc.stderr
    except Exception:
        return False
