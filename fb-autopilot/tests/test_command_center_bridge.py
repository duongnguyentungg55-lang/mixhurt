"""Tests for optional /command-center bridge (8s timeout, standalone fallback, alerts, delayed comments)."""

from __future__ import annotations

import json
from pathlib import Path

from command_center_client import CommandCenterClient
from publisher import publish_album_two_phase


def test_command_center_autopilot_switch_and_standalone_fallback() -> None:
    # 1. Missing API key -> falls back cleanly to standalone mode
    client_no_key = CommandCenterClient(api_key="")
    assert client_no_key.check_autopilot_enabled(fb_live_flag=False) == (False, "fb_live_false")
    assert client_no_key.check_autopilot_enabled(fb_live_flag=True) == (True, "standalone_no_api_key")

    # 2. Command center explicitly disables autopilot
    def disabled_http(method, url, headers, body, timeout):
        assert timeout == 8
        assert headers["X-API-Key"] == "secret-key"
        return 200, {"ok": True, "fb": {"autopilot_enabled": False}}

    client_disabled = CommandCenterClient(api_key="secret-key", http_request=disabled_http)
    assert client_disabled.check_autopilot_enabled(fb_live_flag=True) == (False, "command_center_disabled")

    # 3. Network timeout/error -> graceful standalone fallback
    def timeout_http(method, url, headers, body, timeout):
        raise TimeoutError("8s timeout")

    client_err = CommandCenterClient(api_key="secret-key", http_request=timeout_http)
    assert client_err.check_autopilot_enabled(fb_live_flag=True) == (True, "standalone_timeout_or_error")

    # 4. /api/internal/autopilot/status disables via fb_auto_post_enabled=False
    seen_paths: list[str] = []

    def internal_disabled_http(method, url, headers, body, timeout):
        seen_paths.append(url)
        assert url.endswith("/api/internal/autopilot/status")
        return 200, {"ok": True, "fb_auto_post_enabled": False}

    client_internal = CommandCenterClient(api_key="secret-key", http_request=internal_disabled_http)
    assert client_internal.check_autopilot_enabled(fb_live_flag=True) == (False, "command_center_disabled")
    assert len(seen_paths) == 1

    # 5. Fallback to /api/admin/autopilot/status when /api/internal returns 404, handling integer 0
    fallback_paths: list[str] = []

    def fallback_zero_http(method, url, headers, body, timeout):
        fallback_paths.append(url)
        if url.endswith("/api/internal/autopilot/status"):
            return 404, {"error": "Not found"}
        return 200, {"ok": True, "fb": {"autopilot_enabled": 0}}

    client_zero = CommandCenterClient(api_key="secret-key", http_request=fallback_zero_http)
    assert client_zero.check_autopilot_enabled(fb_live_flag=True) == (False, "command_center_disabled")
    assert len(fallback_paths) == 2
    assert fallback_paths[1].endswith("/api/admin/autopilot/status")


def test_command_center_trend_inbox_merge_and_fallback(tmp_path: Path) -> None:
    local_inbox = tmp_path / "trends-inbox.json"
    local_inbox.write_text(
        json.dumps({"keywords": ["czapka"], "hot_categories": ["Odzież"], "boost_skus": ["MHW-1"]}),
        encoding="utf-8",
    )

    def ok_trends(method, url, headers, body, timeout):
        assert url.endswith("/api/admin/trends/inbox")
        return 200, {"keywords": ["nawilżacz"], "hot_categories": ["AGD"], "boost_skus": ["MHW-2"]}

    client = CommandCenterClient(api_key="bot-key", http_request=ok_trends)
    merged = client.fetch_trend_inbox(local_inbox)
    assert merged["source"] == "command_center_merged"
    assert merged["keywords"] == ["czapka", "nawilżacz"]
    assert merged["hot_categories"] == ["Odzież", "AGD"]
    assert merged["boost_skus"] == ["MHW-1", "MHW-2"]

    # Fallback on error
    client_fail = CommandCenterClient(
        api_key="bot-key",
        http_request=lambda *_: (_ for _ in ()).throw(RuntimeError("offline")),
    )
    fb = client_fail.fetch_trend_inbox(local_inbox)
    assert fb["source"] == "local_fallback_error"
    assert fb["keywords"] == ["czapka"]


def test_command_center_alerts_and_delayed_comment_fallback(tmp_path: Path) -> None:
    sent: list[tuple[str, str, dict]] = []

    def capture_http(method, url, headers, body, timeout):
        sent.append((method, url, body or {}))
        return 200, {"ok": True, "id": "ok_1"}

    client = CommandCenterClient(api_key="bot-key", http_request=capture_http)
    assert client.send_alert(
        alert_type="FB_AUTOPILOT",
        severity="info",
        title="Album published",
        payload={"post_id": "1487853314410075_123"},
        ref_id="1487853314410075_123",
    )
    assert sent[0][1].endswith("/api/admin/alerts")
    assert sent[0][2]["alertType"] == "FB_AUTOPILOT"

    # Simulate publisher falling back to D1 fb_delayed_comments when all 3 First Comment retries fail
    jpg = tmp_path / "MHW-AGD-001.jpg"
    jpg.write_bytes(b"\xff\xd8\xff\xe0" + b"\x00" * 2000)
    draft = {
        "main_post": (
            "📦 Nowa dostawa hurtowa w Wólce Kosowskiej już gotowa dla sklepów, butików oraz sprzedawców online.\n\n"
            "W dzisiejszym przeglądzie Mix Hurt Wolka prezentujemy dwadzieścia pozycji z kategorii AGD, Akcesoria oraz Prezenty. "
            "Wszystkie modele sprzedajemy wyłącznie w pełnych paczkach, kartonach oraz paletach dla sklepów stacjonarnych, "
            "butikach, sprzedawców Allegro i transmisji Live. 🚚 Wysyłka realizowana jest w dwadzieścia cztery godziny "
            "na terenie Polski i Unii Europejskiej kurierem DPD, InPost oraz za pobraniem. 🏷️ Sprawdź szczegóły w albumie.\n\n"
            "📲 Zapytaj o cenę hurtową — szczegóły w pierwszym komentarzu lub na WhatsApp.\n\n"
            "#MixHurtWolka #WolkaKosowska #HurtB2B #NowaDostawa"
        ),
        "photos": [
            {
                "sku": "MHW-AGD-001",
                "category": "AGD",
                "file": str(jpg),
                "caption": (
                    "📦 Suszarka • Kod: MHW-AGD-001 | Pakiet: 6 szt. • Wysyłka 24h PL & UE • "
                    "Zapytaj o cenę hurtową 👉 Link do produktu: https://mixhurtwolka.shop/?produkt=MHW-AGD-001&src=fb_album"
                ),
            }
        ],
        "first_comment": (
            "Kod reprezentatywny: MHW-AGD-001\n"
            "Katalog B2B: https://mixhurtwolka.shop\n"
            "WhatsApp: https://wa.me/48880659992 (+48 880 659 992)\n"
            "Messenger: https://m.me/61597170003642\n"
            "Magazyn: ul. Nadrzeczna 16, Wólka Kosowska (Pn–Sb 07:00–16:00)"
        ),
        "messenger_url": "https://m.me/61597170003642",
    }

    def fail_comments_graph(method, url, payload, token):
        if url.endswith("/comments"):
            raise RuntimeError("FB comment timeout")
        return {"id": "1487853314410075_777"}

    res = publish_album_two_phase(
        draft,
        history={"posts": [], "posted_skus": {}},
        dry_run=False,
        fb_live=True,
        page_id="1487853314410075",
        token="fb-tok",
        graph_multipart=lambda *_: {"id": "p_1"},
        graph_json=fail_comments_graph,
        sleeper=lambda _: None,
        delayed_comment_fallback=lambda post_id, text: client.enqueue_delayed_comment(
            fb_post_id=post_id,
            comment_text=text,
            delay_seconds=45,
        ),
    )
    assert res["comment_status"] == "queued_d1_fallback"
    assert sent[1][1].endswith("/api/admin/fb/delayed-comments")
    assert sent[1][2]["fb_post_id"] == "1487853314410075_777"
