from scraper_engine.sku_cipher_decoder import (
    PROPOSED_STATUS,
    build_cipher_alert,
    propose_decodes,
)

ANCHORS = [
    {"raw_token": "RED", "decoded_value": "Czerwony", "anchor_type": "color"},
    {"raw_token": "50X100", "decoded_value": "50 x 100 cm", "anchor_type": "size"},
    {"raw_token": "NK", "decoded_value": "Nike", "anchor_type": "brand"},
]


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