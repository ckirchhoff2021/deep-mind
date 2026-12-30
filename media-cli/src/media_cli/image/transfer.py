"""Style/feature transfer, Vision image description, and local tile inpainting."""
from __future__ import annotations

import json
import re
import tempfile
from pathlib import Path
from typing import Any

from openai import OpenAI
from PIL import Image, ImageDraw, ImageFilter, ImageOps

from media_cli.core.config import Settings, no_proxy_httpx_client
from media_cli.core.output import (
    EXIT_API,
    EXIT_USAGE,
    MediaCLIError,
    default_output_path,
    log,
)
from media_cli.image.client import ImageClient, source_to_payload

DEFAULT_DESCRIBE_PROMPT = (
    "请分析这张参考图，并严格以 JSON 格式输出（不要 markdown 代码块），包含以下字段：\n"
    '{"style": {"tone": "色调", "brushwork": "笔触/渲染风格", "material": "材质质感", "lighting": "光影"}, '
    '"subject": {"main": "主体描述", "clothing": "服饰配饰", "pose": "姿态构图"}, '
    '"keep": ["建议保留的核心元素"], "negative": ["建议避免的干扰元素"]}'
)


def describe_image(
    settings: Settings,
    image: str,
    *,
    prompt: str | None = None,
    model_override: str | None = None,
) -> dict[str, Any]:
    """Use Vision LLM to extract structured style & subject descriptors from an image."""
    ep = settings.vision_endpoint(model_override)
    if not ep.ready:
        raise MediaCLIError(
            "Vision endpoint not configured (VISION_API_URL/KEY/MODEL or BRAIN_*).",
            code="CONFIG_MISSING",
            exit_code=EXIT_USAGE,
        )
    data_url = source_to_payload(image, long_edge=1280)
    client = OpenAI(
        base_url=ep.base_url,
        api_key=ep.api_key,
        timeout=120.0,
        http_client=no_proxy_httpx_client(120.0),
    )
    try:
        resp = client.chat.completions.create(
            model=ep.model,
            messages=[
                {
                    "role": "user",
                    "content": [
                        {"type": "image_url", "image_url": {"url": data_url}},
                        {"type": "text", "text": prompt or DEFAULT_DESCRIBE_PROMPT},
                    ],
                }
            ],
            temperature=0.2,
        )
    except Exception as exc:
        raise MediaCLIError(f"Vision describe failed: {exc}", code="API_ERROR", exit_code=EXIT_API) from exc

    raw = (resp.choices[0].message.content or "").strip()
    parsed: dict[str, Any] | None = None
    cleaned = raw
    m = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned, re.IGNORECASE)
    if m:
        cleaned = m.group(1).strip()
    try:
        parsed = json.loads(cleaned)
    except Exception:
        parsed = None

    return {
        "model": ep.model,
        "image": image,
        "raw_text": raw,
        "structured": parsed,
    }


def transfer_image(
    settings: Settings,
    *,
    target: str,
    refs: list[str],
    mode: str = "style",
    strength: int = 75,
    prompt: str = "",
    feedback: str = "",
    use_describe: bool = False,
    size: str = "2K",
    output_path: str | Path | None = None,
) -> dict[str, Any]:
    """Controllable style or feature transfer: image 1 = target, image 2..N = references."""
    if not refs:
        raise MediaCLIError("At least one --ref image is required.", code="INVALID_ARGS", exit_code=EXIT_USAGE)
    strength = max(1, min(100, int(strength)))
    if strength < 45:
        level = "轻微克制，仅做隐约倾向"
    elif strength < 80:
        level = "明显可辨、融合自然"
    else:
        level = "非常强烈、彻底迁移"

    descriptions: list[dict[str, Any]] = []
    desc_snippet = ""
    if use_describe:
        log(f"Running Vision description on {len(refs)} reference image(s)...")
        parts: list[str] = []
        for idx, ref in enumerate(refs, start=2):
            d = describe_image(settings, ref)
            descriptions.append(d)
            if d.get("structured"):
                parts.append(f"图{idx}特征：{json.dumps(d['structured'], ensure_ascii=False)}")
            elif d.get("raw_text"):
                parts.append(f"图{idx}特征：{d['raw_text'][:220]}")
        if parts:
            desc_snippet = "参考图解析锚点：" + "；".join(parts) + "。"

    if mode == "feature":
        final_prompt = (
            "图1是目标图，必须严格保留其场景、构图、镜头视角、人物姿态与动作不变；"
            "图2及之后是特征参考图。请把参考图中主体的具体外观特征"
            "（面部长相、发型、服饰款式颜色、物件或IP角色外观）自然迁移到目标图的对应主体上，"
            "目标图原有的环境、光影氛围和其余内容保持不变，融合真实自然、无抠图拼接痕迹。"
            f"特征迁移程度：{level}（强度{strength}/100）。"
        )
    else:
        final_prompt = (
            "图1是目标图，必须严格保留其主体、人物五官身份、姿态、构图与场景结构不变；"
            "图2及之后是风格参考图。请把参考图的艺术风格迁移到目标图上："
            "包括色调、光影、笔触质感、材质与画面氛围，但不要改变主体身份和内容。"
            f"风格迁移程度：{level}（强度{strength}/100）。"
        )

    if desc_snippet:
        final_prompt += desc_snippet
    if prompt.strip():
        final_prompt += f"用户补充要求：{prompt.strip()}。"
    if feedback.strip():
        final_prompt += f"本次调整要求：{feedback.strip()}。"

    client = ImageClient(settings)
    images = [target, *refs]
    log(f"Transfer ({mode}, strength={strength}) target={Path(target).name}, refs={len(refs)}")
    dest, url = client.generate_to_file(
        final_prompt,
        images=images,
        size=size,
        long_edge=1536,
        output_path=output_path,
        category="images/transfers",
        prefix=f"transfer_{mode}",
        ext="jpg",
    )
    return {
        "path": str(dest),
        "url": url,
        "mode": mode,
        "strength": strength,
        "prompt_used": final_prompt,
        "descriptions": descriptions,
        "model": client.endpoint.model,
    }


def parse_box_spec(box_str: str, img_w: int, img_h: int) -> tuple[int, int, int, int]:
    """Parse 'x,y,w,h' either normalized (0..1) or pixel coordinates (>1)."""
    parts = [p.strip() for p in box_str.split(",") if p.strip()]
    if len(parts) != 4:
        raise MediaCLIError(
            "--box must have 4 comma-separated numbers: x,y,w,h (normalized 0..1 or pixels).",
            code="INVALID_BOX",
            exit_code=EXIT_USAGE,
        )
    vals = [float(p) for p in parts]
    if all(0.0 <= v <= 1.0 for v in vals):
        x, y, w, h = vals
        ax = max(0, min(img_w - 1, int(round(x * img_w))))
        ay = max(0, min(img_h - 1, int(round(y * img_h))))
        aw = max(8, min(img_w - ax, int(round(w * img_w))))
        ah = max(8, min(img_h - ay, int(round(h * img_h))))
    else:
        ax = max(0, min(img_w - 1, int(round(vals[0]))))
        ay = max(0, min(img_h - 1, int(round(vals[1]))))
        aw = max(8, min(img_w - ax, int(round(vals[2]))))
        ah = max(8, min(img_h - ay, int(round(vals[3]))))
    return ax, ay, aw, ah


def inpaint_image(
    settings: Settings,
    *,
    image_path: str,
    box_spec: str,
    prompt: str = "",
    refs: list[str] | None = None,
    size: str = "2K",
    output_path: str | Path | None = None,
) -> dict[str, Any]:
    """Tile-based local inpainting with 30% context padding and feathered seamless paste-back."""
    src_path = Path(image_path).expanduser()
    if not src_path.is_file():
        raise MediaCLIError(f"Image not found: {image_path}", code="FILE_NOT_FOUND", exit_code=EXIT_USAGE)

    with Image.open(src_path) as raw_im:
        im = ImageOps.exif_transpose(raw_im).convert("RGB")
    W, H = im.size
    ax, ay, aw, ah = parse_box_spec(box_spec, W, H)

    mx, my = int(aw * 0.3), int(ah * 0.3)
    tx0, ty0 = max(0, ax - mx), max(0, ay - my)
    tx1, ty1 = min(W, ax + aw + mx), min(H, ay + ah + my)
    tile = im.crop((tx0, ty0, tx1, ty1))

    clean_prompt = (prompt or "").strip()
    if clean_prompt:
        gen_prompt = (
            f"对这张局部画面进行重绘：{clean_prompt}。保持与周围环境一致的画风、光影、色调与透视，"
            "新内容与画面边缘自然衔接，不要改变取景范围与构图。"
        )
    else:
        gen_prompt = (
            "移除这张局部画面中的物体或人物，根据周围环境自然补全背景，延续原有纹理、透视、"
            "光影与色调，画面真实自然，不要留下任何编辑或抠图痕迹。"
        )

    client = ImageClient(settings)
    with tempfile.NamedTemporaryFile(suffix=".jpg", prefix="mc_inpaint_", delete=False) as tf:
        tile_path = Path(tf.name)
    try:
        tile.save(tile_path, format="JPEG", quality=95)
        input_imgs: list[str] = [str(tile_path), *(refs or [])]
        log(f"Inpainting box=({ax},{ay},{aw},{ah}) on {W}x{H}...")
        gen_file, url = client.generate_to_file(
            gen_prompt,
            images=input_imgs,
            size=size,
            output_path=tile_path.with_name(tile_path.stem + "_gen.jpg"),
        )
        try:
            with Image.open(gen_file) as g:
                gen = g.convert("RGB")
            gen = gen.resize((tx1 - tx0, ty1 - ty0), Image.LANCZOS)
            ox, oy = ax - tx0, ay - ty0
            patch = gen.crop((ox, oy, ox + aw, oy + ah)).resize((aw, ah), Image.LANCZOS)

            feather = max(4, int(min(aw, ah) * 0.04))
            mask = Image.new("L", (aw, ah), 0)
            draw = ImageDraw.Draw(mask)
            draw.rectangle((feather, feather, aw - feather, ah - feather), fill=255)
            mask = mask.filter(ImageFilter.GaussianBlur(feather))
            im.paste(patch, (ax, ay), mask)
        finally:
            gen_file.unlink(missing_ok=True)
    finally:
        tile_path.unlink(missing_ok=True)

    dest = default_output_path("images/inpaint", "inpaint", "jpg", output_path)
    im.save(dest, format="JPEG", quality=95)
    return {
        "path": str(dest),
        "url": url,
        "box_px": {"x": ax, "y": ay, "w": aw, "h": ah},
        "image_size": {"width": W, "height": H},
        "model": client.endpoint.model,
    }
