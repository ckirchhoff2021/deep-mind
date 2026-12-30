from __future__ import annotations

import json
from pathlib import Path

from media_cli.cli import _extract_global_json_flag, main
from media_cli.core.config import Settings, _clean_val, _parse_dotenv_file
from media_cli.core.output import EXIT_OK, EXIT_USAGE


def test_clean_val_handles_quotes_and_inline_comments() -> None:
    assert _clean_val(' "1842652980" ') == "1842652980"
    assert _clean_val(" ep-20260821104707-t965b # ep-old-id ") == "ep-20260821104707-t965b"
    assert _clean_val("https://ark.cn-beijing.volces.com/api/v3  # old") == "https://ark.cn-beijing.volces.com/api/v3"
    assert _clean_val("") == ""


def test_env_loading_and_seedance_routing(tmp_path: Path, monkeypatch) -> None:
    env_file = tmp_path / ".env"
    env_file.write_text(
        "\n".join([
            "IMAGE_GEN_BASE_URL=https://ark.example/v3",
            "IMAGE_GEN_API_KEY=img_key",
            "IMAGE_GEN_MODEL= ep-img-50 # old-img",
            "VIDEO_GEN_BASE_URL=https://ark.example/v3",
            "VIDEO_GEN_API_KEY=vid20_key",
            "VIDEO_GEN_MODEL=ep-seedance-20",
            "SEEDANCE_2_6_API_URL=https://ark26.example/v3",
            "SEEDANCE_2_6_API_KEY=vid26_key",
            "SEEDANCE_2_6_MODEL_NAME=ep-seedance-26",
            'TTS_APPID = "12345"',
            "TTS_ACCESS_TOKEN=tok",
            'TTS_CLUSTER = "volcano_tts"',
            'TTS_HOST = "openspeech.bytedance.com"',
        ]),
        encoding="utf-8",
    )
    monkeypatch.setenv("MEDIA_CLI_ENV_FILE", str(env_file))
    monkeypatch.setenv("MEDIA_CLI_OUTPUT_DIR", str(tmp_path / "outputs"))
    monkeypatch.delenv("MEDIA_CLI_VIDEO_MODEL", raising=False)
    for k in (
        "VIDEO_GEN_MODEL", "SEEDANCE_2_6_MODEL_NAME", "IMAGE_GEN_MODEL",
        "SEEDANCE_2_6_API_KEY", "VIDEO_GEN_API_KEY",
    ):
        monkeypatch.delenv(k, raising=False)

    s = Settings()
    assert s.output_root == (tmp_path / "outputs").resolve()
    assert s.image_endpoint().model == "ep-img-50"

    # Default video model must be seedance2.6
    v_def = s.video_endpoint()
    assert v_def.alias == "seedance2.6"
    assert v_def.model == "ep-seedance-26"
    assert v_def.api_key == "vid26_key"

    # Explicit switch to seedance2.0
    v20 = s.video_endpoint("seedance2.0")
    assert v20.alias == "seedance2.0"
    assert v20.model == "ep-seedance-20"
    assert v20.api_key == "vid20_key"

    # Explicit Ark endpoint ID
    v_custom = s.video_endpoint("ep-custom-99")
    assert v_custom.model == "ep-custom-99"
    assert s.tts_config().ready is True
    assert s.tts_config().appid == "12345"


def test_global_json_flag_position() -> None:
    cleaned1, flag1 = _extract_global_json_flag(["--json", "doctor"])
    assert flag1 is True and cleaned1 == ["doctor"]
    cleaned2, flag2 = _extract_global_json_flag(["doctor", "--json"])
    assert flag2 is True and cleaned2 == ["doctor"]
    cleaned3, flag3 = _extract_global_json_flag(["doctor", "--", "--json"])
    assert flag3 is False and cleaned3 == ["doctor", "--", "--json"]


def test_process_env_preserves_hash_and_quotes(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("MEDIA_CLI_OUTPUT_DIR", str(tmp_path / "outputs"))
    monkeypatch.setenv("TEST_SECRET_WITH_HASH", "abc #not_a_comment")
    s = Settings()
    assert s.get("TEST_SECRET_WITH_HASH") == "abc #not_a_comment"


def test_cli_usage_error_emits_json_envelope(tmp_path: Path, monkeypatch, capsys) -> None:
    monkeypatch.setenv("MEDIA_CLI_OUTPUT_DIR", str(tmp_path / "outputs"))
    rc = main(["image", "generate", "--json"])
    assert rc == EXIT_USAGE
    payload = json.loads(capsys.readouterr().out)
    assert payload["ok"] is False
    assert payload["error"]["code"] == "INVALID_ARGS"
    assert "--prompt" in payload["error"]["message"]


def test_cli_capabilities_json(tmp_path: Path, monkeypatch, capsys) -> None:
    monkeypatch.setenv("MEDIA_CLI_OUTPUT_DIR", str(tmp_path / "outputs"))
    rc = main(["capabilities", "--domain", "video", "--json"])
    assert rc == EXIT_OK
    payload = json.loads(capsys.readouterr().out)
    assert payload["ok"] is True
    assert payload["command"] == "capabilities"
    assert payload["data"]["default_video_model"] == "seedance2.6"
    assert "seedance2.6" in payload["data"]["video"]["models"]
    assert "seedance2.0" in payload["data"]["video"]["models"]


def test_cli_error_envelope_and_exit_code(tmp_path: Path, monkeypatch, capsys) -> None:
    monkeypatch.setenv("MEDIA_CLI_OUTPUT_DIR", str(tmp_path / "outputs"))
    rc = main(["drama", "status", "nonexistent_proj", "--json"])
    assert rc == EXIT_USAGE
    payload = json.loads(capsys.readouterr().out)
    assert payload["ok"] is False
    assert payload["error"]["code"] == "PROJECT_NOT_FOUND"
