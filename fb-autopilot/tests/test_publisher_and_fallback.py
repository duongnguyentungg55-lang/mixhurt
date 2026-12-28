"""Tests for Meta Graph API v26.0 2-phase publisher, Gemini fallback, and hook/weekday rotation."""

from __future__ import annotations

import io
from datetime import datetime, timezone
from pathlib import Path

import pytest

from catalog_client import CatalogClient, PublicProduct
from constants import DEFAULT_MESSENGER_URL, FORBIDDEN_GRAPH_PARAMS, GRAPH_API_VERSION
from publisher import (
    choose_next_hook,
    generate_main_post_with_ai,
    get_weekday_theme,
    prepare_album_draft,
    publish_album_two_phase,
)
from trend_scorer import score_product
from validator import validate_main_post


def _sample_products(n: int = 20) -> list[PublicProduct]:
    now_ms = int(datetime(2026, 12, 27, 10, 0, 0, tzinfo=timezone.utc).timestamp() * 1000)
    cats = ["AGD", "Odzież", "Zabawki", "Prezenty"]
    out: list[PublicProduct] = []
    for i in range(1, n + 1):
        sku = f"MHW-TST-{i:03d}"
        cat = cats[(i - 1) % len(cats)]
        out.append(
            PublicProduct(
                sku=sku,
                name_pl=f"Produkt testowy hurtowy z Polski nr {i} święta",
                category=cat,
                pack_size=6 + (i % 6),
                pack_unit="kartony",
                pack_spec=f"kartony ({6 + (i % 6)} szt.)",
                image_url=f"/api/media/m_{i:03d}",
                images=[f"/api/media/m_{i:03d}"],
                badge="NOWOŚĆ",
                stock="Dostępny",
                desc_pl="Towar sezonowy i nowość 2027",
                variant="Kartony",
                updated_at_ms=now_ms,
                created_at_ms=now_ms,
                has_brand_badge=True,
                source="api/products",
            )
        )
    return out


def _fake_jpeg_bytes() -> bytes:
    try:
        from PIL import Image

        im = Image.new("RGB", (600, 600), (220, 230, 240))
        buf = io.BytesIO()
        im.save(buf, format="JPEG", quality=85)
        return buf.getvalue()
    except ImportError:
        return b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00" + b"\x00" * 2048 + b"\xff\xd9"


def test_hook_rotation_and_weekday_schedule() -> None:
    assert choose_next_hook(None) == "A"
    assert choose_next_hook("A") == "B"
    assert choose_next_hook("B") == "C"
    assert choose_next_hook("C") == "D"
    assert choose_next_hook("D") == "E"
    assert choose_next_hook("E") == "A"

    # Monday -> Sunday (Dec 21..27, 2026)
    expected = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"]
    for offset, code in enumerate(expected):
        dt = datetime(2026, 12, 21 + offset, 10, 0, 0, tzinfo=timezone.utc)
        day_code, _, _ = get_weekday_theme(dt)
        assert day_code == code


def test_gemini_fallback_when_api_key_missing_or_errors(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    prods = _sample_products(4)

    text, src = generate_main_post_with_ai(prods, hook_code="C", api_key="")
    assert src == "fallback_template_no_key"
    assert validate_main_post(text) == []

    # When API returns 429, cleanly falls back to Polish template
    def failing_gemini(url, headers, body, timeout):
        assert headers["x-goog-api-key"] == "fake-key"
        assert body["model"] == "gemini-3.5-flash-lite"
        return 429, {"error": "quota"}

    text2, src2 = generate_main_post_with_ai(prods, hook_code="D", api_key="fake-key", http_post=failing_gemini)
    assert src2 == "fallback_template_after_ai_error"
    assert validate_main_post(text2) == []

    # When Gemini returns valid Interactions response, uses it
    valid_ai_copy = (
        "📦 Mix Hurt Wolka z Wólki Kosowskiej prezentuje nową partię hurtową dla sklepów oraz butików.\n\n"
        "W dzisiejszej ofercie B2B czekają wybrane produkty AGD, zabawki, odzież oraz artykuły sezonowe dostępne "
        "w pełnych paczkach, kartonach i paletach. Towar świetnie rotuje w sprzedaży stacjonarnej, na Allegro "
        "oraz podczas transmisji Live na Facebooku. 🚚 Wysyłka realizowana jest sprawnie w dwadzieścia cztery godziny "
        "na terenie Polski i Unii Europejskiej kurierem DPD, InPost oraz za pobraniem. 🏷️ Wybierz modele z albumu.\n\n"
        "📲 Zapytaj o cenę hurtową — szczegóły w pierwszym komentarzu lub na WhatsApp.\n\n"
        "#MixHurtWolka #WolkaKosowska #HurtB2B #NowaDostawa"
    )

    def ok_gemini(url, headers, body, timeout):
        assert url == "https://generativelanguage.googleapis.com/v1/interactions"
        return 200, {"steps": [{"type": "model_output", "content": [{"type": "text", "text": valid_ai_copy}]}]}

    text3, src3 = generate_main_post_with_ai(prods, hook_code="A", api_key="fake-key", http_post=ok_gemini)
    assert src3 == "gemini:gemini-3.5-flash-lite"
    assert validate_main_post(text3) == []


def test_two_phase_20_photo_album_and_45s_comment_retries(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    jpg_bytes = _fake_jpeg_bytes()
    client = CatalogClient(http_get=lambda url, timeout: (200, {"content-type": "image/jpeg"}, jpg_bytes))

    prods = _sample_products(20)
    scored = [score_product(p) for p in prods]
    draft = prepare_album_draft(
        scored,
        catalog_client=client,
        media_dir=tmp_path / "media",
        history={"posts": [], "posted_skus": {}, "last_hook": "A"},
        messenger_url=DEFAULT_MESSENGER_URL,
    )
    assert len(draft["photos"]) == 20
    assert draft["hook_code"] == "B"
    assert draft["graph_version"] == GRAPH_API_VERSION

    # Dry-run makes zero Graph API calls
    dry_res = publish_album_two_phase(draft, dry_run=True, fb_live=False)
    assert dry_res["live"] is False
    assert dry_res["attached_media_count"] == 20

    # Live mode executes 2-phase upload (20 unpublished photos -> attached_media[0..19] -> +45s comment with retry)
    photo_calls: list[tuple[str, dict[str, str]]] = []
    json_calls: list[tuple[str, str, dict]] = []
    sleeps: list[float] = []
    comment_attempts = {"n": 0}

    def fake_multipart(url: str, fields: dict[str, str], file_field: str, file_path: Path, token: str):
        for bad in FORBIDDEN_GRAPH_PARAMS:
            assert f"{bad}=" not in url
            assert bad not in fields
        assert fields["published"] == "false"
        photo_calls.append((url, fields))
        return {"id": f"photo_{len(photo_calls)}"}

    def fake_json(method: str, url: str, payload: dict | None, token: str):
        for bad in FORBIDDEN_GRAPH_PARAMS:
            assert f"{bad}=" not in url
        json_calls.append((method, url, payload or {}))
        if url.endswith("/comments"):
            comment_attempts["n"] += 1
            if comment_attempts["n"] < 3:
                raise RuntimeError("transient 500")
            return {"id": "comment_ok_3"}
        return {"id": "1487853314410075_555"}

    live_res = publish_album_two_phase(
        draft,
        history={"posts": [], "posted_skus": {}},
        dry_run=False,
        fb_live=True,
        page_id="1487853314410075",
        token="secret-token",
        graph_json=fake_json,
        graph_multipart=fake_multipart,
        sleeper=lambda s: sleeps.append(s),
    )

    assert live_res["live"] is True
    assert len(photo_calls) == 20
    assert photo_calls[0][0] == "https://graph.facebook.com/v26.0/1487853314410075/photos"
    feed_call = next(c for c in json_calls if c[1].endswith("/feed"))
    assert feed_call[1] == "https://graph.facebook.com/v26.0/1487853314410075/feed"
    assert len(feed_call[2]["attached_media"]) == 20
    assert feed_call[2]["attached_media"][19] == {"media_fbid": "photo_20"}
    assert sleeps[0] == 45
    assert comment_attempts["n"] == 3
    assert live_res["comment_id"] == "comment_ok_3"
    assert live_res["comment_status"] == "posted"


def test_user_token_exchanged_for_page_token(tmp_path: Path) -> None:
    from publisher import resolve_page_access_token

    def fake_graph(method: str, url: str, payload, token: str):
        if "/me?fields=id" in url:
            assert token == "user-token"
            return {"id": "1822303489047375"}
        if "/me/accounts" in url:
            assert token == "user-token"
            return {"data": [{"id": "1487853314410075", "access_token": "page-token-exchanged"}]}
        return {}

    resolved = resolve_page_access_token("user-token", "1487853314410075", json_fn=fake_graph)
    assert resolved == "page-token-exchanged"

