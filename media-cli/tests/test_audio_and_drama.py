from __future__ import annotations

import json
from pathlib import Path

from media_cli.audio.bgm import generate_bgm, parse_duck_ranges
from media_cli.audio.cosyvoice import clone_voice
from media_cli.audio.stt_analyze import _format_srt_timestamp
from media_cli.audio.tts_online import search_online_voices, split_tts_text
from media_cli.core.config import Settings
from media_cli.core.output import EXIT_API, MediaCLIError
from media_cli.drama.creative import build_shot_prompts, sanitize_nonreal, truncate_clean
from media_cli.drama.pipeline import _generate_single_shot, save_project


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


def test_voice_gender_filter_and_srt_timestamp(tmp_path: Path, monkeypatch) -> None:
    voices_json = tmp_path / "voice_list.json"
    voices_json.write_text(
        json.dumps([
            {"voice_type": "zh_female_wenrouxiaoya_moon_bigtts", "name": "温柔女声"},
            {"voice_type": "zh_male_shenyeboke_moon_bigtts", "name": "深夜播客男声"},
        ]),
        encoding="utf-8",
    )
    monkeypatch.setenv("MEDIA_CLI_OUTPUT_DIR", str(tmp_path / "outputs"))
    s = Settings()
    monkeypatch.setattr(Settings, "voice_list_path", property(lambda self: voices_json))

    males = search_online_voices(s, gender="male")
    females = search_online_voices(s, gender="female")
    assert [v["voice_type"] for v in males] == ["zh_male_shenyeboke_moon_bigtts"]
    assert [v["voice_type"] for v in females] == ["zh_female_wenrouxiaoya_moon_bigtts"]
    assert _format_srt_timestamp(12.345) == "00:00:12,345"
    assert _format_srt_timestamp(3661.5) == "01:01:01,500"


def test_drama_helpers_and_three_level_privacy_fallback(tmp_path: Path, monkeypatch) -> None:
    assert "真人" not in sanitize_nonreal("真人照片质感、写实胶片感")
    assert truncate_clean("中国水墨动画，浓淡墨色晕染，宣纸质感，运镜舒展写意，兼具烟雨江湖的空濛质感", 26) == "中国水墨动画，浓淡墨色晕染，宣纸质感，运镜舒展写意"

    script = {
        "art_anchor": "3D卡通风格",
        "style_anchor": "暖色调，柔和光影，细节丰富，层次感极强的超长风格描",
        "characters": [{"name": "阿青/少年", "appearance": "青衣少年", "tag": "剑眉", "voice_hint": "清朗少年音"}],
        "shots": [
            {
                "index": 1,
                "title": "开场",
                "scene": "雨夜茶馆",
                "action": "0-2秒镜头缓推；2秒后阿青落子微笑",
                "emotion": "从容",
                "sound": "细雨敲窗与棋子落盘声",
                "duration": 6,
                "characters": ["阿青/少年"],
                "dialogues": [{"character": "阿青/少年", "text": "这一步你输了", "start_offset": 2.0}],
            }
        ],
    }
    shots = build_shot_prompts(script)
    assert "这一步你输了" in shots[0]["prompt"]
    assert "清朗少年音" in shots[0]["prompt"]
    assert "细雨敲窗与棋子落盘声" in shots[0]["prompt"]
    assert "原生人声对白" in shots[0]["prompt"]
    assert "2-6秒：0-2秒" not in shots[0]["prompt"]
    assert "。。" not in shots[0]["prompt"]

    # Simulate level 0 POLICY_VIOLATION -> level 1 cartoonized ref (with '/' in name sanitized) -> level 2 text-only
    ref_img = tmp_path / "ref_hero.jpg"
    ref_img.write_bytes(b"fake-jpg")
    (tmp_path / "characters").mkdir()
    project = {
        "ratio": "16:9",
        "resolution": "720p",
        "art_style": "3d_cartoon",
        "script": {"characters": [{"name": "阿青/少年", "ref_image": str(ref_img)}]},
    }
    shot = {"index": 1, "uid": "shot_abc", "characters": ["阿青/少年"], "duration": 6, "prompt": "测试镜头。"}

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
    assert calls[1]["images"] == [str(tmp_path / "characters" / "ref_阿青_少年_toon.jpg")]
    assert calls[2]["images"] is None
    assert shot["fallback_level"] == 2


def test_plot_driven_tail_frame_only_when_enabled(tmp_path: Path, monkeypatch) -> None:
    prev_vid = tmp_path / "prev.mp4"
    prev_vid.write_bytes(b"fake-prev-mp4")
    ref_img = tmp_path / "ref_hero.jpg"
    ref_img.write_bytes(b"fake-jpg")

    project = {
        "ratio": "16:9",
        "resolution": "720p",
        "art_style": "3d_cartoon",
        "script": {"characters": [{"name": "阿青", "ref_image": str(ref_img)}]},
    }
    prev_shot = {"index": 1, "video_file": str(prev_vid)}

    extracted_calls = []

    def fake_extract_tail(vp, dest_path, ff=None):
        extracted_calls.append(str(vp))
        Path(dest_path).write_bytes(b"fake-tail-jpg")
        return Path(dest_path)

    monkeypatch.setattr("media_cli.drama.review.extract_tail_frame", fake_extract_tail)

    seen = []

    class FakeVC:
        def generate(self, prompt, images=None, generate_audio=True, ratio="16:9", duration=6, resolution="720p", output_path=None):
            seen.append({"prompt": prompt, "images": images})
            Path(output_path).write_bytes(b"0" * 200_000)
            return {"path": str(output_path)}

    # 1) Normal cut (use_prev_tail_frame=False) -> tail frame NOT extracted or passed
    shot_cut = {
        "index": 2, "uid": "shot_cut", "characters": ["阿青"], "duration": 6,
        "transition_from_prev": "cut", "use_prev_tail_frame": False, "prompt": "反打镜头",
    }
    _generate_single_shot(Settings(), project, tmp_path, shot_cut, FakeVC(), prev_shot=prev_shot, force=True)  # type: ignore[arg-type]
    assert len(extracted_calls) == 0
    assert seen[-1]["images"] == [str(ref_img)]
    assert "上一镜尾帧" not in seen[-1]["prompt"]

    # 2) Plot-driven continuous shot (use_prev_tail_frame=True) -> tail frame extracted & passed
    shot_cont = {
        "index": 3, "uid": "shot_cont", "characters": ["阿青"], "duration": 6,
        "transition_from_prev": "continuous", "use_prev_tail_frame": True, "prompt": "顺延镜头",
    }
    _generate_single_shot(Settings(), project, tmp_path, shot_cont, FakeVC(), prev_shot=prev_shot, force=True)  # type: ignore[arg-type]
    assert len(extracted_calls) == 1
    assert len(seen[-1]["images"]) == 2
    assert seen[-1]["images"][1].endswith("shot_cont_prev_tail.jpg")
    assert "上一镜尾帧" in seen[-1]["prompt"]


def test_drama_review_script_shot_and_transition(tmp_path: Path, monkeypatch) -> None:
    from media_cli.drama.review import (
        dialogue_similarity,
        review_script,
        review_single_shot,
        review_transition,
    )

    assert dialogue_similarity("这一步你输了。", "这一步你输了") == 1.0
    assert dialogue_similarity("这一步你输了", "完全无关的话") < 0.3

    # Script deterministic checks
    bad_project = {
        "script": {"title": "测试", "characters": [{"name": "阿青", "voice_hint": ""}]},
        "shots": [
            {
                "index": 1, "duration": 4, "characters": ["阿青", "路人甲"],
                "transition_from_prev": "cut", "use_prev_tail_frame": True,
                "dialogues": [{"character": "阿青", "text": "这是一句超级无敌长到根本不可能在四秒内说完的台词测试测试测试"}],
            }
        ],
    }
    scr_rev = review_script(Settings(), bad_project, use_llm=False)
    assert scr_rev["passed"] is False
    assert any("voice_hint" in x for x in scr_rev["issues"])
    assert any("路人甲" in x for x in scr_rev["issues"])
    assert any("对白过长" in x for x in scr_rev["issues"])

    # Transition review with speech cut risk -> shortens xfd_sec to 0.15
    v1 = tmp_path / "s1.mp4"
    v2 = tmp_path / "s2.mp4"
    v1.write_bytes(b"v1")
    v2.write_bytes(b"v2")

    monkeypatch.setattr("media_cli.drama.review.require_ffmpeg", lambda: "ffmpeg")
    monkeypatch.setattr("media_cli.drama.review.build_transition_strip", lambda p1, p2, dest, ff=None: None)

    tr = review_transition(
        Settings(),
        {"art_style": "3d_cartoon"},
        tmp_path,
        {"index": 1, "video_file": str(v1), "scene": "茶馆"},
        {"index": 2, "video_file": str(v2), "scene": "茶馆", "transition_from_prev": "cut"},
        prev_audio_metrics={"mean_volume_db": -14.0, "tail_active": True, "head_active": False},
        curr_audio_metrics={"mean_volume_db": -25.0, "tail_active": False, "head_active": True},
        use_vision=False,
    )
    assert tr["speech_cut_risk"] is True
    assert tr["loudness_diff_db"] == 11.0
    assert tr["compose_hint"]["xfd_sec"] == 0.15
    assert any("响度跳变" in x for x in tr["issues"])

    # Single shot review: silent dialogue shot -> fatal issue
    monkeypatch.setattr(
        "media_cli.drama.review.probe_audio_metrics",
        lambda vp, ff=None: {"duration_sec": 6.0, "has_audio": True, "is_silent": True, "mean_volume_db": -60.0},
    )
    sr = review_single_shot(
        Settings(),
        {"art_style": "3d_cartoon", "script": {"characters": []}},
        tmp_path,
        {"index": 1, "video_file": str(v1), "dialogues": [{"character": "阿青", "text": "你好"}]},
        use_stt=False,
        use_vision=False,
    )
    assert sr["passed"] is False
    assert sr["fatal_issues"]


def test_review_drama_portrait_rollback_and_partial_scope_preserves_transitions(tmp_path: Path, monkeypatch) -> None:
    from media_cli.drama.review import review_drama

    monkeypatch.setenv("MEDIA_CLI_OUTPUT_DIR", str(tmp_path / "outputs"))
    s = Settings()
    pdir = tmp_path / "outputs" / "drama" / "demo_proj"
    (pdir / "characters").mkdir(parents=True)
    ref_img = pdir / "characters" / "ref_hero.jpg"
    ref_img.write_bytes(b"ORIGINAL_PORTRAIT_BYTES")

    existing_transitions = [
        {"from_shot": 1, "to_shot": 2, "smoothness_score": 4.3, "compose_hint": {"xfd_sec": 0.15}}
    ]
    project = {
        "id": "demo_proj",
        "project_dir": str(pdir),
        "art_style": "3d_cartoon",
        "script": {
            "title": "测试短剧",
            "characters": [{"name": "hero", "ref_image": str(ref_img), "voice_hint": "少年音"}],
        },
        "shots": [],
        "review": {"overall_score": 4.3, "passed": True, "transitions": existing_transitions},
    }
    save_project(s, project)

    # First portrait review returns score 3.0 (fail); retry overwrites file but scores worse (2.0) -> must rollback file!
    scores = iter([3.0, 2.0])

    def fake_review_portraits(settings, proj, base, use_vision=True, min_score=3.5):
        sc = next(scores)
        return [{
            "character": "hero",
            "ref_image": str(ref_img),
            "score": sc,
            "passed": sc >= min_score,
            "issues": ["轻微瑕疵"],
            "redo_feedback": "重画",
        }]

    def fake_redo(settings, project_id, shot_index=None, character=None, feedback="", video_model=None):
        ref_img.write_bytes(b"WORSE_PORTRAIT_BYTES")
        return {"project_id": project_id, "character": character}

    monkeypatch.setattr("media_cli.drama.review.review_portraits", fake_review_portraits)
    monkeypatch.setattr("media_cli.drama.pipeline.redo_drama_item", fake_redo)

    res = review_drama(s, project_id="demo_proj", scope="portraits", auto_fix=True, max_retries=1, min_score=3.5)
    assert res["portraits"][0]["score"] == 3.0
    # File on disk MUST have been rolled back to the higher-scoring original!
    assert ref_img.read_bytes() == b"ORIGINAL_PORTRAIT_BYTES"
    # Existing transitions in project.json MUST NOT be wiped out by partial scope review!
    saved = json.loads((pdir / "project.json").read_text(encoding="utf-8"))
    assert saved["review"]["transitions"] == existing_transitions
