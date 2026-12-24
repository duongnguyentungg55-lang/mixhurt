from unittest.mock import MagicMock, patch

import pytest

from scraper_engine.ingest import IngestError, ingest_batch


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