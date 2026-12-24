"""Ingestor Bot 1 -> Worker POST /api/admin/scraper/ingest."""

from __future__ import annotations

import json
import os
import time
from typing import Any

import requests

from .slow_mode import batches

BATCH_SIZE = 32
MAX_RETRIES = 3


class IngestError(RuntimeError):
    pass


def ingest_batch(
    session: requests.Session,
    url: str,
    api_key: str,
    items: list[dict],
    timeout: int = 30,
) -> dict:
    if not items:
        return {"ok": True, "count": 0}
    last: Exception | None = None
    for attempt in range(1, MAX_RETRIES + 1):
        try:
            resp = session.post(
                url,
                json={"items": items[:BATCH_SIZE]},
                headers={"X-API-Key": api_key, "Content-Type": "application/json"},
                timeout=timeout,
            )
            if resp.status_code == 409:
                raise IngestError("ANOMALY_GUARD_409")
            if resp.status_code >= 500 or resp.status_code == 429:
                last = RuntimeError(f"HTTP {resp.status_code}")
                time.sleep(2 ** attempt)
                continue
            resp.raise_for_status()
            return resp.json()
        except (requests.RequestException, IngestError) as exc:
            last = exc
            if isinstance(exc, IngestError):
                raise
            time.sleep(2 ** attempt)
    raise IngestError(str(last))


def ingest_file(
    session: requests.Session,
    url: str,
    api_key: str,
    path: str,
) -> dict:
    with open(path, encoding="utf-8") as fh:
        items = [json.loads(line) for line in fh if line.strip()]
    total = 0
    for batch in batches(items):
        result = ingest_batch(session, url, api_key, batch)
        total += len(batch)
        if isinstance(result, dict) and result.get("ok") is False:
            raise IngestError(f"ingest rejected: {result}")
    return {"total": total}


def env_ingest_config() -> tuple[str, str]:
    url = os.environ.get("SCRAPER_INGEST_URL", "").strip()
    key = os.environ.get("SCRAPER_INGEST_API_KEY", "").strip()
    if not url or not key:
        raise IngestError("SCRAPER_INGEST_URL / SCRAPER_INGEST_API_KEY brak")
    return url, key