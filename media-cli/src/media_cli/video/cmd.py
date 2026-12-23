"""CLI subcommand registration for `media-cli video ...`."""
from __future__ import annotations

import argparse
from typing import Any

from media_cli.core.config import Settings
from media_cli.core.ffmpeg import probe_duration
from media_cli.core.output import make_artifact
from media_cli.video.batch import run_poster_batch, run_poster_video_pipeline, run_scenes_batch
from media_cli.video.client import (
    VALID_RATIOS,
    VALID_RESOLUTIONS,
    VideoClient,
    download_video,
    parse_csv_items,
    parse_extra_json,
)
from media_cli.video.concat import concat_videos


def _handle_generate(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    vc = VideoClient(settings, args.model)
    res = vc.generate(
        args.prompt,
        first_frame=args.first_frame,
        last_frame=args.last_frame,
        images=parse_csv_items(args.image),
        videos=parse_csv_items(args.video),
        audios=parse_csv_items(args.audio),
        generate_audio=not args.no_audio,
        ratio=args.ratio,
        duration=args.duration,
        frames=args.frames,
        resolution=args.resolution,
        watermark=args.watermark,
        extra_params=parse_extra_json(args.extra_json),
        wait=not args.no_wait,
        timeout_s=args.timeout,
        output_path=args.output,
    )
    artifacts = res.pop("artifacts", [])
    return {
        "model": res.get("model"),
        "task_id": res.get("task_id"),
        "artifacts": artifacts,
        "data": res,
    }


def _handle_status(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    vc = VideoClient(settings, args.model)
    info = vc.get_task(args.task_id)
    artifacts: list[dict[str, Any]] = []
    if args.download and info.get("status") == "succeeded" and info.get("video_url"):
        dest = download_video(info["video_url"], output_path=args.output, prefix=vc.endpoint.alias)
        dur = probe_duration(dest)
        info["path"] = str(dest)
        info["duration_sec"] = dur
        artifacts.append(make_artifact("video", dest, url=info["video_url"], extra={"duration_sec": dur}))
    return {
        "model": info.get("model"),
        "task_id": args.task_id,
        "artifacts": artifacts,
        "data": info,
    }


def _handle_wait(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    vc = VideoClient(settings, args.model)
    info = vc.wait_task(args.task_id, timeout_s=args.timeout, output_path=args.output)
    art = info.pop("artifact")
    return {
        "model": info.get("model"),
        "task_id": args.task_id,
        "artifacts": [art],
        "data": info,
    }


def _handle_batch(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    if args.batch_mode == "scenes":
        res = run_scenes_batch(
            settings,
            scenes_file=args.scenes_file,
            ref_image=args.ref_image,
            out_dir=args.out_dir,
            model_spec=args.model,
            themes=args.themes,
            ratio=args.ratio,
            duration=args.duration,
            resolution=args.resolution,
            workers=args.workers,
            limit=args.limit,
            timeout_s=args.timeout,
            dry_run=args.dry_run,
        )
    else:
        res = run_poster_batch(
            settings,
            mode=args.batch_mode,
            posters_dir=args.posters_dir,
            out_dir=args.out_dir,
            model_spec=args.model,
            videos_per_group=args.videos_per_group,
            target=args.target,
            ratio=args.ratio,
            duration=args.duration,
            resolution=args.resolution,
            workers=args.workers,
            timeout_s=args.timeout,
            motion_file=args.motion_file,
            prompt_template=args.prompt_template,
            dry_run=args.dry_run,
        )
    artifacts = res.pop("artifacts", [])
    return {"model": res.get("model"), "artifacts": artifacts, "data": res}


def _handle_poster_video(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    res = run_poster_video_pipeline(
        settings,
        tasks_file=args.tasks,
        poster_dir=args.poster_dir,
        out_dir=args.out_dir,
        model_spec=args.model,
        duration=args.duration,
        resolution=args.resolution,
        image_size=args.image_size,
        only=args.only,
        keyframes_only=args.keyframes_only,
        dry_run=args.dry_run,
    )
    artifacts = res.pop("artifacts", [])
    return {"model": res.get("model"), "artifacts": artifacts, "data": res}


def _handle_concat(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    res = concat_videos(
        clips=parse_csv_items(args.clip),
        clips_dir=args.clips_dir,
        manifest=args.manifest,
        output_path=args.output,
        title=args.title,
        cards=args.cards,
        width=args.width,
        height=args.height,
        fps=args.fps,
        card_duration=args.card_duration,
        reencode_final=args.reencode_final,
    )
    artifacts = res.pop("artifacts", [])
    return {"artifacts": artifacts, "data": res}


def register_video_commands(subparsers: argparse._SubParsersAction) -> None:
    p_vid = subparsers.add_parser("video", help="Video generation (Seedance 2.6 default / 2.0), batch, concat")
    sub = p_vid.add_subparsers(dest="video_cmd", required=True)

    # generate
    p_gen = sub.add_parser("generate", help="Generate video with Seedance 2.6 (default) or Seedance 2.0")
    p_gen.add_argument("--prompt", required=True, help="Video scene/motion/audio prompt")
    p_gen.add_argument("--model", default=None, help="seedance2.6 (default) | seedance2.0 | explicit Ark endpoint ID")
    p_gen.add_argument("--first-frame", default=None, help="First frame image path or URL")
    p_gen.add_argument("--last-frame", default=None, help="Last frame image path or URL")
    p_gen.add_argument("--image", action="append", default=None, help="Reference image(s), repeatable or comma-separated")
    p_gen.add_argument("--video", action="append", default=None, help="Reference video URL(s), repeatable or comma-separated")
    p_gen.add_argument("--audio", action="append", default=None, help="Reference audio path/URL(s), repeatable or comma-separated")
    p_gen.add_argument("--ratio", default="adaptive", choices=VALID_RATIOS)
    p_gen.add_argument("--duration", type=int, default=5, help="Duration in seconds (e.g. 5..12)")
    p_gen.add_argument("--frames", type=int, default=-1, help="Exact frame count (-1 uses --duration)")
    p_gen.add_argument("--resolution", default="720p", choices=VALID_RESOLUTIONS)
    p_gen.add_argument("--no-audio", action="store_true", help="Disable native Seedance audio generation")
    p_gen.add_argument("--watermark", action="store_true")
    p_gen.add_argument("--no-wait", action="store_true", help="Return task_id immediately without waiting")
    p_gen.add_argument("--timeout", type=int, default=1800, help="Polling timeout in seconds")
    p_gen.add_argument("--extra-json", default=None, help="Extra JSON object merged into Ark task payload")
    p_gen.add_argument("--output", "-o", default=None, help="Output .mp4 path")
    p_gen.set_defaults(handler=_handle_generate, command_name="video.generate")

    # status
    p_st = sub.add_parser("status", help="Check status of an async Seedance task (optionally download)")
    p_st.add_argument("task_id", help="Ark content generation task ID")
    p_st.add_argument("--model", default=None, help="seedance2.6 (default) | seedance2.0 | endpoint ID")
    p_st.add_argument("--download", action="store_true", help="Download mp4 if succeeded")
    p_st.add_argument("--output", "-o", default=None)
    p_st.set_defaults(handler=_handle_status, command_name="video.status")

    # wait
    p_wt = sub.add_parser("wait", help="Poll an async Seedance task until completion and download mp4")
    p_wt.add_argument("task_id", help="Ark content generation task ID")
    p_wt.add_argument("--model", default=None, help="seedance2.6 (default) | seedance2.0 | endpoint ID")
    p_wt.add_argument("--timeout", type=int, default=1800)
    p_wt.add_argument("--output", "-o", default=None)
    p_wt.set_defaults(handler=_handle_wait, command_name="video.wait")

    # batch
    p_bat = sub.add_parser("batch", help="Batch video generation (make / fill / scenes)")
    bsub = p_bat.add_subparsers(dest="batch_mode", required=True)

    for mode_name in ("make", "fill"):
        pb = bsub.add_parser(mode_name, help=f"Poster batch video mode: {mode_name}")
        pb.add_argument("--posters-dir", required=True)
        pb.add_argument("--out-dir", default=None)
        pb.add_argument("--model", default=None)
        pb.add_argument("--videos-per-group", type=int, default=5)
        pb.add_argument("--target", type=int, default=5)
        pb.add_argument("--ratio", default="9:16", choices=VALID_RATIOS)
        pb.add_argument("--duration", type=int, default=5)
        pb.add_argument("--resolution", default="720p", choices=VALID_RESOLUTIONS)
        pb.add_argument("--workers", type=int, default=4)
        pb.add_argument("--timeout", type=int, default=1200)
        pb.add_argument("--motion-file", default=None)
        pb.add_argument("--prompt-template", default=None)
        pb.add_argument("--dry-run", action="store_true")
        pb.set_defaults(handler=_handle_batch, command_name=f"video.batch.{mode_name}")

    ps = bsub.add_parser("scenes", help="Same-character multi-scene video batch from preset")
    ps.add_argument("--scenes-file", required=True, help="Preset name (e.g. adventure-story, adventure-scenes) or JSON path")
    ps.add_argument("--ref-image", required=True, help="Character reference image path")
    ps.add_argument("--out-dir", default=None)
    ps.add_argument("--model", default=None)
    ps.add_argument("--themes", default=None, help="Comma-separated theme/slug filter")
    ps.add_argument("--ratio", default="16:9", choices=VALID_RATIOS)
    ps.add_argument("--duration", type=int, default=8)
    ps.add_argument("--resolution", default="720p", choices=VALID_RESOLUTIONS)
    ps.add_argument("--workers", type=int, default=4)
    ps.add_argument("--limit", type=int, default=0)
    ps.add_argument("--timeout", type=int, default=1200)
    ps.add_argument("--dry-run", action="store_true")
    ps.set_defaults(handler=_handle_batch, command_name="video.batch.scenes")

    # poster-video
    p_pv = sub.add_parser("poster-video", help="Poster/portrait -> stylized animation keyframes -> Seedance video")
    p_pv.add_argument("--tasks", required=True, help="Tasks JSON path")
    p_pv.add_argument("--poster-dir", required=True, help="Directory containing source posters")
    p_pv.add_argument("--out-dir", default=None)
    p_pv.add_argument("--model", default=None)
    p_pv.add_argument("--duration", type=int, default=10)
    p_pv.add_argument("--resolution", default="1080p", choices=VALID_RESOLUTIONS)
    p_pv.add_argument("--image-size", default="2K")
    p_pv.add_argument("--only", default=None)
    p_pv.add_argument("--keyframes-only", action="store_true")
    p_pv.add_argument("--dry-run", action="store_true")
    p_pv.set_defaults(handler=_handle_poster_video, command_name="video.poster-video")

    # concat
    p_cc = sub.add_parser("concat", help="Uniformly encode and concatenate videos with optional title cards")
    p_cc.add_argument("--clip", action="append", default=None, help="Input mp4 path(s), repeatable or comma-separated")
    p_cc.add_argument("--clips-dir", default=None, help="Directory of mp4 clips (recursive)")
    p_cc.add_argument("--manifest", default=None, help="scenes_manifest.json path")
    p_cc.add_argument("--output", "-o", default=None)
    p_cc.add_argument("--title", default=None)
    p_cc.add_argument("--cards", action="store_true")
    p_cc.add_argument("--width", type=int, default=1280)
    p_cc.add_argument("--height", type=int, default=720)
    p_cc.add_argument("--fps", type=int, default=24)
    p_cc.add_argument("--card-duration", type=float, default=2.0)
    p_cc.add_argument("--reencode-final", action="store_true")
    p_cc.set_defaults(handler=_handle_concat, command_name="video.concat")
