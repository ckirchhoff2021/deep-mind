"""CLI subcommand registration for `media-cli audio ...`."""
from __future__ import annotations

import argparse
from pathlib import Path
from typing import Any

from media_cli.audio.bgm import BGM_STYLES, generate_bgm, parse_duck_ranges
from media_cli.audio.cosyvoice import clone_voice, convert_voice
from media_cli.audio.profiles import add_profile, list_profiles, remove_profile
from media_cli.audio.stt_analyze import analyze_audio, transcribe_audio
from media_cli.audio.tts_online import DEFAULT_ONLINE_VOICE, search_online_voices, synthesize_online
from media_cli.audio.voice_design import design_voice
from media_cli.core.config import Settings
from media_cli.core.output import EXIT_USAGE, MediaCLIError


def _read_text_arg(text: str | None, text_file: str | None) -> str:
    if text_file:
        p = Path(text_file).expanduser().resolve()
        if not p.is_file():
            raise MediaCLIError(f"Text file not found: {p}", code="FILE_NOT_FOUND", exit_code=EXIT_USAGE)
        return p.read_text(encoding="utf-8").strip()
    if text and text.strip():
        return text.strip()
    raise MediaCLIError("Provide --text or --text-file.", code="INVALID_ARGS", exit_code=EXIT_USAGE)


def _handle_tts(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    content = _read_text_arg(args.text, args.text_file)
    res = synthesize_online(
        settings,
        text=content,
        voice_type=args.voice,
        speed_ratio=args.speed,
        volume_ratio=args.volume,
        pitch_ratio=args.pitch,
        output_path=args.output,
    )
    artifacts = res.pop("artifacts", [])
    return {"model": "volcano-tts", "artifacts": artifacts, "data": res}


def _handle_voices(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    out: dict[str, Any] = {}
    if args.source in ("all", "online"):
        out["online"] = search_online_voices(settings, query=args.query, gender=args.gender, limit=args.limit)
    if args.source in ("all", "cloned"):
        profs = list_profiles(settings)
        if args.query:
            q = args.query.lower()
            profs = [p for p in profs if q in p.get("name", "").lower() or q in p.get("id", "").lower()]
        out["cloned"] = profs
    return {"artifacts": [], "data": out}


def _handle_clone(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    content = _read_text_arg(args.text, args.text_file)
    res = clone_voice(
        settings,
        text=content,
        ref_audio=args.ref_audio,
        ref_text=args.ref_text or "",
        voice_profile=args.voice_profile,
        instruct_text=args.instruct or "",
        model=args.model,
        lang_code=args.lang,
        speed=args.speed,
        output_path=args.output,
        prefer_resident=not args.no_resident,
    )
    artifacts = res.pop("artifacts", [])
    return {"model": res.get("model"), "artifacts": artifacts, "data": res}


def _handle_convert(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    res = convert_voice(
        settings,
        source_audio=args.source_audio,
        ref_audio=args.ref_audio,
        voice_profile=args.voice_profile,
        model=args.model,
        output_path=args.output,
    )
    artifacts = res.pop("artifacts", [])
    return {"model": res.get("model"), "artifacts": artifacts, "data": res}


def _handle_design(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    content = _read_text_arg(args.text, args.text_file)
    res = design_voice(
        settings,
        text=content,
        instruct=args.instruct,
        language=args.lang,
        output_path=args.output,
    )
    artifacts = res.pop("artifacts", [])
    return {"model": res.get("model"), "artifacts": artifacts, "data": res}


def _handle_profile(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    if args.profile_cmd == "list":
        return {"artifacts": [], "data": {"profiles": list_profiles(settings)}}
    if args.profile_cmd == "add":
        entry = add_profile(settings, name=args.name, ref_audio=args.ref_audio, ref_text=args.ref_text or "")
        return {"artifacts": [], "data": {"profile": entry}}
    res = remove_profile(settings, args.identifier)
    return {"artifacts": [], "data": res}


def _handle_stt(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    res = transcribe_audio(
        settings,
        audio_path=args.audio,
        language=args.language,
        use_itn=not args.no_itn,
        output_format=args.format,
        output_path=args.output,
        prefer_resident=not args.no_resident,
    )
    artifacts = res.pop("artifacts", [])
    return {"model": "SenseVoiceSmall", "artifacts": artifacts, "data": res}


def _handle_analyze(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    res = analyze_audio(settings, audio_path=args.audio, prompt=args.prompt, model_override=args.model)
    return {"model": res.get("model"), "artifacts": [], "data": res}


def _handle_bgm(args: argparse.Namespace, settings: Settings) -> dict[str, Any]:
    res = generate_bgm(
        style=args.style,
        duration=args.duration,
        duck_ranges=parse_duck_ranges(args.duck),
        output_path=args.output,
    )
    artifacts = res.pop("artifacts", [])
    return {"model": "procedural-bgm", "artifacts": artifacts, "data": res}


def register_audio_commands(subparsers: argparse._SubParsersAction) -> None:
    p_aud = subparsers.add_parser("audio", help="TTS, voice cloning (CosyVoice), voice design, STT, audio understanding, BGM")
    sub = p_aud.add_subparsers(dest="audio_cmd", required=True)

    # tts
    p_tts = sub.add_parser("tts", help="Online Volcano TTS synthesis (auto-chunks long text)")
    p_tts.add_argument("--text", default=None)
    p_tts.add_argument("--text-file", default=None)
    p_tts.add_argument("--voice", default=DEFAULT_ONLINE_VOICE, help="Volcano voice_type ID")
    p_tts.add_argument("--speed", type=float, default=1.0)
    p_tts.add_argument("--volume", type=float, default=1.0)
    p_tts.add_argument("--pitch", type=float, default=1.0)
    p_tts.add_argument("--output", "-o", default=None)
    p_tts.set_defaults(handler=_handle_tts, command_name="audio.tts")

    # voices
    p_vc = sub.add_parser("voices", help="Search online preset voices and saved cloned voice profiles")
    p_vc.add_argument("--query", default="", help="Keyword filter")
    p_vc.add_argument("--gender", default="", help="male / female / 男 / 女")
    p_vc.add_argument("--source", default="all", choices=["all", "online", "cloned"])
    p_vc.add_argument("--limit", type=int, default=40)
    p_vc.set_defaults(handler=_handle_voices, command_name="audio.voices")

    # clone
    p_cl = sub.add_parser("clone", help="Zero-shot voice cloning / instruct TTS via local CosyVoice2/3 MLX")
    p_cl.add_argument("--text", default=None)
    p_cl.add_argument("--text-file", default=None)
    p_cl.add_argument("--ref-audio", default=None, help="Reference voice audio path")
    p_cl.add_argument("--ref-text", default="", help="Transcript of ref-audio (auto-transcribed via SenseVoice if omitted)")
    p_cl.add_argument("--voice-profile", default=None, help="Saved cloned voice profile ID or name")
    p_cl.add_argument("--instruct", default="", help="Optional style/dialect instruction (e.g. 'Speak slowly and calmly')")
    p_cl.add_argument("--model", default="cosyvoice3", choices=["cosyvoice3", "cosyvoice2"])
    p_cl.add_argument("--lang", default="zh")
    p_cl.add_argument("--speed", type=float, default=1.0)
    p_cl.add_argument("--no-resident", action="store_true", help="Bypass resident :8102 server and run isolated worker")
    p_cl.add_argument("--output", "-o", default=None)
    p_cl.set_defaults(handler=_handle_clone, command_name="audio.clone")

    # convert
    p_cv = sub.add_parser("convert", help="Voice conversion: transfer source audio speech into target speaker timbre")
    p_cv.add_argument("--source-audio", required=True, help="Source speech audio path")
    p_cv.add_argument("--ref-audio", default=None, help="Target speaker reference audio path")
    p_cv.add_argument("--voice-profile", default=None, help="Saved target voice profile ID or name")
    p_cv.add_argument("--model", default="cosyvoice2", choices=["cosyvoice2", "cosyvoice3"])
    p_cv.add_argument("--output", "-o", default=None)
    p_cv.set_defaults(handler=_handle_convert, command_name="audio.convert")

    # design
    p_ds = sub.add_parser("design", help="Local Qwen3-TTS VoiceDesign from natural-language timbre prompt")
    p_ds.add_argument("--text", default=None)
    p_ds.add_argument("--text-file", default=None)
    p_ds.add_argument("--instruct", required=True, help="Natural language voice timbre/style description")
    p_ds.add_argument("--lang", default="Chinese")
    p_ds.add_argument("--output", "-o", default=None)
    p_ds.set_defaults(handler=_handle_design, command_name="audio.design")

    # profile
    p_pr = sub.add_parser("profile", help="Manage reusable cloned voice profiles")
    psub = p_pr.add_subparsers(dest="profile_cmd", required=True)
    psub.add_parser("list", help="List available cloned voice profiles").set_defaults(
        handler=_handle_profile, command_name="audio.profile.list"
    )
    p_pa = psub.add_parser("add", help="Save a reference audio as a reusable voice profile")
    p_pa.add_argument("--name", required=True)
    p_pa.add_argument("--ref-audio", required=True)
    p_pa.add_argument("--ref-text", default="", help="Optional transcript (auto-transcribed via SenseVoice if omitted)")
    p_pa.set_defaults(handler=_handle_profile, command_name="audio.profile.add")
    p_prm = psub.add_parser("remove", help="Remove a local media-cli voice profile")
    p_prm.add_argument("identifier", help="Profile ID or name")
    p_prm.set_defaults(handler=_handle_profile, command_name="audio.profile.remove")

    # stt
    p_stt = sub.add_parser("stt", help="Fast local Apple MLX SenseVoiceSmall speech-to-text")
    p_stt.add_argument("--audio", required=True)
    p_stt.add_argument("--language", default="auto", choices=["auto", "zh", "en", "ja", "ko", "yue", "nospeech"])
    p_stt.add_argument("--no-itn", action="store_true")
    p_stt.add_argument("--format", default="json", choices=["json", "txt", "srt"])
    p_stt.add_argument("--no-resident", action="store_true")
    p_stt.add_argument("--output", "-o", default=None)
    p_stt.set_defaults(handler=_handle_stt, command_name="audio.stt")

    # analyze
    p_an = sub.add_parser("analyze", help="Cloud multimodal audio understanding (BGM, SFX, emotion, quality)")
    p_an.add_argument("--audio", required=True)
    p_an.add_argument("--prompt", default="分析这段音频的人声内容、情绪、背景音效与音质特点")
    p_an.add_argument("--model", default=None)
    p_an.set_defaults(handler=_handle_analyze, command_name="audio.analyze")

    # bgm
    p_bgm = sub.add_parser("bgm", help="Procedural stylized BGM synthesis with optional ducking")
    p_bgm.add_argument("--style", default="gufeng", choices=BGM_STYLES)
    p_bgm.add_argument("--duration", type=float, default=30.0)
    p_bgm.add_argument("--duck", default=None, help="Ducking ranges e.g. '2.0-5.5,8.0-11.0'")
    p_bgm.add_argument("--output", "-o", default=None)
    p_bgm.set_defaults(handler=_handle_bgm, command_name="audio.bgm")
