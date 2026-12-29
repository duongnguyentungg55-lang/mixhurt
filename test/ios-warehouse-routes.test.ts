import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { BLOCKED_SUPPLIER_DOMAINS } from "../worker/ingestDomainGuard";

const ADMIN_KEY = "test-ios-admin-key-32chars-00001";
const PICKER_KEY = "test-ios-picker-key-32chars-0002";
const MCP_KEY = "test-mcp-readonly-key-32chars-03";
const BOT_TOKEN = "test-bot-token-secret";

function makeMinimalJpeg(sizeBytes = 64): Uint8Array {
  const bytes = new Uint8Array(Math.max(16, sizeBytes));
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  bytes[3] = 0xe0;
  bytes[bytes.length - 2] = 0xff;
  bytes[bytes.length - 1] = 0xd9;
  return bytes;
}

function makeMinimalWebp(sizeBytes = 64): Uint8Array {
  const bytes = new Uint8Array(Math.max(16, sizeBytes));
  // RIFF....WEBP
  bytes.set([0x52, 0x49, 0x46, 0x46, 0x20, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50], 0);
  return bytes;
}

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]!);
  }
  return btoa(bin);
}

describe("/api/ios/v1/* Warehouse Companion API & POST /api/orders integration", () => {
  it("enforces device registration scoping, blocks picker privilege escalation, and blocks MCP_READ_API_KEY", async () => {
    // MCP key must be rejected with 401
    const mcpRes = await SELF.fetch("https://mixhurtwolka.shop/api/ios/v1/pick-route", {
      headers: { "X-API-Key": MCP_KEY },
    });
    expect(mcpRes.status).toBe(401);

    // Picker attempts to register with forged role_scope='admin' and admin-only topics
    const regPicker = await SELF.fetch("https://mixhurtwolka.shop/api/ios/v1/devices/register", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": PICKER_KEY,
        "X-Device-ID": "Picker-Phone-0001",
      },
      body: JSON.stringify({
        device_name: "Picker iPhone 15",
        role_scope: "admin",
        apns_token: "a1".repeat(32),
        apns_env: "sandbox",
        subscribed_topics: [
          "NEW_B2B_ORDER",
          "CHAT_HANDOVER_VIP",
          "CIPHER_OR_SCRAPER_WARN",
          "STALL_OUT_OF_STOCK",
        ],
      }),
    });
    expect(regPicker.status).toBe(200);
    expect(regPicker.headers.get("Cache-Control")).toBe("private, no-store");
    expect(regPicker.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");

    const regData = (await regPicker.json()) as {
      ok: boolean;
      device: { device_id: string; role_scope: string; subscribed_topics: string[] };
    };
    expect(regData.ok).toBe(true);
    expect(regData.device.device_id).toBe("picker-phone-0001");
    expect(regData.device.role_scope).toBe("picker");
    expect(regData.device.subscribed_topics).toEqual(["NEW_B2B_ORDER"]);

    // Register an admin device
    const regAdmin = await SELF.fetch("https://mixhurtwolka.shop/api/ios/v1/devices/register", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": ADMIN_KEY,
        "X-Device-ID": "Admin-Phone-0001",
      },
      body: JSON.stringify({
        device_name: "Admin iPhone 16 Pro",
        apns_token: "b2".repeat(32),
        apns_env: "production",
        subscribed_topics: ["NEW_B2B_ORDER", "CHAT_HANDOVER_VIP", "STALL_OUT_OF_STOCK"],
      }),
    });
    expect(regAdmin.status).toBe(200);

    // Picker CANNOT revoke another device
    const forbiddenDel = await SELF.fetch(
      "https://mixhurtwolka.shop/api/ios/v1/devices/admin-phone-0001",
      {
        method: "DELETE",
        headers: {
          "X-API-Key": PICKER_KEY,
          "X-Device-ID": "picker-phone-0001",
        },
      },
    );
    expect(forbiddenDel.status).toBe(403);

    // Picker CAN revoke own device
    const selfDel = await SELF.fetch(
      "https://mixhurtwolka.shop/api/ios/v1/devices/picker-phone-0001",
      {
        method: "DELETE",
        headers: {
          "X-API-Key": PICKER_KEY,
          "X-Device-ID": "picker-phone-0001",
        },
      },
    );
    expect(selfDel.status).toBe(200);
    const selfRow = await env.DB.prepare(
      "SELECT is_active FROM ios_devices WHERE device_id = 'picker-phone-0001'",
    ).first<{ is_active: number }>();
    expect(selfRow?.is_active).toBe(0);

    // Admin CAN revoke any device
    const adminDel = await SELF.fetch(
      "https://mixhurtwolka.shop/api/ios/v1/devices/admin-phone-0001",
      {
        method: "DELETE",
        headers: { "X-API-Key": ADMIN_KEY },
      },
    );
    expect(adminDel.status).toBe(200);
  });

  it("sorts GET /api/ios/v1/pick-route by Wólka opening hours + natural stalls, returns 304 ETag, and hides cost from picker", async () => {
    const now = Date.now();
    const nowIso = new Date(now).toISOString();

    await env.DB.batch([
      env.DB.prepare("DELETE FROM ios_pick_items"),
      env.DB.prepare(
        `INSERT OR REPLACE INTO products
          (id, sku, category, name, name_pl, pack_size, pack_price, min_floor_price, stock, image_url, description, sort_order, is_published, is_archived, created_at, updated_at, last_synced_at)
         VALUES
          ('prod_ios_1', 'MHW-ROUTE-1', 'Odzież', 'Bluza GD1 A10', 'Bluza GD1 A10', 10, 200, 150, 'Dostępny', 'https://hurtowniawolka.com/secret.jpg', '', 0, 1, 0, ?, ?, ?),
          ('prod_ios_2', 'MHW-ROUTE-2', 'Odzież', 'Kurtka GD1 A2', 'Kurtka GD1 A2', 10, 250, 180, 'Dostępny', '/api/media/ok.webp', '', 0, 1, 0, ?, ?, ?)`,
      ).bind(now, now, now, now, now, now),
      env.DB.prepare(
        `INSERT OR REPLACE INTO suppliers (id, name, domain, hala, booth, stall_name, created_at, updated_at)
         VALUES ('sup_ios_gd1', 'GD1 Test', 'gd1.internal.test', 'GD1', 'A2', 'GD1 A2', ?, ?)`,
      ).bind(now, now),
      env.DB.prepare(
        `INSERT OR REPLACE INTO supplier_offers (id, supplier_id, supplier_sku, source_url, category, name_pl, pack_size, pack_price, scraped_at)
         VALUES ('off_ios_2', 'sup_ios_gd1', 'MHW-ROUTE-2', '', 'Odzież', 'Kurtka GD1 A2', 10, 140, ?)`,
      ).bind(now),
      env.DB.prepare(
        `INSERT INTO ios_pick_items
          (pick_item_id, order_code, mhw_sku, zone_code, stall_code, packs_requested, packs_picked, pcs_per_pack, pick_status, updated_at, created_at)
         VALUES
          ('pk_eu',  'MHW-Z1', 'MHW-EU-1',    'EUROPEAN', 'C5',  1, 0, 10, 'pending', ?, ?),
          ('pk_asg', 'MHW-Z1', 'MHW-ASG-1',   'ASG',      'B1',  1, 0, 10, 'pending', ?, ?),
          ('pk_gd6', 'MHW-Z1', 'MHW-GD6-1',   'GD6',      'A1',  1, 0, 10, 'pending', ?, ?),
          ('pk_a10', 'MHW-Z1', 'MHW-ROUTE-1', 'GD1',      'A10', 2, 0, 10, 'pending', ?, ?),
          ('pk_a2',  'MHW-Z1', 'MHW-ROUTE-2', 'GD1',      'A2',  3, 0, 10, 'pending', ?, ?),
          ('pk_eac', 'MHW-Z1', 'MHW-EACC-1',  'EACC',     'D4',  1, 0, 10, 'pending', ?, ?),
          ('pk_pch', 'MHW-Z1', 'MHW-PCH-1',   'PCH',      'E6',  1, 0, 10, 'pending', ?, ?)`,
      ).bind(
        nowIso, nowIso, nowIso, nowIso, nowIso, nowIso, nowIso, nowIso,
        nowIso, nowIso, nowIso, nowIso, nowIso, nowIso,
      ),
    ]);

    const pickerRes = await SELF.fetch("https://mixhurtwolka.shop/api/ios/v1/pick-route", {
      headers: { "X-API-Key": PICKER_KEY },
    });
    expect(pickerRes.status).toBe(200);
    const etag = pickerRes.headers.get("ETag");
    expect(etag).toBeTruthy();

    const pickerJson = (await pickerRes.json()) as {
      ok: boolean;
      role: string;
      items: Array<Record<string, unknown>>;
    };
    expect(pickerJson.ok).toBe(true);
    expect(pickerJson.role).toBe("picker");

    const orderIds = pickerJson.items
      .filter((i) => String(i.order_code) === "MHW-Z1")
      .map((i) => `${i.zone_code}:${i.stall_code}`);
    expect(orderIds).toEqual([
      "PCH:E6",
      "EACC:D4",
      "GD1:A2",
      "GD1:A10",
      "GD6:A1",
      "ASG:B1",
      "EUROPEAN:C5",
    ]);

    // Picker must NOT see internal cost/margin or blocked supplier image domain
    const serializedPicker = JSON.stringify(pickerJson);
    for (const domain of BLOCKED_SUPPLIER_DOMAINS) {
      expect(serializedPicker.toLowerCase()).not.toContain(domain);
    }
    const route2Picker = pickerJson.items.find((i) => i.mhw_sku === "MHW-ROUTE-2")!;
    expect("unit_cost_netto" in route2Picker).toBe(false);
    expect("estimated_margin_pln" in route2Picker).toBe(false);

    // Conditional ETag request -> HTTP 304
    const notMod = await SELF.fetch("https://mixhurtwolka.shop/api/ios/v1/pick-route", {
      headers: { "X-API-Key": PICKER_KEY, "If-None-Match": etag! },
    });
    expect(notMod.status).toBe(304);

    // Admin sees unit_cost_netto and estimated_margin_pln
    const adminRes = await SELF.fetch("https://mixhurtwolka.shop/api/ios/v1/pick-route", {
      headers: { "X-API-Key": ADMIN_KEY },
    });
    expect(adminRes.status).toBe(200);
    const adminJson = (await adminRes.json()) as { items: Array<Record<string, unknown>> };
    const route2Admin = adminJson.items.find((i) => i.mhw_sku === "MHW-ROUTE-2")!;
    expect(route2Admin.unit_cost_netto).toBe(14);
    expect(route2Admin.estimated_margin_pln).toBe(330); // (250 - 140) * 3
  });

  it("enforces Idempotency-Key on PATCH /api/ios/v1/pick-items/:itemId and atomically hides SKU + enqueues push on stall_out_of_stock", async () => {
    const now = Date.now();
    const nowIso = new Date(now).toISOString();

    await env.DB.batch([
      env.DB.prepare(
        `INSERT OR REPLACE INTO products
          (id, sku, category, name, pack_size, pack_price, stock, image_url, description, sort_order, is_published, is_archived, created_at, updated_at)
         VALUES ('prod_oos_1', 'MHW-OOS-SKU1', 'Odzież', 'Sweter OOS', 6, 180, 'Dostępny', '', '', 0, 1, 0, ?, ?)`,
      ).bind(now, now),
      env.DB.prepare(
        `INSERT OR REPLACE INTO ios_pick_items
          (pick_item_id, order_code, mhw_sku, zone_code, stall_code, packs_requested, packs_picked, pcs_per_pack, pick_status, updated_at, created_at)
         VALUES ('pk_oos_1', 'MHW-ORD-OOS', 'MHW-OOS-SKU1', 'GD2', 'B7', 4, 0, 6, 'pending', ?, ?)`,
      ).bind(nowIso, nowIso),
    ]);

    // Missing Idempotency-Key -> 400
    const noIdem = await SELF.fetch("https://mixhurtwolka.shop/api/ios/v1/pick-items/pk_oos_1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "X-API-Key": PICKER_KEY },
      body: JSON.stringify({ pick_status: "stall_out_of_stock", packs_picked: 0 }),
    });
    expect(noIdem.status).toBe(400);

    // First valid stall_out_of_stock call
    const idemKey = "idem-oos-pk-001";
    const firstRes = await SELF.fetch("https://mixhurtwolka.shop/api/ios/v1/pick-items/pk_oos_1", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": PICKER_KEY,
        "X-Device-ID": "picker-phone-0001",
        "Idempotency-Key": idemKey,
      },
      body: JSON.stringify({ pick_status: "stall_out_of_stock", packs_picked: 0 }),
    });
    expect(firstRes.status).toBe(200);
    const firstJson = (await firstRes.json()) as { ok: boolean; catalog_hidden: boolean };
    expect(firstJson.ok).toBe(true);
    expect(firstJson.catalog_hidden).toBe(true);

    // Product must be hidden from public_catalog immediately
    const pubRow = await env.DB.prepare(
      "SELECT id FROM public_catalog WHERE sku = 'MHW-OOS-SKU1'",
    ).first();
    expect(pubRow).toBeNull();

    // Exactly 1 STALL_OUT_OF_STOCK push_outbox row targeting admin
    const outboxRow = await env.DB.prepare(
      "SELECT event_type, target_role, interruption_level FROM push_outbox WHERE event_type = 'STALL_OUT_OF_STOCK' AND dedup_key = 'STALL_OUT_OF_STOCK:pk_oos_1:MHW-OOS-SKU1'",
    ).first<{ event_type: string; target_role: string; interruption_level: string }>();
    expect(outboxRow).toEqual({
      event_type: "STALL_OUT_OF_STOCK",
      target_role: "admin",
      interruption_level: "time-sensitive",
    });

    // Replay same Idempotency-Key + same body -> exact replay without re-executing
    const replayRes = await SELF.fetch("https://mixhurtwolka.shop/api/ios/v1/pick-items/pk_oos_1", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": PICKER_KEY,
        "Idempotency-Key": idemKey,
      },
      body: JSON.stringify({ pick_status: "stall_out_of_stock", packs_picked: 0 }),
    });
    expect(replayRes.status).toBe(200);
    expect(replayRes.headers.get("X-Idempotency-Replayed")).toBe("true");

    // Same Idempotency-Key + DIFFERENT payload -> HTTP 409
    const mismatchRes = await SELF.fetch("https://mixhurtwolka.shop/api/ios/v1/pick-items/pk_oos_1", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": PICKER_KEY,
        "Idempotency-Key": idemKey,
      },
      body: JSON.stringify({ pick_status: "picked", packs_picked: 4 }),
    });
    expect(mismatchRes.status).toBe(409);
  });

  it("enforces admin-only RBAC on radar, cipher decision, handover release, and stall-sync cost updates + audit logs", async () => {
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare(
        `INSERT OR REPLACE INTO products
          (id, sku, category, name, pack_size, pack_price, min_floor_price, stock, image_url, description, sort_order, is_published, is_archived, created_at, updated_at, last_synced_at)
         VALUES ('prod_sync_1', 'MHW-SYNC-1', 'Obuwie', 'Buty Test', 10, 100, 90, 'Dostępny', '', '', 0, 1, 0, ?, ?, ?)`,
      ).bind(now, now, now - 40 * 3600_000),
      env.DB.prepare(
        `INSERT OR REPLACE INTO domain_cipher_rules (id, domain, pattern_json, cipher_method, status, is_active, created_at, updated_at)
         VALUES ('ciph_ios_1', 'example.internal', '{"regex":".*"}', 'regex_map', 'proposed_needs_approval', 0, ?, ?)`,
      ).bind(now, now),
      env.DB.prepare(
        `INSERT OR REPLACE INTO scraper_checkpoints (domain, last_sku, last_page, paused_antibot, paused, pause_reason, updated_at)
         VALUES ('hurtowniawolka.com', 'S1', 2, 1, 1, 'CF Challenge', ?)`,
      ).bind(now),
      env.DB.prepare(
        `INSERT OR REPLACE INTO messenger_human_takeover (sender_id, pause_until, reason, updated_at)
         VALUES ('psid_vip_777', ?, 'admin_replied', ?)`,
      ).bind(now + 1800_000, now),
      env.DB.prepare(
        `INSERT OR REPLACE INTO admin_alerts (id, dedup_key, severity, event_type, title, payload_json, occurrence_count, status, created_at, updated_at)
         VALUES ('alrt_ho_777', 'HANDOVER|FB|psid_vip_777', 'warn', 'HANDOVER', 'VIP handover', '{"senderId":"psid_vip_777"}', 1, 'open', ?, ?)`,
      ).bind(now, now),
    ]);
    const kv = (env as unknown as { CHAT_KV?: KVNamespace }).CHAT_KV;
    if (kv) {
      await kv.put("handover:psid_vip_777", "1");
    }

    // Picker must get 403 on all admin-only operations
    expect(
      (await SELF.fetch("https://mixhurtwolka.shop/api/ios/v1/radar", { headers: { "X-API-Key": PICKER_KEY } })).status,
    ).toBe(403);
    expect(
      (
        await SELF.fetch("https://mixhurtwolka.shop/api/ios/v1/cipher/ciph_ios_1/decision", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-API-Key": PICKER_KEY, "Idempotency-Key": "idem-ciph-deny-1" },
          body: JSON.stringify({ decision: "approved" }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await SELF.fetch("https://mixhurtwolka.shop/api/ios/v1/handover/psid_vip_777/release", {
          method: "POST",
          headers: { "X-API-Key": PICKER_KEY },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await SELF.fetch("https://mixhurtwolka.shop/api/ios/v1/stall-sync/MHW-SYNC-1", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-API-Key": PICKER_KEY },
          body: JSON.stringify({ supplier_unit_netto: 12 }),
        })
      ).status,
    ).toBe(403);

    // Picker CAN refresh 48h freshness without supplier_unit_netto
    const pickerSync = await SELF.fetch("https://mixhurtwolka.shop/api/ios/v1/stall-sync/MHW-SYNC-1", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": PICKER_KEY },
      body: JSON.stringify({}),
    });
    expect(pickerSync.status).toBe(200);

    // Admin radar succeeds, masks blocked domains, and exposes 0 tax fields
    const radarRes = await SELF.fetch("https://mixhurtwolka.shop/api/ios/v1/radar", {
      headers: { "X-API-Key": ADMIN_KEY },
    });
    expect(radarRes.status).toBe(200);
    const radarText = await radarRes.text();
    expect(radarText.toLowerCase()).not.toContain("hurtowniawolka.com");
    expect(radarText).not.toMatch(/ksef|wdt|pesel|nip/i);
    const radar = JSON.parse(radarText) as {
      ok: boolean;
      paused_antibot_sources: Array<{ source_id: string }>;
      pending_cipher_rules: Array<{ id: string }>;
      open_handover_alerts_count: number;
    };
    expect(radar.ok).toBe(true);
    expect(radar.paused_antibot_sources.length).toBeGreaterThanOrEqual(1);
    expect(radar.pending_cipher_rules.some((r) => r.id === "ciph_ios_1")).toBe(true);
    expect(radar.open_handover_alerts_count).toBeGreaterThanOrEqual(1);

    // Admin cipher decision -> updates rule + writes admin_audit_log
    const ciphRes = await SELF.fetch("https://mixhurtwolka.shop/api/ios/v1/cipher/ciph_ios_1/decision", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": ADMIN_KEY,
        "Idempotency-Key": "idem-ciph-approve-1",
      },
      body: JSON.stringify({ decision: "approved", note: "OK from iPhone" }),
    });
    expect(ciphRes.status).toBe(200);
    const ciphRow = await env.DB.prepare(
      "SELECT status, is_active FROM domain_cipher_rules WHERE id = 'ciph_ios_1'",
    ).first<{ status: string; is_active: number }>();
    expect(ciphRow).toEqual({ status: "approved", is_active: 1 });

    // Admin handover release -> clears KV + D1 takeover + resolves alert + writes audit log
    const hoRes = await SELF.fetch("https://mixhurtwolka.shop/api/ios/v1/handover/psid_vip_777/release", {
      method: "POST",
      headers: { "X-API-Key": ADMIN_KEY },
    });
    expect(hoRes.status).toBe(200);
    const hoJson = (await hoRes.json()) as {
      ok: boolean;
      d1_takeover_cleared: boolean;
      alerts_resolved: number;
    };
    expect(hoJson.ok).toBe(true);
    expect(hoJson.d1_takeover_cleared).toBe(true);
    expect(hoJson.alerts_resolved).toBe(1);
    if (kv) {
      expect(await kv.get("handover:psid_vip_777")).toBeNull();
    }

    // Admin stall-sync with higher supplier_unit_netto (12 * 10 = 120 > pack_price 100) triggers floor breach alert + audit
    const adminSync = await SELF.fetch("https://mixhurtwolka.shop/api/ios/v1/stall-sync/MHW-SYNC-1", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": ADMIN_KEY },
      body: JSON.stringify({ supplier_unit_netto: 12 }),
    });
    expect(adminSync.status).toBe(200);
    const syncJson = (await adminSync.json()) as { min_floor_price: number; floor_breach_alert: boolean };
    expect(syncJson.min_floor_price).toBe(120);
    expect(syncJson.floor_breach_alert).toBe(true);

    const audits = await env.DB.prepare(
      "SELECT action FROM admin_audit_log WHERE performed_by = 'ios_admin'",
    ).all<{ action: string }>();
    const actions = (audits.results ?? []).map((a) => a.action);
    expect(actions).toContain("IOS_CIPHER_DECISION");
    expect(actions).toContain("IOS_HANDOVER_RELEASE");
    expect(actions).toContain("IOS_STALL_SYNC_PRICE");
  });

  it("validates JPEG/WebP magic bytes and 720 KB ceiling on POST /api/ios/v1/media/quick-proof", async () => {
    const nowIso = new Date().toISOString();
    await env.DB.prepare(
      `INSERT OR REPLACE INTO ios_pick_items
        (pick_item_id, order_code, mhw_sku, zone_code, stall_code, packs_requested, packs_picked, pcs_per_pack, pick_status, updated_at, created_at)
       VALUES ('pk_proof_1', 'MHW-PROOF-1', 'MHW-PRF-1', 'GD3', 'A5', 2, 2, 10, 'picked', ?, ?)`,
    )
      .bind(nowIso, nowIso)
      .run();

    // Valid JPEG < 720 KB -> 201
    const okJpeg = await SELF.fetch("https://mixhurtwolka.shop/api/ios/v1/media/quick-proof", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": PICKER_KEY,
        "Idempotency-Key": "idem-proof-jpeg-001",
      },
      body: JSON.stringify({
        order_code: "MHW-PROOF-1",
        pick_item_id: "pk_proof_1",
        image_base64: toBase64(makeMinimalJpeg(512)),
      }),
    });
    expect(okJpeg.status).toBe(201);
    const jpegJson = (await okJpeg.json()) as { ok: boolean; proof_r2_key: string; content_type: string };
    expect(jpegJson.ok).toBe(true);
    expect(jpegJson.content_type).toBe("image/jpeg");
    expect(jpegJson.proof_r2_key).toMatch(/^warehouse-proofs\/MHW-PROOF-1\/.+\.jpg$/);

    // Confirm stored in R2 and linked on ios_pick_items
    const storedObj = await env.MEDIA_BUCKET.get(jpegJson.proof_r2_key);
    expect(storedObj).not.toBeNull();
    const linked = await env.DB.prepare(
      "SELECT proof_r2_key FROM ios_pick_items WHERE pick_item_id = 'pk_proof_1'",
    ).first<{ proof_r2_key: string }>();
    expect(linked?.proof_r2_key).toBe(jpegJson.proof_r2_key);

    // Valid WebP -> 201
    const okWebp = await SELF.fetch("https://mixhurtwolka.shop/api/ios/v1/media/quick-proof", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": PICKER_KEY,
        "Idempotency-Key": "idem-proof-webp-001",
      },
      body: JSON.stringify({
        order_code: "MHW-PROOF-1",
        image_base64: toBase64(makeMinimalWebp(256)),
      }),
    });
    expect(okWebp.status).toBe(201);

    // Oversized (> 720 KB) -> HTTP 413
    const tooLarge = await SELF.fetch("https://mixhurtwolka.shop/api/ios/v1/media/quick-proof", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": PICKER_KEY,
        "Idempotency-Key": "idem-proof-413-001",
      },
      body: JSON.stringify({
        order_code: "MHW-PROOF-1",
        image_base64: toBase64(makeMinimalJpeg(720 * 1024 + 64)),
      }),
    });
    expect(tooLarge.status).toBe(413);

    // Wrong magic bytes (PNG header masquerading as image) -> HTTP 415
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const badMime = await SELF.fetch("https://mixhurtwolka.shop/api/ios/v1/media/quick-proof", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": PICKER_KEY,
        "Idempotency-Key": "idem-proof-415-001",
      },
      body: JSON.stringify({
        order_code: "MHW-PROOF-1",
        image_base64: toBase64(pngBytes),
      }),
    });
    expect(badMime.status).toBe(415);
  });

  it("allows internal chatbot worker to enqueue sanitized VIP push and blocks picker key", async () => {
    const pickerDenied = await SELF.fetch("https://mixhurtwolka.shop/api/ios/v1/internal/enqueue-push", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": PICKER_KEY },
      body: JSON.stringify({ event_type: "CHAT_HANDOVER_VIP", title_text: "VIP", body_safe: "Hi" }),
    });
    expect(pickerDenied.status).toBe(403);

    const botOk = await SELF.fetch("https://mixhurtwolka.shop/api/ios/v1/internal/enqueue-push", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${BOT_TOKEN}` },
      body: JSON.stringify({
        event_type: "CHAT_HANDOVER_VIP",
        dedup_key: "vip-bot-test-01",
        title_text: "VIP Handover",
        body_safe: "Klient +48 880 659 992 pyta o hurtowniawolka.com kartony",
        deep_link: "mixhurt://radar/handover",
      }),
    });
    expect(botOk.status).toBe(202);

    const row = await env.DB.prepare(
      "SELECT target_role, body_safe FROM push_outbox WHERE dedup_key = 'vip-bot-test-01'",
    ).first<{ target_role: string; body_safe: string }>();
    expect(row?.target_role).toBe("admin");
    expect(row?.body_safe).not.toContain("880");
    expect(row?.body_safe.toLowerCase()).not.toContain("hurtowniawolka.com");
  });

  it("preserves HTTP 422 BELOW_MIN_FLOOR_PRICE (0 outbox rows) and creates ios_pick_items + Zero-PII push_outbox on valid POST /api/orders", async () => {
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare(
        `INSERT OR REPLACE INTO products
          (id, sku, category, name, pack_size, pack_price, min_floor_price, stock, image_url, description, sort_order, is_published, is_archived, created_at, updated_at)
         VALUES
          ('prod_floor_fail', 'MHW-FLOOR-BAD', 'Odzież', 'Test Below Floor', 10, 80, 120, 'Dostępny', '', '', 0, 1, 0, ?, ?),
          ('prod_floor_ok',   'MHW-FLOOR-OK',  'Odzież', 'Test Good Order',  12, 240, 180, 'Dostępny', '', '', 0, 1, 0, ?, ?)`,
      ).bind(now, now, now, now),
    ]);

    const beforeCount = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM push_outbox WHERE event_type = 'NEW_B2B_ORDER'",
    ).first<{ n: number }>();

    // Below min_floor_price -> HTTP 422 and 0 new push_outbox rows
    const badRes = await SELF.fetch("https://mixhurtwolka.shop/api/orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.41",
      },
      body: JSON.stringify({
        channel: "whatsapp",
        customerName: "Jan Secret",
        customerPhone: "+48 880 659 992",
        deliveryMethod: "Kurier DPD COD",
        items: [{ productId: "prod_floor_fail", cartons: 2 }],
      }),
    });
    expect(badRes.status).toBe(422);
    const badBody = (await badRes.json()) as { error: string };
    expect(badBody.error).toBe("BELOW_MIN_FLOOR_PRICE");

    const midCount = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM push_outbox WHERE event_type = 'NEW_B2B_ORDER'",
    ).first<{ n: number }>();
    expect(midCount?.n).toBe(beforeCount?.n);

    // Valid order -> HTTP 201 + creates ios_pick_items + Zero-PII NEW_B2B_ORDER push_outbox row
    const okRes = await SELF.fetch("https://mixhurtwolka.shop/api/orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "198.51.100.42",
      },
      body: JSON.stringify({
        channel: "whatsapp",
        customerName: "Jan Kowalski Secret",
        customerPhone: "+48 601 222 333",
        customerCity: "Kraków",
        deliveryMethod: "Kurier DPD COD",
        notes: "Hala EACC B4",
        items: [{ productId: "prod_floor_ok", cartons: 3 }],
      }),
    });
    expect(okRes.status).toBe(201);
    const okJson = (await okRes.json()) as { order: { orderCode: string } };
    const orderCode = okJson.order.orderCode;

    const pickRow = await env.DB.prepare(
      "SELECT order_code, mhw_sku, zone_code, stall_code, packs_requested, pcs_per_pack FROM ios_pick_items WHERE order_code = ?",
    )
      .bind(orderCode)
      .first<{
        order_code: string;
        mhw_sku: string;
        zone_code: string;
        stall_code: string;
        packs_requested: number;
        pcs_per_pack: number;
      }>();
    expect(pickRow).toEqual({
      order_code: orderCode,
      mhw_sku: "MHW-FLOOR-OK",
      zone_code: "EACC",
      stall_code: "B4",
      packs_requested: 3,
      pcs_per_pack: 12,
    });

    const pushRow = await env.DB.prepare(
      "SELECT event_type, target_role, interruption_level, collapse_id, title_text, body_safe FROM push_outbox WHERE dedup_key = ?",
    )
      .bind(`NEW_B2B_ORDER:${orderCode}`)
      .first<{
        event_type: string;
        target_role: string;
        interruption_level: string;
        collapse_id: string;
        title_text: string;
        body_safe: string;
      }>();
    expect(pushRow).toBeTruthy();
    expect(pushRow?.event_type).toBe("NEW_B2B_ORDER");
    expect(pushRow?.target_role).toBe("all");
    expect(pushRow?.interruption_level).toBe("time-sensitive");
    expect(pushRow?.collapse_id).toBe(`order-${orderCode}`);
    expect(pushRow?.body_safe).toContain(orderCode);
    expect(pushRow?.body_safe).toContain("3 kart.");
    // Zero-PII verification: customer name/phone/city must NEVER enter push_outbox
    expect(pushRow?.body_safe).not.toContain("Kowalski");
    expect(pushRow?.body_safe).not.toContain("601");
    expect(pushRow?.body_safe).not.toContain("Kraków");
  });
});
