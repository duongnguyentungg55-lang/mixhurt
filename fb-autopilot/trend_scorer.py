"""Pinned Page intro post (--init-page) & Trend Score (0-100) engine for Mix Hurt Wolka."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from catalog_client import PublicProduct
from constants import (
    FB_PAGE_ID,
    FORBIDDEN_GRAPH_PARAMS,
    GRAPH_API_VERSION,
    MAX_ALBUM_PHOTOS,
    MIN_TREND_SCORE,
    SHIPPING_SUMMARY,
    SITE_URL,
    WAREHOUSE_ADDRESS,
    WAREHOUSE_HOURS,
    WHATSAPP_DISPLAY,
    WHATSAPP_URL,
)
from validator import ValidationError, get_recent_posted_skus, parse_iso_timestamp, validate_pinned_post

# Late December -> Q1/2027 Poland B2B seasonal keyword buckets
SEASONAL_BUCKETS: dict[str, tuple[str, ...]] = {
    "sylwester_karnawal": (
        "sylwester",
        "karnawał",
        "karnawal",
        "imprez",
        "party",
        "projektor",
        "gwiazd",
        "led",
        "lampa",
        "oświetlen",
        "oswietlen",
        "światł",
        "lustro",
        "makijaż",
        "makijaz",
        "kosmetycz",
        "aparat",
        "dekorac",
        "złot",
        "srebrn",
        "prezent",
        "prezenty",
    ),
    "zima": (
        "zimow",
        "zima",
        "zimę",
        "czapk",
        "szalik",
        "komin",
        "rękawicz",
        "rekawicz",
        "skarpety",
        "polar",
        "ociepl",
        "termicz",
        "pompon",
        "sweter",
        "kurtk",
        "świątecz",
        "swiatecz",
    ),
    "agd_fast": (
        "agd",
        "suszark",
        "siekacz",
        "usb",
        "kabel",
        "ładowark",
        "ladowark",
        "nawilżacz",
        "nawilzacz",
        "blender",
        "czajnik",
        "elektrycz",
        "elektron",
        "akcesoria",
    ),
    "nowosci_live_allegro": (
        "nowość",
        "nowosc",
        "bestseller",
        "hot",
        "hit",
        "komplet",
        "zestaw",
        "butik",
        "allegro",
        "live",
        "tiktok",
        "2027",
    ),
}


@dataclass
class ScoredProduct:
    product: PublicProduct
    trend_score: int
    seasonal_score: int
    freshness_stock_score: int
    dedup_rotation_score: int
    media_score: int
    matched_signals: list[str]


def build_pinned_intro_post() -> str:
    """Build the Polish B2B pinned warehouse introduction post (0 public prices)."""
    message = "\n".join(
        [
            "🏢 Mix Hurt Wolka — Centrum Hurtowe B2B z Wólki Kosowskiej",
            "",
            "Kompleksowe zaopatrzenie hurtowe dla sklepów stacjonarnych, butików, sprzedawców Allegro oraz transmisji Live na Facebooku i TikToku.",
            "",
            "📦 Asortyment hurtowy:",
            "• AGD, Zabawki, Odzież S–XXL, Dekoracje & Kolekcja sezonowa",
            "• Konfekcjonowanie B2B: Pakiety, Kartony & Palety",
            "",
            "🚚 Logistyka i realizacja:",
            f"• {SHIPPING_SUMMARY}",
            f"• Magazyn i odbiór osobisty: {WAREHOUSE_ADDRESS}, {WAREHOUSE_HOURS}",
            "",
            "📲 Kontakt hurtowy (zapytania o ofertę B2B bez cen publicznych):",
            f"• WhatsApp: {WHATSAPP_DISPLAY} ({WHATSAPP_URL})",
            f"• Katalog produktów online: {SITE_URL}",
            "",
            "#MixHurtWolka #WolkaKosowska #HurtB2B #HurtowniaPolska",
        ]
    )
    errors = validate_pinned_post(message)
    if errors:
        raise ValidationError(errors)
    return message


def _assert_clean_graph_url(url: str) -> None:
    lower = url.lower()
    for param in FORBIDDEN_GRAPH_PARAMS:
        if re.search(rf"[?&]{re.escape(param)}=", lower):
            raise ValueError(f"Forbidden deprecated Graph API parameter detected: {param}")


def init_or_check_pinned_page(
    *,
    page_id: str = FB_PAGE_ID,
    token: str = "",
    dry_run: bool = True,
    fb_live: bool = False,
    history: dict[str, Any] | None = None,
    graph_request: Callable[[str, str, dict[str, Any] | None, str], dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Create or verify the pinned Page intro post via Meta Graph API v26.0."""
    pinned_text = build_pinned_intro_post()
    if dry_run or not fb_live:
        return {
            "mode": "dry_run",
            "graph_version": GRAPH_API_VERSION,
            "page_id": page_id,
            "status": "dry_run_validated",
            "pinned_post_message": pinned_text,
            "existing_pinned_post_id": (history or {}).get("pinned_post_id"),
        }

    if not token.strip():
        raise RuntimeError("FB_PAGE_TOKEN is required for live --init-page")
    from publisher import default_graph_json_request, resolve_page_access_token

    if graph_request is None:
        graph_request = default_graph_json_request
    active_token = resolve_page_access_token(token, page_id, json_fn=graph_request)

    base = f"https://graph.facebook.com/{GRAPH_API_VERSION}/{page_id}"
    check_url = f"{base}/posts?fields=id,message,is_pinned&limit=20"
    _assert_clean_graph_url(check_url)
    posts_resp = graph_request("GET", check_url, None, active_token)
    for post in posts_resp.get("data") or []:
        if not isinstance(post, dict):
            continue
        msg = str(post.get("message") or "")
        if post.get("is_pinned") and "Mix Hurt Wolka" in msg and SITE_URL in msg:
            return {
                "mode": "live",
                "graph_version": GRAPH_API_VERSION,
                "page_id": page_id,
                "status": "already_pinned",
                "pinned_post_id": str(post.get("id") or ""),
                "pinned_post_message": pinned_text,
            }

    feed_url = f"{base}/feed"
    _assert_clean_graph_url(feed_url)
    created = graph_request("POST", feed_url, {"message": pinned_text}, active_token)
    post_id = str(created.get("id") or "")
    if not post_id:
        raise RuntimeError("Failed to create pinned intro post: missing post id")

    pin_url = f"https://graph.facebook.com/{GRAPH_API_VERSION}/{post_id}"
    _assert_clean_graph_url(pin_url)
    graph_request("POST", pin_url, {"is_pinned": True}, active_token)

    return {
        "mode": "live",
        "graph_version": GRAPH_API_VERSION,
        "page_id": page_id,
        "status": "created_and_pinned",
        "pinned_post_id": post_id,
        "pinned_post_message": pinned_text,
    }


def load_trends_inbox(path: Path | None) -> dict[str, Any]:
    if not path or not path.is_file():
        return {"keywords": [], "hot_categories": [], "boost_skus": {}}
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            return {"keywords": [], "hot_categories": [], "boost_skus": {}}
        return raw
    except (OSError, json.JSONDecodeError):
        return {"keywords": [], "hot_categories": [], "boost_skus": {}}


def _recent_category_counts(history: dict[str, Any] | None, now: datetime) -> tuple[dict[str, int], set[str]]:
    counts: dict[str, int] = {}
    last_post_categories: set[str] = set()
    if not isinstance(history, dict):
        return counts, last_post_categories
    posts = history.get("posts")
    if not isinstance(posts, list):
        return counts, last_post_categories

    cutoff_ts = now.timestamp() - 14 * 86400
    latest_ts = -1.0
    for entry in posts:
        if not isinstance(entry, dict) or entry.get("dry_run"):
            continue
        dt = parse_iso_timestamp(str(entry.get("published_at") or ""))
        if not dt or dt.timestamp() < cutoff_ts:
            continue
        cats = [str(c).strip().lower() for c in (entry.get("categories") or []) if str(c).strip()]
        for cat in cats:
            counts[cat] = counts.get(cat, 0) + 1
        if dt.timestamp() > latest_ts and cats:
            latest_ts = dt.timestamp()
            last_post_categories = set(cats)
    return counts, last_post_categories


def score_product(
    product: PublicProduct,
    *,
    history: dict[str, Any] | None = None,
    trends_inbox: dict[str, Any] | None = None,
    now: datetime | None = None,
) -> ScoredProduct:
    """Compute Trend Score (0-100) = 40% seasonal/inbox + 25% <48h/stock + 20% 14d dedup/rot + 15% >=4 HD imgs."""
    ref_now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    inbox = trends_inbox or {}
    signals: list[str] = []

    # 1. Seasonal & Poland market fit (40 pts max)
    haystack = " ".join(
        [product.name_pl, product.category, product.desc_pl, product.variant, product.badge]
    ).lower()
    matched_buckets: list[str] = []
    for bucket, keywords in SEASONAL_BUCKETS.items():
        if any(kw in haystack for kw in keywords):
            matched_buckets.append(bucket)
            signals.append(f"season:{bucket}")

    if len(matched_buckets) >= 3:
        seasonal_base = 36
    elif len(matched_buckets) == 2:
        seasonal_base = 30
    elif len(matched_buckets) == 1:
        seasonal_base = 23
    else:
        seasonal_base = 12

    inbox_bonus = 0
    inbox_keywords = [str(k).strip().lower() for k in (inbox.get("keywords") or []) if str(k).strip()]
    for kw in inbox_keywords:
        if kw in haystack:
            inbox_bonus += 6
            signals.append(f"inbox_kw:{kw}")
            if inbox_bonus >= 12:
                break

    hot_cats = {str(c).strip().lower() for c in (inbox.get("hot_categories") or []) if str(c).strip()}
    if product.category.strip().lower() in hot_cats:
        inbox_bonus += 6
        signals.append(f"inbox_cat:{product.category}")

    boost_skus = inbox.get("boost_skus")
    if isinstance(boost_skus, list) and product.sku in [str(s).strip().upper() for s in boost_skus]:
        inbox_bonus += 10
        signals.append("inbox_sku")
    elif isinstance(boost_skus, dict) and product.sku in {str(k).upper(): v for k, v in boost_skus.items()}:
        inbox_bonus += 10
        signals.append("inbox_sku")

    seasonal_score = min(40, seasonal_base + min(12, inbox_bonus))

    # 2. Freshness < 48h & Ready-stock 24h PL/EU (25 pts max)
    in_stock = not bool(re.search(r"\b(brak|niedostępn|out\s*of\s*stock)\b", product.stock, re.I))
    stock_pts = 12 if in_stock else 0

    ref_ts_ms = product.updated_at_ms or product.created_at_ms
    if ref_ts_ms > 0:
        age_hours = max(0.0, (ref_now.timestamp() * 1000 - ref_ts_ms) / 3_600_000)
        if age_hours <= 48:
            fresh_pts = 13
            signals.append("fresh:<48h")
        elif age_hours <= 168:  # 7 days
            fresh_pts = 10
        elif age_hours <= 504:  # 21 days
            fresh_pts = 7
        else:
            fresh_pts = 3
    else:
        fresh_pts = 5

    freshness_stock_score = min(25, stock_pts + fresh_pts)

    # 3. 14-day SKU deduplication & category rotation (20 pts max)
    recent_skus = get_recent_posted_skus(history, days=14, now=ref_now)
    if product.sku in recent_skus:
        dedup_rotation_score = 0
        signals.append("dup:14d")
    else:
        cat_counts, last_cats = _recent_category_counts(history, ref_now)
        cat_key = product.category.strip().lower()
        if cat_key not in last_cats and cat_counts.get(cat_key, 0) == 0:
            rot_pts = 8
        elif cat_key not in last_cats:
            rot_pts = 6
        else:
            rot_pts = 3
        dedup_rotation_score = 12 + rot_pts

    # 4. High-res clean images >= 4 (15 pts max)
    img_count = len(product.images)
    if img_count >= 4:
        media_score = 15
        signals.append("media:>=4")
    elif img_count >= 2:
        media_score = 11
    elif img_count == 1:
        media_score = 8
    else:
        media_score = 0

    total = max(0, min(100, seasonal_score + freshness_stock_score + dedup_rotation_score + media_score))
    return ScoredProduct(
        product=product,
        trend_score=total,
        seasonal_score=seasonal_score,
        freshness_stock_score=freshness_stock_score,
        dedup_rotation_score=dedup_rotation_score,
        media_score=media_score,
        matched_signals=signals,
    )


def select_top_products(
    products: list[PublicProduct],
    *,
    history: dict[str, Any] | None = None,
    trends_inbox: dict[str, Any] | None = None,
    min_score: int = MIN_TREND_SCORE,
    limit: int = MAX_ALBUM_PHOTOS,
    now: datetime | None = None,
    allow_repost_older_than_14d: bool = False,
) -> list[ScoredProduct]:
    """Score, filter >= min_score, exclude 14d duplicate SKUs, and round-robin diversify categories."""
    ref_now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    recent_skus = get_recent_posted_skus(history, days=14, now=ref_now)

    scored: list[ScoredProduct] = []
    for prod in products:
        if prod.sku in recent_skus:
            continue
        sp = score_product(prod, history=history, trends_inbox=trends_inbox, now=ref_now)
        if sp.trend_score >= min_score:
            scored.append(sp)

    # Sunday repost preference: prioritize items whose SKU was posted >= 14 days ago if available
    old_posted_skus: set[str] = set()
    if allow_repost_older_than_14d and isinstance(history, dict):
        cutoff_14d = ref_now.timestamp() - 14 * 86400
        for sku, ts in (history.get("posted_skus") or {}).items():
            dt = parse_iso_timestamp(str(ts))
            if dt and dt.timestamp() <= cutoff_14d:
                old_posted_skus.add(str(sku).strip().upper())

    scored.sort(
        key=lambda s: (
            1 if (allow_repost_older_than_14d and s.product.sku in old_posted_skus) else 0,
            s.trend_score,
            s.product.updated_at_ms,
        ),
        reverse=True,
    )

    # Category-diverse round-robin selection from top candidates while preserving high-score order
    by_cat: dict[str, list[ScoredProduct]] = {}
    for item in scored:
        by_cat.setdefault(item.product.category, []).append(item)

    selected: list[ScoredProduct] = []
    while len(selected) < limit and any(by_cat.values()):
        for cat in list(by_cat.keys()):
            bucket = by_cat[cat]
            if not bucket:
                continue
            selected.append(bucket.pop(0))
            if len(selected) >= limit:
                break

    return selected
