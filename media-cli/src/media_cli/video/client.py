"""Volcengine Ark Seedance 2.0 & 2.6 video generation client with async submit/status/wait."""
from __future__ import annotations

import base64
import json
import time
from io import BytesIO
from pathlib import Path
from typing import Any

import requests
from PIL import Image, ImageOps
from volcenginesdkarkruntime import Ark

from media_cli.core.config import Settings, no_proxy_httpx_client, strip_proxy_env
from media_cli.core.ffmpeg import probe_duration
from media_cli.core.output import (
    EXIT_API,
    EXIT_TIMEOUT,
    EXIT_USAGE,
    MediaCLIError,
    default_output_path,
    log,
    make_artifact,
)

VALID_RATIOS = ("adaptive", "16:9", "9:16", "1:1", "3:4", "4:3", "21:9")
VALID_RESOLUTIONS = ("480p", "720p", "1080p")


def _image_to_data_url(image_path: str | Path, fmt: str = "jpeg") -> str:
    with Image.open(image_path) as raw:
        im = ImageOps.exif_transpose(raw)
        if im.mode != "RGB":
            rgba = im.convert("RGBA")
            bg = Image.new("RGB", rgba.size, (255, 255, 255))
            bg.paste(rgba, mask=rgba.split()[-1])
            im = bg
        buf = BytesIO()
        im.save(buf, format=fmt, quality=92)
    b64 = base64.b64encode(buf.getvalue()).decode("utf-8")
    return f"data:image/{fmt};base64,{b64}"


def _audio_to_data_url(audio_path: str | Path) -> str:
    p = Path(audio_path)
    ext = p.suffix.lstrip(".").lower() or "mp3"
    if ext == "mp3":
        mime = "mpeg"
    else:
        mime = ext
    b64 = base64.b64encode(p.read_bytes()).decode("utf-8")
    return f"data:audio/{mime};base64,{b64}"


def encode_image_item(source: str, role: str) -> dict[str, Any]:
    s = source.strip()
    if s.startswith(("http://", "https://", "data:image/")):
        return {"type": "image_url", "image_url": {"url": s}, "role": role}
    p = Path(s).expanduser()
    if p.is_file():
        return {"type": "image_url", "image_url": {"url": _image_to_data_url(p)}, "role": role}
    raise MediaCLIError(f"Invalid image path or URL: {source}", code="INVALID_IMAGE", exit_code=EXIT_USAGE)


def encode_video_item(source: str) -> dict[str, Any]:
    s = source.strip()
    if s.startswith(("http://", "https://")):
        return {"type": "video_url", "video_url": {"url": s}, "role": "reference_video"}
    raise MediaCLIError(
        f"Reference video must be an http(s) URL (got: {source})",
        code="INVALID_VIDEO",
        exit_code=EXIT_USAGE,
    )


def encode_audio_item(source: str) -> dict[str, Any]:
    s = source.strip()
    if s.startswith(("http://", "https://", "data:audio/")):
        return {"type": "audio_url", "audio_url": {"url": s}, "role": "reference_audio"}
    p = Path(s).expanduser()
    if p.is_file():
        return {"type": "audio_url", "audio_url": {"url": _audio_to_data_url(p)}, "role": "reference_audio"}
    raise MediaCLIError(f"Invalid audio path or URL: {source}", code="INVALID_AUDIO", exit_code=EXIT_USAGE)


def parse_csv_items(items: list[str] | None) -> list[str]:
    if not items:
        return []
    out: list[str] = []
    for raw in items:
        for part in str(raw).split(","):
            s = part.strip()
            if s:
                out.append(s)
    return out


def _classify_video_error(msg: str) -> MediaCLIError:
    if any(k in msg for k in ("Sensitive", "Privacy", "Policy", "copyright", "审核", "隐私")):
        return MediaCLIError(msg, code="POLICY_VIOLATION", exit_code=EXIT_API)
    return MediaCLIError(msg, code="API_ERROR", exit_code=EXIT_API)


def download_video(url: str, output_path: str | Path | None = None, prefix: str = "seedance") -> Path:
    dest = default_output_path("videos/generated", prefix, "mp4", output_path)
    resp = requests.get(url, timeout=300)
    resp.raise_for_status()
    dest.write_bytes(resp.content)
    return dest


class VideoClient:
    """Unified Seedance 2.6 / 2.0 client over Volcengine Ark."""

    def __init__(self, settings: Settings, model_spec: str | None = None, timeout: float = 180.0) -> None:
        ep = settings.video_endpoint(model_spec)
        if not ep.ready:
            raise MediaCLIError(
                f"Video model '{ep.alias}' is not configured in .env "
                "(check SEEDANCE_2_6_* for seedance2.6 or VIDEO_GEN_* for seedance2.0).",
                code="CONFIG_MISSING",
                exit_code=EXIT_USAGE,
            )
        self.endpoint = ep
        try:
            self.client = Ark(
                base_url=ep.base_url,
                api_key=ep.api_key,
                timeout=timeout,
                http_client=no_proxy_httpx_client(timeout),
            )
        except TypeError:
            strip_proxy_env()
            self.client = Ark(base_url=ep.base_url, api_key=ep.api_key, timeout=timeout)

    def build_content(
        self,
        prompt: str,
        *,
        first_frame: str | None = None,
        last_frame: str | None = None,
        images: list[str] | None = None,
        videos: list[str] | None = None,
        audios: list[str] | None = None,
    ) -> list[dict[str, Any]]:
        content: list[dict[str, Any]] = [{"type": "text", "text": prompt}]
        if first_frame:
            content.append(encode_image_item(first_frame, "first_frame"))
        if last_frame:
            content.append(encode_image_item(last_frame, "last_frame"))
        for img in images or []:
            content.append(encode_image_item(img, "reference_image"))
        for vid in videos or []:
            content.append(encode_video_item(vid))
        for aud in audios or []:
            content.append(encode_audio_item(aud))
        return content

    def create_task(
        self,
        prompt: str,
        *,
        first_frame: str | None = None,
        last_frame: str | None = None,
        images: list[str] | None = None,
        videos: list[str] | None = None,
        audios: list[str] | None = None,
        generate_audio: bool = True,
        ratio: str = "adaptive",
        duration: int = 5,
        frames: int = -1,
        resolution: str = "720p",
        watermark: bool = False,
        extra_params: dict[str, Any] | None = None,
    ) -> str:
        content = self.build_content(
            prompt,
            first_frame=first_frame,
            last_frame=last_frame,
            images=images,
            videos=videos,
            audios=audios,
        )
        kwargs: dict[str, Any] = {
            "model": self.endpoint.model,
            "content": content,
            "generate_audio": generate_audio,
            "ratio": ratio,
            "resolution": resolution,
            "watermark": watermark,
        }
        if frames and frames > 0:
            kwargs["frames"] = frames
        else:
            kwargs["duration"] = duration
        if extra_params:
            kwargs.update(extra_params)

        log(
            f"Submitting video task model={self.endpoint.alias} ({self.endpoint.model}) "
            f"ratio={ratio} res={resolution} dur={duration}s audio={generate_audio}"
        )
        try:
            res = self.client.content_generation.tasks.create(**kwargs)
        except Exception as exc:
            raise _classify_video_error(str(exc)) from exc
        return str(res.id)

    def get_task(self, task_id: str) -> dict[str, Any]:
        try:
            res = self.client.content_generation.tasks.get(task_id=task_id)
        except Exception as exc:
            raise _classify_video_error(str(exc)) from exc

        status = str(getattr(res, "status", "unknown"))
        video_url = None
        content = getattr(res, "content", None)
        if content is not None:
            video_url = getattr(content, "video_url", None)
        error_obj = getattr(res, "error", None)
        error_str = str(error_obj) if error_obj else None
        return {
            "task_id": task_id,
            "model": self.endpoint.alias,
            "endpoint_model": self.endpoint.model,
            "status": status,
            "video_url": video_url,
            "error": error_str,
        }

    def wait_task(
        self,
        task_id: str,
        *,
        timeout_s: int = 1800,
        output_path: str | Path | None = None,
        prefix: str | None = None,
    ) -> dict[str, Any]:
        t0 = time.time()
        intervals = (5, 6, 8, 10, 12)
        attempt = 0
        while True:
            info = self.get_task(task_id)
            status = info["status"]
            if status == "succeeded":
                url = info.get("video_url")
                if not url:
                    raise MediaCLIError("Video task succeeded without video_url.", code="EMPTY_RESPONSE", exit_code=EXIT_API)
                dest = download_video(url, output_path=output_path, prefix=prefix or self.endpoint.alias)
                dur = probe_duration(dest)
                info["path"] = str(dest)
                info["duration_sec"] = dur
                info["artifact"] = make_artifact("video", dest, url=url, extra={"duration_sec": dur})
                log(f"Task {task_id} succeeded -> {dest} ({dur:.1f}s)")
                return info
            if status in ("failed", "cancelled", "expired"):
                raise _classify_video_error(f"Video task {task_id} {status}: {info.get('error')}")
            elapsed = time.time() - t0
            if elapsed > timeout_s:
                raise MediaCLIError(
                    f"Video task {task_id} timed out after {timeout_s}s (last status: {status}). "
                    f"Resume later with: media-cli video wait {task_id} --model {self.endpoint.alias}",
                    code="TIMEOUT",
                    exit_code=EXIT_TIMEOUT,
                    details={"task_id": task_id, "status": status, "model": self.endpoint.alias},
                )
            wait_s = intervals[min(attempt, len(intervals) - 1)]
            attempt += 1
            log(f"Task {task_id}: {status} ({elapsed:.0f}s elapsed), polling in {wait_s}s...")
            time.sleep(wait_s)

    def generate(
        self,
        prompt: str,
        *,
        first_frame: str | None = None,
        last_frame: str | None = None,
        images: list[str] | None = None,
        videos: list[str] | None = None,
        audios: list[str] | None = None,
        generate_audio: bool = True,
        ratio: str = "adaptive",
        duration: int = 5,
        frames: int = -1,
        resolution: str = "720p",
        watermark: bool = False,
        extra_params: dict[str, Any] | None = None,
        wait: bool = True,
        timeout_s: int = 1800,
        output_path: str | Path | None = None,
    ) -> dict[str, Any]:
        task_id = self.create_task(
            prompt,
            first_frame=first_frame,
            last_frame=last_frame,
            images=images,
            videos=videos,
            audios=audios,
            generate_audio=generate_audio,
            ratio=ratio,
            duration=duration,
            frames=frames,
            resolution=resolution,
            watermark=watermark,
            extra_params=extra_params,
        )
        if not wait:
            return {
                "task_id": task_id,
                "model": self.endpoint.alias,
                "endpoint_model": self.endpoint.model,
                "status": "submitted",
                "artifacts": [],
            }
        info = self.wait_task(task_id, timeout_s=timeout_s, output_path=output_path)
        art = info.pop("artifact")
        info["artifacts"] = [art]
        return info


def parse_extra_json(raw: str | None) -> dict[str, Any] | None:
    if not raw or not raw.strip():
        return None
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise MediaCLIError(f"Invalid --extra-json: {exc}", code="INVALID_JSON", exit_code=EXIT_USAGE) from exc
    if not isinstance(parsed, dict):
        raise MediaCLIError("--extra-json must be a JSON object.", code="INVALID_JSON", exit_code=EXIT_USAGE)
    return parsed
