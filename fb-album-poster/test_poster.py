import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from poster import (  # noqa: E402
    AlbumValidationError,
    build_first_comment,
    build_plan,
    extract_hashtags,
    validate_album,
)

FILLER_JPEG = b"\xff\xd8\xff" + b"0" * 20_000


def _main_post() -> str:
    words = " ".join(["produkt"] * 90)
    return f"{words} 🧢 👟 🧦 #MixHurtWolka #WolkaKosowska #HurtB2B #odziezhurt"


def _manifest(tmp_path: Path, count: int = 2) -> dict:
    photos = []
    for index in range(1, count + 1):
        path = tmp_path / f"photo{index}.jpg"
        path.write_bytes(FILLER_JPEG)
        photos.append(
            {
                "sku": f"MHW-{index:04d}",
                "file": str(path),
                "caption": f"Zdjęcie {index}: produkt {index}. https://mixhurtwolka.shop/?produkt=MHW-{index:04d}",
            }
        )
    return {
        "album_title": "Nowa kolekcja",
        "main_post": _main_post(),
        "photos": photos,
    }


def test_build_first_comment_uppercase_sku_and_links():
    assert build_first_comment("mhw-1234", ["https://a.test", "https://b.test"]) == (
        "MHW-1234\nhttps://a.test\nhttps://b.test"
    )


def test_extract_hashtags_dedupes_lowercase():
    assert extract_hashtags("#MixHurtWolka #mixhurtwolka #HurtB2B") == [
        "#mixhurtwolka",
        "#hurtb2b",
    ]


def test_valid_album_builds_plan(tmp_path):
    album = _manifest(tmp_path)
    plan = build_plan(album)
    assert len(plan["photo_captions"]) == 2
    assert plan["first_comment"].startswith("MHW-0001\n")
    assert "https://mixhurtwolka.shop/?produkt=MHW-0001" in plan["first_comment"]
    assert plan["first_comment_delay_s"] == 45
    assert plan["live"] is False


def test_rejects_price_in_main(tmp_path):
    album = _manifest(tmp_path)
    album["main_post"] = album["main_post"] + " Cena 54,00 zł"
    errors = validate_album(album)
    assert any("PRICE" in error for error in errors)


def test_rejects_link_in_main(tmp_path):
    album = _manifest(tmp_path)
    album["main_post"] = album["main_post"] + " https://mixhurtwolka.shop"
    errors = validate_album(album)
    assert "MAIN_POST_LINK_FORBIDDEN" in errors


def test_rejects_missing_deep_link(tmp_path):
    album = _manifest(tmp_path)
    album["photos"][0]["caption"] = "bez linku"
    errors = validate_album(album)
    assert any("MISSING_DEEP_LINK" in error for error in errors)


def test_rejects_too_many_photos(tmp_path):
    album = _manifest(tmp_path, count=21)
    errors = validate_album(album)
    assert any("PHOTO_COUNT_INVALID" in error for error in errors)


def test_build_plan_raises_on_invalid(tmp_path):
    album = _manifest(tmp_path)
    album["photos"][0]["caption"] = "bez linku"
    try:
        build_plan(album)
    except AlbumValidationError as exc:
        assert any("MISSING_DEEP_LINK" in error for error in exc.errors)
    else:
        raise AssertionError("expected AlbumValidationError")


def test_cli_dry_run_writes_plan(tmp_path, capsys):
    from poster import main as cli_main

    manifest = _manifest(tmp_path)
    manifest_path = tmp_path / "manifest.json"
    manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
    out_path = tmp_path / "plan.json"

    exit_code = cli_main(["--manifest", str(manifest_path), "--out", str(out_path)])
    assert exit_code == 0
    plan = json.loads(out_path.read_text(encoding="utf-8"))
    assert plan["graph_version"] == "v26.0"
    assert plan["first_comment_delay_s"] == 45