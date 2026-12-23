from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

import pytest
from PIL import Image

from media_cli.core.config import Settings
from media_cli.core.output import MediaCLIError
from media_cli.video.client import VideoClient, parse_extra_json


def test_video_client_seedance26_and_20_async(tmp_path: Path, monkeypatch) -> None:
    env_file = tmp_path / ".env"
    env_file.write_text(
        "\n".join([
            "VIDEO_GEN_BASE_URL=https://ark.example/v3",
            "VIDEO_GEN_API_KEY=k20",
            "VIDEO_GEN_MODEL=ep-v20",
            "SEEDANCE_2_6_API_URL=https://ark.example/v3",
            "SEEDANCE_2_6_API_KEY=k26",
            "SEEDANCE_2_6_MODEL_NAME=ep-v26",
        ]),
        encoding="utf-8",
    )
    monkeypatch.setenv("MEDIA_CLI_ENV_FILE", str(env_file))
    monkeypatch.setenv("MEDIA_CLI_OUTPUT_DIR", str(tmp_path / "outputs"))
    for k in ("VIDEO_GEN_MODEL", "SEEDANCE_2_6_MODEL_NAME", "MEDIA_CLI_VIDEO_MODEL"):
        monkeypatch.delenv(k, raising=False)

    created_calls = []

    class FakeTasks:
        def create(self, **kwargs):
            created_calls.append(kwargs)
            return SimpleNamespace(id="cgt-test-123")

        def get(self, task_id: str):
            return SimpleNamespace(
                status="succeeded",
                content=SimpleNamespace(video_url="https://cdn.example/demo.mp4"),
                error=None,
            )

    monkeypatch.setattr(
        "media_cli.video.client.Ark",
        lambda **kw: SimpleNamespace(content_generation=SimpleNamespace(tasks=FakeTasks())),
    )
    monkeypatch.setattr(
        "media_cli.video.client.requests.get",
        lambda url, timeout=300: SimpleNamespace(content=b"fake-mp4-bytes", raise_for_status=lambda: None),
    )

    frame = tmp_path / "first.jpg"
    Image.new("RGB", (64, 64), (10, 20, 30)).save(frame)

    s = Settings()
    # Default -> seedance2.6, async no-wait
    vc26 = VideoClient(s)
    res_async = vc26.generate(
        "航拍云海",
        first_frame=str(frame),
        ratio="16:9",
        duration=8,
        resolution="1080p",
        wait=False,
        extra_params={"seed": 42},
    )
    assert res_async["model"] == "seedance2.6"
    assert res_async["task_id"] == "cgt-test-123"
    assert res_async["status"] == "submitted"
    assert created_calls[-1]["model"] == "ep-v26"
    assert created_calls[-1]["seed"] == 42
    assert created_calls[-1]["content"][1]["role"] == "first_frame"

    # Switch to seedance2.0 + wait download
    vc20 = VideoClient(s, "seedance2.0")
    res_sync = vc20.generate("海浪轻拍", duration=5, wait=True)
    assert res_sync["model"] == "seedance2.0"
    assert created_calls[-1]["model"] == "ep-v20"
    assert Path(res_sync["path"]).is_file()


def test_parse_extra_json_validation() -> None:
    assert parse_extra_json('{"seed": 7}') == {"seed": 7}
    assert parse_extra_json(None) is None
    with pytest.raises(MediaCLIError):
        parse_extra_json("[1, 2, 3]")
