"""Two-layer sanitizer and strict validator for Mix Hurt Wolka Facebook channels."""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import unquote

from constants import (
    BLOCKED_SUPPLIER_DOMAINS,
    DEDUP_SKU_DAYS,
    MAIN_POST_CTA_SENTENCE,
    MAIN_POST_MAX_EMOJIS,
    MAIN_POST_MAX_HASHTAGS,
    MAIN_POST_MAX_WORDS,
    MAIN_POST_MIN_EMOJIS,
    MAIN_POST_MIN_HASHTAGS,
    MAIN_POST_MIN_WORDS,
    MAX_ALBUM_PHOTOS,
    MAX_MEDIA_BYTES,
    MAX_POSTS_PER_DAY,
    MHW_SKU_RE,
    MIN_MEDIA_BYTES,
    MIN_POST_INTERVAL_SECONDS,
    POLISH_DIACRITICS_RE,
    SEO_B2B_KEYWORDS_PL,
    SITE_URL,
    WAREHOUSE_ADDRESS,
    WHATSAPP_DISPLAY,
    WHATSAPP_URL,
)

# Price, currency and tax patterns (strictly forbidden across ALL Facebook channels)
PRICE_PATTERNS: tuple[re.Pattern[str], ...] = (
    # Currency words & ISO codes
    re.compile(r"\b(pln|eur|usd|vnd|vnđ|vat|netto|brutto)\b", re.I),
    re.compile(r"\bzł(?:ot(?:y|ych|e|ym|ego|emu))?\b", re.I),
    re.compile(r"zł", re.I),
    re.compile(r"[€$]"),
    # Numbers directly followed by currency or tax markers
    re.compile(r"\d+[.,]?\d*\s*(?:zł|pln|eur|usd|vnd|vnđ|€|\$)\b", re.I),
    re.compile(r"\b(?:23|8|5|0)\s*%\s*(?:vat)?", re.I),
    re.compile(r"\bvat\s*\d+\s*%", re.I),
    # Price prefixes + digits
    re.compile(r"\b(?:cena|koszt|price|wartość)\s*[:=\-]?\s*\d", re.I),
    # Decimal monetary amounts like 19,90 or 19.90 (excluding version v26.0, units like 1,5m / 3.8 MB / 07:00)
    re.compile(
        r"(?<!v)(?<!\d\.)\b\d{1,5}[.,]\d{2}\b(?!\s*(?:mb|kb|gb|cm|mm|km|m|kg|g|ml|l|w|a|v|hz|cal|x|\"))",
        re.I,
    ),
)

# Links strictly forbidden inside MAIN_POST
MAIN_POST_LINK_RE = re.compile(
    r"(https?://|www\.|m\.me/|wa\.me/|bit\.ly/|[a-z0-9\-]+\.(?:shop|pl|eu|com|net|org|info)\b)",
    re.I,
)

HASHTAG_RE = re.compile(r"#[A-Za-zÀ-žĄąĆćĘęŁłŃńÓóŚśŹźŻż0-9_]+", re.U)

_EMOJI_RANGES = (
    range(0x1F300, 0x1FB00),
    range(0x2600, 0x27C0),
    range(0x2B00, 0x2C00),
)
EMOJI_RE = re.compile(
    "[" + "".join(chr(code) for group in _EMOJI_RANGES for code in group) + "]"
)

_BLOCKED_DOMAIN_REGEX = re.compile(
    r"(^|[^a-z0-9\-])(?:[a-z0-9\-]+\.)*(?:"
    + "|".join(re.escape(d) for d in BLOCKED_SUPPLIER_DOMAINS)
    + r")(?=$|[^a-z0-9\-])",
    re.I,
)

_INTERNAL_TOKEN_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("supplier_unit_netto", re.compile(r"\bsupplier_unit_netto\b", re.I)),
    ("source_url", re.compile(r"\bsource_url(?:_hash)?\b", re.I)),
    ("hala", re.compile(r"\bhala(?:\s+[a-z0-9\-]+)?\b", re.I)),
    ("boks", re.compile(r"\bboks(?:\s+[a-z0-9\-]+)?\b", re.I)),
    ("stoisko", re.compile(r"\bstoisko(?:\s+[a-z0-9\-]+)?\b", re.I)),
    ("cipher_", re.compile(r"\bcipher_[a-z0-9_]*", re.I)),
    ("lindaa23", re.compile(r"lindaa23", re.I)),
)

_BAIT_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("Skomentuj", re.compile(r"\bskomentuj\b", re.I)),
    ("Zostaw kropkę", re.compile(r"\bzostaw\s+kropk[ęe]\b", re.I)),
    ("Napisz Tak", re.compile(r"\bnapisz\s+tak\b", re.I)),
    ("Udostępnij jeśli", re.compile(r"\budost[ęe]pnij\s+je[śs]li\b", re.I)),
    ("Taguj znajomego", re.compile(r"\btaguj\s+znajom\w*\b", re.I)),
    ("najtaniej", re.compile(r"\bnajtaniej\b", re.I)),
    ("okazja życia", re.compile(r"\bokazja\s+[żz]ycia\b", re.I)),
)


class ValidationError(ValueError):
    """Raised when public Facebook copy or media fails gatekeeper validation."""

    def __init__(self, errors: list[str]) -> None:
        super().__init__("; ".join(errors))
        self.errors = errors


@dataclass
class ValidationResult:
    ok: bool
    errors: list[str] = field(default_factory=list)


def normalize_for_scan(text: str) -> str:
    """Normalize NFKC and decode up to 2 URL-encoding rounds to catch obfuscated leaks."""
    current = unicodedata.normalize("NFKC", text or "")
    for _ in range(2):
        decoded = unquote(current)
        if decoded == current:
            break
        current = unicodedata.normalize("NFKC", decoded)
    return current


def find_price_or_tax_leaks(text: str) -> list[str]:
    """Return any matched price, currency, or VAT/tax leaks in text."""
    hits: list[str] = []
    scanned = normalize_for_scan(text)
    for pattern in PRICE_PATTERNS:
        m = pattern.search(scanned)
        if m:
            hits.append(m.group(0).strip())
    return hits


def find_domain_leaks(text: str) -> list[str]:
    """Return any blacklisted wholesale supplier domains detected in text."""
    scanned = normalize_for_scan(text).lower()
    hits: list[str] = []
    for domain in BLOCKED_SUPPLIER_DOMAINS:
        if domain in scanned:
            hits.append(domain)
    if not hits and _BLOCKED_DOMAIN_REGEX.search(scanned):
        hits.append("blocked_supplier_domain")
    return hits


def find_internal_leaks(text: str) -> list[str]:
    """Return internal warehouse/pricing/cipher tokens detected in text."""
    scanned = normalize_for_scan(text)
    hits: list[str] = []
    for label, pattern in _INTERNAL_TOKEN_PATTERNS:
        if pattern.search(scanned):
            hits.append(label)
    return hits


def find_bait_leaks(text: str) -> list[str]:
    """Return engagement-bait / spammy phrases detected in text."""
    scanned = normalize_for_scan(text)
    hits: list[str] = []
    for label, pattern in _BAIT_PATTERNS:
        if pattern.search(scanned):
            hits.append(label)
    return hits


def sanitize_text(text: str, *, strip_all_urls: bool = False) -> str:
    """Layer 1 sanitizer: remove prices, currencies, VAT, 16 supplier domains, internal tokens, and bait."""
    cleaned = unicodedata.normalize("NFKC", text or "")
    if strip_all_urls:
        cleaned = re.sub(r"https?://\S+", " ", cleaned, flags=re.I)
        cleaned = re.sub(r"\bwww\.\S+", " ", cleaned, flags=re.I)

    # Remove URLs containing any blocked supplier domain even when keeping safe mixhurtwolka.shop links
    for domain in BLOCKED_SUPPLIER_DOMAINS:
        cleaned = re.sub(
            rf"https?://[^\s]*{re.escape(domain)}[^\s]*",
            " ",
            cleaned,
            flags=re.I,
        )
        cleaned = re.sub(
            rf"\b(?:[a-z0-9\-]+\.)*{re.escape(domain)}\b",
            " ",
            cleaned,
            flags=re.I,
        )

    for pattern in PRICE_PATTERNS:
        cleaned = pattern.sub(" ", cleaned)

    for _, pattern in _INTERNAL_TOKEN_PATTERNS:
        cleaned = pattern.sub(" ", cleaned)

    for _, pattern in _BAIT_PATTERNS:
        cleaned = pattern.sub(" ", cleaned)

    # Clean leftover orphan punctuation and extra whitespace
    cleaned = re.sub(r"\(\s*[,;:\-–—•/|]*\s*\)", " ", cleaned)
    cleaned = re.sub(r"[ \t]{2,}", " ", cleaned)
    cleaned = re.sub(r"\s+([,.;:!?])", r"\1", cleaned)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned.strip(" -|•,.;:")


def extract_hashtags(text: str) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for tag in HASHTAG_RE.findall(text or ""):
        lower = tag.lower()
        if lower not in seen:
            seen.add(lower)
            out.append(lower)
    return out


def count_emojis(text: str) -> int:
    return len(EMOJI_RE.findall(text or ""))


def has_all_caps_block(text: str) -> bool:
    for line in (text or "").splitlines():
        letters = re.sub(r"[^A-Za-zĄąĆćĘęŁłŃńÓóŚśŹźŻż]", "", line)
        if len(letters) >= 15 and letters == letters.upper():
            return True
    return False


def has_seo_keyword_in_first_two_lines(text: str) -> bool:
    lines = [ln.strip().lower() for ln in (text or "").splitlines() if ln.strip()]
    head = " ".join(lines[:2])
    if not head:
        return False
    return any(kw in head for kw in SEO_B2B_KEYWORDS_PL)


def _check_common_leaks(text: str, channel: str) -> list[str]:
    errors: list[str] = []
    for hit in find_price_or_tax_leaks(text):
        errors.append(f"{channel}_PRICE_OR_TAX_FORBIDDEN:{hit}")
    for hit in find_domain_leaks(text):
        errors.append(f"{channel}_BLOCKED_DOMAIN:{hit}")
    for hit in find_internal_leaks(text):
        errors.append(f"{channel}_INTERNAL_LEAK:{hit}")
    for hit in find_bait_leaks(text):
        errors.append(f"{channel}_BAIT_FORBIDDEN:{hit}")
    return errors


def validate_main_post(main_post: str) -> list[str]:
    """Layer 2 strict validation for MAIN_POST copy."""
    errors: list[str] = []
    text = (main_post or "").strip()
    if not text:
        return ["MAIN_POST_EMPTY"]

    errors.extend(_check_common_leaks(text, "MAIN_POST"))

    if MAIN_POST_LINK_RE.search(normalize_for_scan(text)):
        errors.append("MAIN_POST_LINK_FORBIDDEN")

    if has_all_caps_block(text):
        errors.append("MAIN_POST_ALL_CAPS_BLOCK")

    if not POLISH_DIACRITICS_RE.search(text):
        errors.append("MAIN_POST_MISSING_POLISH_DIACRITICS")

    if not has_seo_keyword_in_first_two_lines(text):
        errors.append("MAIN_POST_MISSING_SEO_IN_FIRST_TWO_LINES")

    words = [w for w in re.split(r"\s+", text) if w]
    if not (MAIN_POST_MIN_WORDS <= len(words) <= MAIN_POST_MAX_WORDS):
        errors.append(
            f"MAIN_POST_WORD_COUNT:{len(words)} (expected {MAIN_POST_MIN_WORDS}-{MAIN_POST_MAX_WORDS})"
        )

    emojis = count_emojis(text)
    if not (MAIN_POST_MIN_EMOJIS <= emojis <= MAIN_POST_MAX_EMOJIS):
        errors.append(
            f"MAIN_POST_EMOJI_COUNT:{emojis} (expected {MAIN_POST_MIN_EMOJIS}-{MAIN_POST_MAX_EMOJIS})"
        )

    tags = extract_hashtags(text)
    if not (MAIN_POST_MIN_HASHTAGS <= len(tags) <= MAIN_POST_MAX_HASHTAGS):
        errors.append(
            f"MAIN_POST_HASHTAG_COUNT:{len(tags)} (expected {MAIN_POST_MIN_HASHTAGS}-{MAIN_POST_MAX_HASHTAGS})"
        )

    required_base_tags = ("#mixhurtwolka", "#wolkakosowska", "#hurtb2b")
    for req_tag in required_base_tags:
        if req_tag not in tags:
            errors.append(f"MAIN_POST_MISSING_BASE_HASHTAG:{req_tag}")

    normalized_ws = re.sub(r"\s+", " ", text)
    if MAIN_POST_CTA_SENTENCE not in normalized_ws:
        errors.append("MAIN_POST_MISSING_CLOSING_CTA")

    return errors


def validate_photo_caption(caption: str, sku: str, index: int = 1) -> list[str]:
    """Layer 2 strict validation for each of the 1..20 photo descriptions."""
    prefix = f"PHOTO_{index}"
    text = (caption or "").strip()
    errors: list[str] = []

    norm_sku = (sku or "").strip().upper()
    if not MHW_SKU_RE.match(norm_sku):
        errors.append(f"{prefix}_INVALID_SKU:{norm_sku}")

    errors.extend(_check_common_leaks(text, prefix))

    expected_link = f"{SITE_URL}/?produkt={norm_sku}&src=fb_album"
    if expected_link not in text:
        errors.append(f"{prefix}_MISSING_DEEP_LINK:{expected_link}")

    return errors


def _sniff_image_kind(path: Path) -> str | None:
    try:
        head = path.read_bytes()[:16]
    except OSError:
        return None
    if head.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if len(head) >= 12 and head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "webp"
    return None


def validate_photo_file(file_path: Path, index: int = 1) -> list[str]:
    prefix = f"PHOTO_{index}"
    if not file_path.is_file():
        return [f"{prefix}_FILE_MISSING:{file_path}"]
    size = file_path.stat().st_size
    if size < MIN_MEDIA_BYTES:
        return [f"{prefix}_FILE_TOO_SMALL:{size}"]
    if size > MAX_MEDIA_BYTES:
        return [f"{prefix}_FILE_TOO_LARGE:{size}"]
    kind = _sniff_image_kind(file_path)
    if kind not in ("jpg", "png"):
        return [f"{prefix}_BAD_IMAGE_FORMAT:{kind or 'unknown'}"]
    return []


def validate_first_comment(
    first_comment: str,
    representative_sku: str,
    messenger_url: str,
) -> list[str]:
    """Layer 2 strict validation for the +45s First Comment."""
    text = (first_comment or "").strip()
    if not text:
        return ["FIRST_COMMENT_EMPTY"]

    errors = _check_common_leaks(text, "FIRST_COMMENT")
    norm_sku = (representative_sku or "").strip().upper()
    if norm_sku and norm_sku not in text:
        errors.append(f"FIRST_COMMENT_MISSING_SKU:{norm_sku}")
    if SITE_URL not in text:
        errors.append(f"FIRST_COMMENT_MISSING_SITE_URL:{SITE_URL}")
    if WHATSAPP_URL not in text and WHATSAPP_DISPLAY not in text:
        errors.append("FIRST_COMMENT_MISSING_WHATSAPP")
    if messenger_url and messenger_url not in text:
        errors.append(f"FIRST_COMMENT_MISSING_MESSENGER:{messenger_url}")
    if WAREHOUSE_ADDRESS not in text:
        errors.append("FIRST_COMMENT_MISSING_WAREHOUSE_ADDRESS")
    return errors


def validate_pinned_post(message: str) -> list[str]:
    """Validate --init-page pinned warehouse intro post (0 prices, 0 leaks, required B2B info)."""
    text = (message or "").strip()
    if not text:
        return ["PINNED_POST_EMPTY"]
    errors = _check_common_leaks(text, "PINNED_POST")
    for required in (
        "Mix Hurt Wolka",
        "AGD",
        "Zabawki",
        "Odzież",
        "Pakiety",
        "Kartony",
        "Palety",
        "24h",
        WAREHOUSE_ADDRESS,
        WHATSAPP_DISPLAY,
        SITE_URL,
    ):
        if required.lower() not in text.lower():
            errors.append(f"PINNED_POST_MISSING:{required}")
    return errors


def parse_iso_timestamp(value: str) -> datetime | None:
    if not isinstance(value, str) or not value.strip():
        return None
    raw = value.strip()
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(raw)
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def get_recent_posted_skus(
    history: dict[str, Any] | None,
    *,
    days: int = DEDUP_SKU_DAYS,
    now: datetime | None = None,
) -> set[str]:
    if not isinstance(history, dict):
        return set()
    ref_now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    cutoff = ref_now - timedelta(days=days)
    recent: set[str] = set()

    posted_skus = history.get("posted_skus")
    if isinstance(posted_skus, dict):
        for sku, ts in posted_skus.items():
            dt = parse_iso_timestamp(str(ts))
            if dt and dt >= cutoff:
                recent.add(str(sku).strip().upper())

    posts = history.get("posts")
    if isinstance(posts, list):
        for entry in posts:
            if not isinstance(entry, dict):
                continue
            dt = parse_iso_timestamp(str(entry.get("published_at") or ""))
            if not dt or dt < cutoff:
                continue
            for sku in entry.get("skus") or []:
                norm = str(sku).strip().upper()
                if norm:
                    recent.add(norm)
    return recent


def validate_cadence(
    history: dict[str, Any] | None,
    candidate_skus: list[str],
    *,
    now: datetime | None = None,
    max_posts_per_day: int = MAX_POSTS_PER_DAY,
    min_interval_seconds: int = MIN_POST_INTERVAL_SECONDS,
    dedup_days: int = DEDUP_SKU_DAYS,
) -> list[str]:
    """Enforce max 2 posts/day, >= 6h between posts, and 14-day SKU deduplication."""
    errors: list[str] = []
    ref_now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    today_key = ref_now.date().isoformat()
    posts = (history or {}).get("posts") if isinstance(history, dict) else []
    if not isinstance(posts, list):
        posts = []

    today_count = 0
    latest_dt: datetime | None = None
    for entry in posts:
        if not isinstance(entry, dict):
            continue
        if entry.get("dry_run"):
            continue
        dt = parse_iso_timestamp(str(entry.get("published_at") or ""))
        if not dt:
            continue
        if dt.astimezone(timezone.utc).date().isoformat() == today_key:
            today_count += 1
        if latest_dt is None or dt > latest_dt:
            latest_dt = dt

    if today_count >= max_posts_per_day:
        errors.append(f"CADENCE_DAILY_LIMIT_REACHED:{today_count}/{max_posts_per_day}")

    if latest_dt is not None:
        elapsed = (ref_now - latest_dt).total_seconds()
        if elapsed < min_interval_seconds:
            errors.append(
                f"CADENCE_TOO_CLOSE:{int(elapsed)}s<{min_interval_seconds}s"
            )

    recent_skus = get_recent_posted_skus(history, days=dedup_days, now=ref_now)
    for sku in candidate_skus:
        norm = str(sku).strip().upper()
        if norm in recent_skus:
            errors.append(f"SKU_DUPLICATE_14D:{norm}")

    return errors


def validate_album_payload(
    album: dict[str, Any],
    *,
    messenger_url: str,
    check_files: bool = True,
) -> ValidationResult:
    """Validate complete album draft before publishing."""
    errors: list[str] = []
    main_post = str(album.get("main_post") or "")
    photos = album.get("photos")
    first_comment = str(album.get("first_comment") or "")

    errors.extend(validate_main_post(main_post))

    if not isinstance(photos, list) or not (1 <= len(photos) <= MAX_ALBUM_PHOTOS):
        count = len(photos) if isinstance(photos, list) else 0
        errors.append(f"ALBUM_PHOTO_COUNT_INVALID:{count}")
        photos = []

    seen_skus: set[str] = set()
    for idx, photo in enumerate(photos, start=1):
        if not isinstance(photo, dict):
            errors.append(f"PHOTO_{idx}_INVALID_ENTRY")
            continue
        sku = str(photo.get("sku") or "").strip().upper()
        if sku in seen_skus:
            errors.append(f"PHOTO_{idx}_DUPLICATE_SKU_IN_ALBUM:{sku}")
        seen_skus.add(sku)
        errors.extend(validate_photo_caption(str(photo.get("caption") or ""), sku, index=idx))
        if check_files:
            file_raw = str(photo.get("file") or "").strip()
            if not file_raw:
                errors.append(f"PHOTO_{idx}_FILE_MISSING")
            else:
                errors.extend(validate_photo_file(Path(file_raw), index=idx))

    rep_sku = str(photos[0].get("sku") or "").strip().upper() if photos else ""
    errors.extend(validate_first_comment(first_comment, rep_sku, messenger_url))
    return ValidationResult(ok=len(errors) == 0, errors=errors)
