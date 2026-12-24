"""SKU cipher decoder — proposes candidates only, never publishes.

Every decode lands in `proposed_needs_approval`. The Worker/broker must require
an explicit admin decision before a SKU can reach products/published state.
"""

from __future__ import annotations

from typing import Any, Iterable, Mapping

PROPOSED_STATUS = "proposed_needs_approval"
APPROVED_STATUS = "approved"
MAX_CANDIDATES = 20


def _normalize(token: str) -> str:
    return " ".join((token or "").strip().lower().split())


def propose_decodes(
    tokens: Iterable[str],
    anchors: Iterable[Mapping[str, Any]],
    limit: int = MAX_CANDIDATES,
) -> list[dict[str, Any]]:
    """Return candidate decodes for `tokens` against `anchors`.

    Anchor shape: {"raw_token": "...", "decoded_value": "...", "anchor_type": "color"|"size"|"brand"}
    Matching is exact-first (0.95) then substring (0.75). Results are sorted by
    confidence and capped; each entry stays in proposed_needs_approval.
    """
    anchor_list = list(anchors)
    prepared: list[tuple[str, str, str, float]] = []
    for anchor in anchor_list:
        raw = _normalize(str(anchor.get("raw_token", "")))
        decoded = str(anchor.get("decoded_value", ""))
        if not raw or not decoded:
            continue
        anchor_type = str(anchor.get("anchor_type", "unknown"))
        prepared.append((raw, decoded, anchor_type, 0.0))

    seen: set[tuple[str, str]] = set()
    results: list[dict[str, Any]] = []
    for token in tokens:
        normalized = _normalize(str(token))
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
) -> dict[str, Any]:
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