"""Tests for read-only catalog_client.py and trend_scorer.py."""

from __future__ import annotations

import io
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from catalog_client import (
    CatalogClient,
    clear_catalog_cache,
    detect_brand_badge_colors,
    prepare_image_for_fb,
)
from constants import MAX_MEDIA_BYTES
from trend_scorer import (
    build_pinned_intro_post,
    init_or_check_pinned_page,
    score_product,
    select_top_products,
)
from validator import validate_pinned_post


def _make_sample_jpeg(width: int = 800, height: int = 800) -> bytes:
    try:
        from PIL import Image

        im = Image.new("RGB", (width, height), (240, 240, 245))
        buf = io.BytesIO()
        im.save(buf, format="JPEG", quality=90)
        return buf.getvalue()
    except ImportError:
        # Minimal valid JPEG magic + size >= MIN_MEDIA_BYTES for non-Pillow test runner
        return b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00" + b"\x00" * 2048 + b"\xff\xd9"


def test_catalog_client_filters_strictly_and_caches_in_ram(tmp_path: Path) -> None:
    clear_catalog_cache()
    calls = {"count": 0}
    api_payload = {
        "products": [
            # Valid MHW Polish product with packaging & clean image
            {
                "sku": "MHW-AGD-100",
                "name": "Suszarka do włosów z jonizacją",
                "category": "AGD",
                "packSize": 6,
                "packPrice": 199.99,
                "variant": "Kartony 6 szt.",
                "stock": "Dostępny",
                "imageUrl": "/api/media/m_valid100",
                "desc": "Szybka suszarka 19,90 zł netto z https://ehurtwolka.pl/p/1",
                "updatedAt": 1798300000000,
                "isPublished": 1,
            },
            # Invalid: non-MHW SKU
            {
                "sku": "EH-999",
                "name": "Skarpety damskie zimowe",
                "category": "Odzież",
                "packSize": 40,
                "imageUrl": "/api/media/m_eh999",
            },
            # Invalid: missing Polish diacritics in name
            {
                "sku": "MHW-AK-101",
                "name": "Basic USB Cable White",
                "category": "Akcesoria",
                "packSize": 10,
                "imageUrl": "/api/media/m_101",
            },
            # Invalid: supplier domain in image URL
            {
                "sku": "MHW-AK-102",
                "name": "Czapka zimowa ocieplana",
                "category": "Odzież",
                "packSize": 12,
                "imageUrl": "https://wukonghurtownia.pl/img/cap.jpg",
            },
            # Invalid: imageBytes > 3.8 MB
            {
                "sku": "MHW-AK-103",
                "name": "Lampa biurkowa LED ściemniana",
                "category": "AGD",
                "packSize": 8,
                "imageUrl": "/api/media/m_huge",
                "imageBytes": MAX_MEDIA_BYTES + 100,
            },
            # Invalid: competitor watermark flag
            {
                "sku": "MHW-AK-104",
                "name": "Zestaw prezentowy świąteczny",
                "category": "Prezenty",
                "packSize": 6,
                "imageUrl": "/api/media/m_wm",
                "has_competitor_watermark": True,
            },
        ]
    }

    def fake_http_get(url: str, timeout: int) -> tuple[int, dict[str, str], bytes]:
        calls["count"] += 1
        return 200, {"content-type": "application/json"}, json.dumps(api_payload).encode("utf-8")

    client = CatalogClient(
        extra_products_path=tmp_path / "missing.json",
        cache_ttl_seconds=300,
        http_get=fake_http_get,
    )
    first = client.fetch_products()
    assert len(first) == 1
    assert first[0].sku == "MHW-AGD-100"
    assert first[0].pack_unit == "kartony"
    assert "ehurtwolka" not in first[0].desc_pl.lower()
    assert "19,90" not in first[0].desc_pl
    assert not hasattr(first[0], "pack_price")
    assert calls["count"] == 1

    # Second read uses RAM cache
    second = client.fetch_products()
    assert len(second) == 1
    assert client.last_source == "ram_cache"
    assert calls["count"] == 1


def test_catalog_client_falls_back_to_extra_json_and_merkandi_xml(tmp_path: Path) -> None:
    clear_catalog_cache()
    extra_path = tmp_path / "extra-products.json"
    extra_path.write_text(
        json.dumps(
            [
                {
                    "sku": "MHW-ZAB-200",
                    "name": "Klocki edukacyjne dla dzieci ze święcącą kostką",
                    "category": "Zabawki",
                    "packSize": 12,
                    "variant": "Pakiety 12 szt.",
                    "imageUrl": "/pimg/m_200.jpg",
                }
            ]
        ),
        encoding="utf-8",
    )

    def failing_api(url: str, timeout: int) -> tuple[int, dict[str, str], bytes]:
        raise ConnectionError("API down")

    client = CatalogClient(extra_products_path=extra_path, cache_ttl_seconds=0, http_get=failing_api)
    prods = client.fetch_products()
    assert len(prods) == 1
    assert prods[0].sku == "MHW-ZAB-200"
    assert client.last_source == "public/pimg/extra-products.json"

    # Now fallback to merkandi.xml when extra-products.json has no MHW- items
    clear_catalog_cache()
    extra_path.write_text("[]", encoding="utf-8")
    xml_body = """<?xml version="1.0" encoding="UTF-8"?>
    <catalog>
      <item>
        <sku>MHW-ODZ-300</sku>
        <name>Czapka zimowa damska z podszewką polarową</name>
        <category>Odzież</category>
        <description>Pakiety hurtowe z Wólki</description>
        <pack_size>12</pack_size>
        <availability>in stock</availability>
        <image>/api/media/m_300</image>
      </item>
    </catalog>"""

    def xml_only_http(url: str, timeout: int) -> tuple[int, dict[str, str], bytes]:
        if "merkandi.xml" in url:
            return 200, {"content-type": "application/xml"}, xml_body.encode("utf-8")
        return 503, {}, b"unavailable"

    client2 = CatalogClient(extra_products_path=extra_path, cache_ttl_seconds=0, http_get=xml_only_http)
    prods2 = client2.fetch_products()
    assert len(prods2) == 1
    assert prods2[0].sku == "MHW-ODZ-300"
    assert client2.last_source == "feeds/merkandi.xml"


def test_prepare_image_applies_brand_badge_without_cropping(tmp_path: Path) -> None:
    raw = _make_sample_jpeg(800, 600)
    dest = tmp_path / "MHW-TEST-1.jpg"
    info = prepare_image_for_fb(raw, dest, "MHW-TEST-1")
    assert dest.is_file()
    assert info["bytes"] <= MAX_MEDIA_BYTES
    try:
        import PIL  # noqa: F401

        assert info["width"] == 800 and info["height"] == 600
        assert info["badge_stamped"] is True
        assert detect_brand_badge_colors(dest.read_bytes()) is True
    except ImportError:
        assert info["bytes"] == len(raw)


def test_pinned_intro_post_and_init_page() -> None:
    msg = build_pinned_intro_post()
    assert validate_pinned_post(msg) == []
    assert "https://mixhurtwolka.shop" in msg
    assert "+48 880 659 992" in msg
    assert "ul. Nadrzeczna 16, Wólka Kosowska" in msg

    res_dry = init_or_check_pinned_page(dry_run=True, fb_live=False)
    assert res_dry["status"] == "dry_run_validated"

    calls: list[tuple[str, str]] = []

    def fake_graph(method: str, url: str, payload, token: str):
        calls.append((method, url))
        if method == "GET":
            return {"data": []}
        if url.endswith("/feed"):
            return {"id": "1487853314410075_999"}
        return {"success": True}

    res_live = init_or_check_pinned_page(
        page_id="1487853314410075",
        token="dummy-token",
        dry_run=False,
        fb_live=True,
        graph_request=fake_graph,
    )
    assert res_live["status"] == "created_and_pinned"
    assert res_live["pinned_post_id"] == "1487853314410075_999"
    assert all("pretty=" not in u and "debug=" not in u for _, u in calls)


def test_trend_scorer_weights_and_14d_exclusion() -> None:
    from catalog_client import PublicProduct

    now = datetime(2026, 12, 27, 12, 0, 0, tzinfo=timezone.utc)
    recent_ms = int((now - timedelta(hours=10)).timestamp() * 1000)

    hot_prod = PublicProduct(
        sku="MHW-AGD-777",
        name_pl="Nawilżacz powietrza LED na zimę i sylwestra",
        category="AGD",
        pack_size=6,
        pack_unit="kartony",
        pack_spec="kartony (6 szt.)",
        image_url="/api/media/m_1",
        images=["/api/media/m_1", "/api/media/m_2", "/api/media/m_3", "/api/media/m_4"],
        badge="NOWOŚĆ",
        stock="Dostępny",
        desc_pl="Nowość 2027 dla sklepów i transmisji Live",
        variant="Kartony 6 szt.",
        updated_at_ms=recent_ms,
        created_at_ms=recent_ms,
        has_brand_badge=True,
        source="api/products",
    )
    dup_prod = PublicProduct(
        sku="MHW-OLD-111",
        name_pl="Czapka zimowa z pomponem",
        category="Odzież",
        pack_size=12,
        pack_unit="pakiety",
        pack_spec="pakiety (12 szt.)",
        image_url="/api/media/m_old",
        images=["/api/media/m_old"],
        badge="NOWOŚĆ",
        stock="Dostępny",
        desc_pl="",
        variant="",
        updated_at_ms=recent_ms,
        created_at_ms=recent_ms,
        has_brand_badge=True,
        source="api/products",
    )

    history = {
        "posts": [],
        "posted_skus": {
            "MHW-OLD-111": (now - timedelta(days=3)).isoformat().replace("+00:00", "Z"),
        },
    }
    scored = score_product(hot_prod, history=history, trends_inbox={"keywords": ["nawilżacz"]}, now=now)
    assert scored.seasonal_score == 40
    assert scored.freshness_stock_score == 25
    assert scored.dedup_rotation_score == 20
    assert scored.media_score == 15
    assert scored.trend_score == 100

    selected = select_top_products([hot_prod, dup_prod], history=history, now=now)
    assert [s.product.sku for s in selected] == ["MHW-AGD-777"]


def test_catalog_client_prefers_source_d1_retries_503_and_accepts_api_img_proxy(tmp_path: Path) -> None:
    clear_catalog_cache()
    seen_urls: list[str] = []
    sleeps: list[float] = []
    attempts = {"n": 0}

    def flaky_http_get(url: str, timeout: int) -> tuple[int, dict[str, str], bytes]:
        seen_urls.append(url)
        attempts["n"] += 1
        if attempts["n"] < 3:
            return 503, {"content-type": "text/plain"}, b"error code: 1102"
        payload = {
            "products": [
                {
                    "sku": "MHW-PRZ-901",
                    "name": "Lustro kosmetyczne z oświetleniem LED",
                    "category": "Prezenty",
                    "packSize": 6,
                    "variant": "Kartony 6 szt.",
                    "stock": "Dostępny",
                    "imageUrl": "/api/img/MHW-PRZ-901",
                    "desc": "Eleganckie lustro do sprzedaży hurtowej",
                    "updatedAt": 1798300000000,
                    "isPublished": 1,
                }
            ]
        }
        return 200, {"content-type": "application/json"}, json.dumps(payload).encode("utf-8")

    client = CatalogClient(
        extra_products_path=tmp_path / "missing.json",
        cache_ttl_seconds=0,
        http_get=flaky_http_get,
        retry_attempts=3,
        retry_backoff_seconds=0.5,
        sleeper=sleeps.append,
    )
    prods = client.fetch_products()
    assert len(prods) == 1
    assert prods[0].sku == "MHW-PRZ-901"
    assert prods[0].image_url == "/api/img/MHW-PRZ-901"
    assert client.last_source == "api/products"
    assert seen_urls[0].endswith("/api/products?source=d1&q=MHW-&limit=500&page=1")
    assert len(seen_urls) == 3
    assert sleeps == [0.5, 1.0]

