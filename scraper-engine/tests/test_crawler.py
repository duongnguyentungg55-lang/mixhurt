import json
from decimal import Decimal
from pathlib import Path
from unittest.mock import MagicMock

import pytest

from scraper_engine import cli as cli_module
from scraper_engine import crawler as cr
from scraper_engine.crawler import (
    build_offer,
    crawl_source,
    dedupe_by_sku,
    is_junk_sku,
    parse_price,
    parse_wolka_centrum,
    run_crawl,
)
from scraper_engine.ingest import ingest_batch
from scraper_engine.slow_mode import SlowMode

FIXTURE = Path(__file__).parent / "fixtures" / "wc_nowosci_sample.html"
BASE = "https://wolka-centrum.eu/nowosci.html"

WC_SOURCE = {
    "id": "wc",
    "name": "wolka-centrum.eu",
    "domain": "wolka-centrum.eu/nowosci.html",
    "crawl_url": "https://wolka-centrum.eu/nowosci.html",
    "tier": "T2_HTML",
}


class FakeResponse:
    def __init__(self, status_code: int = 200, text: str = ""):
        self.status_code = status_code
        self.text = text
        self.content = text.encode("utf-8")


class FakeSession:
    def __init__(self, response):
        self.response = response
        self.headers = {}
        self.calls: list[str] = []

    def get(self, url, **kwargs):
        self.calls.append(url)
        if isinstance(self.response, Exception):
            raise self.response
        return self.response


def _html() -> str:
    return FIXTURE.read_text(encoding="utf-8")


def _products() -> dict[str, object]:
    return {p.sku: p for p in parse_wolka_centrum(_html(), BASE)}


def _offer(raw) -> dict:
    return build_offer(
        raw,
        source_code="wc",
        source_domain="wolka-centrum.eu",
        source_name="wolka-centrum.eu",
    )


def test_parse_wolka_centrum_extracts_fields():
    products = _products()
    # Item without "Kod:" is skipped by the parser.
    assert set(products) == {"X26QGI35", "ABC123", "261226-12", "SP500"}

    first = products["X26QGI35"]
    assert first.name == "Kozaki na szpilce (36-41/12P)"
    assert first.price == Decimal("83.00")
    assert first.image_urls
    assert first.image_urls[0].startswith("https://wolka-centrum.eu/media/catalog/product/")
    assert first.is_new is True
    assert first.source_url.endswith("/nowosci/kozaki-na-szpilce-20261026t-3.html")

    assert products["ABC123"].price == Decimal("149.99")
    assert products["SP500"].is_out_of_stock is True


def test_parse_skips_block_without_sku_code():
    blocks = cr.PRODUCT_BLOCK_RE.findall(_html())
    assert len(blocks) == 5  # 4 with Kod, 1 without
    assert len(parse_wolka_centrum(_html(), BASE)) == 4


@pytest.mark.parametrize(
    "raw,expected",
    [
        ("83", Decimal("83.00")),
        ("83,00 zł", Decimal("83.00")),
        ("149.99", Decimal("149.99")),
        ("1 234,56 zł", Decimal("1234.56")),
        ("1.234", Decimal("1234.00")),
        ("0", None),
        ("abc", None),
        ("", None),
        (None, None),
    ],
)
def test_parse_price_formats(raw, expected):
    assert parse_price(raw) == expected


def test_is_junk_sku_rejects_date_codes_and_short_tokens():
    assert is_junk_sku("261226-12") is True
    assert is_junk_sku("AB1") is True
    assert is_junk_sku("") is True
    assert is_junk_sku("0") is True
    assert is_junk_sku("ABC123") is False
    assert is_junk_sku("SP500") is False


def test_build_offer_keeps_source_price_and_invariants():
    offer = _offer(_products()["X26QGI35"])
    assert offer["pack_price"] == 83.00
    assert offer["supplier_unit_netto"] == offer["sell_netto_pln"] == 83.00
    assert offer["markup_percent"] == 0
    assert offer["price_rounding"] == 0
    assert offer["pack_size"] == 1
    assert offer["stock_status"] == "in_stock"
    assert "Nowy" in offer["description"]
    assert offer["image_url"] == offer["image_urls"][0]
    assert offer["category"] == "Ogólne"


def test_build_offer_rejects_junk_sku_and_missing_price():
    assert build_offer(
        _products()["261226-12"],
        source_code="wc",
        source_domain="wolka-centrum.eu",
        source_name="wolka-centrum.eu",
    ) is None

    class NoPrice:
        sku = "ABC999"
        name = "Test"
        price = None
        source_url = BASE
        image_urls = []
        is_new = False
        is_out_of_stock = False
        location_note = None

    assert build_offer(
        NoPrice(),  # type: ignore[arg-type]
        source_code="wc",
        source_domain="wolka-centrum.eu",
        source_name="wolka-centrum.eu",
    ) is None


def test_build_offer_resolves_location_when_present():
    offer = _offer(_products()["ABC123"])
    assert offer["hala"] == "Chợ đêm"
    assert offer["booth"] == "A12"


def test_dedupe_by_sku_keeps_first():
    items = [{"sku": "abc123", "n": 1}, {"sku": "ABC123", "n": 2}, {"sku": "XYZ", "n": 3}]
    out, duplicates = dedupe_by_sku(items)
    assert len(out) == 2
    assert duplicates == 1
    assert out[0]["n"] == 1


def test_crawl_source_caps_at_max_items():
    session = FakeSession(FakeResponse(200, _html()))
    result = crawl_source(
        session, WC_SOURCE, max_items=2, slow=SlowMode(sleep=lambda s: None)
    )
    assert result.blocked is None
    assert result.found == 4
    assert result.emitted == 2
    assert [item["sku"] for item in result.items] == ["X26QGI35", "ABC123"]


@pytest.mark.parametrize(
    "response,expected",
    [
        (FakeResponse(403, "forbidden"), "BLOCKED_HTTP_403"),
        (FakeResponse(429, "slow down"), "BLOCKED_HTTP_429"),
        (FakeResponse(503, "unavailable"), "BLOCKED_HTTP_503"),
        (FakeResponse(200, "<html><title>Are you human?</title></html>"), "BLOCKED_CAPTCHA"),
    ],
)
def test_crawl_source_stops_safely_on_anti_bot(response, expected):
    result = crawl_source(
        FakeSession(response), WC_SOURCE, max_items=10, slow=SlowMode(sleep=lambda s: None)
    )
    assert result.blocked == expected
    assert result.items == []


def test_crawl_source_request_error_is_not_fatal():
    import requests

    session = FakeSession(requests.RequestException("boom"))
    result = crawl_source(
        session, WC_SOURCE, max_items=10, slow=SlowMode(sleep=lambda s: None)
    )
    assert result.blocked is not None
    assert result.blocked.startswith("REQUEST_ERROR")
    assert result.items == []


def test_run_crawl_writes_valid_jsonl_and_meta(tmp_path):
    session = FakeSession(FakeResponse(200, _html()))
    out = tmp_path / "offers.jsonl"
    meta = tmp_path / "crawler_meta.json"
    rc = run_crawl(
        {"sources": [WC_SOURCE], "blacklist_domains": ["wolka-centrum.eu", "media.example"]},
        source_ids=["wc"],
        output=out,
        meta_path=meta,
        max_items=50,
        session=session,
        slow=SlowMode(sleep=lambda s: None),
    )
    assert rc == 0
    lines = [json.loads(line) for line in out.read_text(encoding="utf-8").splitlines() if line.strip()]
    assert [item["sku"] for item in lines] == ["X26QGI35", "ABC123", "SP500"]
    assert all(item["markup_percent"] == 0 for item in lines)
    assert all(item["price_rounding"] == 0 for item in lines)
    assert all(round(item["pack_price"], 2) == item["pack_price"] for item in lines)
    assert all(item["pack_price"] == item["supplier_unit_netto"] == item["sell_netto_pln"] for item in lines)
    meta_data = json.loads(meta.read_text(encoding="utf-8"))
    assert meta_data["blocked"] is False
    assert meta_data["emitted"] == 3
    assert meta_data["skipped"] == 1
    assert meta_data["sources"][0]["found"] == 4
    assert meta_data["sources"][0]["skipped_junk_sku"] == 1
    assert all("priority" in item and "badge" in item for item in lines)


def test_run_crawl_blocked_writes_empty_offers(tmp_path):
    session = FakeSession(FakeResponse(403, "forbidden"))
    out = tmp_path / "offers.jsonl"
    meta = tmp_path / "crawler_meta.json"
    rc = run_crawl(
        {"sources": [WC_SOURCE], "blacklist_domains": []},
        source_ids=["wc"],
        output=out,
        meta_path=meta,
        max_items=50,
        session=session,
        slow=SlowMode(sleep=lambda s: None),
    )
    assert rc == 0
    assert out.exists()
    assert out.read_text(encoding="utf-8") == ""
    meta_data = json.loads(meta.read_text(encoding="utf-8"))
    assert meta_data["blocked"] is True
    assert meta_data["blocked_sources"] == ["wc"]
    assert meta_data["emitted"] == 0


def test_cli_crawl_writes_jsonl_with_schema(tmp_path, monkeypatch):
    monkeypatch.setattr(cli_module, "SlowMode", lambda: SlowMode(sleep=lambda s: None))
    monkeypatch.setattr(
        cr.requests, "Session", lambda: FakeSession(FakeResponse(200, _html()))
    )
    out = tmp_path / "out" / "offers.jsonl"
    meta = tmp_path / "out" / "crawler_meta.json"
    rc = cli_module.main(
        [
            "--mode",
            "crawl",
            "--source",
            "wc",
            "--output",
            str(out),
            "--meta",
            str(meta),
            "--max-items",
            "50",
        ]
    )
    assert rc == 0
    assert out.exists()
    first = json.loads(out.read_text(encoding="utf-8").splitlines()[0])
    for key in (
        "sku",
        "name",
        "category",
        "pack_size",
        "pack_price",
        "supplier_unit_netto",
        "sell_netto_pln",
        "image_url",
        "image_urls",
        "description",
        "stock_status",
        "source_url",
    ):
        assert key in first
    assert json.loads(meta.read_text(encoding="utf-8"))["emitted"] == 3


def test_ingest_batch_sends_source_metadata():
    session = MagicMock()
    response = MagicMock(status_code=200)
    response.json.return_value = {"ok": True, "count": 1}
    session.post.return_value = response

    result = ingest_batch(
        session,
        "https://example.com/ingest",
        "test-key",
        [{"sku": "A"}],
        source_code="wc",
        source_domain="wolka-centrum.eu",
        source_name="wolka-centrum.eu",
        total_source_items=52,
    )
    assert result == {"ok": True, "count": 1}
    body = session.post.call_args.kwargs["json"]
    assert body["sourceCode"] == "wc"
    assert body["sourceDomain"] == "wolka-centrum.eu"
    assert body["sourceName"] == "wolka-centrum.eu"
    assert body["total_source_items"] == 52
    assert body["items"] == [{"sku": "A"}]
    assert session.post.call_args.kwargs["headers"]["X-API-Key"] == "test-key"


def test_ingest_file_batches_at_32():
    session = MagicMock()
    response = MagicMock(status_code=200)
    response.json.return_value = {"ok": True}
    session.post.return_value = response

    items = [{"sku": f"S{i}"} for i in range(70)]
    path = Path("offers_test.jsonl")
    try:
        path.write_text("".join(json.dumps(i) + "\n" for i in items), encoding="utf-8")
        from scraper_engine.ingest import ingest_file

        ingest_file(session, "https://example.com/ingest", "k", str(path))
    finally:
        path.unlink(missing_ok=True)

    assert session.post.call_count == 3
    assert len(session.post.call_args_list[0].kwargs["json"]["items"]) == 32
    assert len(session.post.call_args_list[1].kwargs["json"]["items"]) == 32
    assert len(session.post.call_args_list[2].kwargs["json"]["items"]) == 6
