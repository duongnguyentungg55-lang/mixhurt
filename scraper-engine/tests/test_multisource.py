import json
import sqlite3
from pathlib import Path

import pytest
from unittest.mock import MagicMock

from scraper_engine import cli as cli_module
from scraper_engine import pipeline as pipeline_module
from scraper_engine.crawler import run_crawl
from scraper_engine.ingest import ingest_indexed
from scraper_engine.pipeline import (
    apply_blocked_checkpoint,
    load_checkpoint,
    process_images,
    reset_checkpoint,
    run_pipeline,
    source_is_paused,
)
from scraper_engine.slow_image_reader import checkpoint_sqlite
from scraper_engine.slow_mode import SlowMode
from scraper_engine.sku_cipher_decoder import (
    PROPOSED_STATUS,
    assert_public_safe,
    assert_storefront_safe,
)


class FakeResponse:
    def __init__(self, status_code: int = 200, text: str = "", content: bytes | None = None):
        self.status_code = status_code
        self.text = text
        self.content = content if content is not None else text.encode("utf-8")


class FakeSession:
    def __init__(self, mapping):
        self.mapping = mapping
        self.headers = {}
        self.calls: list[str] = []

    def get(self, url, **kwargs):
        self.calls.append(url)
        item = self.mapping.get(url)
        if item is None:
            return FakeResponse(404, "not found")
        if isinstance(item, Exception):
            raise item
        return item


def _html(host: str, *products: tuple[str, str]) -> str:
    blocks = []
    for index, (sku, price) in enumerate(products):
        blocks.append(
            f'<li class="item product product-item">'
            f'<a class="product-item-link" href="/p/{index}">Test {sku} Kod: {sku}</a>'
            f'<div class="price-box"><div data-price-amount="{price}"></div>'
            f'<span class="price">{price},00 zł</span></div>'
            f'<img class="product-image-photo" src="https://{host}/{index}.jpg">'
            f"</li>"
        )
    return "".join(blocks)


def _sources() -> dict:
    return {
        "sources": [
            {"id": "wc", "name": "wolka-centrum.eu", "domain": "wolka-centrum.eu", "crawl_url": "https://wc.example/nowosci.html", "tier": "T2_HTML"},
            {"id": "hw", "name": "hurtowniawolka.com", "domain": "hurtowniawolka.com", "crawl_url": "https://hw.example/nowosci.html", "tier": "T2_HTML"},
            {"id": "ik", "name": "ikonka.eu", "domain": "ikonka.eu", "crawl_url": "https://ik.example/nowosci.html", "tier": "T2_HTML"},
        ],
        "blacklist_domains": ["blocked.example"],
    }


def _mapping(wc_products, hw_products, ik_products=()):
    return {
        "https://wc.example/nowosci.html": FakeResponse(200, _html("wc.example", *wc_products)),
        "https://hw.example/nowosci.html": FakeResponse(200, _html("hw.example", *hw_products)),
        "https://ik.example/nowosci.html": FakeResponse(200, _html("ik.example", *ik_products)),
    }


def _write_jsonl(path: Path, rows) -> None:
    path.write_text("".join(json.dumps(row) + "\n" for row in rows), encoding="utf-8")


# ---------------------------------------------------------------------------
# multi-source crawl budget + per-source index
# ---------------------------------------------------------------------------

def test_run_crawl_multi_source_budget_and_index(tmp_path):
    sources = _sources()
    session = FakeSession(
        _mapping(
            [("AAA111", "10.00"), ("BBB222", "20.00")],
            [("CCC333", "30.00"), ("DDD444", "40.00")],
            [("EEE555", "50.00"), ("FFF666", "60.00")],
        )
    )
    out = tmp_path / "offers.jsonl"
    meta = tmp_path / "meta.json"
    index = tmp_path / "index.json"

    rc = run_crawl(
        sources,
        source_ids=["wc", "hw", "ik"],
        output=out,
        meta_path=meta,
        max_items=4,
        per_source_max=2,
        index_path=index,
        session=session,
        slow=SlowMode(sleep=lambda seconds: None),
    )

    assert rc == 0
    offers = [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines() if line.strip()]
    assert [item["sku"] for item in offers] == ["AAA111", "BBB222", "CCC333", "DDD444"]
    data = json.loads(index.read_text(encoding="utf-8"))
    by_id = {entry["id"]: entry for entry in data["sources"]}
    assert list(by_id) == ["wc", "hw"]  # third source not reached: budget exhausted
    assert by_id["wc"]["skus"] == ["AAA111", "BBB222"]
    assert by_id["hw"]["skus"] == ["CCC333", "DDD444"]
    assert by_id["wc"]["total_source_items"] == 2
    assert json.loads(meta.read_text(encoding="utf-8"))["emitted"] == 4


def test_run_crawl_per_source_cap(tmp_path):
    sources = _sources()
    session = FakeSession(
        _mapping(
            [("AAA111", "10.00"), ("BBB222", "20.00"), ("CCC333", "30.00")],
            [("DDD444", "40.00"), ("EEE555", "50.00"), ("FFF666", "60.00")],
        )
    )
    out = tmp_path / "offers.jsonl"
    index = tmp_path / "index.json"
    rc = run_crawl(
        sources,
        source_ids=["wc", "hw"],
        output=out,
        meta_path=tmp_path / "meta.json",
        max_items=100,
        per_source_max=1,
        index_path=index,
        session=session,
        slow=SlowMode(sleep=lambda seconds: None),
    )
    assert rc == 0
    offers = [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines()]
    assert len(offers) == 2
    data = json.loads(index.read_text(encoding="utf-8"))
    assert {entry["id"]: entry["skus"] for entry in data["sources"]} == {
        "wc": ["AAA111"],
        "hw": ["DDD444"],
    }


# ---------------------------------------------------------------------------
# ingest per source (fixes --source attribution)
# ---------------------------------------------------------------------------

def _index_and_offers(tmp_path):
    offers = tmp_path / "offers.jsonl"
    index = tmp_path / "index.json"
    _write_jsonl(
        offers,
        [{"sku": "AAA111"}, {"sku": "BBB222"}, {"sku": "CCC333"}],
    )
    index.write_text(
        json.dumps(
            {
                "sources": [
                    {
                        "id": "wc",
                        "source_code": "wc",
                        "source_domain": "wolka-centrum.eu",
                        "source_name": "wolka-centrum.eu",
                        "total_source_items": 99,
                        "skus": ["AAA111", "BBB222"],
                    },
                    {
                        "id": "hw",
                        "source_code": "hw",
                        "source_domain": "hurtowniawolka.com",
                        "source_name": "hurtowniawolka.com",
                        "total_source_items": 77,
                        "skus": ["CCC333"],
                    },
                ]
            }
        ),
        encoding="utf-8",
    )
    return offers, index


def test_ingest_indexed_posts_each_source_with_its_own_metadata(tmp_path):
    offers, index = _index_and_offers(tmp_path)
    session = MagicMock()
    response = MagicMock(status_code=200)
    response.json.return_value = {"ok": True}
    session.post.return_value = response

    result = ingest_indexed(
        session, "https://example.com/ingest", "key", str(offers), index
    )

    assert result["total"] == 3
    assert result["per_source"] == {"wc": 2, "hw": 1}
    assert session.post.call_count == 2
    first = session.post.call_args_list[0].kwargs["json"]
    second = session.post.call_args_list[1].kwargs["json"]
    assert first["sourceCode"] == "wc"
    assert first["sourceDomain"] == "wolka-centrum.eu"
    assert first["total_source_items"] == 99
    assert [item["sku"] for item in first["items"]] == ["AAA111", "BBB222"]
    assert second["sourceCode"] == "hw"
    assert second["sourceDomain"] == "hurtowniawolka.com"
    assert second["total_source_items"] == 77
    assert [item["sku"] for item in second["items"]] == ["CCC333"]


def test_ingest_indexed_filters_by_source(tmp_path):
    offers, index = _index_and_offers(tmp_path)
    session = MagicMock()
    response = MagicMock(status_code=200)
    response.json.return_value = {"ok": True}
    session.post.return_value = response

    result = ingest_indexed(
        session,
        "https://example.com/ingest",
        "key",
        str(offers),
        index,
        source_ids=["hw"],
    )

    assert result["total"] == 1
    assert result["per_source"] == {"hw": 1}
    assert session.post.call_count == 1
    assert session.post.call_args.kwargs["json"]["sourceCode"] == "hw"


def test_cli_ingest_source_filter(tmp_path, monkeypatch):
    offers, index = _index_and_offers(tmp_path)
    session = MagicMock()
    response = MagicMock(status_code=200)
    response.json.return_value = {"ok": True}
    session.post.return_value = response
    monkeypatch.setattr(cli_module.requests, "Session", lambda: session)
    monkeypatch.setenv("SCRAPER_INGEST_URL", "https://example.com/ingest")
    monkeypatch.setenv("SCRAPER_INGEST_API_KEY", "key")

    rc = cli_module.main(
        [
            "--mode",
            "ingest",
            "--input",
            str(offers),
            "--index",
            str(index),
            "--source",
            "hw",
        ]
    )

    assert rc == 0
    assert session.post.call_count == 1
    assert session.post.call_args.kwargs["json"]["sourceCode"] == "hw"


def test_cli_ingest_without_source_uses_all_index_entries(tmp_path, monkeypatch):
    offers, index = _index_and_offers(tmp_path)
    session = MagicMock()
    response = MagicMock(status_code=200)
    response.json.return_value = {"ok": True}
    session.post.return_value = response
    monkeypatch.setattr(cli_module.requests, "Session", lambda: session)
    monkeypatch.setenv("SCRAPER_INGEST_URL", "https://example.com/ingest")
    monkeypatch.setenv("SCRAPER_INGEST_API_KEY", "key")

    rc = cli_module.main(
        ["--mode", "ingest", "--input", str(offers), "--index", str(index)]
    )

    assert rc == 0
    assert session.post.call_count == 2


# ---------------------------------------------------------------------------
# paused_antibot checkpoint
# ---------------------------------------------------------------------------

def test_apply_blocked_checkpoint_pauses_only_zero_emit_sources(tmp_path):
    meta = {
        "sources": [
            {"id": "wc", "blocked": True, "blocked_reason": "BLOCKED_HTTP_403", "emitted": 0, "found": 10},
            {"id": "hw", "blocked": True, "blocked_reason": "BLOCKED_HTTP_429", "emitted": 5, "found": 20},
        ]
    }
    path = tmp_path / "paused_antibot.json"

    paused = apply_blocked_checkpoint(meta, path)

    assert paused == ["wc"]
    data = json.loads(path.read_text(encoding="utf-8"))
    assert data["sources"]["wc"]["flag"] == "paused_antibot"
    assert data["sources"]["wc"]["reason"] == "BLOCKED_HTTP_403"
    assert "cooldown_until" in data["sources"]["wc"]
    checkpoint = json.loads(path.read_text(encoding="utf-8"))
    assert source_is_paused(checkpoint, "wc") is True
    assert source_is_paused(checkpoint, "hw") is False


def test_reset_checkpoint_clears_pause(tmp_path):
    path = tmp_path / "paused_antibot.json"
    path.write_text(
        json.dumps({"sources": {"wc": {"flag": "paused_antibot", "cooldown_until": "2999-01-01T00:00:00+00:00"}}}),
        encoding="utf-8",
    )
    assert source_is_paused(load_checkpoint(path), "wc") is True
    reset_checkpoint(path)
    assert not path.exists()


# ---------------------------------------------------------------------------
# pipeline wiring: proposals (internal) + images (slow reader) + checkpoint
# ---------------------------------------------------------------------------

def test_pipeline_proposals_are_internal_and_never_merged(tmp_path):
    sources = _sources()
    session = FakeSession(
        _mapping(
            [("AAA111", "10.00"), ("81C-4DG", "25.00")],
            [("BBB222", "30.00"), ("CCC333", "40.00")],
        )
    )
    out = tmp_path / "offers.jsonl"
    meta = tmp_path / "meta.json"
    index = tmp_path / "index.json"
    proposals = tmp_path / "cipher_proposals.jsonl"
    checkpoint = tmp_path / "paused_antibot.json"

    rc = run_pipeline(
        sources,
        source="all",
        output=out,
        meta_path=meta,
        index_path=index,
        checkpoint_path=checkpoint,
        proposals_path=proposals,
        max_items=4,
        per_source_max=2,
        images_limit=0,
        do_images=False,
        skip_ingest=True,
        session=session,
        slow=SlowMode(sleep=lambda seconds: None),
    )

    assert rc == 0
    offers_before = out.read_text(encoding="utf-8")
    assert '"hala"' not in offers_before  # proposals not merged into the crawl output
    assert proposals.exists()
    rows = [json.loads(line) for line in proposals.read_text(encoding="utf-8").splitlines() if line.strip()]
    target = [row for row in rows if row["sku"] == "81C-4DG"]
    assert target, "expected a proposal for the reverse-text SKU"
    assert target[0]["hala"] == "GD4"
    assert target[0]["boks"] == "C18"
    assert target[0]["method"] == "reverse_text"
    assert target[0]["status"] == PROPOSED_STATUS
    assert target[0]["auto_apply"] is False
    assert target[0]["auto_publish"] is False


def test_pipeline_skips_paused_source(tmp_path):
    sources = _sources()
    checkpoint_path = tmp_path / "paused_antibot.json"
    checkpoint_path.write_text(
        json.dumps(
            {
                "sources": {
                    "wc": {
                        "flag": "paused_antibot",
                        "reason": "BLOCKED_HTTP_403",
                        "cooldown_until": "2999-01-01T00:00:00+00:00",
                    }
                }
            }
        ),
        encoding="utf-8",
    )
    session = FakeSession(
        _mapping(
            [("AAA111", "10.00")],
            [("BBB222", "20.00")],
            [("CCC333", "30.00")],
        )
    )
    # wc must not even be requested when paused
    session.mapping["https://wc.example/nowosci.html"] = FakeResponse(403, "forbidden")

    rc = run_pipeline(
        sources,
        source="all",
        output=tmp_path / "offers.jsonl",
        meta_path=tmp_path / "meta.json",
        index_path=tmp_path / "index.json",
        checkpoint_path=checkpoint_path,
        proposals_path=tmp_path / "proposals.jsonl",
        max_items=10,
        per_source_max=5,
        images_limit=0,
        do_images=False,
        skip_ingest=True,
        session=session,
        slow=SlowMode(sleep=lambda seconds: None),
    )

    assert rc == 0
    assert not any("wc.example" in call for call in session.calls)
    offers = [json.loads(line) for line in (tmp_path / "offers.jsonl").read_text(encoding="utf-8").splitlines()]
    assert all(item["sku"] in {"BBB222", "CCC333"} for item in offers)


def test_pipeline_images_use_slow_image_reader_and_checkpoint(tmp_path):
    sources = _sources()
    jpeg = b"\xff\xd8\xff" + b"0" * 20_000
    session = FakeSession(
        _mapping(
            [("AAA111", "10.00"), ("BBB222", "20.00")],
            [("CCC333", "30.00")],
        )
    )
    session.mapping["https://wc.example/0.jpg"] = FakeResponse(200, content=jpeg)
    db_path = tmp_path / "pipeline.db"
    connection = sqlite3.connect(db_path)
    connection.execute("CREATE TABLE t (x INTEGER);")
    connection.commit()
    connection.close()

    rc = run_pipeline(
        sources,
        source="all",
        output=tmp_path / "offers.jsonl",
        meta_path=tmp_path / "meta.json",
        index_path=tmp_path / "index.json",
        checkpoint_path=tmp_path / "paused_antibot.json",
        proposals_path=tmp_path / "proposals.jsonl",
        max_items=2,
        per_source_max=2,
        images_dir=tmp_path / "images",
        images_limit=1,
        checkpoint_db=db_path,
        skip_ingest=True,
        session=session,
        slow=SlowMode(sleep=lambda seconds: None),
    )

    assert rc == 0
    assert (tmp_path / "images" / "manifest.jsonl").exists()
    assert checkpoint_sqlite(db_path) >= 0


def test_process_images_rejects_small_payload(tmp_path):
    jpeg = b"\xff\xd8\xff" + b"0" * 20_000
    session = FakeSession(
        {
            "https://img.example.com/big.jpg": FakeResponse(200, content=jpeg),
            "https://img.example.com/small.jpg": FakeResponse(200, content=b"tiny"),
        }
    )
    items = [
        {"sku": "BIG", "image_url": "https://img.example.com/big.jpg", "image_urls": []},
        {"sku": "SMALL", "image_url": "https://img.example.com/small.jpg", "image_urls": []},
    ]
    stats = process_images(items, tmp_path / "images", limit=10, session=session)
    assert stats["processed"] == 1
    assert stats["rejected"] == 1
    assert (tmp_path / "images" / "manifest.jsonl").exists()


# ---------------------------------------------------------------------------
# strict storefront guard
# ---------------------------------------------------------------------------

def test_storefront_guard_rejects_internal_fields_and_blacklisted_urls():
    with pytest.raises(ValueError):
        assert_storefront_safe({"sku": "A", "hala": "GD4", "boks": "C18"})
    with pytest.raises(ValueError):
        assert_storefront_safe({"sku": "A", "source_url": "https://wolka-centrum.eu/x"})
    assert_public_safe(
        {"sku": "A", "source_url": "https://ok.example/x"},
        allow_url_domains=True,
    )


# ---------------------------------------------------------------------------
# CLI pipeline wiring
# ---------------------------------------------------------------------------

def test_cli_pipeline_skip_ingest_and_outputs(tmp_path, monkeypatch):
    sources = _sources()
    session = FakeSession(
        _mapping(
            [("AAA111", "10.00"), ("81C-4DG", "25.00")],
            [("BBB222", "20.00")],
        )
    )
    monkeypatch.setattr(pipeline_module.requests, "Session", lambda: session)
    monkeypatch.delenv("SCRAPER_INGEST_URL", raising=False)
    monkeypatch.delenv("SCRAPER_INGEST_API_KEY", raising=False)
    sources_path = tmp_path / "sources.json"
    sources_path.write_text(json.dumps(sources), encoding="utf-8")

    rc = cli_module.main(
        [
            "--mode",
            "pipeline",
            "--source",
            "all",
            "--sources",
            str(sources_path),
            "--max-items",
            "2",
            "--per-source-max",
            "2",
            "--output",
            str(tmp_path / "offers.jsonl"),
            "--meta",
            str(tmp_path / "meta.json"),
            "--index",
            str(tmp_path / "index.json"),
            "--checkpoint",
            str(tmp_path / "paused_antibot.json"),
            "--proposals",
            str(tmp_path / "proposals.jsonl"),
            "--images-limit",
            "0",
            "--skip-ingest",
        ]
    )

    assert rc == 0
    assert (tmp_path / "offers.jsonl").exists()
    assert (tmp_path / "index.json").exists()
    assert (tmp_path / "proposals.jsonl").exists()
    checkpoint = json.loads((tmp_path / "paused_antibot.json").read_text(encoding="utf-8"))
    assert "wc" not in checkpoint.get("sources", {})


def test_circuit_breaker_opens_after_5_consecutive_blocks_and_resets_on_success(tmp_path):
    path = tmp_path / "paused_antibot.json"
    blocked_meta = {
        "sources": [
            {"id": "wc", "blocked": True, "blocked_reason": "BLOCKED_HTTP_503", "emitted": 0, "found": 0}
        ]
    }
    for attempt in range(1, 5):
        apply_blocked_checkpoint(blocked_meta, path)
        entry = load_checkpoint(path)["sources"]["wc"]
        assert entry["consecutive_errors"] == attempt
        assert entry["circuit_breaker_open"] is False

    apply_blocked_checkpoint(blocked_meta, path)
    entry = load_checkpoint(path)["sources"]["wc"]
    assert entry["consecutive_errors"] == 5
    assert entry["circuit_breaker_open"] is True

    ok_meta = {"sources": [{"id": "wc", "blocked": False, "blocked_reason": None, "emitted": 3, "found": 3}]}
    apply_blocked_checkpoint(ok_meta, path)
    assert "wc" not in load_checkpoint(path)["sources"]


def test_sync_checkpoints_to_worker_posts_to_checkpoint_endpoint():
    session = MagicMock()
    session.post.return_value = MagicMock(status_code=200)
    checkpoint = {"sources": {"wc": {"flag": "paused_antibot", "last_sku": "ABC", "last_page": 2}}}

    res = pipeline_module.sync_checkpoints_to_worker(
        checkpoint,
        "https://mixhurtwolka.shop/api/admin/scraper/ingest",
        "secret-key",
        session=session,
    )

    assert res == {"ok": True, "synced": 1, "failed": 0}
    call_url = session.post.call_args.args[0]
    assert call_url == "https://mixhurtwolka.shop/api/admin/scraper/checkpoint/wc"
    assert session.post.call_args.kwargs["json"] == {
        "last_sku": "ABC",
        "last_page": 2,
        "paused_antibot": 1,
    }


def test_process_images_sends_referer_and_cookie(tmp_path):
    captured = {}

    class HeaderSession:
        def get(self, url, **kwargs):
            captured["headers"] = kwargs.get("headers") or {}
            return FakeResponse(200, content=b"\xff\xd8\xff" + b"1" * 12_000)

    items = [
        {
            "sku": "REF1",
            "source_url": "https://src.example/p/1",
            "image_url": "https://cdn.example/img.jpg",
        }
    ]
    stats = process_images(
        items, tmp_path / "imgs", limit=1, session=HeaderSession(), cookie_header="sid=abc"
    )
    assert stats["processed"] == 1
    assert captured["headers"]["Referer"] == "https://src.example/p/1"
    assert captured["headers"]["Cookie"] == "sid=abc"


def test_process_images_uploads_and_sanitizes_supplier_urls(tmp_path):
    jpeg = b"\xff\xd8\xff" + b"2" * 15_000
    posted: list[dict] = []

    class UploadSession:
        def get(self, url, **kwargs):
            if "fail" in url:
                return FakeResponse(404, content=b"")
            return FakeResponse(200, content=jpeg)

        def post(self, url, **kwargs):
            posted.append({"url": url, "json": kwargs.get("json"), "headers": kwargs.get("headers")})
            resp = MagicMock(status_code=201)
            resp.json.return_value = {"id": "r2_test123", "url": "/api/media/r2_test123"}
            resp.raise_for_status = MagicMock()
            return resp

    items = [
        {
            "sku": "EH-1",
            "image_url": "https://ehurtwolka.pl/img/a.jpg",
            "image_urls": ["https://ehurtwolka.pl/img/a.jpg"],
            "description": "Cena ze źródła: 10.00 zł. Źródło: https://ehurtwolka.pl/p/1",
        },
        {
            "sku": "EH-2",
            "image_url": "https://ehurtwolka.pl/img/dup.jpg",
            "image_urls": ["https://ehurtwolka.pl/img/dup.jpg"],
            "description": "Cena hurtowa: 12.00 zł.",
        },
        {
            "sku": "EH-3",
            "image_url": "https://ehurtwolka.pl/img/fail.jpg",
            "image_urls": ["https://ehurtwolka.pl/img/fail.jpg"],
            "description": "Cena hurtowa: 15.00 zł.",
        },
    ]

    stats = process_images(
        items,
        tmp_path / "imgs",
        limit=10,
        session=UploadSession(),
        upload_media_url="https://mixhurtwolka.shop/api/admin/media",
        api_key="k123",
    )
    assert stats["processed"] == 2
    assert stats["rejected"] == 1
    assert stats["uploaded"] == 1  # duplicate SHA-256 uploaded once
    assert len(posted) == 1
    assert posted[0]["headers"]["X-API-Key"] == "k123"

    cleaned, cstats = pipeline_module.sanitize_items_for_clean_ingest(
        items,
        uploaded_by_url=stats["uploaded_by_url"],
        strip_unhosted_images=True,
    )
    assert cstats["rewritten_items"] == 2
    assert cstats["stripped_images"] == 1
    assert cstats["scrubbed_descriptions"] == 1
    assert cleaned[0]["image_url"] == "/api/media/r2_test123"
    assert "ehurtwolka.pl" not in cleaned[0]["description"]
    assert cleaned[1]["image_url"] == "/api/media/r2_test123"
    assert cleaned[2]["image_url"] == ""
    assert cleaned[2]["image_urls"] == []


def test_apply_blocked_checkpoint_ignores_non_antibot_reasons(tmp_path):
    path = tmp_path / "paused_antibot.json"
    meta = {
        "sources": [
            {"id": "w24", "blocked": True, "blocked_reason": "NO_PARSER:UNKNOWN_TIER", "emitted": 0, "found": 0},
            {"id": "wc", "blocked": True, "blocked_reason": "BLOCKED_HTTP_403", "emitted": 0, "found": 0},
        ]
    }
    paused = apply_blocked_checkpoint(meta, path)
    assert paused == ["wc"]