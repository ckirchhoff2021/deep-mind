from __future__ import annotations

import json
from pathlib import Path

from media_cli.core.config import Settings
from media_cli.mcp_server import handle_jsonrpc_message


def test_mcp_protocol_lifecycle_and_tools(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("MEDIA_CLI_OUTPUT_DIR", str(tmp_path / "outputs"))
    settings = Settings()

    # 1. initialize
    init_resp = handle_jsonrpc_message(
        settings,
        {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}},
    )
    assert init_resp is not None
    assert init_resp["result"]["serverInfo"]["name"] == "media-cli"
    assert "tools" in init_resp["result"]["capabilities"]

    # 2. notification returns None
    assert (
        handle_jsonrpc_message(settings, {"jsonrpc": "2.0", "method": "notifications/initialized"})
        is None
    )

    # 3. tools/list
    list_resp = handle_jsonrpc_message(
        settings, {"jsonrpc": "2.0", "id": 2, "method": "tools/list"}
    )
    assert list_resp is not None
    tools = list_resp["result"]["tools"]
    names = {t["name"] for t in tools}
    assert len(tools) == 31
    for expected in (
        "media_doctor",
        "media_capabilities",
        "image_generate",
        "image_transfer",
        "video_generate",
        "video_status",
        "drama_new",
        "drama_gen",
        "drama_review",
        "drama_compose",
        "drama_redo",
        "drama_list",
        "audio_tts",
        "audio_clone",
        "audio_stt",
        "audio_bgm",
        "audio_profile_list",
        "audio_profile_add",
        "audio_profile_remove",
    ):
        assert expected in names
    assert "drama_voices" not in names

    # 3b. media_doctor matches CLI doctor schema (version + ready)
    doc_resp = handle_jsonrpc_message(
        settings,
        {
            "jsonrpc": "2.0",
            "id": 21,
            "method": "tools/call",
            "params": {"name": "media_doctor", "arguments": {}},
        },
    )
    assert doc_resp is not None
    doc_env = json.loads(doc_resp["result"]["content"][0]["text"])
    assert doc_env["ok"] is True
    assert "version" in doc_env["data"]
    assert "ready" in doc_env["data"]

    # 4. tools/call -> media_capabilities
    cap_resp = handle_jsonrpc_message(
        settings,
        {
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {"name": "media_capabilities", "arguments": {"domain": "video"}},
        },
    )
    assert cap_resp is not None
    assert cap_resp["result"]["isError"] is False
    cap_data = json.loads(cap_resp["result"]["content"][0]["text"])
    assert cap_data["ok"] is True
    assert cap_data["data"]["default_video_model"] == "seedance2.6"

    # 5. tools/call -> audio_bgm (real artifact creation)
    bgm_resp = handle_jsonrpc_message(
        settings,
        {
            "jsonrpc": "2.0",
            "id": 4,
            "method": "tools/call",
            "params": {"name": "audio_bgm", "arguments": {"style": "urban", "duration": 3.5}},
        },
    )
    assert bgm_resp is not None
    assert bgm_resp["result"]["isError"] is False
    bgm_env = json.loads(bgm_resp["result"]["content"][0]["text"])
    assert bgm_env["ok"] is True
    assert Path(bgm_env["artifacts"][0]["path"]).is_file()

    # 6. unknown tool returns structured isError=True
    err_resp = handle_jsonrpc_message(
        settings,
        {
            "jsonrpc": "2.0",
            "id": 5,
            "method": "tools/call",
            "params": {"name": "nonexistent_tool", "arguments": {}},
        },
    )
    assert err_resp is not None
    assert err_resp["result"]["isError"] is True

    # 7. missing required arg returns INVALID_ARGS (not INTERNAL_ERROR)
    missing_resp = handle_jsonrpc_message(
        settings,
        {
            "jsonrpc": "2.0",
            "id": 6,
            "method": "tools/call",
            "params": {"name": "image_generate", "arguments": {}},
        },
    )
    assert missing_resp is not None
    assert missing_resp["result"]["isError"] is True
    missing_env = json.loads(missing_resp["result"]["content"][0]["text"])
    assert missing_env["error"]["code"] == "INVALID_ARGS"
