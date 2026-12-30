"""Zero-dependency stdio MCP (Model Context Protocol) JSON-RPC 2.0 server for media-cli."""
from __future__ import annotations

import json
import sys
import time
from typing import Any, Callable

from media_cli import __version__
from media_cli.audio.bgm import generate_bgm, parse_duck_ranges
from media_cli.audio.cosyvoice import clone_voice, convert_voice
from media_cli.audio.profiles import add_profile, list_profiles, remove_profile
from media_cli.audio.stt_analyze import analyze_audio, transcribe_audio
from media_cli.audio.tts_online import DEFAULT_ONLINE_VOICE, search_online_voices, synthesize_online
from media_cli.audio.voice_design import design_voice
from media_cli.core.config import Settings
from media_cli.core.ffmpeg import probe_duration
from media_cli.core.output import EXIT_USAGE, MediaCLIError, build_envelope, log, make_artifact
from media_cli.core.services import build_doctor_payload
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
from media_cli.image.batch import BUILTIN_STYLES, list_presets
from media_cli.image.client import ImageClient
from media_cli.image.postprocess import portrait_polish, superres_image
from media_cli.image.transfer import describe_image, inpaint_image, transfer_image
from media_cli.video.batch import list_video_presets
from media_cli.video.client import VideoClient, download_video
from media_cli.video.concat import concat_videos

PROTOCOL_VERSION = "2024-11-05"


def build_capabilities_payload(settings: Settings, domain: str = "all") -> dict[str, Any]:
    caps: dict[str, Any] = {
        "version": __version__,
        "output_root": str(settings.output_root),
        "default_video_model": settings.default_video_model_alias(),
        "video_models": ["seedance2.6", "seedance2.0"],
    }
    if domain in ("all", "image"):
        caps["image"] = {
            "commands": [
                "generate", "edit", "inpaint", "transfer", "batch",
                "decompose", "describe", "polish", "superres", "resize", "contact-sheet",
            ],
            "sizes": ["1K", "1.5K", "2K"],
            "builtin_styles": sorted(BUILTIN_STYLES.keys()),
            "presets": list_presets(settings),
        }
    if domain in ("all", "video"):
        caps["video"] = {
            "commands": ["generate", "status", "wait", "batch", "poster-video", "concat"],
            "models": ["seedance2.6", "seedance2.0"],
            "default_model": settings.default_video_model_alias(),
            "ratios": ["adaptive", "16:9", "9:16", "1:1", "3:4", "4:3", "21:9"],
            "resolutions": ["480p", "720p", "1080p"],
            "presets": list_video_presets(settings),
        }
    if domain in ("all", "drama"):
        caps["drama"] = {
            "commands": ["new", "gen", "review", "redo", "compose", "run", "list", "status"],
            "audio_mode": "seedance_native",
            "themes": sorted(THEMES.keys()),
            "art_styles": [{"id": s["id"], "label": s["label"], "desc": s["desc"]} for s in ART_STYLES],
        }
    if domain in ("all", "audio"):
        caps["audio"] = {
            "commands": ["tts", "voices", "clone", "convert", "design", "profile", "stt", "analyze", "bgm"],
            "clone_models": ["cosyvoice3", "cosyvoice2"],
            "stt_models": ["SenseVoiceSmall"],
            "design_models": ["Qwen3-TTS-12Hz-1.7B-VoiceDesign-bf16"],
            "bgm_styles": ["gufeng", "urban", "suspense", "bright", "epic"],
            "cloned_profiles": list_profiles(settings),
        }
    return caps


def _tool_specs() -> list[dict[str, Any]]:
    return [
        {
            "name": "media_doctor",
            "description": "Check media-cli runtimes, research-cli .env credentials, virtualenvs, local MLX checkpoints, ffmpeg, and resident services.",
            "inputSchema": {"type": "object", "properties": {}},
        },
        {
            "name": "media_capabilities",
            "description": "Discover available commands, Seedance 2.6/2.0 models, image styles/presets, drama art styles, and voice profiles.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "domain": {"type": "string", "enum": ["all", "image", "video", "drama", "audio"], "default": "all"}
                },
            },
        },
        {
            "name": "image_generate",
            "description": "Generate an image (text-to-image, image-to-image, or multi-image fusion) using Seedream 5.0.",
            "inputSchema": {
                "type": "object",
                "required": ["prompt"],
                "properties": {
                    "prompt": {"type": "string"},
                    "images": {"type": "array", "items": {"type": "string"}, "description": "Optional reference image paths or URLs"},
                    "size": {"type": "string", "enum": ["1K", "1.5K", "2K"], "default": "2K"},
                    "output": {"type": "string", "description": "Optional output file path"},
                },
            },
        },
        {
            "name": "image_edit",
            "description": "Interactive image editing with pixel point/bbox targeting or natural language instructions (Seedream 5.0).",
            "inputSchema": {
                "type": "object",
                "required": ["images"],
                "properties": {
                    "images": {"type": "array", "items": {"type": "string"}},
                    "prompt": {"type": "string"},
                    "point": {"type": "array", "items": {"type": "integer"}, "minItems": 2, "maxItems": 2},
                    "bbox": {"type": "array", "items": {"type": "integer"}, "minItems": 4, "maxItems": 4},
                    "action": {"type": "string"},
                    "size": {"type": "string", "enum": ["1K", "1.5K", "2K"], "default": "2K"},
                    "output": {"type": "string"},
                },
            },
        },
        {
            "name": "image_inpaint",
            "description": "Local tile inpainting with feathered seamless blend. Leave prompt empty to remove object and fill background.",
            "inputSchema": {
                "type": "object",
                "required": ["image", "box"],
                "properties": {
                    "image": {"type": "string"},
                    "box": {"type": "string", "description": "x,y,w,h (normalized 0..1 or pixels)"},
                    "prompt": {"type": "string", "default": ""},
                    "refs": {"type": "array", "items": {"type": "string"}},
                    "size": {"type": "string", "enum": ["1K", "1.5K", "2K"], "default": "2K"},
                    "output": {"type": "string"},
                },
            },
        },
        {
            "name": "image_transfer",
            "description": "Controllable style or feature transfer from reference image(s) onto a target base image.",
            "inputSchema": {
                "type": "object",
                "required": ["target", "refs"],
                "properties": {
                    "target": {"type": "string"},
                    "refs": {"type": "array", "items": {"type": "string"}},
                    "mode": {"type": "string", "enum": ["style", "feature"], "default": "style"},
                    "strength": {"type": "integer", "minimum": 1, "maximum": 100, "default": 75},
                    "prompt": {"type": "string", "default": ""},
                    "feedback": {"type": "string", "default": ""},
                    "describe": {"type": "boolean", "default": False},
                    "size": {"type": "string", "enum": ["1K", "1.5K", "2K"], "default": "2K"},
                    "output": {"type": "string"},
                },
            },
        },
        {
            "name": "image_decompose",
            "description": "Decompose an image into base image + transparent PNG layers + manifest.json (Seedream 5.0).",
            "inputSchema": {
                "type": "object",
                "required": ["image"],
                "properties": {
                    "image": {"type": "string"},
                    "prompt": {"type": "string"},
                    "size": {"type": "string", "enum": ["1K", "1.5K", "2K"]},
                    "out_dir": {"type": "string"},
                },
            },
        },
        {
            "name": "image_polish",
            "description": "Zero-crop portrait restoration or natural beautification with face/eye alignment.",
            "inputSchema": {
                "type": "object",
                "required": ["image"],
                "properties": {
                    "image": {"type": "string"},
                    "mode": {"type": "string", "enum": ["beautify", "restore"], "default": "beautify"},
                    "size": {"type": "string", "enum": ["1K", "1.5K", "2K"], "default": "2K"},
                    "out_dir": {"type": "string"},
                },
            },
        },
        {
            "name": "image_superres",
            "description": "Deterministic 4x CoreML Real-ESRGAN super-resolution without altering facial identity.",
            "inputSchema": {
                "type": "object",
                "required": ["image"],
                "properties": {
                    "image": {"type": "string"},
                    "out_dir": {"type": "string"},
                    "usm": {"type": "number", "default": 0.15},
                },
            },
        },
        {
            "name": "image_describe",
            "description": "Analyze an image with Vision LLM and extract structured style/subject JSON.",
            "inputSchema": {
                "type": "object",
                "required": ["image"],
                "properties": {
                    "image": {"type": "string"},
                    "prompt": {"type": "string"},
                },
            },
        },
        {
            "name": "video_generate",
            "description": "Generate video using Seedance 2.6 (default) or Seedance 2.0. Set wait=false to submit asynchronously and return task_id immediately.",
            "inputSchema": {
                "type": "object",
                "required": ["prompt"],
                "properties": {
                    "prompt": {"type": "string"},
                    "model": {"type": "string", "default": "seedance2.6", "description": "seedance2.6 | seedance2.0 | Ark endpoint ID"},
                    "first_frame": {"type": "string"},
                    "last_frame": {"type": "string"},
                    "images": {"type": "array", "items": {"type": "string"}},
                    "videos": {"type": "array", "items": {"type": "string"}},
                    "audios": {"type": "array", "items": {"type": "string"}},
                    "ratio": {"type": "string", "default": "adaptive"},
                    "duration": {"type": "integer", "default": 5},
                    "resolution": {"type": "string", "enum": ["480p", "720p", "1080p"], "default": "720p"},
                    "generate_audio": {"type": "boolean", "default": True},
                    "wait": {"type": "boolean", "default": False, "description": "Default false in MCP to avoid tool call timeouts; poll with video_status"},
                    "output": {"type": "string"},
                },
            },
        },
        {
            "name": "video_status",
            "description": "Check status of an async Seedance video task and optionally download when succeeded.",
            "inputSchema": {
                "type": "object",
                "required": ["task_id"],
                "properties": {
                    "task_id": {"type": "string"},
                    "model": {"type": "string", "default": "seedance2.6"},
                    "download": {"type": "boolean", "default": True},
                    "output": {"type": "string"},
                },
            },
        },
        {
            "name": "video_concat",
            "description": "Concatenate multiple video clips with uniform ffmpeg encoding and optional title cards.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "clips": {"type": "array", "items": {"type": "string"}},
                    "clips_dir": {"type": "string"},
                    "manifest": {"type": "string"},
                    "title": {"type": "string"},
                    "cards": {"type": "boolean", "default": False},
                    "output": {"type": "string"},
                },
            },
        },
        {
            "name": "drama_new",
            "description": "Create a short drama project: LLM script (with Seedance native audio dialogue/SFX cues) + CG character portraits.",
            "inputSchema": {
                "type": "object",
                "required": ["concept"],
                "properties": {
                    "concept": {"type": "string"},
                    "shots": {"type": "integer", "default": 6},
                    "ratio": {"type": "string", "default": "16:9"},
                    "resolution": {"type": "string", "default": "1080p"},
                    "style": {"type": "string", "default": "gufeng"},
                    "art_style": {"type": "string", "default": DEFAULT_ART_STYLE},
                    "model": {"type": "string", "default": "seedance2.6"},
                },
            },
        },
        {
            "name": "drama_gen",
            "description": "Generate shot video segments with Seedance native audio (dialogue + ambience/SFX), plot-driven tail-frame continuity, and optional inline review.",
            "inputSchema": {
                "type": "object",
                "required": ["project_id"],
                "properties": {
                    "project_id": {"type": "string"},
                    "model": {"type": "string"},
                    "shots": {"type": "string", "description": "Optional comma-separated 1-based shot indices"},
                    "review": {"type": "boolean", "default": True},
                    "auto_fix": {"type": "boolean", "default": True},
                    "max_retries": {"type": "integer", "default": 1},
                },
            },
        },
        {
            "name": "drama_review",
            "description": "Review drama script, portraits, shot audio/STT/visuals, and adjacent shot transition smoothness (1x4 strip + loudness/speech boundary checks), with optional best-of-N auto-fix.",
            "inputSchema": {
                "type": "object",
                "required": ["project_id"],
                "properties": {
                    "project_id": {"type": "string"},
                    "scope": {"type": "string", "enum": ["all", "script", "portraits", "shots", "transitions"], "default": "all"},
                    "use_stt": {"type": "boolean", "default": True},
                    "use_vision": {"type": "boolean", "default": True},
                    "auto_fix": {"type": "boolean", "default": False},
                    "max_retries": {"type": "integer", "default": 1},
                    "min_score": {"type": "number", "default": 3.5},
                },
            },
        },
        {
            "name": "drama_compose",
            "description": "Assemble drama segments preserving Seedance native audio with xfade/acrossfade and optional BGM into final.mp4.",
            "inputSchema": {
                "type": "object",
                "required": ["project_id"],
                "properties": {
                    "project_id": {"type": "string"},
                    "bgm": {"type": "string"},
                    "auto_bgm": {"type": "boolean", "default": False},
                    "output": {"type": "string"},
                },
            },
        },
        {
            "name": "drama_status",
            "description": "Inspect drama project state, characters, and shot video paths.",
            "inputSchema": {
                "type": "object",
                "required": ["project_id"],
                "properties": {"project_id": {"type": "string"}},
            },
        },
        {
            "name": "drama_redo",
            "description": "Regenerate a single drama shot or character portrait with adjustment feedback.",
            "inputSchema": {
                "type": "object",
                "required": ["project_id"],
                "properties": {
                    "project_id": {"type": "string"},
                    "shot": {"type": "integer", "description": "1-based shot index to regenerate"},
                    "character": {"type": "string", "description": "Character name whose portrait to regenerate"},
                    "feedback": {"type": "string", "default": ""},
                    "model": {"type": "string"},
                },
            },
        },
        {
            "name": "drama_list",
            "description": "List existing short drama projects and their status.",
            "inputSchema": {"type": "object", "properties": {}},
        },
        {
            "name": "audio_tts",
            "description": "Online Volcano TTS speech synthesis (auto-chunks long text).",
            "inputSchema": {
                "type": "object",
                "required": ["text"],
                "properties": {
                    "text": {"type": "string"},
                    "voice": {"type": "string", "default": DEFAULT_ONLINE_VOICE},
                    "speed": {"type": "number", "default": 1.0},
                    "volume": {"type": "number", "default": 1.0},
                    "pitch": {"type": "number", "default": 1.0},
                    "output": {"type": "string"},
                },
            },
        },
        {
            "name": "audio_clone",
            "description": "Zero-shot voice cloning / instruct TTS using local Apple MLX CosyVoice3/CosyVoice2. Auto-transcribes ref_audio if ref_text is omitted.",
            "inputSchema": {
                "type": "object",
                "required": ["text"],
                "properties": {
                    "text": {"type": "string"},
                    "ref_audio": {"type": "string"},
                    "ref_text": {"type": "string", "default": ""},
                    "voice_profile": {"type": "string"},
                    "instruct": {"type": "string", "default": ""},
                    "model": {"type": "string", "enum": ["cosyvoice3", "cosyvoice2"], "default": "cosyvoice3"},
                    "lang": {"type": "string", "default": "zh"},
                    "speed": {"type": "number", "default": 1.0},
                    "output": {"type": "string"},
                },
            },
        },
        {
            "name": "audio_convert",
            "description": "Voice conversion: convert source_audio speech into ref_audio speaker timbre via CosyVoice.",
            "inputSchema": {
                "type": "object",
                "required": ["source_audio"],
                "properties": {
                    "source_audio": {"type": "string"},
                    "ref_audio": {"type": "string"},
                    "voice_profile": {"type": "string"},
                    "model": {"type": "string", "enum": ["cosyvoice2", "cosyvoice3"], "default": "cosyvoice2"},
                    "output": {"type": "string"},
                },
            },
        },
        {
            "name": "audio_design",
            "description": "Synthesize speech from a natural-language voice timbre description via local Qwen3-TTS VoiceDesign.",
            "inputSchema": {
                "type": "object",
                "required": ["text", "instruct"],
                "properties": {
                    "text": {"type": "string"},
                    "instruct": {"type": "string"},
                    "lang": {"type": "string", "default": "Chinese"},
                    "output": {"type": "string"},
                },
            },
        },
        {
            "name": "audio_stt",
            "description": "Local Apple MLX SenseVoiceSmall speech-to-text returning text, language, emotion, and event.",
            "inputSchema": {
                "type": "object",
                "required": ["audio"],
                "properties": {
                    "audio": {"type": "string"},
                    "language": {"type": "string", "default": "auto"},
                    "use_itn": {"type": "boolean", "default": True},
                },
            },
        },
        {
            "name": "audio_analyze",
            "description": "Cloud multimodal audio understanding (background music, sound effects, emotion, audio quality).",
            "inputSchema": {
                "type": "object",
                "required": ["audio"],
                "properties": {
                    "audio": {"type": "string"},
                    "prompt": {"type": "string", "default": "分析这段音频的人声内容、情绪、背景音效与音质特点"},
                },
            },
        },
        {
            "name": "audio_bgm",
            "description": "Synthesize procedural stylized BGM WAV with optional dialogue ducking.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "style": {"type": "string", "enum": ["gufeng", "urban", "suspense", "bright", "epic"], "default": "gufeng"},
                    "duration": {"type": "number", "default": 30.0},
                    "duck": {"type": "string"},
                    "output": {"type": "string"},
                },
            },
        },
        {
            "name": "audio_voices",
            "description": "Search built-in online TTS voices and saved cloned voice profiles.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "default": ""},
                    "gender": {"type": "string", "default": ""},
                    "source": {"type": "string", "enum": ["all", "online", "cloned"], "default": "all"},
                    "limit": {"type": "integer", "default": 30},
                },
            },
        },
        {
            "name": "audio_profile_list",
            "description": "List saved reusable cloned voice profiles.",
            "inputSchema": {"type": "object", "properties": {}},
        },
        {
            "name": "audio_profile_add",
            "description": "Save a reference audio file as a reusable cloned voice profile (auto-transcribes ref_text if omitted).",
            "inputSchema": {
                "type": "object",
                "required": ["name", "ref_audio"],
                "properties": {
                    "name": {"type": "string"},
                    "ref_audio": {"type": "string"},
                    "ref_text": {"type": "string", "default": ""},
                },
            },
        },
        {
            "name": "audio_profile_remove",
            "description": "Remove a local media-cli voice profile by ID or name.",
            "inputSchema": {
                "type": "object",
                "required": ["identifier"],
                "properties": {"identifier": {"type": "string"}},
            },
        },
    ]


def _req(args: dict[str, Any], key: str) -> Any:
    val = args.get(key)
    if val is None or (isinstance(val, str) and not val.strip()):
        raise MediaCLIError(f"Missing required argument: '{key}'", code="INVALID_ARGS", exit_code=EXIT_USAGE)
    return val


def dispatch_mcp_tool(settings: Settings, name: str, args: dict[str, Any]) -> dict[str, Any]:
    t0 = time.time()
    args = args or {}

    handlers: dict[str, Callable[[], dict[str, Any]]] = {
        "media_doctor": lambda: {"data": build_doctor_payload(settings)},
        "media_capabilities": lambda: {"data": build_capabilities_payload(settings, args.get("domain", "all"))},
        "image_generate": lambda: _mcp_image_generate(settings, args),
        "image_edit": lambda: _mcp_image_edit(settings, args),
        "image_inpaint": lambda: _mcp_image_inpaint(settings, args),
        "image_transfer": lambda: _mcp_image_transfer(settings, args),
        "image_decompose": lambda: _mcp_image_decompose(settings, args),
        "image_polish": lambda: _mcp_wrap_artifacts(
            portrait_polish(settings, image_path=_req(args, "image"), mode=args.get("mode", "beautify"), size=args.get("size", "2K"), out_dir=args.get("out_dir"))
        ),
        "image_superres": lambda: _mcp_wrap_artifacts(
            superres_image(settings, image_path=_req(args, "image"), out_dir=args.get("out_dir"), usm_amount=float(args.get("usm", 0.15)))
        ),
        "image_describe": lambda: {"data": describe_image(settings, _req(args, "image"), prompt=args.get("prompt"))},
        "video_generate": lambda: _mcp_video_generate(settings, args),
        "video_status": lambda: _mcp_video_status(settings, args),
        "video_concat": lambda: _mcp_wrap_artifacts(
            concat_videos(
                clips=args.get("clips"),
                clips_dir=args.get("clips_dir"),
                manifest=args.get("manifest"),
                title=args.get("title"),
                cards=bool(args.get("cards", False)),
                output_path=args.get("output"),
            )
        ),
        "drama_new": lambda: _mcp_wrap_artifacts(
            create_drama(
                settings,
                concept=_req(args, "concept"),
                shots=int(args.get("shots", 6)),
                ratio=args.get("ratio", "16:9"),
                resolution=args.get("resolution", "1080p"),
                style=args.get("style", "gufeng"),
                art_style=args.get("art_style", DEFAULT_ART_STYLE),
                video_model=args.get("model"),
            )
        ),
        "drama_gen": lambda: _mcp_wrap_artifacts(
            generate_drama_segments(
                settings,
                project_id=_req(args, "project_id"),
                video_model=args.get("model"),
                shot_indices=args.get("shots"),
                review=bool(args.get("review", True)),
                auto_fix=bool(args.get("auto_fix", True)),
                max_retries=int(args.get("max_retries", 1)),
            )
        ),
        "drama_review": lambda: _mcp_wrap_artifacts(
            review_drama(
                settings,
                project_id=_req(args, "project_id"),
                scope=args.get("scope", "all"),
                use_stt=bool(args.get("use_stt", True)),
                use_vision=bool(args.get("use_vision", True)),
                auto_fix=bool(args.get("auto_fix", False)),
                max_retries=int(args.get("max_retries", 1)),
                min_score=float(args.get("min_score", 3.5)),
            )
        ),
        "drama_compose": lambda: _mcp_wrap_artifacts(
            compose_drama(settings, project_id=_req(args, "project_id"), bgm_file=args.get("bgm"), auto_bgm=bool(args.get("auto_bgm", False)), output_path=args.get("output"))
        ),
        "drama_status": lambda: {"data": drama_status(settings, _req(args, "project_id"))},
        "drama_redo": lambda: _mcp_wrap_artifacts(
            redo_drama_item(
                settings,
                project_id=_req(args, "project_id"),
                shot_index=int(args["shot"]) if args.get("shot") is not None else None,
                character=args.get("character"),
                feedback=args.get("feedback", ""),
                video_model=args.get("model"),
            )
        ),
        "drama_list": lambda: {"data": {"projects": list_dramas(settings)}},
        "audio_tts": lambda: _mcp_wrap_artifacts(
            synthesize_online(
                settings,
                text=_req(args, "text"),
                voice_type=args.get("voice", DEFAULT_ONLINE_VOICE),
                speed_ratio=float(args.get("speed", 1.0)),
                volume_ratio=float(args.get("volume", 1.0)),
                pitch_ratio=float(args.get("pitch", 1.0)),
                output_path=args.get("output"),
            )
        ),
        "audio_clone": lambda: _mcp_wrap_artifacts(
            clone_voice(
                settings,
                text=_req(args, "text"),
                ref_audio=args.get("ref_audio"),
                ref_text=args.get("ref_text", ""),
                voice_profile=args.get("voice_profile"),
                instruct_text=args.get("instruct", ""),
                model=args.get("model", "cosyvoice3"),
                lang_code=args.get("lang", "zh"),
                speed=float(args.get("speed", 1.0)),
                output_path=args.get("output"),
            )
        ),
        "audio_convert": lambda: _mcp_wrap_artifacts(
            convert_voice(
                settings,
                source_audio=_req(args, "source_audio"),
                ref_audio=args.get("ref_audio"),
                voice_profile=args.get("voice_profile"),
                model=args.get("model", "cosyvoice2"),
                output_path=args.get("output"),
            )
        ),
        "audio_design": lambda: _mcp_wrap_artifacts(
            design_voice(
                settings,
                text=_req(args, "text"),
                instruct=_req(args, "instruct"),
                language=args.get("lang", "Chinese"),
                output_path=args.get("output"),
            )
        ),
        "audio_stt": lambda: _mcp_wrap_artifacts(
            transcribe_audio(settings, audio_path=_req(args, "audio"), language=args.get("language", "auto"), use_itn=bool(args.get("use_itn", True)))
        ),
        "audio_analyze": lambda: _mcp_wrap_artifacts(
            analyze_audio(settings, audio_path=_req(args, "audio"), prompt=args.get("prompt", "分析这段音频的人声内容、情绪、背景音效与音质特点"))
        ),
        "audio_bgm": lambda: _mcp_wrap_artifacts(
            generate_bgm(style=args.get("style", "gufeng"), duration=float(args.get("duration", 30.0)), duck_ranges=parse_duck_ranges(args.get("duck")), output_path=args.get("output"))
        ),
        "audio_voices": lambda: {
            "data": {
                "online": search_online_voices(settings, query=args.get("query", ""), gender=args.get("gender", ""), limit=int(args.get("limit", 30)))
                if args.get("source", "all") in ("all", "online")
                else [],
                "cloned": list_profiles(settings) if args.get("source", "all") in ("all", "cloned") else [],
            }
        },
        "audio_profile_list": lambda: {"data": {"profiles": list_profiles(settings)}},
        "audio_profile_add": lambda: {
            "data": {
                "profile": add_profile(
                    settings,
                    name=_req(args, "name"),
                    ref_audio=_req(args, "ref_audio"),
                    ref_text=args.get("ref_text", ""),
                )
            }
        },
        "audio_profile_remove": lambda: {"data": remove_profile(settings, _req(args, "identifier"))},
    }

    if name not in handlers:
        raise MediaCLIError(f"Unknown MCP tool: {name}", code="UNKNOWN_TOOL")

    res = handlers[name]()
    return build_envelope(
        ok=True,
        command=f"mcp.{name}",
        model=res.get("model"),
        task_id=res.get("task_id"),
        artifacts=res.get("artifacts", []),
        data=res.get("data", {}),
        elapsed_sec=time.time() - t0,
    )


def _mcp_wrap_artifacts(res: dict[str, Any]) -> dict[str, Any]:
    copy = dict(res)
    arts = copy.pop("artifacts", [])
    return {"model": copy.get("model"), "task_id": copy.get("task_id"), "artifacts": arts, "data": copy}


def _mcp_image_generate(settings: Settings, args: dict[str, Any]) -> dict[str, Any]:
    ic = ImageClient(settings)
    dest, url = ic.generate_to_file(
        _req(args, "prompt"),
        images=args.get("images"),
        size=args.get("size", "2K"),
        output_path=args.get("output"),
        category="images/generated",
        prefix="dream",
    )
    return {"model": ic.endpoint.model, "artifacts": [make_artifact("image", dest, url=url)], "data": {"path": str(dest), "url": url}}


def _mcp_image_edit(settings: Settings, args: dict[str, Any]) -> dict[str, Any]:
    ic = ImageClient(settings)
    dest, url, used = ic.interactive_edit(
        _req(args, "images"),
        prompt=args.get("prompt"),
        point=tuple(args["point"]) if args.get("point") else None,
        bbox=tuple(args["bbox"]) if args.get("bbox") else None,
        action=args.get("action"),
        size=args.get("size", "2K"),
        output_path=args.get("output"),
    )
    return {"model": ic.endpoint.model, "artifacts": [make_artifact("image", dest, url=url)], "data": {"prompt_used": used}}


def _mcp_image_inpaint(settings: Settings, args: dict[str, Any]) -> dict[str, Any]:
    res = inpaint_image(
        settings,
        image_path=_req(args, "image"),
        box_spec=_req(args, "box"),
        prompt=args.get("prompt", ""),
        refs=args.get("refs"),
        size=args.get("size", "2K"),
        output_path=args.get("output"),
    )
    return {"model": res["model"], "artifacts": [make_artifact("image", res["path"], url=res.get("url"))], "data": res}


def _mcp_image_transfer(settings: Settings, args: dict[str, Any]) -> dict[str, Any]:
    res = transfer_image(
        settings,
        target=_req(args, "target"),
        refs=_req(args, "refs"),
        mode=args.get("mode", "style"),
        strength=int(args.get("strength", 75)),
        prompt=args.get("prompt", ""),
        feedback=args.get("feedback", ""),
        use_describe=bool(args.get("describe", False)),
        size=args.get("size", "2K"),
        output_path=args.get("output"),
    )
    return {"model": res["model"], "artifacts": [make_artifact("image", res["path"], url=res.get("url"))], "data": res}


def _mcp_image_decompose(settings: Settings, args: dict[str, Any]) -> dict[str, Any]:
    ic = ImageClient(settings)
    return _mcp_wrap_artifacts(ic.layer_decompose(_req(args, "image"), prompt=args.get("prompt"), size=args.get("size"), out_dir=args.get("out_dir")))


def _mcp_video_generate(settings: Settings, args: dict[str, Any]) -> dict[str, Any]:
    vc = VideoClient(settings, args.get("model"))
    res = vc.generate(
        _req(args, "prompt"),
        first_frame=args.get("first_frame"),
        last_frame=args.get("last_frame"),
        images=args.get("images"),
        videos=args.get("videos"),
        audios=args.get("audios"),
        generate_audio=bool(args.get("generate_audio", True)),
        ratio=args.get("ratio", "adaptive"),
        duration=int(args.get("duration", 5)),
        resolution=args.get("resolution", "720p"),
        wait=bool(args.get("wait", False)),
        output_path=args.get("output"),
    )
    return _mcp_wrap_artifacts(res)


def _mcp_video_status(settings: Settings, args: dict[str, Any]) -> dict[str, Any]:
    task_id = _req(args, "task_id")
    vc = VideoClient(settings, args.get("model"))
    info = vc.get_task(task_id)
    arts: list[dict[str, Any]] = []
    if args.get("download", True) and info.get("status") == "succeeded" and info.get("video_url"):
        dest = download_video(info["video_url"], output_path=args.get("output"), prefix=vc.endpoint.alias)
        dur = probe_duration(dest)
        info["path"] = str(dest)
        info["duration_sec"] = dur
        arts.append(make_artifact("video", dest, url=info["video_url"], extra={"duration_sec": dur}))
    return {"model": info.get("model"), "task_id": task_id, "artifacts": arts, "data": info}


def handle_jsonrpc_message(settings: Settings, msg: dict[str, Any]) -> dict[str, Any] | None:
    method = msg.get("method", "")
    has_id = "id" in msg and msg.get("id") is not None
    req_id = msg.get("id")
    params = msg.get("params") or {}

    if not has_id or method == "notifications/initialized" or method.startswith("notifications/"):
        return None

    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "media-cli", "version": __version__},
            },
        }

    if method == "ping":
        return {"jsonrpc": "2.0", "id": req_id, "result": {}}

    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": _tool_specs()}}

    if method == "tools/call":
        tool_name = params.get("name", "")
        tool_args = params.get("arguments") or {}
        try:
            env = dispatch_mcp_tool(settings, tool_name, tool_args)
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(env, ensure_ascii=False, indent=2)}],
                    "isError": False,
                },
            }
        except MediaCLIError as exc:
            err_env = build_envelope(
                ok=False,
                command=f"mcp.{tool_name}",
                error={"code": exc.code, "message": exc.message, "details": exc.details},
            )
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(err_env, ensure_ascii=False, indent=2)}],
                    "isError": True,
                },
            }
        except Exception as exc:
            err_env = build_envelope(
                ok=False,
                command=f"mcp.{tool_name}",
                error={"code": "INTERNAL_ERROR", "message": str(exc)},
            )
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(err_env, ensure_ascii=False, indent=2)}],
                    "isError": True,
                },
            }

    return {
        "jsonrpc": "2.0",
        "id": req_id,
        "error": {"code": -32601, "message": f"Method not found: {method}"},
    }


def run_mcp_stdio(settings: Settings) -> int:
    """Run MCP server over newline-delimited JSON-RPC stdio."""
    log(f"media-cli MCP stdio server v{__version__} listening...")
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except json.JSONDecodeError as exc:
            resp = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": f"Parse error: {exc}"}}
            print(json.dumps(resp, ensure_ascii=False), flush=True)
            continue
        reply = handle_jsonrpc_message(settings, msg)
        if reply is not None:
            print(json.dumps(reply, ensure_ascii=False), flush=True)
    return 0
