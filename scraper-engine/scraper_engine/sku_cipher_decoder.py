"""SKU Cipher Decoder v6.1 — proposes candidates only, never publishes.

Public-output rule: cipher/hala/boks/raw_encoded_tokens and domain-blacklist
values stay in the internal layer. Use to_public_record() / assert_public_safe()
for anything that reaches the storefront or a public API.

Backward compatibility: propose_decodes() and build_cipher_alert() keep their
original shapes (token/candidate/anchor_type/confidence/status/auto_publish).
"""

from __future__ import annotations

import base64
import binascii
import json
import re
import unicodedata
from functools import lru_cache
from pathlib import Path
from typing import Any, Iterable, Mapping, Sequence

from .rules import load_rules

PROPOSED_STATUS = "proposed_needs_approval"
APPROVED_STATUS = "approved"
MAX_CANDIDATES = 20
AUTO_PUBLISH = False

CONFIG_PATH = Path(__file__).resolve().parents[1] / "config" / "stall_rules.yaml"
SOURCES_PATH = Path(__file__).resolve().parents[1] / "sources.json"

DEFAULT_NOISE_TOKENS: tuple[str, ...] = (
    "XL", "XXL", "B2B", "A4", "S", "M", "L", "X", "PL", "UE", "EU",
)
DEFAULT_NOISE_PHRASES: tuple[str, ...] = (
    "Wysyłka 24h PL & UE",
    "Papier A4",
    "zapchany",
)
DEFAULT_DATE_EXCLUDE: dict[str, str] = {"wk": r"^\d{6}-\d+$"}
DEFAULT_DOMAIN_ONLY: tuple[str, ...] = ("ik", "hz", "hp")

ZONE_CODES: tuple[str, ...] = (
    "CHODEM",
    "EACC",
    "GD1",
    "GD2",
    "GD3",
    "GD4",
    "GD5",
    "GD6",
    "ASG",
    "EUROPEAN",
)
LEGACY_ZONE_ALIASES: dict[str, str] = {"COS": "legacy_cos_unmapped"}

# A4 (and similar size/market noise) is only meaningful next to a zone or a
# Boks/Stoisko/Lok. label.
CONTEXTUAL_NEIGHBOURS: frozenset[str] = frozenset(
    {"BOKS", "STOISKO", "LOK", "LOK."} | set(ZONE_CODES)
)

# Keys that must never appear in a public/storefront record.
FORBIDDEN_PUBLIC_KEYS = frozenset(
    {
        "cipher",
        "hala",
        "boks",
        "raw_encoded_tokens",
        "decoded_candidates_json",
        "cipher_method",
        "cluster_key",
    }
)
PUBLIC_RECORD_KEYS: tuple[str, ...] = (
    "sku",
    "name",
    "category",
    "pack_size",
    "pack_price",
    "supplier_unit_netto",
    "sell_netto_pln",
    "image_url",
    "image_urls",
    "description",
    "stock_status",
    "source_url",
)
_URL_KEYS = frozenset({"source_url", "image_url", "image_urls"})


# ---------------------------------------------------------------------------
# normalization helpers
# ---------------------------------------------------------------------------

def _nfc(text: str) -> str:
    return unicodedata.normalize("NFC", text or "")


def normalize_token(token: str) -> str:
    """NFC-normalize and collapse whitespace (case preserved)."""
    return " ".join(_nfc(str(token)).split())


def normalize_boks(bok: str | None) -> str | None:
    """Normalize a stall/boks token: B-08 -> B8, C018 -> C18.

    A0 and Z100 are invalid and return None.
    """
    if bok is None:
        return None
    compact = re.sub(r"[^A-Z0-9]", "", _nfc(str(bok)).upper())
    if not compact:
        return None
    if compact == "Z100":
        return None
    match = re.fullmatch(r"([A-Z])0*([1-9]\d{0,2})", compact)
    if not match:
        return None
    letter, number = match.group(1), match.group(2)
    if letter == "A" and number == "0":
        return None
    return f"{letter}{number}"


def normalize_hala(hala: str | None) -> str | None:
    """Normalize a hall/zone token: ASSG -> ASG, GD04 -> GD4.

    Unknown/legacy values are returned through the legacy alias map
    (COS -> legacy_cos_unmapped) so callers can decide to reject them.
    """
    if hala is None:
        return None
    compact = re.sub(r"[^A-Z0-9]", "", _nfc(str(hala)).upper())
    if not compact:
        return None
    if compact in LEGACY_ZONE_ALIASES:
        return LEGACY_ZONE_ALIASES[compact]
    if compact == "ASSG":
        return "ASG"
    match = re.fullmatch(r"GD0*(\d{1,2})", compact)
    if match:
        return f"GD{int(match.group(1))}"
    if compact in ZONE_CODES:
        return compact
    return None


def _is_valid_hala(hala: str | None) -> bool:
    return hala in ZONE_CODES


# ---------------------------------------------------------------------------
# noise guards
# ---------------------------------------------------------------------------

@lru_cache(maxsize=8)
def _load_rules(path: str | None = None) -> dict:
    candidate = Path(path) if path else CONFIG_PATH
    if candidate.exists():
        try:
            return load_rules(str(candidate))
        except Exception:
            return {}
    return {}


def _noise_tokens(noise_tokens: Sequence[str] | None) -> tuple[str, ...]:
    if noise_tokens is not None:
        return tuple(noise_tokens)
    rules = _load_rules()
    configured = rules.get("noise_tokens")
    if configured:
        return tuple(str(item) for item in configured)
    return DEFAULT_NOISE_TOKENS


def _noise_phrases() -> tuple[str, ...]:
    rules = _load_rules()
    configured = rules.get("noise_phrases")
    if configured:
        return tuple(str(item) for item in configured)
    return DEFAULT_NOISE_PHRASES


def _date_exclude_patterns(source_code: str) -> tuple[str, ...]:
    rules = _load_rules()
    configured = rules.get("domain_date_sku_exclude") or {}
    if isinstance(configured, dict) and source_code in configured:
        return (str(configured[source_code]),)
    return ()


def _is_noise_phrase(text: str, phrases: Iterable[str]) -> bool:
    folded = _nfc(text).lower()
    return any(_nfc(phrase).lower() in folded for phrase in phrases if phrase)


def _is_standalone_noise_token(
    token: str, noise_tokens: Iterable[str], tokens: Sequence[str] | None = None
) -> bool:
    stripped = normalize_token(token).upper()
    if not stripped:
        return False
    if stripped == "A4" and tokens:
        # A4 is only noise unless a zone / Boks / Stoisko / Lok. stands next to it.
        for index, item in enumerate(tokens):
            if item.upper() != "A4":
                continue
            window: set[str] = set()
            if index > 0:
                window.add(tokens[index - 1].upper())
            if index + 1 < len(tokens):
                window.add(tokens[index + 1].upper())
            if window & CONTEXTUAL_NEIGHBOURS:
                return False
        return True
    return stripped in {normalize_token(item).upper() for item in noise_tokens}


def _strip_noise_phrases(text: str, phrases: Iterable[str]) -> str:
    cleaned = _nfc(text)
    for phrase in phrases:
        if not phrase:
            continue
        cleaned = re.sub(rf"\b{re.escape(phrase)}\b", " ", cleaned, flags=re.I)
    return " ".join(cleaned.split())


# ---------------------------------------------------------------------------
# extraction
# ---------------------------------------------------------------------------

def extract_hall_boks(text: str | None) -> dict | None:
    """Extract hala/boks from free text or a composite token.

    Returns {"hala": str|None, "boks": str|None, "raw": str} or None when no
    valid hala is present. A4 is accepted only when a zone / Boks / Stoisko /
    Lok. token stands next to it.
    """
    if text is None:
        return None
    raw = _nfc(str(text)).strip()
    if not raw:
        return None
    normalized = re.sub(r"[-_/#]+", " ", raw.upper())
    normalized = re.sub(r"\s+", " ", normalized).strip()
    tokens = [token for token in normalized.split(" ") if token]
    if not tokens:
        return None

    hala: str | None = None
    hala_index: int | None = None
    boks: str | None = None

    # Composite token like GD4B18 or CHODEMA12.
    for index, token in enumerate(tokens):
        match = re.fullmatch(
            r"(CHODEM|EACC|GD[1-9]|GD[1-9]\d|ASG|EUROPEAN)([A-Z]\d{1,3})", token
        )
        if match:
            hala = normalize_hala(match.group(1))
            boks = normalize_boks(match.group(2))
            hala_index = index
            break

    # Single tokens: first valid hall, then first valid boks.
    if hala is None:
        for index, token in enumerate(tokens):
            candidate = normalize_hala(token)
            if _is_valid_hala(candidate):
                hala = candidate
                hala_index = index
                break

    if hala is None:
        return None

    neighbours = CONTEXTUAL_NEIGHBOURS
    for index, token in enumerate(tokens):
        if index == hala_index:
            continue
        if token in neighbours:
            continue
        candidate = normalize_boks(token)
        if not candidate:
            continue
        if _is_noise_boks(token, tokens, index, neighbours):
            continue
        boks = candidate
        break

    # Boks immediately after an explicit Boks/Stoisko/Lok. label.
    if boks is None and hala_index is not None:
        for offset in (1, 2):
            index = hala_index + offset
            if index >= len(tokens):
                break
            label_index = index - 1 if offset == 1 else index - 2
            if label_index >= 0 and tokens[label_index] in neighbours:
                candidate = normalize_boks(tokens[index])
                if candidate:
                    boks = candidate
                    break

    return {"hala": hala, "boks": boks, "raw": raw}


def _is_noise_boks(
    token: str,
    tokens: Sequence[str],
    index: int,
    neighbours: set[str],
) -> bool:
    if token.upper() != "A4":
        return False
    window: set[str] = set()
    if index > 0:
        window.add(tokens[index - 1].upper())
    if index + 1 < len(tokens):
        window.add(tokens[index + 1].upper())
    return not (window & neighbours)


def _clean_noise(text: str, noise_tokens: Sequence[str], phrases: Iterable[str]) -> str:
    without_phrases = _strip_noise_phrases(text, phrases)
    tokens = without_phrases.split(" ")
    kept = [
        token
        for token in tokens
        if not _is_standalone_noise_token(token, noise_tokens, tokens)
    ]
    return " ".join(kept)


def _decode_base64(token: str) -> str | None:
    value = _nfc(token).strip()
    if not value or "=" not in value and not re.fullmatch(r"[A-Za-z0-9+/]+={0,2}", value):
        return None
    padded = value + "=" * (-len(value) % 4)
    try:
        decoded = base64.b64decode(padded, validate=True)
    except (binascii.Error, ValueError):
        return None
    try:
        text = decoded.decode("ascii")
    except UnicodeDecodeError:
        return None
    if not text or not all(ch.isprintable() or ch in "\n\t" for ch in text):
        return None
    return text


def _decode_hex(token: str) -> str | None:
    value = _nfc(token).strip()
    if not re.fullmatch(r"[0-9a-fA-F]+", value) or len(value) % 2 != 0:
        return None
    try:
        text = bytes.fromhex(value).decode("ascii")
    except (ValueError, UnicodeDecodeError):
        return None
    if not text or not all(ch.isprintable() for ch in text):
        return None
    return text


# ---------------------------------------------------------------------------
# token decoding
# ---------------------------------------------------------------------------

def _candidate(
    token: str,
    value: str,
    hala: str | None,
    boks: str | None,
    method: str,
    confidence: float,
) -> dict:
    label = "/".join(part for part in (hala, boks) if part) or value
    return {
        "token": token,
        "candidate": label,
        "hala": hala,
        "boks": boks,
        "method": method,
        "confidence": confidence,
        "status": PROPOSED_STATUS,
        "auto_apply": False,
        "auto_publish": False,
    }


def try_decode_token(
    token: str,
    source_code: str = "",
    noise_tokens: Sequence[str] | None = None,
) -> list[dict]:
    """Try clean_noise, reverse_text, base64, hex in that order.

    Returns [] for noise, date-code exclusions, or tokens with no hala/boks.
    Every result stays proposed_needs_approval / auto_apply False.
    """
    original = normalize_token(token)
    if not original:
        return []

    tokens = _noise_tokens(noise_tokens)
    phrases = _noise_phrases()

    if _is_noise_phrase(original, phrases):
        return []
    if source_code and any(
        re.match(pattern, original) for pattern in _date_exclude_patterns(source_code)
    ):
        return []
    if _is_standalone_noise_token(original, tokens, original.split(" ")):
        return []

    attempts: tuple[tuple[str, float, Any], ...] = (
        ("clean_noise", 0.80, lambda: _clean_noise(original, tokens, phrases)),
        ("reverse_text", 0.72, lambda: original[::-1]),
        ("base64", 0.75, lambda: _decode_base64(original)),
        ("hex", 0.70, lambda: _decode_hex(original)),
    )

    for method, confidence, resolver in attempts:
        try:
            value = resolver()
        except Exception:
            value = None
        if not value:
            continue
        extracted = extract_hall_boks(value)
        if not extracted or not extracted.get("hala"):
            continue
        return [
            _candidate(
                original,
                value,
                extracted.get("hala"),
                extracted.get("boks"),
                method,
                confidence,
            )
        ]
    return []


# ---------------------------------------------------------------------------
# clustering
# ---------------------------------------------------------------------------

def extract_cluster_key(sku: str) -> str:
    """Return the stable cluster key for a SKU.

    - range suffix "..2737" -> drop it and a trailing 4-digit serial
      ("P19B2726..2737" -> "P19B")
    - dash/sharp suffix ("KM4030-3#", "O7BB-14") -> keep the base
    - multi-dot SKUs ("M13.14.2618") are NOT force-cut
    """
    value = normalize_token(sku)
    if not value:
        return ""
    if ".." in value:
        base = value.split("..")[0]
        match = re.fullmatch(r"(.*?[A-Z])(\d{4})", base)
        return match.group(1) if match else base
    match = re.fullmatch(r"([A-Z0-9]+?)(?:-[0-9#]+|#.*)$", value)
    if match and re.search(r"[A-Z]", match.group(1)):
        return match.group(1)
    if value.count(".") >= 2:
        return value
    return value


# ---------------------------------------------------------------------------
# rule inference
# ---------------------------------------------------------------------------

def _fit_digit_affine(pairs: Sequence[tuple[int, int]]) -> tuple[int, int] | None:
    points = [(int(x), int(y)) for x, y in pairs]
    if len(points) < 2:
        return None
    (x1, y1), (x2, y2) = points[0], points[1]
    if x1 == x2:
        return None
    numerator = y2 - y1
    denominator = x2 - x1
    if numerator % denominator != 0:
        return None
    a = numerator // denominator
    if a not in (-1, 1, 2, 3):
        return None
    b = y1 - a * x1
    if any(y != a * x + b for x, y in points):
        return None
    return a, b


def _fit_caesar(pairs: Sequence[tuple[str, str]]) -> int | None:
    if len(pairs) < 2:
        return None
    shifts: set[int] = set()
    for raw, decoded in pairs:
        if len(raw) != len(decoded) or not raw.isalpha() or not decoded.isalpha():
            return None
        shift = (ord(decoded[0].upper()) - ord(raw[0].upper())) % 26
        if any(
            (ord(decoded[index].upper()) - ord(raw[index].upper())) % 26 != shift
            for index in range(len(raw))
        ):
            return None
        shifts.add(shift)
    return shifts.pop() if len(shifts) == 1 else None


def _numbers(text: str) -> list[int]:
    return [int(part) for part in re.findall(r"\d+", str(text))]


def infer_rule_from_anchors(
    anchors: Iterable[Mapping[str, Any]],
    source_code: str = "",
) -> list[dict]:
    """Infer a cipher rule from >=2 anchor pairs sharing a Hala.

    Every returned rule is forced to proposed_needs_approval with auto_apply
    False — a rule can never become active automatically.
    """
    pairs: list[dict] = []
    for index, anchor in enumerate(anchors):
        raw = anchor.get("raw_token") or anchor.get("token")
        decoded = anchor.get("decoded_value") or anchor.get("candidate") or ""
        if not raw or not decoded:
            continue
        extracted = extract_hall_boks(str(decoded)) or {}
        hala = anchor.get("hala") or extracted.get("hala")
        pairs.append(
            {
                "index": index,
                "raw": str(raw),
                "decoded": str(decoded),
                "hala": hala,
            }
        )

    grouped: dict[str, list[dict]] = {}
    for pair in pairs:
        if pair["hala"]:
            grouped.setdefault(pair["hala"], []).append(pair)

    rules: list[dict] = []
    for hala, group in grouped.items():
        if len(group) < 2:
            continue

        digit_pairs: list[tuple[int, int]] = []
        for pair in group:
            raw_numbers = _numbers(pair["raw"])
            decoded_numbers = _numbers(pair["decoded"])
            if raw_numbers and decoded_numbers:
                digit_pairs.append((raw_numbers[-1], decoded_numbers[-1]))
        affine = _fit_digit_affine(digit_pairs) if len(digit_pairs) >= 2 else None

        caesar_pairs = [
            (pair["raw"], pair["decoded"])
            for pair in group
            if pair["raw"].isalpha() and pair["decoded"].isalpha()
        ]
        caesar = _fit_caesar(caesar_pairs) if len(caesar_pairs) >= 2 else None

        if affine:
            method, params, confidence = "digit_affine", {"a": affine[0], "b": affine[1]}, 0.9
        elif caesar is not None:
            method, params, confidence = "letter_shift", {"shift": caesar}, 0.85
        else:
            method, params, confidence = "manual_review", {}, 0.5

        rules.append(
            {
                "source_code": source_code,
                "hala": hala,
                "method": method,
                "params": params,
                "confidence": confidence,
                "anchor_count": len(group),
                "anchor_indexes": [pair["index"] for pair in group],
                "status": PROPOSED_STATUS,
                "auto_apply": False,
                "auto_publish": False,
            }
        )
    return rules


# ---------------------------------------------------------------------------
# public-output guard
# ---------------------------------------------------------------------------

def blacklist_domains() -> tuple[str, ...]:
    """The 16 domains that must never leak into a public record."""
    try:
        data = json.loads(SOURCES_PATH.read_text(encoding="utf-8"))
        return tuple(str(domain).lower() for domain in data.get("blacklist_domains", []))
    except (OSError, json.JSONDecodeError):
        return ()


def _contains_blacklist(
    value: Any,
    blacklist: Sequence[str],
    allow_url_domains: bool = False,
) -> bool:
    if not blacklist:
        return False
    if isinstance(value, str):
        lowered = value.lower()
        return any(domain in lowered for domain in blacklist)
    if isinstance(value, Mapping):
        for key, item in value.items():
            if (
                allow_url_domains
                and key in _URL_KEYS
                and isinstance(item, (str, list, tuple))
            ):
                continue
            if _contains_blacklist(item, blacklist, allow_url_domains=allow_url_domains):
                return True
        return False
    if isinstance(value, (list, tuple)):
        return any(_contains_blacklist(item, blacklist, allow_url_domains=allow_url_domains) for item in value)
    return False


def to_public_record(record: Mapping[str, Any] | None) -> dict:
    """Whitelist public fields; drop every internal cipher/hala/boks key."""
    if not record:
        return {}
    return {key: record[key] for key in PUBLIC_RECORD_KEYS if key in record}


def assert_public_safe(
    record: Mapping[str, Any] | None,
    blacklist: Sequence[str] | None = None,
    allow_url_domains: bool = False,
) -> None:
    """Raise ValueError if the record carries internal cipher fields or a
    blacklisted domain.

    By default URL domains are checked too (strict storefront behaviour).
    Pass allow_url_domains=True only for non-public/internal contexts where
    source_image URLs are expected to live on blacklisted supplier domains.
    """
    if not record:
        return
    forbidden = FORBIDDEN_PUBLIC_KEYS & set(record)
    if forbidden:
        raise ValueError(f"internal fields in public output: {sorted(forbidden)}")
    domains = tuple(blacklist) if blacklist is not None else blacklist_domains()
    if _contains_blacklist(record, domains, allow_url_domains=allow_url_domains):
        raise ValueError("blacklisted domain in public output")


def assert_storefront_safe(
    record: Mapping[str, Any] | None,
    blacklist: Sequence[str] | None = None,
) -> None:
    """Strict guard for public/storefront output (allow_url_domains=False)."""
    assert_public_safe(record, blacklist=blacklist, allow_url_domains=False)


# ---------------------------------------------------------------------------
# backward-compatible anchor proposals
# ---------------------------------------------------------------------------

def _normalize_token(token: str) -> str:
    return " ".join(str(token or "").strip().lower().split())


def propose_decodes(
    tokens: Iterable[str],
    anchors: Iterable[Mapping[str, Any]],
    limit: int = MAX_CANDIDATES,
) -> list[dict]:
    """Return candidate decodes for `tokens` against `anchors`.

    Anchor shape: {"raw_token": "...", "decoded_value": "...",
    "anchor_type": "color"|"size"|"brand"}
    Matching is exact-first (0.95) then substring (0.75). Results stay in
    proposed_needs_approval and never auto-publish.
    """
    anchor_list = list(anchors)
    prepared: list[tuple[str, str, str, float]] = []
    for anchor in anchor_list:
        raw = _normalize_token(str(anchor.get("raw_token", "")))
        decoded = str(anchor.get("decoded_value", ""))
        if not raw or not decoded:
            continue
        anchor_type = str(anchor.get("anchor_type", "unknown"))
        prepared.append((raw, decoded, anchor_type, 0.0))

    seen: set[tuple[str, str]] = set()
    results: list[dict] = []
    for token in tokens:
        normalized = _normalize_token(str(token))
        if not normalized:
            continue
        for raw, decoded, anchor_type, _ in prepared:
            if raw == normalized:
                confidence = 0.95
            elif raw in normalized:
                confidence = 0.75
            else:
                continue
            key = (normalized, decoded.lower())
            if key in seen:
                continue
            seen.add(key)
            results.append(
                {
                    "token": token,
                    "candidate": decoded,
                    "anchor_type": anchor_type,
                    "confidence": confidence,
                    "status": PROPOSED_STATUS,
                    "auto_publish": False,
                }
            )
            if len(results) >= limit:
                return results

    results.sort(key=lambda item: (-item["confidence"], item["candidate"]))
    return results


def build_cipher_alert(
    product_id: str,
    sku: str,
    tokens: Iterable[str],
    anchors: Iterable[Mapping[str, Any]],
) -> dict:
    """Payload for POST /api/admin/alerts (event_type CIPHER_PROPOSED)."""
    candidates = propose_decodes(tokens, anchors)
    return {
        "product_id": product_id,
        "sku": sku,
        "tokens": list(tokens),
        "candidates": candidates,
        "status": PROPOSED_STATUS,
        "instruction": "Admin must approve or reject before publishing.",
    }
