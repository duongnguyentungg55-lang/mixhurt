"""Auto-build a validated 20-photo Facebook album manifest from live Hot Hit products.

Downloads real product images from the public storefront catalog API
(no secret keys required), converts every image to RGB JPEG <= 3.8 MB
(max 1920px), scrubs any price/VAT/supplier-domain leaks, enforces 14-day
SKU deduplication via a history JSON file, and validates the resulting
manifest with ``poster.validate_album``.
"""

from __future__ import annotations

import argparse
import io
import json
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urljoin

DEFAULT_SITE_URL = "https://mixhurtwolka.shop"
DEFAULT_COUNT = 20
DEFAULT_FETCH_LIMIT = 120
DEFAULT_HISTORY_DAYS = 14
MAX_IMAGE_SIDE = 1920
MAX_MEDIA_BYTES = 3_800_000
SAFE_SKU_RE = re.compile(r"^[A-Za-z0-9\-]{2,64}$")

FORBIDDEN_DOMAINS = (
    "ikonka.eu",
    "hurtowniawolka.com",
    "wolka-centrum.eu",
    "wolka24.com",
    "wolkahurt.pl",
    "wolkahurtownia.pl",
    "wukonghurtownia.pl",
    "ehurtwolka.pl",
    "centrumhurt.pl",
    "gdonline.pl",
    "e24wolka.eu",
    "asg3hurt.com",
    "hurtowniazabawek.pl",
    "hurtowniaprzemyslowa.pl",
    "wolkacentrum.eu",
    "media.wukonghurtownia.pl",
)

PRICE_SCRUB_RE = re.compile(
    r"(\b\d+[.,]?\d*\s*(zł|pln|eur|usd|€|\$|vnđ|vnd)\b|\bzłot(?:y|ych|e)\b|\b(vat|netto|brutto|cena|koszt)\b)",
    re.I,
)
DOMAIN_SCRUB_RE = re.compile("|".join(re.escape(d) for d in FORBIDDEN_DOMAINS), re.I)
HOT_BADGE_RE = re.compile(r"(hot\s*hit|hot|bestseller|nowo[śs][ćc]|top|promo)", re.I)

MAIN_POST_VARIANTS = [
    (
        "Nowa dostawa hurtowa prosto z Wólki Kosowskiej dla sklepów, butików oraz sprzedawców "
        "internetowych w całej Polsce i Unii Europejskiej. Przygotowaliśmy wyselekcjonowane modele "
        "odzieży, obuwia, akcesoriów, artykułów domowych i nowości sezonowych dostępnych w pełnych "
        "paczkach oraz kartonach. Szybka wysyłka realizowana jest w ciągu dwudziestu czterech godzin, "
        "a każde zamówienie kompletujemy bezpiecznie i starannie według indywidualnej listy klienta. "
        "Sprawdź dwadzieścia zdjęć w tym albumie, wybierz produkty dopasowane do swojego asortymentu "
        "i napisz wiadomość, aby otrzymać indywidualną ofertę hurtową dopasowaną do wielkości zamówienia. "
        "Zamówienia realizujemy dla partnerów biznesowych w całym kraju oraz za granicą. "
        "📦 🚚 🏷️ #MixHurtWolka #WolkaKosowska #HurtB2B #NowaDostawa"
    ),
    (
        "Świeża partia bestsellerów z centrum hurtowego w Wólce Kosowskiej już gotowa dla sklepów "
        "stacjonarnych, butików oraz sprzedawców online w Polsce i Europie. W dzisiejszym albumie "
        "zebraliśmy dwadzieścia popularnych pozycji z kategorii dom, moda, dodatki oraz artykuły "
        "codziennego użytku, które sprzedajemy w pełnych paczkach i kartonach. Wysyłamy sprawnie "
        "w ciągu doby od potwierdzenia listy, dbając o solidne pakowanie i szybką obsługę każdego "
        "partnera handlowego. Przejrzyj wszystkie zdjęcia poniżej, zanotuj interesujące kody produktów "
        "i odezwij się w wiadomości prywatnej po szczegóły oferty hurtowej oraz dostępność magazynową "
        "dla Twojego sklepu lub sprzedaży internetowej. "
        "✨ 📦 🛍️ #MixHurtWolka #WolkaKosowska #BestselleryB2B #HurtowniaPolska"
    ),
]


def scrub_text(text: str) -> str:
    """Remove any price/currency/VAT terms and supplier domains from public copy."""
    cleaned = PRICE_SCRUB_RE.sub("", text or "")
    cleaned = DOMAIN_SCRUB_RE.sub("", cleaned)
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip(" -|•,.;:")
    return cleaned


def _priority_key(product: dict[str, Any]) -> tuple[int, int, int]:
    badge = str(product.get("badge") or "")
    if re.search(r"(hot\s*hit|bestseller)", badge, re.I):
        tier = 2
    elif HOT_BADGE_RE.search(badge):
        tier = 1
    else:
        tier = 0
    is_d1 = 1 if str(product.get("imageUrl") or "").startswith("/api/media/") else 0
    updated_at = int(product.get("updatedAt") or product.get("createdAt") or 0)
    return (tier, is_d1, updated_at)


def load_recent_skus(history_path: Path | None, *, days: int = DEFAULT_HISTORY_DAYS, now: datetime | None = None) -> set[str]:
    if not history_path or not history_path.is_file():
        return set()
    try:
        data = json.loads(history_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return set()
    if not isinstance(data, dict):
        return set()
    cutoff = (now or datetime.now(timezone.utc)) - timedelta(days=days)
    recent: set[str] = set()
    for sku, ts in data.items():
        if not isinstance(ts, str):
            continue
        try:
            posted_at = datetime.fromisoformat(ts.replace("Z", "+00:00"))
        except ValueError:
            continue
        if posted_at >= cutoff:
            recent.add(str(sku).strip().upper())
    return recent


def save_posted_skus(history_path: Path, skus: list[str], *, now: datetime | None = None) -> None:
    history_path.parent.mkdir(parents=True, exist_ok=True)
    existing: dict[str, str] = {}
    if history_path.is_file():
        try:
            raw = json.loads(history_path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                existing = {str(k).upper(): str(v) for k, v in raw.items()}
        except (OSError, json.JSONDecodeError):
            existing = {}
    stamp = (now or datetime.now(timezone.utc)).isoformat().replace("+00:00", "Z")
    for sku in skus:
        existing[sku.upper()] = stamp
    history_path.write_text(json.dumps(existing, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def convert_to_jpeg(raw_bytes: bytes, dest_path: Path, *, max_side: int = MAX_IMAGE_SIDE, max_bytes: int = MAX_MEDIA_BYTES) -> int:
    """Decode arbitrary image bytes and save as a valid RGB JPEG <= max_bytes."""
    from PIL import Image, ImageOps

    with Image.open(io.BytesIO(raw_bytes)) as img:
        img = ImageOps.exif_transpose(img)
        if img.mode in ("RGBA", "LA", "P"):
            bg = Image.new("RGB", img.size, (255, 255, 255))
            rgba = img.convert("RGBA")
            bg.paste(rgba, mask=rgba.split()[-1])
            img = bg
        else:
            img = img.convert("RGB")
        if max(img.size) > max_side:
            img.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)

        dest_path.parent.mkdir(parents=True, exist_ok=True)
        for quality in (88, 80, 72, 64):
            buf = io.BytesIO()
            img.save(buf, format="JPEG", quality=quality, optimize=True)
            data = buf.getvalue()
            if len(data) <= max_bytes:
                dest_path.write_bytes(data)
                return len(data)
        raise ValueError(f"Converted image still exceeds {max_bytes} bytes")


def build_photo_caption(product: dict[str, Any], sku: str, site_url: str) -> str:
    raw_title = str(product.get("namePl") or product.get("name") or sku)
    title = scrub_text(raw_title)[:90] or f"Produkt hurtowy {sku}"
    category = scrub_text(str(product.get("category") or "Hurt B2B"))[:40]
    pack_size = product.get("packSize") or product.get("pack_size") or 1
    try:
        pack_num = max(1, int(pack_size))
    except (TypeError, ValueError):
        pack_num = 1
    deep_link = f"{site_url.rstrip('/')}/?produkt={sku}"
    lines = [
        f"📦 {title}",
        f"• Kod: {sku} | Kategoria: {category} | Pakiet: {pack_num} szt.",
        "• Wysyłka 24h PL & UE • Zapytaj o ofertę hurtową",
        f"👉 Link do produktu: {deep_link}",
    ]
    return "\n".join(lines)


def fetch_catalog(site_url: str, *, limit: int = DEFAULT_FETCH_LIMIT) -> list[dict[str, Any]]:
    from urllib.request import Request, urlopen

    all_products: list[dict[str, Any]] = []
    page = 1
    per_page = min(60, max(1, limit))
    while len(all_products) < limit:
        url = f"{site_url.rstrip('/')}/api/products?page={page}&limit={per_page}"
        req = Request(url, headers={"User-Agent": "MixHurtWolka-AlbumBuilder/1.0"})
        with urlopen(req, timeout=25) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        batch = payload.get("products") if isinstance(payload, dict) else payload
        if not isinstance(batch, list) or not batch:
            break
        all_products.extend(batch)
        if len(batch) < per_page:
            break
        page += 1
    return all_products[:limit]


def download_image(url: str, site_url: str) -> bytes:
    from urllib.request import Request, urlopen

    full_url = urljoin(site_url.rstrip("/") + "/", url)
    req = Request(full_url, headers={"User-Agent": "MixHurtWolka-AlbumBuilder/1.0"})
    with urlopen(req, timeout=25) as resp:
        return resp.read()


def build_manifest(
    products: list[dict[str, Any]],
    *,
    site_url: str = DEFAULT_SITE_URL,
    media_dir: Path,
    count: int = DEFAULT_COUNT,
    recent_skus: set[str] | None = None,
    downloader=download_image,
    now: datetime | None = None,
) -> dict[str, Any]:
    skip = {s.upper() for s in (recent_skus or set())}
    seen: set[str] = set()
    candidates: list[tuple[str, dict[str, Any]]] = []

    for prod in sorted(products, key=_priority_key, reverse=True):
        if not isinstance(prod, dict):
            continue
        if prod.get("isPublished", 1) in (0, False):
            continue
        sku = str(prod.get("sku") or "").strip().upper()
        if not sku or not SAFE_SKU_RE.match(sku):
            continue
        if sku in seen or sku in skip:
            continue
        image_url = str(prod.get("imageUrl") or prod.get("image_url") or "").strip()
        if not image_url:
            continue
        if DOMAIN_SCRUB_RE.search(image_url):
            continue
        seen.add(sku)
        candidates.append((sku, prod))

    photos: list[dict[str, str]] = []
    media_dir.mkdir(parents=True, exist_ok=True)
    for sku, prod in candidates:
        if len(photos) >= count:
            break
        image_url = str(prod.get("imageUrl") or prod.get("image_url") or "").strip()
        dest = media_dir / f"{sku}.jpg"
        try:
            raw = downloader(image_url, site_url)
            if len(raw) < 4_000:
                continue
            convert_to_jpeg(raw, dest)
        except Exception:
            if dest.exists():
                dest.unlink(missing_ok=True)
            continue
        photos.append(
            {
                "sku": sku,
                "file": f"{media_dir.name}/{sku}.jpg",
                "caption": build_photo_caption(prod, sku, site_url),
            }
        )

    if not photos:
        raise RuntimeError("No valid product photos could be prepared for the album manifest.")

    moment = now or datetime.now(timezone.utc)
    day_index = int(moment.timestamp()) // 86400
    main_post = MAIN_POST_VARIANTS[day_index % len(MAIN_POST_VARIANTS)]
    first_comment = "\n".join(
        [
            photos[0]["sku"],
            site_url.rstrip("/"),
            "https://m.me/61597170003642",
            "ul. Nadrzeczna 16, Wólka Kosowska (Pn-Sb 07:00-16:00)",
        ]
    )
    return {
        "album_title": f"Mix Hurt Wolka — Hot Hit B2B ({moment.strftime('%Y-%m-%d')})",
        "main_post": main_post,
        "photos": photos,
        "first_comment": first_comment,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build 20-photo FB album manifest from live Hot Hit catalog")
    parser.add_argument("--site-url", default=DEFAULT_SITE_URL)
    parser.add_argument("--out", default="fb-album-poster/manifest.json")
    parser.add_argument("--media-dir", default="fb-album-poster/media")
    parser.add_argument("--count", type=int, default=DEFAULT_COUNT)
    parser.add_argument("--fetch-limit", type=int, default=DEFAULT_FETCH_LIMIT)
    parser.add_argument("--history", default="fb-album-poster/out/posted_history.json")
    parser.add_argument("--record-history", action="store_true")
    args = parser.parse_args(argv)

    out_path = Path(args.out)
    media_dir = Path(args.media_dir)
    history_path = Path(args.history) if args.history else None

    recent = load_recent_skus(history_path)
    products = fetch_catalog(args.site_url, limit=args.fetch_limit)
    manifest = build_manifest(
        products,
        site_url=args.site_url,
        media_dir=media_dir,
        count=max(1, min(20, args.count)),
        recent_skus=recent,
    )

    # Validate using poster.py source of truth
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import poster

    resolved = poster._resolve_media_paths(manifest, out_path.resolve().parent)
    errors = poster.validate_album(resolved)
    if errors:
        for err in errors:
            print(f"VALIDATION_ERROR: {err}", file=sys.stderr)
        return 2

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    if args.record_history and history_path is not None:
        save_posted_skus(history_path, [p["sku"] for p in manifest["photos"]])
    print(f"MANIFEST_OK: photos={len(manifest['photos'])} out={out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
