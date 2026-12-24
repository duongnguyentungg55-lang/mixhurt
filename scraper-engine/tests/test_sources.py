import json
from pathlib import Path

from scraper_engine.cli import load_sources

ROOT = Path(__file__).resolve().parents[1]


def test_sources_have_14_domains_and_16_blacklist():
    data = load_sources(ROOT / "sources.json")
    assert len(data["sources"]) == 14
    assert len(data["blacklist_domains"]) == 16
    assert "wolkacentrum.eu" in data["blacklist_domains"]
    assert any("wolkacentrum.eu" in s["note"] for s in data["sources"] if s["id"] == "wc")


def test_pick_order_covers_priority_sources():
    data = load_sources(ROOT / "sources.json")
    assert set(data["pick_order"]) == {"PCH", "ASEANPL", "EACC", "GD_POLAND", "ASG"}