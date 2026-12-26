import re
from pathlib import Path

import pytest

from scraper_engine import sku_cipher_decoder as decoder
from scraper_engine.rules import load_rules
from scraper_engine.sku_cipher_decoder import (
    APPROVED_STATUS,
    PROPOSED_STATUS,
    assert_public_safe,
    blacklist_domains,
    build_cipher_alert,
    extract_cluster_key,
    extract_hall_boks,
    infer_rule_from_anchors,
    normalize_boks,
    normalize_hala,
    normalize_token,
    propose_decodes,
    to_public_record,
        try_decode_token,
        assert_storefront_safe,
    )

CONFIG = Path(__file__).resolve().parents[1] / "config" / "stall_rules.yaml"
ROOT = Path(__file__).resolve().parents[1]

ANCHORS = [
    {"raw_token": "RED", "decoded_value": "Czerwony", "anchor_type": "color"},
    {"raw_token": "50X100", "decoded_value": "50 x 100 cm", "anchor_type": "size"},
    {"raw_token": "NK", "decoded_value": "Nike", "anchor_type": "brand"},
]


# ---------------------------------------------------------------------------
# config + normalization
# ---------------------------------------------------------------------------

def test_v61_config_loads_with_10_zones_and_orders():
    rules = load_rules(str(CONFIG))
    assert rules["version"] == 6.1
    assert len(rules["zones"]) == 10
    codes = [zone["code"] for zone in rules["zones"]]
    assert codes == [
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
    ]
    assert [zone["slot"] for zone in rules["zones"]] == [
        "03:00",
        "05:00",
        "07:00",
        "07:00",
        "07:00",
        "07:00",
        "07:00",
        "07:00",
        "08:00",
        "08:30",
    ]
    assert [zone["order"] for zone in rules["zones"]] == [1, 2, 3, 3, 3, 3, 3, 3, 4, 5]
    assert rules["legacy_zone_aliases"] == {"COS": "legacy_cos_unmapped"}
    assert rules["noise_tokens"] == [
        "XL",
        "XXL",
        "B2B",
        "A4",
        "S",
        "M",
        "L",
        "X",
        "PL",
        "UE",
        "EU",
    ]
    assert rules["noise_phrases"] == [
        "Wysyłka 24h PL & UE",
        "Papier A4",
        "zapchany",
    ]
    assert rules["domain_date_sku_exclude"] == {"wk": r"^\d{6}-\d+$"}
    assert rules["domain_only_sources"] == ["ik", "hz", "hp"]


def test_stall_pattern_accepts_a1_z99_only():
    pattern = load_rules(str(CONFIG))["stall_pattern"]
    assert re.fullmatch(pattern, "A1")
    assert re.fullmatch(pattern, "Z99")
    assert not re.fullmatch(pattern, "A0")
    assert not re.fullmatch(pattern, "Z100")
    assert not re.fullmatch(pattern, "AA1")
    assert not re.fullmatch(pattern, "A100")


def test_normalize_token_is_nfc_and_collapses_whitespace():
    assert normalize_token("  GD4   Boks  A4 ") == "GD4 Boks A4"
    assert normalize_token("Chợ") == "Chợ"  # NFC preserved


@pytest.mark.parametrize(
    "raw,expected",
    [
        ("B-08", "B8"),
        ("B08", "B8"),
        ("C018", "C18"),
        ("A12", "A12"),
        ("Z99", "Z99"),
        ("A0", None),
        ("Z100", None),
        ("XXL", None),
        ("", None),
        (None, None),
    ],
)
def test_normalize_boks(raw, expected):
    assert normalize_boks(raw) == expected


@pytest.mark.parametrize(
    "raw,expected",
    [
        ("ASSG", "ASG"),
        ("GD04", "GD4"),
        ("GD 4", "GD4"),
        ("GD6", "GD6"),
        ("CHODEM", "CHODEM"),
        ("EACC", "EACC"),
        ("EUROPEAN", "EUROPEAN"),
        ("COS", "legacy_cos_unmapped"),
        ("XYZ", None),
        ("", None),
    ],
)
def test_normalize_hala(raw, expected):
    assert normalize_hala(raw) == expected


def test_extract_hall_boks_composite_and_labeled():
    assert extract_hall_boks("GD4 Boks A4") == {
        "hala": "GD4",
        "boks": "A4",
        "raw": "GD4 Boks A4",
    }
    assert extract_hall_boks("2600-GD04-C018")["hala"] == "GD4"
    assert extract_hall_boks("2600-GD04-C018")["boks"] == "C18"
    assert extract_hall_boks("GD4B18")["boks"] == "B18"
    assert extract_hall_boks("no zone here") is None
    # COS is a legacy alias, not a valid zone -> rejected by extraction
    assert extract_hall_boks("COS A1") is None


# ---------------------------------------------------------------------------
# try_decode_token: methods, confidence, noise guard
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    "token,source,method,confidence,hala,boks",
    [
        ("2600-GD04-C018", "", "clean_noise", 0.80, "GD4", "C18"),
        ("81C-4DG", "", "reverse_text", 0.72, "GD4", "C18"),
        ("R0Q0LUIxOA==", "", "base64", 0.75, "GD4", "B18"),
        ("474434423138", "", "hex", 0.70, "GD4", "B18"),
    ],
)
def test_try_decode_token_methods(token, source, method, confidence, hala, boks):
    result = try_decode_token(token, source)
    assert len(result) == 1
    item = result[0]
    assert item["method"] == method
    assert item["confidence"] == confidence
    assert item["hala"] == hala
    assert item["boks"] == boks
    assert item["status"] == PROPOSED_STATUS
    assert item["auto_apply"] is False
    assert item["auto_publish"] is False


@pytest.mark.parametrize(
    "token,source",
    [
        ("210826-235", "wk"),
        ("XL", ""),
        ("XXL", ""),
        ("B2B", ""),
        ("S", ""),
        ("M", ""),
        ("L", ""),
        ("X", ""),
        ("PL", ""),
        ("UE", ""),
        ("EU", ""),
        ("A4", ""),
        ("Papier A4", ""),
        ("Wysyłka 24h PL & UE", ""),
        ("zapchany", ""),
    ],
)
def test_try_decode_token_noise_returns_empty(token, source):
    assert try_decode_token(token, source) == []


def test_try_decode_token_a4_requires_context():
    decoded = try_decode_token("GD4 Boks A4", "")
    assert len(decoded) == 1
    assert decoded[0]["hala"] == "GD4"
    assert decoded[0]["boks"] == "A4"

    decoded_zone_prefix = try_decode_token("GD4 A4", "")
    assert len(decoded_zone_prefix) == 1
    assert decoded_zone_prefix[0]["boks"] == "A4"


def test_try_decode_token_never_approves_or_auto_applies():
    tokens = [
        "2600-GD04-C018",
        "81C-4DG",
        "R0Q0LUIxOA==",
        "474434423138",
        "GD4 Boks A4",
        "XL",
        "210826-235",
    ]
    for token in tokens:
        for item in try_decode_token(token, "wk" if token == "210826-235" else ""):
            assert item["status"] == PROPOSED_STATUS
            assert item["status"] != APPROVED_STATUS
            assert item["auto_apply"] is False


# ---------------------------------------------------------------------------
# cluster keys
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(
    "sku,expected",
    [
        ("P19B2726..2737", "P19B"),
        ("KM4030-3#", "KM4030"),
        ("O7BB-14", "O7BB"),
        ("M13.14.2618", "M13.14.2618"),
        ("M19.20.5555953", "M19.20.5555953"),
        ("ABC123", "ABC123"),
    ],
)
def test_extract_cluster_key(sku, expected):
    assert extract_cluster_key(sku) == expected


def test_extract_cluster_key_multi_dot_not_forced():
    key = extract_cluster_key("M13.14.2618")
    assert key == "M13.14.2618"
    assert "." in key


# ---------------------------------------------------------------------------
# rule inference
# ---------------------------------------------------------------------------

def test_infer_rule_digit_affine_is_proposed_only():
    anchors = [
        {"raw_token": "X1", "decoded_value": "GD4-1", "anchor_type": "size"},
        {"raw_token": "X2", "decoded_value": "GD4-2", "anchor_type": "size"},
        {"raw_token": "X3", "decoded_value": "GD4-3", "anchor_type": "size"},
    ]
    rules = infer_rule_from_anchors(anchors, "wc")
    assert rules
    for rule in rules:
        assert rule["status"] == PROPOSED_STATUS
        assert rule["status"] != APPROVED_STATUS
        assert rule["auto_apply"] is False
        assert rule["auto_publish"] is False
        assert rule["hala"] == "GD4"
        assert rule["method"] == "digit_affine"
        assert rule["params"]["a"] in (-1, 1, 2, 3)


def test_infer_rule_caesar_is_proposed_only():
    anchors = [
        {"raw_token": "ABC", "decoded_value": "XYZ", "hala": "GD4"},
        {"raw_token": "BCD", "decoded_value": "YZA", "hala": "GD4"},
    ]
    rules = infer_rule_from_anchors(anchors, "wc")
    assert rules
    assert rules[0]["method"] in ("letter_shift", "caesar")
    assert rules[0]["status"] == PROPOSED_STATUS
    assert rules[0]["auto_apply"] is False


def test_infer_rule_requires_two_pairs_per_hala():
    anchors = [
        {"raw_token": "X1", "decoded_value": "GD4-1", "anchor_type": "size"},
        {"raw_token": "Y1", "decoded_value": "ASG-1", "anchor_type": "size"},
    ]
    assert infer_rule_from_anchors(anchors, "wc") == []


def test_infer_rule_fallback_is_proposed():
    anchors = [
        {"raw_token": "Q1", "decoded_value": "GD4-ZZZ", "anchor_type": "size"},
        {"raw_token": "Q2", "decoded_value": "GD4-YYY", "anchor_type": "size"},
    ]
    rules = infer_rule_from_anchors(anchors, "wc")
    assert rules
    assert all(rule["status"] == PROPOSED_STATUS for rule in rules)
    assert all(rule["auto_apply"] is False for rule in rules)


# ---------------------------------------------------------------------------
# public-output guard
# ---------------------------------------------------------------------------

def test_blacklist_has_16_domains_and_includes_source():
    domains = blacklist_domains()
    assert len(domains) == 16
    assert "wolka-centrum.eu" in domains


def test_public_guard_blocks_cipher_fields_and_blacklist():
    poisoned = {
        "sku": "X26QGI35",
        "name": "Test",
        "hala": "GD4",
        "boks": "C18",
        "raw_encoded_tokens": "2600-GD04-C018",
        "decoded_candidates_json": "[]",
        "cipher_method": "clean_noise",
        "cluster_key": "P19B",
        "supplier_domain": "wolka-centrum.eu",
    }
    with pytest.raises(ValueError):
        assert_public_safe(poisoned)

    public = to_public_record(poisoned)
    assert set(public) <= {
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
    }
    assert not (set(public) & decoder.FORBIDDEN_PUBLIC_KEYS)
    assert "supplier_domain" not in public
    assert_public_safe(public)


def test_public_record_keeps_safe_fields_and_allows_source_urls():
    record = {
        "sku": "X26QGI35",
        "name": "Kozaki",
        "source_url": "https://wolka-centrum.eu/nowosci/x.html",
        "image_url": "https://wolka-centrum.eu/media/x.jpg",
        "hala": "GD4",
    }
    public = to_public_record(record)
    assert public["sku"] == "X26QGI35"
    assert public["source_url"].startswith("https://wolka-centrum.eu/")
    assert "hala" not in public
    # Opt-in for internal/non-public contexts where supplier URLs are expected.
    assert_public_safe(public, allow_url_domains=True)


def test_storefront_guard_is_strict_by_default():
    record = {
        "sku": "X26QGI35",
        "name": "Kozaki",
        "source_url": "https://wolka-centrum.eu/nowosci/x.html",
    }
    with pytest.raises(ValueError):
        assert_public_safe(record)  # allow_url_domains=False by default
    with pytest.raises(ValueError):
        assert_storefront_safe(record)  # source/image URLs are not blacklisted material


def test_public_record_empty():
    assert to_public_record(None) == {}
    assert_public_safe(None)


# ---------------------------------------------------------------------------
# backward-compatible anchor proposals
# ---------------------------------------------------------------------------

def test_exact_match_high_confidence():
    result = propose_decodes(["RED"], ANCHORS)
    assert len(result) == 1
    assert result[0]["candidate"] == "Czerwony"
    assert result[0]["confidence"] == 0.95


def test_substring_match_lower_confidence():
    result = propose_decodes(["REDXL"], ANCHORS)
    assert result[0]["candidate"] == "Czerwony"
    assert result[0]["confidence"] == 0.75


def test_only_proposed_never_auto_publish():
    result = propose_decodes(["NK"], ANCHORS)
    assert result[0]["status"] == PROPOSED_STATUS
    assert result[0]["auto_publish"] is False
    assert result[0]["status"] != "approved"


def test_unknown_token_returns_empty():
    assert propose_decodes(["XYZ"], ANCHORS) == []


def test_cap_and_dedupe():
    tokens = [f"T{i}" for i in range(50)]
    anchors = [{"raw_token": "T", "decoded_value": "Tiny", "anchor_type": "size"}]
    result = propose_decodes(tokens, anchors, limit=5)
    assert len(result) == 5
    assert len({(item["token"], item["candidate"]) for item in result}) == 5


def test_alert_payload_stays_proposed():
    payload = build_cipher_alert("p1", "MHW-1", ["RED"], ANCHORS)
    assert payload["status"] == PROPOSED_STATUS
    assert payload["candidates"][0]["candidate"] == "Czerwony"
    assert "approve" in payload["instruction"].lower()


def test_decoder_module_exposes_v61_api():
    for name in (
        "normalize_token",
        "normalize_boks",
        "normalize_hala",
        "extract_hall_boks",
        "try_decode_token",
        "extract_cluster_key",
        "infer_rule_from_anchors",
        "to_public_record",
        "assert_public_safe",
    ):
        assert callable(getattr(decoder, name))
