"""Top-level CLI entry point for media-cli."""
from __future__ import annotations

import argparse
import sys
import time
from typing import Any

from media_cli import __version__
from media_cli.audio.cmd import register_audio_commands
from media_cli.core.config import Settings
from media_cli.core.ffmpeg import find_ffmpeg
from media_cli.core.output import (
    EXIT_API,
    EXIT_OK,
    EXIT_USAGE,
    MediaCLIError,
    build_envelope,
    emit_result,
    is_json_mode,
)
from media_cli.core.services import service_status, start_service, stop_service
from media_cli.drama.cmd import register_drama_commands
from media_cli.image.cmd import register_image_commands
from media_cli.mcp_server import build_capabilities_payload, run_mcp_stdio
from media_cli.video.cmd import register_video_commands


def _handle_doctor(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    summary = settings.summary_dict()
    ff = find_ffmpeg()
    svcs = service_status(settings)
    ready_checks = {
        "env_loaded": bool(summary["paths"]["loaded_env_files"]),
        "ffmpeg": bool(ff),
        "image_seedream": summary["endpoints"]["image_seedream"]["ready"],
        "video_seedance2_6": summary["endpoints"]["video_seedance2_6"]["ready"],
        "video_seedance2_0": summary["endpoints"]["video_seedance2_0"]["ready"],
        "brain_llm": summary["endpoints"]["brain_llm"]["ready"],
        "tts_online": summary["endpoints"]["tts_online"]["ready"],
        "speech_analyze": summary["endpoints"]["speech_analyze"]["ready"],
        "local_sensevoice": summary["venvs"]["tts"]["exists"] and summary["checkpoints"]["SenseVoiceSmall"],
        "local_cosyvoice": summary["venvs"]["cosyvoice"]["exists"] and (
            summary["checkpoints"]["CosyVoice3-0.5B-fp16"] or summary["checkpoints"]["CosyVoice2-0.5B-fp16"]
        ),
    }
    return {
        "artifacts": [],
        "data": {
            "version": __version__,
            "ready": ready_checks,
            "ffmpeg": ff,
            "services": svcs,
            **summary,
        },
    }


def _handle_capabilities(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    return {"artifacts": [], "data": build_capabilities_payload(settings, args.domain)}


def _handle_service(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    if args.service_cmd == "status":
        return {"artifacts": [], "data": service_status(settings, args.target)}
    if args.service_cmd == "start":
        return {"artifacts": [], "data": start_service(settings, args.target, preload=args.preload, wait_sec=args.wait)}
    return {"artifacts": [], "data": stop_service(settings, args.target)}


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="media-cli",
        description="Agent-first unified multimedia CLI & MCP server (Image, Seedance 2.6/2.0 Video, Drama, Audio/Voice Cloning)",
    )
    parser.add_argument("--version", action="version", version=f"media-cli {__version__}")
    parser.add_argument("--json", action="store_true", help="Output structured JSON envelope to stdout")

    sub = parser.add_subparsers(dest="domain", required=True)

    # doctor
    p_doc = sub.add_parser("doctor", help="Check .env credentials, research-cli venvs, checkpoints, ffmpeg, and services")
    p_doc.set_defaults(handler=_handle_doctor, command_name="doctor")

    # capabilities
    p_cap = sub.add_parser("capabilities", help="Machine-readable catalog of models, styles, presets, and voices")
    p_cap.add_argument("--domain", default="all", choices=["all", "image", "video", "drama", "audio"])
    p_cap.set_defaults(handler=_handle_capabilities, command_name="capabilities")

    # service
    p_srv = sub.add_parser("service", help="Manage resident local MLX STT (:8101) & CosyVoice TTS (:8102) services")
    ssub = p_srv.add_subparsers(dest="service_cmd", required=True)
    p_ss = ssub.add_parser("status", help="Check service status")
    p_ss.add_argument("target", nargs="?", default="all", choices=["all", "stt", "tts"])
    p_ss.set_defaults(handler=_handle_service, command_name="service.status")

    p_st = ssub.add_parser("start", help="Start resident MLX service(s)")
    p_st.add_argument("target", nargs="?", default="all", choices=["all", "stt", "tts"])
    p_st.add_argument("--preload", default=None, help="CosyVoice model to preload (cosyvoice3 / cosyvoice2)")
    p_st.add_argument("--wait", type=float, default=25.0, help="Seconds to wait for health check")
    p_st.set_defaults(handler=_handle_service, command_name="service.start")

    p_sp = ssub.add_parser("stop", help="Stop managed resident MLX service(s)")
    p_sp.add_argument("target", nargs="?", default="all", choices=["all", "stt", "tts"])
    p_sp.set_defaults(handler=_handle_service, command_name="service.stop")

    # Domain groups
    register_image_commands(sub)
    register_video_commands(sub)
    register_drama_commands(sub)
    register_audio_commands(sub)

    # MCP server
    p_mcp = sub.add_parser("mcp", help="Run stdio MCP (Model Context Protocol) JSON-RPC 2.0 server")
    p_mcp.set_defaults(is_mcp=True, command_name="mcp")

    return parser


def _extract_global_json_flag(argv: list[str]) -> tuple[list[str], bool]:
    """Allow `--json` in any position (before or after subcommands) for Agent ergonomics."""
    cleaned: list[str] = []
    found = False
    for tok in argv:
        if tok == "--json":
            found = True
        else:
            cleaned.append(tok)
    return cleaned, found


def main(argv: list[str] | None = None) -> int:
    raw_argv = list(sys.argv[1:] if argv is None else argv)
    cleaned_argv, json_flag = _extract_global_json_flag(raw_argv)

    parser = build_parser()
    try:
        args = parser.parse_args(cleaned_argv)
    except SystemExit as exc:
        code = exc.code if isinstance(exc.code, int) else EXIT_USAGE
        return code

    as_json = is_json_mode(json_flag or getattr(args, "json", False))
    settings = Settings()

    if getattr(args, "is_mcp", False):
        return run_mcp_stdio(settings)

    cmd_name = getattr(args, "command_name", "unknown")
    t0 = time.time()
    try:
        res: dict[str, Any] = args.handler(args, settings)
        env = build_envelope(
            ok=True,
            command=cmd_name,
            model=res.get("model"),
            task_id=res.get("task_id"),
            artifacts=res.get("artifacts", []),
            data=res.get("data", {}),
            warnings=res.get("warnings"),
            elapsed_sec=time.time() - t0,
        )
        emit_result(env, as_json=as_json)
        return EXIT_OK
    except MediaCLIError as exc:
        env = build_envelope(
            ok=False,
            command=cmd_name,
            elapsed_sec=time.time() - t0,
            error={"code": exc.code, "message": exc.message, "details": exc.details},
        )
        emit_result(env, as_json=as_json)
        return exc.exit_code
    except KeyboardInterrupt:
        env = build_envelope(
            ok=False,
            command=cmd_name,
            elapsed_sec=time.time() - t0,
            error={"code": "INTERRUPTED", "message": "Interrupted by user"},
        )
        emit_result(env, as_json=as_json)
        return 130
    except Exception as exc:
        env = build_envelope(
            ok=False,
            command=cmd_name,
            elapsed_sec=time.time() - t0,
            error={"code": "UNEXPECTED_ERROR", "message": str(exc)},
        )
        emit_result(env, as_json=as_json)
        return EXIT_API
