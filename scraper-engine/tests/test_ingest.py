from decimal import Decimal
from unittest.mock import MagicMock, patch

import pytest

from scraper_engine.crawler import RawProduct, build_offer
from scraper_engine.ingest import IngestError, ingest_batch
from scraper_engine.pipeline import sanitize_items_for_clean_ingest


def test_ingest_409_anomaly_guard_raises():
    session = MagicMock()
    resp = MagicMock(status_code=409)
    session.post.return_value = resp
    with pytest.raises(IngestError):
        ingest_batch(session, "https://example.com/ingest", "key", [{"sku": "A"}])


def test_ingest_retries_on_500_then_succeeds():
    session = MagicMock()
    bad = MagicMock(status_code=500)
    ok = MagicMock(status_code=200)
    ok.json.return_value = {"ok": True}
    session.post.side_effect = [bad, ok]
    with patch("scraper_engine.ingest.time.sleep"):
        result = ingest_batch(session, "https://example.com/ingest", "key", [{"sku": "A"}])
    assert result == {"ok": True}
    assert session.post.call_count == 2


def test_build_offer_passes_ingest_after_media_rewrite():
    raw = RawProduct(
        sku="EH-123456",
        name="Lampa LED",
        price=Decimal("45.50"),
        source_url="https://ehurtwolka.pl/produkt/123456",
        image_urls=["https://ehurtwolka.pl/storage/app/product_images/123.jpg"],
    )
    offer = build_offer(
        raw,
        source_code="eh",
        source_domain="ehurtwolka.pl",
        source_name="ehurtwolka.pl",
    )
    assert offer is not None
    assert "ehurtwolka.pl" not in offer["description"]

    cleaned, stats = sanitize_items_for_clean_ingest(
        [offer],
        uploaded_by_url={
            "https://ehurtwolka.pl/storage/app/product_images/123.jpg": "/api/media/r2_clean123"
        },
        strip_unhosted_images=True,
    )
    assert stats["rewritten_items"] == 1
    assert cleaned[0]["image_url"] == "/api/media/r2_clean123"

    session = MagicMock()
    ok = MagicMock(status_code=200)
    ok.json.return_value = {"ok": True, "imported": 1}
    session.post.return_value = ok

    res = ingest_batch(
        session,
        "https://mixhurtwolka.shop/api/admin/scraper/ingest",
        "key",
        cleaned,
        source_code="eh",
        source_domain="ehurtwolka.pl",
    )
    assert res["ok"] is True
    posted_item = session.post.call_args.kwargs["json"]["items"][0]
    assert "source_url" not in posted_item
    assert len(posted_item["source_url_hash"]) == 64
    assert posted_item["image_url"] == "/api/media/r2_clean123"