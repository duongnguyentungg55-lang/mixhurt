// worker/ecosystemRoutes.ts — Hono routers for Mix Hurt Wolka AI Ecosystem 2026-2027.
//
// Mount points in worker/index.ts:
//   app.route("/api/webhooks/whatsapp", createWhatsappWebhookRouter())
//   app.route("/api/compliance", createPublicComplianceRouter())
//   app.route("/api/admin", createEcosystemAdminRouter(adminGuard))

import { Hono, type MiddlewareHandler } from "hono";
import { bytesToBase64 } from "./image-watermark";
import { safeBatch } from "./lib/d1-guard";
import { constantTimeEquals } from "./security";
import { resolveVaultIntoRecord } from "./vault";
import {
  type AiProviderEnv,
  type CarrierType,
  DEFAULT_GEMINI_FAST_MODEL,
  DEFAULT_MISTRAL_OCR_MODEL,
  type M1FeeMode,
  M2_INPOST_PENALTY_PLN,
  M2_PACZKOMAT_C_LIMITS,
  M2_TARGET_MIX,
  type M2CategoryMix,
  type OmsTarget,
  type SupportedLang,
  type WebhookTarget,
  calculateM1Quote,
  calculateM2UnitEconomics,
  dispatchEcosystemWebhook,
  evaluateThreeLayerFirewallWithVision,
  generateMultipackTiers,
  isBannedOmsUrl,
  parseM1OrderWithAI,
  round2,
  runMistralOcrReceipt,
  signHmacSha256Hex,
} from "./ecosystem2027";

export interface EcosystemEnv extends Env, Omit<AiProviderEnv, "GEMINI_API_KEY"> {
  VAULT_MASTER_KEY?: string;
  FURGONETKA_API_KEY?: string;
  WHATSAPP_VERIFY_TOKEN?: string;
  WHATSAPP_APP_SECRET?: string;
  WHATSAPP_ACCESS_TOKEN?: string;
  WHATSAPP_PHONE_NUMBER_ID?: string;
  N8N_WEBHOOK_URL?: string;
  N8N_WEBHOOK_SECRET?: string;
  EASYITEM_WEBHOOK_URL?: string;
  EASYITEM_API_KEY?: string;
  SELLASIST_WEBHOOK_URL?: string;
  SELLASIST_API_KEY?: string;
  OMS_WEBHOOK_SECRET?: string;
  TIKTOK_PIXEL_ID?: string;
}

async function withVault<T extends EcosystemEnv>(env: T): Promise<T> {
  const v = await resolveVaultIntoRecord(
    env.DB,
    env.VAULT_MASTER_KEY,
    env as unknown as Record<string, unknown>,
  );
  return {
    ...env,
    MISTRAL_API_KEY: v.MISTRAL_API_KEY || env.MISTRAL_API_KEY,
    ANTHROPIC_API_KEY: v.ANTHROPIC_API_KEY || env.ANTHROPIC_API_KEY,
    WHATSAPP_ACCESS_TOKEN: v.WHATSAPP_ACCESS_TOKEN || env.WHATSAPP_ACCESS_TOKEN,
    WHATSAPP_APP_SECRET: v.WHATSAPP_APP_SECRET || env.WHATSAPP_APP_SECRET,
    WHATSAPP_PHONE_NUMBER_ID: v.WHATSAPP_PHONE_NUMBER_ID || env.WHATSAPP_PHONE_NUMBER_ID,
    N8N_WEBHOOK_URL: v.N8N_WEBHOOK_URL || env.N8N_WEBHOOK_URL,
    FURGONETKA_API_KEY: v.FURGONETKA_API_KEY || env.FURGONETKA_API_KEY,
    EASYITEM_API_KEY: v.EASYITEM_API_KEY || env.EASYITEM_API_KEY,
    EASYITEM_WEBHOOK_URL: v.EASYITEM_WEBHOOK_URL || env.EASYITEM_WEBHOOK_URL,
    SELLASIST_API_KEY: v.SELLASIST_API_KEY || env.SELLASIST_API_KEY,
    SELLASIST_WEBHOOK_URL: v.SELLASIST_WEBHOOK_URL || env.SELLASIST_WEBHOOK_URL,
    TIKTOK_PIXEL_ID: v.TIKTOK_PIXEL_ID || env.TIKTOK_PIXEL_ID,
  };
}

function makeId(prefix: string): string {
  const rand = new Uint8Array(6);
  crypto.getRandomValues(rand);
  const hex = Array.from(rand).map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${prefix}_${Date.now().toString(36)}_${hex}`;
}

async function logWebhook(
  db: D1Database,
  target: WebhookTarget,
  eventType: string,
  endpointUrl: string,
  payload: Record<string, unknown>,
  res: { ok: boolean; httpStatus: number | null; error: string },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO ecosystem_webhooks_log
       (id, target, event_type, endpoint_url, payload_json, http_status, ok, error, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      makeId("whk"),
      target,
      eventType,
      endpointUrl.slice(0, 300),
      JSON.stringify(payload).slice(0, 8000),
      res.httpStatus,
      res.ok ? 1 : 0,
      res.error.slice(0, 300),
      Date.now(),
    )
    .run();
}

async function dispatchAndLog(
  env: EcosystemEnv,
  target: WebhookTarget,
  eventType: string,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; skipped?: boolean; httpStatus: number | null; error: string }> {
  const eff = await withVault(env);
  const urlMap: Record<WebhookTarget, string | undefined> = {
    n8n: eff.N8N_WEBHOOK_URL,
    easyitem: eff.EASYITEM_WEBHOOK_URL,
    sellasist: eff.SELLASIST_WEBHOOK_URL,
  };
  const secretMap: Record<WebhookTarget, string | undefined> = {
    n8n: eff.N8N_WEBHOOK_SECRET,
    easyitem: eff.OMS_WEBHOOK_SECRET || eff.EASYITEM_API_KEY,
    sellasist: eff.OMS_WEBHOOK_SECRET || eff.SELLASIST_API_KEY,
  };
  const url = (urlMap[target] || "").trim();
  if (!url) return { ok: false, skipped: true, httpStatus: null, error: "NOT_CONFIGURED" };
  const result = await dispatchEcosystemWebhook({
    target,
    endpointUrl: url,
    eventType,
    payload,
    signingSecret: secretMap[target],
  });
  await logWebhook(env.DB, target, eventType, url, payload, result).catch(() => {});
  return result;
}

async function fetchWhatsappAudioBase64(
  mediaId: string,
  accessToken: string,
): Promise<{ base64: string; mimeType: string } | null> {
  if (!mediaId || !accessToken) return null;
  try {
    const metaRes = await fetch(`https://graph.facebook.com/v22.0/${encodeURIComponent(mediaId)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!metaRes.ok) return null;
    const meta = (await metaRes.json()) as { url?: string; mime_type?: string };
    if (!meta.url) return null;
    const binRes = await fetch(meta.url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!binRes.ok) return null;
    const buf = new Uint8Array(await binRes.arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > 2 * 1024 * 1024) return null;
    return { base64: bytesToBase64(buf), mimeType: meta.mime_type || "audio/ogg" };
  } catch {
    return null;
  }
}

async function sendWhatsappReply(
  env: EcosystemEnv,
  toPhone: string,
  text: string,
): Promise<boolean> {
  if (!env.WHATSAPP_ACCESS_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID || !toPhone) return false;
  try {
    const res = await fetch(
      `https://graph.facebook.com/v22.0/${encodeURIComponent(env.WHATSAPP_PHONE_NUMBER_ID)}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: toPhone,
          type: "text",
          text: { body: text.slice(0, 4000) },
        }),
      },
    );
    return res.ok;
  } catch {
    return false;
  }
}

// ============================================================================
// 1. Public WhatsApp Meta Cloud API Webhook (`/api/webhooks/whatsapp`)
// ============================================================================

export function createWhatsappWebhookRouter<T extends { Bindings: EcosystemEnv }>() {
  const router = new Hono<T>();

  router.get("/", async (c) => {
    const mode = c.req.query("hub.mode");
    const token = c.req.query("hub.verify_token") || "";
    const challenge = c.req.query("hub.challenge") || "";
    const expected = (c.env.WHATSAPP_VERIFY_TOKEN || "").trim();
    if (!expected) return c.text("WHATSAPP_VERIFY_TOKEN not configured", 503);
    if (mode === "subscribe" && (await constantTimeEquals(token, expected))) {
      return c.text(challenge, 200);
    }
    return c.text("Forbidden", 403);
  });

  router.post("/", async (c) => {
    const eff = await withVault(c.env);
    const rawBody = await c.req.text();
    const appSecret = (eff.WHATSAPP_APP_SECRET || "").trim();
    if (appSecret) {
      const sigHeader = c.req.header("X-Hub-Signature-256") || "";
      const expectedSig = `sha256=${await signHmacSha256Hex(appSecret, rawBody)}`;
      if (!(await constantTimeEquals(sigHeader, expectedSig))) {
        return c.json({ ok: false, error: "INVALID_SIGNATURE" }, 401);
      }
    } else if (eff.ENVIRONMENT === "production") {
      return c.json({ ok: false, error: "WHATSAPP_APP_SECRET_REQUIRED" }, 503);
    }

    let payload: {
      entry?: Array<{
        changes?: Array<{
          value?: {
            contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
            messages?: Array<{
              id?: string;
              from?: string;
              type?: string;
              text?: { body?: string };
              audio?: { id?: string; mime_type?: string };
            }>;
          };
        }>;
      }>;
    };
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return c.json({ ok: false, error: "INVALID_JSON" }, 400);
    }

    const processed: Array<{ id: string; waMessageId: string; totalQuotePln: number; language: string }> = [];

    for (const entry of payload.entry || []) {
      for (const change of entry.changes || []) {
        const value = change.value;
        const contactName = value?.contacts?.[0]?.profile?.name || "";
        for (const msg of value?.messages || []) {
          const waId = (msg.id || "").trim();
          const from = (msg.from || "").trim();
          if (!waId || !from) continue;

          const existing = await c.env.DB.prepare(
            "SELECT id FROM m1_whatsapp_orders WHERE wa_message_id = ?",
          )
            .bind(waId)
            .first<{ id: string }>();
          if (existing) continue;

          const rawText = msg.type === "text" ? (msg.text?.body || "").trim() : "";
          const audioId = msg.type === "audio" ? (msg.audio?.id || "").trim() : "";
          const audio = audioId && eff.WHATSAPP_ACCESS_TOKEN
            ? await fetchWhatsappAudioBase64(audioId, eff.WHATSAPP_ACCESS_TOKEN)
            : null;

          const parsed = await parseM1OrderWithAI(
            {
              text: rawText,
              audioBase64: audio?.base64,
              audioMimeType: audio?.mimeType,
            },
            eff,
          );
          const quote = calculateM1Quote({
            goodsValuePln: parsed.estimatedGoodsPln,
            weightKg: parsed.estimatedWeightKg,
            parcelCount: 1,
            isInternational: parsed.isInternational,
            carrier: "inpost",
            language: parsed.language,
          });

          const id = makeId("m1wa");
          const now = Date.now();
          await c.env.DB.prepare(
            `INSERT INTO m1_whatsapp_orders
             (id, wa_message_id, customer_phone, customer_name, language, raw_text, audio_media_id, transcript,
              parsed_items_json, goods_value_pln, commission_pln, packing_fee_pln, total_quote_pln,
              weight_kg, parcel_count, is_international, cmr_cap_pln, cargo_insurance_required,
              cargo_insurance_pln, carrier, inpost_free_pickup, quote_reply_text, ai_model_used,
              status, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
            .bind(
              id,
              waId,
              from,
              contactName.slice(0, 120),
              quote.language,
              rawText.slice(0, 2000),
              audioId,
              parsed.transcript.slice(0, 2000),
              JSON.stringify(parsed.items),
              quote.goodsValuePln,
              quote.commissionPln,
              quote.packingFeePln,
              quote.totalQuotePln,
              quote.weightKg,
              quote.parcelCount,
              quote.isInternational ? 1 : 0,
              quote.cmrCapPln,
              quote.cargoInsuranceRequired ? 1 : 0,
              quote.cargoInsurancePln,
              quote.carrier,
              quote.inpostFreePickup ? 1 : 0,
              quote.replyText,
              parsed.aiModelUsed,
              "quoted",
              now,
              now,
            )
            .run();

          c.executionCtx.waitUntil(
            (async () => {
              await sendWhatsappReply(eff, from, quote.replyText);
              const wh = await dispatchAndLog(eff, "n8n", "m1.whatsapp.quoted", {
                id,
                waMessageId: waId,
                customerPhone: from,
                language: quote.language,
                totalQuotePln: quote.totalQuotePln,
                cargoInsuranceRequired: quote.cargoInsuranceRequired,
              });
              if (wh.ok) {
                await c.env.DB.prepare(
                  "UPDATE m1_whatsapp_orders SET n8n_synced_at = ? WHERE id = ?",
                )
                  .bind(Date.now(), id)
                  .run();
              }
            })(),
          );

          processed.push({
            id,
            waMessageId: waId,
            totalQuotePln: quote.totalQuotePln,
            language: quote.language,
          });
        }
      }
    }

    return c.json({ ok: true, processedCount: processed.length, processed });
  });

  return router;
}

// ============================================================================
// 2. Public Polish GPSR Compliance Endpoint (`/api/compliance/gpsr/:sku`)
// ============================================================================

export function createPublicComplianceRouter<T extends { Bindings: EcosystemEnv }>() {
  const router = new Hono<T>();

  router.get("/gpsr/:sku", async (c) => {
    const sku = (c.req.param("sku") || "").trim().toUpperCase();
    if (!sku) return c.json({ ok: false, error: "INVALID_SKU" }, 400);
    const row = await c.env.DB.prepare(
      `SELECT sku, category_mix, manufacturer_name, manufacturer_address, manufacturer_email,
              eu_responsible_person, ce_marked, en71_certified, rohs_certified,
              safety_warnings_pl, vision_scan_status, channel_a_allowed, updated_at
       FROM product_compliance_gpsr WHERE UPPER(sku) = ?`,
    )
      .bind(sku)
      .first<Record<string, unknown>>();
    if (!row) {
      return c.json({ ok: true, sku, configured: false, gpsr: null }, 200);
    }
    return c.json({
      ok: true,
      sku: row.sku,
      configured: true,
      gpsr: {
        categoryMix: row.category_mix,
        manufacturerName: row.manufacturer_name,
        manufacturerAddress: row.manufacturer_address,
        manufacturerEmail: row.manufacturer_email,
        euResponsiblePerson: row.eu_responsible_person,
        ceMarked: Boolean(row.ce_marked),
        en71Certified: Boolean(row.en71_certified),
        rohsCertified: Boolean(row.rohs_certified),
        safetyWarningsPl: row.safety_warnings_pl,
        visionScanStatus: row.vision_scan_status,
        channelAAllowed: Boolean(row.channel_a_allowed),
        updatedAt: row.updated_at,
      },
    });
  });

  return router;
}

// ============================================================================
// 3. Admin Ecosystem Router (`/api/admin/m1/*`, `/api/admin/m2/*`, `/api/admin/ecosystem/*`)
// ============================================================================

export function createEcosystemAdminRouter<T extends { Bindings: EcosystemEnv }>(
  guard: MiddlewareHandler<T>,
) {
  const router = new Hono<T>();
  router.use("/m1/*", guard);
  router.use("/m2/*", guard);
  router.use("/ecosystem/*", guard);

  // --- Health / Readiness (booleans only, never secret values) ---
  router.get("/ecosystem/health", async (c) => {
    const e = c.env;
    return c.json({
      ok: true,
      models: {
        fastAi: e.M1_AI_MODEL || DEFAULT_GEMINI_FAST_MODEL,
        claudeFallback: "claude-haiku-5-5",
        ocr: e.MISTRAL_OCR_MODEL || DEFAULT_MISTRAL_OCR_MODEL,
      },
      integrations: {
        geminiApiKey: Boolean(e.GEMINI_API_KEY),
        anthropicApiKey: Boolean(e.ANTHROPIC_API_KEY),
        mistralApiKey: Boolean(e.MISTRAL_API_KEY),
        whatsappVerifyToken: Boolean(e.WHATSAPP_VERIFY_TOKEN),
        whatsappAppSecret: Boolean(e.WHATSAPP_APP_SECRET),
        whatsappAccessToken: Boolean(e.WHATSAPP_ACCESS_TOKEN),
        n8nWebhookUrl: Boolean(e.N8N_WEBHOOK_URL),
        easyitemWebhookUrl: Boolean(e.EASYITEM_WEBHOOK_URL),
        sellasistWebhookUrl: Boolean(e.SELLASIST_WEBHOOK_URL),
        mediaBucketBound: Boolean(e.MEDIA_BUCKET),
      },
      limits: {
        m1CommissionPct: 5,
        m1PackingFeePln: 60,
        m1CmrCapPlnPerKg: 45.95,
        m1InpostFreePickupMin: 5,
        m2PaymentReservePct: 1.02,
        m2PaczkomatC: M2_PACZKOMAT_C_LIMITS,
        m2InpostPenaltyPln: M2_INPOST_PENALTY_PLN,
        m2TargetMix: M2_TARGET_MIX,
      },
    });
  });

  // --- M1: WhatsApp AI Orders ---
  router.get("/m1/orders", async (c) => {
    const limit = Math.min(200, Math.max(1, Number(c.req.query("limit") || 50)));
    const rows = await c.env.DB.prepare(
      `SELECT id, wa_message_id, customer_phone, customer_name, language, parsed_items_json,
              goods_value_pln, commission_pln, packing_fee_pln, total_quote_pln, weight_kg,
              parcel_count, is_international, cmr_cap_pln, cargo_insurance_required,
              cargo_insurance_pln, carrier, inpost_free_pickup, quote_reply_text, status,
              batch_id, n8n_synced_at, created_at, updated_at
       FROM m1_whatsapp_orders ORDER BY created_at DESC LIMIT ?`,
    )
      .bind(limit)
      .all<Record<string, unknown>>();
    const stats = await c.env.DB.prepare(
      `SELECT COUNT(*) AS totalOrders,
              COALESCE(SUM(goods_value_pln), 0) AS totalGmvPln,
              COALESCE(SUM(commission_pln + packing_fee_pln), 0) AS totalServiceFeePln,
              SUM(CASE WHEN cargo_insurance_required = 1 THEN 1 ELSE 0 END) AS cargoRequiredCount,
              SUM(CASE WHEN inpost_free_pickup = 1 THEN 1 ELSE 0 END) AS freePickupCount
       FROM m1_whatsapp_orders`,
    ).first<Record<string, unknown>>();
    return c.json({ ok: true, stats: stats || {}, orders: rows.results || [] });
  });

  router.post("/m1/quote", async (c) => {
    const eff = await withVault(c.env);
    const body = (await c.req.json().catch(() => ({}))) as {
      customerPhone?: string;
      customerName?: string;
      text?: string;
      audioBase64?: string;
      audioMimeType?: string;
      goodsValuePln?: number;
      weightKg?: number;
      parcelCount?: number;
      isInternational?: boolean;
      carrier?: CarrierType;
      language?: SupportedLang;
      feeMode?: M1FeeMode;
      cargoOpenCoverEnabled?: boolean;
      save?: boolean;
    };

    const parsed =
      body.text || body.audioBase64
        ? await parseM1OrderWithAI(
            {
              text: body.text,
              audioBase64: body.audioBase64,
              audioMimeType: body.audioMimeType,
              fallbackGoodsPln: body.goodsValuePln,
              fallbackWeightKg: body.weightKg,
              isInternational: body.isInternational,
            },
            eff,
          )
        : null;

    const quote = calculateM1Quote({
      goodsValuePln: Number(body.goodsValuePln ?? parsed?.estimatedGoodsPln ?? 0),
      weightKg: Number(body.weightKg ?? parsed?.estimatedWeightKg ?? 1),
      parcelCount: Number(body.parcelCount ?? 1),
      isInternational: Boolean(body.isInternational ?? parsed?.isInternational ?? false),
      carrier: body.carrier || "inpost",
      language: body.language || parsed?.language || "pl",
      feeMode: body.feeMode,
      cargoOpenCoverEnabled: body.cargoOpenCoverEnabled,
    });

    let id: string | null = null;
    if (body.save) {
      id = makeId("m1q");
      const now = Date.now();
      await c.env.DB.prepare(
        `INSERT INTO m1_whatsapp_orders
         (id, wa_message_id, customer_phone, customer_name, language, raw_text, audio_media_id, transcript,
          parsed_items_json, goods_value_pln, commission_pln, packing_fee_pln, total_quote_pln,
          weight_kg, parcel_count, is_international, cmr_cap_pln, cargo_insurance_required,
          cargo_insurance_pln, carrier, inpost_free_pickup, quote_reply_text, ai_model_used,
          status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          id,
          null,
          (body.customerPhone || "manual").slice(0, 40),
          (body.customerName || "").slice(0, 120),
          quote.language,
          (body.text || "").slice(0, 2000),
          "",
          (parsed?.transcript || body.text || "").slice(0, 2000),
          JSON.stringify(parsed?.items || []),
          quote.goodsValuePln,
          quote.commissionPln,
          quote.packingFeePln,
          quote.totalQuotePln,
          quote.weightKg,
          quote.parcelCount,
          quote.isInternational ? 1 : 0,
          quote.cmrCapPln,
          quote.cargoInsuranceRequired ? 1 : 0,
          quote.cargoInsurancePln,
          quote.carrier,
          quote.inpostFreePickup ? 1 : 0,
          quote.replyText,
          parsed?.aiModelUsed || "calculator",
          "quoted",
          now,
          now,
        )
        .run();
    }

    return c.json({ ok: true, id, parsed, quote });
  });

  // --- M1: Mistral OCR 4.1 Receipt & Ledger Reconciliation ---
  router.get("/m1/ocr", async (c) => {
    const rows = await c.env.DB.prepare(
      `SELECT id, source_order_id, supplier_code, image_key, ocr_model, confidence_avg,
              extracted_total_pln, ledger_expected_pln, variance_pln, reconcile_status,
              notes, created_at
       FROM m1_ocr_receipts ORDER BY created_at DESC LIMIT 50`,
    ).all<Record<string, unknown>>();
    return c.json({ ok: true, receipts: rows.results || [] });
  });

  router.post("/m1/ocr", async (c) => {
    const eff = await withVault(c.env);
    const body = (await c.req.json().catch(() => ({}))) as {
      sourceOrderId?: string;
      supplierCode?: string;
      imageUrl?: string;
      imageBase64?: string;
      imageMimeType?: string;
      ledgerExpectedPln?: number;
      rawMarkdownOverride?: string;
      notes?: string;
    };

    const ocr = await runMistralOcrReceipt(
      {
        imageUrl: body.imageUrl,
        imageBase64: body.imageBase64,
        imageMimeType: body.imageMimeType,
        ledgerExpectedPln: body.ledgerExpectedPln,
        rawMarkdownOverride: body.rawMarkdownOverride,
      },
      eff,
    );

    const id = makeId("ocr");
    await c.env.DB.prepare(
      `INSERT INTO m1_ocr_receipts
       (id, source_order_id, supplier_code, image_key, ocr_model, raw_markdown, blocks_json,
        confidence_avg, extracted_total_pln, ledger_expected_pln, variance_pln, reconcile_status,
        notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        id,
        body.sourceOrderId || null,
        (body.supplierCode || "").slice(0, 40),
        (body.imageUrl || "").slice(0, 300),
        ocr.model,
        ocr.rawMarkdown.slice(0, 20000),
        JSON.stringify(ocr.blocks).slice(0, 15000),
        ocr.confidenceAvg,
        ocr.extractedTotalPln,
        body.ledgerExpectedPln !== undefined ? round2(Number(body.ledgerExpectedPln)) : null,
        ocr.variancePln,
        ocr.reconcileStatus,
        (body.notes || "").slice(0, 500),
        Date.now(),
      )
      .run();

    if (ocr.reconcileStatus === "mismatch") {
      c.executionCtx.waitUntil(
        dispatchAndLog(c.env, "n8n", "m1.ocr.mismatch", {
          receiptId: id,
          sourceOrderId: body.sourceOrderId || null,
          extractedTotalPln: ocr.extractedTotalPln,
          ledgerExpectedPln: body.ledgerExpectedPln ?? null,
          variancePln: ocr.variancePln,
        }),
      );
    }

    return c.json({ ok: ocr.ok, id, ocr }, ocr.ok ? 200 : 502);
  });

  // --- M1: Shipment Consolidation Batches (Furgonetka / Apaczka / InPost >=5 free pickup) ---
  router.get("/m1/batches", async (c) => {
    const rows = await c.env.DB.prepare(
      `SELECT id, carrier, parcel_count, free_pickup_eligible, total_weight_kg,
              total_goods_pln, cargo_insurance_pln, order_ids_json, pickup_requested_at,
              external_ref, status, created_at, updated_at
       FROM m1_shipment_batches ORDER BY created_at DESC LIMIT 30`,
    ).all<Record<string, unknown>>();
    return c.json({ ok: true, batches: rows.results || [] });
  });

  router.post("/m1/batches", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      carrier?: CarrierType;
      orderIds?: string[];
      parcelCount?: number;
      totalWeightKg?: number;
      totalGoodsPln?: number;
      isInternational?: boolean;
      dispatchToN8n?: boolean;
    };
    const carrier: CarrierType =
      body.carrier === "furgonetka" || body.carrier === "apaczka" || body.carrier === "inpost"
        ? body.carrier
        : "inpost";
    const orderIds = Array.isArray(body.orderIds) ? body.orderIds.slice(0, 100) : [];
    const parcelCount = Math.max(1, Math.floor(Number(body.parcelCount) || orderIds.length || 1));
    const totalWeightKg = round2(Math.max(0, Number(body.totalWeightKg) || 0));
    const totalGoodsPln = round2(Math.max(0, Number(body.totalGoodsPln) || 0));
    const quote = calculateM1Quote({
      goodsValuePln: totalGoodsPln,
      weightKg: totalWeightKg,
      parcelCount,
      isInternational: Boolean(body.isInternational),
      carrier,
    });

    const id = makeId("bat");
    const now = Date.now();
    await c.env.DB.prepare(
      `INSERT INTO m1_shipment_batches
       (id, carrier, parcel_count, free_pickup_eligible, total_weight_kg, total_goods_pln,
        cargo_insurance_pln, order_ids_json, pickup_requested_at, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        id,
        carrier,
        parcelCount,
        quote.inpostFreePickup ? 1 : 0,
        totalWeightKg,
        totalGoodsPln,
        quote.cargoInsurancePln,
        JSON.stringify(orderIds),
        quote.inpostFreePickup ? now : null,
        quote.inpostFreePickup ? "pickup_ready" : "draft",
        now,
        now,
      )
      .run();

    let webhook: unknown = null;
    if (body.dispatchToN8n) {
      webhook = await dispatchAndLog(c.env, "n8n", "m1.batch.created", {
        batchId: id,
        carrier,
        parcelCount,
        freePickupEligible: quote.inpostFreePickup,
        totalWeightKg,
        totalGoodsPln,
        cargoInsurancePln: quote.cargoInsurancePln,
        orderIds,
      });
    }

    return c.json({
      ok: true,
      id,
      carrier,
      parcelCount,
      freePickupEligible: quote.inpostFreePickup,
      cargoInsuranceRequired: quote.cargoInsuranceRequired,
      cargoInsurancePln: quote.cargoInsurancePln,
      cmrCapPln: quote.cmrCapPln,
      webhook,
    });
  });

  // --- M2: Overview & Category Mix (40% AGD / 35% Bags / 25% Toys) ---
  router.get("/m2/overview", async (c) => {
    const skus = await c.env.DB.prepare(
      `SELECT id, parent_product_id, parent_sku, tier, sku, name_pl, category_mix, units,
              cost_per_unit_pln, sale_price_netto_pln, packaging_cost_pln, shipping_cost_pln,
              platform_fee_pct, payment_reserve_pct, is_promo_2pct, net_profit_pln, margin_pct,
              length_cm, width_cm, height_cm, weight_kg, paczkomat_c_ok,
              inpost_penalty_risk_pln, compliance_status, channel_target, oms_target,
              created_at, updated_at
       FROM m2_multipack_skus ORDER BY created_at DESC LIMIT 100`,
    ).all<Record<string, unknown>>();
    const mixRows = await c.env.DB.prepare(
      `SELECT category_mix, COUNT(*) AS cnt,
              SUM(CASE WHEN paczkomat_c_ok = 0 THEN 1 ELSE 0 END) AS oversizeCount
       FROM m2_multipack_skus GROUP BY category_mix`,
    ).all<{ category_mix: string; cnt: number; oversizeCount: number }>();
    const total = (mixRows.results || []).reduce((s, r) => s + Number(r.cnt || 0), 0);
    const mix = (Object.keys(M2_TARGET_MIX) as M2CategoryMix[]).map((key) => {
      const found = (mixRows.results || []).find((r) => r.category_mix === key);
      const count = Number(found?.cnt || 0);
      return {
        key,
        label: M2_TARGET_MIX[key].label,
        targetPct: M2_TARGET_MIX[key].sharePct,
        actualPct: total > 0 ? round2((count / total) * 100) : 0,
        count,
        oversizeCount: Number(found?.oversizeCount || 0),
      };
    });
    const auditCnt = await c.env.DB.prepare(
      "SELECT COUNT(*) AS blockedCount FROM compliance_audit_events WHERE action = 'blocked'",
    ).first<{ blockedCount: number }>();
    return c.json({
      ok: true,
      totalSkus: total,
      blockedEvents: Number(auditCnt?.blockedCount || 0),
      mix,
      skus: skus.results || [],
    });
  });

  router.post("/m2/multipack/calculate", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Parameters<typeof calculateM2UnitEconomics>[0];
    const result = calculateM2UnitEconomics(body);
    return c.json({ ok: true, result });
  });

  router.post("/m2/multipack", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      parentProductId?: string;
      parentSku?: string;
      baseNamePl?: string;
      categoryMix?: M2CategoryMix;
      costPerUnitPln?: number;
      anchorUnitPriceNettoPln?: number;
      packUnits?: number;
      cartonUnits?: number;
      packDiscountPct?: number;
      cartonDiscountPct?: number;
      unitWeightKg?: number;
      lengthCm?: number;
      widthCm?: number;
      heightCm?: number;
      isPromo2Pct?: boolean;
      omsTarget?: OmsTarget;
    };

    if (!body.parentSku?.trim() || !body.baseNamePl?.trim()) {
      return c.json({ ok: false, error: "PARENT_SKU_AND_NAME_REQUIRED" }, 400);
    }

    const tiers = generateMultipackTiers({
      parentSku: body.parentSku,
      baseNamePl: body.baseNamePl,
      categoryMix: body.categoryMix || "agd_small",
      costPerUnitPln: Number(body.costPerUnitPln || 0),
      anchorUnitPriceNettoPln: Number(body.anchorUnitPriceNettoPln || 0),
      packUnits: body.packUnits,
      cartonUnits: body.cartonUnits,
      packDiscountPct: body.packDiscountPct,
      cartonDiscountPct: body.cartonDiscountPct,
      unitWeightKg: Number(body.unitWeightKg || 0.5),
      lengthCm: Number(body.lengthCm || 30),
      widthCm: Number(body.widthCm || 25),
      heightCm: Number(body.heightCm || 15),
      isPromo2Pct: body.isPromo2Pct,
    });

    if (tiers[0].economics.fashionBlocked) {
      await c.env.DB.prepare(
        `INSERT INTO compliance_audit_events (id, layer, channel, sku, action, reasons_json, actor, created_at)
         VALUES (?, 'layer3_channel_a', 'A_tiktok', ?, 'blocked', ?, 'admin', ?)`,
      )
        .bind(makeId("aud"), body.parentSku, JSON.stringify(["BLOCKED_MULTISIZE_FASHION"]), Date.now())
        .run();
      return c.json(
        { ok: false, error: "BLOCKED_MULTISIZE_FASHION", message: "Multi-size fashion is blocked on TikTok Shop Polska (high return rate)." },
        422,
      );
    }

    const omsTarget: OmsTarget = body.omsTarget === "sellasist" ? "sellasist" : "easyitem";
    const now = Date.now();
    const stmts = tiers.map((t) =>
      c.env.DB.prepare(
        `INSERT INTO m2_multipack_skus
         (id, parent_product_id, parent_sku, tier, sku, name_pl, category_mix, units,
          cost_per_unit_pln, sale_price_netto_pln, packaging_cost_pln, shipping_cost_pln,
          platform_fee_pct, payment_reserve_pct, is_promo_2pct, net_profit_pln, margin_pct,
          length_cm, width_cm, height_cm, weight_kg, paczkomat_c_ok, inpost_penalty_risk_pln,
          compliance_status, channel_target, oms_target, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'A_tiktok', ?, ?, ?)
         ON CONFLICT(sku) DO UPDATE SET
           name_pl = excluded.name_pl,
           sale_price_netto_pln = excluded.sale_price_netto_pln,
           platform_fee_pct = excluded.platform_fee_pct,
           net_profit_pln = excluded.net_profit_pln,
           margin_pct = excluded.margin_pct,
           weight_kg = excluded.weight_kg,
           paczkomat_c_ok = excluded.paczkomat_c_ok,
           inpost_penalty_risk_pln = excluded.inpost_penalty_risk_pln,
           oms_target = excluded.oms_target,
           updated_at = excluded.updated_at`,
      ).bind(
        makeId("mpk"),
        body.parentProductId || "",
        body.parentSku!.trim().toUpperCase(),
        t.tier,
        t.sku,
        t.namePl,
        t.economics.categoryMix,
        t.units,
        Number(body.costPerUnitPln || 0),
        t.economics.salePriceNettoPln,
        t.economics.packagingCostPln,
        t.economics.shippingCostPln,
        t.economics.platformFeePct,
        t.economics.paymentReservePct,
        body.isPromo2Pct ? 1 : 0,
        t.economics.netProfitPln,
        t.economics.marginPct,
        t.lengthCm,
        t.widthCm,
        t.heightCm,
        t.weightKg,
        t.economics.paczkomatC.ok ? 1 : 0,
        t.economics.paczkomatC.penaltyRiskPln,
        t.economics.paczkomatC.ok ? "dimension_ok" : "blocked_oversize",
        omsTarget,
        now,
        now,
      ),
    );
    await safeBatch(c.env.DB, stmts);
    return c.json({ ok: true, parentSku: body.parentSku.trim().toUpperCase(), omsTarget, tiers });
  });

  // --- 3-Layer Legal Firewall & GPSR/CE/EN 71/RoHS ---
  router.post("/m2/compliance/scan", async (c) => {
    const eff = await withVault(c.env);
    const body = (await c.req.json().catch(() => ({}))) as {
      sku?: string;
      channel?: "A_tiktok" | "B_web_fb_selmo_allegro";
      title?: string;
      description?: string;
      scriptOrCaption?: string;
      isShortVideo?: boolean;
      hasAigcLabel?: boolean;
      isLiveStream?: boolean;
      liveUsesHumanOnly?: boolean;
      liveUsesAiVoice?: boolean;
      liveUsesUtilityKnife?: boolean;
      boxContainsQrOrFlyer?: boolean;
      imageBase64?: string;
      imageMimeType?: string;
      gpsr?: {
        categoryMix?: M2CategoryMix;
        manufacturerName?: string;
        manufacturerAddress?: string;
        manufacturerEmail?: string;
        euResponsiblePerson?: string;
        ceMarked?: boolean;
        en71Certified?: boolean;
        rohsCertified?: boolean;
        safetyWarningsPl?: string;
      };
    };

    const g = body.gpsr || {};
    const result = await evaluateThreeLayerFirewallWithVision(
      {
        channel: body.channel === "B_web_fb_selmo_allegro" ? "B_web_fb_selmo_allegro" : "A_tiktok",
        title: body.title || "",
        description: body.description,
        scriptOrCaption: body.scriptOrCaption,
        isShortVideo: body.isShortVideo,
        hasAigcLabel: body.hasAigcLabel,
        isLiveStream: body.isLiveStream,
        liveUsesHumanOnly: body.liveUsesHumanOnly,
        liveUsesAiVoice: body.liveUsesAiVoice,
        liveUsesUtilityKnife: body.liveUsesUtilityKnife,
        boxContainsQrOrFlyer: body.boxContainsQrOrFlyer,
        imageBase64: body.imageBase64,
        imageMimeType: body.imageMimeType,
        gpsr: {
          categoryMix: g.categoryMix || "agd_small",
          manufacturerName: g.manufacturerName || "",
          manufacturerAddress: g.manufacturerAddress || "",
          manufacturerEmail: g.manufacturerEmail || "",
          euResponsiblePerson: g.euResponsiblePerson || "",
          ceMarked: Boolean(g.ceMarked),
          en71Certified: Boolean(g.en71Certified),
          rohsCertified: Boolean(g.rohsCertified),
          safetyWarningsPl: g.safetyWarningsPl || "",
        },
      },
      eff,
    );

    const layer = !result.layer1IpArt305.passed
      ? "layer1_art305"
      : !result.layer2GpsrPl.passed
        ? "layer2_gpsr_pl"
        : !result.layer3ChannelFirewall.passed
          ? "layer3_channel_ab"
          : "all_layers";
    await c.env.DB.prepare(
      `INSERT INTO compliance_audit_events (id, layer, channel, sku, action, reasons_json, model_used, actor, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'admin', ?)`,
    )
      .bind(
        makeId("aud"),
        layer,
        body.channel || "A_tiktok",
        (body.sku || "").toUpperCase().slice(0, 64),
        result.allowed ? "passed" : "blocked",
        JSON.stringify(result.allReasons).slice(0, 4000),
        result.layer1IpArt305.modelUsed,
        Date.now(),
      )
      .run();

    return c.json({ ok: true, result });
  });

  router.put("/m2/compliance/gpsr/:sku", async (c) => {
    const sku = (c.req.param("sku") || "").trim().toUpperCase();
    if (!sku) return c.json({ ok: false, error: "INVALID_SKU" }, 400);
    const b = (await c.req.json().catch(() => ({}))) as {
      productId?: string;
      categoryMix?: M2CategoryMix;
      manufacturerName?: string;
      manufacturerAddress?: string;
      manufacturerEmail?: string;
      euResponsiblePerson?: string;
      ceMarked?: boolean;
      en71Certified?: boolean;
      rohsCertified?: boolean;
      safetyWarningsPl?: string;
      visionScanStatus?: "passed" | "blocked" | "pending";
      aigcLabelRequired?: boolean;
      liveRulesAck?: boolean;
    };
    const mix: M2CategoryMix = b.categoryMix && b.categoryMix in M2_TARGET_MIX ? b.categoryMix : "agd_small";
    const complete =
      Boolean(b.manufacturerName?.trim()) &&
      Boolean(b.manufacturerAddress?.trim()) &&
      Boolean(b.euResponsiblePerson?.trim()) &&
      Boolean(b.safetyWarningsPl?.trim()) &&
      (mix !== "agd_small" || (Boolean(b.ceMarked) && Boolean(b.rohsCertified))) &&
      (mix !== "toys" || (Boolean(b.ceMarked) && Boolean(b.en71Certified)));
    const channelAAllowed = complete && b.visionScanStatus === "passed" ? 1 : 0;

    await c.env.DB.prepare(
      `INSERT INTO product_compliance_gpsr
       (sku, product_id, category_mix, manufacturer_name, manufacturer_address, manufacturer_email,
        eu_responsible_person, ce_marked, en71_certified, rohs_certified, safety_warnings_pl,
        vision_scan_status, channel_a_allowed, channel_b_allowed, aigc_label_required, live_rules_ack, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
       ON CONFLICT(sku) DO UPDATE SET
         product_id = excluded.product_id,
         category_mix = excluded.category_mix,
         manufacturer_name = excluded.manufacturer_name,
         manufacturer_address = excluded.manufacturer_address,
         manufacturer_email = excluded.manufacturer_email,
         eu_responsible_person = excluded.eu_responsible_person,
         ce_marked = excluded.ce_marked,
         en71_certified = excluded.en71_certified,
         rohs_certified = excluded.rohs_certified,
         safety_warnings_pl = excluded.safety_warnings_pl,
         vision_scan_status = excluded.vision_scan_status,
         channel_a_allowed = excluded.channel_a_allowed,
         aigc_label_required = excluded.aigc_label_required,
         live_rules_ack = excluded.live_rules_ack,
         updated_at = excluded.updated_at`,
    )
      .bind(
        sku,
        (b.productId || "").slice(0, 80),
        mix,
        (b.manufacturerName || "").slice(0, 200),
        (b.manufacturerAddress || "").slice(0, 300),
        (b.manufacturerEmail || "").slice(0, 150),
        (b.euResponsiblePerson || "").slice(0, 200),
        b.ceMarked ? 1 : 0,
        b.en71Certified ? 1 : 0,
        b.rohsCertified ? 1 : 0,
        (b.safetyWarningsPl || "").slice(0, 1000),
        b.visionScanStatus || "pending",
        channelAAllowed,
        b.aigcLabelRequired === false ? 0 : 1,
        b.liveRulesAck ? 1 : 0,
        Date.now(),
      )
      .run();

    return c.json({ ok: true, sku, complete, channelAAllowed: Boolean(channelAAllowed) });
  });

  router.get("/m2/compliance/events", async (c) => {
    const rows = await c.env.DB.prepare(
      `SELECT id, layer, channel, sku, action, reasons_json, model_used, actor, created_at
       FROM compliance_audit_events ORDER BY created_at DESC LIMIT 60`,
    ).all<Record<string, unknown>>();
    return c.json({ ok: true, events: rows.results || [] });
  });

  // --- OMS & n8n Community Sync (Easyitem / Sellasist / Hetzner CX23 — blocks Base.com) ---
  router.post("/m2/oms/sync", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      target?: WebhookTarget;
      eventType?: string;
      overrideUrl?: string;
      payload?: Record<string, unknown>;
    };
    const target: WebhookTarget =
      body.target === "easyitem" || body.target === "sellasist" || body.target === "n8n"
        ? body.target
        : "easyitem";

    if (body.overrideUrl && isBannedOmsUrl(body.overrideUrl)) {
      return c.json(
        { ok: false, error: "BLOCKED_BASE_COM_FEE_TRAP", message: "Base.com / Baselinker is blocked; use Easyitem or Sellasist." },
        422,
      );
    }

    const payload = body.payload || { source: "mixhurtwolka-command-center" };
    const result = body.overrideUrl
      ? await (async () => {
          const r = await dispatchEcosystemWebhook({
            target,
            endpointUrl: body.overrideUrl!,
            eventType: body.eventType || "m2.oms.sync",
            payload,
            signingSecret: c.env.OMS_WEBHOOK_SECRET || c.env.N8N_WEBHOOK_SECRET,
          });
          await logWebhook(c.env.DB, target, body.eventType || "m2.oms.sync", body.overrideUrl!, payload, r);
          return r;
        })()
      : await dispatchAndLog(c.env, target, body.eventType || "m2.oms.sync", payload);

    return c.json(
      { ok: result.ok, target, result },
      result.ok ? 200 : "skipped" in result && result.skipped ? 503 : 502,
    );
  });

  return router;
}
