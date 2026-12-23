"""End-to-end short drama state machine: new -> voices -> gen (3-level fallback) -> redo -> compose."""
from __future__ import annotations

import json
import os
import re
import subprocess
import tempfile
import time
import uuid
from pathlib import Path
from typing import Any

from media_cli.audio.bgm import generate_bgm
from media_cli.audio.cosyvoice import clone_voice
from media_cli.audio.tts_online import synthesize_online
from media_cli.core.config import Settings
from media_cli.core.ffmpeg import has_audio_stream, probe_duration, require_ffmpeg
from media_cli.core.output import (
    EXIT_RUNTIME,
    EXIT_USAGE,
    MediaCLIError,
    log,
    make_artifact,
)
from media_cli.drama.creative import (
    DEFAULT_ART_STYLE,
    build_shot_prompts,
    generate_script,
    get_art_style,
    render_script_md,
    sanitize_nonreal,
)
from media_cli.image.client import ImageClient
from media_cli.video.client import VideoClient

DIM_MAP = {
    "16:9": (1920, 1080),
    "9:16": (1080, 1920),
    "1:1": (1080, 1080),
    "3:4": (1080, 1440),
    "4:3": (1440, 1080),
    "21:9": (1920, 824),
}


def drama_root(settings: Settings) -> Path:
    d = settings.output_root / "drama"
    d.mkdir(parents=True, exist_ok=True)
    return d


def project_dir(settings: Settings, project_id: str) -> Path:
    p = Path(project_id)
    if p.is_dir() and (p / "project.json").is_file():
        return p.resolve()
    return drama_root(settings) / project_id


def save_project(settings: Settings, project: dict[str, Any]) -> Path:
    project["updated_at"] = time.time()
    project.setdefault("script", {})["shots"] = project.get("shots", [])
    base = Path(project.get("project_dir") or project_dir(settings, project["id"]))
    base.mkdir(parents=True, exist_ok=True)
    pf = base / "project.json"
    pf.write_text(json.dumps(project, ensure_ascii=False, indent=2), encoding="utf-8")
    if project.get("script"):
        (base / "script.md").write_text(render_script_md(project["script"]), encoding="utf-8")
    return pf


def load_project(settings: Settings, project_id: str) -> tuple[dict[str, Any], Path]:
    base = project_dir(settings, project_id)
    pf = base / "project.json"
    if not pf.is_file():
        raise MediaCLIError(f"Drama project not found: {project_id}", code="PROJECT_NOT_FOUND", exit_code=EXIT_USAGE)
    data = json.loads(pf.read_text(encoding="utf-8"))
    data["project_dir"] = str(base)
    if data.get("shots") is not None:
        data.setdefault("script", {})["shots"] = data["shots"]
    return data, base


def _new_pid(name: str = "") -> str:
    ts = time.strftime("%Y%m%d_%H%M%S")
    suffix = re.sub(r"[^\w\u4e00-\u9fff]+", "_", (name or "").strip()).strip("_")[:12]
    return f"{ts}_{suffix}" if suffix else ts


def _generate_character_portrait(
    ic: ImageClient,
    char: dict[str, Any],
    art_style_id: str,
    style_anchor: str,
    dest: Path,
    feedback: str = "",
) -> Path:
    art = get_art_style(art_style_id)
    prompt = (
        f"{art['anchor']}。{sanitize_nonreal(style_anchor)[:60]}。"
        f"单人角色定妆肖像照，画面中有且仅有{char['name']}这一个人物，"
        f"人物外观：{sanitize_nonreal(char.get('appearance', ''))}，气质标签：{char.get('tag', '')}。"
        "构图要求：胸部以上单人正面胸像，面部清晰，背景简洁柔和虚化，不要其他人物、不要多视图、不要文字水印。"
        f"{art['char']}。"
    )
    if feedback.strip():
        prompt += f"本次调整要求：{feedback.strip()}。"
    ic.generate_to_file(prompt, size="2K", output_path=dest)
    return dest


def create_drama(
    settings: Settings,
    *,
    concept: str,
    name: str = "",
    shots: int = 6,
    ratio: str = "16:9",
    resolution: str = "1080p",
    style: str = "gufeng",
    art_style: str = DEFAULT_ART_STYLE,
    video_model: str | None = None,
    skip_portraits: bool = False,
    out_dir: str | Path | None = None,
) -> dict[str, Any]:
    pid = _new_pid(name or concept[:8])
    base = Path(out_dir).expanduser().resolve() if out_dir else (drama_root(settings) / pid)
    for sub in ("characters", "voices", "segments"):
        (base / sub).mkdir(parents=True, exist_ok=True)

    log(f"Creating drama project '{pid}' (shots={shots}, style={style}, art_style={art_style})...")
    script_data = generate_script(
        settings,
        concept=concept,
        num_shots=shots,
        style=style,
        art_style=art_style,
        ratio=ratio,
        resolution=resolution,
    )

    artifacts: list[dict[str, Any]] = []
    if not skip_portraits:
        ic = ImageClient(settings)
        chars_dir = base / "characters"
        for c in script_data.get("characters", []):
            safe_c = re.sub(r"[^\w\u4e00-\u9fff-]+", "_", c["name"])
            ref_path = chars_dir / f"ref_{safe_c}.jpg"
            log(f"  Generating CG portrait for character '{c['name']}'...")
            _generate_character_portrait(ic, c, art_style, script_data.get("style_anchor", ""), ref_path)
            c["ref_image"] = str(ref_path)
            artifacts.append(make_artifact("image", ref_path, extra={"character": c["name"]}))

    shot_list = build_shot_prompts(script_data)
    for s in shot_list:
        s["uid"] = "shot_" + uuid.uuid4().hex[:10]
        s["status"] = "pending"
        s["video_file"] = ""
        s["voices"] = []

    project: dict[str, Any] = {
        "id": pid,
        "project_dir": str(base),
        "name": script_data.get("title", name or concept[:20]),
        "concept": concept,
        "ratio": ratio,
        "resolution": resolution,
        "num_shots": len(shot_list),
        "style": style,
        "art_style": art_style,
        "video_model": settings.video_endpoint(video_model).alias,
        "script": script_data,
        "shots": shot_list,
        "final_video": "",
        "status": "scripted",
        "created_at": time.time(),
        "updated_at": time.time(),
    }
    pf = save_project(settings, project)
    artifacts.append(make_artifact("file", pf, extra={"role": "project_json"}))
    artifacts.append(make_artifact("file", base / "script.md", extra={"role": "script_md"}))

    return {
        "project_id": pid,
        "project_dir": str(base),
        "title": project["name"],
        "video_model": project["video_model"],
        "characters": [c["name"] for c in script_data.get("characters", [])],
        "shot_count": len(shot_list),
        "artifacts": artifacts,
    }


def _parse_voice_overrides(overrides: list[str] | None) -> dict[str, str]:
    out: dict[str, str] = {}
    for item in overrides or []:
        if "=" in item:
            k, v = item.split("=", 1)
            out[k.strip()] = v.strip()
    return out


def generate_drama_voices(
    settings: Settings,
    *,
    project_id: str,
    voice_overrides: list[str] | None = None,
    force: bool = False,
) -> dict[str, Any]:
    project, base = load_project(settings, project_id)
    voices_dir = base / "voices"
    voices_dir.mkdir(exist_ok=True)
    overrides = _parse_voice_overrides(voice_overrides)
    chars = {c["name"]: c for c in project.get("script", {}).get("characters", [])}

    for cname, spec in overrides.items():
        if cname in chars:
            chars[cname]["voice_type"] = spec

    artifacts: list[dict[str, Any]] = []
    generated_count = 0
    for si, shot in enumerate(project.get("shots", []), start=1):
        uid = shot.get("uid") or f"s{si:02d}"
        entries = []
        for di, d in enumerate(shot.get("dialogues", []), start=1):
            char_name = d.get("character", "")
            text = (d.get("text") or "").strip()
            if not text:
                continue
            char = chars.get(char_name, {})
            voice_spec = overrides.get(char_name) or char.get("voice_type", "ICL_zh_male_zhangjianxiake_tob")
            use_clone = voice_spec.startswith("profile:")
            ext = "wav" if use_clone else "mp3"
            safe_c = re.sub(r"[^\w\u4e00-\u9fff-]+", "_", char_name or "speaker")
            out_path = voices_dir / f"{uid}_d{di}_{safe_c}.{ext}"

            if force or not (out_path.is_file() and out_path.stat().st_size > 100):
                log(f"  Shot {si:02d} {char_name} ({voice_spec}): {text[:30]}")
                if use_clone:
                    prof_id = voice_spec.split(":", 1)[1].strip()
                    clone_voice(settings, text=text, voice_profile=prof_id, output_path=out_path)
                else:
                    synthesize_online(settings, text=text, voice_type=voice_spec, output_path=out_path)
                generated_count += 1

            dur = probe_duration(out_path)
            entries.append({
                "character": char_name,
                "text": text,
                "voice_file": str(out_path),
                "voice_spec": voice_spec,
                "duration": round(dur, 2),
                "start_offset": float(d.get("start_offset", 2.0)),
            })
            artifacts.append(make_artifact("audio", out_path, extra={"shot": si, "character": char_name, "duration_sec": dur}))
        shot["voices"] = entries

    project["status"] = "voiced"
    save_project(settings, project)
    return {
        "project_id": project["id"],
        "generated": generated_count,
        "total_dialogues": len(artifacts),
        "artifacts": artifacts,
    }


def _generate_single_shot(
    settings: Settings,
    project: dict[str, Any],
    base: Path,
    shot: dict[str, Any],
    vc: VideoClient,
    *,
    force: bool = False,
    feedback: str = "",
) -> Path:
    segs_dir = base / "segments"
    segs_dir.mkdir(exist_ok=True)
    uid = shot.get("uid") or f"shot_{int(shot.get('index', 1)):02d}"
    dest = segs_dir / f"{uid}.mp4"
    if not force and dest.is_file() and dest.stat().st_size > 100_000:
        shot["video_file"] = str(dest)
        shot["status"] = "done"
        return dest

    chars = {c["name"]: c for c in project.get("script", {}).get("characters", [])}
    char_refs: list[tuple[str, str]] = []
    for cn in shot.get("characters", []):
        ri = chars.get(cn, {}).get("ref_image", "")
        if ri and os.path.exists(ri):
            char_refs.append((cn, ri))

    art = get_art_style(project.get("art_style"))
    prompt = shot.get("prompt", "")
    if feedback.strip():
        prompt = f"{prompt}。本次画面调整要求：{feedback.strip()}。"
    dur = max(4, min(10, int(shot.get("duration") or 6)))

    level = 0 if char_refs else 2  # 0=original ref, 1=re-cartoonized ref, 2=text-only
    active_refs = [p for _, p in char_refs]
    word_cleaned = False
    last_err: Exception | None = None

    for attempt in range(4):
        cur_prompt = (f"{art['anchor']}，非真人照片。" + prompt) if level == 2 else prompt
        cur_imgs = active_refs if level < 2 else None
        try:
            vc.generate(
                cur_prompt,
                images=cur_imgs,
                ratio=project.get("ratio", "16:9"),
                duration=dur,
                resolution=project.get("resolution", "1080p"),
                output_path=dest,
            )
            shot["video_file"] = str(dest)
            shot["status"] = "done"
            shot["error"] = ""
            shot["fallback_level"] = level
            return dest
        except MediaCLIError as exc:
            last_err = exc
            if exc.code == "POLICY_VIOLATION" and level == 0 and char_refs:
                log(f"  Shot {shot.get('index')} hit privacy filter; cartoonizing character refs (level 1 fallback)...")
                ic = ImageClient(settings)
                tooned = []
                for cn, src_img in char_refs:
                    toon_p = base / "characters" / f"ref_{cn}_toon.jpg"
                    if not toon_p.is_file():
                        ic.generate_to_file(art["stylize"], images=[src_img], size="2K", output_path=toon_p)
                    tooned.append(str(toon_p))
                active_refs = tooned
                level = 1
                continue
            if exc.code == "POLICY_VIOLATION" and level == 1:
                log(f"  Shot {shot.get('index')} still filtered; retrying text-only with CG prefix (level 2 fallback)...")
                active_refs = []
                level = 2
                continue
            if not word_cleaned:
                word_cleaned = True
                prompt = prompt.replace("打斗", "对峙").replace("杀死", "击败").replace("鲜血", "红霞")
                continue
            break

    shot["status"] = "failed"
    shot["error"] = str(last_err)
    raise last_err or MediaCLIError(f"Shot {shot.get('index')} generation failed.")


def generate_drama_segments(
    settings: Settings,
    *,
    project_id: str,
    video_model: str | None = None,
    shot_indices: str | None = None,
    force: bool = False,
) -> dict[str, Any]:
    project, base = load_project(settings, project_id)
    model_spec = video_model or project.get("video_model")
    vc = VideoClient(settings, model_spec)
    project["video_model"] = vc.endpoint.alias

    wanted: set[int] | None = None
    if shot_indices:
        wanted = {int(x.strip()) for x in shot_indices.split(",") if x.strip()}

    artifacts: list[dict[str, Any]] = []
    failed: list[dict[str, Any]] = []
    for idx, shot in enumerate(project.get("shots", []), start=1):
        if wanted is not None and idx not in wanted:
            continue
        log(f"Generating shot {idx:02d}/{len(project['shots'])}: {shot.get('title', '')} (model={vc.endpoint.alias})")
        try:
            dest = _generate_single_shot(settings, project, base, shot, vc, force=force)
            artifacts.append(make_artifact("video", dest, extra={"shot": idx, "duration_sec": probe_duration(dest)}))
        except Exception as exc:
            failed.append({"shot": idx, "error": str(exc)})
            log(f"  Shot {idx:02d} failed: {exc}")
        save_project(settings, project)

    project["status"] = "generated" if not failed else "partial"
    save_project(settings, project)
    return {
        "project_id": project["id"],
        "video_model": vc.endpoint.alias,
        "succeeded": len(artifacts),
        "failed": failed,
        "artifacts": artifacts,
    }


def redo_drama_item(
    settings: Settings,
    *,
    project_id: str,
    shot_index: int | None = None,
    character: str | None = None,
    feedback: str = "",
    video_model: str | None = None,
) -> dict[str, Any]:
    project, base = load_project(settings, project_id)
    if character:
        chars = project.get("script", {}).get("characters", [])
        target_char = next((c for c in chars if c.get("name") == character), None)
        if not target_char:
            raise MediaCLIError(f"Character not found: {character}", code="NOT_FOUND", exit_code=EXIT_USAGE)
        ic = ImageClient(settings)
        safe_c = re.sub(r"[^\w\u4e00-\u9fff-]+", "_", character)
        dest = base / "characters" / f"ref_{safe_c}.jpg"
        _generate_character_portrait(
            ic, target_char, project.get("art_style", DEFAULT_ART_STYLE),
            project.get("script", {}).get("style_anchor", ""), dest, feedback=feedback,
        )
        target_char["ref_image"] = str(dest)
        build_shot_prompts(project["script"])
        save_project(settings, project)
        return {
            "project_id": project["id"],
            "character": character,
            "artifacts": [make_artifact("image", dest, extra={"character": character})],
        }

    if shot_index is not None:
        shots = project.get("shots", [])
        if shot_index < 1 or shot_index > len(shots):
            raise MediaCLIError(f"Shot index out of range: {shot_index}", code="INVALID_ARGS", exit_code=EXIT_USAGE)
        vc = VideoClient(settings, video_model or project.get("video_model"))
        shot = shots[shot_index - 1]
        dest = _generate_single_shot(settings, project, base, shot, vc, force=True, feedback=feedback)
        save_project(settings, project)
        return {
            "project_id": project["id"],
            "shot": shot_index,
            "video_model": vc.endpoint.alias,
            "artifacts": [make_artifact("video", dest, extra={"shot": shot_index})],
        }

    raise MediaCLIError("Specify --shot N or --character NAME for redo.", code="INVALID_ARGS", exit_code=EXIT_USAGE)


def compose_drama(
    settings: Settings,
    *,
    project_id: str,
    bgm_file: str | None = None,
    auto_bgm: bool = False,
    bgm_volume: float = 0.22,
    output_path: str | Path | None = None,
) -> dict[str, Any]:
    project, base = load_project(settings, project_id)
    ff = require_ffmpeg()
    W, H = DIM_MAP.get(project.get("ratio", "16:9"), (1920, 1080))
    fps = 24

    shot_files = [s["video_file"] for s in project.get("shots", []) if s.get("video_file") and os.path.exists(s["video_file"])]
    if not shot_files:
        raise MediaCLIError("No generated video segments found; run `drama gen` first.", code="NO_INPUTS", exit_code=EXIT_USAGE)

    def _run(cmd: list[str]) -> None:
        proc = subprocess.run(cmd, capture_output=True, text=True)
        if proc.returncode != 0:
            raise MediaCLIError(f"FFmpeg compose step failed: {proc.stderr[-400:]}", code="FFMPEG_ERROR", exit_code=EXIT_RUNTIME)

    final_dest = Path(output_path).expanduser().resolve() if output_path else (base / "final.mp4")
    final_dest.parent.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="mc_drama_comp_") as td:
        tmp = Path(td)
        norm_clips: list[Path] = []
        durs: list[float] = []
        for idx, sp in enumerate(shot_files):
            dst = tmp / f"n{idx:02d}.mp4"
            d = probe_duration(sp, ff) or 6.0
            vf = [
                f"scale={W}:{H}:force_original_aspect_ratio=increase",
                f"crop={W}:{H}",
                "setsar=1",
                "format=yuv420p",
                f"fps={fps}",
            ]
            af: list[str] = []
            if idx == 0:
                vf.append(f"fade=in:0:{int(0.5 * fps)}")
                af.append("afade=t=in:st=0:d=0.5")
            if idx == len(shot_files) - 1 and d > 1.8:
                vf.append(f"fade=out:{int((d - 1.2) * fps)}:{int(1.2 * fps)}")
                af.append(f"afade=t=out:st={d - 1.2:.2f}:d=1.2")

            cmd = [ff, "-y", "-hide_banner", "-loglevel", "error", "-i", sp]
            if has_audio_stream(sp, ff):
                cmd += ["-vf", ",".join(vf)]
                if af:
                    cmd += ["-af", ",".join(af)]
            else:
                cmd += [
                    "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo",
                    "-vf", ",".join(vf), "-map", "0:v", "-map", "1:a", "-shortest",
                ]
            cmd += [
                "-r", str(fps), "-c:v", "libx264", "-preset", "fast", "-crf", "18",
                "-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-ac", "2", str(dst),
            ]
            _run(cmd)
            norm_clips.append(dst)
            durs.append(probe_duration(dst, ff) or d)

        cat_mp4 = tmp / "cat.mp4"
        if len(norm_clips) == 1:
            total_dur = durs[0]
            _run([ff, "-y", "-hide_banner", "-loglevel", "error", "-i", str(norm_clips[0]), "-c", "copy", str(cat_mp4)])
        else:
            xfd = 0.6
            offs = []
            cum = durs[0]
            for i in range(1, len(norm_clips)):
                offs.append(max(0.1, cum - xfd))
                cum += durs[i] - xfd
            total_dur = cum
            inputs: list[str] = []
            for p in norm_clips:
                inputs += ["-i", str(p)]
            fl: list[str] = []
            pv, pa = "0:v", "0:a"
            for i in range(1, len(norm_clips)):
                ov = f"v{i}" if i < len(norm_clips) - 1 else "vo"
                oa = f"a{i}" if i < len(norm_clips) - 1 else "ao"
                fl.append(f"[{pv}][{i}:v]xfade=transition=fade:duration={xfd}:offset={offs[i-1]:.3f}[{ov}]")
                fl.append(f"[{pa}][{i}:a]acrossfade=d={xfd}:c1=tri:c2=tri[{oa}]")
                pv, pa = ov, oa
            _run(
                [ff, "-y", "-hide_banner", "-loglevel", "error", *inputs,
                 "-filter_complex", ";".join(fl),
                 "-map", "[vo]", "-map", "[ao]",
                 "-c:v", "libx264", "-preset", "medium", "-crf", "20",
                 "-c:a", "aac", "-b:a", "192k", "-pix_fmt", "yuv420p", "-r", str(fps), str(cat_mp4)]
            )

        resolved_bgm = bgm_file
        if not resolved_bgm and auto_bgm:
            bgm_style = project.get("script", {}).get("bgm_style") or "gufeng"
            bgm_out = tmp / "auto_bgm.wav"
            generate_bgm(style=bgm_style, duration=total_dur + 2.0, output_path=bgm_out)
            resolved_bgm = str(bgm_out)

        if resolved_bgm and Path(resolved_bgm).is_file():
            fade_out_st = max(0.0, total_dur - 2.5)
            fc = (
                f"[1:a]aformat=sample_rates=44100:channel_layouts=stereo,volume={bgm_volume},"
                f"afade=t=in:st=0:d=1.5,afade=t=out:st={fade_out_st:.3f}:d=2.5,atrim=0:{total_dur:.3f}[bgm];"
                "[0:a][bgm]amix=inputs=2:duration=first:normalize=0[a]"
            )
            _run([
                ff, "-y", "-hide_banner", "-loglevel", "error",
                "-i", str(cat_mp4), "-stream_loop", "-1", "-i", str(resolved_bgm),
                "-filter_complex", fc, "-map", "0:v", "-map", "[a]",
                "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", str(final_dest),
            ])
        else:
            _run([
                ff, "-y", "-hide_banner", "-loglevel", "error",
                "-i", str(cat_mp4), "-c", "copy", "-movflags", "+faststart", str(final_dest),
            ])

    final_dur = probe_duration(final_dest, ff)
    project["final_video"] = str(final_dest)
    project["status"] = "assembled"
    save_project(settings, project)
    return {
        "project_id": project["id"],
        "final_video": str(final_dest),
        "duration_sec": final_dur,
        "resolution": f"{W}x{H}",
        "artifacts": [make_artifact("video", final_dest, extra={"duration_sec": final_dur})],
    }


def list_dramas(settings: Settings) -> list[dict[str, Any]]:
    root = drama_root(settings)
    items: list[dict[str, Any]] = []
    for d in root.iterdir():
        pf = d / "project.json"
        if d.is_dir() and pf.is_file():
            try:
                p = json.loads(pf.read_text(encoding="utf-8"))
                done = sum(1 for s in p.get("shots", []) if s.get("video_file") and os.path.exists(s["video_file"]))
                items.append({
                    "id": p.get("id", d.name),
                    "name": p.get("name", ""),
                    "status": p.get("status", ""),
                    "video_model": p.get("video_model", ""),
                    "art_style": p.get("art_style", ""),
                    "shots_done": done,
                    "shots_total": len(p.get("shots", [])),
                    "final_video": p.get("final_video", ""),
                    "updated_at": p.get("updated_at", 0),
                })
            except Exception:
                continue
    items.sort(key=lambda x: x.get("updated_at", 0), reverse=True)
    return items


def drama_status(settings: Settings, project_id: str) -> dict[str, Any]:
    p, base = load_project(settings, project_id)
    return {
        "project_id": p["id"],
        "project_dir": str(base),
        "title": p.get("name", ""),
        "status": p.get("status", ""),
        "video_model": p.get("video_model", ""),
        "art_style": p.get("art_style", ""),
        "final_video": p.get("final_video", ""),
        "characters": [
            {"name": c.get("name"), "voice_type": c.get("voice_type"), "ref_image": c.get("ref_image")}
            for c in p.get("script", {}).get("characters", [])
        ],
        "shots": [
            {
                "index": s.get("index"),
                "title": s.get("title"),
                "status": s.get("status"),
                "video_file": s.get("video_file"),
                "voices": len(s.get("voices", [])),
                "error": s.get("error", ""),
            }
            for s in p.get("shots", [])
        ],
    }
