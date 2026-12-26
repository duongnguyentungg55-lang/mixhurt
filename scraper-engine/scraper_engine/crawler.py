"""Crawler producer: static HTML sources -> out/offers.jsonl (Bot 1).

Slow Mode / Zero-VPS rules implemented here:
- single request at a time, 5-12 s page delay, 2-5 s image delay, 30-60 s
  pause every 15 items, per-run item budget (default 50)
- stop immediately on 403/429/503/401 or a CAPTCHA challenge; never bypass
- never invent a price: items without a readable price are skipped + counted
- never invent a SKU: DDMMYY-<n> date codes and junk tokens are skipped
- dedup by SKU inside the run; the JSONL is rewritten per run (no appends)

Design: one parser per source tier (T2_HTML today), registered in PARSERS so a
new source only needs an entry in sources.json + a parser function.

Note: the brief's "512 s" inter-request delay is interpreted as the Slow Mode
5-12 s page delay; a literal 512 s between requests would make a single page
unusable. Pass SlowMode(page_delay=(...)) if a stricter delay is required.
"""

from __future__ import annotations

import html as html_lib
import json
import re
import sys
from dataclasses import dataclass, field
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any, Iterable, Mapping, Sequence
from urllib.parse import urljoin, urlparse

import requests

from .location_resolver import detect_date_code, resolve_location
from .slow_mode import SlowMode, is_blocked_status, looks_like_captcha

DEFAULT_UA = "Mozilla/5.0 (compatible; MixHurtWolkaBot/1.0; +https://mixhurtwolka.shop)"
DEFAULT_MAX_ITEMS = 50
DEFAULT_CATEGORY = "Ogólne"

PRODUCT_BLOCK_RE = re.compile(
    r'<li[^>]*class="[^"]*\bproduct-item\b[^"]*"[^>]*>(.*?)</li>', re.S
)
LINK_RE = re.compile(
    r'<a class="product-item-link"[^>]*href="([^"]*)"[^>]*>(.*?)</a>', re.S
)
CODE_RE = re.compile(r"Kod:\s*([A-Za-z0-9][A-Za-z0-9_-]{2,})", re.I)
PRICE_AMOUNT_RE = re.compile(r'data-price-amount="([^"]*)"')
PRICE_TEXT_RE = re.compile(r'<span class="price">([^<]*)</span>')
IMG_RE = re.compile(r'<img[^>]*src="([^"]*)"', re.I)
TOOLTIP_RE = re.compile(
    r"doTooltip\([^)]*?'([^']*\.(?:jpg|jpeg|png|webp)[^']*)'", re.I
)
LOCATION_ATTR_RE = re.compile(
    r"(?:data-location|location-note|stock-note)\s*=\s*\"([^\"]*)\"", re.I
)
NEW_STICKER_RE = re.compile(r"sticker[^>]*>\s*(Nowy)", re.I)
OUT_OF_STOCK_RE = re.compile(r"(Brak\s+szt\.|Niedost[ęe]pny|Odstawione)", re.I)

# Tier -> parser name. Add a parser here to support a new T2_HTML source.
PARSERS: dict[str, str] = {"T2_HTML": "parse_wolka_centrum"}


class CrawlError(RuntimeError):
    pass


@dataclass
class RawProduct:
    sku: str
    name: str
    price: Decimal | None
    source_url: str
    image_urls: list[str] = field(default_factory=list)
    is_new: bool = False
    is_out_of_stock: bool = False
    location_note: str | None = None


@dataclass
class CrawlResult:
    source_id: str
    found: int = 0
    emitted: int = 0
    skipped_no_price: int = 0
    skipped_junk_sku: int = 0
    skipped_duplicate: int = 0
    blocked: str | None = None
    pages: int = 0
    items: list[dict] = field(default_factory=list)


def _clean_text(fragment: str) -> str:
    text = re.sub(r"<[^>]+>", " ", fragment or "")
    text = html_lib.unescape(text)
    return " ".join(text.split())


def parse_price(raw: str | None) -> Decimal | None:
    """Parse a PLN price, preserving cent precision (never rounds the value)."""
    if raw is None:
        return None
    text = html_lib.unescape(str(raw)).replace("\xa0", " ").strip()
    if not text:
        return None
    text = text.replace(" ", "")
    text = re.sub(r"[^\d,.\-]", "", text)
    if not text:
        return None
    if "," in text and "." in text:
        text = text.replace(".", "").replace(",", ".")  # 1.234,56
    elif "," in text:
        text = text.replace(",", ".")
    elif "." in text:
        head, _, tail = text.rpartition(".")
        if len(tail) == 3 and head.isdigit() and len(head) <= 3:
            text = text.replace(".", "")  # 1.234 -> 1234
    try:
        value = Decimal(text)
    except InvalidOperation:
        return None
    if value <= 0:
        return None
    return value.quantize(Decimal("0.01"))


def _absolute(base: str, url: str) -> str:
    return urljoin(base, html_lib.unescape(url).strip())


def parse_wolka_centrum(html: str, base_url: str) -> list[RawProduct]:
    """Parse the Magento grid used by wolka-centrum.eu/nowosci.html.

    Expected shape (verified against the live page):
      <li class="item product product-item">
        <a class="product-item-link" href="...">Name ... Kod: SKU</a>
        <div class="price-box">... data-price-amount="83" ... <span class="price">83,00 zł</span>
        <img class="product-image-photo" src="...">
      </li>
    """
    products: list[RawProduct] = []
    for block in PRODUCT_BLOCK_RE.findall(html or ""):
        link = LINK_RE.search(block)
        if not link:
            continue
        href, label = link.group(1), link.group(2)
        full = _clean_text(label)
        code = CODE_RE.search(full)
        if not code:
            continue
        sku = code.group(1).upper()
        name = full[: code.start()].strip(" \t-|·") or sku

        amount = PRICE_AMOUNT_RE.search(block)
        price = parse_price(amount.group(1) if amount else None)
        if price is None:
            text = PRICE_TEXT_RE.search(block)
            price = parse_price(text.group(1) if text else None)

        images = [_absolute(base_url, src) for src in IMG_RE.findall(block)]
        images += [_absolute(base_url, src) for src in TOOLTIP_RE.findall(block)]
        seen: set[str] = set()
        unique_images: list[str] = []
        for url in images:
            if url and url not in seen:
                seen.add(url)
                unique_images.append(url)

        note_match = LOCATION_ATTR_RE.search(block)
        products.append(
            RawProduct(
                sku=sku,
                name=name,
                price=price,
                source_url=_absolute(base_url, href),
                image_urls=unique_images[:4],
                is_new=bool(NEW_STICKER_RE.search(block)),
                is_out_of_stock=bool(OUT_OF_STOCK_RE.search(block)),
                location_note=note_match.group(1) if note_match else None,
            )
        )
    return products


def is_junk_sku(sku: str) -> bool:
    """Reject DDMMYY-<n> date codes and short/pure-numeric tokens."""
    sku = (sku or "").strip()
    if not sku or len(sku) < 4:
        return True
    if sku.isdigit():
        return True
    return detect_date_code(sku) is not None


def build_offer(
    raw: RawProduct,
    *,
    source_code: str,
    source_domain: str,
    source_name: str,
    category: str = DEFAULT_CATEGORY,
) -> dict | None:
    if raw.price is None:
        return None
    if is_junk_sku(raw.sku):
        return None

    hala = booth = stall_name = None
    if raw.location_note:
        location = resolve_location(raw.location_note)
        if location.ok:
            hala = location.zone
            booth = location.stall
            stall_name = f"{location.zone} / {location.stall}"

    description = f"Cena ze źródła: {raw.price:.2f} zł. Źródło: {raw.source_url}"
    if raw.is_new:
        description += " Nowy."
    if raw.location_note and stall_name:
        description += f" Lokalizacja: {raw.location_note}"

    item: dict[str, Any] = {
        "sku": raw.sku,
        "name": raw.name,
        "category": category,
        "pack_size": 1,
        "pack_price": float(raw.price),
        "supplier_unit_netto": float(raw.price),
        "sell_netto_pln": float(raw.price),
        "image_url": raw.image_urls[0] if raw.image_urls else "",
        "image_urls": list(raw.image_urls),
        "description": description,
        "stock_status": "out_of_stock" if raw.is_out_of_stock else "in_stock",
        "source_url": raw.source_url,
        # Invariants: source price only, no markup, no price rounding.
        "markup_percent": 0,
        "price_rounding": 0,
    }
    if hala:
        item["hala"] = hala
        item["booth"] = booth or ""
        item["stall_name"] = stall_name or ""
    return item


def dedupe_by_sku(items: Iterable[dict]) -> tuple[list[dict], int]:
    seen: set[str] = set()
    out: list[dict] = []
    duplicates = 0
    for item in items:
        sku = str(item.get("sku", "")).strip().upper()
        if not sku or sku in seen:
            duplicates += 1
            continue
        seen.add(sku)
        out.append(item)
    return out, duplicates


def fetch_page(
    session: requests.Session,
    url: str,
    slow: SlowMode,
    timeout: int = 20,
) -> tuple[str | None, str | None]:
    """Return (html, None) or (None, reason). Never raises for anti-bot pages."""
    slow.before_page()
    try:
        resp = session.get(url, timeout=timeout, allow_redirects=True)
    except requests.RequestException as exc:
        return None, f"REQUEST_ERROR_{type(exc).__name__}"
    if is_blocked_status(resp.status_code):
        return None, f"BLOCKED_HTTP_{resp.status_code}"
    if looks_like_captcha(getattr(resp, "text", "")[:4000]):
        return None, "BLOCKED_CAPTCHA"
    if resp.status_code != 200:
        return None, f"HTTP_{resp.status_code}"
    return resp.text, None


def crawl_source(
    session: requests.Session,
    source: Mapping[str, Any],
    *,
    max_items: int = DEFAULT_MAX_ITEMS,
    slow: SlowMode | None = None,
    timeout: int = 20,
    blacklist: Iterable[str] = (),
) -> CrawlResult:
    slow = slow or SlowMode()
    source_id = str(source.get("id") or "unknown")
    url = str(source.get("crawl_url") or source.get("probe_url") or "")
    if not url.startswith(("http://", "https://")):
        domain = str(source.get("domain") or "")
        host = domain.split("/")[0]
        url = f"https://{host}/" if host else ""

    result = CrawlResult(source_id=source_id)
    if not url:
        result.blocked = "MISSING_URL"
        return result

    html, reason = fetch_page(session, url, slow, timeout=timeout)
    result.pages = 1
    if html is None:
        result.blocked = reason
        return result

    parser_name = PARSERS.get(str(source.get("tier") or ""), "")
    parser = globals().get(parser_name, "") if parser_name else None
    if not callable(parser):
        result.blocked = f"NO_PARSER:{parser_name or 'UNKNOWN_TIER'}"
        return result

    raw_products = parser(html, url)
    result.found = len(raw_products)
    if not raw_products:
        return result

    blocked_domains = {d.lower().strip() for d in blacklist}
    source_host = (urlparse(url).netloc or "").lower()
    seen: set[str] = set()
    for raw in raw_products:
        if len(result.items) >= max_items:
            break
        # Blacklist applies to image hosts / cross-sources, never to the source
        # being crawled, otherwise wc/wh would reject their own catalog.
        if any(
            (urlparse(img).netloc or "").lower() != source_host
            and (urlparse(img).netloc or "").lower() in blocked_domains
            for img in raw.image_urls
        ):
            result.skipped_junk_sku += 1
            continue
        offer = build_offer(
            raw,
            source_code=str(source.get("id") or source_id),
            source_domain=str(source.get("domain") or source_host),
            source_name=str(source.get("name") or source_host),
        )
        if offer is None:
            if raw.price is None:
                result.skipped_no_price += 1
            else:
                result.skipped_junk_sku += 1
            continue
        if offer["sku"] in seen:
            result.skipped_duplicate += 1
            continue
        seen.add(offer["sku"])
        result.items.append(offer)

    result.emitted = len(result.items)
    return result


def write_jsonl(path: Path, items: Sequence[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as fh:
        for item in items:
            fh.write(json.dumps(item, ensure_ascii=False, separators=(",", ":")) + "\n")


def write_meta(path: Path, meta: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")


def run_crawl(
    sources: Mapping[str, Any],
    *,
    source_ids: Sequence[str],
    output: Path,
    meta_path: Path,
    max_items: int = DEFAULT_MAX_ITEMS,
    timeout: int = 20,
    session: requests.Session | None = None,
    slow: SlowMode | None = None,
    sleep=None,
) -> int:
    """Crawl the selected sources; write offers.jsonl + crawler_meta.json.

    Exit codes: 0 = success / no new items / anti-bot block (clear log),
    2 = configuration error (unknown source, bad args).
    """
    slow = slow or SlowMode()
    if sleep is not None:
        slow.sleep = sleep  # type: ignore[method-assign]
    session = session or requests.Session()
    session.headers.update({"User-Agent": DEFAULT_UA, "Accept-Language": "pl,en;q=0.8"})

    by_id = {str(s.get("id")): s for s in sources.get("sources", [])}
    selected = [by_id[sid] for sid in source_ids if sid in by_id]
    missing = [sid for sid in source_ids if sid not in by_id]
    if missing:
        print(f"UNKNOWN_SOURCE: {', '.join(missing)}", file=sys.stderr)
        return 2
    if not selected:
        print("NO_SOURCE_SELECTED", file=sys.stderr)
        return 2

    blacklist = sources.get("blacklist_domains", [])
    all_items: list[dict] = []
    meta_sources: list[dict] = []
    blocked_any = False
    found_total = 0

    for source in selected:
        remaining = max_items - len(all_items)
        if remaining <= 0:
            break
        result = crawl_source(
            session,
            source,
            max_items=min(max_items, remaining),
            slow=slow,
            timeout=timeout,
            blacklist=blacklist,
        )
        if result.blocked:
            blocked_any = True
            print(
                f"{result.source_id}: BLOCKED ({result.blocked}) — pauza, "
                f"nie rwanie anti-bot; 0 produktów w tym przebiegu"
            )
        else:
            print(
                f"{result.source_id}: found={result.found} emitted={result.emitted} "
                f"no_price={result.skipped_no_price} "
                f"junk_sku={result.skipped_junk_sku} dup={result.skipped_duplicate}"
            )
        all_items.extend(result.items)
        found_total += result.found
        meta_sources.append(
            {
                "id": result.source_id,
                "found": result.found,
                "emitted": result.emitted,
                "blocked": result.blocked,
            }
        )

    all_items, duplicates = dedupe_by_sku(all_items)
    if duplicates:
        print(f"DEDUP: removed {duplicates} duplicate SKU line(s)")

    blocked = blocked_any and not all_items
    if all_items:
        write_jsonl(output, all_items)
    else:
        output.unlink(missing_ok=True)
        print("CRAWL_EMPTY: offers.jsonl not written; ingest skipped this run")

    primary = selected[0]
    write_meta(
        meta_path,
        {
            "source_code": primary.get("id") if len(selected) == 1 else "multi",
            "source_domain": primary.get("domain") if len(selected) == 1 else "",
            "source_name": primary.get("name") if len(selected) == 1 else "",
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "total_found": found_total,
            "emitted": len(all_items),
            "blocked": blocked,
            "partial_block": blocked_any,
            "max_items": max_items,
            "sources": meta_sources,
        },
    )
    return 0
