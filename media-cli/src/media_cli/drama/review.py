"""Automated multi-stage review & shot-transition continuity evaluation for short dramas."""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import tempfile
import time
from difflib import SequenceMatcher
from pathlib import Path
from typing import Any

from openai import OpenAI
from PIL import Image, ImageDraw

from media_cli.audio.stt_analyze import transcribe_audio
from media_cli.core.config import Settings, no_proxy_httpx_client
from media_cli.core.ffmpeg import has_audio_stream, probe_duration, require_ffmpeg
from media_cli.core.output import log, make_artifact
from media_cli.drama.creative import _extract_json, call_brain_json, get_art_style
from media_cli.image.client import source_to_payload

SILENCE_THRESHOLD_DB = -45.0
ACTIVE_SPEECH_DB = -30.0
LOUDNESS_JUMP_WARN_DB = 8.0
DEFAULT_MIN_SCORE = 3.5


# ---------------------------------------------------------------------------
# FFmpeg & visual sampling helpers
# ---------------------------------------------------------------------------

def extract_frame(video_path: str | Path, ts_sec: float, dest_path: str | Path, ff: str | None = None) -> Path:
    """Extract a single frame at ts_sec to dest_path (JPEG)."""
    ffmpeg = ff or require_ffmpeg()
    dest = Path(dest_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    ts = max(0.0, float(ts_sec))
    cmd = [
        ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
        "-ss", f"{ts:.3f}", "-i", str(video_path),
        "-frames:v", "1", "-q:v", "3", str(dest),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
    if proc.returncode != 0 or not dest.is_file() or dest.stat().st_size == 0:
        # Fallback: try seeking from 0 if ts was too close to EOF
        fallback_cmd = [
            ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(video_path), "-frames:v", "1", "-q:v", "3", str(dest),
        ]
        subprocess.run(fallback_cmd, capture_output=True, text=True, timeout=30)
    return dest


def extract_tail_frame(video_path: str | Path, dest_path: str | Path, ff: str | None = None) -> Path | None:
    """Extract the tail frame (~0.15s before end) of a video segment."""
    ffmpeg = ff or require_ffmpeg()
    dur = probe_duration(video_path, ffmpeg)
    if dur <= 0.0:
        return None
    ts = max(0.0, dur - 0.15)
    out = extract_frame(video_path, ts, dest_path, ff=ffmpeg)
    return out if out.is_file() and out.stat().st_size > 0 else None


def _run_volumedetect(
    video_path: str | Path,
    *,
    ff: str,
    start_sec: float | None = None,
    duration_sec: float | None = None,
) -> tuple[float | None, float | None]:
    """Return (mean_volume_db, max_volume_db) via ffmpeg volumedetect."""
    cmd = [ff, "-hide_banner"]
    if start_sec is not None:
        cmd += ["-ss", f"{max(0.0, start_sec):.3f}"]
    if duration_sec is not None:
        cmd += ["-t", f"{max(0.1, duration_sec):.3f}"]
    cmd += ["-i", str(video_path), "-vn", "-af", "volumedetect", "-f", "null", "-"]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
    stderr = proc.stderr or ""
    mean_m = re.search(r"mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB", stderr)
    max_m = re.search(r"max_volume:\s*(-?\d+(?:\.\d+)?)\s*dB", stderr)
    mean_db = float(mean_m.group(1)) if mean_m else None
    max_db = float(max_m.group(1)) if max_m else None
    return mean_db, max_db


def probe_audio_metrics(video_path: str | Path, ff: str | None = None) -> dict[str, Any]:
    """Inspect audio presence, overall loudness, silence, and head/tail speech activity."""
    ffmpeg = ff or require_ffmpeg()
    dur = probe_duration(video_path, ffmpeg)
    has_aud = has_audio_stream(video_path, ffmpeg)
    if not has_aud or dur <= 0.0:
        return {
            "duration_sec": dur,
            "has_audio": False,
            "mean_volume_db": None,
            "max_volume_db": None,
            "head_max_db": None,
            "tail_max_db": None,
            "is_silent": True,
            "head_active": False,
            "tail_active": False,
        }

    mean_db, max_db = _run_volumedetect(video_path, ff=ffmpeg)
    win = min(0.8, max(0.3, dur * 0.25))
    _, head_max = _run_volumedetect(video_path, ff=ffmpeg, start_sec=0.0, duration_sec=win)
    _, tail_max = _run_volumedetect(video_path, ff=ffmpeg, start_sec=max(0.0, dur - win), duration_sec=win)

    is_silent = max_db is None or max_db < SILENCE_THRESHOLD_DB
    head_active = head_max is not None and head_max > ACTIVE_SPEECH_DB
    tail_active = tail_max is not None and tail_max > ACTIVE_SPEECH_DB

    return {
        "duration_sec": dur,
        "has_audio": True,
        "mean_volume_db": mean_db,
        "max_volume_db": max_db,
        "head_max_db": head_max,
        "tail_max_db": tail_max,
        "is_silent": is_silent,
        "head_active": head_active,
        "tail_active": tail_active,
    }


def _paste_labeled_tile(canvas: Image.Image, img_path: Path, box: tuple[int, int, int, int], label: str) -> None:
    x0, y0, tw, th = box
    if not img_path.is_file() or img_path.stat().st_size == 0:
        return
    with Image.open(img_path) as raw:
        im = raw.convert("RGB")
        im.thumbnail((tw, th), Image.Resampling.LANCZOS)
        ox = x0 + (tw - im.width) // 2
        oy = y0 + (th - im.height) // 2
        canvas.paste(im, (ox, oy))
    draw = ImageDraw.Draw(canvas)
    draw.rectangle([x0 + 4, y0 + 4, x0 + min(tw - 4, 8 * len(label) + 18), y0 + 26], fill=(0, 0, 0))
    draw.text((x0 + 10, y0 + 8), label, fill=(255, 255, 255))


def build_shot_grid(video_path: str | Path, dest_path: str | Path, ff: str | None = None) -> Path | None:
    """Sample 4 representative frames from a shot and compose a 2x2 JPEG grid."""
    ffmpeg = ff or require_ffmpeg()
    dur = probe_duration(video_path, ffmpeg)
    if dur <= 0.0:
        return None
    fracs = (0.10, 0.38, 0.68, 0.92)
    dest = Path(dest_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    tw, th = 480, 270
    canvas = Image.new("RGB", (tw * 2, th * 2), (18, 18, 18))
    with tempfile.TemporaryDirectory(prefix="mc_grid_") as td:
        tmp = Path(td)
        for i, f in enumerate(fracs):
            ts = max(0.0, min(dur - 0.1, dur * f))
            fp = extract_frame(video_path, ts, tmp / f"f{i}.jpg", ff=ffmpeg)
            col, row = i % 2, i // 2
            _paste_labeled_tile(canvas, fp, (col * tw, row * th, tw, th), f"{ts:.1f}s")
    canvas.save(dest, format="JPEG", quality=88)
    return dest


def build_transition_strip(
    prev_video: str | Path,
    curr_video: str | Path,
    dest_path: str | Path,
    ff: str | None = None,
) -> Path | None:
    """Compose a 1x4 horizontal strip: [Prev -0.6s | Prev End | Curr Start | Curr +0.6s]."""
    ffmpeg = ff or require_ffmpeg()
    d_prev = probe_duration(prev_video, ffmpeg)
    d_curr = probe_duration(curr_video, ffmpeg)
    if d_prev <= 0.0 or d_curr <= 0.0:
        return None
    dest = Path(dest_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    tw, th = 360, 240
    canvas = Image.new("RGB", (tw * 4, th), (18, 18, 18))
    samples = [
        (prev_video, max(0.0, d_prev - 0.6), "Prev -0.6s"),
        (prev_video, max(0.0, d_prev - 0.12), "Prev End"),
        (curr_video, min(0.12, d_curr * 0.1), "Curr Start"),
        (curr_video, min(0.6, d_curr * 0.25), "Curr +0.6s"),
    ]
    with tempfile.TemporaryDirectory(prefix="mc_trans_") as td:
        tmp = Path(td)
        for i, (vp, ts, label) in enumerate(samples):
            fp = extract_frame(vp, ts, tmp / f"t{i}.jpg", ff=ffmpeg)
            _paste_labeled_tile(canvas, fp, (i * tw, 0, tw, th), label)
    canvas.save(dest, format="JPEG", quality=88)
    return dest


# ---------------------------------------------------------------------------
# Dialogue & Vision helpers
# ---------------------------------------------------------------------------

def _normalize_text(text: str) -> str:
    return "".join(re.findall(r"[\u4e00-\u9fffA-Za-z0-9]+", (text or "").lower()))


def dialogue_similarity(expected: str, actual: str) -> float:
    """Normalized character similarity in [0.0, 1.0] for Chinese/alphanumeric speech."""
    a = _normalize_text(expected)
    b = _normalize_text(actual)
    if not a:
        return 1.0
    if not b:
        return 0.0
    return round(SequenceMatcher(None, a, b).ratio(), 3)


def _call_vision_json(
    settings: Settings,
    image_paths: list[str | Path],
    prompt: str,
) -> dict[str, Any] | None:
    """Call Vision LLM with one or more images and parse a JSON object. Returns None if unavailable."""
    ep = settings.vision_endpoint()
    if not ep.ready:
        log("Vision endpoint not configured; skipping visual review step.")
        return None
    content: list[dict[str, Any]] = []
    for p in image_paths:
        sp = str(p)
        if os.path.exists(sp):
            content.append({"type": "image_url", "image_url": {"url": source_to_payload(sp, long_edge=1280)}})
    if not content:
        return None
    content.append({"type": "text", "text": prompt})
    client = OpenAI(
        base_url=ep.base_url,
        api_key=ep.api_key,
        timeout=120.0,
        http_client=no_proxy_httpx_client(120.0),
    )
    try:
        resp = client.chat.completions.create(
            model=ep.model,
            messages=[{"role": "user", "content": content}],
            temperature=0.2,
        )
        raw = (resp.choices[0].message.content or "").strip()
        return _extract_json(raw)
    except Exception as exc:
        log(f"Vision review call failed ({exc}); continuing with non-visual metrics.")
        return None


# ---------------------------------------------------------------------------
# Gate 1: Script review
# ---------------------------------------------------------------------------

def review_script(
    settings: Settings,
    project: dict[str, Any],
    *,
    use_llm: bool = True,
) -> dict[str, Any]:
    """Check script integrity, dialogue pacing, and adjacent shot transition coherence."""
    script = project.get("script", {})
    shots = project.get("shots", [])
    chars = {c.get("name", ""): c for c in script.get("characters", []) if c.get("name")}
    issues: list[str] = []

    if not shots:
        issues.append("剧本缺少分镜列表。")

    for c in script.get("characters", []):
        if not (c.get("voice_hint") or "").strip():
            issues.append(f"角色 {c.get('name', '?')} 缺少自然语言音色特征 voice_hint。")

    for idx, s in enumerate(shots, start=1):
        dur = int(s.get("duration") or 6)
        for cn in s.get("characters", []):
            if cn not in chars:
                issues.append(f"镜头 {idx} 引用了未定义角色：{cn}。")
        total_chars = 0
        for d in s.get("dialogues", []):
            speaker = d.get("character", "")
            if speaker and speaker not in chars:
                issues.append(f"镜头 {idx} 对白说话人未在角色表中定义：{speaker}。")
            total_chars += len(_normalize_text(d.get("text", "")))
        # Rough pacing rule: ~4 Chinese chars/sec after initial 1.5s establish
        max_comfortable = max(14, int((dur - 1.5) * 4.5))
        if total_chars > max_comfortable:
            issues.append(f"镜头 {idx} 对白过长（{total_chars} 字 / {dur}s），易导致语速过快或尾音被截断。")
        if idx == 1 and s.get("use_prev_tail_frame"):
            issues.append("首镜不应开启 use_prev_tail_frame。")
        if s.get("use_prev_tail_frame") and s.get("transition_from_prev") != "continuous":
            issues.append(f"镜头 {idx} 非 continuous 衔接却开启了 use_prev_tail_frame。")

    llm_review: dict[str, Any] | None = None
    if use_llm and shots and settings.brain_endpoint().ready:
        compact_shots = [
            {
                "index": s.get("index"),
                "title": s.get("title"),
                "scene": s.get("scene"),
                "camera": s.get("camera"),
                "duration": s.get("duration"),
                "transition_from_prev": s.get("transition_from_prev", "cut"),
                "use_prev_tail_frame": bool(s.get("use_prev_tail_frame", False)),
                "action": s.get("action"),
                "dialogues": s.get("dialogues", []),
            }
            for s in shots
        ]
        sys_p = (
            "你是资深短视频剪辑与分镜导演，请评估以下短剧分镜的叙事流畅度与相邻分镜衔接合理性。"
            "只输出一个合法 JSON："
            '{"score": 4.2, "issues": ["具体问题"], "transition_suggestions": [{"to_shot": 2, "advice": "建议"}]}'
        )
        usr_p = json.dumps({"title": script.get("title"), "shots": compact_shots}, ensure_ascii=False)
        try:
            llm_review = call_brain_json(settings, sys_p, usr_p)
            for item in llm_review.get("issues", []) or []:
                if isinstance(item, str) and item.strip():
                    issues.append(item.strip())
        except Exception as exc:
            log(f"LLM script review skipped: {exc}")

    base_score = float(llm_review.get("score", 4.5)) if isinstance(llm_review, dict) else 4.5
    penalty = min(2.5, 0.35 * len(issues))
    score = round(max(1.0, min(5.0, base_score if llm_review else 5.0 - penalty)), 2)
    return {
        "score": score,
        "passed": score >= DEFAULT_MIN_SCORE and len(issues) <= 3,
        "issues": issues,
        "llm_review": llm_review,
    }


# ---------------------------------------------------------------------------
# Gate 2: Character portrait review
# ---------------------------------------------------------------------------

def review_portraits(
    settings: Settings,
    project: dict[str, Any],
    base: Path,
    *,
    use_vision: bool = True,
    min_score: float = DEFAULT_MIN_SCORE,
) -> list[dict[str, Any]]:
    """Evaluate generated character reference portraits for single-subject, art style, and fidelity."""
    art = get_art_style(project.get("art_style"))
    results: list[dict[str, Any]] = []
    for c in project.get("script", {}).get("characters", []):
        name = c.get("name", "")
        ref = c.get("ref_image", "")
        if not ref or not os.path.exists(ref):
            results.append({
                "character": name,
                "ref_image": ref,
                "score": 0.0,
                "passed": False,
                "issues": ["缺少角色定妆照文件"],
                "redo_feedback": "重新生成单人正面胸像定妆照",
            })
            continue

        if not use_vision:
            results.append({
                "character": name,
                "ref_image": ref,
                "score": 4.0,
                "passed": True,
                "issues": [],
                "redo_feedback": "",
            })
            continue

        prompt = (
            f"请作为动画美术指导评审这张角色定妆照。目标画风：{art['label']}（{art['desc']}，严禁真人摄影感）。\n"
            f"角色：{name}；外观设定：{c.get('appearance', '')}；记忆点：{c.get('tag', '')}。\n"
            "请检查：1) 是否为单人正面胸像（无第二人、无多视图拼图、无文字水印）；"
            "2) 是否严格符合目标非真人画风；3) 外观特征是否符合设定。\n"
            "只输出合法 JSON："
            '{"score": 4.5, "single_person": true, "style_ok": true, "no_watermark": true, '
            '"issues": ["问题列表，无问题则空数组"], "redo_feedback": "若需重绘给出的简短具体修改指令，否则空字符串"}'
        )
        v = _call_vision_json(settings, [ref], prompt)
        if not isinstance(v, dict):
            results.append({
                "character": name,
                "ref_image": ref,
                "score": 4.0,
                "passed": True,
                "issues": [],
                "redo_feedback": "",
                "vision_skipped": True,
            })
            continue

        score = float(v.get("score", 4.0))
        issues = [str(x) for x in (v.get("issues") or []) if str(x).strip()]
        fatal = (v.get("single_person") is False) or (v.get("style_ok") is False) or (v.get("no_watermark") is False)
        passed = (score >= min_score) and (not fatal)
        results.append({
            "character": name,
            "ref_image": ref,
            "score": round(score, 2),
            "passed": passed,
            "issues": issues,
            "redo_feedback": str(v.get("redo_feedback") or ""),
            "details": v,
        })
    return results


# ---------------------------------------------------------------------------
# Gate 3A: Single shot review (hard metrics + STT + Vision)
# ---------------------------------------------------------------------------

def review_single_shot(
    settings: Settings,
    project: dict[str, Any],
    base: Path,
    shot: dict[str, Any],
    *,
    use_stt: bool = True,
    use_vision: bool = True,
    min_score: float = DEFAULT_MIN_SCORE,
) -> dict[str, Any]:
    """Evaluate a single generated shot across FFmpeg hard metrics, native-audio STT, and Vision."""
    idx = int(shot.get("index") or 0)
    vp = shot.get("video_file", "")
    fatal_issues: list[str] = []
    issues: list[str] = []
    feedbacks: list[str] = []

    if not vp or not os.path.exists(vp):
        return {
            "shot": idx,
            "video_file": vp,
            "score": 0.0,
            "passed": False,
            "fatal_issues": ["分镜视频文件不存在"],
            "issues": ["分镜视频文件不存在"],
            "redo_feedback": "重新生成该分镜视频",
            "audio_metrics": {},
            "stt": None,
            "visual": None,
        }

    ff = require_ffmpeg()
    audio_metrics = probe_audio_metrics(vp, ff)
    dur = audio_metrics.get("duration_sec", 0.0)
    if dur < 1.5:
        fatal_issues.append(f"视频时长异常过短（{dur:.1f}s）")

    dialogues = [d for d in shot.get("dialogues", []) if (d.get("text") or "").strip()]
    expected_text = " ".join(d["text"].strip() for d in dialogues)

    if not audio_metrics.get("has_audio") or audio_metrics.get("is_silent"):
        if dialogues:
            fatal_issues.append("有台词分镜但原生音轨缺失或静音")
            feedbacks.append("确保生成清晰响亮的原生人声对白与环境音效，不要静音")
        else:
            issues.append("无台词分镜原生音轨近乎静音，缺少环境氛围音")

    # Local SenseVoiceSmall STT verification on native audio
    stt_res: dict[str, Any] | None = None
    if use_stt and dialogues and audio_metrics.get("has_audio") and not audio_metrics.get("is_silent"):
        try:
            with tempfile.TemporaryDirectory(prefix="mc_shot_stt_") as td:
                wav_path = Path(td) / "audio.wav"
                subprocess.run(
                    [ff, "-y", "-hide_banner", "-loglevel", "error", "-i", vp, "-vn", "-ac", "1", "-ar", "16000", str(wav_path)],
                    capture_output=True, text=True, timeout=30,
                )
                if wav_path.is_file() and wav_path.stat().st_size > 1000:
                    raw_stt = transcribe_audio(settings, audio_path=wav_path, language="zh")
                    transcript = (raw_stt.get("text") or "").strip()
                    sim = dialogue_similarity(expected_text, transcript)
                    stt_res = {
                        "expected": expected_text,
                        "transcript": transcript,
                        "similarity": sim,
                        "emotion": raw_stt.get("emotion", ""),
                        "event": raw_stt.get("event", ""),
                    }
                    if sim < 0.25:
                        fatal_issues.append(f"原生音频台词严重缺失或念错（匹配度 {sim:.0%}，识别：「{transcript[:30]}」）")
                        feedbacks.append(f"人物口型清晰并完整说出对白：「{expected_text}」，咬字清楚、环境音不要盖过人声")
                    elif sim < 0.50:
                        issues.append(f"原生音频台词部分漏字或含糊（匹配度 {sim:.0%}，识别：「{transcript[:30]}」）")
                        feedbacks.append(f"让对白「{expected_text}」更清晰完整")
        except Exception as exc:
            log(f"Shot {idx:02d} STT check skipped: {exc}")

    # Visual 2x2 grid + character refs review
    visual_res: dict[str, Any] | None = None
    grid_path: Path | None = None
    if use_vision:
        reviews_dir = base / "reviews"
        reviews_dir.mkdir(exist_ok=True)
        grid_path = build_shot_grid(vp, reviews_dir / f"shot_{idx:02d}_grid.jpg", ff=ff)
        if grid_path and grid_path.is_file():
            chars = {c["name"]: c for c in project.get("script", {}).get("characters", [])}
            ref_imgs: list[str | Path] = [grid_path]
            ref_names: list[str] = []
            for cn in shot.get("characters", []):
                ri = chars.get(cn, {}).get("ref_image", "")
                if ri and os.path.exists(ri):
                    ref_imgs.append(ri)
                    ref_names.append(cn)
            art = get_art_style(project.get("art_style"))
            ref_desc = f"图2起依次为角色定妆参考图（{'、'.join(ref_names)}）。" if ref_names else ""
            prompt = (
                f"请评审图1（第{idx}镜的 2x2 关键帧采样图）。{ref_desc}\n"
                f"目标画风：{art['label']}（非真人）；场景：{shot.get('scene', '')}；"
                f"动作：{shot.get('action', '')}；情绪：{shot.get('emotion', '')}。\n"
                "请从 1-5 分评估：character_consistency（角色一致性）、style_stability（画风稳定与无变形穿帮）、"
                "action_accuracy（动作与场景还原度），并给出 visual_score（综合分）、issues 和 redo_feedback。\n"
                "只输出合法 JSON："
                '{"character_consistency": 4, "style_stability": 4, "action_accuracy": 4, '
                '"visual_score": 4.0, "issues": [], "redo_feedback": ""}'
            )
            v = _call_vision_json(settings, ref_imgs, prompt)
            if isinstance(v, dict):
                visual_res = v
                for it in v.get("issues") or []:
                    if str(it).strip():
                        issues.append(str(it).strip())
                if str(v.get("redo_feedback") or "").strip():
                    feedbacks.append(str(v["redo_feedback"]).strip())
                if float(v.get("visual_score", 4.0)) < 2.5:
                    fatal_issues.append(f"画面质量或角色一致性严重不达标（视觉分 {v.get('visual_score')}）")

    # Compute overall shot score
    components: list[float] = []
    if visual_res is not None:
        components.append(float(visual_res.get("visual_score", 4.0)))
    else:
        components.append(4.2 if not fatal_issues else 1.5)

    if stt_res is not None:
        # Map similarity [0..1] to [1..5]
        stt_score = 1.0 + 4.0 * float(stt_res["similarity"])
        components.append(stt_score)
    elif dialogues and (not audio_metrics.get("has_audio") or audio_metrics.get("is_silent")):
        components.append(1.0)

    score = round(max(0.0, min(5.0, sum(components) / len(components))), 2)
    if fatal_issues:
        score = min(score, 2.4)

    passed = (score >= min_score) and (not fatal_issues)
    return {
        "shot": idx,
        "video_file": vp,
        "grid_image": str(grid_path) if grid_path else "",
        "score": score,
        "passed": passed,
        "fatal_issues": fatal_issues,
        "issues": issues,
        "redo_feedback": "；".join(dict.fromkeys(feedbacks)),
        "audio_metrics": audio_metrics,
        "stt": stt_res,
        "visual": visual_res,
    }


# ---------------------------------------------------------------------------
# Gate 3B: Adjacent shot transition continuity review
# ---------------------------------------------------------------------------

def _default_xfd_for_transition(transition_type: str, head_active: bool, tail_active: bool) -> float:
    """Choose a safe xfade/acrossfade duration that avoids eating dialogue."""
    if head_active or tail_active:
        return 0.15
    if transition_type == "scene_change":
        return 0.55
    if transition_type == "continuous":
        return 0.25
    return 0.35


def review_transition(
    settings: Settings,
    project: dict[str, Any],
    base: Path,
    prev_shot: dict[str, Any],
    curr_shot: dict[str, Any],
    *,
    prev_audio_metrics: dict[str, Any] | None = None,
    curr_audio_metrics: dict[str, Any] | None = None,
    use_vision: bool = True,
    min_score: float = DEFAULT_MIN_SCORE,
) -> dict[str, Any]:
    """Evaluate visual, motion, and audio transition smoothness between two adjacent shots."""
    i = int(prev_shot.get("index") or 0)
    j = int(curr_shot.get("index") or 0)
    vp_prev = prev_shot.get("video_file", "")
    vp_curr = curr_shot.get("video_file", "")
    tr_type = str(curr_shot.get("transition_from_prev") or "cut")

    if not (vp_prev and os.path.exists(vp_prev) and vp_curr and os.path.exists(vp_curr)):
        return {
            "from_shot": i,
            "to_shot": j,
            "transition_type": tr_type,
            "smoothness_score": 0.0,
            "passed": False,
            "issues": ["相邻分镜视频缺失，无法评估衔接"],
            "redo_feedback": "",
            "compose_hint": {"xfd_sec": 0.35},
            "strip_image": "",
        }

    ff = require_ffmpeg()
    pm = prev_audio_metrics or probe_audio_metrics(vp_prev, ff)
    cm = curr_audio_metrics or probe_audio_metrics(vp_curr, ff)

    issues: list[str] = []
    feedbacks: list[str] = []

    # Audio continuity checks
    p_mean = pm.get("mean_volume_db")
    c_mean = cm.get("mean_volume_db")
    loudness_diff = abs(p_mean - c_mean) if (p_mean is not None and c_mean is not None) else 0.0
    if loudness_diff > LOUDNESS_JUMP_WARN_DB:
        issues.append(f"切点音频响度跳变明显（镜{i} {p_mean:.1f}dB -> 镜{j} {c_mean:.1f}dB，差值 {loudness_diff:.1f}dB），合成时需响度均衡")

    speech_cut_risk = bool(pm.get("tail_active") or cm.get("head_active"))
    if speech_cut_risk:
        issues.append(f"切点附近存在语音/强音效活动，已自动缩短转场时长防止吞字")

    recommended_xfd = _default_xfd_for_transition(tr_type, bool(cm.get("head_active")), bool(pm.get("tail_active")))

    # Visual 1x4 transition strip check
    reviews_dir = base / "reviews"
    reviews_dir.mkdir(exist_ok=True)
    strip_path = build_transition_strip(vp_prev, vp_curr, reviews_dir / f"trans_{i:02d}_{j:02d}.jpg", ff=ff)

    vision_res: dict[str, Any] | None = None
    if use_vision and strip_path and strip_path.is_file():
        prompt = (
            f"请作为资深短剧剪辑师，评审图1中相邻两个分镜的衔接流畅度。\n"
            f"图1从左到右依次为：[镜{i} 倒数0.6s | 镜{i} 尾帧 | 镜{j} 首帧 | 镜{j} +0.6s]。\n"
            f"预期衔接类型：{tr_type}（continuous=同场景连续，cut=常规切镜/正反打，scene_change=换场景）。\n"
            f"镜{i}：{prev_shot.get('scene', '')}｜{prev_shot.get('camera', '')}｜{prev_shot.get('action', '')}\n"
            f"镜{j}：{curr_shot.get('scene', '')}｜{curr_shot.get('camera', '')}｜{curr_shot.get('action', '')}\n"
            "请重点检查：\n"
            "1) visual_continuity（同场景光线/色调/人物服装/左右站位是否连贯无越轴，跨场景画风是否统一）；\n"
            "2) motion_pacing（动作与镜头运动方向是否顺滑，有无生硬截断或开头废帧闪变）；\n"
            "3) framing_rhythm（景别与构图切换是否有节奏感、无突兀跳切）。\n"
            "只输出合法 JSON："
            '{"visual_continuity": 4, "motion_pacing": 4, "framing_rhythm": 4, "smoothness_score": 4.0, '
            '"issues": [], "redo_feedback": "若需重做下一镜给出具体衔接修正指令，否则空字符串", '
            '"recommended_xfd": 0.35}'
        )
        v = _call_vision_json(settings, [strip_path], prompt)
        if isinstance(v, dict):
            vision_res = v
            for it in v.get("issues") or []:
                if str(it).strip():
                    issues.append(str(it).strip())
            if str(v.get("redo_feedback") or "").strip():
                feedbacks.append(str(v["redo_feedback"]).strip())
            v_xfd = v.get("recommended_xfd")
            if isinstance(v_xfd, (int, float)) and 0.05 <= float(v_xfd) <= 0.8:
                # Never let vision xfd override speech-safety cap
                recommended_xfd = min(recommended_xfd, float(v_xfd)) if speech_cut_risk else float(v_xfd)

    if vision_res is not None:
        smoothness = float(vision_res.get("smoothness_score", 4.0))
    else:
        smoothness = 4.2 - (0.4 if loudness_diff > LOUDNESS_JUMP_WARN_DB else 0.0)
    smoothness = round(max(1.0, min(5.0, smoothness)), 2)

    return {
        "from_shot": i,
        "to_shot": j,
        "transition_type": tr_type,
        "smoothness_score": smoothness,
        "passed": smoothness >= min_score,
        "loudness_diff_db": round(loudness_diff, 2),
        "speech_cut_risk": speech_cut_risk,
        "issues": issues,
        "redo_feedback": "；".join(dict.fromkeys(feedbacks)),
        "compose_hint": {
            "xfd_sec": round(max(0.1, min(0.8, recommended_xfd)), 2),
        },
        "strip_image": str(strip_path) if strip_path else "",
        "visual": vision_res,
    }


# ---------------------------------------------------------------------------
# Full project review orchestrator (with optional best-of-N auto-fix)
# ---------------------------------------------------------------------------

def review_drama(
    settings: Settings,
    *,
    project_id: str,
    scope: str = "all",
    use_stt: bool = True,
    use_vision: bool = True,
    auto_fix: bool = False,
    max_retries: int = 1,
    min_score: float = DEFAULT_MIN_SCORE,
) -> dict[str, Any]:
    """Run multi-stage drama review (script, portraits, shots, transitions) and optionally auto-fix."""
    from media_cli.drama.pipeline import load_project, redo_drama_item, save_project

    project, base = load_project(settings, project_id)
    report: dict[str, Any] = {
        "project_id": project["id"],
        "scope": scope,
        "min_score": min_score,
        "reviewed_at": time.time(),
        "script": None,
        "portraits": [],
        "shots": [],
        "transitions": [],
        "auto_fixed": [],
    }
    artifacts: list[dict[str, Any]] = []

    if scope in ("all", "script"):
        log("Reviewing drama script...")
        report["script"] = review_script(settings, project, use_llm=use_vision)

    if scope in ("all", "portraits"):
        log("Reviewing character portraits...")
        p_reviews = review_portraits(settings, project, base, use_vision=use_vision, min_score=min_score)
        if auto_fix and max_retries > 0:
            for idx_p, pr in enumerate(p_reviews):
                if pr["passed"] or not pr.get("character"):
                    continue
                cname = pr["character"]
                best_pr = pr
                ref_path = Path(pr["ref_image"]) if pr.get("ref_image") else None
                backup_img = ref_path.with_suffix(".prev_best.jpg") if (ref_path and ref_path.is_file()) else None
                if backup_img and ref_path:
                    shutil.copy2(ref_path, backup_img)
                try:
                    for attempt in range(1, max_retries + 1):
                        fb = best_pr.get("redo_feedback") or "；".join(best_pr.get("issues", [])) or "严格单人正面胸像、非真人画风、无水印"
                        log(f"  Auto-fixing portrait '{cname}' (attempt {attempt}/{max_retries}): {fb[:60]}")
                        try:
                            redo_drama_item(settings, project_id=project["id"], character=cname, feedback=fb)
                        except Exception as retry_exc:
                            log(f"  Portrait '{cname}' retry failed ({retry_exc}); keeping previous best image.")
                            if backup_img and backup_img.is_file() and ref_path:
                                shutil.copy2(backup_img, ref_path)
                            break
                        project, base = load_project(settings, project["id"])
                        refreshed = [x for x in review_portraits(settings, project, base, use_vision=use_vision, min_score=min_score) if x["character"] == cname]
                        if refreshed:
                            cand_pr = refreshed[0]
                            cand_path = Path(cand_pr["ref_image"]) if cand_pr.get("ref_image") else ref_path
                            if cand_pr["score"] >= best_pr["score"]:
                                best_pr = cand_pr
                                if cand_path and cand_path.is_file():
                                    ref_path = cand_path
                                    if backup_img is None:
                                        backup_img = ref_path.with_suffix(".prev_best.jpg")
                                    shutil.copy2(ref_path, backup_img)
                            elif backup_img and backup_img.is_file() and ref_path:
                                shutil.copy2(backup_img, ref_path)
                            report["auto_fixed"].append({"type": "portrait", "character": cname, "attempt": attempt, "score": cand_pr["score"]})
                        if best_pr["passed"]:
                            break
                finally:
                    if backup_img and backup_img.exists():
                        backup_img.unlink()
                p_reviews[idx_p] = best_pr
        report["portraits"] = p_reviews

    shot_audio_map: dict[int, dict[str, Any]] = {}
    if scope in ("all", "shots", "transitions"):
        shots = project.get("shots", [])
        if scope in ("all", "shots"):
            log(f"Reviewing {len(shots)} shot(s) (audio + STT + visual)...")
            for shot in shots:
                if not (shot.get("video_file") and os.path.exists(shot["video_file"])):
                    continue
                sr = review_single_shot(settings, project, base, shot, use_stt=use_stt, use_vision=use_vision, min_score=min_score)
                if auto_fix and max_retries > 0 and not sr["passed"]:
                    sr, fixed_log = _autofix_shot_best_of_n(
                        settings, project, base, shot, sr,
                        use_stt=use_stt, use_vision=use_vision,
                        max_retries=max_retries, min_score=min_score,
                    )
                    report["auto_fixed"].extend(fixed_log)
                    project, base = load_project(settings, project["id"])
                report["shots"].append(sr)
                shot_audio_map[sr["shot"]] = sr.get("audio_metrics", {})

        if scope in ("all", "transitions"):
            shots = project.get("shots", [])
            log("Reviewing adjacent shot transitions...")
            for k in range(len(shots) - 1):
                s_prev, s_curr = shots[k], shots[k + 1]
                if not (s_prev.get("video_file") and os.path.exists(s_prev["video_file"]) and s_curr.get("video_file") and os.path.exists(s_curr["video_file"])):
                    continue
                tr = review_transition(
                    settings, project, base, s_prev, s_curr,
                    prev_audio_metrics=shot_audio_map.get(int(s_prev.get("index") or 0)),
                    curr_audio_metrics=shot_audio_map.get(int(s_curr.get("index") or 0)),
                    use_vision=use_vision,
                    min_score=min_score,
                )
                if auto_fix and max_retries > 0 and not tr["passed"]:
                    fb = tr.get("redo_feedback") or "；".join(tr.get("issues", [])) or f"增强与镜头{s_prev.get('index')}的画面光线、站位与节奏衔接流畅度"
                    best_tr = tr
                    accepted_redo = False
                    vp = Path(s_curr["video_file"])
                    backup = vp.with_suffix(".prev_best.mp4")
                    shutil.copy2(vp, backup)
                    try:
                        for attempt in range(1, max_retries + 1):
                            log(f"  Auto-fixing transition {tr['from_shot']}->{tr['to_shot']} by redoing shot {tr['to_shot']} (attempt {attempt}/{max_retries})")
                            try:
                                redo_drama_item(settings, project_id=project["id"], shot_index=tr["to_shot"], feedback=fb)
                            except Exception as retry_exc:
                                log(f"  Transition retry for shot {tr['to_shot']} failed ({retry_exc}); restoring previous best video.")
                                shutil.copy2(backup, vp)
                                project, base = load_project(settings, project["id"])
                                cur_s = project["shots"][k + 1]
                                cur_s["video_file"] = str(vp)
                                cur_s["status"] = "done"
                                cur_s["error"] = ""
                                save_project(settings, project)
                                break
                            project, base = load_project(settings, project["id"])
                            s_prev = project["shots"][k]
                            s_curr = project["shots"][k + 1]
                            cand = review_transition(settings, project, base, s_prev, s_curr, use_vision=use_vision, min_score=min_score)
                            report["auto_fixed"].append({
                                "type": "transition",
                                "from_shot": tr["from_shot"],
                                "to_shot": tr["to_shot"],
                                "attempt": attempt,
                                "score": cand["smoothness_score"],
                            })
                            if cand["smoothness_score"] >= best_tr["smoothness_score"]:
                                best_tr = cand
                                accepted_redo = True
                                shutil.copy2(vp, backup)
                            else:
                                shutil.copy2(backup, vp)
                            if best_tr["passed"]:
                                break
                    finally:
                        if backup.exists():
                            backup.unlink()
                    tr = best_tr
                    if accepted_redo:
                        # Refresh single-shot review & audio metrics so downstream transitions use updated shot audio
                        refreshed_sr = review_single_shot(
                            settings, project, base, project["shots"][k + 1],
                            use_stt=use_stt, use_vision=use_vision, min_score=min_score,
                        )
                        shot_audio_map[refreshed_sr["shot"]] = refreshed_sr.get("audio_metrics", {})
                        for idx_r, existing_sr in enumerate(report["shots"]):
                            if existing_sr.get("shot") == refreshed_sr["shot"]:
                                report["shots"][idx_r] = refreshed_sr
                                break
                report["transitions"].append(tr)
                if tr.get("strip_image") and os.path.exists(tr["strip_image"]):
                    artifacts.append(make_artifact("image", tr["strip_image"], extra={"role": f"transition_{tr['from_shot']}_{tr['to_shot']}"}))

    # Compute summary
    all_scores: list[float] = []
    if report["script"]:
        all_scores.append(report["script"]["score"])
    all_scores.extend(p["score"] for p in report["portraits"])
    all_scores.extend(s["score"] for s in report["shots"])
    all_scores.extend(t["smoothness_score"] for t in report["transitions"])

    overall_score = round(sum(all_scores) / len(all_scores), 2) if all_scores else 0.0
    passed_all = (
        (report["script"] is None or report["script"]["passed"])
        and all(p["passed"] for p in report["portraits"])
        and all(s["passed"] for s in report["shots"])
        and all(t["passed"] for t in report["transitions"])
    )
    report["overall_score"] = overall_score
    report["passed"] = passed_all

    review_file = base / "review.json"
    review_file.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    artifacts.insert(0, make_artifact("file", review_file, extra={"role": "review_json"}))

    prev_review_summary = project.get("review") if isinstance(project.get("review"), dict) else {}
    merged_transitions = (
        [
            {
                "from_shot": t["from_shot"],
                "to_shot": t["to_shot"],
                "smoothness_score": t["smoothness_score"],
                "compose_hint": t.get("compose_hint", {}),
            }
            for t in report["transitions"]
        ]
        if scope in ("all", "transitions")
        else list(prev_review_summary.get("transitions") or [])
    )
    project["review"] = {
        **prev_review_summary,
        "overall_score": overall_score,
        "passed": passed_all,
        "last_scope": scope,
        "review_file": str(review_file),
        "transitions": merged_transitions,
    }
    save_project(settings, project)
    report["artifacts"] = artifacts
    return report


def _autofix_shot_best_of_n(
    settings: Settings,
    project: dict[str, Any],
    base: Path,
    shot: dict[str, Any],
    initial_review: dict[str, Any],
    *,
    use_stt: bool,
    use_vision: bool,
    max_retries: int,
    min_score: float,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Retry a failing shot up to max_retries and keep the highest-scoring video."""
    from media_cli.drama.pipeline import load_project, redo_drama_item, save_project

    idx = int(shot.get("index") or 0)
    vp = Path(shot["video_file"])
    backup = vp.with_suffix(".prev_best.mp4")
    shutil.copy2(vp, backup)
    best = initial_review
    fix_logs: list[dict[str, Any]] = []
    try:
        for attempt in range(1, max_retries + 1):
            fb = best.get("redo_feedback") or "；".join(best.get("fatal_issues") or best.get("issues") or []) or "修正画面人物一致性并确保原生对白清晰完整"
            log(f"  Auto-fixing shot {idx:02d} (attempt {attempt}/{max_retries}): {fb[:70]}")
            try:
                redo_drama_item(settings, project_id=project["id"], shot_index=idx, feedback=fb)
            except Exception as retry_exc:
                log(f"  Shot {idx:02d} retry failed ({retry_exc}); restoring previous best video.")
                shutil.copy2(backup, vp)
                project, base = load_project(settings, project["id"])
                cur_shot = project["shots"][idx - 1]
                cur_shot["video_file"] = str(vp)
                cur_shot["status"] = "done"
                cur_shot["error"] = ""
                save_project(settings, project)
                break
            project, base = load_project(settings, project["id"])
            cur_shot = project["shots"][idx - 1]
            cand = review_single_shot(settings, project, base, cur_shot, use_stt=use_stt, use_vision=use_vision, min_score=min_score)
            fix_logs.append({"type": "shot", "shot": idx, "attempt": attempt, "score": cand["score"]})
            if cand["score"] >= best["score"]:
                best = cand
                shutil.copy2(vp, backup)
            else:
                shutil.copy2(backup, vp)
            if best["passed"]:
                break
    finally:
        if backup.exists():
            backup.unlink()
    return best, fix_logs
