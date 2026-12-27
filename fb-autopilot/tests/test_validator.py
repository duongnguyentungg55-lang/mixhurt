"""Tests for 2-layer validator: prices, VAT, links, 16 domains, internal tokens, bait, cadence & 14d dedup."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from constants import BLOCKED_SUPPLIER_DOMAINS, MAIN_POST_CTA_SENTENCE
from validator import (
    sanitize_text,
    validate_album_payload,
    validate_cadence,
    validate_first_comment,
    validate_main_post,
    validate_photo_caption,
)


def _valid_main_post() -> str:
    return (
        "📦 Nowa dostawa hurtowa w Wólce Kosowskiej już gotowa dla sklepów, butików oraz sprzedawców online.\n\n"
        "W dzisiejszym przeglądzie Mix Hurt Wolka prezentujemy dwadzieścia pozycji z kategorii AGD, Akcesoria oraz Prezenty. "
        "Wszystkie modele sprzedajemy wyłącznie w pełnych paczkach, kartonach oraz paletach z myślą o sklepach stacjonarnych, "
        "butikach, sprzedawcach Allegro i transmisjach sprzedażowych Live. 🚚 Wysyłka realizowana jest w dwadzieścia cztery godziny "
        "na terenie Polski i Unii Europejskiej kurierem DPD, InPost oraz za pobraniem. 🏷️ Sprawdź szczegóły w albumie.\n\n"
        f"📲 {MAIN_POST_CTA_SENTENCE}\n\n"
        "#MixHurtWolka #WolkaKosowska #HurtB2B #NowaDostawa"
    )


def _valid_photo_caption(sku: str = "MHW-AGD-001") -> str:
    return (
        f"📦 Suszarka do włosów • Kod: {sku} | Pakiet: 6 szt. • Wysyłka 24h PL & UE • "
        f"Zapytaj o cenę hurtową 👉 Link do produktu: https://mixhurtwolka.shop/?produkt={sku}&src=fb_album"
    )


def _valid_first_comment(sku: str = "MHW-AGD-001") -> str:
    return (
        f"Kod reprezentatywny: {sku}\n"
        "Katalog B2B: https://mixhurtwolka.shop\n"
        "WhatsApp: https://wa.me/48880659992 (+48 880 659 992)\n"
        "Messenger: https://m.me/61597170003642\n"
        "Magazyn: ul. Nadrzeczna 16, Wólka Kosowska (Pn–Sb 07:00–16:00)"
    )


@pytest.mark.parametrize(
    "leak",
    [
        "19,90 zł",
        "120 PLN",
        "45 EUR",
        "250000 VNĐ",
        "23% VAT",
        "cena netto",
        "wartość brutto",
        "19.90",
    ],
)
def test_blocks_price_currency_and_vat_in_all_channels(leak: str) -> None:
    main = _valid_main_post().replace("w albumie.", f"w albumie {leak}.")
    assert any("PRICE_OR_TAX" in e for e in validate_main_post(main))

    photo_cap = _valid_photo_caption("MHW-AGD-001").replace("Suszarka", f"Suszarka {leak}")
    assert any("PRICE_OR_TAX" in e for e in validate_photo_caption(photo_cap, "MHW-AGD-001"))

    fc = _valid_first_comment("MHW-AGD-001") + f"\n{leak}"
    assert any("PRICE_OR_TAX" in e for e in validate_first_comment(fc, "MHW-AGD-001", "https://m.me/61597170003642"))


def test_blocks_links_in_main_post() -> None:
    for link in (
        "https://mixhurtwolka.shop",
        "www.mixhurtwolka.shop",
        "wa.me/48880659992",
        "m.me/61597170003642",
        "mixhurtwolka.shop",
    ):
        bad = _valid_main_post().replace("w albumie.", f"na {link}.")
        assert "MAIN_POST_LINK_FORBIDDEN" in validate_main_post(bad)


@pytest.mark.parametrize("domain", BLOCKED_SUPPLIER_DOMAINS)
def test_blocks_all_16_supplier_domains(domain: str) -> None:
    assert len(BLOCKED_SUPPLIER_DOMAINS) == 16
    bad_main = _valid_main_post().replace("w albumie.", f"z {domain}.")
    assert any("BLOCKED_DOMAIN" in e for e in validate_main_post(bad_main))

    bad_photo = _valid_photo_caption("MHW-AGD-001") + f" {domain}"
    assert any("BLOCKED_DOMAIN" in e for e in validate_photo_caption(bad_photo, "MHW-AGD-001"))

    bad_fc = _valid_first_comment("MHW-AGD-001") + f"\nhttps://{domain}/produkt"
    assert any("BLOCKED_DOMAIN" in e for e in validate_first_comment(bad_fc, "MHW-AGD-001", "https://m.me/61597170003642"))


@pytest.mark.parametrize(
    "token",
    [
        "supplier_unit_netto",
        "source_url",
        "hala B",
        "boks 12",
        "stoisko 44",
        "cipher_price_99",
    ],
)
def test_blocks_internal_tokens(token: str) -> None:
    bad = _valid_main_post().replace("w albumie.", f"info {token}.")
    assert any("INTERNAL_LEAK" in e for e in validate_main_post(bad))


@pytest.mark.parametrize(
    "bait",
    [
        "Skomentuj",
        "Zostaw kropkę",
        "Napisz Tak",
        "Udostępnij jeśli",
        "Taguj znajomego",
        "najtaniej",
        "okazja życia",
    ],
)
def test_blocks_bait_phrases(bait: str) -> None:
    bad = _valid_main_post().replace("w albumie.", f"{bait} teraz.")
    assert any("BAIT_FORBIDDEN" in e for e in validate_main_post(bad))


def test_sanitizer_strips_leaks_cleanly() -> None:
    dirty = (
        "Suszarka do włosów 19,90 zł netto 23% VAT z https://ehurtwolka.pl/p/1 "
        "hala C boks 21 supplier_unit_netto cipher_secret Skomentuj okazja życia"
    )
    cleaned = sanitize_text(dirty, strip_all_urls=True)
    assert "19,90" not in cleaned
    assert "zł" not in cleaned.lower()
    assert "vat" not in cleaned.lower()
    assert "netto" not in cleaned.lower()
    assert "ehurtwolka" not in cleaned.lower()
    assert "supplier_unit_netto" not in cleaned.lower()
    assert "cipher_" not in cleaned.lower()
    assert "skomentuj" not in cleaned.lower()
    assert "Suszarka do włosów" in cleaned


def test_cadence_blocks_under_6h_over_2_per_day_and_14d_duplicate_sku() -> None:
    now = datetime(2026, 12, 27, 12, 0, 0, tzinfo=timezone.utc)
    # 1. < 6h ago
    hist_recent = {
        "posts": [
            {
                "published_at": (now - timedelta(hours=3)).isoformat().replace("+00:00", "Z"),
                "skus": ["MHW-AGD-999"],
                "dry_run": False,
            }
        ],
        "posted_skus": {"MHW-AGD-999": (now - timedelta(hours=3)).isoformat().replace("+00:00", "Z")},
    }
    errs = validate_cadence(hist_recent, ["MHW-AGD-001"], now=now)
    assert any("CADENCE_TOO_CLOSE" in e for e in errs)

    # 2. Duplicate SKU within 14 days
    hist_dup = {
        "posts": [
            {
                "published_at": (now - timedelta(days=5)).isoformat().replace("+00:00", "Z"),
                "skus": ["MHW-AGD-001"],
                "dry_run": False,
            }
        ],
        "posted_skus": {"MHW-AGD-001": (now - timedelta(days=5)).isoformat().replace("+00:00", "Z")},
    }
    errs_dup = validate_cadence(hist_dup, ["MHW-AGD-001"], now=now)
    assert "SKU_DUPLICATE_14D:MHW-AGD-001" in errs_dup

    # 3. Max 2 posts/day
    hist_two = {
        "posts": [
            {
                "published_at": datetime(2026, 12, 27, 1, 0, 0, tzinfo=timezone.utc).isoformat().replace("+00:00", "Z"),
                "skus": ["MHW-A-1"],
                "dry_run": False,
            },
            {
                "published_at": datetime(2026, 12, 27, 7, 30, 0, tzinfo=timezone.utc).isoformat().replace("+00:00", "Z"),
                "skus": ["MHW-A-2"],
                "dry_run": False,
            },
        ],
        "posted_skus": {},
    }
    errs_daily = validate_cadence(hist_two, ["MHW-AGD-002"], now=datetime(2026, 12, 27, 18, 30, 0, tzinfo=timezone.utc))
    assert any("CADENCE_DAILY_LIMIT_REACHED" in e for e in errs_daily)


def test_album_payload_validates_complete_draft(tmp_path: Path) -> None:
    jpg = tmp_path / "MHW-AGD-001.jpg"
    jpg.write_bytes(b"\xff\xd8\xff\xe0" + b"\x00" * 2000)
    draft = {
        "main_post": _valid_main_post(),
        "photos": [
            {
                "sku": "MHW-AGD-001",
                "file": str(jpg),
                "caption": _valid_photo_caption("MHW-AGD-001"),
            }
        ],
        "first_comment": _valid_first_comment("MHW-AGD-001"),
    }
    res = validate_album_payload(draft, messenger_url="https://m.me/61597170003642", check_files=True)
    assert res.ok, res.errors
