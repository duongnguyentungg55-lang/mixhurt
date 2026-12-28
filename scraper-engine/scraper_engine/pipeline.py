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

import base64
import json
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Mapping, Sequence
from urllib.parse import urlparse

import requests

from .crawler import resolve_source_ids, run_crawl
from .ingest import (
    IngestError,
    env_ingest_config,
    has_blocked_supplier_domain,
    ingest_indexed,
)
from .sku_cipher_decoder import (
    PROPOSED_STATUS,
    extract_cluster_key,
    try_decode_token,
)
from .slow_image_reader import (
    MAX_UPLOAD_MEDIA_BYTES,
    checkpoint_sqlite,
    encode_upload_jpeg,
    inspect_image,
    prepare_image,
    validate_public_image_url,
)

DEFAULT_CHECKPOINT_FLAG = "paused_antibot"
DEFAULT_COOLDOWN_SECONDS = 3600
CIRCUIT_BREAKER_THRESHOLD = 5
CIRCUIT_BREAKER_COOLDOWN_SECONDS = 86400
DAILY_TARGET = 200
DAILY_HOT_TARGET = 50
IMAGE_TIMEOUT = 20

_ALLOWED_FIRST_PARTY_IMAGE_HOSTS = frozenset(
    {
        "mixhurtwolka.shop",
        "www.mixhurtwolka.shop",
        "cdn.mixhurtwolka.shop",
        "media.mixhurtwolka.shop",
        "images.mixhurtwolka.shop",
    }
)
_ALLOWED_FIRST_PARTY_SUFFIXES = (".r2.dev", ".r2.cloudflarestorage.com", ".mixhurtwolka.shop")
_NON_ANTIBOT_BLOCK_PREFIXES = ("NO_PARSER:", "MISSING_URL")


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
    circuit_breaker_threshold: int = CIRCUIT_BREAKER_THRESHOLD,
    circuit_breaker_cooldown_seconds: int = CIRCUIT_BREAKER_COOLDOWN_SECONDS,
) -> list[str]:
    """Pause every blocked zero-emit source and trip circuit breaker at >=5 consecutive errors.

    Successful sources (emitted > 0 and not blocked) reset their consecutive error counter.
    """
    checkpoint = load_checkpoint(checkpoint_path)
    checkpoint.setdefault("flag", flag)
    sources_map = checkpoint.setdefault("sources", {})
    paused: list[str] = []
    now = datetime.now(timezone.utc)
    for record in meta.get("sources", []):
        if not isinstance(record, dict):
            continue
        source_id = str(record.get("id") or "")
        if not source_id:
            continue
        is_blocked = bool(record.get("blocked") or record.get("blocked_reason"))
        blocked_reason = str(record.get("blocked_reason") or "")
        if blocked_reason.startswith(_NON_ANTIBOT_BLOCK_PREFIXES):
            is_blocked = False
        emitted = int(record.get("emitted") or 0)
        if not is_blocked:
            if emitted > 0 and source_id in sources_map:
                sources_map.pop(source_id, None)
            continue
        if emitted > 0:
            continue  # partial source is still usable

        prev = sources_map.get(source_id) if isinstance(sources_map.get(source_id), dict) else {}
        consecutive = int(prev.get("consecutive_errors") or 0) + 1
        breaker_open = consecutive >= max(1, int(circuit_breaker_threshold))
        eff_cooldown = circuit_breaker_cooldown_seconds if breaker_open else cooldown_seconds
        sources_map[source_id] = {
            "flag": flag,
            "reason": record.get("blocked_reason") or "BLOCKED",
            "at": now.isoformat(),
            "cooldown_until": (now + timedelta(seconds=eff_cooldown)).isoformat(),
            "consecutive_errors": consecutive,
            "circuit_breaker_open": breaker_open,
            "found": int(record.get("found") or 0),
            "emitted": 0,
        }
        paused.append(source_id)
    save_checkpoint(checkpoint_path, checkpoint)
    return paused


def sync_checkpoints_to_worker(
    checkpoint: Mapping[str, Any],
    base_url: str,
    api_key: str,
    *,
    session: requests.Session | None = None,
    source_ids: Sequence[str] | None = None,
    timeout: int = 15,
) -> dict[str, Any]:
    """Push paused_antibot checkpoint state to Worker POST /api/admin/scraper/checkpoint/:sourceCode."""
    origin = (base_url or "").strip().rstrip("/")
    # Strip /api/admin/scraper/ingest if SCRAPER_INGEST_URL points to the full ingest path.
    for suffix in ("/api/admin/scraper/ingest",):
        if origin.endswith(suffix):
            origin = origin[: -len(suffix)]
    if not origin or not api_key:
        return {"ok": False, "synced": 0, "failed": 0, "error": "missing_config"}

    sess = session or requests.Session()
    entries = checkpoint.get("sources") or {}
    targets = list(source_ids) if source_ids is not None else list(entries.keys())
    synced = 0
    failed = 0
    for sid in targets:
        entry = entries.get(str(sid))
        if not isinstance(entry, dict):
            continue
        url = f"{origin}/api/admin/scraper/checkpoint/{str(sid).lower().strip()}"
        payload = {
            "last_sku": str(entry.get("last_sku") or ""),
            "last_page": int(entry.get("last_page") or 1),
            "paused_antibot": 1 if entry.get("flag") == DEFAULT_CHECKPOINT_FLAG else 0,
        }
        try:
            resp = sess.post(
                url,
                json=payload,
                headers={"X-API-Key": api_key, "Content-Type": "application/json"},
                timeout=timeout,
            )
            if 200 <= resp.status_code < 300:
                synced += 1
            else:
                failed += 1
                print(f"CHECKPOINT_SYNC_HTTP_{resp.status_code}: {sid}", file=sys.stderr)
        except Exception as exc:
            failed += 1
            print(f"CHECKPOINT_SYNC_FAILED {sid}: {exc}", file=sys.stderr)
    return {"ok": failed == 0, "synced": synced, "failed": failed}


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


def _derive_media_upload_url(ingest_url: str) -> str:
    origin = (ingest_url or "").strip().rstrip("/")
    if origin.endswith("/api/admin/scraper/ingest"):
        origin = origin[: -len("/api/admin/scraper/ingest")]
    return f"{origin}/api/admin/media" if origin else ""


def is_allowed_first_party_image_url(raw: str) -> bool:
    trimmed = (raw or "").strip()
    if not trimmed:
        return False
    if has_blocked_supplier_domain(trimmed):
        return False
    if trimmed.startswith("/") and not trimmed.startswith("//"):
        return True
    parsed = urlparse(trimmed)
    if parsed.scheme.lower() != "https":
        return False
    host = (parsed.hostname or "").lower()
    if not host or has_blocked_supplier_domain(host):
        return False
    if host in _ALLOWED_FIRST_PARTY_IMAGE_HOSTS:
        return True
    return any(host.endswith(suffix) for suffix in _ALLOWED_FIRST_PARTY_SUFFIXES)


def _upload_media_bytes(
    session: requests.Session,
    upload_url: str,
    api_key: str,
    payload_bytes: bytes,
    content_type: str,
    *,
    timeout: int = IMAGE_TIMEOUT,
) -> str:
    encoded = base64.b64encode(payload_bytes).decode("ascii")
    body = {"dataUrl": f"data:{content_type};base64,{encoded}"}
    last_exc: Exception | None = None
    for attempt in range(1, 4):
        try:
            resp = session.post(
                upload_url,
                json=body,
                headers={"X-API-Key": api_key, "Content-Type": "application/json"},
                timeout=timeout,
            )
            if resp.status_code == 429 or resp.status_code >= 500:
                last_exc = RuntimeError(f"HTTP {resp.status_code}")
                time.sleep(attempt)
                continue
            resp.raise_for_status()
            data = resp.json()
            url = str((data or {}).get("url") or "").strip()
            if not url:
                raise RuntimeError("MEDIA_UPLOAD_EMPTY_URL")
            return url
        except Exception as exc:
            last_exc = exc
            if attempt < 3:
                time.sleep(attempt)
    raise RuntimeError(str(last_exc or "MEDIA_UPLOAD_FAILED"))


def _prepare_upload_payload(
    raw_data: bytes,
    info: Mapping[str, Any],
    entry: Mapping[str, Any],
) -> tuple[bytes, str]:
    jpg_path_str = entry.get("jpg")
    if jpg_path_str:
        jpg_bytes = Path(str(jpg_path_str)).read_bytes()
        if len(jpg_bytes) <= MAX_UPLOAD_MEDIA_BYTES:
            return jpg_bytes, "image/jpeg"
        return encode_upload_jpeg(raw_data, max_bytes=MAX_UPLOAD_MEDIA_BYTES), "image/jpeg"

    kind = str(info.get("kind") or "jpeg")
    if len(raw_data) <= MAX_UPLOAD_MEDIA_BYTES:
        mime = "image/png" if kind == "png" else "image/jpeg"
        return raw_data, mime
    return encode_upload_jpeg(raw_data, max_bytes=MAX_UPLOAD_MEDIA_BYTES), "image/jpeg"


def process_images(
    items: Sequence[Mapping[str, Any]],
    images_dir: Path,
    *,
    limit: int = 0,
    session: requests.Session | None = None,
    convert: bool = False,
    cookie_header: str = "",
    upload_media_url: str = "",
    api_key: str = "",
    upload_cache: dict[str, str] | None = None,
) -> dict:
    """Download, validate, and optionally upload images to Worker /api/admin/media.

    Rejects <10 KB / non-image / oversized payloads and non-HTTP(S) or private
    hosts; attaches Referer (and optional Cookie) for hotlink-safe fetching;
    writes originals plus manifest.jsonl (SHA-256).
    """
    session = session or requests.Session()
    images_dir = Path(images_dir)
    images_dir.mkdir(parents=True, exist_ok=True)
    cache = upload_cache if upload_cache is not None else {}

    urls: list[tuple[str, str, str]] = []
    seen: set[str] = set()
    for item in items:
        sku = str(item.get("sku") or "item")
        referer = str(item.get("source_url") or "")
        candidates: list[str] = []
        if item.get("image_url"):
            candidates.append(str(item["image_url"]))
        candidates.extend(str(url) for url in (item.get("image_urls") or []))
        for url in candidates:
            if not url or url in seen:
                continue
            seen.add(url)
            urls.append((sku, url, referer))
            if limit and len(urls) >= limit:
                break
        if limit and len(urls) >= limit:
            break

    processed = 0
    rejected = 0
    uploaded = 0
    uploaded_by_url: dict[str, str] = {}
    can_upload = bool(upload_media_url and api_key)

    for index, (sku, url, referer) in enumerate(urls[: limit] if limit else urls):
        try:
            validate_public_image_url(url)
            headers: dict[str, str] = {}
            if referer:
                headers["Referer"] = referer
            else:
                parsed = urlparse(url)
                if parsed.scheme and parsed.netloc:
                    headers["Referer"] = f"{parsed.scheme}://{parsed.netloc}/"
            if cookie_header:
                headers["Cookie"] = cookie_header
            response = session.get(url, timeout=IMAGE_TIMEOUT, headers=headers) if headers else session.get(url, timeout=IMAGE_TIMEOUT)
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
            entry = prepare_image(data, images_dir, stem, convert=convert)
            processed += 1

            if can_upload:
                sha = str(info["sha256"])
                if sha in cache:
                    uploaded_by_url[url] = cache[sha]
                else:
                    try:
                        upload_bytes, mime = _prepare_upload_payload(data, info, entry)
                        hosted_url = _upload_media_bytes(
                            session, upload_media_url, api_key, upload_bytes, mime
                        )
                        cache[sha] = hosted_url
                        uploaded_by_url[url] = hosted_url
                        uploaded += 1
                    except Exception as exc:
                        print(f"IMAGE_UPLOAD_FAILED {url}: {exc}", file=sys.stderr)
        except Exception as exc:  # per-image isolation, never silent
            rejected += 1
            print(f"IMAGE_FAILED {url}: {exc}", file=sys.stderr)

    return {
        "processed": processed,
        "rejected": rejected,
        "uploaded": uploaded,
        "urls": len(urls),
        "uploaded_by_url": uploaded_by_url,
    }


def sanitize_items_for_clean_ingest(
    items: Sequence[Mapping[str, Any]],
    uploaded_by_url: Mapping[str, str] | None = None,
    *,
    strip_unhosted_images: bool = False,
) -> tuple[list[dict], dict[str, int]]:
    """Rewrite uploaded image URLs to first-party /api/media/* and strip leaks."""
    url_map = dict(uploaded_by_url or {})
    cleaned: list[dict] = []
    rewritten_items = 0
    stripped_images = 0
    scrubbed_descriptions = 0

    for raw in items:
        item = dict(raw)
        candidates: list[str] = []
        if item.get("image_url"):
            candidates.append(str(item["image_url"]).strip())
        for u in item.get("image_urls") or []:
            su = str(u).strip()
            if su and su not in candidates:
                candidates.append(su)

        new_urls: list[str] = []
        changed_for_item = False
        for u in candidates:
            mapped = url_map.get(u, u)
            if mapped != u:
                changed_for_item = True
            if strip_unhosted_images and not is_allowed_first_party_image_url(mapped):
                stripped_images += 1
                continue
            if mapped and mapped not in new_urls:
                new_urls.append(mapped)

        if changed_for_item:
            rewritten_items += 1
        if candidates and (changed_for_item or strip_unhosted_images):
            item["image_url"] = new_urls[0] if new_urls else ""
            item["image_urls"] = new_urls

        desc = str(item.get("description") or "")
        if desc and has_blocked_supplier_domain(desc):
            desc = re.sub(r"\bŹródło:\s*\S+", "", desc, flags=re.I)
            desc = re.sub(r"https?://\S+", "", desc, flags=re.I)
            desc = " ".join(desc.split())
            item["description"] = desc
            scrubbed_descriptions += 1

        cleaned.append(item)

    return cleaned, {
        "rewritten_items": rewritten_items,
        "stripped_images": stripped_images,
        "scrubbed_descriptions": scrubbed_descriptions,
    }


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
    per_source_max: int | None = 30,
    timeout: int = 20,
    images_dir: Path | None = None,
    images_limit: int = 0,
    convert_images: bool = False,
    upload_images: bool = False,
    hot_target: int = 25,
    do_proposals: bool = True,
    do_images: bool = True,
    skip_ingest: bool = False,
    sync_checkpoints: bool = False,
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
    if sync_checkpoints and paused_now:
        try:
            url, key = env_ingest_config()
            updated_cp = load_checkpoint(checkpoint_path)
            sync_res = sync_checkpoints_to_worker(
                updated_cp, url, key, session=session, source_ids=paused_now
            )
            print(f"CHECKPOINT_SYNC: synced={sync_res['synced']} failed={sync_res['failed']}")
        except IngestError as exc:
            print(f"CHECKPOINT_SYNC_SKIPPED: {exc}")

    items: list[dict] = []
    if output.exists():
        items = [json.loads(line) for line in output.read_text(encoding="utf-8").splitlines() if line.strip()]

    if items:
        hot_count = sum(
            1
            for item in items
            if str(item.get("badge") or "").upper() in {"HOT HIT", "BESTSELLER", "NOWOŚĆ"}
            or int(item.get("priority", 2)) <= 1
            or float(item.get("hot_hit_score") or 0) >= 80
        )
        print(
            f"SHIFT_SUMMARY: emitted={len(items)}/{max_items} "
            f"hot_priority={hot_count}/{hot_target} (daily_target={DAILY_TARGET}/{DAILY_HOT_TARGET} hot)"
        )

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

    ingest_cfg: tuple[str, str] | None = None
    try:
        ingest_cfg = env_ingest_config()
    except IngestError:
        ingest_cfg = None

    uploaded_by_url: dict[str, str] = {}
    should_upload = bool(upload_images or (not skip_ingest and ingest_cfg is not None))

    if do_images and images_dir is not None and images_limit > 0 and items:
        media_url = _derive_media_upload_url(ingest_cfg[0]) if (should_upload and ingest_cfg) else ""
        media_key = ingest_cfg[1] if (should_upload and ingest_cfg) else ""
        stats = process_images(
            items,
            images_dir,
            limit=images_limit,
            session=session,
            convert=convert_images,
            upload_media_url=media_url,
            api_key=media_key,
        )
        uploaded_by_url = dict(stats.get("uploaded_by_url") or {})
        printable = {k: v for k, v in stats.items() if k != "uploaded_by_url"}
        print(f"IMAGES: {printable}")
        if checkpoint_db is not None:
            checkpoint_sqlite(checkpoint_db)

    if items and (should_upload or uploaded_by_url):
        items, sanitize_stats = sanitize_items_for_clean_ingest(
            items,
            uploaded_by_url=uploaded_by_url,
            strip_unhosted_images=should_upload,
        )
        _write_jsonl(output, items)
        print(f"INGEST_SANITIZED: {sanitize_stats}")

    if skip_ingest:
        print("INGEST_SKIPPED: --skip-ingest")
        return 0

    if ingest_cfg is None:
        print("INGEST_SKIPPED: SCRAPER_INGEST_URL / SCRAPER_INGEST_API_KEY brak")
        return 0
    url, key = ingest_cfg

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