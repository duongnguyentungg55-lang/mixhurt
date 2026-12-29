"""Read-only public catalog loader for Mix Hurt Wolka (no direct D1 access)."""

from __future__ import annotations

import io
import json
import re
import time
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urljoin, urlparse
from urllib.request import Request, urlopen

from constants import (
    BADGE_ACCENT_RGB,
    BADGE_BG_RGB,
    BLOCKED_SUPPLIER_DOMAINS,
    MAX_IMAGE_SIDE,
    MAX_MEDIA_BYTES,
    MHW_SKU_RE,
    MIN_MEDIA_BYTES,
    POLISH_DIACRITICS_RE,
    SITE_URL,
    SYNTHETIC_SKU_RE,
)
from validator import find_domain_leaks, normalize_for_scan, sanitize_text

USER_AGENT = "MixHurtWolka-FBAutopilot/1.0"

_NAV_STOPWORDS = frozenset(
    {
        "nowości",
        "bestsellery",
        "sprzedaż hurtowa",
        "hurtownia",
        "kontakt",
        "o nas",
        "regulamin",
        "polityka prywatności",
        "dostawa",
        "zwroty",
        "produkty",
        "kategorie",
        "sklep",
        "promocje",
    }
)

_JUNK_IMAGE_HINTS = (
    "unsplash.com",
    "polish.png",
    "nobckgr",
    "placeholder",
    "no-image",
    "/logo",
    "/icon",
    "/flag",
    "avatar",
)

_COMPETITOR_WATERMARK_HINTS = (
    "watermark",
    "logo_hurt",
    "ehurtwolka",
    "wukong",
    "ikonka",
    "wolka24",
    "wolkahurt",
    "wolka-centrum",
    "wolkacentrum",
    "hurtowniawolka",
    "centrumhurt",
    "gdonline",
    "e24wolka",
    "asg3hurt",
    "hurtowniazabawek",
    "hurtowniaprzemyslowa",
)


@dataclass
class PublicProduct:
    """Normalized read-only product record stripped of all pricing/supplier internals."""

    sku: str
    name_pl: str
    category: str
    pack_size: int
    pack_unit: str
    pack_spec: str
    image_url: str
    images: list[str]
    badge: str
    stock: str
    desc_pl: str
    variant: str
    updated_at_ms: int
    created_at_ms: int
    has_brand_badge: bool
    source: str
    metadata: dict[str, Any] = field(default_factory=dict)


# Module-level RAM cache (persists during process run, never writes to D1)
_RAM_CACHE: dict[str, tuple[float, list[PublicProduct]]] = {}


def clear_catalog_cache() -> None:
    """Clear in-memory catalog cache (used in tests or forced refresh)."""
    _RAM_CACHE.clear()


def _default_http_get(url: str, timeout: int = 20) -> tuple[int, dict[str, str], bytes]:
    req = Request(url, headers={"User-Agent": USER_AGENT})
    with urlopen(req, timeout=timeout) as resp:
        headers = {k.lower(): v for k, v in resp.headers.items()}
        return int(getattr(resp, "status", 200)), headers, resp.read()


def _parse_timestamp_ms(raw: Any) -> int:
    if raw is None or raw == "":
        return 0
    if isinstance(raw, (int, float)):
        val = int(raw)
        if val <= 0:
            return 0
        # Convert epoch seconds to ms if < 10^12
        return val * 1000 if val < 1_000_000_000_000 else val
    if isinstance(raw, str):
        stripped = raw.strip()
        if stripped.isdigit():
            return _parse_timestamp_ms(int(stripped))
        try:
            from datetime import datetime, timezone

            iso = stripped[:-1] + "+00:00" if stripped.endswith("Z") else stripped
            dt = datetime.fromisoformat(iso)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return int(dt.timestamp() * 1000)
        except ValueError:
            return 0
    return 0


def _infer_pack_unit(raw: dict[str, Any]) -> str:
    combined = " ".join(
        str(raw.get(k) or "") for k in ("pack_unit", "packUnit", "variant", "desc", "description", "name")
    ).lower()
    if re.search(r"\bpalet[ay]?\b", combined):
        return "palety"
    if re.search(r"\bkarton(?:y|ów|ie)?\b", combined):
        return "kartony"
    return "pakiety"


def is_clean_image_url(url: str, site_url: str = SITE_URL) -> bool:
    raw = (url or "").strip()
    if not raw:
        return False
    lower = normalize_for_scan(raw).lower()
    if any(hint in lower for hint in _JUNK_IMAGE_HINTS):
        return False
    if any(hint in lower for hint in _COMPETITOR_WATERMARK_HINTS):
        return False
    if find_domain_leaks(lower):
        return False

    if (
        raw.startswith("/api/media/")
        or raw.startswith("/api/img/")
        or raw.startswith("/cdn-img/")
        or raw.startswith("/pimg/")
    ):
        return True

    parsed = urlparse(raw)
    if parsed.scheme != "https":
        return False
    host = (parsed.hostname or "").lower()
    site_host = (urlparse(site_url).hostname or "mixhurtwolka.shop").lower()
    if host == site_host or host.endswith(f".{site_host}"):
        return True
    if host.endswith(".r2.dev") or host.endswith(".r2.cloudflarestorage.com"):
        return True
    return False


def _extract_images(raw: dict[str, Any], site_url: str) -> list[str]:
    urls: list[str] = []
    for key in ("images", "imageUrls", "image_urls", "gallery"):
        val = raw.get(key)
        if isinstance(val, list):
            for entry in val:
                if isinstance(entry, str) and entry.strip():
                    urls.append(entry.strip())
                elif isinstance(entry, dict):
                    u = str(entry.get("url") or entry.get("imageUrl") or "").strip()
                    if u:
                        urls.append(u)
    primary = str(raw.get("imageUrl") or raw.get("image_url") or raw.get("image") or "").strip()
    if primary:
        urls.insert(0, primary)

    deduped: list[str] = []
    seen: set[str] = set()
    for u in urls:
        if u not in seen and is_clean_image_url(u, site_url=site_url):
            seen.add(u)
            deduped.append(u)
    return deduped


def _is_valid_polish_name(name: str) -> bool:
    clean = (name or "").strip()
    if len(clean) < 6:
        return False
    if re.search(r"<[^>]*>", clean):
        return False
    if re.search(r"&(?:lt|gt|amp|#\d+);", clean, re.I):
        return False
    if clean.lower() in _NAV_STOPWORDS:
        return False
    if not POLISH_DIACRITICS_RE.search(clean):
        return False
    return True


def _has_competitor_watermark_flag(raw: dict[str, Any]) -> bool:
    if raw.get("has_competitor_watermark") or raw.get("competitor_watermark"):
        return True
    wm_text = str(raw.get("watermark") or raw.get("watermark_source") or "").lower()
    if any(h in wm_text for h in _COMPETITOR_WATERMARK_HINTS):
        return True
    if find_domain_leaks(wm_text):
        return True
    return False


def _has_valid_badge_flag(raw: dict[str, Any], primary_img: str) -> bool:
    # Explicit rejection if caller/metadata explicitly marks badge invalid
    if raw.get("has_brand_badge") is False or raw.get("badge_verified") is False:
        return False
    if raw.get("has_brand_badge") is True or raw.get("badge_verified") is True:
        return True
    # First-party Mix Hurt Wolka media routes (/api/media/, /pimg/, mixhurtwolka.shop)
    # are owned clean media; our image preparer also ensures #181B20 / #9CD400 badge on export.
    return is_clean_image_url(primary_img)


def normalize_public_product(
    raw: dict[str, Any],
    *,
    source: str,
    site_url: str = SITE_URL,
) -> PublicProduct | None:
    """Validate and normalize a raw catalog item. Returns None if ineligible."""
    if not isinstance(raw, dict):
        return None
    if raw.get("isPublished", 1) in (0, False, "0", "false"):
        return None
    if raw.get("isArchived", 0) in (1, True, "1", "true"):
        return None

    stock = str(raw.get("stock") or raw.get("availability") or "Dostępny").strip()
    if re.search(r"\b(brak|niedostępn|out\s*of\s*stock|wyprzedan)\b", stock, re.I):
        return None

    sku = str(raw.get("sku") or "").strip().upper()
    if not sku or not MHW_SKU_RE.match(sku) or SYNTHETIC_SKU_RE.search(sku):
        return None

    if _has_competitor_watermark_flag(raw):
        return None

    raw_name = str(raw.get("namePl") or raw.get("name_pl") or raw.get("name") or "").strip()
    name_pl = sanitize_text(raw_name, strip_all_urls=True)
    if not _is_valid_polish_name(name_pl):
        return None

    raw_cat = str(raw.get("category") or "").strip()
    category = sanitize_text(raw_cat, strip_all_urls=True)
    if not category:
        return None

    pack_raw = raw.get("packSize") or raw.get("pack_size") or 0
    try:
        pack_size = int(pack_raw)
    except (TypeError, ValueError):
        return None
    if pack_size < 1:
        return None

    pack_unit = _infer_pack_unit(raw)
    pack_spec = f"{pack_unit} ({pack_size} szt.)"

    # Reject if size metadata explicitly exceeds 3.8 MB
    raw_size = raw.get("imageBytes") or raw.get("image_bytes") or raw.get("byte_size")
    if raw_size is not None:
        try:
            if int(raw_size) > MAX_MEDIA_BYTES:
                return None
        except (TypeError, ValueError):
            pass

    images = _extract_images(raw, site_url=site_url)
    if not images:
        return None
    primary_image = images[0]
    if not _has_valid_badge_flag(raw, primary_image):
        return None

    desc_raw = str(raw.get("desc") or raw.get("description") or "")
    desc_pl = sanitize_text(desc_raw, strip_all_urls=True)
    variant = sanitize_text(str(raw.get("variant") or ""), strip_all_urls=True)
    badge = sanitize_text(str(raw.get("badge") or "NOWOŚĆ"), strip_all_urls=True) or "NOWOŚĆ"

    created_ms = _parse_timestamp_ms(raw.get("createdAt") or raw.get("created_at"))
    updated_ms = _parse_timestamp_ms(raw.get("updatedAt") or raw.get("updated_at")) or created_ms

    # Note: packPrice / supplier_unit_netto / source_url / hala / boks are intentionally omitted!
    return PublicProduct(
        sku=sku,
        name_pl=name_pl,
        category=category,
        pack_size=pack_size,
        pack_unit=pack_unit,
        pack_spec=pack_spec,
        image_url=primary_image,
        images=images,
        badge=badge,
        stock=stock,
        desc_pl=desc_pl,
        variant=variant,
        updated_at_ms=updated_ms,
        created_at_ms=created_ms,
        has_brand_badge=True,
        source=source,
    )


def parse_merkandi_xml(xml_text: str) -> list[dict[str, Any]]:
    """Parse public /feeds/merkandi.xml into raw product dicts."""
    root = ET.fromstring(xml_text)
    items: list[dict[str, Any]] = []
    for node in root.findall(".//item"):
        def _txt(tag: str) -> str:
            el = node.find(tag)
            return el.text.strip() if el is not None and el.text else ""

        sku = _txt("sku")
        name = _txt("name")
        category = _txt("category") or "Akcesoria"
        desc = _txt("description")
        pack_size = _txt("pack_size") or "1"
        availability = _txt("availability") or "in stock"
        image = _txt("image") or _txt("image_url") or _txt("img")
        if not image:
            # Check <images><image>...</image></images> if present
            img_list = [el.text.strip() for el in node.findall(".//images/image") if el.text and el.text.strip()]
            image = img_list[0] if img_list else ""
        else:
            img_list = [image]
        items.append(
            {
                "sku": sku,
                "name": name,
                "category": category,
                "desc": desc,
                "packSize": pack_size,
                "stock": availability,
                "imageUrl": image,
                "images": img_list,
            }
        )
    return items


def detect_brand_badge_colors(image_bytes: bytes) -> bool:
    """Return True if #181B20 and #9CD400 Mix Hurt Wolka badge colors appear in bottom-right."""
    try:
        from PIL import Image
    except ImportError:
        return False
    try:
        with Image.open(io.BytesIO(image_bytes)) as im:
            rgb = im.convert("RGB")
            w, h = rgb.size
            has_bg = False
            has_accent = False
            step_x = max(1, w // 120)
            step_y = max(1, h // 120)
            for y in range(int(h * 0.72), h, step_y):
                for x in range(int(w * 0.45), w, step_x):
                    r, g, b = rgb.getpixel((x, y))
                    if abs(r - BADGE_BG_RGB[0]) <= 12 and abs(g - BADGE_BG_RGB[1]) <= 12 and abs(b - BADGE_BG_RGB[2]) <= 12:
                        has_bg = True
                    if abs(r - BADGE_ACCENT_RGB[0]) <= 24 and abs(g - BADGE_ACCENT_RGB[1]) <= 24 and b <= 40:
                        has_accent = True
                    if has_bg and has_accent:
                        return True
            return False
    except Exception:
        return False


def prepare_image_for_fb(
    raw_bytes: bytes,
    dest_path: Path,
    sku: str,
    *,
    max_side: int = MAX_IMAGE_SIDE,
    max_bytes: int = MAX_MEDIA_BYTES,
) -> dict[str, Any]:
    """Verify <= 3.8 MB, apply non-cropping #181B20/#9CD400 badge if missing, and save RGB JPEG."""
    if len(raw_bytes) < MIN_MEDIA_BYTES:
        raise ValueError(f"Image too small ({len(raw_bytes)} bytes) for {sku}")

    try:
        from PIL import Image, ImageDraw, ImageFont, ImageOps
    except ImportError as exc:
        # Fallback when Pillow is absent: accept only valid JPEG/PNG <= max_bytes
        if len(raw_bytes) > max_bytes:
            raise ValueError(f"Image exceeds {max_bytes} bytes and Pillow is unavailable") from exc
        if not (raw_bytes.startswith(b"\xff\xd8\xff") or raw_bytes.startswith(b"\x89PNG\r\n\x1a\n")):
            raise ValueError("Unsupported image format without Pillow") from exc
        dest_path.parent.mkdir(parents=True, exist_ok=True)
        dest_path.write_bytes(raw_bytes)
        return {"bytes": len(raw_bytes), "width": 0, "height": 0, "badge_stamped": False}

    has_badge = detect_brand_badge_colors(raw_bytes)
    with Image.open(io.BytesIO(raw_bytes)) as src:
        img = ImageOps.exif_transpose(src)
        if img.mode in ("RGBA", "LA", "P"):
            canvas = Image.new("RGB", img.size, (255, 255, 255))
            rgba = img.convert("RGBA")
            canvas.paste(rgba, mask=rgba.split()[-1])
            img = canvas
        else:
            img = img.convert("RGB")

        # Non-cropping scale-down (respects object-contain Full HD 1920px invariant)
        if max(img.size) > max_side:
            img.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)

        w, h = img.size
        badge_stamped = False
        if not has_badge and w >= 240 and h >= 240:
            draw = ImageDraw.Draw(img)
            pad = max(12, int(w * 0.02))
            font_size = max(14, min(28, int(w * 0.022)))
            try:
                font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", font_size)
            except OSError:
                font = ImageFont.load_default()
            label = f"MIXHURTWOLKA • {sku}"
            bbox = draw.textbbox((0, 0), label, font=font)
            tw = bbox[2] - bbox[0]
            th = bbox[3] - bbox[1]
            box_w = min(w - 2 * pad, tw + 24)
            box_h = th + 16
            x1 = w - pad - box_w
            y1 = h - pad - box_h
            x2 = w - pad
            y2 = h - pad
            draw.rounded_rectangle(
                [(x1, y1), (x2, y2)],
                radius=8,
                fill=BADGE_BG_RGB,
                outline=BADGE_ACCENT_RGB,
                width=2,
            )
            draw.rectangle([(x1 + 6, y1 + 5), (x1 + 10, y2 - 5)], fill=BADGE_ACCENT_RGB)
            draw.text((x1 + 16, y1 + 7), label, fill=BADGE_ACCENT_RGB, font=font)
            badge_stamped = True

        dest_path.parent.mkdir(parents=True, exist_ok=True)
        for quality in (90, 82, 74, 65):
            buf = io.BytesIO()
            img.save(buf, format="JPEG", quality=quality, optimize=True)
            data = buf.getvalue()
            if len(data) <= max_bytes:
                dest_path.write_bytes(data)
                return {
                    "bytes": len(data),
                    "width": w,
                    "height": h,
                    "badge_stamped": badge_stamped or has_badge,
                }
        raise ValueError(f"Prepared JPEG still exceeds {max_bytes} bytes for {sku}")


class CatalogClient:
    """Read-only public catalog client with RAM cache and multi-source fallback."""

    def __init__(
        self,
        *,
        site_url: str = SITE_URL,
        extra_products_path: Path | None = None,
        cache_ttl_seconds: int = 300,
        http_get: Callable[[str, int], tuple[int, dict[str, str], bytes]] | None = None,
        retry_attempts: int = 3,
        retry_backoff_seconds: float = 1.0,
        sleeper: Callable[[float], None] | None = None,
    ) -> None:
        self.site_url = site_url.rstrip("/")
        self.extra_products_path = (
            extra_products_path
            if extra_products_path is not None
            else Path(__file__).resolve().parent.parent / "public" / "pimg" / "extra-products.json"
        )
        self.cache_ttl_seconds = max(0, int(cache_ttl_seconds))
        self.http_get = http_get or _default_http_get
        self.retry_attempts = max(1, int(retry_attempts))
        self.retry_backoff_seconds = max(0.0, float(retry_backoff_seconds))
        self.sleeper = sleeper or time.sleep
        self.last_source: str = ""

    def _cache_key(self) -> str:
        return f"{self.site_url}|{self.extra_products_path}"

    def _http_get_with_retry(self, url: str, timeout: int) -> tuple[int, dict[str, str], bytes]:
        last_exc: Exception | None = None
        last_result: tuple[int, dict[str, str], bytes] | None = None
        for attempt in range(self.retry_attempts):
            try:
                status, headers, body = self.http_get(url, timeout)
                last_result = (status, headers, body)
                if status < 500 and status != 429:
                    return status, headers, body
            except Exception as exc:
                last_exc = exc
            if attempt + 1 < self.retry_attempts and self.retry_backoff_seconds > 0:
                self.sleeper(self.retry_backoff_seconds * (2**attempt))
        if last_result is not None:
            return last_result
        assert last_exc is not None
        raise last_exc

    def _fetch_api_products(self, max_items: int = 500) -> list[dict[str, Any]]:
        collected: list[dict[str, Any]] = []
        # 1. Query D1-only MHW- directly first (skips 9k+ static extra-products JSON, avoids Worker CPU spikes)
        last_error: Exception | None = None
        for query in ("?source=d1&q=MHW-&limit=500", "?q=MHW-&limit=500", ""):
            page = 1
            per_page = 200 if not query else 500
            batch_collected: list[dict[str, Any]] = []
            try:
                while len(batch_collected) < max_items:
                    if query:
                        url = f"{self.site_url}/api/products{query}&page={page}"
                    else:
                        url = f"{self.site_url}/api/products?page={page}&limit={per_page}"
                    status, _, body = self._http_get_with_retry(url, 20)
                    if status >= 400:
                        raise RuntimeError(f"HTTP {status} from {url}")
                    payload = json.loads(body.decode("utf-8"))
                    batch = payload.get("products") if isinstance(payload, dict) else payload
                    if not isinstance(batch, list) or not batch:
                        break
                    batch_collected.extend(batch)
                    if len(batch) < per_page:
                        break
                    page += 1
                    if page > 5:
                        break
            except Exception as exc:
                last_error = exc
                continue
            collected.extend(batch_collected)
            if any(str(p.get("sku") or "").upper().startswith("MHW-") for p in collected if isinstance(p, dict)):
                break
        if not collected and last_error is not None:
            raise last_error
        return collected

    def _load_extra_products_file(self) -> list[dict[str, Any]]:
        if not self.extra_products_path.is_file():
            return []
        raw = json.loads(self.extra_products_path.read_text(encoding="utf-8"))
        return raw if isinstance(raw, list) else []

    def _fetch_merkandi_xml(self) -> list[dict[str, Any]]:
        url = f"{self.site_url}/feeds/merkandi.xml"
        status, _, body = self._http_get_with_retry(url, 20)
        if status >= 400:
            raise RuntimeError(f"HTTP {status} from {url}")
        return parse_merkandi_xml(body.decode("utf-8", errors="replace"))

    def fetch_products(self, *, force_refresh: bool = False) -> list[PublicProduct]:
        """Load, filter, normalize, and cache valid MHW- Polish B2B products in RAM."""
        key = self._cache_key()
        now = time.monotonic()
        if not force_refresh and self.cache_ttl_seconds > 0 and key in _RAM_CACHE:
            ts, cached = _RAM_CACHE[key]
            if now - ts < self.cache_ttl_seconds:
                self.last_source = "ram_cache"
                return list(cached)

        sources: list[tuple[str, Callable[[], list[dict[str, Any]]]]] = [
            ("api/products", self._fetch_api_products),
            ("public/pimg/extra-products.json", self._load_extra_products_file),
            ("feeds/merkandi.xml", self._fetch_merkandi_xml),
        ]

        valid: list[PublicProduct] = []
        seen_skus: set[str] = set()
        used_source = ""

        for source_name, loader in sources:
            try:
                raw_items = loader()
            except Exception:
                continue
            batch_valid: list[PublicProduct] = []
            for raw in raw_items:
                norm = normalize_public_product(raw, source=source_name, site_url=self.site_url)
                if norm and norm.sku not in seen_skus:
                    seen_skus.add(norm.sku)
                    batch_valid.append(norm)
            if batch_valid:
                valid.extend(batch_valid)
                used_source = source_name
                break

        self.last_source = used_source or "empty"
        if self.cache_ttl_seconds > 0 and valid:
            _RAM_CACHE[key] = (now, list(valid))
        return valid

    def download_and_prepare_image(self, product: PublicProduct, dest_path: Path) -> dict[str, Any]:
        """Download image via public URL and prepare <= 3.8 MB JPEG with #181B20/#9CD400 badge."""
        full_url = urljoin(self.site_url + "/", product.image_url)
        if find_domain_leaks(full_url):
            raise ValueError(f"Blocked domain in image URL for {product.sku}")
        status, headers, raw = self._http_get_with_retry(full_url, 25)
        if status >= 400:
            raise RuntimeError(f"Image fetch failed ({status}) for {product.sku}")
        content_len = headers.get("content-length")
        if content_len and content_len.isdigit() and int(content_len) > MAX_MEDIA_BYTES * 3:
            raise ValueError(f"Remote image too large ({content_len} bytes) for {product.sku}")
        return prepare_image_for_fb(raw, dest_path, product.sku)
