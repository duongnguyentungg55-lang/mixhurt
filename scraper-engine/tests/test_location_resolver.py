from pathlib import Path

from scraper_engine.location_resolver import (
    ROUTE,
    ZONES,
    detect_date_code,
    resolve_location,
    route_for,
)
from scraper_engine.rules import load_rules

ROOT = Path(__file__).resolve().parents[1]


def test_exactly_ten_official_zones():
    assert len(ZONES) == 10
    assert "Chợ đêm" in ZONES
    assert "EUROPEAN" in ZONES


def test_route_has_five_stops():
    assert len(ROUTE) == 5
    assert ROUTE[0] == ("Chợ đêm/PCH", "03:00")
    assert ROUTE[-1] == ("EUROPEAN", "08:30+")


def test_resolves_valid_zone_and_stall():
    loc = resolve_location("Chợ đêm PCH A12")
    assert loc.ok is True
    assert loc.zone == "Chợ đêm"
    assert loc.stall == "A12"


def test_resolves_gd6_and_eacc():
    assert resolve_location("GD6 G8").ok is True
    assert resolve_location("GD6 G8").stall == "G8"
    assert resolve_location("EACC C5").ok is True
    assert resolve_location("EACC C5").zone == "EACC"


def test_rejects_date_code():
    assert detect_date_code("order 241226-123 today") == "241226-123"
    assert resolve_location("GD3 241226-123").ok is False


def test_requires_zone_and_stall():
    assert resolve_location("A12").ok is False
    assert resolve_location("GD3").ok is False
    assert resolve_location("Nowa kolekcja").ok is False


def test_ambiguous_stalls_rejected():
    assert resolve_location("ASG A12 B34").ok is False


def test_route_for_zone():
    assert route_for("Chợ đêm") == "03:00"
    assert route_for("EACC") == "05:00"
    assert route_for("GD4") == "07:00"
    assert route_for("ASG") == "08:00"
    assert route_for("EUROPEAN") == "08:30+"
    assert route_for(None) is None


def test_stall_rules_yaml_loads():
    rules = load_rules(str(ROOT / "stall_rules.yaml"))
    assert len(rules["zones"]) == 10
    assert len(rules["route"]) == 5
    assert rules["anti_bot"]["max_per_source_run"] == 30
    assert rules["images"]["min_bytes"] == 10240
    assert rules["sku_cipher"]["auto_publish"] is False