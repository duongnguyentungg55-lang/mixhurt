from scraper_engine.slow_mode import (
    MAX_PER_SESSION,
    SlowMode,
    batches,
    dedupe_by_hash,
    is_blocked_status,
    is_usable_image,
    looks_like_captcha,
    sha256_bytes,
)


def test_blocked_statuses():
    for code in (401, 403, 429, 503):
        assert is_blocked_status(code) is True
    assert is_blocked_status(200) is False
    assert is_blocked_status(404) is False


def test_captcha_detection():
    assert looks_like_captcha("Please verify you are human") is True
    assert looks_like_captcha("Normal page") is False


def test_image_min_size_and_type():
    assert is_usable_image(10_239, "image/jpeg") is False
    assert is_usable_image(10_240, "image/jpeg") is True
    assert is_usable_image(50_000, "text/html") is False
    assert is_usable_image(50_000, "") is True


def test_sha256_and_dedupe():
    digest = sha256_bytes(b"abc")
    assert len(digest) == 64
    items = [
        {"sha256": "x", "sku": "A"},
        {"sha256": "y", "sku": "B"},
        {"sha256": "x", "sku": "C"},
    ]
    assert [i["sku"] for i in dedupe_by_hash(items)] == ["A", "B"]


def test_batches_and_budget():
    assert [len(b) for b in batches(list(range(5)), 2)] == [2, 2, 1]
    sleeps: list[float] = []
    mode = SlowMode(sleep=sleeps.append, pause_every=2, pause_seconds=(1, 2))
    assert mode.budget_left(0) is True
    assert mode.budget_left(MAX_PER_SESSION - 1) is True
    assert mode.budget_left(MAX_PER_SESSION) is False
    assert mode.maybe_pause(2) is True
    assert mode.maybe_pause(3) is False
    assert len(sleeps) == 1