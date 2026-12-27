import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

async function loginAdmin(): Promise<string> {
  const res = await SELF.fetch("https://mixhurtwolka.shop/api/admin/login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "https://mixhurtwolka.shop",
    },
    body: JSON.stringify({
      username: "admin",
      password: "test-admin-password-123",
    }),
  });
  expect(res.status).toBe(200);
  return (res.headers.get("Set-Cookie") || "").split(";")[0];
}

describe("Expert v6.1 security, alerts, queue-clear, pick-route, and export patches", () => {
  it("blocks unauthorized calls to /api/broker/merkandi and /api/broker/orders/evaluate (await constantTimeEquals fix)", async () => {
    const r1 = await SELF.fetch("https://mixhurtwolka.shop/api/broker/merkandi", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Broker-Token": "wrong-token" },
      body: JSON.stringify({ xml: "<item><sku>A1</sku><name>Test</name></item>" }),
    });
    expect(r1.status).toBe(401);

    const r2 = await SELF.fetch("https://mixhurtwolka.shop/api/broker/orders/evaluate", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Broker-Token": "wrong-token" },
      body: JSON.stringify({ orderCode: "MW-1", items: [], products: [] }),
    });
    expect(r2.status).toBe(401);

    const okRes = await SELF.fetch("https://mixhurtwolka.shop/api/broker/orders/evaluate", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Broker-Token": "test-bot-token-secret" },
      body: JSON.stringify({
        orderCode: "MW-OK-1",
        items: [{ productId: "p1", cartons: 2 }],
        products: [{ id: "p1", pack_price: 100, min_floor_price: 80 }],
      }),
    });
    expect(okRes.status).toBe(200);
    const data = (await okRes.json()) as Record<string, unknown>;
    expect(data.ok).toBe(true);
    expect("wdtStatus" in data).toBe(false);
  });

  it("enforces CSRF and security headers on /api/admin/alerts and supports string-ID ACK/RESOLVE + audit log", async () => {
    // Forged non-empty X-API-Key from cross-origin must fail CSRF with 403
    const csrfRes = await SELF.fetch("https://mixhurtwolka.shop/api/admin/alerts/alrt_1/ack", {
      method: "POST",
      headers: { "X-API-Key": "forged-key", Origin: "https://evil.example" },
    });
    expect(csrfRes.status).toBe(403);

    // Seed an alert row with TEXT id
    const alertId = "alrt_1766620000_test01";
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO admin_alerts (id, dedup_key, severity, event_type, title, payload_json, occurrence_count, status, created_at, updated_at)
       VALUES (?, ?, 'warn', 'OPS_FAILURE', 'Test alert', '{}', 1, 'open', ?, ?)`
    ).bind(alertId, "OPS_FAILURE|TEST|1", now, now).run();

    // Valid API key gets hardened headers
    const listRes = await SELF.fetch("https://mixhurtwolka.shop/api/admin/alerts?status=open", {
      headers: { "X-API-Key": "test-bot-token-secret" },
    });
    expect(listRes.status).toBe(200);
    expect(listRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(listRes.headers.get("X-Frame-Options")).toBe("DENY");
    expect(listRes.headers.get("Cache-Control")).toBe("no-store");

    // Admin ACK + RESOLVE with string id
    const cookie = await loginAdmin();
    const ackRes = await SELF.fetch(`https://mixhurtwolka.shop/api/admin/alerts/${alertId}/ack`, {
      method: "POST",
      headers: { Cookie: cookie, Origin: "https://mixhurtwolka.shop" },
    });
    expect(ackRes.status).toBe(200);
    const ackJson = (await ackRes.json()) as { ok: boolean; changes: number; status: string };
    expect(ackJson.ok).toBe(true);
    expect(ackJson.changes).toBe(1);
    expect(ackJson.status).toBe("ack");

    const resRes = await SELF.fetch(`https://mixhurtwolka.shop/api/admin/alerts/${alertId}/resolve`, {
      method: "POST",
      headers: { Cookie: cookie, Origin: "https://mixhurtwolka.shop" },
    });
    expect(resRes.status).toBe(200);

    const auditRes = await SELF.fetch("https://mixhurtwolka.shop/api/admin/audit-log", {
      headers: { Cookie: cookie },
    });
    expect(auditRes.status).toBe(200);
    const auditData = (await auditRes.json()) as { entries: Array<{ action: string }> };
    expect(auditData.entries.some((e) => e.action === "ALERT_ACK")).toBe(true);
    expect(auditData.entries.some((e) => e.action === "ALERT_RESOLVE")).toBe(true);
  });

  it("resolves real supplier/note zones & sorts pick-route by Wólka opening hours", async () => {
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT OR REPLACE INTO suppliers (id, name, domain, hala, booth, stall_name, created_at, updated_at) VALUES ('sup_eacc', 'EACC Test', 'eacc.test', 'EACC', 'A12', 'EACC A12', ?, ?)"
      ).bind(now, now),
      env.DB.prepare(
        "INSERT OR REPLACE INTO supplier_offers (id, supplier_id, supplier_sku, source_url, category, name_pl, pack_size, pack_price, scraped_at) VALUES ('off_eacc_1', 'sup_eacc', 'SKU-EACC-1', '', 'Odzież', 'Kurtka', 10, 50, ?)"
      ).bind(now),
      env.DB.prepare(
        "INSERT OR REPLACE INTO orders (id, order_code, channel, status, customer_name, customer_phone, customer_city, delivery_method, notes, total_cartons, total_pieces, subtotal_pln, total_pln, items_json, created_at, updated_at) VALUES ('ord_route_1', 'MHW-R1', 'whatsapp', 'Nowe', 'Anna', '48111', 'Warszawa', 'DPD', 'E6 Chợ đêm', 1, 10, 100, 100, ?, ?, ?)"
      ).bind(JSON.stringify([{ sku: "SKU-NOTE-1", name: "Item Note", cartons: 1 }]), now, now),
      env.DB.prepare(
        "INSERT OR REPLACE INTO orders (id, order_code, channel, status, customer_name, customer_phone, customer_city, delivery_method, notes, total_cartons, total_pieces, subtotal_pln, total_pln, items_json, created_at, updated_at) VALUES ('ord_route_2', 'MHW-R2', 'whatsapp', 'Nowe', 'Marek', '48222', 'Kraków', 'DPD', '', 2, 20, 200, 200, ?, ?, ?)"
      ).bind(JSON.stringify([{ sku: "SKU-EACC-1", name: "Kurtka", cartons: 2 }]), now, now),
    ]);

    const cookie = await loginAdmin();
    const res = await SELF.fetch("https://mixhurtwolka.shop/api/broker/pick-route", {
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { route: Array<{ sku: string; zone: string; booth: string; time_slot: string; location_source: string }> };
    expect(data.route.length).toBeGreaterThanOrEqual(2);
    const choDemIdx = data.route.findIndex((r) => r.sku === "SKU-NOTE-1");
    const eaccIdx = data.route.findIndex((r) => r.sku === "SKU-EACC-1");
    expect(choDemIdx).toBeGreaterThanOrEqual(0);
    expect(eaccIdx).toBeGreaterThan(choDemIdx);
    expect(data.route[choDemIdx]?.zone).toBe("Chợ đêm");
    expect(data.route[choDemIdx]?.booth).toBe("E6");
    expect(data.route[choDemIdx]?.time_slot).toBe("03:00");
    expect(data.route[eaccIdx]?.zone).toBe("EACC");
    expect(data.route[eaccIdx]?.booth).toBe("A12");
    expect(data.route[eaccIdx]?.location_source).toBe("supplier_db");
  });

  it("clears pending/unpublished queue safely while preserving posted rows and exports CSV/TSV/JSON cleanly", async () => {
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare(
        `INSERT OR REPLACE INTO daily_proposals
         (id, sku, name_pl, category, badge, trend_score, hook_type, hook_pl, caption_pl, first_comment_pl, suggested_slot_cet, status, created_at, updated_at)
         VALUES ('dp_pend', 'SKU-P1', 'Draft', 'Odzież', 'HOT HIT', 90, 'A', 'Nowość', 'Caption', 'Comment', '07:30', 'PROPOSED', ?, ?)`
      ).bind(now, now),
      env.DB.prepare(
        `INSERT OR REPLACE INTO daily_proposals
         (id, sku, name_pl, category, badge, trend_score, hook_type, hook_pl, caption_pl, first_comment_pl, suggested_slot_cet, status, created_at, updated_at)
         VALUES ('dp_pub', 'SKU-P2', 'Published', 'Odzież', 'HOT HIT', 95, 'B', 'Nowość', 'Caption', 'Comment', '19:30', 'PUBLISHED', ?, ?)`
      ).bind(now, now),
      env.DB.prepare(
        "INSERT OR REPLACE INTO sync_queue (id, sku, category, name_pl, pack_size, status, created_at, updated_at) VALUES ('sq_pend', 'SKU-S1', 'Odzież', 'Pending Sync', 10, 'pending', ?, ?)"
      ).bind(now, now),
      env.DB.prepare(
        "INSERT OR REPLACE INTO fb_delayed_comments (id, fb_post_id, comment_text, scheduled_at, status, created_at) VALUES ('dc_pend', 'post_1', 'Test comment', ?, 'pending', ?)"
      ).bind(now, now),
      env.DB.prepare(
        "INSERT OR REPLACE INTO products (id, sku, category, name, pack_size, pack_price, is_published, created_at, updated_at) VALUES ('prod_inj', 'MHW-INJ-1', 'Odzież', '=SUM(1,2)', 1, 10, 1, ?, ?)"
      ).bind(now, now),
    ]);

    const cookie = await loginAdmin();
    // Missing confirm: true must fail with 400
    const badClear = await SELF.fetch("https://mixhurtwolka.shop/api/admin/queue/clear", {
      method: "POST",
      headers: { Cookie: cookie, Origin: "https://mixhurtwolka.shop", "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(badClear.status).toBe(400);

    const clearRes = await SELF.fetch("https://mixhurtwolka.shop/api/admin/queue/clear", {
      method: "POST",
      headers: { Cookie: cookie, Origin: "https://mixhurtwolka.shop", "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: true }),
    });
    expect(clearRes.status).toBe(200);
    const clearJson = (await clearRes.json()) as { ok: boolean; deleted: Record<string, number> };
    expect(clearJson.ok).toBe(true);
    expect(clearJson.deleted.daily_proposals).toBe(1);
    expect(clearJson.deleted.sync_queue).toBe(1);
    expect(clearJson.deleted.fb_delayed_comments).toBe(1);

    // PUBLISHED row preserved
    const pubStill = await env.DB.prepare("SELECT COUNT(*) AS n FROM daily_proposals WHERE status = 'PUBLISHED'").first<{ n: number }>();
    expect(pubStill?.n).toBe(1);

    // Ops status exposes booleans only and graphApiVersion v26.0
    const opsRes = await SELF.fetch("https://mixhurtwolka.shop/api/admin/ops/status", { headers: { Cookie: cookie } });
    expect(opsRes.status).toBe(200);
    const opsText = await opsRes.text();
    expect(opsText).toContain('"graphApiVersion":"v26.0"');
    expect(opsText).not.toContain("test-admin-password-123");
    expect(opsText).not.toContain("test-bot-token-secret");

    // Export CSV with UTF-8 BOM (raw wire bytes EF BB BF) and formula neutralization
    const csvRes = await SELF.fetch("https://mixhurtwolka.shop/api/admin/export/products?format=csv&includeStatic=0", {
      headers: { Cookie: cookie },
    });
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("Content-Type")).toContain("text/csv");
    const csvBytes = new Uint8Array(await csvRes.arrayBuffer());
    expect([csvBytes[0], csvBytes[1], csvBytes[2]]).toEqual([0xef, 0xbb, 0xbf]);
    const csvText = new TextDecoder("utf-8", { fatal: false, ignoreBOM: true }).decode(csvBytes);
    expect(csvText).toContain("pack_price_netto_pln,pack_price_brutto_23_pln");
    expect(csvText).toContain("\"'=SUM(1,2)\"");

    // Export JSON
    const jsonRes = await SELF.fetch("https://mixhurtwolka.shop/api/admin/export/products?format=json&includeStatic=0", {
      headers: { Cookie: cookie },
    });
    expect(jsonRes.status).toBe(200);
    const jsonData = (await jsonRes.json()) as { ok: boolean; count: number; columns: string[] };
    expect(jsonData.ok).toBe(true);
    expect(jsonData.count).toBeGreaterThanOrEqual(18);
    expect(jsonData.columns.length).toBe(38);
  });

  it("persists Command Center v3.0 tool settings in D1 while enforcing hard invariants and auth", async () => {
    const unauth = await SELF.fetch("https://mixhurtwolka.shop/api/admin/tools/settings");
    expect(unauth.status).toBe(401);

    const cookie = await loginAdmin();
    const putRes = await SELF.fetch("https://mixhurtwolka.shop/api/admin/tools/settings", {
      method: "PUT",
      headers: {
        Cookie: cookie,
        Origin: "https://mixhurtwolka.shop",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        settings: {
          pricing: { markup_percent: 25, price_rounding: 9 },
          scraper: {
            enabled: true,
            slow_mode_delay_min_sec: 1,
            slow_mode_delay_max_sec: 10,
            max_items_per_shift: 40,
            enabled_sources: ["ik", "hw", "invalid_src"],
          },
          ai: { model: "gemini-2.5-flash", fallback_model: "gemini-3.5-flash-lite", d1_media_max_kb: 9999 },
          facebook: {
            max_posts_per_day: 9,
            min_gap_hours: 1,
            album_max_images: 50,
            block_prices_on_fb: false,
            block_links_in_main_post: false,
          },
          broker: { wdt_enabled: true, merkandi_block_price_tags: false },
          export: { baseline_since_date: "2026-12-24", default_scope: "published" },
        },
      }),
    });
    expect(putRes.status).toBe(200);
    const saved = (await putRes.json()) as {
      ok: boolean;
      settings: {
        pricing: { markup_percent: number; price_rounding: number };
        scraper: { slow_mode_delay_min_sec: number; max_items_per_shift: number; enabled_sources: string[] };
        ai: { model: string; d1_media_max_kb: number };
        facebook: { max_posts_per_day: number; min_gap_hours: number; album_max_images: number; block_prices_on_fb: boolean; block_links_in_main_post: boolean };
        broker: { wdt_enabled: boolean; merkandi_block_price_tags: boolean };
        export: { baseline_since_date: string; default_scope: string };
      };
    };
    expect(saved.ok).toBe(true);
    expect(saved.settings.pricing.markup_percent).toBe(0);
    expect(saved.settings.pricing.price_rounding).toBe(0);
    expect(saved.settings.scraper.slow_mode_delay_min_sec).toBe(5);
    expect(saved.settings.scraper.max_items_per_shift).toBe(40);
    expect(saved.settings.scraper.enabled_sources).toEqual(["ik", "hw"]);
    expect(saved.settings.ai.model).toBe("gemini-4-hydrogen");
    expect(saved.settings.ai.d1_media_max_kb).toBe(720);
    expect(saved.settings.facebook.max_posts_per_day).toBe(2);
    expect(saved.settings.facebook.min_gap_hours).toBe(6);
    expect(saved.settings.facebook.album_max_images).toBe(20);
    expect(saved.settings.facebook.block_prices_on_fb).toBe(true);
    expect(saved.settings.facebook.block_links_in_main_post).toBe(true);
    expect(saved.settings.broker.wdt_enabled).toBe(false);
    expect(saved.settings.broker.merkandi_block_price_tags).toBe(true);
    expect(saved.settings.export.baseline_since_date).toBe("2026-12-24");

    const getRes = await SELF.fetch("https://mixhurtwolka.shop/api/admin/tools/settings", {
      headers: { Cookie: cookie },
    });
    expect(getRes.status).toBe(200);
    const getText = await getRes.text();
    expect(getText).toContain('"default_scope":"published"');
    expect(getText).not.toContain("test-admin-password-123");
    expect(getText).not.toContain("test-bot-token-secret");

    const missingApi = await SELF.fetch("https://mixhurtwolka.shop/api/does-not-exist");
    expect(missingApi.status).toBe(404);
    expect(missingApi.headers.get("Content-Type") || "").toContain("application/json");
  });

  it("serves GET /api/admin/autopilot/status via X-API-Key with scraper_checkpoints JOIN", async () => {
    const unauth = await SELF.fetch("https://mixhurtwolka.shop/api/admin/autopilot/status", {
      headers: { Origin: "https://mixhurtwolka.shop" },
    });
    expect(unauth.status).toBe(401);

    await SELF.fetch("https://mixhurtwolka.shop/api/admin/scraper/checkpoint/wc", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": "test-bot-token-secret",
      },
      body: JSON.stringify({ last_sku: "MHW-777", last_page: 3, paused_antibot: 1 }),
    });

    const okRes = await SELF.fetch("https://mixhurtwolka.shop/api/admin/autopilot/status", {
      headers: { "X-API-Key": "test-bot-token-secret" },
    });
    expect(okRes.status).toBe(200);
    const body = (await okRes.json()) as {
      ok: boolean;
      fb: { autopilot_enabled: boolean };
      sources: Array<{ domain: string; paused_antibot: boolean; last_sku: string }>;
    };
    expect(body.ok).toBe(true);
    expect(typeof body.fb.autopilot_enabled).toBe("boolean");
    expect(body.sources.length).toBeGreaterThanOrEqual(14);
    const wc = body.sources.find((s) => s.domain === "wolka-centrum.eu");
    expect(wc?.paused_antibot).toBe(true);
    expect(wc?.last_sku).toBe("MHW-777");
  });
});

