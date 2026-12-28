"""2-phase 20-photo Meta Graph API v26.0 publisher & Gemini 3.5 Flash-Lite copywriter."""

from __future__ import annotations

import json
import mimetypes
import os
import re
import sys
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

from catalog_client import CatalogClient, PublicProduct
from constants import (
    DEFAULT_MESSENGER_URL,
    FB_PAGE_ID,
    FIRST_COMMENT_DELAY_SECONDS,
    FIRST_COMMENT_RETRIES,
    FORBIDDEN_GRAPH_PARAMS,
    GRAPH_API_VERSION,
    MAIN_POST_CTA_SENTENCE,
    MAX_ALBUM_PHOTOS,
    SITE_URL,
    WAREHOUSE_ADDRESS,
    WAREHOUSE_HOURS,
    WHATSAPP_DISPLAY,
    WHATSAPP_URL,
)
from trend_scorer import ScoredProduct
from validator import (
    ValidationError,
    extract_hashtags,
    sanitize_text,
    validate_album_payload,
    validate_cadence,
    validate_main_post,
)

WARSAW_TZ = ZoneInfo("Europe/Warsaw")
GEMINI_INTERACTIONS_URL = "https://generativelanguage.googleapis.com/v1/interactions"
GEMINI_MODEL = "gemini-3.5-flash-lite"

# Weekday schedule (Monday=0 .. Sunday=6 in Europe/Warsaw)
WEEKDAY_THEMES: dict[int, tuple[str, str, str]] = {
    0: ("T2", "Nowości", "#NowaDostawa #Nowosci2027"),
    1: ("T3", "Odzież S–XXL", "#OdziezHurt #Kolekcja2027"),
    2: ("T4", "Zabawki/Prezenty/Sezonowy", "#ZabawkiHurt #OfertaSezonowa"),
    3: ("T5", "Bestseller Wólka", "#BestselleryB2B #HitSprzedazy"),
    4: ("T6", "AGD/Kartony/Palety", "#AGDHurt #KartonyPalety"),
    5: ("T7", "Mix B2B", "#MixB2B #LiveCommerce"),
    6: ("CN", "Repost bestseller >= 14 dni", "#BestselleryB2B #SprawdzoneHity"),
}

HOOK_ORDER: tuple[str, ...] = ("A", "B", "C", "D", "E")

HOOK_OPENERS: dict[str, str] = {
    "A": "Nowa dostawa hurtowa w Wólce Kosowskiej już gotowa do szybkiej kompletacji dla sklepów i sprzedawców online.",
    "B": "Ten zestaw bestsellerów rotuje wyjątkowo szybko w butikach stacjonarnych, na Allegro oraz podczas transmisji Live.",
    "C": "Sezon karnawałowy i zimowe uzupełnienia półek trwają w najlepsze — sprawdź wyselekcjonowane nowości na nowy kwartał.",
    "D": "Kompletujemy zamówienia w pełnych paczkach, kartonach oraz paletach z błyskawiczną wysyłką w dwadzieścia cztery godziny.",
    "E": "Gotowy wybór towaru B2B z centrum hurtowego w Wólce Kosowskiej dla sklepów, butików oraz sprzedaży internetowej.",
}


def get_weekday_theme(now: datetime | None = None) -> tuple[str, str, str]:
    dt = (now or datetime.now(timezone.utc)).astimezone(WARSAW_TZ)
    return WEEKDAY_THEMES[dt.weekday()]


def choose_next_hook(last_hook: str | None) -> str:
    """Rotate 5 Hooks (A-E) without ever repeating the previous hook consecutively."""
    norm = (last_hook or "").strip().upper()
    if norm not in HOOK_ORDER:
        return HOOK_ORDER[0]
    idx = HOOK_ORDER.index(norm)
    return HOOK_ORDER[(idx + 1) % len(HOOK_ORDER)]


def build_photo_caption(product: PublicProduct) -> str:
    """Build exact 1..20 photo description format with deep link and zero prices."""
    clean_name = sanitize_text(product.name_pl, strip_all_urls=True) or f"Produkt {product.sku}"
    return (
        f"📦 {clean_name} • Kod: {product.sku} | "
        f"Pakiet: {product.pack_size} szt. • Wysyłka 24h PL & UE • "
        f"Zapytaj o cenę hurtową 👉 Link do produktu: {SITE_URL}/?produkt={product.sku}&src=fb_album"
    )


def build_first_comment(
    representative_sku: str,
    *,
    messenger_url: str | None = None,
) -> str:
    """Build +45s First Comment with SKU, catalog, WhatsApp, Messenger, and warehouse address."""
    msgr = (messenger_url or os.environ.get("MESSENGER_URL") or DEFAULT_MESSENGER_URL).strip()
    sku = representative_sku.strip().upper()
    return "\n".join(
        [
            f"Kod reprezentatywny: {sku}",
            f"Katalog B2B: {SITE_URL}",
            f"WhatsApp: {WHATSAPP_URL} ({WHATSAPP_DISPLAY})",
            f"Messenger: {msgr}",
            f"Magazyn: {WAREHOUSE_ADDRESS} ({WAREHOUSE_HOURS})",
        ]
    )


def _category_hashtags(products: list[PublicProduct], theme_tags: str) -> list[str]:
    base = ["#MixHurtWolka", "#WolkaKosowska", "#HurtB2B"]
    extras = [t for t in theme_tags.split() if t.startswith("#")]
    cats = {p.category.lower() for p in products}
    if any("agd" in c for c in cats) and "#AGDHurt" not in extras:
        extras.insert(0, "#AGDHurt")
    elif any("odzież" in c or "odziez" in c for c in cats) and "#OdziezHurt" not in extras:
        extras.insert(0, "#OdziezHurt")
    elif any("zabaw" in c or "prezent" in c for c in cats) and "#ZabawkiPrezenty" not in extras:
        extras.insert(0, "#ZabawkiPrezenty")
    combined = base + extras[:2]
    # Keep 4-5 hashtags
    return combined[:5]


_TRAILING_PREPOSITIONS = frozenset({"z", "ze", "do", "w", "we", "na", "i", "oraz", "od", "dla", "po", "o", "u", "bez"})


def _clean_short_product_name(name: str, max_words: int = 4) -> str:
    words = sanitize_text(name, strip_all_urls=True).split()[:max_words]
    while len(words) > 1 and words[-1].lower().rstrip(".,;:") in _TRAILING_PREPOSITIONS:
        words.pop()
    return " ".join(words)


def build_fallback_main_post(
    products: list[PublicProduct],
    *,
    hook_code: str,
    now: datetime | None = None,
) -> str:
    """Deterministic Polish B2B template fallback (70-130 words, 4 emojis, 4-5 hashtags, 0 prices/links)."""
    day_code, theme_name, theme_tags = get_weekday_theme(now)
    display_theme = "Powrót bestsellerów B2B" if day_code == "CN" else theme_name
    opener = HOOK_OPENERS.get(hook_code, HOOK_OPENERS["A"])

    short_names = [_clean_short_product_name(p.name_pl) for p in products[:3]]
    short_names = [n for n in short_names if n]
    sample_str = ", ".join(short_names[:2]) if short_names else "artykuły sezonowe i AGD"
    categories = sorted({sanitize_text(p.category, strip_all_urls=True) for p in products if p.category})
    cat_str = ", ".join(categories[:3]) if categories else "AGD, Akcesoria, Prezenty"

    hashtags = _category_hashtags(products, theme_tags)
    if len(hashtags) < 4:
        hashtags.append("#HurtowniaPolska")

    paragraphs = [
        f"📦 {opener}",
        (
            f"W dzisiejszym przeglądzie Mix Hurt Wolka ({display_theme}) prezentujemy dwadzieścia pozycji "
            f"z kategorii {cat_str}, między innymi {sample_str}. Oferujemy wyłącznie sprzedaż hurtową "
            f"w pełnych paczkach, kartonach oraz paletach dla sklepów stacjonarnych, butików, "
            f"sprzedawców Allegro i transmisji Live."
        ),
        (
            "🚚 Zamówienia z naszego magazynu w Wólce Kosowskiej realizujemy w dwadzieścia cztery godziny "
            "na terenie całej Polski oraz Unii Europejskiej kurierem DPD, InPost lub za pobraniem. "
            "🏷️ Sprawdź zdjęcia w albumie."
        ),
        f"📲 {MAIN_POST_CTA_SENTENCE}",
        " ".join(hashtags[:5]),
    ]
    post = "\n\n".join(paragraphs)
    errors = validate_main_post(post)
    if errors:
        raise ValidationError(errors)
    return post


def parse_interactions_text(payload: Any) -> str:
    """Extract model text from Gemini Interactions API response (`steps` or `outputs`)."""
    if not isinstance(payload, dict):
        return ""
    texts: list[str] = []

    steps = payload.get("steps")
    if isinstance(steps, list):
        for step in steps:
            if not isinstance(step, dict) or step.get("type") != "model_output":
                continue
            content = step.get("content")
            parts = content if isinstance(content, list) else (content.get("parts", []) if isinstance(content, dict) else [])
            for item in parts:
                if isinstance(item, dict) and item.get("type") == "text" and isinstance(item.get("text"), str):
                    texts.append(item["text"])

    if not texts and isinstance(payload.get("outputs"), list):
        for out in payload["outputs"]:
            if isinstance(out, dict) and out.get("type") == "text" and isinstance(out.get("text"), str):
                texts.append(out["text"])

    return "\n".join(texts).strip()


def generate_main_post_with_ai(
    products: list[PublicProduct],
    *,
    hook_code: str,
    now: datetime | None = None,
    api_key: str | None = None,
    http_post: Callable[[str, dict[str, str], dict[str, Any], int], tuple[int, dict[str, Any]]] | None = None,
) -> tuple[str, str]:
    """Generate MAIN_POST via Gemini 3.5 Flash-Lite Interactions API, falling back to B2B template."""
    key = (api_key if api_key is not None else os.environ.get("GEMINI_API_KEY", "")).strip()
    if not key:
        return build_fallback_main_post(products, hook_code=hook_code, now=now), "fallback_template_no_key"

    _, theme_name, theme_tags = get_weekday_theme(now)
    opener = HOOK_OPENERS.get(hook_code, HOOK_OPENERS["A"])
    sample_list = "; ".join(f"{p.name_pl} ({p.category}, {p.pack_spec})" for p in products[:6])
    hashtags = " ".join(_category_hashtags(products, theme_tags))

    system_instruction = (
        "Jesteś copywriterem B2B dla hurtowni Mix Hurt Wolka w Wólce Kosowskiej. "
        "Napisz post na Facebooka wyłącznie po polsku z pełnymi polskimi znakami (ą, ć, ę, ł, ń, ó, ś, ź, ż). "
        "BEZWZGLĘDNE ZASADY:\n"
        "- Długość: dokładnie między 75 a 115 słów.\n"
        "- W pierwszych 2 liniach użyj co najmniej 1 słowa kluczowego SEO: Mix Hurt Wolka, Wólka Kosowska, hurtownia, Hurt B2B, pakiety, kartony.\n"
        "- ZERO cen, ZERO walut (zł, PLN, EUR, VNĐ), ZERO słów VAT/netto/brutto.\n"
        "- ZERO linków URL (żadnych https, www, .shop, .pl, wa.me, m.me).\n"
        "- ZERO bloków PISANYCH WIELKIMI LITERAMI i ZERO fraz spamowych (Skomentuj, Zostaw kropkę, Napisz Tak, najtaniej).\n"
        "- Dokładnie 4 emoji łącznie w całym poście.\n"
        f"- Zakończ przed hashtagami dokładnie zdaniem: {MAIN_POST_CTA_SENTENCE}\n"
        f"- Na samym końcu dodaj dokładnie te hashtagi: {hashtags}"
    )
    prompt = (
        f"Motyw dnia: {theme_name}. Hook ({hook_code}): {opener}\n"
        f"Wybrane produkty z albumu (20 zdjęć): {sample_list}\n"
        "Podkreśl sprzedaż hurtową (pakiety, kartony, palety), wysyłkę 24h PL & UE (DPD, InPost, COD) "
        "oraz ofertę dla sklepów, butików, sprzedawców Allegro i transmisji Live."
    )

    body = {
        "model": GEMINI_MODEL,
        "input": [{"type": "text", "text": prompt}],
        "system_instruction": system_instruction,
        "generation_config": {"temperature": 0.55, "max_output_tokens": 500},
        "store": False,
    }
    headers = {
        "Content-Type": "application/json",
        "x-goog-api-key": key,
    }

    try:
        if http_post is not None:
            status, resp_json = http_post(GEMINI_INTERACTIONS_URL, headers, body, 25)
        else:
            req = Request(
                GEMINI_INTERACTIONS_URL,
                data=json.dumps(body).encode("utf-8"),
                headers=headers,
                method="POST",
            )
            with urlopen(req, timeout=25) as resp:
                status = int(getattr(resp, "status", 200))
                resp_json = json.loads(resp.read().decode("utf-8"))
        if status >= 400:
            raise RuntimeError(f"Gemini HTTP {status}")
        raw_text = parse_interactions_text(resp_json)
        cleaned = sanitize_text(raw_text, strip_all_urls=True)
        # Ensure base hashtags/CTA didn't get dropped before validating
        errors = validate_main_post(cleaned)
        if not errors:
            return cleaned, f"gemini:{GEMINI_MODEL}"
    except Exception:
        pass

    return build_fallback_main_post(products, hook_code=hook_code, now=now), "fallback_template_after_ai_error"


def default_graph_json_request(
    method: str,
    url: str,
    payload: dict[str, Any] | None,
    token: str,
    timeout: int = 30,
) -> dict[str, Any]:
    _assert_no_deprecated_params(url, payload)
    headers = {"Authorization": f"Bearer {token}"}
    data: bytes | None = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(payload).encode("utf-8")
    req = Request(url, data=data, headers=headers, method=method.upper())
    try:
        with urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except HTTPError as err:
        detail = err.read().decode("utf-8", errors="replace")[:300]
        raise RuntimeError(f"Graph API {err.code}: {detail}") from err


def default_graph_multipart_request(
    url: str,
    fields: dict[str, str],
    file_field: str,
    file_path: Path,
    token: str,
    timeout: int = 60,
) -> dict[str, Any]:
    _assert_no_deprecated_params(url, fields)
    boundary = f"----MixHurtBoundary{uuid.uuid4().hex}"
    chunks: list[bytes] = []

    for k, v in fields.items():
        chunks.append(
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode("utf-8")
        )

    mime_type = mimetypes.guess_type(file_path.name)[0] or "image/jpeg"
    file_bytes = file_path.read_bytes()
    chunks.append(
        (
            f"--{boundary}\r\n"
            f"Content-Disposition: form-data; name=\"{file_field}\"; filename=\"{file_path.name}\"\r\n"
            f"Content-Type: {mime_type}\r\n\r\n"
        ).encode("utf-8")
    )
    chunks.append(file_bytes)
    chunks.append(f"\r\n--{boundary}--\r\n".encode("utf-8"))
    body = b"".join(chunks)

    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": f"multipart/form-data; boundary={boundary}",
    }
    req = Request(url, data=body, headers=headers, method="POST")
    try:
        with urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except HTTPError as err:
        detail = err.read().decode("utf-8", errors="replace")[:300]
        raise RuntimeError(f"Graph API multipart {err.code}: {detail}") from err


def _assert_no_deprecated_params(url: str, payload: dict[str, Any] | None = None) -> None:
    lower_url = url.lower()
    for param in FORBIDDEN_GRAPH_PARAMS:
        if re.search(rf"[?&]{re.escape(param)}=", lower_url):
            raise ValueError(f"Forbidden deprecated Graph API query parameter: {param}")
        if isinstance(payload, dict) and param in payload:
            raise ValueError(f"Forbidden deprecated Graph API payload parameter: {param}")


def resolve_page_access_token(
    token: str,
    page_id: str,
    *,
    json_fn: Callable[[str, str, dict[str, Any] | None, str], dict[str, Any]] | None = None,
) -> str:
    """Resolve a Page Access Token if a User Access Token was supplied (in-memory only, never logged)."""
    clean_tok = token.strip()
    clean_page = page_id.strip()
    if not clean_tok or not clean_page:
        return clean_tok
    caller = json_fn or default_graph_json_request
    try:
        me = caller("GET", f"https://graph.facebook.com/{GRAPH_API_VERSION}/me?fields=id", None, clean_tok)
        if str(me.get("id") or "").strip() == clean_page:
            return clean_tok
    except Exception:
        return clean_tok

    try:
        accounts = caller(
            "GET",
            f"https://graph.facebook.com/{GRAPH_API_VERSION}/me/accounts?fields=id,access_token",
            None,
            clean_tok,
        )
        for row in accounts.get("data") or []:
            if isinstance(row, dict) and str(row.get("id") or "").strip() == clean_page:
                page_tok = str(row.get("access_token") or "").strip()
                if page_tok:
                    return page_tok
    except Exception:
        pass

    try:
        page_obj = caller(
            "GET",
            f"https://graph.facebook.com/{GRAPH_API_VERSION}/{clean_page}?fields=access_token",
            None,
            clean_tok,
        )
        page_tok = str(page_obj.get("access_token") or "").strip()
        if page_tok:
            return page_tok
    except Exception:
        pass

    return clean_tok


def prepare_album_draft(
    scored_products: list[ScoredProduct],
    *,
    catalog_client: CatalogClient,
    media_dir: Path,
    history: dict[str, Any] | None = None,
    messenger_url: str | None = None,
    now: datetime | None = None,
    gemini_api_key: str | None = None,
    gemini_http_post: Callable[[str, dict[str, str], dict[str, Any], int], tuple[int, dict[str, Any]]] | None = None,
) -> dict[str, Any]:
    """Download/prepare up to 20 images, generate MAIN_POST + FIRST_COMMENT, and validate."""
    ref_now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    msgr = (messenger_url or os.environ.get("MESSENGER_URL") or DEFAULT_MESSENGER_URL).strip()
    media_dir.mkdir(parents=True, exist_ok=True)

    prepared_photos: list[dict[str, Any]] = []
    chosen_products: list[PublicProduct] = []

    for sp in scored_products:
        if len(prepared_photos) >= MAX_ALBUM_PHOTOS:
            break
        prod = sp.product
        dest = media_dir / f"{prod.sku}.jpg"
        try:
            prep_info = catalog_client.download_and_prepare_image(prod, dest)
        except Exception:
            if dest.exists():
                dest.unlink(missing_ok=True)
            continue

        chosen_products.append(prod)
        prepared_photos.append(
            {
                "index": len(prepared_photos) + 1,
                "sku": prod.sku,
                "category": prod.category,
                "trend_score": sp.trend_score,
                "pack_size": prod.pack_size,
                "pack_spec": prod.pack_spec,
                "file": str(dest),
                "bytes": prep_info["bytes"],
                "badge_verified": prep_info["badge_stamped"],
                "caption": build_photo_caption(prod),
            }
        )

    if not prepared_photos:
        raise RuntimeError("No valid product images could be prepared for the 20-photo album")

    last_hook = (history or {}).get("last_hook") if isinstance(history, dict) else None
    hook_code = choose_next_hook(last_hook)
    day_code, theme_name, _ = get_weekday_theme(ref_now)
    main_post, copy_source = generate_main_post_with_ai(
        chosen_products,
        hook_code=hook_code,
        now=ref_now,
        api_key=gemini_api_key,
        http_post=gemini_http_post,
    )
    first_comment = build_first_comment(prepared_photos[0]["sku"], messenger_url=msgr)

    draft = {
        "graph_version": GRAPH_API_VERSION,
        "page_id": os.environ.get("FB_PAGE_ID", FB_PAGE_ID).strip() or FB_PAGE_ID,
        "weekday_code": day_code,
        "weekday_theme": theme_name,
        "hook_code": hook_code,
        "copy_source": copy_source,
        "main_post": main_post,
        "photos": prepared_photos,
        "first_comment": first_comment,
        "first_comment_delay_s": FIRST_COMMENT_DELAY_SECONDS,
        "hashtags": extract_hashtags(main_post),
        "messenger_url": msgr,
        "generated_at": ref_now.isoformat().replace("+00:00", "Z"),
    }

    validation = validate_album_payload(draft, messenger_url=msgr, check_files=True)
    if not validation.ok:
        raise ValidationError(validation.errors)
    return draft


def publish_album_two_phase(
    draft: dict[str, Any],
    *,
    history: dict[str, Any] | None = None,
    dry_run: bool = True,
    fb_live: bool = False,
    page_id: str | None = None,
    token: str | None = None,
    now: datetime | None = None,
    graph_json: Callable[[str, str, dict[str, Any] | None, str], dict[str, Any]] | None = None,
    graph_multipart: Callable[[str, dict[str, str], str, Path, str], dict[str, Any]] | None = None,
    sleeper: Callable[[float], None] = time.sleep,
    delayed_comment_fallback: Callable[[str, str], bool] | None = None,
) -> dict[str, Any]:
    """Publish 2-phase 20-photo album (published=false -> attached_media[0..19]) + 45s First Comment."""
    ref_now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    msgr = str(draft.get("messenger_url") or DEFAULT_MESSENGER_URL)
    validation = validate_album_payload(draft, messenger_url=msgr, check_files=True)
    if not validation.ok:
        raise ValidationError(validation.errors)

    skus = [str(p["sku"]).upper() for p in draft["photos"]]
    cadence_errors = validate_cadence(history, skus, now=ref_now)
    if cadence_errors:
        raise ValidationError(cadence_errors)

    if dry_run or not fb_live:
        return {
            **draft,
            "mode": "dry_run",
            "live": False,
            "cadence_ok": True,
            "attached_media_count": len(draft["photos"]),
        }

    resolved_page_id = (page_id or os.environ.get("FB_PAGE_ID") or FB_PAGE_ID).strip()
    raw_token = (token or os.environ.get("FB_PAGE_TOKEN") or "").strip()
    if not raw_token or not resolved_page_id:
        raise RuntimeError("FB_PAGE_TOKEN and FB_PAGE_ID are required for live publishing")

    json_fn = graph_json or (lambda m, u, p, t: default_graph_json_request(m, u, p, t))
    multipart_fn = graph_multipart or (lambda u, f, ff, fp, t: default_graph_multipart_request(u, f, ff, fp, t))
    resolved_token = resolve_page_access_token(raw_token, resolved_page_id, json_fn=json_fn)

    base = f"https://graph.facebook.com/{GRAPH_API_VERSION}/{resolved_page_id}"
    photos_endpoint = f"{base}/photos"
    feed_endpoint = f"{base}/feed"

    # Phase 1: Upload each photo unpublished (published=false)
    photo_ids: list[str] = []
    for item in draft["photos"]:
        resp = multipart_fn(
            photos_endpoint,
            {"published": "false", "caption": str(item["caption"])},
            "source",
            Path(str(item["file"])),
            resolved_token,
        )
        pid = str(resp.get("id") or "")
        if not pid:
            raise RuntimeError(f"Unpublished photo upload failed for {item['sku']}")
        photo_ids.append(pid)

    # Phase 2: Publish feed post with attached_media[0..19]
    attached_media = [{"media_fbid": pid} for pid in photo_ids]
    feed_resp = json_fn(
        "POST",
        feed_endpoint,
        {"message": draft["main_post"], "attached_media": attached_media},
        resolved_token,
    )
    post_id = str(feed_resp.get("id") or "")
    if not post_id:
        raise RuntimeError("Feed post publish returned no post id")

    # Phase 3: Sleep +45s then post First Comment with 3 retries (+ optional D1 fallback)
    sleeper(FIRST_COMMENT_DELAY_SECONDS)
    comment_endpoint = f"https://graph.facebook.com/{GRAPH_API_VERSION}/{post_id}/comments"
    comment_id = ""
    comment_attempts = 0
    last_comment_err = ""
    for attempt in range(1, FIRST_COMMENT_RETRIES + 1):
        comment_attempts = attempt
        try:
            c_resp = json_fn("POST", comment_endpoint, {"message": draft["first_comment"]}, resolved_token)
            comment_id = str(c_resp.get("id") or "")
            if comment_id:
                break
        except Exception as exc:
            last_comment_err = str(exc)
            if attempt < FIRST_COMMENT_RETRIES:
                sleeper(2 * attempt)

    comment_status = "posted" if comment_id else "failed"
    if not comment_id:
        queued = False
        if delayed_comment_fallback is not None:
            try:
                queued = bool(delayed_comment_fallback(post_id, str(draft["first_comment"])))
            except Exception:
                queued = False
        if queued:
            comment_status = "queued_d1_fallback"
        else:
            print(
                f"WARNING: First Comment failed after {comment_attempts} retries: {last_comment_err}",
                file=sys.stderr,
            )

    return {
        **draft,
        "mode": "live",
        "live": True,
        "post_id": post_id,
        "photo_ids": photo_ids,
        "attached_media_count": len(attached_media),
        "comment_id": comment_id,
        "comment_attempts": comment_attempts,
        "comment_status": comment_status,
        "published_at": ref_now.isoformat().replace("+00:00", "Z"),
    }
