"""Map free-text pickup notes to the 10 official zones and stall codes A1..Z99.

Zero-VPS rule: a note is only usable when it resolves to exactly one known zone
and one stall in A1..Z99. Date codes like DDMMYY-123 are rejected, not guessed.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import asdict, dataclass
from typing import Any

ZONES: tuple[str, ...] = (
    "Chợ đêm",
    "ASG",
    "GD1",
    "GD2",
    "GD3",
    "GD4",
    "GD5",
    "GD6",
    "EACC",
    "EUROPEAN",
)

ROUTE: tuple[tuple[str, str], ...] = (
    ("Chợ đêm/PCH", "03:00"),
    ("EACC", "05:00"),
    ("GD", "07:00"),
    ("ASG", "08:00"),
    ("EUROPEAN", "08:30+"),
)

# Aliases are intentionally small and explicit; unknown text never defaults to a zone.
ZONE_ALIASES: dict[str, str] = {
    "chợ đêm": "Chợ đêm",
    "cho dem": "Chợ đêm",
    "chi dem": "Chợ đêm",
    "pch": "Chợ đêm",
    "asg": "ASG",
    "gd1": "GD1",
    "gd 1": "GD1",
    "gd2": "GD2",
    "gd 2": "GD2",
    "gd3": "GD3",
    "gd 3": "GD3",
    "gd4": "GD4",
    "gd 4": "GD4",
    "gd5": "GD5",
    "gd 5": "GD5",
    "gd6": "GD6",
    "gd 6": "GD6",
    "eacc": "EACC",
    "european": "EUROPEAN",
    "eu": "EUROPEAN",
}

STALL_RE = re.compile(r"\b([A-Za-z])\s?([1-9][0-9]?)\b")
# DDMMYY-<number> — scrapers must reject these instead of treating them as SKUs.
DATE_CODE_RE = re.compile(r"\b(?:0[1-9]|[12][0-9]|3[01])(?:0[1-9]|1[0-2])\d{2}-\d{1,6}\b")
SHORT_TOKEN_RE = re.compile(r"\b[A-Za-z0-9]{1,3}\b")


@dataclass(frozen=True)
class Location:
    zone: str | None
    stall: str | None
    raw: str
    ok: bool
    reason: str | None = None

    def to_json(self) -> dict[str, Any]:
        return asdict(self)


def _fold(text: str) -> str:
    """Lowercase, strip Vietnamese tone marks and punctuation noise for matching."""
    decomposed = unicodedata.normalize("NFKD", text.lower())
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    # NFKD does not decompose đ/Đ (stroke), so map them explicitly or every
    # Vietnamese note ("Chợ đêm") would fail to match the "cho dem" alias.
    stripped = stripped.replace("đ", "d")
    return re.sub(r"[^a-z0-9]+", " ", stripped).strip()


def detect_date_code(text: str) -> str | None:
    match = DATE_CODE_RE.search(text or "")
    return match.group(0) if match else None


def has_short_token(text: str) -> bool:
    """Flag 1-3 char tokens that are not part of a known zone/stall code."""
    folded = _fold(text or "")
    if not folded:
        return False
    for token in folded.split():
        if len(token) <= 3 and token not in {"gd", "asg", "eu", "pch"}:
            return True
    return False


def _contains(folded: str, phrase: str) -> bool:
    return re.search(rf"(?<!\w){re.escape(phrase)}(?!\w)", folded) is not None


def resolve_location(note: str) -> Location:
    raw = note or ""
    folded = _fold(raw)

    if detect_date_code(raw):
        return Location(None, None, raw, False, "DATE_CODE_REJECTED")

    zone: str | None = None
    for alias, canonical in ZONE_ALIASES.items():
        if _contains(folded, alias):
            zone = canonical
            break

    stalls: list[str] = []
    for match in STALL_RE.finditer(raw):
        letter, number = match.group(1).upper(), int(match.group(2))
        if 1 <= number <= 99:
            stalls.append(f"{letter}{number}")

    # Prefer the first explicit stall; if several appear, the note is ambiguous.
    if len(stalls) > 1:
        return Location(zone, None, raw, False, "AMBIGUOUS_STALL")

    stall = stalls[0] if stalls else None
    if zone is None:
        return Location(None, stall, raw, False, "ZONE_UNKNOWN")
    if stall is None:
        return Location(zone, None, raw, False, "STALL_MISSING")
    if has_short_token(raw):
        # A 1-3 char token outside the known vocabulary is usually a truncated code.
        if not re.search(r"\b[A-Z]\s?[1-9][0-9]?\b", raw, re.IGNORECASE):
            return Location(zone, stall, raw, False, "SHORT_TOKEN_SUSPICIOUS")
    return Location(zone, stall, raw, True)


def route_for(zone: str | None) -> str | None:
    if not zone:
        return None
    for label, slot in ROUTE:
        if zone.startswith(label.split("/")[0]) or label == zone:
            return slot
    if zone == "Chợ đêm":
        return "03:00"
    return None


def normalize_locations(notes: list[str]) -> list[dict[str, Any]]:
    return [resolve_location(note).to_json() for note in notes]