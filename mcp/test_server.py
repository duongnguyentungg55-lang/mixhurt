#!/usr/bin/env python3
"""Unit test cho mcp/server.py — chạy: python mcp/test_server.py (unittest, stdlib only).
Mock HTTP: thay _fetch bằng canned responses, không chạm mạng.
Bao phủ: allowlist path/method, che PII mhw_orders, lọc lớp 2 & domain NCC
mhw_product_lookup, fallback unavailable khi 401/404."""
from __future__ import annotations

import io
import json
import os
import sys
import unittest
import urllib.parse
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import server  # noqa: E402

CANNED_PRODUCT = {
    "id": "p1",
    "sku": "MHW-TEST-001",
    "name": "Test AGD",
    "category": "AGD",
    "pack_price_netto_pln": 100.00,
    "pack_price_brutto_23_pln": 123.00,
    "badge": "NOWOŚĆ",
    "is_published": 1,
    "description": "Opis — źródło: ikonka.eu/product/123",
    "image_url": "https://example.com/img.jpg",
    # Lớp 2 — phải bị loại:
    "supplier_unit_netto": 99.99,
    "source_url": "https://hurtowniawolka.com/a/b",
    "source_origin": "hurtowniawolka.com",
    "hala": "GD2",
    "booth": "B12",
    "stoisko": "stoisko 5",
    "stall_name": "Stall X",
    "internal_note": "telefon NCC 123456789",
}

CANNED_ORDER = {
    "id": "o1",
    "status": "Nowe",
    "total_brutto": "2550.00 PLN",
    "customer_name": "Jan Kowalski",
    "phone": "+48 600 100 200",
    "email": "jan@example.com",
    "address": "ul. Nadrzeczna 16, Wólka Kosowska",
    "total": 2550.00,
    "sku_count": 12,
}


class AllowlistTests(unittest.TestCase):
    def test_allowed_paths_pass(self):
        for p in (
            "/api/health",
            "/api/products?q=agd&limit=10&page=1",
            "/api/admin/autopilot/status",
            "/api/internal/autopilot/status",
            "/api/admin/alerts?status=open&limit=50",
            "/api/admin/orders?days=7&limit=50",
            "/api/admin/scraper/checkpoint/ik",
        ):
            server.ensure_allowed_path(p)

    def test_blocked_paths_raise(self):
        for p in (
            "/api/admin/products",          # route khác (POST-only) — ngoài allowlist
            "/api/admin/products/1/publish",
            "/etc/passwd",
            "https://evil.example.com/api/health",
            "//evil.com/api/products",
            "/api/admin/export/products",
            "/api/internal/sheets/products",
        ):
            with self.assertRaises(server.BlockedPathError, msg=p):
                server.ensure_allowed_path(p)

    def test_get_only(self):
        req = server._build_request("/api/health")
        self.assertEqual(req.get_method(), "GET")
        req2 = server._build_request("/api/products?q=x")
        self.assertEqual(req2.get_method(), "GET")

    def test_request_host_matches_base(self):
        req = server._build_request("/api/health")
        from urllib.parse import urlsplit

        self.assertEqual(urlsplit(req.full_url).hostname, server.ALLOWED_HOST)

    def test_no_redirect(self):
        handler = server._NoRedirectHandler()
        self.assertIsNone(
            handler.redirect_request(None, io.BytesIO(b""), 301, "Moved",
                                     {"Location": "https://evil.com/x"}, "https://evil.com/x")
        )


class ProductLookupTests(unittest.TestCase):
    def test_layer2_and_domains_filtered(self):
        with mock.patch.object(server, "_fetch", return_value=(200, {
            "products": [dict(CANNED_PRODUCT)], "total": 1,
        })) as _:
            out = server.tool_product_lookup("MHW-TEST-001", 10)
        blob = json.dumps(out, ensure_ascii=False)
        for bad in ("supplier_unit_netto", "hurtowniawolka.com", "source_url",
                    "source_origin", '"hala"', '"booth"', '"stoisko"', "stall_name",
                    "internal_note", "123456789"):
            self.assertNotIn(bad, blob, "rò rỉ lớp 2: %s" % bad)
        self.assertIn("[supplier-redacted]", blob)  # mô tả được scrubs thay vì bị xóa
        p = out["products"][0]
        self.assertEqual(p["sku"], "MHW-TEST-001")
        self.assertEqual(p["pack_price_netto_pln"], 100.00)
        self.assertEqual(out["status"], "ok")

    def test_404_falls_back_to_unavailable(self):
        with mock.patch.object(server, "_fetch", return_value=(404, None)):
            out = server.tool_product_lookup("MHW-XYZ", 5)
        self.assertEqual(out["status"], "unavailable")
        self.assertIn("reason", out)
        self.assertIn("404", out["reason"])


class OrdersTests(unittest.TestCase):
    def test_unavailable_on_401(self):
        with mock.patch.object(server, "_fetch", return_value=(401, {"error": "unauthorized"})):
            out = server.tool_orders(days=7, limit=50)
        self.assertEqual(out["status"], "unavailable")
        self.assertIn("401", out["reason"])
        self.assertIn("session", out["reason"])

    def test_pii_masked_when_200(self):
        payload = {"orders": [dict(CANNED_ORDER)]}
        with mock.patch.object(server, "_fetch", return_value=(200, payload)):
            out = server.tool_orders(days=7, limit=50, mode="list")
        blob = json.dumps(out, ensure_ascii=False)
        for bad in ("+48 600 100 200", "jan@example.com", "Jan Kowalski",
                    "ul. Nadrzeczna"):
            self.assertNotIn(bad, blob, "PII lộ: %s" % bad)
        self.assertEqual(out["count"], 1)
        self.assertEqual(out["orders"][0]["status"], "Nowe")

    def test_summary_aggregates(self):
        rows = {"orders": [dict(CANNED_ORDER), dict(CANNED_ORDER, id="o2", status="Wysłane")]}
        with mock.patch.object(server, "_fetch", return_value=(200, rows)):
            out = server.tool_orders(mode="summary")
        self.assertEqual(out["by_status"], {"Nowe": 1, "Wysłane": 1})
        self.assertEqual(out["revenue_sum_known_fields"], 5100.00)
        blob = json.dumps(out, ensure_ascii=False)
        self.assertNotIn("+48", blob)

    def test_limit_capped_at_200(self):
        calls = []

        def fake(path):
            calls.append(path)
            return 401, None

        with mock.patch.object(server, "_fetch", side_effect=fake):
            server.tool_orders(limit=99999)
        self.assertIn("limit=200", calls[0])  # cap client-side 50->200

    def test_default_limit_50(self):
        calls = []
        with mock.patch.object(server, "_fetch",
                               side_effect=lambda p: (calls.append(p), (401, None))[1]):
            server.tool_orders()
        self.assertIn("limit=50", calls[0])


class AlertsTests(unittest.TestCase):
    def test_alerts_401_unavailable(self):
        with mock.patch.object(server, "_fetch", return_value=(401, None)):
            out = server.tool_alerts("open", 50)
        self.assertEqual(out["status"], "unavailable")

    def test_alerts_ok_and_scrubbed(self):
        alert = {"id": "a1", "title": "Scrape done", "severity": "info",
                 "payload_json": json.dumps({"url": "https://wolka24.com/x"}),
                 "occurrence_count": 2, "created_at": 1, "status": "open"}
        with mock.patch.object(server, "_fetch",
                               return_value=(200, {"ok": True, "alerts": [alert]})):
            out = server.tool_alerts("open", 50)
        blob = json.dumps(out)
        self.assertNotIn("wolka24.com", blob)
        self.assertEqual(out["count"], 1)
        self.assertEqual(out["audit_log"]["status"], "unavailable")


class CatalogStatsTests(unittest.TestCase):
    def _fake_pages(self, pages):
        def fake(path):
            parsed = dict(p.split("=", 1) for p in
                         urllib.parse.urlsplit(path).query.split("&") if "=" in p)
            page = int(parsed.get("page", 1))
            if page in pages:
                return 200, pages[page]
            return 200, {"products": [], "total": 0}
        return fake

    def test_camel_case_published_counted(self):
        page1 = {"products": [
            {"sku": "A", "badge": "NOWOŚĆ", "isPublished": 1},
            {"sku": "B", "badge": "", "isPublished": 0},
            {"sku": "C", "badge": "HOT HIT", "is_published": 1},
        ], "total": 3}
        with mock.patch.object(server, "_fetch",
                               side_effect=self._fake_pages({1: page1})):
            out = server.tool_catalog_stats()
        self.assertEqual(out["status"], "ok")
        c = out["catalog"]
        self.assertEqual(c["total_reported"], 3)
        self.assertEqual(c["published"], 2)
        self.assertEqual(c["unpublished"], 1)
        self.assertFalse(c["truncated"])
        self.assertEqual(c["badges"]["nowosc"], 1)
        self.assertEqual(c["badges"]["hot_hit"], 1)
        # dynamic_config: route settings bị chặn -> unavailable, không default cứng
        self.assertEqual(out["dynamic_config"]["status"], "unavailable")

    def test_multi_page_until_total(self):
        pages = {
            1: {"products": [{"sku": str(i), "badge": ""} for i in range(2000)], "total": 2500},
            2: {"products": [{"sku": str(i), "badge": ""} for i in range(500)], "total": 2500},
        }
        with mock.patch.object(server, "_fetch", side_effect=self._fake_pages(pages)):
            out = server.tool_catalog_stats()
        self.assertEqual(out["catalog"]["fetched"], 2500)
        self.assertFalse(out["catalog"]["truncated"])


class FbQueueTests(unittest.TestCase):
    def test_fb_queue_no_hardcoded_schedule(self):
        status_data = {"ok": True, "fb": {"page_id": "1487853314410075",
                                          "page_name": "Mix Hurt Wólka",
                                          "autopilot_enabled": True},
                       "counts": {"pending_comments": 3}}
        settings = {"ok": True, "fb_auto_post_enabled": True,
                    "max_posts_per_day": 2, "min_gap_hours": 6,
                    "dedup_sku_days": 14, "graph_version": "v26.0",
                    "scraper_enabled": True}
        with mock.patch.object(server, "_fetch",
                               side_effect=lambda p: (200, status_data)
                               if p.startswith("/api/admin/autopilot") else (200, settings)):
            out = server.tool_fb_queue()
        blob = json.dumps(out)
        # KHÔNG KPI cứng, KHÔNG lịch cứng — chỉ giá trị API trả về:
        for bad in ("+300", "+50", "07:30", "14:00", "20:30", "19:30", "12:00"):
            self.assertNotIn(bad, blob, "hardcode lộ: %s" % bad)
        self.assertEqual(out["dynamic_config"]["max_posts_per_day"], 2)
        self.assertEqual(out["pending"]["fb_delayed_comments_pending"], 3)
        self.assertEqual(out["queue_detail"]["status"], "unavailable")

    def test_fb_queue_unavailable_when_status_blocked(self):
        with mock.patch.object(server, "_fetch", return_value=(401, None)):
            out = server.tool_fb_queue()
        self.assertEqual(out["status"], "unavailable")


class RpcTests(unittest.TestCase):
    def test_initialize(self):
        resp = server.handle_message({
            "jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": {"protocolVersion": "2024-11-05"},
        })
        self.assertEqual(resp["result"]["serverInfo"]["name"], "mixhurt-mcp")
        self.assertEqual(resp["result"]["protocolVersion"], "2024-11-05")

    def test_tools_list_has_five(self):
        resp = server.handle_message({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
        names = {t["name"] for t in resp["result"]["tools"]}
        self.assertEqual(names, {"mhw_product_lookup", "mhw_catalog_stats",
                                  "mhw_orders", "mhw_alerts", "mhw_fb_queue"})

    def test_notification_no_reply(self):
        self.assertIsNone(server.handle_message(
            {"jsonrpc": "2.0", "method": "notifications/initialized"}))

    def test_unknown_tool_unavailable(self):
        resp = server.handle_message({"jsonrpc": "2.0", "id": 3, "method": "tools/call",
                                       "params": {"name": "mhw_nuke_db",
                                                  "arguments": {}}})
        self.assertTrue(resp["result"]["isError"])
        self.assertIn("unavailable", resp["result"]["content"][0]["text"])

    def test_unknown_request_method_error(self):
        resp = server.handle_message({"jsonrpc": "2.0", "id": 4, "method": "admin/delete"})
        self.assertEqual(resp["error"]["code"], -32601)

    def test_serve_writes_one_line_per_request(self):
        inbox = io.StringIO(
            json.dumps({"jsonrpc": "2.0", "id": 7, "method": "tools/list"}) + "\n"
            + json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"}) + "\n"
        )
        outbox = io.StringIO()
        server.serve(inbox, outbox)
        lines = [l for l in outbox.getvalue().splitlines() if l.strip()]
        self.assertEqual(len(lines), 1)
        self.assertEqual(json.loads(lines[0])["id"], 7)


class NoSecretLeakTests(unittest.TestCase):
    def test_env_key_used_but_never_in_tool_output(self):
        with mock.patch.dict(os.environ, {"MIXHURT_API_KEY": "SUPERSECRET-KEY-123"}):
            req = server._build_request("/api/health")
            self.assertEqual(req.headers.get("X-api-key"), "SUPERSECRET-KEY-123")
        with mock.patch.object(server, "_fetch", return_value=(200, {"products": [], "total": 0})):
            out = server.tool_product_lookup("abc")
        blob = json.dumps(out)
        self.assertNotIn("SUPERSECRET", blob)


if __name__ == "__main__":
    unittest.main(verbosity=2)