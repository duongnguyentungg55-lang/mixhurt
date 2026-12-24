import sqlite3

import pytest

from scraper_engine.slow_image_reader import (
    BRAND_ACCENT,
    BRAND_FILL,
    MAX_JPG_BYTES,
    MIN_BYTES,
    ImageRejected,
    checkpoint_sqlite,
    inspect_image,
    prepare_image,
    sha256_bytes,
    sniff_image,
)


def test_sniff_magic():
    assert sniff_image(b"\xff\xd8\xff" + b"0" * 20) == "jpeg"
    assert sniff_image(b"\x89PNG\r\n\x1a\n" + b"0" * 20) == "png"
    assert sniff_image(b"<html>") is None


def test_reject_too_small():
    data = b"\xff\xd8\xff" + b"0" * (MIN_BYTES - 1 - 3)
    assert len(data) < MIN_BYTES
    info = inspect_image(data)
    assert info["ok"] is False
    assert info["reason"].startswith("IMAGE_TOO_SMALL")


def test_reject_non_image():
    info = inspect_image(b"<html><body>x</body></html>" + b"0" * 20_000)
    assert info["ok"] is False
    assert info["reason"] == "IMAGE_UNSUPPORTED_TYPE"


def test_reject_oversized_jpeg():
    info = inspect_image(b"\xff\xd8\xff" + b"0" * (MAX_JPG_BYTES + 1))
    assert info["ok"] is False
    assert info["reason"].startswith("IMAGE_TOO_LARGE")


def test_sha256_length():
    assert len(sha256_bytes(b"abc")) == 64


def test_prepare_image_writes_original_and_manifest(tmp_path):
    data = b"\xff\xd8\xff" + b"0" * 20_000
    entry = prepare_image(data, tmp_path, "MHW-001", convert=False)
    assert entry["kind"] == "jpeg"
    assert entry["original"].endswith(".jpg")
    assert (tmp_path / "MHW-001.jpg").read_bytes() == data
    manifest = (tmp_path / "manifest.jsonl").read_text(encoding="utf-8").strip()
    assert '"sha256"' in manifest


def test_prepare_image_rejects_bad_payload(tmp_path):
    with pytest.raises(ImageRejected):
        prepare_image(b"nope", tmp_path, "BAD", convert=False)


def test_checkpoint_sqlite_returns_int(tmp_path):
    db_path = tmp_path / "test.db"
    connection = sqlite3.connect(db_path)
    connection.execute("CREATE TABLE t (x INTEGER);")
    connection.execute("INSERT INTO t VALUES (1);")
    connection.commit()
    connection.close()

    assert checkpoint_sqlite(db_path) >= 0
    assert BRAND_FILL == "#181B20"
    assert BRAND_ACCENT == "#9CD400"