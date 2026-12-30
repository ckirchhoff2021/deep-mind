"""Video concatenation with uniform ffmpeg encoding and optional title/chapter cards."""
from __future__ import annotations

import json
import re
import subprocess
import tempfile
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFont

from media_cli.core.ffmpeg import has_audio_stream, probe_duration, require_ffmpeg
from media_cli.core.output import (
    EXIT_RUNTIME,
    EXIT_USAGE,
    MediaCLIError,
    default_output_path,
    log,
    make_artifact,
)

FONT_CANDIDATES = (
    "/Library/Fonts/Arial Unicode.ttf",
    "/System/Library/Fonts/Hiragino Sans GB.ttc",
    "/System/Library/Fonts/STHeiti Medium.ttc",
    "/System/Library/Fonts/PingFang.ttc",
)


def _load_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for fp in FONT_CANDIDATES:
        if Path(fp).exists():
            try:
                return ImageFont.truetype(fp, size)
            except Exception:
                continue
    return ImageFont.load_default()


def _make_card_video(ffmpeg: str, img_path: Path, out_mp4: Path, big: str, small: str, w: int, h: int, fps: int, dur: float) -> None:
    img = Image.new("RGB", (w, h), (22, 28, 44))
    draw = ImageDraw.Draw(img)
    draw.rectangle((0, 0, w, 8), fill=(246, 200, 96))
    draw.rectangle((0, h - 8, w, h), fill=(246, 200, 96))

    def _center(cy: float, text: str, fnt: Any, fill: tuple[int, int, int]) -> None:
        box = draw.textbbox((0, 0), text, font=fnt)
        tw, th = box[2] - box[0], box[3] - box[1]
        draw.text(((w - tw) / 2 - box[0], cy - th / 2 - box[1]), text, font=fnt, fill=fill)

    if small:
        _center(h / 2 - 75, small, _load_font(max(24, w // 32)), (250, 214, 130))
    _center(h / 2 + (16 if small else 0), big, _load_font(max(36, w // 20)), (255, 255, 255))
    img.save(img_path, quality=92)

    cmd = [
        ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
        "-loop", "1", "-t", str(dur), "-i", str(img_path),
        "-f", "lavfi", "-t", str(dur), "-i", "anullsrc=r=48000:cl=stereo",
        "-vf", f"scale={w}:{h},setsar=1,fps={fps},format=yuv420p",
        "-c:v", "libx264", "-preset", "fast", "-crf", "20",
        "-c:a", "aac", "-ar", "48000", "-ac", "2", "-b:a", "160k",
        "-shortest", str(out_mp4),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        raise MediaCLIError(f"Card video creation failed: {proc.stderr[-300:]}", code="FFMPEG_ERROR", exit_code=EXIT_RUNTIME)


def _encode_uniform(ffmpeg: str, src: Path, dst: Path, w: int, h: int, fps: int) -> None:
    vf = (
        f"scale={w}:{h}:force_original_aspect_ratio=decrease,"
        f"pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps={fps},format=yuv420p"
    )
    cmd = [ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-i", str(src)]
    if not has_audio_stream(src, ffmpeg):
        cmd += ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-shortest"]
    cmd += [
        "-vf", vf, "-r", str(fps),
        "-c:v", "libx264", "-preset", "medium", "-crf", "20",
        "-c:a", "aac", "-ar", "48000", "-ac", "2", "-b:a", "160k",
        "-movflags", "+faststart", str(dst),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        raise MediaCLIError(f"Encoding clip {src.name} failed: {proc.stderr[-300:]}", code="FFMPEG_ERROR", exit_code=EXIT_RUNTIME)


def _natural_key(path: Path) -> list[int | str]:
    return [int(p) if p.isdigit() else p for p in re.split(r"(\d+)", path.as_posix())]


def _escape_concat_path(path: Path) -> str:
    return path.as_posix().replace("'", "'\\''")


def concat_videos(
    *,
    clips: list[str] | None = None,
    clips_dir: str | Path | None = None,
    manifest: str | Path | None = None,
    output_path: str | Path | None = None,
    title: str | None = None,
    cards: bool = False,
    width: int = 1280,
    height: int = 720,
    fps: int = 24,
    card_duration: float = 2.0,
    reencode_final: bool = False,
) -> dict[str, Any]:
    ffmpeg = require_ffmpeg()
    entries: list[dict[str, str]] = []

    dest = default_output_path("videos/concat", "concat", "mp4", output_path)
    if manifest:
        data = json.loads(Path(manifest).expanduser().read_text(encoding="utf-8"))
        for item in data.get("items", []):
            p = Path(item["path"])
            if p.is_file():
                entries.append({"path": str(p), "title": item.get("title", p.stem), "theme": item.get("theme", "")})
    elif clips:
        for c in clips:
            p = Path(c).expanduser().resolve()
            if not p.is_file():
                raise MediaCLIError(f"Clip not found: {p}", code="FILE_NOT_FOUND", exit_code=EXIT_USAGE)
            entries.append({"path": str(p), "title": p.stem, "theme": ""})
    elif clips_dir:
        cdir = Path(clips_dir).expanduser().resolve()
        if not cdir.is_dir():
            raise MediaCLIError(f"Clips directory not found: {cdir}", code="DIR_NOT_FOUND", exit_code=EXIT_USAGE)
        for p in sorted(cdir.rglob("*.mp4"), key=_natural_key):
            if p.resolve() == dest:
                continue
            if p.stat().st_size > 10_000:
                entries.append({"path": str(p), "title": p.stem, "theme": p.parent.name})
    else:
        raise MediaCLIError("Provide --manifest, --clip, or --clips-dir.", code="INVALID_ARGS", exit_code=EXIT_USAGE)

    if not entries:
        raise MediaCLIError("No valid video clips found to concatenate.", code="NO_INPUTS", exit_code=EXIT_USAGE)

    log(f"Concatenating {len(entries)} clips -> {dest} ({width}x{height}@{fps}fps)")

    with tempfile.TemporaryDirectory(prefix="mc_concat_") as td:
        tmp = Path(td)
        seg_paths: list[Path] = []
        seq = 0

        if cards and title:
            out_c = tmp / f"{seq:04d}_intro.mp4"
            _make_card_video(ffmpeg, tmp / "intro.jpg", out_c, title, "", width, height, fps, card_duration + 0.5)
            seg_paths.append(out_c)
            seq += 1

        for idx, ent in enumerate(entries, start=1):
            if cards:
                out_c = tmp / f"{seq:04d}_card.mp4"
                _make_card_video(ffmpeg, tmp / f"c{seq}.jpg", out_c, ent["title"], ent.get("theme", ""), width, height, fps, card_duration)
                seg_paths.append(out_c)
                seq += 1
            norm_p = tmp / f"{seq:04d}_clip.mp4"
            _encode_uniform(ffmpeg, Path(ent["path"]), norm_p, width, height, fps)
            seg_paths.append(norm_p)
            seq += 1

        if cards and title:
            out_c = tmp / f"{seq:04d}_outro.mp4"
            _make_card_video(ffmpeg, tmp / "outro.jpg", out_c, "THE END", title, width, height, fps, card_duration)
            seg_paths.append(out_c)

        list_txt = tmp / "list.txt"
        list_txt.write_text("\n".join(f"file '{_escape_concat_path(p)}'" for p in seg_paths), encoding="utf-8")

        cmd = [ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(list_txt)]
        if reencode_final:
            cmd += ["-c:v", "libx264", "-preset", "medium", "-crf", "20", "-c:a", "aac", "-b:a", "160k"]
        else:
            cmd += ["-c", "copy"]
        cmd += ["-movflags", "+faststart", str(dest)]
        proc = subprocess.run(cmd, capture_output=True, text=True)
        if proc.returncode != 0:
            raise MediaCLIError(f"FFmpeg concat failed: {proc.stderr[-300:]}", code="FFMPEG_ERROR", exit_code=EXIT_RUNTIME)

    dur = probe_duration(dest, ffmpeg)
    return {
        "path": str(dest),
        "clip_count": len(entries),
        "duration_sec": dur,
        "resolution": f"{width}x{height}",
        "artifacts": [make_artifact("video", dest, extra={"duration_sec": dur})],
    }
