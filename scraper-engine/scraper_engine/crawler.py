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
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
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
PARSERS: dict[str, str] = {
    "T2_HTML": "parse_wolka_centrum",
    "T1_XML": "parse_xml_feed",
}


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
    priority: int = 2
    badge: str = ""
    pack_size: int = 1
    price_basis: str = "per_pack"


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


def _badge_from_text(text: str) -> str:
    """Return a public priority badge when the source marks a hot/new item."""
    upper = (text or "").upper()
    if "HOT HIT" in upper:
        return "HOT HIT"
    if "BESTSELLER" in upper:
        return "BESTSELLER"
    if "NOWOŚĆ" in upper or "NOWOSĆ" in upper or "NEW ARRIVAL" in upper:
        return "NOWOŚĆ"
    return ""


PAIR_UNIT_RE = re.compile(
    r"(?<![\d.,])(\d+)\s*(?:par|para|pary|szt|sztuk|szt\.)", re.I
)


def _pack_size_from_text(text: str) -> int:
    """Extract a pack size from 'Paczka: 12', 'opak. 12 szt', '(40 szt)', '40 par'."""
    value = (text or "").strip()
    patterns = (
r"(?:paczka|opak\.?|komplet)\s*:?\s*(\d+)\s*(?:szt|szt\.|sztuk)?",
r",\s*(\d+)\s*szt",
r"\((\d+)\s*szt",
        )
    for pattern in patterns:
        match = re.search(pattern, value, re.I)
        if match:
            try:
                size = int(match.group(1))
            except ValueError:
                continue
            if size > 0:
                return size
    pair = PAIR_UNIT_RE.search(value)
    if pair:
        try:
            size = int(pair.group(1))
        except ValueError:
            size = 0
        if size > 0:
            return size
    return 1


def _numeric_sku(prefix: str, value: str) -> str:
    """Prefix pure-numeric supplier IDs so is_junk_sku does not reject them."""
    sku = re.sub(r"\s+", "", value or "")
    if sku.isdigit() and len(sku) >= 4:
        return f"{prefix.upper()}-{sku}"
    return sku.strip().upper()


def _attr(pattern: str, text: str, flags: int = re.I | re.S) -> str | None:
    match = re.search(pattern, text or "", flags)
    if not match:
        return None
    return _clean_text(match.group(1))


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


BRUTTO_RE = re.compile(r"\(brutto\)", re.I)
VAT_BRUTTO_FACTOR = Decimal("1.23")


def brutto_to_netto_pack(pack_price: Decimal, pack_size: int) -> Decimal:
    """Convert a gross per-pack price to netto per pack, cent precision.

    Example: 5.90 gross / 6 szt -> unit gross 0.98 -> unit netto 0.80 -> 4.80 netto per pack.
    Idempotent-safe: callers must still guard with the pre-change price.
    """
    if pack_size < 1:
        pack_size = 1
    unit_gross = (pack_price / Decimal(pack_size)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    unit_netto = (unit_gross / VAT_BRUTTO_FACTOR).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return (unit_netto * Decimal(pack_size)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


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


def parse_hw(html: str, base_url: str) -> list[RawProduct]:
    """Parse hurtowniawolka.com product grid (WordPress/WooCommerce).

    Markup: div.product-item > h2.product-title, p.product-price (WooCommerce),
    p.product-paczka ('Paczka: 12'), img[alt] ending with '/ paczka <SKU>'.
    """
    products: list[RawProduct] = []
    starts = [m.start() for m in re.finditer(r'<div class="product-item">', html, re.I)]
    for index, start in enumerate(starts):
        end = starts[index + 1] if index + 1 < len(starts) else len(html)
        block = html[start:end]
        title = _attr(r'<h2 class="product-title">(.*?)</h2>', block)
        alt = _attr(r"<img[^>]*alt=[\"']([^\"']*)", block)
        price_text = _attr(r'<p class="product-price">(.*?)</p>', block)
        price = parse_price(price_text)
        pack = _pack_size_from_text(_attr(r'<p class="product-paczka">(.*?)</p>', block) or "")
        sku_match = re.search(r"paczka\s+(\d{4,})", f"{title} {alt}", re.I)
        sku = _numeric_sku("hw", sku_match.group(1) if sku_match else "")
        if not sku:
            continue
        image = _attr(r"<img[^>]*src=[\"']([^\"']+)", block)
        link = _attr(r"<a[^>]+class=\"product-link\"[^>]*href=[\"']([^\"']+)", block)
        badge = _badge_from_text(block)
        products.append(
            RawProduct(
                sku=sku,
                name=title or sku,
                price=price,
                source_url=_absolute(base_url, link or base_url),
                image_urls=[_absolute(base_url, image)] if image else [],
                pack_size=pack,
                price_basis="per_pack",
                priority=1 if badge else 2,
                badge=badge,
            )
        )
    return products


def parse_wh(html: str, base_url: str) -> list[RawProduct]:
    """Parse wolkahurt.pl grid (custom .product_item cards)."""
    products: list[RawProduct] = []
    starts = [m.start() for m in re.finditer(r"<li[^>]*class=['\"]product_item['\"]", html, re.I)]
    for index, start in enumerate(starts):
        end = starts[index + 1] if index + 1 < len(starts) else len(html)
        block = html[start:end]
        title = _attr(
            r"<div[^>]*class=['\"]product-title['\"][^>]*>.*?<a[^>]*>(.*?)</a>",
            block,
        )
        price_text = _attr(r"<div[^>]*class=['\"]product-price['\"][^>]*>(.*?)</div>", block)
        price = parse_price(price_text)
        link = _attr(r"href=['\"]([^'\"]+)['\"]", block)
        sku_match = re.search(r"detail-(\d+)", link or "", re.I)
        sku = _numeric_sku("wh", sku_match.group(1) if sku_match else "")
        if not sku:
            continue
        image = _attr(r"<img[^>]+src=['\"]([^'\"]+)", block)
        badge = _badge_from_text(block)
        products.append(
            RawProduct(
                sku=sku,
                name=title or sku,
                price=price,
                source_url=_absolute(base_url, link or base_url),
                image_urls=[_absolute(base_url, image)] if image else [],
                pack_size=_pack_size_from_text(title or ""),
                price_basis="per_pack",
                priority=1 if badge else 2,
                badge=badge,
            )
        )
    return products


def parse_wht(html: str, base_url: str) -> list[RawProduct]:
    """Parse wolkahurtownia.pl PrestaShop miniatures (article.product-miniature)."""
    products: list[RawProduct] = []
    starts = [m.start() for m in re.finditer(r"<article[^>]*class=\"[^\"]*\bproduct-miniature\b[^\"]*\"", html, re.I)]
    for index, start in enumerate(starts):
        end = starts[index + 1] if index + 1 < len(starts) else len(html)
        block = html[start:end]
        name = _attr(r"<p class=\"product-name\"[^>]*>(.*?)</p>", block)
        alt = _attr(r"<img[^>]*alt=[\"']([^\"']*)", block)
        sku_match = re.search(r"kod\s+([A-Za-z0-9-]+)", f"{name} {alt}", re.I)
        if not sku_match:
            id_match = re.search(r"data-id-product=[\"'](\d+)", block, re.I)
            sku = _numeric_sku("wht", id_match.group(1) if id_match else "")
        else:
            sku = sku_match.group(1).strip().upper()
        if not sku:
            continue
        price_text = _attr(r"<span class=\"price product-price\">(.*?)</span>", block)
        if price_text is None:
            price_text = _attr(r"<span[^>]*class=\"[^\"]*\bprice\b[^\"]*\"[^>]*>(.*?)</span>", block)
        price = parse_price(price_text)
        image = _attr(r"data-original\s*=\s*['\"]([^'\"]+)", block) or _attr(
            r"<img[^>]+src=['\"](https?[^'\"]+)", block
        )
        link = _attr(r"<a[^>]+href=[\"']([^\"']+)['\"][^>]*>", block)
        badge = _badge_from_text(block)
        products.append(
            RawProduct(
                sku=sku,
                name=name or alt or sku,
                price=price,
                source_url=_absolute(base_url, link or base_url),
                image_urls=[_absolute(base_url, image)] if image and not image.startswith("data:image") else [],
                pack_size=_pack_size_from_text(name or alt or ""),
                price_basis="per_pack",
                priority=1 if badge else 2,
                badge=badge,
            )
        )
    return products


def parse_wk(html: str, base_url: str) -> list[RawProduct]:
    """Parse wukonghurtownia.pl Tailwind product cards (SKU + opak. + netto)."""
    products: list[RawProduct] = []
    starts = [m.start() for m in re.finditer(r"SKU\s*<!--", html, re.I)]
    for index, start in enumerate(starts):
        end = starts[index + 1] if index + 1 < len(starts) else len(html)
        chunk = html[start:end]
        sku_match = re.search(
            r"SKU\s*<!--\s*-->(?P<sku>[^<]{1,80}?)<!--\s*-->\s*·\s*opak\.\s*(?P<pack>\d+)\s*szt",
            chunk,
            re.I | re.S,
        )
        if not sku_match:
            continue
        name_match = re.search(
            r"opak\.\s*\d+\s*szt</div><div[^>]*>(?P<name>[^<]{5,300}?)</div>",
            chunk,
            re.I | re.S,
        )
        price_match = re.search(
            r"font-bold[^>]*>(?P<price>[0-9][0-9\s.,]*)<!--\s*-->\s*zł",
            chunk,
            re.I | re.S,
        )
        image_match = re.search(r"https://media\.wukonghurtownia\.pl/[^\"'\\\s]+?\.webp", chunk, re.I)
        link_match = re.search(r"href=\"([^\"]*/produkt/[^\"]+)\"", chunk, re.I)
        sku = sku_match.group("sku").strip().upper()
        if not sku:
            continue
        sku = _numeric_sku("wk", sku)
        price = parse_price(price_match.group("price")) if price_match else None
        badge = _badge_from_text(chunk)
        products.append(
            RawProduct(
                sku=sku,
                name=name_match.group("name").strip() if name_match else sku,
                price=price,
                source_url=_absolute(base_url, link_match.group(1) if link_match else base_url),
                image_urls=[_absolute(base_url, image_match.group(0))] if image_match else [],
                pack_size=int(sku_match.group("pack")),
                price_basis="per_pack",
                priority=1 if badge else 2,
                badge=badge,
            )
        )
    return products


def parse_ikonka(html: str, base_url: str) -> list[RawProduct]:
    """Parse ikonka.eu product boxes (SKU in .product-info, price may be hidden)."""
    if html.lstrip().lower().startswith("<?xml") or "<product" in html[:4000].lower():
        return parse_xml_feed(html, base_url)
    products: list[RawProduct] = []
    starts = [m.start() for m in re.finditer(r"<div[^>]*class=\"[^\"]*\bproduct-box\b[^\"]*\"", html, re.I)]
    for index, start in enumerate(starts):
        end = starts[index + 1] if index + 1 < len(starts) else len(html)
        block = html[start:end]
        sku_match = re.search(
            r"<ul[^>]*class=\"[^\"]*\bproduct-info\b[^\"]*\"[^>]*>\s*<li>\s*<span>([^<]+)</span>",
            block,
            re.I | re.S,
        )
        sku = sku_match.group(1).strip().upper() if sku_match else ""
        if not sku:
            id_match = re.search(r"data-product-id=[\"'](\d+)", block, re.I)
            sku = _numeric_sku("ik", id_match.group(1) if id_match else "")
        if not sku:
            continue
        name = _attr(r"<h3 class=\"product-name\">(.*?)</h3>", block)
        image = _attr(r"<img[^>]+src=[\"'](https?[^'\"]+)", block)
        price_text = _attr(r"<span class=\"base-price\"[^>]*>(.*?)</span>", block)
        if price_text is None or not price_text.strip():
            price_text = _attr(r"<span class=\"price\"[^>]*>(.*?)</span>", block)
        price = parse_price(price_text)
        link = _attr(r"data-type=\"product-url\" href=\"([^\"]+)\"", block)
        badge = _badge_from_text(block)
        products.append(
            RawProduct(
                sku=sku,
                name=name or sku,
                price=price,
                source_url=_absolute(base_url, link or base_url),
                image_urls=[_absolute(base_url, image)] if image else [],
                pack_size=1,
                price_basis="per_pack",
                priority=1 if badge else 2,
                badge=badge,
            )
        )
    return products


def parse_eh(html: str, base_url: str) -> list[RawProduct]:
    """Parse ehurtwolka.pl figure cards (price per piece, pack in title)."""
    products: list[RawProduct] = []
    starts = [m.start() for m in re.finditer(r"<figure[^>]*class=\"[^\"]*\bcard-product-grid\b[^\"]*\"", html, re.I)]
    for index, start in enumerate(starts):
        end = starts[index + 1] if index + 1 < len(starts) else len(html)
        block = html[start:end]
        id_match = re.search(r"image_view(\d+)", block, re.I) or re.search(r"(\d{6,})", block)
        sku = _numeric_sku("eh", id_match.group(1) if id_match else "")
        if not sku:
            continue
        name = _attr(r"class=\"title mb-2\"[^>]*>(.*?)</a>", block)
        price_text = _attr(
            r"<div class=\"price-wrap\">.*?<span[^>]*class=\"price\"[^>]*>(.*?)</span>",
            block,
        )
        price = parse_price(price_text)
        image = _attr(r"<img[^>]+src=[\"'](https?[^'\"]+)", block)
        link = _attr(r"href=[\"'](https?[^'\"]+)['\"]", block)
        badge = _badge_from_text(block)
        per_unit = bool(re.search(r"/za\s+sztukę|za\s+sztukę", block, re.I))
        products.append(
            RawProduct(
                sku=sku,
                name=name or sku,
                price=price,
                source_url=_absolute(base_url, link or base_url),
                image_urls=[_absolute(base_url, image)] if image else [],
                pack_size=_pack_size_from_text(name or ""),
                price_basis="per_unit" if per_unit else "per_pack",
                priority=1 if badge else 2,
                badge=badge,
            )
        )
    return products


def parse_xml_feed(html: str, base_url: str) -> list[RawProduct]:
    """Minimal XML feed parser for T1_XML sources (product/item nodes)."""
    import xml.etree.ElementTree as ET

    try:
        root = ET.fromstring(html)
    except ET.ParseError:
        return []

    def text_of(node: ET.Element, *names: str) -> str | None:
        for child in node.iter():
            tag = child.tag.split("}")[-1].lower()
            if tag in names and (child.text or "").strip():
                return child.text.strip()
        return None

    products: list[RawProduct] = []
    for node in root.iter():
        tag = node.tag.split("}")[-1].lower()
        if tag not in {"product", "item", "offers"}:
            continue
        sku = text_of(node, "sku", "code", "partnumber", "id")
        name = text_of(node, "name", "title")
        price = parse_price(text_of(node, "price", "value"))
        image = text_of(node, "image", "image_url", "picture")
        if not sku or price is None:
            continue
        products.append(
            RawProduct(
                sku=_numeric_sku("xml", sku),
                name=name or sku,
                price=price,
                source_url=base_url,
                image_urls=[_absolute(base_url, image)] if image else [],
                pack_size=1,
                price_basis="per_pack",
                priority=1 if _badge_from_text(name or "") else 2,
                badge=_badge_from_text(name or ""),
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
    pack_size: int | None = None,
    price_basis: str | None = None,
    priority: int | None = None,
    badge: str | None = None,
) -> dict | None:
    if raw.price is None:
        return None
    if is_junk_sku(raw.sku):
        return None

    pack = int(pack_size or raw.pack_size or 1)
    if pack < 1:
        pack = 1
    basis = price_basis or raw.price_basis or "per_pack"
    if basis == "per_unit" and pack > 1:
        pack_price = raw.price * pack
        price_text = f"{raw.price:.2f} zł/szt. × {pack} = {pack_price:.2f} zł/paczka"
    else:
        pack_price = raw.price
        price_text = f"{raw.price:.2f} zł"

    hala = booth = stall_name = None
    if raw.location_note:
        location = resolve_location(raw.location_note)
        if location.ok:
            hala = location.zone
            booth = location.stall
            stall_name = f"{location.zone} / {location.stall}"

    description = f"Cena ze źródła: {price_text}. Źródło: {raw.source_url}"
    if raw.is_new:
        description += " Nowy."
    if raw.location_note and stall_name:
        description += f" Lokalizacja: {raw.location_note}"

    item: dict[str, Any] = {
        "sku": raw.sku,
        "name": raw.name,
        "category": category,
        "pack_size": pack,
        "pack_price": float(pack_price),
        "supplier_unit_netto": float(raw.price),
        "sell_netto_pln": float(raw.price),
        "image_url": raw.image_urls[0] if raw.image_urls else "",
        "image_urls": list(raw.image_urls),
        "description": description,
        "stock_status": "out_of_stock" if raw.is_out_of_stock else "in_stock",
        "source_url": raw.source_url,
        "priority": int(priority if priority is not None else (1 if (badge or raw.badge) else 2)),
        "badge": badge or raw.badge or "",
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

    parser_name = str(source.get("parser") or PARSERS.get(str(source.get("tier") or ""), ""))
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
    offers: list[dict] = []
    seen: set[str] = set()
    for raw in raw_products:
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
            pack_size=raw.pack_size,
            price_basis=raw.price_basis,
            priority=raw.priority,
            badge=raw.badge,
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
        offers.append(offer)

    # HOT_HIT_FIRST: hot/new/bestseller items fill the per-source budget before
        # ordinary rows. Ties keep the source order (stable sort).
        offers.sort(key=lambda item: int(item.get("priority", 2)))
    result.items = offers[:max_items]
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


def resolve_source_ids(sources: Mapping[str, Any], source: str) -> list[str]:
    """Resolve a --source value; "all" uses the curated sources.json order.

    Explicit IDs/comma lists keep the requested order and are de-duped.
    """
    ordered = [str(s.get("id")) for s in sources.get("sources", [])]
    available = set(ordered)
    ids = ordered if source == "all" else [part.strip() for part in source.split(",") if part.strip()]
    unknown = [sid for sid in ids if sid not in available]
    if unknown:
        print(f"UNKNOWN_SOURCE: {', '.join(unknown)}", file=sys.stderr)
        raise SystemExit(2)
    seen: set[str] = set()
    unique: list[str] = []
    for sid in ids:
        if sid not in seen:
            seen.add(sid)
            unique.append(sid)
    return unique


def write_index(path: Path, index: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(index, ensure_ascii=False, indent=2), encoding="utf-8")


def run_crawl(
    sources: Mapping[str, Any],
    *,
    source_ids: Sequence[str],
    output: Path,
    meta_path: Path,
        max_items: int = DEFAULT_MAX_ITEMS,
        per_source_max: int | None = None,
        index_path: Path | None = None,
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
    source_records: list[dict] = []
    sku_source: dict[str, str] = {}
    blocked_any = False
    found_total = 0

    for source in selected:
        remaining = max_items - len(all_items)
        if remaining <= 0:
            break
        limit = max_items
        if per_source_max is not None:
            limit = min(limit, per_source_max)
        limit = min(limit, remaining)
        result = crawl_source(
            session,
            source,
            max_items=max(1, limit),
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
        for item in result.items:
            sku_source.setdefault(str(item.get("sku", "")).strip().upper(), result.source_id)
        all_items.extend(result.items)
        found_total += result.found
        skipped_total = (
            result.skipped_no_price + result.skipped_junk_sku + result.skipped_duplicate
        )
        source_records.append(
            {
                "id": result.source_id,
                "source_code": result.source_id,
                "source_domain": str(source.get("domain") or ""),
                "source_name": str(source.get("name") or source.get("domain") or result.source_id),
                "found": result.found,
                "emitted": result.emitted,
                "skipped_no_price": result.skipped_no_price,
                "skipped_junk_sku": result.skipped_junk_sku,
                "skipped_duplicate": result.skipped_duplicate,
                "skipped": skipped_total,
                "blocked": bool(result.blocked),
                "blocked_reason": result.blocked,
            }
        )

    all_items, duplicates = dedupe_by_sku(all_items)
    if duplicates:
        print(f"DEDUP: removed {duplicates} duplicate SKU line(s)")

    skipped_total = sum(int(record.get("skipped") or 0) for record in source_records)
    if all_items:
        write_jsonl(output, all_items)
    else:
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text("", encoding="utf-8")
        print("CRAWL_EMPTY: offers.jsonl written with 0 rows")

    index_sources: list[dict] = []
    for record in source_records:
        skus = [
            item.get("sku")
            for item in all_items
            if sku_source.get(str(item.get("sku", "")).strip().upper()) == record["id"]
        ]
        index_sources.append({**record, "skus": skus, "total_source_items": record["found"]})

    if index_path is not None:
        write_index(
            index_path,
            {
                "generated_at": datetime.now(timezone.utc).isoformat(),
                "sources": index_sources,
            },
        )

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
            "skipped": skipped_total,
            "blocked": blocked_any and not all_items,
            "partial_block": blocked_any,
            "blocked_sources": [record["id"] for record in source_records if record.get("blocked")],
            "max_items": max_items,
            "per_source_max": per_source_max,
            "sources": source_records,
        },
    )
    return 0
