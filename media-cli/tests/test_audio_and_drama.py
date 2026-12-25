from __future__ import annotations

from pathlib import Path

from media_cli.audio.bgm import generate_bgm, parse_duck_ranges
from media_cli.audio.cosyvoice import clone_voice
from media_cli.audio.tts_online import split_tts_text
from media_cli.core.config import Settings
from media_cli.core.output import EXIT_API, MediaCLIError
from media_cli.drama.creative import build_shot_prompts, pick_voice, sanitize_nonreal
from media_cli.drama.pipeline import _generate_single_shot


def test_split_tts_text_and_bgm(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("MEDIA_CLI_OUTPUT_DIR", str(tmp_path / "outputs"))
    long_text = "这是一段测试语音。".join([""] * 60)
    chunks = split_tts_text(long_text, max_len=120)
    assert len(chunks) >= 3
    assert all(len(c) <= 120 for c in chunks)

    assert parse_duck_ranges("2.0-5.5, 8.0-11.0") == [(2.0, 5.5), (8.0, 11.0)]
    bgm = generate_bgm(style="gufeng", duration=4.0, duck_ranges=[(1.0, 2.5)])
    assert Path(bgm["path"]).is_file()
    assert Path(bgm["path"]).stat().st_size > 10_000


def test_cosyvoice_auto_transcribes_missing_ref_text(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("MEDIA_CLI_OUTPUT_DIR", str(tmp_path / "outputs"))
    ref_wav = tmp_path / "ref.wav"
    ref_wav.write_bytes(b"RIFF0000WAVE")
    out_wav = tmp_path / "cloned.wav"

    monkeypatch.setattr(
        "media_cli.audio.cosyvoice.transcribe_audio",
        lambda settings, audio_path: {"text": "自动识别出来的参考台词"},
    )
    monkeypatch.setattr(
        "media_cli.audio.cosyvoice.probe_service",
        lambda name, timeout=0.8: {"running": False},
    )

    seen_payload = {}

    def fake_worker(settings, venv_kind, worker_filename, payload, timeout=900):
        seen_payload.update(payload)
        Path(payload["output_path"]).write_bytes(b"RIFF1234WAVE")
        return {"ok": True, "duration_sec": 3.2, "sample_rate": 24000, "chunks": 1}

    monkeypatch.setattr("media_cli.audio.cosyvoice.run_worker_json", fake_worker)

    res = clone_voice(Settings(), text="你好世界", ref_audio=str(ref_wav), output_path=out_wav)
    assert res["auto_transcribed_ref"] is True
    assert res["ref_text"] == "自动识别出来的参考台词"
    assert seen_payload["ref_text"] == "自动识别出来的参考台词"
    assert out_wav.is_file()


def test_drama_helpers_and_three_level_privacy_fallback(tmp_path: Path, monkeypatch) -> None:
    assert "female" in pick_voice("温柔", gender="女")
    assert "male" in pick_voice("温柔", gender="男")
    assert "真人" not in sanitize_nonreal("真人照片质感、写实胶片感")

    script = {
        "art_anchor": "3D卡通风格",
        "style_anchor": "暖色调",
        "characters": [{"name": "阿青", "appearance": "青衣少年", "tag": "剑眉", "voice_hint": "清朗少年音"}],
        "shots": [
            {
                "index": 1,
                "title": "开场",
                "scene": "雨夜茶馆",
                "action": "阿青落子微笑",
                "emotion": "从容",
                "sound": "细雨敲窗与棋子落盘声",
                "duration": 6,
                "characters": ["阿青"],
                "dialogues": [{"character": "阿青", "text": "这一步你输了", "start_offset": 2.0}],
            }
        ],
    }
    shots = build_shot_prompts(script)
    assert "这一步你输了" in shots[0]["prompt"]
    assert "清朗少年音" in shots[0]["prompt"]
    assert "细雨敲窗与棋子落盘声" in shots[0]["prompt"]
    assert "原生人声对白" in shots[0]["prompt"]

    # Simulate level 0 POLICY_VIOLATION -> level 1 cartoonized ref -> level 2 text-only success
    ref_img = tmp_path / "ref_hero.jpg"
    ref_img.write_bytes(b"fake-jpg")
    (tmp_path / "characters").mkdir()
    project = {
        "ratio": "16:9",
        "resolution": "720p",
        "art_style": "3d_cartoon",
        "script": {"characters": [{"name": "阿青", "ref_image": str(ref_img)}]},
    }
    shot = {"index": 1, "uid": "shot_abc", "characters": ["阿青"], "duration": 6, "prompt": "测试镜头"}

    class FakeIC:
        def __init__(self, settings):
            pass

        def generate_to_file(self, prompt, images=None, size="2K", output_path=None):
            Path(output_path).write_bytes(b"toon-jpg")
            return Path(output_path), "https://cdn/toon.jpg"

    calls = []

    class FakeVC:
        def generate(
            self,
            prompt,
            images=None,
            generate_audio=True,
            ratio="16:9",
            duration=6,
            resolution="720p",
            output_path=None,
        ):
            calls.append({"images": images, "prompt": prompt, "generate_audio": generate_audio})
            if len(calls) < 3:
                raise MediaCLIError("PrivacyInformation", code="POLICY_VIOLATION", exit_code=EXIT_API)
            Path(output_path).write_bytes(b"0" * 200_000)
            return {"path": str(output_path)}

    monkeypatch.setattr("media_cli.drama.pipeline.ImageClient", FakeIC)
    dest = _generate_single_shot(Settings(), project, tmp_path, shot, FakeVC())  # type: ignore[arg-type]
    assert dest.is_file()
    assert len(calls) == 3
    assert all(c["generate_audio"] is True for c in calls)
    assert calls[0]["images"] == [str(ref_img)]
    assert calls[1]["images"] == [str(tmp_path / "characters" / "ref_阿青_toon.jpg")]
    assert calls[2]["images"] is None
    assert shot["fallback_level"] == 2
