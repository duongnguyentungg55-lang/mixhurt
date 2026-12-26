import json
from decimal import Decimal
from pathlib import Path

from scraper_engine.crawler import (
    build_offer,
    crawl_source,
    parse_eh,
    parse_hw,
    parse_ikonka,
    parse_wh,
    parse_wht,
    parse_wk,
    parse_xml_feed,
)
from scraper_engine.slow_mode import SlowMode

FIXTURES = Path(__file__).parent / "fixtures"
BASE = "https://example.test/"


class FakeResponse:
    def __init__(self, status_code: int = 200, text: str = ""):
        self.status_code = status_code
        self.text = text
        self.content = text.encode("utf-8")


class FakeSession:
    def __init__(self, response: FakeResponse):
        self.response = response
        self.headers = {}

    def get(self, url, **kwargs):
        return self.response


def _fixture(name: str) -> str:
    return (FIXTURES / name).read_text(encoding="utf-8")


def _offer(raw, source_id: str = "hw"):
    return build_offer(
        raw,
        source_code=source_id,
        source_domain="example.test",
        source_name="example.test",
    )


def test_parse_hw_extracts_sku_pack_price_and_image():
    products = parse_hw(_fixture("hw.html"), BASE)
    assert len(products) == 1
    product = products[0]
    assert product.sku == "HW-8375572"
    assert product.price == Decimal("12.20")
    assert product.pack_size == 12
    assert product.price_basis == "per_pack"
    assert product.image_urls and product.image_urls[0].startswith("https://hurtowniawolka.com/")

    offer = _offer(product)
    assert offer["pack_size"] == 12
    assert offer["pack_price"] == 12.20
    assert offer["priority"] == 2


def test_parse_wh_extracts_detail_sku_and_pack():
    products = parse_wh(_fixture("wh.html"), BASE)
    assert len(products) == 1
    product = products[0]
    assert product.sku == "WH-513251"
    assert product.price == Decimal("36.00")
    assert product.pack_size == 8
    assert product.image_urls and product.image_urls[0].startswith("https://example.test/Uploads/")


def test_parse_wht_extracts_kod_sku_and_price():
    products = parse_wht(_fixture("wht.html"), BASE)
    assert len(products) == 1
    product = products[0]
    assert product.sku == "WH-101150"
    assert product.price == Decimal("54.00")
    assert product.image_urls and product.image_urls[0].startswith("https://wolkahurtownia.pl/")


def test_parse_wk_extracts_sku_pack_name_and_image():
    products = parse_wk(_fixture("wk.html"), BASE)
    assert len(products) == 1
    product = products[0]
    assert product.sku == "210826-235"
    assert product.price == Decimal("11.50")
    assert product.pack_size == 12
    assert "Squishy" in product.name
    assert product.image_urls and product.image_urls[0].startswith("https://media.wukonghurtownia.pl/")


def test_parse_eh_uses_per_unit_price_and_pack():
    products = parse_eh(_fixture("eh.html"), BASE)
    assert len(products) == 1
    product = products[0]
    assert product.sku == "EH-1662962"
    assert product.price == Decimal("5.50")
    assert product.pack_size == 40
    assert product.price_basis == "per_unit"

    offer = _offer(product)
    assert offer["pack_size"] == 40
    assert offer["pack_price"] == 220.00
    assert "5.50 zł/szt. × 40" in offer["description"]


def test_parse_ikonka_extracts_sku_and_skips_hidden_price():
    products = parse_ikonka(_fixture("ik.html"), BASE)
    assert len(products) == 1
    product = products[0]
    assert product.sku == "KX2432"
    assert "Laweta" in product.name
    assert product.price is None
    assert _offer(product) is None  # no visible price -> skipped, never invented


def test_parse_xml_feed_extracts_product():
    xml = """<?xml version="1.0" encoding="UTF-8"?>
    <products>
      <product>
        <sku>XML-001</sku>
        <name>Kubek termiczny</name>
        <price>39.99</price>
        <image>https://example.test/kubek.jpg</image>
      </product>
    </products>"""
    products = parse_xml_feed(xml, BASE)
    assert len(products) == 1
    assert products[0].sku == "XML-001"
    assert products[0].price == Decimal("39.99")
    assert products[0].image_urls == ["https://example.test/kubek.jpg"]


def test_hot_hit_first_budget_order():
    normal = _fixture("hw.html")
    hot = normal.replace("8375572", "8375573")
    hot = hot.replace(
        '<div class="product-bottom">',
        '<div class="product-label">BESTSELLER</div><div class="product-bottom">',
        1,
    )
    html = normal + hot
    source = {
        "id": "hw",
        "name": "hurtowniawolka.com",
        "domain": "hurtowniawolka.com",
        "tier": "T2_HTML",
        "parser": "parse_hw",
    }
    result = crawl_source(
        FakeSession(FakeResponse(200, html)),
        source,
        max_items=1,
        slow=SlowMode(sleep=lambda seconds: None),
    )
    assert result.blocked is None
    assert result.found == 2
    assert result.emitted == 1
    assert result.items[0]["sku"] == "HW-8375573"
    assert result.items[0]["badge"] == "BESTSELLER"
    assert result.items[0]["priority"] == 1