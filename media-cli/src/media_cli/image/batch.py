"""Batch style transfer & preset poster generation (30 built-in styles + research-cli presets)."""
from __future__ import annotations

import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

from media_cli.core.config import Settings
from media_cli.core.output import (
    EXIT_USAGE,
    MediaCLIError,
    default_output_dir,
    log,
    make_artifact,
)
from media_cli.image.client import ImageClient

BUILTIN_STYLES: dict[str, dict[str, str]] = {
    "pixar3d": {"name": "皮克斯3D动画", "transform": "人物变为可爱的3D卡通形象，身处阳光明媚的热带海岛，皮克斯电影质感"},
    "ghibli": {"name": "吉卜力手绘", "transform": "手绘动画质感，温暖治愈的海边小镇与蓝天白云，吉卜力工作室风格"},
    "cyberpunk": {"name": "赛博朋克", "transform": "霓虹闪烁的雨夜未来都市，机能风服装与全息光效"},
    "vaporwave": {"name": "蒸汽波复古", "transform": "粉紫渐变配色、复古电子元素、棕榈树与落日，Vaporwave风格"},
    "superhero": {"name": "超级英雄漫画", "transform": "美式漫画超级英雄封面，披风战衣，强烈动感构图"},
    "shonen": {"name": "日漫热血", "transform": "日式少年热血漫画封面，夸张帅气动作、速度线与明快网点"},
    "popart": {"name": "波普艺术", "transform": "高饱和撞色、网点印刷，安迪·沃霍尔式波普艺术"},
    "vintagetravel": {"name": "复古旅行海报", "transform": "上世纪中期度假宣传画风格，复古插画质感"},
    "space": {"name": "太空科幻大片", "transform": "身穿宇航服、星际飞船与蓝色地球，IMAX科幻电影质感"},
    "wuxia": {"name": "武侠水墨", "transform": "古装侠客造型，山水水墨与江湖意境，武侠电影海报"},
    "gothic": {"name": "哥特暗黑奇幻", "transform": "暗黑魔法城堡、魔幻装束、神秘冷峻光影，奇幻电影海报"},
    "pixel": {"name": "像素游戏封面", "transform": "8-bit复古像素艺术，怀旧电子游戏封面风格"},
    "lego": {"name": "乐高积木世界", "transform": "人物变身为乐高人偶，置身积木搭建的欢乐世界"},
    "papercut": {"name": "剪纸纸雕", "transform": "多层纸雕与剪纸拼贴艺术，层次分明、色彩明快"},
    "ukiyoe": {"name": "日式浮世绘", "transform": "日本浮世绘风格，海浪、和服与和风线条"},
    "newyear": {"name": "中国年画工笔", "transform": "中国年画与工笔重彩，喜庆热烈、装饰性强"},
    "swiss": {"name": "极简北欧设计", "transform": "极简几何构成与国际主义排版，干净高级"},
    "disco": {"name": "80年代迪斯科", "transform": "迪斯科舞厅、闪光球、复古装束与霓虹"},
    "clay": {"name": "黏土定格动画", "transform": "黏土定格动画质感，造型憨厚可爱，布景温暖"},
    "picturebook": {"name": "童话绘本封面", "transform": "柔和梦幻的童话绘本封面，魔法森林般的氛围"},
    "noir": {"name": "黑白黑色电影", "transform": "黑白胶片侦探电影质感，高对比光影与复古氛围"},
    "graffiti": {"name": "街头涂鸦潮流", "transform": "嘻哈街头涂鸦与喷漆艺术，潮流前卫、色彩大胆"},
    "baroque": {"name": "巴洛克宫廷油画", "transform": "巴洛克/文艺复兴宫廷油画，华丽礼服与伦勃朗光"},
    "chibi": {"name": "Q版卖萌", "transform": "大头Q版卡通形象，俏皮卖萌，糖果色调"},
    "steampunk": {"name": "蒸汽朋克", "transform": "维多利亚时代齿轮、黄铜机械与复古飞艇"},
    "underwater": {"name": "深海奇遇", "transform": "潜水装束与奇幻海底世界，珊瑚、鱼群与气泡"},
    "candy": {"name": "糖果泡泡世界", "transform": "梦幻糖果与甜点世界，马卡龙色彩、漂浮泡泡"},
    "rpg": {"name": "复古RPG游戏", "transform": "复古奇幻角色扮演游戏卡带封面，勇者冒险氛围"},
    "disney": {"name": "迪士尼歌舞动画", "transform": "经典歌舞动画风，华丽舞台、城堡与烟花"},
    "glitch": {"name": "数字故障艺术", "transform": "RGB色彩错位、数字故障与像素撕裂的未来感海报"},
}

DEFAULT_PROMPT_TEMPLATE = (
    "将参考照片创作成一张「{style_name}」风格的趣味海报。"
    "严格保留照片中人物的面部特征、长相、人数、年龄、性别和亲密关系，主角就是照片里的人；"
    "{transform}。海报级构图，竖版排版，富有戏剧性与故事感，细节丰富，画质精美，整体氛围欢乐有趣。"
)


def list_presets(settings: Settings) -> list[str]:
    pdir = settings.image_presets_dir
    if not pdir.is_dir():
        return []
    return sorted(p.stem for p in pdir.glob("*.json"))


def load_preset(settings: Settings, name_or_path: str) -> tuple[dict[str, dict[str, str]], str | None]:
    p = Path(name_or_path).expanduser()
    if not p.is_file():
        p = settings.image_presets_dir / f"{name_or_path}.json"
    if not p.is_file():
        raise MediaCLIError(
            f"Preset not found: {name_or_path} (searched {settings.image_presets_dir})",
            code="PRESET_NOT_FOUND",
            exit_code=EXIT_USAGE,
        )
    data = json.loads(p.read_text(encoding="utf-8"))
    catalog: dict[str, dict[str, str]] = {}
    for item in data.get("items", []):
        slug = item["slug"]
        catalog[slug] = {
            "name": item.get("name", slug),
            "transform": item.get("transform", ""),
            "filename": item.get("filename", ""),
        }
    if not catalog:
        raise MediaCLIError(f"Preset {p} contains no items.", code="INVALID_PRESET", exit_code=EXIT_USAGE)
    return catalog, data.get("prompt_template")


def run_batch(
    settings: Settings,
    *,
    refs_dir: str | Path,
    out_dir: str | Path | None = None,
    styles: str | None = None,
    styles_file: str | Path | None = None,
    preset: str | None = None,
    prompt_template: str | None = None,
    size: str = "2K",
    long_edge: int = 1536,
    workers: int = 4,
    recursive: bool = False,
    limit_refs: int = 0,
    test_one: bool = False,
    dry_run: bool = False,
) -> dict[str, Any]:
    rdir = Path(refs_dir).expanduser().resolve()
    if not rdir.is_dir():
        raise MediaCLIError(f"Reference directory not found: {rdir}", code="DIR_NOT_FOUND", exit_code=EXIT_USAGE)

    exts = {".jpg", ".jpeg", ".png", ".webp"}
    it = rdir.rglob("*") if recursive else rdir.iterdir()
    ref_files = sorted(p for p in it if p.is_file() and p.suffix.lower() in exts and not p.name.startswith("."))
    if limit_refs > 0:
        ref_files = ref_files[:limit_refs]
    if not ref_files:
        raise MediaCLIError(f"No reference images found in {rdir}", code="NO_INPUTS", exit_code=EXIT_USAGE)

    template = prompt_template or DEFAULT_PROMPT_TEMPLATE
    if preset:
        catalog, preset_tpl = load_preset(settings, preset)
        if preset_tpl and not prompt_template:
            template = preset_tpl
    else:
        catalog = dict(BUILTIN_STYLES)

    if styles_file:
        custom = json.loads(Path(styles_file).expanduser().read_text(encoding="utf-8"))
        catalog.update(custom)

    if styles:
        selected = [s.strip() for s in styles.split(",") if s.strip()]
        unknown = [s for s in selected if s not in catalog]
        if unknown:
            raise MediaCLIError(f"Unknown style slugs: {unknown}", code="INVALID_STYLES", exit_code=EXIT_USAGE)
    else:
        selected = list(catalog.keys())

    dest_root = default_output_dir("images/batch", preset or "batch", out_dir)
    tasks: list[dict[str, Any]] = []
    for ref in ref_files:
        for idx, slug in enumerate(selected, start=1):
            st = catalog[slug]
            fname = st.get("filename") or f"{idx:02d}_{slug}.jpg"
            target = dest_root / ref.stem / fname
            prompt = template.format(style_name=st["name"], transform=st["transform"])
            tasks.append({
                "ref": str(ref),
                "ref_name": ref.stem,
                "slug": slug,
                "style_name": st["name"],
                "output": str(target),
                "prompt": prompt,
                "skip": target.is_file() and target.stat().st_size > 20_000,
            })

    if test_one and tasks:
        tasks = tasks[:1]

    todo = [t for t in tasks if not t["skip"]]
    if dry_run:
        return {
            "dry_run": True,
            "out_dir": str(dest_root),
            "total": len(tasks),
            "to_generate": len(todo),
            "skipped": len(tasks) - len(todo),
            "plan": tasks,
            "artifacts": [],
        }

    tls = threading.local()

    def _get_client() -> ImageClient:
        c = getattr(tls, "client", None)
        if c is None:
            c = ImageClient(settings)
            tls.client = c
        return c

    def _worker(task: dict[str, Any]) -> dict[str, Any]:
        t0 = time.time()
        try:
            client = _get_client()
            dest, url = client.generate_to_file(
                task["prompt"],
                images=[task["ref"]],
                size=size,
                long_edge=long_edge,
                output_path=task["output"],
            )
            return {"ok": True, "task": task, "path": str(dest), "url": url, "sec": round(time.time() - t0, 1)}
        except Exception as exc:
            return {"ok": False, "task": task, "error": str(exc), "sec": round(time.time() - t0, 1)}

    log(f"Batch image generation: {len(todo)} pending / {len(tasks)} total (workers={workers})")
    artifacts: list[dict[str, Any]] = []
    failures: list[dict[str, Any]] = []
    completed = 0

    with ThreadPoolExecutor(max_workers=max(1, workers)) as ex:
        futs = [ex.submit(_worker, t) for t in todo]
        for fut in as_completed(futs):
            res = fut.result()
            if res["ok"]:
                completed += 1
                artifacts.append(
                    make_artifact(
                        "image",
                        res["path"],
                        url=res.get("url"),
                        extra={"slug": res["task"]["slug"], "ref": res["task"]["ref_name"]},
                    )
                )
                log(f"  [OK {completed}/{len(todo)}] {res['task']['ref_name']}/{res['task']['slug']} ({res['sec']}s)")
            else:
                failures.append({"task": res["task"], "error": res["error"]})
                log(f"  [FAIL] {res['task']['ref_name']}/{res['task']['slug']}: {res['error'][:140]}")

    # Include skipped existing artifacts
    for t in tasks:
        if t["skip"]:
            artifacts.append(make_artifact("image", t["output"], extra={"slug": t["slug"], "skipped": True}))

    failures_file = dest_root / "failures.json"
    if failures:
        failures_file.write_text(json.dumps(failures, ensure_ascii=False, indent=2), encoding="utf-8")

    return {
        "out_dir": str(dest_root),
        "total": len(tasks),
        "succeeded": completed,
        "skipped": len(tasks) - len(todo),
        "failed": len(failures),
        "failures_file": str(failures_file) if failures else None,
        "artifacts": artifacts,
    }
