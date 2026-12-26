"""Multi-source pipeline: crawl -> cipher proposals -> slow image prep -> ingest.

Design rules:
- crawl is Slow Mode, one source at a time, per-source and total budgets;
- a blocked source is checkpointed as paused_antibot and skipped until cooldown
  (or --reset-checkpoint);
- cipher proposals are internal (out/cipher_proposals.jsonl), never merged into
  offers.jsonl or any public/storefront payload;
- images go through slow_image_reader (size/type guards, SHA-256 manifest,
  optional WebP/JPG conversion) and the SQLite WAL is checkpointed at the end;
- ingest is per source using the crawl index (correct sourceCode/domain).
"""

from __future__ import annotations

import json
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Mapping, Sequence
from urllib.parse import urlparse

import requests

from .crawler import resolve_source_ids, run_crawl
from .ingest import IngestError, env_ingest_config, ingest_indexed
from .sku_cipher_decoder import (
    PROPOSED_STATUS,
    extract_cluster_key,
    try_decode_token,
)
from .slow_image_reader import (
    checkpoint_sqlite,
    inspect_image,
    prepare_image,
    validate_public_image_url,
)

DEFAULT_CHECKPOINT_FLAG = "paused_antibot"
DEFAULT_COOLDOWN_SECONDS = 3600
IMAGE_TIMEOUT = 20


def _load_json(path: Path, default: Any) -> Any:
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return default


def _write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")


def _write_jsonl(path: Path, rows: Sequence[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as fh:
        for row in rows:
            fh.write(json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n")


# ---------------------------------------------------------------------------
# paused_antibot checkpoint
# ---------------------------------------------------------------------------

def load_checkpoint(path: Path) -> dict:
    checkpoint = _load_json(Path(path), {})
    if not isinstance(checkpoint, dict):
        return {}
    checkpoint.setdefault("sources", {})
    return checkpoint


def save_checkpoint(path: Path, checkpoint: dict) -> None:
    _write_json(Path(path), checkpoint)


def source_is_paused(
    checkpoint: Mapping[str, Any],
    source_id: str,
    *,
    cooldown_seconds: int = DEFAULT_COOLDOWN_SECONDS,
    now: datetime | None = None,
) -> bool:
    entry = (checkpoint.get("sources") or {}).get(str(source_id))
    if not isinstance(entry, dict):
        return False
    if entry.get("flag") != DEFAULT_CHECKPOINT_FLAG:
        return False
    until = entry.get("cooldown_until")
    if not until:
        return True
    try:
        expiry = datetime.fromisoformat(str(until))
    except ValueError:
        return True
    if expiry.tzinfo is None:
        expiry = expiry.replace(tzinfo=timezone.utc)
    return expiry > (now or datetime.now(timezone.utc))


def clear_checkpoint_source(checkpoint: dict, source_id: str) -> bool:
    sources = checkpoint.setdefault("sources", {})
    if str(source_id) in sources:
        sources.pop(str(source_id))
        return True
    return False


def reset_checkpoint(path: Path) -> None:
    Path(path).unlink(missing_ok=True)


def apply_blocked_checkpoint(
    meta: Mapping[str, Any],
    checkpoint_path: Path,
    *,
    flag: str = DEFAULT_CHECKPOINT_FLAG,
    cooldown_seconds: int = DEFAULT_COOLDOWN_SECONDS,
) -> list[str]:
    """Pause every blocked source that emitted 0 items this run."""
    checkpoint = load_checkpoint(checkpoint_path)
    checkpoint.setdefault("flag", flag)
    paused: list[str] = []
    now = datetime.now(timezone.utc)
    for record in meta.get("sources", []):
        if not isinstance(record, dict):
            continue
        if not (record.get("blocked") or record.get("blocked_reason")):
            continue
        if int(record.get("emitted") or 0) > 0:
            continue  # partial source is still usable
        source_id = str(record.get("id") or "")
        if not source_id:
            continue
        checkpoint["sources"][source_id] = {
            "flag": flag,
            "reason": record.get("blocked_reason") or "BLOCKED",
            "at": now.isoformat(),
            "cooldown_until": (now + timedelta(seconds=cooldown_seconds)).isoformat(),
            "found": int(record.get("found") or 0),
            "emitted": 0,
        }
        paused.append(source_id)
    save_checkpoint(checkpoint_path, checkpoint)
    return paused


# ---------------------------------------------------------------------------
# cipher proposals (internal, never public)
# ---------------------------------------------------------------------------

def propose_cipher_offers(
    items: Sequence[Mapping[str, Any]],
    proposals_path: Path,
    *,
    source_by_sku: Mapping[str, str] | None = None,
) -> dict:
    """Write proposed cipher decodes for SKUs; offers.jsonl is untouched."""
    source_by_sku = source_by_sku or {}
    proposals: list[dict] = []
    counts = {"items": len(items), "proposals": 0, "no_hala_boks": 0}

    for item in items:
        sku = str(item.get("sku") or "").strip()
        if not sku:
            continue
        source_code = source_by_sku.get(sku.upper(), "mhw")
        decoded = try_decode_token(sku, source_code)
        cluster_key = extract_cluster_key(sku)
        if not decoded:
            counts["no_hala_boks"] += 1
            continue
        for candidate in decoded:
            proposals.append(
                {
                    "sku": sku,
                    "token": candidate.get("token"),
                    "candidate": candidate.get("candidate"),
                    "hala": candidate.get("hala"),
                    "boks": candidate.get("boks"),
                    "method": candidate.get("method"),
                    "confidence": candidate.get("confidence"),
                    "cluster_key": cluster_key,
                    "source_code": source_code,
                    "status": PROPOSED_STATUS,
                    "auto_apply": False,
                    "auto_publish": False,
                }
            )
        counts["proposals"] += 1

    _write_jsonl(Path(proposals_path), proposals)
    counts["proposals_written"] = len(proposals)
    return counts


# ---------------------------------------------------------------------------
# slow image prep
# ---------------------------------------------------------------------------

def _safe_stem(value: str, fallback: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", value).strip("._-")
    return (cleaned or fallback)[:80]


def process_images(
    items: Sequence[Mapping[str, Any]],
    images_dir: Path,
    *,
    limit: int = 0,
    session: requests.Session | None = None,
    convert: bool = False,
) -> dict:
    """Download and validate images through slow_image_reader.

    Rejects <10 KB / non-image / oversized payloads and non-HTTP(S) or private
    hosts; writes originals plus manifest.jsonl (SHA-256).
    """
    session = session or requests.Session()
    images_dir = Path(images_dir)
    images_dir.mkdir(parents=True, exist_ok=True)

    urls: list[tuple[str, str]] = []
    seen: set[str] = set()
    for item in items:
        sku = str(item.get("sku") or "item")
        candidates: list[str] = []
        if item.get("image_url"):
            candidates.append(str(item["image_url"]))
        candidates.extend(str(url) for url in (item.get("image_urls") or []))
        for url in candidates:
            if not url or url in seen:
                continue
            seen.add(url)
            urls.append((sku, url))
            if limit and len(urls) >= limit:
                break
        if limit and len(urls) >= limit:
            break

    processed = 0
    rejected = 0
    for index, (sku, url) in enumerate(urls[: limit] if limit else urls):
        try:
            validate_public_image_url(url)
            response = session.get(url, timeout=IMAGE_TIMEOUT)
            if response.status_code != 200:
                rejected += 1
                print(f"IMAGE_HTTP_{response.status_code}: {url}", file=sys.stderr)
                continue
            data = response.content
            info = inspect_image(data)
            if not info["ok"]:
                rejected += 1
                print(f"IMAGE_REJECTED:{info['reason']}: {url}", file=sys.stderr)
                continue
            basename = Path(urlparse(url).path).name or f"img{index}"
            stem = _safe_stem(f"{sku}_{basename}", f"img{index}")
            prepare_image(data, images_dir, stem, convert=convert)
            processed += 1
        except Exception as exc:  # per-image isolation, never silent
            rejected += 1
            print(f"IMAGE_FAILED {url}: {exc}", file=sys.stderr)

    return {"processed": processed, "rejected": rejected, "urls": len(urls)}


# ---------------------------------------------------------------------------
# orchestration
# ---------------------------------------------------------------------------

def run_pipeline(
    sources: Mapping[str, Any],
    *,
    source: str = "all",
    output: Path,
    meta_path: Path,
    index_path: Path,
    checkpoint_path: Path,
    proposals_path: Path,
    max_items: int = 100,
    per_source_max: int | None = 40,
    timeout: int = 20,
    images_dir: Path | None = None,
    images_limit: int = 0,
    do_proposals: bool = True,
    do_images: bool = True,
    skip_ingest: bool = False,
    reset_checkpoint: bool = False,
    checkpoint_db: Path | None = None,
    session: requests.Session | None = None,
    slow=None,
    sleep=None,
    checkpoint_flag: str = DEFAULT_CHECKPOINT_FLAG,
    cooldown_seconds: int = DEFAULT_COOLDOWN_SECONDS,
) -> int:
    """Run the multi-source pipeline. Returns 0 on success/skip, 2 on config error."""
    output = Path(output)
    meta_path = Path(meta_path)
    index_path = Path(index_path)
    checkpoint_path = Path(checkpoint_path)
    proposals_path = Path(proposals_path)

    if reset_checkpoint:
        reset_checkpoint(checkpoint_path)

    checkpoint = load_checkpoint(checkpoint_path)
    selected = resolve_source_ids(sources, source)
    paused = [sid for sid in selected if source_is_paused(checkpoint, sid, cooldown_seconds=cooldown_seconds)]
    active = [sid for sid in selected if sid not in paused]
    if paused:
        print(f"PAUSED_ANTIBOT: {', '.join(paused)} — skip until cooldown (--reset-checkpoint to clear)")
    if not active:
        print("ALL_SOURCES_PAUSED: nothing to crawl")
        return 0

    session = session or requests.Session()
    if slow is None:
        from .slow_mode import SlowMode

        slow = SlowMode()
    if sleep is not None:
        slow.sleep = sleep  # type: ignore[method-assign]

    rc = run_crawl(
        sources,
        source_ids=active,
        output=output,
        meta_path=meta_path,
        max_items=max_items,
        per_source_max=per_source_max,
        index_path=index_path,
        timeout=timeout,
        session=session,
        slow=slow,
        sleep=sleep,
    )
    if rc != 0:
        return rc

    meta = _load_json(meta_path, {})
    paused_now = apply_blocked_checkpoint(
        meta,
        checkpoint_path,
        flag=checkpoint_flag,
        cooldown_seconds=cooldown_seconds,
    )
    if paused_now:
        print(f"CHECKPOINT: paused {', '.join(paused_now)} (flag={checkpoint_flag})")

    items: list[dict] = []
    if output.exists():
        items = [json.loads(line) for line in output.read_text(encoding="utf-8").splitlines() if line.strip()]

    if do_proposals and items:
        index = _load_json(index_path, {"sources": []})
        source_by_sku: dict[str, str] = {}
        for entry in index.get("sources", []):
            for sku in entry.get("skus") or []:
                source_by_sku[str(sku).strip().upper()] = str(entry.get("id"))
        counts = propose_cipher_offers(items, proposals_path, source_by_sku=source_by_sku)
        print(
            f"CIPHER_PROPOSALS: {counts['proposals_written']} proposals from "
            f"{counts['items']} items (internal, proposed only) -> {proposals_path}"
        )

    if do_images and images_dir is not None and images_limit > 0 and items:
        stats = process_images(items, images_dir, limit=images_limit, session=session)
        print(f"IMAGES: {stats}")
        if checkpoint_db is not None:
            checkpoint_sqlite(checkpoint_db)

    if skip_ingest:
        print("INGEST_SKIPPED: --skip-ingest")
        return 0

    try:
        url, key = env_ingest_config()
    except IngestError as exc:
        print(f"INGEST_SKIPPED: {exc}")
        return 0

    if not items:
        print("INGEST_SKIPPED: no offers in output")
        return 0

    result = ingest_indexed(
        session,
        url,
        key,
        str(output),
        index_path,
        default_source_code="multi",
        default_source_domain="",
        default_source_name="multi",
    )
    print(f"INGESTED: {result['total']} across {len(result['per_source'])} source(s)")
    return 0