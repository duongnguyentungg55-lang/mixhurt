"""Ingestor Bot 1 -> Worker POST /api/admin/scraper/ingest."""

from __future__ import annotations

import hashlib
import json
import os
import re
import time
import unicodedata
from pathlib import Path
from typing import Any
from urllib.parse import unquote

import requests

from .slow_mode import batches

BATCH_SIZE = 32
MAX_RETRIES = 3

BLOCKED_SUPPLIER_DOMAINS = (
    "hurtowniawolka.com",
    "wolka-centrum.eu",
    "wolkacentrum.eu",
    "wolka24.com",
    "wolkahurt.pl",
    "wolkahurtownia.pl",
    "wukonghurtownia.pl",
    "media.wukonghurtownia.pl",
    "ehurtwolka.pl",
    "centrumhurt.pl",
    "gdonline.pl",
    "e24wolka.eu",
    "asg3hurt.com",
    "ikonka.eu",
    "hurtowniazabawek.pl",
    "hurtowniaprzemyslowa.pl",
)

URL_METADATA_KEYS = frozenset(
    {
        "source_url",
        "sourceurl",
        "origin_url",
        "originurl",
        "supplier_url",
        "supplierurl",
        "page_url",
        "pageurl",
        "product_url",
        "producturl",
        "detail_url",
        "detailurl",
        "canonical_url",
        "canonicalurl",
        "href",
        "referer",
        "referrer",
    }
)

_BLOCKED_DOMAIN_RE = re.compile(
    r"(^|[^a-z0-9-])(?:[a-z0-9-]+\.)*(?:"
    + "|".join(re.escape(d) for d in BLOCKED_SUPPLIER_DOMAINS)
    + r")(?=$|[^a-z0-9-])",
    re.I,
)
_SHA256_HEX_RE = re.compile(r"^[a-f0-9]{64}$", re.I)


class IngestError(RuntimeError):
    pass


def _normalize_for_scan(raw: str) -> str:
    current = unicodedata.normalize("NFKC", raw)
    for _ in range(2):
        decoded = unquote(current)
        if decoded == current:
            break
        current = unicodedata.normalize("NFKC", decoded)
    return current.lower()


def has_blocked_supplier_domain(raw: str) -> bool:
    if not raw:
        return False
    return bool(_BLOCKED_DOMAIN_RE.search(_normalize_for_scan(raw)))


def sanitize_item_for_ingest(value: Any, path: str = "item") -> tuple[Any, list[dict[str, str]]]:
    """Strip URL metadata keys to SHA-256 `source_url_hash` and flag 16-domain hits."""
    violations: list[dict[str, str]] = []
    if isinstance(value, str):
        if has_blocked_supplier_domain(value):
            violations.append({"path": path, "reason": "BLOCKED_SUPPLIER_DOMAIN"})
        return value, violations
    if isinstance(value, list):
        out_list = []
        for idx, elem in enumerate(value):
            clean_elem, sub_v = sanitize_item_for_ingest(elem, f"{path}[{idx}]")
            out_list.append(clean_elem)
            violations.extend(sub_v)
        return out_list, violations
    if not isinstance(value, dict):
        return value, violations

    out: dict[str, Any] = {}
    pending_hash: str | None = None
    existing_hash = value.get("source_url_hash")
    if isinstance(existing_hash, str) and _SHA256_HEX_RE.match(existing_hash.strip()):
        pending_hash = existing_hash.strip().lower()

    for key, raw_child in value.items():
        lower_key = str(key).lower()
        child_path = f"{path}.{key}"
        if lower_key in URL_METADATA_KEYS:
            if (
                lower_key in {"source_url", "sourceurl"}
                and isinstance(raw_child, str)
                and raw_child.strip()
                and not pending_hash
            ):
                pending_hash = hashlib.sha256(raw_child.strip().encode("utf-8")).hexdigest()
            continue
        if lower_key == "source_url_hash":
            if isinstance(raw_child, str) and _SHA256_HEX_RE.match(raw_child.strip()):
                out["source_url_hash"] = raw_child.strip().lower()
            elif isinstance(raw_child, str) and has_blocked_supplier_domain(raw_child):
                violations.append({"path": child_path, "reason": "BLOCKED_SUPPLIER_DOMAIN"})
            continue
        clean_child, sub_v = sanitize_item_for_ingest(raw_child, child_path)
        out[key] = clean_child
        violations.extend(sub_v)

    if pending_hash and "source_url_hash" not in out:
        out["source_url_hash"] = pending_hash
    return out, violations


def ingest_batch(
    session: requests.Session,
    url: str,
    api_key: str,
    items: list[dict],
    timeout: int = 30,
    *,
    source_code: str = "mhw",
    source_domain: str | None = None,
    source_name: str | None = None,
    total_source_items: int | None = None,
) -> dict:
    if not items:
        return {"ok": True, "count": 0}
    sanitized_items: list[dict] = []
    violations: list[dict[str, str]] = []
    for idx, raw_item in enumerate(items[:BATCH_SIZE]):
        clean_item, item_violations = sanitize_item_for_ingest(raw_item, f"items[{idx}]")
        sanitized_items.append(clean_item)
        violations.extend(item_violations)
    if violations:
        paths = ", ".join(v["path"] for v in violations[:5])
        raise IngestError(f"BLOCKED_SUPPLIER_DOMAIN ({len(violations)} violations: {paths})")

    body: dict[str, Any] = {
        "sourceCode": source_code,
        "sourceDomain": (source_domain or f"{source_code}.pl").lower(),
        "items": sanitized_items,
    }
    if source_name:
        body["sourceName"] = source_name
    if total_source_items is not None:
        body["total_source_items"] = total_source_items

    last: Exception | None = None
    for attempt in range(1, MAX_RETRIES + 1):
        try:
            resp = session.post(
                url,
                json=body,
                headers={"X-API-Key": api_key, "Content-Type": "application/json"},
                timeout=timeout,
            )
            if resp.status_code == 409:
                # ANOMALY_GUARD_409: never retry, the guard must decide.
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
    *,
    source_code: str = "mhw",
    source_domain: str | None = None,
    source_name: str | None = None,
    total_source_items: int | None = None,
) -> dict:
    with open(path, encoding="utf-8") as fh:
        items = [json.loads(line) for line in fh if line.strip()]
    total = 0
    for batch in batches(items, BATCH_SIZE):
        result = ingest_batch(
            session,
            url,
            api_key,
            batch,
            source_code=source_code,
            source_domain=source_domain,
            source_name=source_name,
            total_source_items=total_source_items,
        )
        total += len(batch)
        if isinstance(result, dict) and result.get("ok") is False:
            raise IngestError(f"ingest rejected: {result}")
    return {"total": total}


def load_index(path: str | Path) -> dict:
    """Load offers_index.json (per-source SKU lists written by run_crawl)."""
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    return data if isinstance(data, dict) else {}


def ingest_indexed(
    session: requests.Session,
    url: str,
    api_key: str,
    path: str,
    index_path: str | Path,
    *,
    source_ids: list[str] | None = None,
    default_source_code: str = "mhw",
    default_source_domain: str | None = None,
    default_source_name: str | None = None,
    total_source_items: int | None = None,
) -> dict:
    """Ingest a crawl JSONL grouped per source using the crawl index.

    Each source is posted with its own sourceCode/sourceDomain/sourceName and
    total_source_items, so multi-source runs never collapse into "multi".
    With source_ids, items outside the selected sources are skipped.
    Items missing from the index fall back to the supplied defaults (only when
    no source filter is active).
    """
    with open(path, encoding="utf-8") as fh:
        items = [json.loads(line) for line in fh if line.strip()]

    index = load_index(index_path)
    entries = {
        str(entry.get("id")): entry
        for entry in index.get("sources", [])
        if isinstance(entry, dict)
    }
    filtered = source_ids is not None
    if filtered:
        wanted = {str(item).strip() for item in source_ids if str(item).strip()}
        entries = {key: value for key, value in entries.items() if key in wanted}

    sku_to_source: dict[str, str] = {}
    for source_id, entry in entries.items():
        for sku in entry.get("skus") or []:
            sku_to_source.setdefault(str(sku).strip().upper(), source_id)

    groups: dict[str, list[dict]] = {}
    unmapped: list[dict] = []
    for item in items:
        source_id = sku_to_source.get(str(item.get("sku", "")).strip().upper())
        if source_id is None:
            if not filtered:
                unmapped.append(item)
            continue
        groups.setdefault(source_id, []).append(item)

    total = 0
    per_source: dict[str, int] = {}
    for source_id, group in groups.items():
        entry = entries.get(source_id, {})
        for batch in batches(group, BATCH_SIZE):
            ingest_batch(
                session,
                url,
                api_key,
                batch,
                source_code=str(entry.get("source_code") or source_id),
                source_domain=entry.get("source_domain") or default_source_domain,
                source_name=entry.get("source_name") or default_source_name,
                total_source_items=entry.get("total_source_items") or total_source_items,
            )
            total += len(batch)
        per_source[source_id] = len(group)

    if unmapped and not filtered:
        for batch in batches(unmapped, BATCH_SIZE):
            ingest_batch(
                session,
                url,
                api_key,
                batch,
                source_code=default_source_code,
                source_domain=default_source_domain,
                source_name=default_source_name,
                total_source_items=total_source_items,
            )
            total += len(batch)
        per_source["__fallback__"] = len(unmapped)

    return {"total": total, "per_source": per_source}


def env_ingest_config() -> tuple[str, str]:
    url = os.environ.get("SCRAPER_INGEST_URL", "").strip()
    key = os.environ.get("SCRAPER_INGEST_API_KEY", "").strip()
    if not url or not key:
        raise IngestError("SCRAPER_INGEST_URL / SCRAPER_INGEST_API_KEY brak")
    from urllib.parse import urlparse

    parsed = urlparse(url)
    if parsed.scheme in {"http", "https"} and parsed.netloc and parsed.path in {"", "/"}:
        url = f"{url.rstrip('/')}/api/admin/scraper/ingest"
    return url, key