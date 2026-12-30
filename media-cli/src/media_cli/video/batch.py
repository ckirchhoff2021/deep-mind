"""Batch video generation: poster make/fill, multi-scene presets, and poster-to-video pipeline."""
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
from media_cli.video.client import VideoClient

BUILTIN_MOTION: dict[str, str] = {
    "pixar3d": "角色开心地朝镜头奔跑挥手，露出灿烂大笑，镜头轻微推进，阳光海岛氛围",
    "ghibli": "微风拂动头发与衣角，角色回眸温柔一笑，天上大朵白云流动，镜头缓慢横移",
    "cyberpunk": "霓虹雨夜中角色戴上兜帽转身，身上全息光环旋转亮起，镜头环绕推进",
    "vaporwave": "角色随复古电子节奏轻轻摇摆身体，粉紫落日与棕榈树在身后缓缓后退",
    "superhero": "英雄迎风腾空起飞，披风猛烈飘动，城市在脚下飞速掠过，仰拍跟随",
    "shonen": "角色热血跃起挥拳，周围速度线与气浪爆发，镜头快速拉远再猛推近",
    "popart": "撞色背景上大波点随节奏跳动，角色俏皮地连续变换拍照姿势，漫画式快切",
    "vintagetravel": "老胶片质感，角色优雅转身向镜头挥手致意，棕榈树随风摇曳",
    "space": "宇航员在空间站舷窗边缓缓转身，蓝色地球在身后转动，小物件失重飘浮",
    "wuxia": "侠客拔剑旋身腾空而起，衣袂与长发翻飞，四周水墨山水晕染流动",
    "gothic": "黑袍法师缓缓抬头，法杖顶端魔法光球亮起，蝙蝠成群掠过，镜头环绕",
    "pixel": "像素小人在复古游戏场景里蹦跳前进，头顶弹出金币，8-bit 质感",
    "lego": "乐高人偶一蹦一跳地挥手，周围彩色积木块凭空拼搭升起，镜头环绕",
    "papercut": "多层剪纸场景像舞台一样层层展开，纸雕小人在纸面上走动，纸张轻轻摆动",
    "ukiyoe": "浮世绘大海浪翻涌飞溅，和服人物转身挥动衣袖，画面保留纸纹笔触",
    "newyear": "年画人物笑容满面拱手拜年，红灯笼轻晃，夜空中烟花次第绽放",
    "swiss": "极简几何色块在画面中滑动重组，人物从色块后走入画面居中站定",
    "disco": "闪光球旋转洒下光点，角色跳起复古迪斯科舞步，舞厅霓虹随节拍闪烁",
    "clay": "黏土小人憨憨地蹦跳挥手，黏土布景随动作出现可爱的轻微形变",
    "picturebook": "绘本翻页进入魔法森林，小精灵提着灯笼飞舞，角色笑着去追萤火虫",
    "noir": "黑白高对比光影中角色缓步回眸，雨丝斜落，烟雾缭绕，老电影质感",
    "graffiti": "涂鸦墙前角色一个利落街舞定格，转身用喷漆喷出彩色新图案，镜头跟随",
    "baroque": "宫廷礼服人物优雅行礼后缓缓转身，烛火摇曳映亮金饰，镜头缓推",
    "chibi": "Q版大头角色蹦蹦跳跳卖萌转圈，周围弹出爱心和星星，笑容元气满满",
    "steampunk": "黄铜齿轮转动、蒸汽喷出，飞艇隆隆掠过头顶，角色扶帽抬头仰望",
    "underwater": "潜水角色呼出串串气泡，彩色鱼群环绕游过，阳光成束穿透海面",
    "candy": "角色在糖果世界开心地转圈起舞，巨大棒棒糖和马卡龙在周围弹跳",
    "rpg": "游戏卡带中的角色拔剑摆出战斗起手式，头顶弹出血条与技能光效",
    "disney": "梦幻城堡前烟花绽放，角色张开手臂开心转圈挥手，金色光斑飘散",
    "glitch": "画面出现故障闪烁与色彩错位，角色瞬间移动到镜头前酷炫定格，数字噪点飞散",
}

DEFAULT_PRIORITY = [
    "chibi", "clay", "lego", "pixel", "picturebook", "papercut",
    "newyear", "pixar3d", "ghibli", "popart", "shonen", "ukiyoe",
    "rpg", "swiss", "vintagetravel", "wuxia", "candy", "disney",
    "glitch", "vaporwave", "baroque", "disco", "steampunk",
    "underwater", "graffiti", "noir", "gothic", "space",
    "cyberpunk", "superhero",
]

DEFAULT_VIDEO_TEMPLATE = (
    "以参考图中的人物五官、服装、人物关系和整体画风为准，全程保持与参考图完全一致。"
    "竖屏趣味短视频：{motion}。运镜流畅有电影感，动作自然连贯，画面生动有趣，"
    "自动配上与画面风格贴合的音效和背景音乐。"
)

POSTER_STYLES = {
    "3d": "把参考图转成3D动画电影角色画面，迪士尼皮克斯级三维渲染：CG皮肤材质、明亮有神的大眼睛、细腻毛发与布料、柔和棚拍级电影光、色彩温暖高级。",
    "anime": "把参考图转成高质量日式动画电影画面，赛璐璐画风：干净利落线稿、细腻赛璐璐上色、电影级色彩分级与光影。",
    "ink": "把参考图转成中国风水墨工笔重彩动画画面：矿物色重彩结合水墨晕染笔触、宣纸纹理、线条雅致、东方意境。",
    "cyber": "把参考图转成赛博朋克日系动画画面：干净赛璐璐线稿、高饱和霓虹蓝洋红撞色、强烈电影光效、精致机械细节。",
}

MIN_VIDEO_BYTES = 100 * 1024


def list_video_presets(settings: Settings) -> list[str]:
    pdir = settings.video_presets_dir
    if not pdir.is_dir():
        return []
    return sorted(p.stem for p in pdir.glob("*.json"))


def _find_poster(group_dir: Path, slug: str) -> Path | None:
    matches = sorted(group_dir.glob(f"*_{slug}.*"))
    return matches[0] if matches else None


def _existing_slugs(out_dir: Path, group: str) -> set[str]:
    gdir = out_dir / group
    if not gdir.is_dir():
        return set()
    return {
        f.stem.split("_", 1)[1]
        for f in gdir.glob("*.mp4")
        if f.stat().st_size > MIN_VIDEO_BYTES and "_" in f.stem
    }


def run_poster_batch(
    settings: Settings,
    *,
    mode: str,
    posters_dir: str | Path,
    out_dir: str | Path | None = None,
    model_spec: str | None = None,
    videos_per_group: int = 5,
    target: int = 5,
    ratio: str = "9:16",
    duration: int = 5,
    resolution: str = "720p",
    workers: int = 4,
    timeout_s: int = 1200,
    motion_file: str | Path | None = None,
    prompt_template: str | None = None,
    skip_dirs: str = "_converted,_resized,_sheets,_gallery,_cache",
    dry_run: bool = False,
) -> dict[str, Any]:
    pdir = Path(posters_dir).expanduser().resolve()
    if not pdir.is_dir():
        raise MediaCLIError(f"Posters directory not found: {pdir}", code="DIR_NOT_FOUND", exit_code=EXIT_USAGE)

    catalog = dict(BUILTIN_MOTION)
    if motion_file:
        catalog.update(json.loads(Path(motion_file).expanduser().read_text(encoding="utf-8")))
    tpl = prompt_template or DEFAULT_VIDEO_TEMPLATE
    skip = {s.strip() for s in skip_dirs.split(",") if s.strip()}
    groups = sorted(p.name for p in pdir.iterdir() if p.is_dir() and p.name not in skip and not p.name.startswith("."))
    if not groups:
        raise MediaCLIError(f"No poster subdirectories found in {pdir}", code="NO_INPUTS", exit_code=EXIT_USAGE)

    dest_root = default_output_dir("videos/batch", f"batch_{mode}", out_dir)
    all_slugs = list(catalog.keys())

    if mode == "make":
        tasks: list[dict[str, Any]] = []
        for gi, grp in enumerate(groups):
            gdir = pdir / grp
            done = _existing_slugs(dest_root, grp)
            start = (gi * videos_per_group) % len(all_slugs)
            ordered = all_slugs[start:] + all_slugs[:start]
            picked = 0
            for idx, slug in enumerate(ordered, start=1):
                if picked >= videos_per_group:
                    break
                poster = _find_poster(gdir, slug)
                if not poster:
                    continue
                picked += 1
                out_mp4 = dest_root / grp / f"{picked:02d}_{slug}.mp4"
                tasks.append({
                    "group": grp,
                    "slug": slug,
                    "poster": str(poster),
                    "output": str(out_mp4),
                    "prompt": tpl.format(motion=catalog[slug]),
                    "skip": slug in done or (out_mp4.is_file() and out_mp4.stat().st_size > MIN_VIDEO_BYTES),
                })

        todo = [t for t in tasks if not t["skip"]]
        if dry_run:
            return {
                "dry_run": True,
                "mode": "make",
                "model": settings.video_endpoint(model_spec).alias,
                "out_dir": str(dest_root),
                "total": len(tasks),
                "to_generate": len(todo),
                "plan": tasks,
                "artifacts": [],
            }

        tls = threading.local()

        def _client() -> VideoClient:
            c = getattr(tls, "vc", None)
            if c is None:
                c = VideoClient(settings, model_spec)
                tls.vc = c
            return c

        def _run_one(t: dict[str, Any]) -> dict[str, Any]:
            try:
                res = _client().generate(
                    t["prompt"],
                    first_frame=t["poster"],
                    ratio=ratio,
                    duration=duration,
                    resolution=resolution,
                    timeout_s=timeout_s,
                    output_path=t["output"],
                )
                return {"ok": True, "task": t, "res": res}
            except Exception as exc:
                return {"ok": False, "task": t, "error": str(exc)}

        artifacts: list[dict[str, Any]] = []
        failures: list[dict[str, Any]] = []
        with ThreadPoolExecutor(max_workers=max(1, workers)) as ex:
            for fut in as_completed([ex.submit(_run_one, t) for t in todo]):
                r = fut.result()
                if r["ok"]:
                    artifacts.extend(r["res"].get("artifacts", []))
                else:
                    failures.append({"task": r["task"], "error": r["error"]})

        for t in tasks:
            if t["skip"]:
                artifacts.append(make_artifact("video", t["output"], extra={"skipped": True}))

        if failures:
            (dest_root / "failures.json").write_text(json.dumps(failures, ensure_ascii=False, indent=2), encoding="utf-8")

        return {
            "mode": "make",
            "model": settings.video_endpoint(model_spec).alias,
            "out_dir": str(dest_root),
            "total": len(tasks),
            "succeeded": len(todo) - len(failures),
            "failed": len(failures),
            "artifacts": artifacts,
        }

    # mode == "fill": fill each group up to `target` videos using DEFAULT_PRIORITY fallback
    plan_fill = []
    for grp in groups:
        done = _existing_slugs(dest_root, grp)
        need = max(0, target - len(done))
        candidates = [s for s in DEFAULT_PRIORITY if s not in done and _find_poster(pdir / grp, s)]
        plan_fill.append({"group": grp, "existing": len(done), "need": need, "candidates": candidates[: need + 4]})

    if dry_run:
        return {
            "dry_run": True,
            "mode": "fill",
            "model": settings.video_endpoint(model_spec).alias,
            "out_dir": str(dest_root),
            "plan": plan_fill,
            "artifacts": [],
        }

    tls_fill = threading.local()

    def _fill_client() -> VideoClient:
        c = getattr(tls_fill, "vc", None)
        if c is None:
            c = VideoClient(settings, model_spec)
            tls_fill.vc = c
        return c

    def _fill_group(item: dict[str, Any]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        grp = item["group"]
        need = item["need"]
        if need <= 0:
            return [], []
        done = _existing_slugs(dest_root, grp)
        gdir_out = dest_root / grp
        existing_indices = {
            int(f.stem.split("_", 1)[0])
            for f in (gdir_out.glob("*.mp4") if gdir_out.is_dir() else [])
            if f.stem.split("_", 1)[0].isdigit()
        }
        next_idx = max(existing_indices, default=0) + 1
        grp_arts: list[dict[str, Any]] = []
        grp_fails: list[dict[str, Any]] = []
        filled = 0
        vc_local = _fill_client()
        for slug in DEFAULT_PRIORITY:
            if filled >= need:
                break
            if slug in done:
                continue
            poster = _find_poster(pdir / grp, slug)
            if not poster:
                continue
            out_mp4 = gdir_out / f"{next_idx:02d}_{slug}.mp4"
            next_idx += 1
            try:
                res = vc_local.generate(
                    tpl.format(motion=catalog[slug]),
                    first_frame=str(poster),
                    ratio=ratio,
                    duration=duration,
                    resolution=resolution,
                    timeout_s=timeout_s,
                    output_path=out_mp4,
                )
                grp_arts.extend(res.get("artifacts", []))
                filled += 1
            except Exception as exc:
                grp_fails.append({"group": grp, "slug": slug, "error": str(exc)})
                log(f"Fill {grp}/{slug} failed ({str(exc)[:100]}), trying next priority style...")
        return grp_arts, grp_fails

    artifacts = []
    failures = []
    with ThreadPoolExecutor(max_workers=max(1, workers)) as ex:
        for fut in as_completed([ex.submit(_fill_group, item) for item in plan_fill]):
            g_arts, g_fails = fut.result()
            artifacts.extend(g_arts)
            failures.extend(g_fails)

    if failures:
        (dest_root / "failures.json").write_text(json.dumps(failures, ensure_ascii=False, indent=2), encoding="utf-8")

    return {
        "mode": "fill",
        "model": settings.video_endpoint(model_spec).alias,
        "out_dir": str(dest_root),
        "generated": len(artifacts),
        "failed_attempts": len(failures),
        "artifacts": artifacts,
    }


def run_scenes_batch(
    settings: Settings,
    *,
    scenes_file: str,
    ref_image: str,
    out_dir: str | Path | None = None,
    model_spec: str | None = None,
    themes: str | None = None,
    ratio: str = "16:9",
    duration: int = 8,
    resolution: str = "720p",
    workers: int = 4,
    limit: int = 0,
    timeout_s: int = 1200,
    dry_run: bool = False,
) -> dict[str, Any]:
    p = Path(scenes_file).expanduser()
    if not p.is_file():
        p = settings.video_presets_dir / f"{scenes_file}.json"
    if not p.is_file():
        raise MediaCLIError(
            f"Scenes preset not found: {scenes_file} (searched {settings.video_presets_dir})",
            code="PRESET_NOT_FOUND",
            exit_code=EXIT_USAGE,
        )
    data = json.loads(p.read_text(encoding="utf-8"))
    prefix = data.get("prompt_prefix", "")
    items = data.get("items", [])
    if themes:
        wanted = {t.strip() for t in themes.split(",") if t.strip()}
        items = [it for it in items if it.get("theme") in wanted or it.get("slug") in wanted]
    if limit > 0:
        items = items[:limit]
    if not items:
        raise MediaCLIError("No scene items matched filters.", code="NO_INPUTS", exit_code=EXIT_USAGE)

    dest_root = default_output_dir("videos/scenes", p.stem, out_dir)
    tasks: list[dict[str, Any]] = []
    for idx, it in enumerate(items, start=1):
        theme = it.get("theme", "01_scene")
        slug = it.get("slug", f"s{idx:02d}")
        out_mp4 = dest_root / theme / f"{idx:02d}_{slug}.mp4"
        tasks.append({
            "index": idx,
            "theme": theme,
            "slug": slug,
            "title": it.get("title", slug),
            "duration": int(it.get("duration") or duration),
            "prompt": f"{prefix}{it.get('prompt', '')}",
            "output": str(out_mp4),
            "skip": out_mp4.is_file() and out_mp4.stat().st_size > MIN_VIDEO_BYTES,
        })

    todo = [t for t in tasks if not t["skip"]]
    if dry_run:
        return {
            "dry_run": True,
            "model": settings.video_endpoint(model_spec).alias,
            "out_dir": str(dest_root),
            "total": len(tasks),
            "to_generate": len(todo),
            "plan": tasks,
            "artifacts": [],
        }

    tls = threading.local()

    def _client() -> VideoClient:
        c = getattr(tls, "vc", None)
        if c is None:
            c = VideoClient(settings, model_spec)
            tls.vc = c
        return c

    def _run_one(t: dict[str, Any]) -> dict[str, Any]:
        try:
            res = _client().generate(
                t["prompt"],
                images=[ref_image],
                ratio=ratio,
                duration=t["duration"],
                resolution=resolution,
                timeout_s=timeout_s,
                output_path=t["output"],
            )
            return {"ok": True, "task": t, "res": res}
        except Exception as exc:
            return {"ok": False, "task": t, "error": str(exc)}

    artifacts: list[dict[str, Any]] = []
    failures: list[dict[str, Any]] = []
    with ThreadPoolExecutor(max_workers=max(1, workers)) as ex:
        for fut in as_completed([ex.submit(_run_one, t) for t in todo]):
            r = fut.result()
            if r["ok"]:
                artifacts.extend(r["res"].get("artifacts", []))
            else:
                failures.append({"task": r["task"], "error": r["error"]})

    manifest_entries = [
        {"theme": t["theme"], "slug": t["slug"], "title": t["title"], "path": t["output"]}
        for t in tasks
        if Path(t["output"]).is_file()
    ]
    manifest_path = dest_root / "scenes_manifest.json"
    manifest_path.write_text(json.dumps({"items": manifest_entries}, ensure_ascii=False, indent=2), encoding="utf-8")
    artifacts.append(make_artifact("file", manifest_path, extra={"role": "scenes_manifest"}))

    return {
        "model": settings.video_endpoint(model_spec).alias,
        "out_dir": str(dest_root),
        "manifest": str(manifest_path),
        "total": len(tasks),
        "succeeded": len(manifest_entries),
        "failed": len(failures),
        "artifacts": artifacts,
    }


def run_poster_video_pipeline(
    settings: Settings,
    *,
    tasks_file: str | Path,
    poster_dir: str | Path,
    out_dir: str | Path | None = None,
    model_spec: str | None = None,
    duration: int = 10,
    resolution: str = "1080p",
    image_size: str = "2K",
    only: str | None = None,
    keyframes_only: bool = False,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Poster/portrait -> stylized animation keyframes (privacy safe) -> Seedance multi-ref video."""
    tf = Path(tasks_file).expanduser().resolve()
    if not tf.is_file():
        raise MediaCLIError(f"Tasks JSON not found: {tf}", code="FILE_NOT_FOUND", exit_code=EXIT_USAGE)
    pdir = Path(poster_dir).expanduser().resolve()
    if not pdir.is_dir():
        raise MediaCLIError(f"Poster directory not found: {pdir}", code="DIR_NOT_FOUND", exit_code=EXIT_USAGE)

    raw_tasks = json.loads(tf.read_text(encoding="utf-8"))
    if isinstance(raw_tasks, dict):
        raw_tasks = [raw_tasks]
    if only:
        raw_tasks = [t for t in raw_tasks if t.get("name") == only]
    if not raw_tasks:
        raise MediaCLIError("No tasks matched.", code="NO_INPUTS", exit_code=EXIT_USAGE)

    dest_root = default_output_dir("videos/poster_video", tf.stem, out_dir)
    cache_dir = dest_root / "_keyframes"
    cache_dir.mkdir(parents=True, exist_ok=True)

    if dry_run:
        return {
            "dry_run": True,
            "model": settings.video_endpoint(model_spec).alias,
            "out_dir": str(dest_root),
            "tasks": [t.get("name") for t in raw_tasks],
            "artifacts": [],
        }

    ic = ImageClient(settings)
    vc = VideoClient(settings, model_spec) if not keyframes_only else None
    artifacts: list[dict[str, Any]] = []
    results: list[dict[str, Any]] = []

    for task in raw_tasks:
        name = task.get("name")
        if not name:
            raise MediaCLIError("Each poster-video task must have a 'name' field.", code="INVALID_ARGS", exit_code=EXIT_USAGE)
        if not keyframes_only and not task.get("prompt"):
            raise MediaCLIError(f"Task '{name}' is missing required 'prompt' field.", code="INVALID_ARGS", exit_code=EXIT_USAGE)
        style_key = task.get("style", "3d")
        style_desc = POSTER_STYLES.get(style_key, POSTER_STYLES["3d"])
        ratio = task.get("ratio", "9:16")
        keyframes: list[str] = []

        if "beats" in task and "anchor" in task:
            anchor_path = pdir / task["anchor"]
            if not anchor_path.is_file():
                raise MediaCLIError(f"Anchor image not found: {anchor_path}", code="FILE_NOT_FOUND", exit_code=EXIT_USAGE)
            wardrobe = task.get("wardrobe", "参考图中的服装")
            for idx, beat in enumerate(task["beats"], start=1):
                kf = cache_dir / f"{name}__b{idx}.jpg"
                if not (kf.is_file() and kf.stat().st_size > 20_000):
                    prompt = (
                        f"{style_desc}这是同一个连续故事的第{idx}个关键帧：严格保持同一角色五官与造型、"
                        f"统一服装为{wardrobe}、场景自然连贯；本帧情节：{beat}；无任何文字、字母、水印。"
                    )
                    ic.generate_to_file(prompt, images=[str(anchor_path)], size=image_size, output_path=kf)
                keyframes.append(str(kf))
        else:
            for poster_name in task.get("posters", []):
                src = pdir / poster_name
                if not src.is_file():
                    raise MediaCLIError(f"Poster image not found: {src}", code="FILE_NOT_FOUND", exit_code=EXIT_USAGE)
                kf = cache_dir / f"{style_key}_{Path(poster_name).name}"
                if not (kf.is_file() and kf.stat().st_size > 20_000):
                    prompt = (
                        f"{style_desc}严格保留参考图的人物姿态、构图、服装、配饰、场景与色调，"
                        "明确为非真人动画角色，无任何文字、字母、logo、水印。"
                    )
                    ic.generate_to_file(prompt, images=[str(src)], size=image_size, output_path=kf)
                keyframes.append(str(kf))

        entry: dict[str, Any] = {"name": name, "keyframes": keyframes}
        if not keyframes_only and vc is not None:
            out_mp4 = dest_root / f"{name}.mp4"
            if out_mp4.is_file() and out_mp4.stat().st_size > MIN_VIDEO_BYTES:
                entry["video"] = str(out_mp4)
                entry["skipped"] = True
                artifacts.append(make_artifact("video", out_mp4, extra={"name": name, "skipped": True}))
            else:
                res = vc.generate(
                    task["prompt"],
                    images=keyframes,
                    ratio=ratio,
                    duration=int(task.get("duration") or duration),
                    resolution=resolution,
                    output_path=out_mp4,
                )
                entry["video"] = res["path"]
                artifacts.extend(res.get("artifacts", []))
        results.append(entry)

    return {
        "model": settings.video_endpoint(model_spec).alias if not keyframes_only else "keyframes-only",
        "out_dir": str(dest_root),
        "results": results,
        "artifacts": artifacts,
    }
