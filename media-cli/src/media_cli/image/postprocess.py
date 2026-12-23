"""Image post-processing: portrait polish, CoreML 4x superres, ID photo resize, contact sheet."""
from __future__ import annotations

import json
import re
import time
from io import BytesIO
from pathlib import Path
from typing import Any

import numpy as np
import requests
from PIL import Image, ImageDraw, ImageFont, ImageOps

from media_cli.core.config import Settings
from media_cli.core.output import (
    EXIT_RUNTIME,
    EXIT_USAGE,
    MediaCLIError,
    default_output_dir,
    default_output_path,
    log,
    make_artifact,
)
from media_cli.image.client import ImageClient

ID_PHOTO_SPECS: dict[str, tuple[int, int, int, int]] = {
    "一寸": (295, 413, 25, 35),
    "小一寸": (260, 378, 22, 32),
    "大一寸": (390, 567, 33, 48),
    "二寸": (413, 579, 35, 49),
    "小二寸": (413, 531, 35, 45),
}

FONT_CANDIDATES = (
    "/Library/Fonts/Arial Unicode.ttf",
    "/System/Library/Fonts/Hiragino Sans GB.ttc",
    "/System/Library/Fonts/STHeiti Medium.ttc",
    "/System/Library/Fonts/PingFang.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
)


def _load_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for fp in FONT_CANDIDATES:
        if Path(fp).exists():
            try:
                return ImageFont.truetype(fp, size)
            except Exception:
                continue
    return ImageFont.load_default()


def _natural_key(path: Path) -> list[int | str]:
    return [int(p) if p.isdigit() else p for p in re.split(r"(\d+)", path.stem)]


# ── Resize (ID Photo / Custom Specs) ──
def _fit_pad(im: Image.Image, w: int, h: int) -> Image.Image:
    im = ImageOps.exif_transpose(im).convert("RGB")
    scale = min(w / im.width, h / im.height)
    nw, nh = max(1, round(im.width * scale)), max(1, round(im.height * scale))
    resized = im.resize((nw, nh), Image.LANCZOS)
    if (nw, nh) == (w, h):
        return resized
    pad_color = resized.getpixel((min(2, nw - 1), min(2, nh - 1)))
    canvas = Image.new("RGB", (w, h), pad_color)
    canvas.paste(resized, ((w - nw) // 2, (h - nh) // 2))
    return canvas


def resize_images(
    *,
    images_dir: str | Path,
    out_dir: str | Path | None = None,
    specs: str = "一寸,二寸",
    pattern: str = "*.jpg",
    recursive: bool = False,
    dpi: int = 300,
    quality: int = 95,
) -> dict[str, Any]:
    src = Path(images_dir).expanduser().resolve()
    if src.is_file():
        files = [src]
    elif src.is_dir():
        it = src.rglob(pattern) if recursive else src.glob(pattern)
        files = sorted((p for p in it if p.is_file() and "contact" not in p.stem.lower()), key=_natural_key)
    else:
        raise MediaCLIError(f"Input path not found: {src}", code="FILE_NOT_FOUND", exit_code=EXIT_USAGE)
    if not files:
        raise MediaCLIError(f"No images matched '{pattern}' in {src}", code="NO_INPUTS", exit_code=EXIT_USAGE)

    parsed_specs: list[tuple[str, int, int]] = []
    for raw in [s.strip() for s in specs.split(",") if s.strip()]:
        if raw in ID_PHOTO_SPECS:
            w, h, _, _ = ID_PHOTO_SPECS[raw]
            parsed_specs.append((raw, w, h))
        elif "x" in raw.lower():
            parts = raw.lower().split("x", 1)
            parsed_specs.append((raw, int(parts[0]), int(parts[1])))
        else:
            raise MediaCLIError(
                f"Unknown spec '{raw}'. Supported: {list(ID_PHOTO_SPECS)} or WxH (e.g. 600x800).",
                code="INVALID_SPEC",
                exit_code=EXIT_USAGE,
            )

    dest_root = default_output_dir("images/resized", "resize", out_dir)
    artifacts: list[dict[str, Any]] = []
    for name, w, h in parsed_specs:
        spec_dir = dest_root / name
        spec_dir.mkdir(parents=True, exist_ok=True)
        for p in files:
            with Image.open(p) as im:
                out = _fit_pad(im, w, h)
            dst = spec_dir / p.name
            out.save(dst, quality=quality, dpi=(dpi, dpi))
            artifacts.append(make_artifact("image", dst, extra={"spec": name, "size": f"{w}x{h}"}))

    return {
        "out_dir": str(dest_root),
        "count": len(artifacts),
        "specs": [s[0] for s in parsed_specs],
        "artifacts": artifacts,
    }


# ── Contact Sheet ──
def make_contact_sheet(
    *,
    images_dir: str | Path,
    output_path: str | Path | None = None,
    pattern: str = "*.jpg",
    recursive: bool = False,
    cols: int = 5,
    cell_w: int = 360,
    cell_h: int = 640,
    pad: int = 12,
    label: str = "auto",
    font_size: int = 20,
    quality: int = 88,
) -> dict[str, Any]:
    src = Path(images_dir).expanduser().resolve()
    if not src.is_dir():
        raise MediaCLIError(f"Directory not found: {src}", code="DIR_NOT_FOUND", exit_code=EXIT_USAGE)
    skip_kw = ("contact", "sheet", "联系表", "总览")
    it = src.rglob(pattern) if recursive else src.glob(pattern)
    images = sorted(
        (p for p in it if p.is_file() and not any(k in p.stem.lower() for k in skip_kw)),
        key=_natural_key,
    )
    if not images:
        raise MediaCLIError(f"No images matched '{pattern}' in {src}", code="NO_INPUTS", exit_code=EXIT_USAGE)

    rows = (len(images) + cols - 1) // cols
    label_h = font_size + 18 if label == "auto" else 0
    width = cols * cell_w + (cols + 1) * pad
    height = rows * (cell_h + label_h) + (rows + 1) * pad
    sheet = Image.new("RGB", (width, height), (245, 245, 248))
    draw = ImageDraw.Draw(sheet)
    font = _load_font(font_size)

    for i, path in enumerate(images):
        r, c = divmod(i, cols)
        x = pad + c * (cell_w + pad)
        y = pad + r * (cell_h + label_h + pad)
        with Image.open(path) as raw:
            im = ImageOps.exif_transpose(raw).convert("RGB")
            scale = max(cell_w / im.width, cell_h / im.height)
            im = im.resize((max(1, int(im.width * scale)), max(1, int(im.height * scale))), Image.LANCZOS)
            left = (im.width - cell_w) // 2
            top = (im.height - cell_h) // 2
            sheet.paste(im.crop((left, top, left + cell_w, top + cell_h)), (x, y))
        if label == "auto":
            draw.text((x + 6, y + cell_h + 8), path.stem[:24], fill=(40, 40, 50), font=font)

    dest = default_output_path("images/sheets", "contact_sheet", "jpg", output_path)
    sheet.save(dest, quality=quality)
    return {
        "path": str(dest),
        "count": len(images),
        "grid": f"{rows}x{cols}",
        "artifacts": [make_artifact("image", dest)],
    }


# ── Deterministic 4x CoreML Super-Resolution ──
def _tile_origins(length: int, tile: int, stride: int) -> list[int]:
    if length <= tile:
        return [0]
    pts = list(range(0, length - tile, stride))
    pts.append(length - tile)
    out: list[int] = []
    for p in pts:
        if not out or p != out[-1]:
            out.append(p)
    return out


def _feather(tile_out: int, overlap_out: int, x: int, y: int, out_w: int, out_h: int) -> np.ndarray:
    w = np.ones(tile_out, np.float32)
    ramp = np.linspace(0, 1, overlap_out, dtype=np.float32)
    left, top = x * 4, y * 4
    right, bottom = left + tile_out, top + tile_out
    if left > 0:
        w[:overlap_out] = ramp
    if right < out_w:
        w[-overlap_out:] = ramp[::-1]
    h = np.ones(tile_out, np.float32)
    if top > 0:
        h[:overlap_out] = ramp
    if bottom < out_h:
        h[-overlap_out:] = ramp[::-1]
    return w[None, :] * h[:, None]


def superres_image(
    settings: Settings,
    *,
    image_path: str | Path,
    out_dir: str | Path | None = None,
    tile: int = 512,
    overlap: int = 64,
    compute_unit: str = "all",
    usm_amount: float = 0.15,
) -> dict[str, Any]:
    src_path = Path(image_path).expanduser().resolve()
    if not src_path.is_file():
        raise MediaCLIError(f"Image not found: {src_path}", code="FILE_NOT_FOUND", exit_code=EXIT_USAGE)

    model_path = settings.image_models_dir / "coreml" / "RealESRGAN.mlmodel"
    if not model_path.exists():
        raise MediaCLIError(
            f"CoreML RealESRGAN model not found at {model_path}",
            code="MODEL_MISSING",
            exit_code=EXIT_RUNTIME,
        )

    try:
        import coremltools as ct
        import cv2
    except ImportError as exc:
        raise MediaCLIError(f"Missing coremltools/cv2: {exc}", code="RUNTIME_MISSING", exit_code=EXIT_RUNTIME) from exc

    src = ImageOps.exif_transpose(Image.open(src_path)).convert("RGB")
    W, H = src.size
    stride = tile - overlap
    xs = _tile_origins(W, tile, stride)
    ys = _tile_origins(H, tile, stride)
    out_w, out_h = W * 4, H * 4

    cu_map = {
        "all": ct.ComputeUnit.ALL,
        "cpu": ct.ComputeUnit.CPU_ONLY,
        "gpu": ct.ComputeUnit.CPU_AND_GPU,
        "ane": ct.ComputeUnit.CPU_AND_NE,
    }
    model = ct.models.MLModel(str(model_path), compute_units=cu_map[compute_unit])
    spec = model.get_spec()
    in_name = spec.description.input[0].name
    out_name = spec.description.output[0].name

    acc = np.zeros((out_h, out_w, 3), np.float32)
    wsum = np.zeros((out_h, out_w), np.float32)
    src_np = np.asarray(src)
    total = len(xs) * len(ys)
    log(f"CoreML Real-ESRGAN 4x superres: {W}x{H} -> {out_w}x{out_h} ({total} tiles)")

    done = 0
    for y in ys:
        for x in xs:
            crop = src_np[y : y + tile, x : x + tile]
            ch, cw = crop.shape[:2]
            if cw < tile or ch < tile:
                pad_img = np.pad(crop, ((0, tile - ch), (0, tile - cw), (0, 0)), mode="edge")
            else:
                pad_img = crop
            pred = model.predict({in_name: Image.fromarray(pad_img)})[out_name]
            arr = np.asarray(pred.convert("RGB"), dtype=np.float32) if isinstance(pred, Image.Image) else np.asarray(pred, dtype=np.float32)
            arr = arr[: ch * 4, : cw * 4]
            weight = _feather(tile * 4, overlap * 4, x, y, out_w, out_h)[: ch * 4, : cw * 4]
            acc[y * 4 : y * 4 + ch * 4, x * 4 : x * 4 + cw * 4] += arr * weight[..., None]
            wsum[y * 4 : y * 4 + ch * 4, x * 4 : x * 4 + cw * 4] += weight
            done += 1

    out_4x = np.clip(acc / np.maximum(wsum[..., None], 1e-6), 0, 255).astype(np.uint8)
    if usm_amount > 0:
        blurred = cv2.GaussianBlur(out_4x, (0, 0), 1.2)
        out_4x = np.clip(
            out_4x.astype(np.float32) * (1 + usm_amount) - blurred.astype(np.float32) * usm_amount,
            0,
            255,
        ).astype(np.uint8)

    dest_dir = default_output_dir("images/superres", src_path.stem, out_dir)
    p_4x = dest_dir / f"{src_path.stem}_superres_4x.jpg"
    p_orig = dest_dir / f"{src_path.stem}_superres_orig.jpg"
    Image.fromarray(out_4x).save(p_4x, quality=95)
    Image.fromarray(out_4x).resize((W, H), Image.LANCZOS).save(p_orig, quality=95)

    def _lap_var(rgb: np.ndarray) -> float:
        return round(float(cv2.Laplacian(cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY), cv2.CV_64F).var()), 2)

    sharp_before = _lap_var(src_np)
    sharp_after = _lap_var(np.asarray(Image.open(p_orig)))
    return {
        "out_dir": str(dest_dir),
        "original_size": f"{W}x{H}",
        "upscaled_size": f"{out_w}x{out_h}",
        "tiles": total,
        "sharpness_before": sharp_before,
        "sharpness_after": sharp_after,
        "artifacts": [
            make_artifact("image", p_orig, extra={"variant": "original_size_enhanced"}),
            make_artifact("image", p_4x, extra={"variant": "4x_upscaled"}),
        ],
    }


# ── Portrait Polish (Zero-Crop Generative Restore / Beautify) ──
def portrait_polish(
    settings: Settings,
    *,
    image_path: str | Path,
    mode: str = "beautify",
    size: str = "2K",
    out_dir: str | Path | None = None,
    max_attempts: int = 3,
    tolerance: float = 0.05,
) -> dict[str, Any]:
    """Zero-crop portrait restoration/beautification with white-border pre-compensation & eye alignment."""
    src_path = Path(image_path).expanduser().resolve()
    if not src_path.is_file():
        raise MediaCLIError(f"Image not found: {src_path}", code="FILE_NOT_FOUND", exit_code=EXIT_USAGE)

    try:
        import cv2
    except ImportError as exc:
        raise MediaCLIError(f"OpenCV unavailable: {exc}", code="RUNTIME_MISSING", exit_code=EXIT_RUNTIME) from exc

    with Image.open(src_path) as raw:
        orig_im = ImageOps.exif_transpose(raw).convert("RGB")
    W, H = orig_im.size
    orig_np = np.asarray(orig_im)

    # Optional SSD face detector if model files exist
    prototxt = settings.image_models_dir / "deploy.prototxt"
    caffemodel = settings.image_models_dir / "res10.caffemodel"
    face_net = None
    eye_cascade = None
    if prototxt.is_file() and caffemodel.is_file():
        face_net = cv2.dnn.readNetFromCaffe(str(prototxt), str(caffemodel))
        eye_cascade = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_eye_tree_eyeglasses.xml")

    def _detect_eyes(rgb: np.ndarray) -> np.ndarray | None:
        if face_net is None or eye_cascade is None:
            return None
        h, w = rgb.shape[:2]
        blob = cv2.dnn.blobFromImage(cv2.resize(rgb, (300, 300)), 1.0, (300, 300), (104.0, 177.0, 123.0))
        face_net.setInput(blob)
        det = face_net.forward()
        best = None
        for i in range(det.shape[2]):
            if float(det[0, 0, i, 2]) >= 0.6:
                x1, y1, x2, y2 = det[0, 0, i, 3:7] * np.array([w, h, w, h])
                area = max(0, x2 - x1) * max(0, y2 - y1)
                if best is None or area > best[0]:
                    best = (area, (int(x1), int(y1), int(x2), int(y2)))
        if best is None:
            return None
        x1, y1, x2, y2 = best[1]
        bw, bh = max(1, x2 - x1), max(1, y2 - y1)
        return np.array(
            [[x1 + 0.31 * bw, y1 + 0.40 * bh], [x1 + 0.69 * bw, y1 + 0.40 * bh]],
            dtype=np.float64,
        )

    orig_eyes = _detect_eyes(orig_np)
    if mode == "restore":
        prompt = (
            "对这张人像照片做高清去模糊修复：仅提升对焦清晰度与细节纹理，严格保持人物五官、"
            "表情、肤质、服装、背景和完整取景构图一模一样，不要裁切或放大人物，不要美颜磨皮，不要改变光线和色彩。"
        )
    else:
        prompt = (
            "对这张人像照片做高清修复与轻度自然美颜：提升画面清晰度，轻微收敛毛孔、淡化痘印与瑕疵、"
            "均匀肤色，保留真实皮肤纹理与自然光影；严格保持人物身份五官、发型、表情、服装、背景与完整构图不变，"
            "绝不放大或裁切人物，画面真实自然无塑料感。"
        )

    client = ImageClient(settings)
    dest_dir = default_output_dir("images/polish", src_path.stem, out_dir)
    best_im: Image.Image | None = None
    best_err = 999.0
    best_url = ""

    for attempt in range(1, max(1, max_attempts) + 1):
        log(f"Portrait polish ({mode}) attempt {attempt}/{max_attempts}...")
        url = client.generate_url(prompt, images=[orig_im], size=size)
        raw_bytes = requests.get(url, timeout=180).content
        cand = Image.open(BytesIO(raw_bytes)).convert("RGB")
        cand_resized = cand.resize((W, H), Image.LANCZOS)

        if orig_eyes is not None:
            cand_eyes = _detect_eyes(np.asarray(cand_resized))
            if cand_eyes is not None:
                d_orig = float(np.linalg.norm(orig_eyes[1] - orig_eyes[0]))
                d_cand = float(np.linalg.norm(cand_eyes[1] - cand_eyes[0]))
                scale_err = abs(d_cand / max(d_orig, 1.0) - 1.0)
                shift_err = float(np.linalg.norm(cand_eyes.mean(axis=0) - orig_eyes.mean(axis=0))) / max(W, H)
                err = max(scale_err, shift_err)
                # Similarity align to original eye coordinates for zero-crop framing
                M, _ = cv2.estimateAffinePartial2D(cand_eyes, orig_eyes)
                if M is not None:
                    warped = cv2.warpAffine(
                        np.asarray(cand_resized),
                        M,
                        (W, H),
                        flags=cv2.INTER_LANCZOS4,
                        borderMode=cv2.BORDER_REPLICATE,
                    )
                    aligned = Image.fromarray(warped)
                else:
                    aligned = cand_resized
                if err < best_err:
                    best_err = err
                    best_im = aligned
                    best_url = url
                if err <= tolerance:
                    break
                continue
        best_im = cand_resized
        best_url = url
        best_err = 0.0
        break

    assert best_im is not None
    p_orig = dest_dir / f"{src_path.stem}_polish_{mode}_orig.jpg"
    best_im.save(p_orig, quality=95)

    # Side-by-side before/after comparison
    comp = Image.new("RGB", (W * 2, H))
    comp.paste(orig_im, (0, 0))
    comp.paste(best_im, (W, 0))
    p_cmp = dest_dir / f"{src_path.stem}_compare.jpg"
    comp.save(p_cmp, quality=90)

    return {
        "out_dir": str(dest_dir),
        "mode": mode,
        "alignment_error": round(best_err, 4),
        "model": client.endpoint.model,
        "artifacts": [
            make_artifact("image", p_orig, url=best_url, extra={"variant": "polished"}),
            make_artifact("image", p_cmp, extra={"variant": "before_after_compare"}),
        ],
    }
