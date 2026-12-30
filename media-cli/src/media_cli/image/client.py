"""Seedream 5.0 image client: generation, multi-image fusion, interactive edit, layer decompose."""
from __future__ import annotations

import base64
import json
from io import BytesIO
from pathlib import Path
from typing import Any

import requests
from openai import OpenAI
from PIL import Image, ImageOps

from media_cli.core.config import Settings, no_proxy_httpx_client
from media_cli.core.output import (
    EXIT_API,
    EXIT_USAGE,
    MediaCLIError,
    default_output_dir,
    default_output_path,
    log,
    make_artifact,
)

VALID_IMAGE_SIZES = ("1K", "1.5K", "2K")


def pil_to_data_url(image: Image.Image, fmt: str = "jpeg", long_edge: int = 0) -> str:
    fmt = fmt.lower()
    if fmt == "jpg":
        fmt = "jpeg"
    im = ImageOps.exif_transpose(image)
    if long_edge and max(im.size) > long_edge:
        im = im.copy()
        im.thumbnail((long_edge, long_edge), Image.LANCZOS)
    if fmt == "jpeg" and im.mode != "RGB":
        rgba = im.convert("RGBA")
        bg = Image.new("RGB", rgba.size, (255, 255, 255))
        bg.paste(rgba, mask=rgba.split()[-1])
        im = bg
    buf = BytesIO()
    save_kwargs: dict[str, Any] = {"format": fmt}
    if fmt == "jpeg":
        save_kwargs["quality"] = 92
    im.save(buf, **save_kwargs)
    b64 = base64.b64encode(buf.getvalue()).decode("utf-8")
    return f"data:image/{fmt};base64,{b64}"


def source_to_payload(source: str | Path | Image.Image, *, long_edge: int = 0) -> str:
    if isinstance(source, Image.Image):
        return pil_to_data_url(source, long_edge=long_edge)
    s = str(source).strip()
    if s.startswith(("http://", "https://", "data:image/")):
        return s
    p = Path(s).expanduser()
    if p.is_file():
        with Image.open(p) as im:
            return pil_to_data_url(im, long_edge=long_edge)
    raise MediaCLIError(
        f"Image not found or invalid URL: {source}",
        code="INVALID_IMAGE_INPUT",
        exit_code=EXIT_USAGE,
    )


def parse_image_list(items: list[str] | None) -> list[str]:
    if not items:
        return []
    out: list[str] = []
    for raw in items:
        for part in str(raw).split(","):
            s = part.strip()
            if s:
                out.append(s)
    return out


def normalize_coord(px: int, total: int) -> int:
    return max(0, min(999, round(px / max(1, total) * 1000)))


def read_image_dimensions(source: str) -> tuple[int, int]:
    if source.startswith(("http://", "https://")):
        raise MediaCLIError(
            "URL image dimensions cannot be read automatically; pass --width and --height.",
            code="MISSING_DIMENSIONS",
            exit_code=EXIT_USAGE,
        )
    p = Path(source).expanduser()
    if not p.is_file():
        raise MediaCLIError(f"Image file not found: {source}", code="FILE_NOT_FOUND", exit_code=EXIT_USAGE)
    with Image.open(p) as im:
        im = ImageOps.exif_transpose(im)
        return im.width, im.height


def _classify_api_error(exc: Exception) -> MediaCLIError:
    msg = str(exc)
    if any(k in msg for k in ("Sensitive", "Privacy", "Policy", "Safety", "审核", "隐私")):
        return MediaCLIError(msg, code="POLICY_VIOLATION", exit_code=EXIT_API)
    return MediaCLIError(msg, code="API_ERROR", exit_code=EXIT_API)


def _save_rgb_bytes(raw_bytes: bytes, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.suffix.lower() in (".jpg", ".jpeg"):
        with Image.open(BytesIO(raw_bytes)) as im:
            if im.mode != "RGB":
                rgba = im.convert("RGBA")
                bg = Image.new("RGB", rgba.size, (255, 255, 255))
                bg.paste(rgba, mask=rgba.split()[-1])
                im = bg
            im.save(dest, format="JPEG", quality=95)
    else:
        dest.write_bytes(raw_bytes)


class ImageClient:
    """Unified Seedream 5.0 client."""

    def __init__(self, settings: Settings, model_override: str | None = None, timeout: float = 180.0) -> None:
        ep = settings.image_endpoint(model_override)
        if not ep.ready:
            raise MediaCLIError(
                "Image endpoint not configured (need IMAGE_GEN_BASE_URL, IMAGE_GEN_API_KEY, IMAGE_GEN_MODEL).",
                code="CONFIG_MISSING",
                exit_code=EXIT_USAGE,
            )
        self.endpoint = ep
        self.client = OpenAI(
            base_url=ep.base_url,
            api_key=ep.api_key,
            timeout=timeout,
            http_client=no_proxy_httpx_client(timeout),
        )

    def generate_url(
        self,
        prompt: str,
        *,
        images: list[str | Path | Image.Image] | None = None,
        size: str = "2K",
        watermark: bool = False,
        long_edge: int = 0,
        extra_body: dict[str, Any] | None = None,
    ) -> str:
        body: dict[str, Any] = {"watermark": watermark}
        if extra_body:
            body.update(extra_body)
        if images:
            payloads = [source_to_payload(img, long_edge=long_edge) for img in images]
            body["image"] = payloads[0] if len(payloads) == 1 else payloads

        try:
            resp = self.client.images.generate(
                model=self.endpoint.model,
                prompt=prompt,
                size=size,
                response_format="url",
                extra_body=body,
            )
        except Exception as exc:
            raise _classify_api_error(exc) from exc

        if not resp.data or not resp.data[0].url:
            raise MediaCLIError("Image API returned empty result.", code="EMPTY_RESPONSE", exit_code=EXIT_API)
        return resp.data[0].url

    def generate_to_file(
        self,
        prompt: str,
        *,
        images: list[str | Path | Image.Image] | None = None,
        size: str = "2K",
        watermark: bool = False,
        long_edge: int = 0,
        output_path: str | Path | None = None,
        category: str = "images",
        prefix: str = "img",
        ext: str = "jpg",
    ) -> tuple[Path, str]:
        url = self.generate_url(
            prompt,
            images=images,
            size=size,
            watermark=watermark,
            long_edge=long_edge,
        )
        resp = requests.get(url, timeout=180)
        resp.raise_for_status()
        dest = default_output_path(category, prefix, ext, output_path)
        _save_rgb_bytes(resp.content, dest)
        return dest, url

    def interactive_edit(
        self,
        images: list[str],
        *,
        prompt: str | None = None,
        point: tuple[int, int] | None = None,
        bbox: tuple[int, int, int, int] | None = None,
        action: str | None = None,
        width: int | None = None,
        height: int | None = None,
        size: str = "2K",
        output_path: str | Path | None = None,
    ) -> tuple[Path, str, str]:
        if not images:
            raise MediaCLIError("At least one --image is required for edit.", code="INVALID_ARGS", exit_code=EXIT_USAGE)

        if point is not None or bbox is not None:
            if width and height:
                w, h = width, height
            else:
                w, h = read_image_dimensions(images[0])
            if point is not None:
                tag = f"<point>{normalize_coord(point[0], w)} {normalize_coord(point[1], h)}</point>"
            else:
                x1, y1, x2, y2 = bbox  # type: ignore[misc]
                tag = (
                    f"<bbox>{normalize_coord(x1, w)} {normalize_coord(y1, h)} "
                    f"{normalize_coord(x2, w)} {normalize_coord(y2, h)}</bbox>"
                )
            final_prompt = f"把图1{tag}{action or ''}"
            if prompt:
                final_prompt += f"。{prompt}"
        else:
            if not prompt:
                raise MediaCLIError(
                    "Provide --prompt or (--point/--bbox with --action).",
                    code="INVALID_ARGS",
                    exit_code=EXIT_USAGE,
                )
            final_prompt = prompt

        dest, url = self.generate_to_file(
            final_prompt,
            images=images,
            size=size,
            output_path=output_path,
            category="images/edits",
            prefix="edit",
            ext="png",
        )
        return dest, url, final_prompt

    def layer_decompose(
        self,
        image: str,
        *,
        prompt: str | None = None,
        size: str | None = None,
        out_dir: str | Path | None = None,
    ) -> dict[str, Any]:
        extra: dict[str, Any] = {
            "layer_decomposition": True,
            "image": source_to_payload(image),
        }
        kwargs: dict[str, Any] = {"model": self.endpoint.model, "extra_body": extra}
        if prompt:
            kwargs["prompt"] = prompt
        if size:
            kwargs["size"] = size

        log(f"Decomposing layers for {image} ...")
        try:
            resp = self.client.images.generate(**kwargs)
        except Exception as exc:
            raise _classify_api_error(exc) from exc

        dest_dir = default_output_dir("images/layers", "layers", out_dir)
        saved: list[dict[str, Any]] = []
        artifacts: list[dict[str, Any]] = []
        for item in resp.model_dump().get("data", []):
            z = item.get("z_index", 0)
            name = item.get("name") or ("底图" if z == 0 else f"图层{z}")
            safe_name = "".join(c if c.isalnum() or c in "-_." or "\u4e00" <= c <= "\u9fff" else "_" for c in str(name))
            fmt = item.get("output_format", "png")
            url = item["url"]
            dl = requests.get(url, timeout=180)
            dl.raise_for_status()
            data = dl.content
            fpath = dest_dir / f"z{z}_{safe_name}.{fmt}"
            fpath.write_bytes(data)
            entry: dict[str, Any] = {
                "z_index": z,
                "name": name,
                "format": fmt,
                "size": item.get("size"),
                "background": item.get("background"),
                "path": str(fpath),
                "url": url,
            }
            if item.get("bounding_box"):
                entry["bounding_box"] = item["bounding_box"]
            if item.get("description"):
                entry["description"] = item["description"]
            saved.append(entry)
            artifacts.append(make_artifact("image", fpath, url=url, extra={"z_index": z, "name": name}))

        manifest_path = dest_dir / "manifest.json"
        manifest_path.write_text(
            json.dumps({"input": image, "layers": saved}, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        artifacts.append(make_artifact("file", manifest_path, extra={"role": "manifest"}))
        return {
            "out_dir": str(dest_dir),
            "manifest": str(manifest_path),
            "layer_count": len(saved),
            "layers": saved,
            "artifacts": artifacts,
        }
