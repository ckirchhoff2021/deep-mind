from __future__ import annotations

from io import BytesIO
from pathlib import Path
from types import SimpleNamespace

from PIL import Image

from media_cli.core.config import Settings
from media_cli.image.batch import run_batch
from media_cli.image.client import ImageClient, normalize_coord, parse_image_list
from media_cli.image.postprocess import make_contact_sheet, resize_images
from media_cli.image.transfer import parse_box_spec


def _make_sample_jpg(path: Path, size: tuple[int, int] = (200, 300), color: tuple[int, int, int] = (80, 120, 200)) -> Path:
    im = Image.new("RGB", size, color)
    im.save(path, format="JPEG")
    return path


def test_parse_image_list_and_coords() -> None:
    assert parse_image_list(["a.jpg, b.png", "c.webp"]) == ["a.jpg", "b.png", "c.webp"]
    assert normalize_coord(500, 1000) == 500
    assert normalize_coord(1000, 1000) == 999
    assert normalize_coord(-5, 1000) == 0


def test_parse_box_spec_normalized_and_pixels() -> None:
    assert parse_box_spec("0.1,0.2,0.5,0.4", 1000, 500) == (100, 100, 500, 200)
    assert parse_box_spec("10,20,100,80", 1000, 500) == (10, 20, 100, 80)


def test_resize_and_contact_sheet(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("MEDIA_CLI_OUTPUT_DIR", str(tmp_path / "outputs"))
    src_dir = tmp_path / "imgs"
    src_dir.mkdir()
    for i in range(4):
        _make_sample_jpg(src_dir / f"0{i+1}_sample.jpg", color=(40 * i, 100, 180))

    res_resize = resize_images(images_dir=src_dir, specs="一寸,300x400", dpi=300)
    assert res_resize["count"] == 8
    first_art = Path(res_resize["artifacts"][0]["path"])
    assert first_art.is_file()
    with Image.open(first_art) as im:
        assert im.size == (295, 413)

    res_sheet = make_contact_sheet(images_dir=src_dir, cols=2)
    sheet_path = Path(res_sheet["path"])
    assert sheet_path.is_file()
    assert res_sheet["count"] == 4
    assert res_sheet["grid"] == "2x2"


def test_image_batch_dry_run(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("MEDIA_CLI_OUTPUT_DIR", str(tmp_path / "outputs"))
    refs = tmp_path / "refs"
    refs.mkdir()
    _make_sample_jpg(refs / "hero.jpg")

    s = Settings()
    plan = run_batch(s, refs_dir=refs, styles="pixar3d,ghibli,cyberpunk", dry_run=True)
    assert plan["dry_run"] is True
    assert plan["total"] == 3
    assert plan["to_generate"] == 3


def test_image_client_interactive_edit_mocked(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("IMAGE_GEN_BASE_URL", "https://ark.example/v3")
    monkeypatch.setenv("IMAGE_GEN_API_KEY", "k")
    monkeypatch.setenv("IMAGE_GEN_MODEL", "ep-seedream")
    monkeypatch.setenv("MEDIA_CLI_OUTPUT_DIR", str(tmp_path / "outputs"))

    src = _make_sample_jpg(tmp_path / "in.jpg", size=(1000, 500))
    buf = BytesIO()
    Image.new("RGB", (64, 64), (10, 200, 30)).save(buf, format="PNG")
    fake_png = buf.getvalue()

    captured = {}

    class FakeImages:
        def generate(self, **kwargs):
            captured.update(kwargs)
            return SimpleNamespace(data=[SimpleNamespace(url="https://cdn.example/out.png")])

    monkeypatch.setattr("media_cli.image.client.OpenAI", lambda **kw: SimpleNamespace(images=FakeImages()))
    monkeypatch.setattr(
        "media_cli.image.client.requests.get",
        lambda url, timeout=180: SimpleNamespace(content=fake_png, raise_for_status=lambda: None),
    )

    ic = ImageClient(Settings())
    dest, url, used_prompt = ic.interactive_edit([str(src)], bbox=(100, 50, 500, 250), action="替换成花园")
    assert dest.is_file()
    assert url == "https://cdn.example/out.png"
    assert "<bbox>100 100 500 500</bbox>" in used_prompt
    assert captured["model"] == "ep-seedream"
