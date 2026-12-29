"""CLI subcommand registration for `media-cli drama ...`."""
from __future__ import annotations

import argparse
from typing import Any

from media_cli.core.config import Settings
from media_cli.drama.creative import ART_STYLES, DEFAULT_ART_STYLE, THEMES
from media_cli.drama.pipeline import (
    compose_drama,
    create_drama,
    drama_status,
    generate_drama_segments,
    list_dramas,
    redo_drama_item,
)
from media_cli.drama.review import review_drama


def _handle_new(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    res = create_drama(
        settings,
        concept=args.concept,
        name=args.name,
        shots=args.shots,
        ratio=args.ratio,
        resolution=args.resolution,
        style=args.style,
        art_style=args.art_style,
        video_model=args.model,
        skip_portraits=args.skip_portraits,
        out_dir=args.out_dir,
    )
    artifacts = res.pop("artifacts", [])
    return {"model": res.get("video_model"), "artifacts": artifacts, "data": res}


def _handle_gen(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    res = generate_drama_segments(
        settings,
        project_id=args.project_id,
        video_model=args.model,
        shot_indices=args.shots,
        force=args.force,
        review=args.review,
        auto_fix=args.auto_fix,
        max_retries=args.max_retries,
        min_score=args.min_score,
    )
    artifacts = res.pop("artifacts", [])
    return {"model": res.get("video_model"), "artifacts": artifacts, "data": res}


def _handle_review(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    res = review_drama(
        settings,
        project_id=args.project_id,
        scope=args.scope,
        use_stt=not args.no_stt,
        use_vision=not args.no_vision,
        auto_fix=args.auto_fix,
        max_retries=args.max_retries,
        min_score=args.min_score,
    )
    artifacts = res.pop("artifacts", [])
    return {"artifacts": artifacts, "data": res}


def _handle_redo(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    res = redo_drama_item(
        settings,
        project_id=args.project_id,
        shot_index=args.shot,
        character=args.character,
        feedback=args.feedback or "",
        video_model=args.model,
    )
    artifacts = res.pop("artifacts", [])
    return {"model": res.get("video_model"), "artifacts": artifacts, "data": res}


def _handle_compose(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    res = compose_drama(
        settings,
        project_id=args.project_id,
        bgm_file=args.bgm,
        auto_bgm=args.auto_bgm,
        bgm_volume=args.bgm_volume,
        normalize_audio=not args.no_loudnorm,
        output_path=args.output,
    )
    artifacts = res.pop("artifacts", [])
    return {"artifacts": artifacts, "data": res}


def _handle_run(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    r_new = create_drama(
        settings,
        concept=args.concept,
        name=args.name,
        shots=args.shots,
        ratio=args.ratio,
        resolution=args.resolution,
        style=args.style,
        art_style=args.art_style,
        video_model=args.model,
        out_dir=args.out_dir,
    )
    pid = r_new["project_id"]
    if args.review:
        review_drama(
            settings,
            project_id=pid,
            scope="portraits",
            auto_fix=args.auto_fix,
            max_retries=args.max_retries,
            min_score=args.min_score,
        )
    r_gen = generate_drama_segments(
        settings,
        project_id=pid,
        video_model=args.model,
        review=args.review,
        auto_fix=args.auto_fix,
        max_retries=args.max_retries,
        min_score=args.min_score,
    )
    r_comp = compose_drama(
        settings,
        project_id=pid,
        bgm_file=args.bgm,
        auto_bgm=args.auto_bgm,
        normalize_audio=not args.no_loudnorm,
        output_path=args.output,
    )
    return {
        "model": r_gen.get("video_model"),
        "artifacts": r_comp.get("artifacts", []),
        "data": {
            "project_id": pid,
            "project_dir": r_new["project_dir"],
            "title": r_new["title"],
            "audio_mode": "seedance_native",
            "final_video": r_comp["final_video"],
            "duration_sec": r_comp["duration_sec"],
            "segments_succeeded": r_gen["succeeded"],
            "segments_failed": r_gen["failed"],
            "review": r_gen.get("review"),
        },
    }


def _handle_list(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    return {"artifacts": [], "data": {"projects": list_dramas(settings)}}


def _handle_status(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    return {"artifacts": [], "data": drama_status(settings, args.project_id)}


def register_drama_commands(subparsers: argparse._SubParsersAction) -> None:
    p_dr = subparsers.add_parser("drama", help="Short drama pipeline (Seedance native audio): script -> portraits -> video -> compose")
    sub = p_dr.add_subparsers(dest="drama_cmd", required=True)
    art_ids = [s["id"] for s in ART_STYLES]
    theme_ids = sorted(THEMES.keys())

    for cmd_name, handler, help_txt in (
        ("new", _handle_new, "Create drama project: LLM script (native audio cues) + CG character portraits"),
        ("run", _handle_run, "One-shot full drama pipeline (Seedance native audio): new -> gen -> compose"),
    ):
        p = sub.add_parser(cmd_name, help=help_txt)
        p.add_argument("concept", help="One-sentence story concept")
        p.add_argument("--name", default="")
        p.add_argument("--shots", type=int, default=6)
        p.add_argument("--ratio", default="16:9", choices=["16:9", "9:16", "1:1", "3:4", "4:3", "21:9"])
        p.add_argument("--resolution", default="1080p", choices=["480p", "720p", "1080p"])
        p.add_argument("--style", default="gufeng", choices=theme_ids, help="Story genre/theme")
        p.add_argument("--art-style", default=DEFAULT_ART_STYLE, choices=art_ids, help="Non-real visual art style")
        p.add_argument("--model", default=None, help="Video model: seedance2.6 (default) | seedance2.0")
        p.add_argument("--out-dir", default=None)
        if cmd_name == "new":
            p.add_argument("--skip-portraits", action="store_true")
        else:
            p.add_argument("--bgm", default=None, help="Optional custom BGM audio file")
            p.add_argument("--auto-bgm", action="store_true", help="Synthesize procedural BGM automatically")
            p.add_argument("--review", action=argparse.BooleanOptionalAction, default=True, help="Enable inline portrait, shot, and transition continuity review (default: on)")
            p.add_argument("--auto-fix", action=argparse.BooleanOptionalAction, default=True, help="Automatically redo low-scoring portraits/shots during review (default: on)")
            p.add_argument("--max-retries", type=int, default=1, help="Max auto-fix retries per item (best-of-N kept)")
            p.add_argument("--min-score", type=float, default=3.5, help="Minimum review pass score (1..5)")
            p.add_argument("--no-loudnorm", action="store_true", help="Disable per-shot audio loudness normalization during compose")
            p.add_argument("--output", "-o", default=None, help="Output final.mp4 path")
        p.set_defaults(handler=handler, command_name=f"drama.{cmd_name}")

    p_g = sub.add_parser("gen", help="Generate shot videos with Seedance native audio, inline review & 3-level privacy fallback")
    p_g.add_argument("project_id")
    p_g.add_argument("--model", default=None, help="seedance2.6 | seedance2.0 | endpoint ID")
    p_g.add_argument("--shots", default=None, help="Optional comma-separated 1-based shot indices (e.g. 1,3)")
    p_g.add_argument("--force", action="store_true")
    p_g.add_argument("--review", action=argparse.BooleanOptionalAction, default=True, help="Review each shot and its transition right after generation (default: on)")
    p_g.add_argument("--auto-fix", action=argparse.BooleanOptionalAction, default=True, help="Automatically redo failing shots/transitions during review (default: on)")
    p_g.add_argument("--max-retries", type=int, default=1, help="Max auto-fix retries per shot")
    p_g.add_argument("--min-score", type=float, default=3.5, help="Minimum pass score (1..5)")
    p_g.set_defaults(handler=_handle_gen, command_name="drama.gen")

    p_rev = sub.add_parser("review", help="Evaluate script, portraits, shots (audio/STT/visual), and shot-to-shot transition smoothness")
    p_rev.add_argument("project_id")
    p_rev.add_argument("--scope", default="all", choices=["all", "script", "portraits", "shots", "transitions"])
    p_rev.add_argument("--no-stt", action="store_true", help="Skip local SenseVoiceSmall dialogue verification")
    p_rev.add_argument("--no-vision", action="store_true", help="Skip Vision/LLM qualitative checks (hard metrics + STT only)")
    p_rev.add_argument("--auto-fix", action="store_true", help="Automatically redo failing items and keep best-scoring version")
    p_rev.add_argument("--max-retries", type=int, default=1, help="Max auto-fix retries per item")
    p_rev.add_argument("--min-score", type=float, default=3.5, help="Minimum pass score (1..5)")
    p_rev.set_defaults(handler=_handle_review, command_name="drama.review")

    p_r = sub.add_parser("redo", help="Regenerate a single shot or character portrait with feedback")
    p_r.add_argument("project_id")
    p_r.add_argument("--shot", type=int, default=None, help="1-based shot index")
    p_r.add_argument("--character", default=None, help="Character name")
    p_r.add_argument("--feedback", default="", help="Adjustment feedback")
    p_r.add_argument("--model", default=None)
    p_r.set_defaults(handler=_handle_redo, command_name="drama.redo")

    p_c = sub.add_parser("compose", help="Assemble segments preserving Seedance native audio with adaptive xfade/acrossfade and loudnorm")
    p_c.add_argument("project_id")
    p_c.add_argument("--bgm", default=None, help="Optional custom BGM audio path")
    p_c.add_argument("--auto-bgm", action="store_true", help="Synthesize stylized procedural BGM")
    p_c.add_argument("--bgm-volume", type=float, default=0.22)
    p_c.add_argument("--no-loudnorm", action="store_true", help="Disable per-shot audio loudness normalization")
    p_c.add_argument("--output", "-o", default=None)
    p_c.set_defaults(handler=_handle_compose, command_name="drama.compose")

    sub.add_parser("list", help="List drama projects").set_defaults(handler=_handle_list, command_name="drama.list")

    p_st = sub.add_parser("status", help="Inspect drama project status and shot paths")
    p_st.add_argument("project_id")
    p_st.set_defaults(handler=_handle_status, command_name="drama.status")
