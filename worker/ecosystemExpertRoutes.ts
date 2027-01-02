// worker/ecosystemExpertRoutes.ts — Zero-CLI AES-256-GCM Vault, 50 Whitelist Stalls,
// M1 Deposit/QC Ledger, M1->M2 Flywheel, M2 Presets, Parallel Unit Economics,
// A6 Polish GPSR Slip, Video Hooks (#AIGC), Sellasist/Allegro Exports, & n8n Download.

import { Hono, type MiddlewareHandler } from "hono";
import n8nWorkflowJson from "../ops/n8n-wolka-ecosystem-2027.json";
import {
  DEFAULT_CLAUDE_HAIKU_MODEL,
  DEFAULT_GEMINI_FAST_MODEL,
  DEFAULT_MISTRAL_OCR_MODEL,
  type M2CategoryMix,
  buildA6GpsrSlip,
  buildSellasistXmlFeed,
  calculateM2Comparison,
  dispatchEcosystemWebhook,
  generateShortVideoHooksPl,
  isBannedOmsUrl,
  round2,
  runFastEcosystemAI,
  sanitizeChannelAText,
} from "./ecosystem2027";
import { calcBruttoPln, isSeoSafeText } from "./seoPlatform";
import type { EcosystemEnv } from "./ecosystemRoutes";
import {
  VAULT_ALLOWED_KEYS,
  type VaultKeyName,
  deleteVaultSecret,
  getVaultStatusList,
  isAllowedVaultKey,
  resolveVaultIntoRecord,
  upsertVaultSecret,
} from "./vault";

export interface EcosystemExpertEnv extends EcosystemEnv {
  VAULT_MASTER_KEY?: string;
  FURGONETKA_API_KEY?: string;
  TIKTOK_PIXEL_ID?: string;
}

export async function hydrateEcosystemEnv<T extends EcosystemExpertEnv>(env: T): Promise<T> {
  const resolved = await resolveVaultIntoRecord(
    env.DB,
    env.VAULT_MASTER_KEY,
    env as unknown as Record<string, unknown>,
  );
  return {
    ...env,
    MISTRAL_API_KEY: resolved.MISTRAL_API_KEY || env.MISTRAL_API_KEY,
    ANTHROPIC_API_KEY: resolved.ANTHROPIC_API_KEY || env.ANTHROPIC_API_KEY,
    WHATSAPP_ACCESS_TOKEN: resolved.WHATSAPP_ACCESS_TOKEN || env.WHATSAPP_ACCESS_TOKEN,
    WHATSAPP_APP_SECRET: resolved.WHATSAPP_APP_SECRET || env.WHATSAPP_APP_SECRET,
    WHATSAPP_PHONE_NUMBER_ID: resolved.WHATSAPP_PHONE_NUMBER_ID || env.WHATSAPP_PHONE_NUMBER_ID,
    N8N_WEBHOOK_URL: resolved.N8N_WEBHOOK_URL || env.N8N_WEBHOOK_URL,
    FURGONETKA_API_KEY: resolved.FURGONETKA_API_KEY || env.FURGONETKA_API_KEY,
    EASYITEM_API_KEY: resolved.EASYITEM_API_KEY || env.EASYITEM_API_KEY,
    EASYITEM_WEBHOOK_URL: resolved.EASYITEM_WEBHOOK_URL || env.EASYITEM_WEBHOOK_URL,
    SELLASIST_API_KEY: resolved.SELLASIST_API_KEY || env.SELLASIST_API_KEY,
    SELLASIST_WEBHOOK_URL: resolved.SELLASIST_WEBHOOK_URL || env.SELLASIST_WEBHOOK_URL,
    TIKTOK_PIXEL_ID: resolved.TIKTOK_PIXEL_ID || env.TIKTOK_PIXEL_ID,
  };
}

function makeId(prefix: string): string {
  const rand = new Uint8Array(5);
  crypto.getRandomValues(rand);
  const hex = Array.from(rand).map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${prefix}_${Date.now().toString(36)}_${hex}`;
}

export function createSellasistFeedRouter<T extends { Bindings: EcosystemExpertEnv }>() {
  const router = new Hono<T>();

  router.get("/sellasist.xml", async (c) => {
    const rows = await c.env.DB.prepare(
      `SELECT sku, name, category, pack_price, stock, image_url
       FROM products
       WHERE is_published = 1 AND pack_price > 0
       ORDER BY updated_at DESC
       LIMIT 2000`,
    ).all<{
      sku: string;
      name: string;
      category: string;
      pack_price: number;
      stock: string;
      image_url: string;
    }>();

    const items = (rows.results || []).map((r) => ({
      sku: r.sku,
      name: r.name,
      category: r.category,
      priceNetto: Number(r.pack_price),
      stock: r.stock || "Dostępny",
      imageUrl: r.image_url?.startsWith("/") ? `https://mixhurtwolka.shop${r.image_url}` : undefined,
    }));

    const xml = buildSellasistXmlFeed(items);
    return new Response(xml, {
      status: 200,
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": "public, max-age=1800, s-maxage=7200",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });

  return router;
}

export function createEcosystemExpertAdminRouter<T extends { Bindings: EcosystemExpertEnv }>(
  guard: MiddlewareHandler<T>,
) {
  const router = new Hono<T>();
  router.use("/ecosystem/*", guard);
  router.use("/m1/*", guard);
  router.use("/m2/*", guard);

  // --- ZERO-CLI AES-256-GCM VAULT ---
  router.get("/ecosystem/vault", async (c) => {
    const status = await getVaultStatusList(c.env.DB, c.env as unknown as Record<string, unknown>);
    return c.json({
      ok: true,
      vaultMasterKeySet: Boolean(c.env.VAULT_MASTER_KEY?.trim()),
      callbackUrl: "https://mixhurtwolka.shop/api/webhooks/whatsapp",
      whatsappVerifyToken: c.env.WHATSAPP_VERIFY_TOKEN || "",
      n8nSecretSet: Boolean(c.env.N8N_WEBHOOK_SECRET?.trim()),
      omsSecretSet: Boolean(c.env.OMS_WEBHOOK_SECRET?.trim()),
      allowedKeys: VAULT_ALLOWED_KEYS,
      keys: status,
    });
  });

  router.put("/ecosystem/vault", async (c) => {
    if (!c.env.VAULT_MASTER_KEY?.trim()) {
      return c.json({ ok: false, error: "VAULT_MASTER_KEY_MISSING" }, 503);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      secrets?: Record<string, string>;
      keyName?: string;
      value?: string;
    };
    const entries: Array<[string, string]> = body.secrets
      ? Object.entries(body.secrets)
      : body.keyName && typeof body.value === "string"
        ? [[body.keyName, body.value]]
        : [];
    if (!entries.length) {
      return c.json({ ok: false, error: "NO_SECRETS_PROVIDED" }, 400);
    }

    const saved: Array<{ keyName: VaultKeyName; hint: string }> = [];
    const rejected: Array<{ keyName: string; reason: string }> = [];
    for (const [k, rawVal] of entries) {
      const val = String(rawVal || "").trim();
      if (!val) continue;
      if (!isAllowedVaultKey(k)) {
        rejected.push({ keyName: k, reason: "KEY_NOT_ALLOWED" });
        continue;
      }
      if (k.endsWith("_URL") && isBannedOmsUrl(val)) {
        rejected.push({ keyName: k, reason: "BLOCKED_BASE_COM_FEE_TRAP" });
        continue;
      }
      saved.push(await upsertVaultSecret(c.env.DB, c.env.VAULT_MASTER_KEY, k, val, "admin"));
    }

    const status = await getVaultStatusList(c.env.DB, c.env as unknown as Record<string, unknown>);
    return c.json({ ok: saved.length > 0 || rejected.length === 0, saved, rejected, keys: status });
  });

  router.delete("/ecosystem/vault/:keyName", async (c) => {
    const keyName = (c.req.param("keyName") || "").trim();
    if (!isAllowedVaultKey(keyName)) {
      return c.json({ ok: false, error: "KEY_NOT_ALLOWED" }, 400);
    }
    await deleteVaultSecret(c.env.DB, keyName);
    return c.json({ ok: true, deleted: keyName });
  });

  // --- Admin-only Company Legal Profile (NEVER exposed publicly or committed with raw NIP/REGON/KRS) ---
  router.get("/ecosystem/company-profile", async (c) => {
    const row = await c.env.DB.prepare(
      `SELECT id, legal_name, krs, nip, regon, registered_address, legal_form, registration_date,
              org_size, share_capital, vat_status, vat_refusal_date, vat_refusal_basis,
              vat_refusal_note, source_doc, updated_by, updated_at
       FROM company_legal_profile WHERE id = 'primary'`,
    )
      .first<Record<string, unknown>>()
      .catch(() => null);

    const addr = String(row?.registered_address || "");
    const vatStatus = String(row?.vat_status || "unknown");
    const warnings: string[] = [];
    if (vatStatus.toUpperCase() === "BRAK") {
      warnings.push("VAT_STATUS_BRAK: Không đủ điều kiện xuất hóa đơn VAT 23% hoặc đăng ký kênh yêu cầu VAT active.");
    }
    if (addr && !/nadrzeczna\s*16\b/i.test(addr)) {
      warnings.push("ADDRESS_MISMATCH_PUBLIC_NAP: Khác địa chỉ công khai ul. Nadrzeczna 16, 05-552 Wólka Kosowska.");
    }

    return c.json({
      ok: true,
      configured: Boolean(row),
      publicNapAddress: "ul. Nadrzeczna 16, 05-552 Wólka Kosowska, Polska",
      warnings,
      profile: row || null,
    });
  });

  router.put("/ecosystem/company-profile", async (c) => {
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const pick = (k: string, max = 200) => String(b[k] ?? "").trim().slice(0, max);
    const now = Date.now();
    await c.env.DB.prepare(
      `INSERT INTO company_legal_profile (
         id, legal_name, krs, nip, regon, registered_address, legal_form, registration_date,
         org_size, share_capital, vat_status, vat_refusal_date, vat_refusal_basis,
         vat_refusal_note, source_doc, updated_by, updated_at
       ) VALUES ('primary', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'admin', ?)
       ON CONFLICT(id) DO UPDATE SET
         legal_name = excluded.legal_name,
         krs = excluded.krs,
         nip = excluded.nip,
         regon = excluded.regon,
         registered_address = excluded.registered_address,
         legal_form = excluded.legal_form,
         registration_date = excluded.registration_date,
         org_size = excluded.org_size,
         share_capital = excluded.share_capital,
         vat_status = excluded.vat_status,
         vat_refusal_date = excluded.vat_refusal_date,
         vat_refusal_basis = excluded.vat_refusal_basis,
         vat_refusal_note = excluded.vat_refusal_note,
         source_doc = excluded.source_doc,
         updated_by = 'admin',
         updated_at = excluded.updated_at`,
    )
      .bind(
        pick("legal_name", 200),
        pick("krs", 32),
        pick("nip", 32),
        pick("regon", 32),
        pick("registered_address", 300),
        pick("legal_form", 120),
        pick("registration_date", 80),
        pick("org_size", 80),
        pick("share_capital", 80),
        pick("vat_status", 40) || "unknown",
        pick("vat_refusal_date", 80),
        pick("vat_refusal_basis", 160),
        pick("vat_refusal_note", 400),
        pick("source_doc", 200),
        now,
      )
      .run();
    return c.json({ ok: true, updatedAt: now });
  });

  router.post("/ecosystem/test-connections", async (c) => {
    const eff = await hydrateEcosystemEnv(c.env);
    const checks: Record<string, { ok: boolean; model?: string; status?: number | null; detail: string }> = {};

    // 1. Gemini 3.1 Flash-Lite live ping
    if (eff.GEMINI_API_KEY?.trim()) {
      const gem = await runFastEcosystemAI(
        [{ type: "text", text: "Reply OK" }],
        "Healthcheck. Respond with OK.",
        { GEMINI_API_KEY: eff.GEMINI_API_KEY, M1_AI_MODEL: DEFAULT_GEMINI_FAST_MODEL },
      );
      checks.gemini = { ok: gem.ok, model: gem.model, detail: gem.ok ? gem.text.slice(0, 40) : gem.error || "failed" };
    } else {
      checks.gemini = { ok: false, detail: "GEMINI_API_KEY missing" };
    }

    // 2. Mistral OCR 4.1 readiness
    checks.mistralOcr = eff.MISTRAL_API_KEY?.trim()
      ? { ok: true, model: eff.MISTRAL_OCR_MODEL || DEFAULT_MISTRAL_OCR_MODEL, detail: "Key configured (env/Vault)" }
      : { ok: true, model: `${DEFAULT_GEMINI_FAST_MODEL} (vision-fallback)`, detail: "No MISTRAL_API_KEY — Gemini Vision OCR fallback ACTIVE" };

    // 3. Anthropic Claude Haiku 5.5 readiness
    checks.anthropic = eff.ANTHROPIC_API_KEY?.trim()
      ? { ok: true, model: DEFAULT_CLAUDE_HAIKU_MODEL, detail: "Key configured (env/Vault)" }
      : { ok: false, detail: "Optional fallback not set" };

    // 4. Webhooks dry check (n8n / Easyitem / Sellasist)
    for (const [label, url, secret] of [
      ["n8n", eff.N8N_WEBHOOK_URL, eff.N8N_WEBHOOK_SECRET],
      ["easyitem", eff.EASYITEM_WEBHOOK_URL, eff.OMS_WEBHOOK_SECRET || eff.EASYITEM_API_KEY],
      ["sellasist", eff.SELLASIST_WEBHOOK_URL, eff.OMS_WEBHOOK_SECRET || eff.SELLASIST_API_KEY],
    ] as const) {
      if (!url?.trim()) {
        checks[label] = { ok: false, status: null, detail: "Not configured yet" };
      } else {
        const res = await dispatchEcosystemWebhook({
          target: label,
          endpointUrl: url,
          eventType: "mhw.connection.test",
          payload: { source: "mixhurtwolka-admin-vault" },
          signingSecret: secret,
        });
        checks[label] = { ok: res.ok, status: res.httpStatus, detail: res.ok ? "Connected" : res.error };
      }
    }

    checks.whatsappWebhook = {
      ok: Boolean(eff.WHATSAPP_VERIFY_TOKEN?.trim()),
      detail: eff.WHATSAPP_VERIFY_TOKEN?.trim()
        ? `Ready (appSecret=${Boolean(eff.WHATSAPP_APP_SECRET)}, accessToken=${Boolean(eff.WHATSAPP_ACCESS_TOKEN)})`
        : "WHATSAPP_VERIFY_TOKEN missing",
    };

    return c.json({ ok: true, checkedAt: new Date().toISOString(), checks });
  });

  router.get("/ecosystem/n8n-workflow", async () => {
    return new Response(JSON.stringify(n8nWorkflowJson, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": 'attachment; filename="n8n-wolka-ecosystem-2027.json"',
      },
    });
  });

  // --- M1: 50 Whitelist Stalls ---
  router.get("/m1/stalls", async (c) => {
    const zone = (c.req.query("zone") || "").trim().toUpperCase();
    const res = zone
      ? await c.env.DB.prepare(
          `SELECT id, zone_code, zone_label, open_hours, stall_code, category_focus,
                  vip_discount_pct, has_ce, has_gpsr, has_en71, notes, updated_at
           FROM m1_whitelist_stalls WHERE zone_code = ? ORDER BY stall_code ASC LIMIT 100`,
        )
          .bind(zone)
          .all<Record<string, unknown>>()
      : await c.env.DB.prepare(
          `SELECT id, zone_code, zone_label, open_hours, stall_code, category_focus,
                  vip_discount_pct, has_ce, has_gpsr, has_en71, notes, updated_at
           FROM m1_whitelist_stalls ORDER BY open_hours ASC, stall_code ASC LIMIT 100`,
        ).all<Record<string, unknown>>();
    return c.json({ ok: true, count: (res.results || []).length, stalls: res.results || [] });
  });

  // --- M1: Deposit & R2 QC Ledger ---
  router.get("/m1/deposits", async (c) => {
    const res = await c.env.DB.prepare(
      `SELECT id, order_id, customer_phone, expected_pln, deposited_pln, deposit_status,
              qc_r2_key, ocr_variance_pln, notes, updated_at
       FROM m1_deposit_ledger ORDER BY updated_at DESC LIMIT 100`,
    ).all<Record<string, unknown>>();
    return c.json({ ok: true, deposits: res.results || [] });
  });

  router.post("/m1/deposits", async (c) => {
    const b = (await c.req.json().catch(() => ({}))) as {
      orderId?: string;
      customerPhone?: string;
      expectedPln?: number;
      depositedPln?: number;
      qcR2Key?: string;
      ocrVariancePln?: number;
      notes?: string;
    };
    if (!b.orderId?.trim()) return c.json({ ok: false, error: "ORDER_ID_REQUIRED" }, 400);
    const expected = round2(Math.max(0, Number(b.expectedPln) || 0));
    const deposited = round2(Math.max(0, Number(b.depositedPln) || 0));
    const status = deposited >= expected && expected > 0 ? "deposited_100pct" : deposited > 0 ? "partial" : "pending";
    const id = makeId("dep");
    await c.env.DB.prepare(
      `INSERT INTO m1_deposit_ledger
       (id, order_id, customer_phone, expected_pln, deposited_pln, deposit_status, qc_r2_key, ocr_variance_pln, notes, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        id,
        b.orderId.trim(),
        (b.customerPhone || "").slice(0, 40),
        expected,
        deposited,
        status,
        (b.qcR2Key || "").slice(0, 200),
        round2(Number(b.ocrVariancePln) || 0),
        (b.notes || "").slice(0, 500),
        Date.now(),
      )
      .run();
    return c.json({ ok: true, id, depositStatus: status, qcUrl: b.qcR2Key ? `/api/media/${encodeURIComponent(b.qcR2Key)}` : "" });
  });

  // --- M1 -> M2 Flywheel (14-day repeat orders >= 3 buyers) ---
  router.get("/m1/flywheel", async (c) => {
    const sinceMs = Date.now() - 14 * 24 * 60 * 60 * 1000;
    const rows = await c.env.DB.prepare(
      "SELECT customer_phone, parsed_items_json, raw_text, goods_value_pln FROM m1_whatsapp_orders WHERE created_at >= ?",
    )
      .bind(sinceMs)
      .all<{ customer_phone: string; parsed_items_json: string; raw_text: string; goods_value_pln: number }>();
    const counts = new Map<string, { name: string; buyers: Set<string>; totalQty: number }>();
    for (const row of rows.results || []) {
      const buyer = (row.customer_phone || "anon").trim();
      let items: Array<{ name?: string; qty?: number }> = [];
      try {
        items = JSON.parse(row.parsed_items_json || "[]");
      } catch {
        items = [];
      }
      if (!items.length && row.raw_text) items = [{ name: row.raw_text.slice(0, 80), qty: 1 }];
      for (const it of items) {
        const name = String(it?.name || "").trim();
        if (!name) continue;
        const key = name.toLowerCase();
        const cur = counts.get(key) || { name, buyers: new Set<string>(), totalQty: 0 };
        cur.buyers.add(buyer);
        cur.totalQty += Math.max(1, Number(it?.qty) || 1);
        counts.set(key, cur);
      }
    }
    const candidates = Array.from(counts.values())
      .map((x) => ({
        name: x.name,
        repeatBuyers: x.buyers.size,
        totalQty: x.totalQty,
        recommendedForM2: x.buyers.size >= 3,
        badge: x.buyers.size >= 3 ? "🔥 Đề xuất đóng lố M2 (0 PLN phí test)" : "",
      }))
      .sort((a, b) => b.repeatBuyers - a.repeatBuyers || b.totalQty - a.totalQty)
      .slice(0, 30);

    return c.json({ ok: true, windowDays: 14, totalOrdersScanned: (rows.results || []).length, candidates });
  });

  // --- M2: 6 Reference Presets ---
  router.get("/m2/presets", async (c) => {
    const res = await c.env.DB.prepare(
      `SELECT id, name_pl, name_vi, category_mix, units, unit_cost_pln, unit_sale_netto_pln,
              length_cm, width_cm, height_cm, weight_kg, expected_return_pct, warning_tag,
              sort_order
       FROM m2_reference_presets ORDER BY sort_order ASC LIMIT 100`,
    ).all<Record<string, unknown>>();
    return c.json({ ok: true, presets: res.results || [] });
  });

  // --- M2: Parallel Unit Economics + ROAS/CPA + Dual Locker (Paczkomat C & DPD Pickup) ---
  router.post("/m2/unit-comparison", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Parameters<typeof calculateM2Comparison>[0];
    return c.json({ ok: true, comparison: calculateM2Comparison(body) });
  });

  // --- M2: A6 Polish GPSR Thermal Slip + 3 Short-Video Hooks (#AIGC) ---
  router.post("/m2/gpsr-slip", async (c) => {
    const b = (await c.req.json().catch(() => ({}))) as {
      sku?: string;
      productNamePl?: string;
      categoryMix?: M2CategoryMix;
      batchCode?: string;
      manufacturerName?: string;
      manufacturerAddress?: string;
      euResponsiblePerson?: string;
      ceMarked?: boolean;
      en71Certified?: boolean;
      rohsCertified?: boolean;
      safetyWarningsPl?: string;
    };
    const slip = buildA6GpsrSlip({
      sku: b.sku || "SKU-PL",
      productNamePl: b.productNamePl || "",
      batchCode: b.batchCode,
      manufacturerName: b.manufacturerName || "",
      manufacturerAddress: b.manufacturerAddress || "",
      euResponsiblePerson: b.euResponsiblePerson || "",
      ceMarked: Boolean(b.ceMarked),
      en71Certified: Boolean(b.en71Certified),
      rohsCertified: Boolean(b.rohsCertified),
      safetyWarningsPl: b.safetyWarningsPl || "",
    });
    const videoHooks = generateShortVideoHooksPl(b.productNamePl || "", b.categoryMix || "agd_small");
    return c.json({ ok: true, slip, videoHooks });
  });

  // --- M2: Multi-channel Export (Keep original netto price by default; optional admin discount override) ---
  const safeCsvCell = (v: unknown): string => {
    const raw = String(v ?? "");
    const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    return `"${neutralized.replace(/"/g, '""')}"`;
  };

  router.get("/m2/export/allegro-selmo", async (c) => {
    const format = (c.req.query("format") || "json").toLowerCase();
    const rawOverride =
      c.req.query("allegroQty6DiscountPct") ?? c.req.query("allegro_biznes_qty6_discount_pct");
    const parsedOverride = rawOverride !== undefined && rawOverride !== "" ? Number(rawOverride) : 0;
    const discountPct = Number.isFinite(parsedOverride)
      ? Math.min(90, Math.max(0, round2(parsedOverride)))
      : 0;
    const rows = await c.env.DB.prepare(
      `SELECT sku, name_pl, category_mix, units, sale_price_netto_pln, paczkomat_c_ok
       FROM m2_multipack_skus ORDER BY created_at DESC LIMIT 500`,
    ).all<{
      sku: string;
      name_pl: string;
      category_mix: string;
      units: number;
      sale_price_netto_pln: number;
      paczkomat_c_ok: number;
    }>();

    const data = (rows.results || []).map((r) => {
      const priceNettoPln = round2(Number(r.sale_price_netto_pln));
      const qty6PriceNetto =
        discountPct > 0 ? round2(priceNettoPln * (1 - discountPct / 100)) : priceNettoPln;
      return {
        sku: r.sku,
        namePl: r.name_pl,
        category: r.category_mix,
        units: r.units,
        priceNettoPln,
        allegroBiznesQty6DiscountPct: discountPct,
        allegroBiznesQty6PricePln: qty6PriceNetto,
        allegroBiznesQty6PriceNetto: qty6PriceNetto,
        selmoLiveFeePct: 3,
        paczkomatCOk: Boolean(r.paczkomat_c_ok),
      };
    });

    if (format === "csv") {
      const header = "sku,name_pl,category,units,price_netto_pln,allegro_biznes_qty6_discount_pct,allegro_biznes_qty6_price_netto,selmo_live_fee_pct,paczkomat_c_ok";
      const lines = data.map((d) =>
        [
          safeCsvCell(d.sku),
          safeCsvCell(d.namePl),
          safeCsvCell(d.category),
          d.units,
          d.priceNettoPln.toFixed(2),
          d.allegroBiznesQty6DiscountPct,
          d.allegroBiznesQty6PriceNetto.toFixed(2),
          d.selmoLiveFeePct,
          d.paczkomatCOk,
        ].join(","),
      );
      return new Response(`\uFEFF${[header, ...lines].join("\n")}\n`, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="allegro-biznes-selmo-export.csv"',
        },
      });
    }

    return c.json({
      ok: true,
      pricePolicy: "keep_original_netto",
      count: data.length,
      allegroBiznesQty6DiscountPct: discountPct,
      allegroBiznesMinDiscountQty6Pct: discountPct,
      selmoLiveFeePct: 3,
      items: data,
    });
  });

  // --- M2: TikTok Shop Polska CSV Export (Channel A safe, 100% original netto/brutto, Art. 305 filtered) ---
  router.get("/m2/export/tiktok-csv", async (c) => {
    const source = (c.req.query("source") || "auto").toLowerCase();
    const csvCell = safeCsvCell;
    const rows: Array<{
      sku: string;
      namePl: string;
      category: string;
      units: number;
      priceNettoPln: number;
      priceBruttoPln: number;
      paczkomatCOk: boolean;
      lengthCm: number;
      widthCm: number;
      heightCm: number;
      weightKg: number;
    }> = [];

    if (source !== "products") {
      const m2Res = await c.env.DB.prepare(
        `SELECT sku, name_pl, category_mix, units, sale_price_netto_pln,
                length_cm, width_cm, height_cm, weight_kg, paczkomat_c_ok
         FROM m2_multipack_skus ORDER BY created_at DESC LIMIT 500`,
      ).all<{
        sku: string;
        name_pl: string;
        category_mix: string;
        units: number;
        sale_price_netto_pln: number;
        length_cm: number;
        width_cm: number;
        height_cm: number;
        weight_kg: number;
        paczkomat_c_ok: number;
      }>();
      for (const r of m2Res.results || []) {
        const cleanTitle = sanitizeChannelAText(r.name_pl);
        if (!cleanTitle || !isSeoSafeText(`${cleanTitle} ${r.sku}`)) continue;
        const netto = round2(Number(r.sale_price_netto_pln) || 0);
        rows.push({
          sku: r.sku,
          namePl: cleanTitle,
          category: r.category_mix,
          units: Math.max(1, Number(r.units) || 1),
          priceNettoPln: netto,
          priceBruttoPln: calcBruttoPln(netto),
          paczkomatCOk: Boolean(r.paczkomat_c_ok),
          lengthCm: Number(r.length_cm) || 0,
          widthCm: Number(r.width_cm) || 0,
          heightCm: Number(r.height_cm) || 0,
          weightKg: Number(r.weight_kg) || 0,
        });
      }
    }

    if ((source === "products" || (source === "auto" && rows.length === 0))) {
      const prodRes = await c.env.DB.prepare(
        `SELECT sku, name, category, pack_size, pack_price
         FROM products
         WHERE is_published = 1 AND pack_price > 0
           AND category IN ('AGD', 'Zabawki', 'Torebki i Plecaki', 'Akcesoria', 'Prezenty')
         ORDER BY updated_at DESC LIMIT 500`,
      ).all<{
        sku: string;
        name: string;
        category: string;
        pack_size: number;
        pack_price: number;
      }>();
      for (const r of prodRes.results || []) {
        const cleanTitle = sanitizeChannelAText(r.name);
        if (!cleanTitle || !isSeoSafeText(`${cleanTitle} ${r.sku}`)) continue;
        const netto = round2(Number(r.pack_price) || 0);
        rows.push({
          sku: r.sku,
          namePl: cleanTitle,
          category: r.category,
          units: Math.max(1, Number(r.pack_size) || 1),
          priceNettoPln: netto,
          priceBruttoPln: calcBruttoPln(netto),
          paczkomatCOk: true,
          lengthCm: 0,
          widthCm: 0,
          heightCm: 0,
          weightKg: 0,
        });
      }
    }

    const header = [
      "sku",
      "title_pl_channel_a_safe",
      "category",
      "units_per_pack",
      "price_netto_pln_original",
      "price_brutto_pln_vat23",
      "paczkomat_c_ok",
      "length_cm",
      "width_cm",
      "height_cm",
      "weight_kg",
      "channel_target",
      "aigc_label_required",
      "external_links_allowed",
    ].join(",");

    const lines = rows.map((d) =>
      [
        csvCell(d.sku),
        csvCell(d.namePl),
        csvCell(d.category),
        d.units,
        d.priceNettoPln.toFixed(2),
        d.priceBruttoPln.toFixed(2),
        d.paczkomatCOk,
        d.lengthCm,
        d.widthCm,
        d.heightCm,
        d.weightKg,
        "A_tiktok",
        "true_if_ai_video",
        "false",
      ].join(","),
    );

    return new Response(`\uFEFF${[header, ...lines].join("\n")}\n`, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="tiktok-shop-polska-channel-a.csv"',
      },
    });
  });

  // --- M2: TikTok Studio Polish Script Generator (#AIGC + Human-only LIVE rules) ---
  router.post("/m2/tiktok-script", async (c) => {
    const eff = await hydrateEcosystemEnv(c.env);
    const b = (await c.req.json().catch(() => ({}))) as {
      sku?: string;
      title?: string;
      categoryMix?: M2CategoryMix;
      packUnits?: number;
      priceNettoPln?: number;
      mode?: "short_video" | "live_teleprompter";
    };
    const mix: M2CategoryMix =
      b.categoryMix === "bags_accessories" || b.categoryMix === "toys" ? b.categoryMix : "agd_small";
    const cleanTitle = sanitizeChannelAText(b.title || "") || "Produkt hurtowy";
    const units = Math.max(1, Math.floor(Number(b.packUnits) || 1));
    const netto = round2(Math.max(0, Number(b.priceNettoPln) || 0));
    const brutto = calcBruttoPln(netto);
    const mode = b.mode === "live_teleprompter" ? "live_teleprompter" : "short_video";
    const hooksBundle = generateShortVideoHooksPl(cleanTitle, mix);

    let scriptPl = "";
    let modelUsed = "deterministic-template";
    if (eff.GEMINI_API_KEY?.trim() || eff.ANTHROPIC_API_KEY?.trim()) {
      const prompt =
        mode === "live_teleprompter"
          ? `Write a concise Polish LIVE host teleprompter script (45-60s, natural spoken Polish) for TikTok Shop Polska selling "${cleanTitle}" (${units} szt./pakiet${netto > 0 ? `, exact price ${netto.toFixed(2)} PLN netto / ${brutto.toFixed(2)} PLN brutto` : ""}). STRICT RULES: 0 external URLs, 0 phone numbers, 0 WhatsApp/Messenger/QR/flyers, 0 5-star review begs, 0 counterfeit brand names, NO utility knife/box cutter mention. Return plain Polish text only.`
          : `Write a crisp 15-20s Polish TikTok Shop short-video script (Hook + Demo + Value + TikTok Cart CTA) for "${cleanTitle}" (${units} szt./pakiet${netto > 0 ? `, exact price ${netto.toFixed(2)} PLN netto / ${brutto.toFixed(2)} PLN brutto` : ""}). STRICT RULES: 0 external URLs, 0 phone numbers, 0 WhatsApp/Messenger/QR/flyers, 0 5-star review begs, 0 counterfeit brand names, end with #AIGC. Return plain Polish text only.`;
      const ai = await runFastEcosystemAI(
        [{ type: "text", text: prompt }],
        "TikTok Shop Polska Channel A compliant scriptwriter. Strictly zero external contact leaks.",
        { GEMINI_API_KEY: eff.GEMINI_API_KEY, ANTHROPIC_API_KEY: eff.ANTHROPIC_API_KEY, M1_AI_MODEL: DEFAULT_GEMINI_FAST_MODEL },
      );
      if (ai.ok && ai.text.trim()) {
        scriptPl = sanitizeChannelAText(ai.text);
        if (mode === "short_video" && !/#AIGC\b/i.test(scriptPl)) {
          scriptPl = `${scriptPl} #AIGC`.trim();
        }
        modelUsed = ai.model;
      }
    }

    if (!scriptPl) {
      scriptPl =
        mode === "live_teleprompter"
          ? `Cześć! Pokazuję Wam na żywo ${cleanTitle} (${units} szt. w pakiecie). ${netto > 0 ? `Oryginalna cena: ${netto.toFixed(2)} PLN netto (${brutto.toFixed(2)} PLN brutto z VAT 23%). ` : ""}Sprawdźcie wykonanie z bliska — klikajcie koszyk poniżej w TikTok Shop!`
          : `${hooksBundle.hooks[0]}\nPakiet: ${units} szt. ${netto > 0 ? `| ${netto.toFixed(2)} PLN netto (${brutto.toFixed(2)} PLN brutto)` : ""}\nZamów bezpośrednio w koszyku TikTok Shop! #AIGC`;
    }

    return c.json({
      ok: true,
      mode,
      sku: (b.sku || "").trim().toUpperCase(),
      title: cleanTitle,
      pricePolicy: "keep_original_netto_and_brutto",
      modelUsed,
      aigcLabelRequired: mode === "short_video",
      aigcReminder: hooksBundle.aigcReminder,
      liveRules: hooksBundle.liveReminder,
      hooks: hooksBundle.hooks,
      scriptPl,
    });
  });

  return router;
}

const TIKTOK_PIXEL_ID_RE = /^[A-Z0-9]{10,32}$/i;

export function createChannelBTiktokPixelRouter<T extends { Bindings: EcosystemExpertEnv }>() {
  const router = new Hono<T>();

  router.get("/tiktok-pixel", async (c) => {
    const resolved = await resolveVaultIntoRecord(
      c.env.DB,
      c.env.VAULT_MASTER_KEY,
      c.env as unknown as Record<string, unknown>,
    );
    const raw = String(resolved.TIKTOK_PIXEL_ID || "").trim();
    const valid = TIKTOK_PIXEL_ID_RE.test(raw);
    return c.json(
      {
        ok: true,
        channel: "B_web_mixhurtwolka",
        enabled: valid,
        pixelId: valid ? raw : "",
      },
      200,
      {
        "Cache-Control": "public, max-age=300, s-maxage=300",
        "X-Content-Type-Options": "nosniff",
      },
    );
  });

  return router;
}
