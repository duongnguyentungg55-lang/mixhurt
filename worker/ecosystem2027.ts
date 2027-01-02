// worker/ecosystem2027.ts — Core logic for Mix Hurt Wolka AI Ecosystem 2026-2027.
//
// Strictly enforces:
//  - Allowed models only: Gemini 3.1 Flash-Lite (`gemini-3.1-flash-lite` via v1/interactions),
//    Claude Haiku 5.5 (`claude-haiku-5-5` via Anthropic Messages API), and
//    Mistral OCR 4.1 (`mistral-ocr-4-1` via POST /v1/ocr).
//  - Hard ban on deprecated/disallowed models & packages: `gpt-4o-mini` (sunset 14/01/2027),
//    `gemini-2.5-*`, `gemini-2.0-*`, `gemini-1.5-*`, `gemini-4-argon`, `google-generativeai`.
//  - Hard ban on Base.com / Baselinker OMS URLs (fee trap guard) -> Easyitem / Sellasist + n8n Community (Hetzner CX23).
//  - M1: 5% GMV + 60 PLN packing, CMR cap 45.95 PLN/kg (8.33 SDR/kg) + Cargo insurance, InPost free pickup >= 5 parcels.
//  - M2: Multipack SKU tiers (1c anchor / 4-6c / 12-24c), 40% AGD (5%) / 35% Bags / 25% Toys,
//        block multi-size fashion, pre-tax unit economics (2% promo vs 5%-9% + 1.02% reserve),
//        Paczkomat C lock (< 40x37x63 cm, < 24 kg post-pack, 312.10 PLN InPost penalty).
//  - 3-Layer Legal Firewall (Art. 305 PWP, Polish GPSR/CE/EN 71/RoHS, Channel A/B segregation).

import { callGeminiInteractions, type GeminiInputPart } from "./gemini";
import { toHex } from "./security";

// ============================================================================
// 1. Model & Vendor Guards (Zero deprecated SDKs / models / Base.com trap)
// ============================================================================

export const DEFAULT_GEMINI_FAST_MODEL = "gemini-3.1-flash-lite";
export const DEFAULT_CLAUDE_HAIKU_MODEL = "claude-haiku-5-5";
export const DEFAULT_MISTRAL_OCR_MODEL = "mistral-ocr-4-1";

const BANNED_MODEL_PATTERNS = [
  /gpt-4o-mini/i,
  /gpt-4o\b/i,
  /gpt-4\.1\b/i,
  /google-generativeai/i,
  /^gemini-2\.5-/i,
  /^gemini-2\.0-/i,
  /^gemini-1\.5-/i,
  /^gemini-3\.8-flash/i,
  /^gemini-4-argon/i,
] as const;

const BANNED_OMS_HOST_RE = /(?:^|\.)(?:base\.com|baselinker\.com|baselinker\.pl)$/i;

export function isBannedModel(model: string): boolean {
  const m = (model || "").trim();
  if (!m) return true;
  return BANNED_MODEL_PATTERNS.some((re) => re.test(m));
}

export function assertAllowedModel(model: string): string {
  const m = (model || "").trim();
  if (isBannedModel(m)) {
    throw new Error(`MODEL_BANNED: "${m}" is prohibited (use gemini-3.1-flash-lite, claude-haiku-5-5, or mistral-ocr-4-1).`);
  }
  return m;
}

export function isBannedOmsUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return BANNED_OMS_HOST_RE.test(parsed.hostname);
  } catch {
    return false;
  }
}

export function round2(val: number): number {
  return Math.round((Number(val) + Number.EPSILON) * 100) / 100;
}

// ============================================================================
// 2. Constants — M1, M2, CMR, Paczkomat C, Channel B
// ============================================================================

export const M1_COMMISSION_RATE = 0.05; // 5% GMV
export const M1_PACKING_FEE_PLN = 60.0; // Fixed 60 PLN per shipment/consolidation
export const M1_CMR_CAP_PLN_PER_KG = 45.95; // 8.33 SDR/kg
export const M1_CARGO_INSURANCE_RATE = 0.005; // 0.5% GMV Cargo Open Cover when > CMR cap
export const M1_CARGO_INSURANCE_MIN_PLN = 15.0;
export const M1_INPOST_FREE_PICKUP_MIN_PARCELS = 5;

export const M2_PAYMENT_RESERVE_PCT = 1.02; // 1.02% payment reserve
export const M2_PROMO_FEE_PCT = 2.0; // 2% TikTok Shop promo
export const M2_INPOST_PENALTY_PLN = 312.1; // InPost over-dimension/weight penalty
export const M2_PACZKOMAT_C_LIMITS = {
  maxLengthCm: 63, // strictly < 63 cm
  maxWidthCm: 40, // strictly < 40 cm
  maxHeightCm: 37, // strictly < 37 cm
  maxWeightKg: 24, // strictly < 24 kg after packing
} as const;

export const M2_TARGET_MIX = {
  agd_small: { sharePct: 40, defaultFeePct: 5.0, label: "AGD małe (5%)" },
  bags_accessories: { sharePct: 35, defaultFeePct: 7.0, label: "Torby / Akcesoria (7%)" },
  toys: { sharePct: 25, defaultFeePct: 9.0, label: "Zabawki (9%)" },
} as const;

export type M2CategoryMix = keyof typeof M2_TARGET_MIX;
export type SupportedLang = "pl" | "de" | "cz" | "ua" | "vi";
export type CarrierType = "furgonetka" | "apaczka" | "inpost";
export type OmsTarget = "easyitem" | "sellasist";
export type WebhookTarget = "n8n" | OmsTarget;

const BLOCKED_FASHION_RE =
  /\b(?:odzież|odziez|ubrani|sukienk|kurtk|bluzk|spodni|jeans|dres|sweter|płaszcz|plaszcz|koszul|bluza|bielizn|piżam|pizam|obuwi|but(?:y|ów|ow)?|sneakers|klapki|kozaki|trampki|sandał|sandal|fashion|apparel|clothing|shoes|size\s*(?:xs|s|m|l|xl|xxl))\b/i;

// ============================================================================
// 3. M1 — Multi-language Detection, Quote, CMR/Cargo & Quote Replies
// ============================================================================

export function detectOrderLanguage(text: string): SupportedLang {
  const s = (text || "").toLowerCase();
  if (!s.trim()) return "pl";
  if (/[іїєґа-яё]|\b(?:замовлення|скільки|короб|відправ|товар|ціна|доставк|будь ласка|штук)\b/i.test(s)) {
    return "ua";
  }
  if (
    /[ăâđêơưạảãầấậẩẫằắặẳẵẹẻẽềếệểễịỉĩọỏõồốộổỗờớợởỡụủũừứựửữỵỷỹ]|\b(?:lấy|đặt|thùng|gửi|báo giá|cần|áo|túi|đồ chơi|kiện|giúp|giá sỉ)\b/i.test(
      s,
    )
  ) {
    return "vi";
  }
  if (/[ěščřžůďťň]|\b(?:objedn|kolik|balík|prosím|kusů|pošlete)\b/i.test(s)) {
    return "cz";
  }
  if (/[äöüß]|\b(?:bitte|bestellung|preis|versand|stück|paket|angebot|lieferung)\b/i.test(s)) {
    return "de";
  }
  if (/[ąćęłńśźż]|\b(?:potrzebuję|zamówienie|wysyłka|hurt|sztuk|kartonów)\b/i.test(s)) {
    return "pl";
  }
  return "pl";
}

export type M1FeeMode = "standard_5pct" | "tier_80_plus_3pct";

export interface M1QuoteInput {
  goodsValuePln: number;
  weightKg: number;
  parcelCount?: number;
  isInternational?: boolean;
  carrier?: CarrierType;
  language?: SupportedLang;
  feeMode?: M1FeeMode;
  cargoOpenCoverEnabled?: boolean;
}

export interface M1InvoiceLine {
  code: "goods_original" | "service_commission" | "service_packing" | "service_cargo_insurance";
  label: string;
  amountPln: number;
}

export interface M1QuoteResult {
  pricePolicy: "keep_original_stall_price";
  language: SupportedLang;
  carrier: CarrierType;
  feeMode: M1FeeMode;
  goodsValuePln: number;
  commissionRatePct: number;
  commissionFixedPln: number;
  commissionPln: number;
  packingFeePln: number;
  serviceFeeTotalPln: number;
  weightKg: number;
  parcelCount: number;
  isInternational: boolean;
  cmrCapPlnPerKg: number;
  cmrCapPln: number;
  cmrRiskUninsuredPln: number;
  cargoInsuranceRequired: boolean;
  cargoOpenCoverEnabled: boolean;
  cargoExcessPln: number;
  cargoInsurancePln: number;
  inpostFreePickup: boolean;
  totalQuotePln: number;
  invoiceLines: M1InvoiceLine[];
  replyText: string;
}

export function calculateM1Quote(input: M1QuoteInput): M1QuoteResult {
  const goodsValuePln = Math.max(0, round2(Number(input.goodsValuePln) || 0));
  const weightKg = Math.max(0, round2(Number(input.weightKg) || 0));
  const parcelCount = Math.max(1, Math.floor(Number(input.parcelCount) || 1));
  const isInternational = Boolean(input.isInternational);
  const carrier: CarrierType =
    input.carrier === "furgonetka" || input.carrier === "apaczka" || input.carrier === "inpost"
      ? input.carrier
      : "inpost";
  const language: SupportedLang = input.language || "pl";
  const useTier = input.feeMode === "tier_80_plus_3pct" && goodsValuePln < 3000;
  const feeMode: M1FeeMode = useTier ? "tier_80_plus_3pct" : "standard_5pct";

  const commissionFixedPln = useTier ? 80.0 : 0;
  const commissionRatePct = useTier ? 3 : 5;
  const commissionPln = round2(commissionFixedPln + goodsValuePln * (commissionRatePct / 100));
  const packingFeePln = M1_PACKING_FEE_PLN;
  const cmrCapPln = round2(weightKg * M1_CMR_CAP_PLN_PER_KG);
  const cargoExcessPln = isInternational && goodsValuePln > cmrCapPln ? round2(goodsValuePln - cmrCapPln) : 0;
  const cargoInsuranceRequired = cargoExcessPln > 0;
  const cargoOpenCoverEnabled =
    input.cargoOpenCoverEnabled !== undefined ? Boolean(input.cargoOpenCoverEnabled) : cargoInsuranceRequired;
  const cargoInsurancePln =
    cargoInsuranceRequired && cargoOpenCoverEnabled
      ? round2(Math.max(M1_CARGO_INSURANCE_MIN_PLN, goodsValuePln * M1_CARGO_INSURANCE_RATE))
      : 0;
  const cmrRiskUninsuredPln = cargoInsuranceRequired && !cargoOpenCoverEnabled ? cargoExcessPln : 0;
  const inpostFreePickup = carrier === "inpost" && parcelCount >= M1_INPOST_FREE_PICKUP_MIN_PARCELS;
  const serviceFeeTotalPln = round2(commissionPln + packingFeePln + cargoInsurancePln);
  const totalQuotePln = round2(goodsValuePln + serviceFeeTotalPln);

  const feeLabel = useTier ? "80 PLN + 3%" : "5%";
  const invoiceLines: M1InvoiceLine[] = [
    { code: "goods_original", label: "Original stall goods value (no markup)", amountPln: goodsValuePln },
    { code: "service_commission", label: `Sourcing service fee (${feeLabel})`, amountPln: commissionPln },
    { code: "service_packing", label: "Packing & consolidation fee", amountPln: packingFeePln },
  ];
  if (cargoInsurancePln > 0) {
    invoiceLines.push({ code: "service_cargo_insurance", label: "Cargo Open Cover 0.5%", amountPln: cargoInsurancePln });
  }

  const pickupNote = inpostFreePickup
    ? "InPost free pickup (>=5)"
    : carrier === "inpost"
      ? `InPost: ${parcelCount}/5 (need ${M1_INPOST_FREE_PICKUP_MIN_PARCELS - parcelCount} more for free pickup)`
      : `Carrier: ${carrier}`;

  const templates: Record<SupportedLang, string> = {
    pl: `Wycena M1 Mix Hurt Wolka: Towar ${goodsValuePln.toFixed(2)} PLN + prowizja ${feeLabel} (${commissionPln.toFixed(2)} PLN) + pakowanie (${packingFeePln.toFixed(2)} PLN)${cargoInsurancePln > 0 ? ` + Cargo Open Cover 0,5% (${cargoInsurancePln.toFixed(2)} PLN, limit CMR ${cmrCapPln.toFixed(2)} PLN)` : ""} = ${totalQuotePln.toFixed(2)} PLN. [${pickupNote}]`,
    de: `Angebot M1 Mix Hurt Wolka: Ware ${goodsValuePln.toFixed(2)} PLN + ${feeLabel} Provision (${commissionPln.toFixed(2)} PLN) + Verpackung (${packingFeePln.toFixed(2)} PLN)${cargoInsurancePln > 0 ? ` + Cargo Open Cover 0,5% (${cargoInsurancePln.toFixed(2)} PLN, CMR-Limit ${cmrCapPln.toFixed(2)} PLN)` : ""} = ${totalQuotePln.toFixed(2)} PLN. [${pickupNote}]`,
    cz: `Nabídka M1 Mix Hurt Wolka: Zboží ${goodsValuePln.toFixed(2)} PLN + provize ${feeLabel} (${commissionPln.toFixed(2)} PLN) + balení (${packingFeePln.toFixed(2)} PLN)${cargoInsurancePln > 0 ? ` + Cargo Open Cover 0,5% (${cargoInsurancePln.toFixed(2)} PLN, limit CMR ${cmrCapPln.toFixed(2)} PLN)` : ""} = ${totalQuotePln.toFixed(2)} PLN. [${pickupNote}]`,
    ua: `Розрахунок M1 Mix Hurt Wolka: Товар ${goodsValuePln.toFixed(2)} PLN + комісія ${feeLabel} (${commissionPln.toFixed(2)} PLN) + пакування (${packingFeePln.toFixed(2)} PLN)${cargoInsurancePln > 0 ? ` + Cargo Open Cover 0,5% (${cargoInsurancePln.toFixed(2)} PLN, ліміт CMR ${cmrCapPln.toFixed(2)} PLN)` : ""} = ${totalQuotePln.toFixed(2)} PLN. [${pickupNote}]`,
    vi: `Báo giá M1 Mix Hurt Wolka: Tiền hàng ${goodsValuePln.toFixed(2)} PLN + phí gom ${feeLabel} (${commissionPln.toFixed(2)} PLN) + đóng kiện (${packingFeePln.toFixed(2)} PLN)${cargoInsurancePln > 0 ? ` + bảo hiểm Cargo Open Cover 0,5% (${cargoInsurancePln.toFixed(2)} PLN, vượt trần CMR ${cmrCapPln.toFixed(2)} PLN)` : ""} = ${totalQuotePln.toFixed(2)} PLN. [${pickupNote}]`,
  };

  return {
    pricePolicy: "keep_original_stall_price",
    language,
    carrier,
    feeMode,
    goodsValuePln,
    commissionRatePct,
    commissionFixedPln,
    commissionPln,
    packingFeePln,
    serviceFeeTotalPln,
    weightKg,
    parcelCount,
    isInternational,
    cmrCapPlnPerKg: M1_CMR_CAP_PLN_PER_KG,
    cmrCapPln,
    cmrRiskUninsuredPln,
    cargoInsuranceRequired,
    cargoOpenCoverEnabled,
    cargoExcessPln,
    cargoInsurancePln,
    inpostFreePickup,
    totalQuotePln,
    invoiceLines,
    replyText: templates[language],
  };
}

// ============================================================================
// 4. AI Providers — Gemini 3.1 Flash-Lite + Claude Haiku 5.5 + Mistral OCR 4.1
// ============================================================================

export interface AiProviderEnv {
  GEMINI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  MISTRAL_API_KEY?: string;
  MISTRAL_OCR_MODEL?: string;
  M1_AI_MODEL?: string;
}

export async function callClaudeHaiku55(
  prompt: string,
  options: {
    apiKey: string;
    system?: string;
    model?: string;
    imageBase64?: string;
    imageMimeType?: string;
    fetchImpl?: typeof fetch;
    maxTokens?: number;
  },
): Promise<{ ok: boolean; text: string; model: string; status: number; error?: string }> {
  const model = assertAllowedModel(options.model || DEFAULT_CLAUDE_HAIKU_MODEL);
  if (!options.apiKey?.trim()) {
    return { ok: false, text: "", model, status: 503, error: "Missing ANTHROPIC_API_KEY" };
  }
  const content: Array<Record<string, unknown>> = [];
  if (options.imageBase64 && options.imageMimeType) {
    content.push({
      type: "image",
      source: { type: "base64", media_type: options.imageMimeType, data: options.imageBase64 },
    });
  }
  content.push({ type: "text", text: prompt });

  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": options.apiKey.trim(),
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: options.maxTokens ?? 1024,
        system: options.system,
        messages: [{ role: "user", content }],
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      return { ok: false, text: "", model, status: res.status, error: errText.slice(0, 400) };
    }
    const data = (await res.json()) as { content?: Array<{ type?: string; text?: string }> };
    const text = (data.content || [])
      .filter((b) => b.type === "text" && typeof b.text === "string")
      .map((b) => b.text as string)
      .join("\n")
      .trim();
    return { ok: Boolean(text), text, model, status: 200 };
  } catch (err) {
    return { ok: false, text: "", model, status: 503, error: err instanceof Error ? err.message : "network_error" };
  }
}

export async function runFastEcosystemAI(
  parts: GeminiInputPart[],
  systemInstruction: string,
  env: AiProviderEnv,
  options: { fetchImpl?: typeof fetch; preferredModel?: string; responseJson?: boolean } = {},
): Promise<{ ok: boolean; text: string; model: string; error?: string }> {
  const preferred = options.preferredModel || env.M1_AI_MODEL || DEFAULT_GEMINI_FAST_MODEL;
  assertAllowedModel(preferred);

  const canUseClaudeOnly = preferred.startsWith("claude-") && env.ANTHROPIC_API_KEY;
  if (!canUseClaudeOnly && env.GEMINI_API_KEY?.trim()) {
    const gemModel = preferred.startsWith("gemini-") ? preferred : DEFAULT_GEMINI_FAST_MODEL;
    const gemRes = await callGeminiInteractions(
      {
        model: gemModel,
        input: parts,
        system_instruction: systemInstruction,
        generation_config: { temperature: 0.1, max_output_tokens: 1024 },
        ...(options.responseJson ? { response_format: { type: "json_object" } } : {}),
      },
      { apiKey: env.GEMINI_API_KEY, models: [gemModel], fetchImpl: options.fetchImpl, timeoutMs: 25000 },
    );
    if (gemRes.ok) return { ok: true, text: gemRes.text, model: gemRes.model };
  }

  if (env.ANTHROPIC_API_KEY?.trim()) {
    const textPart = parts.find((p) => p.type === "text");
    const imgPart = parts.find((p) => p.type === "image");
    const prompt = textPart && textPart.type === "text" ? textPart.text : "Analyze input and respond concisely.";
    const claudeRes = await callClaudeHaiku55(prompt, {
      apiKey: env.ANTHROPIC_API_KEY,
      system: systemInstruction,
      model: DEFAULT_CLAUDE_HAIKU_MODEL,
      imageBase64: imgPart && imgPart.type === "image" ? imgPart.data : undefined,
      imageMimeType: imgPart && imgPart.type === "image" ? imgPart.mime_type : undefined,
      fetchImpl: options.fetchImpl,
    });
    if (claudeRes.ok) return { ok: true, text: claudeRes.text, model: claudeRes.model };
    return { ok: false, text: "", model: claudeRes.model, error: claudeRes.error };
  }

  return { ok: false, text: "", model: preferred, error: "Neither GEMINI_API_KEY nor ANTHROPIC_API_KEY is configured" };
}

export interface ParsedM1Order {
  language: SupportedLang;
  transcript: string;
  items: Array<{ name: string; qty: number; estUnitPln: number }>;
  estimatedGoodsPln: number;
  estimatedWeightKg: number;
  isInternational: boolean;
  aiModelUsed: string;
}

export async function parseM1OrderWithAI(
  input: {
    text?: string;
    audioBase64?: string;
    audioMimeType?: string;
    fallbackGoodsPln?: number;
    fallbackWeightKg?: number;
    isInternational?: boolean;
  },
  env: AiProviderEnv,
  fetchImpl?: typeof fetch,
): Promise<ParsedM1Order> {
  const rawText = (input.text || "").trim();
  const baseLang = detectOrderLanguage(rawText);
  const parts: GeminiInputPart[] = [];
  if (input.audioBase64 && input.audioMimeType) {
    parts.push({ type: "audio", data: input.audioBase64, mime_type: input.audioMimeType });
  }
  parts.push({
    type: "text",
    text:
      `Extract wholesale sourcing order details from this Wólka Kosowska WhatsApp message or <=10s voice note. ` +
      `Preserve exact original stall unit prices (estUnitPln) with zero markup, zero discount, and do NOT merge sourcing or packing service fees into item prices. ` +
      `Return ONLY valid JSON: {"language":"pl|de|cz|ua|vi","transcript":"...","items":[{"name":"...","qty":1,"estUnitPln":0}],"estimatedGoodsPln":0,"estimatedWeightKg":0,"isInternational":false}. ` +
      `Message: ${rawText || "(voice note only)"}`,
  });

  const ai = await runFastEcosystemAI(
    parts,
    "You are Mix Hurt Wolka M1 wholesale order parser. Respond with strict JSON only. Support PL/DE/CZ/UA/VI.",
    env,
    { fetchImpl, responseJson: true },
  );

  if (ai.ok) {
    try {
      const cleaned = ai.text.replace(/^```json\s*/i, "").replace(/```\s*$/, "").trim();
      const parsed = JSON.parse(cleaned) as Partial<ParsedM1Order>;
      const lang = (["pl", "de", "cz", "ua", "vi"].includes(String(parsed.language))
        ? parsed.language
        : baseLang) as SupportedLang;
      const items = Array.isArray(parsed.items)
        ? parsed.items.slice(0, 50).map((it) => ({
            name: String(it?.name || "").slice(0, 120),
            qty: Math.max(1, Number(it?.qty) || 1),
            estUnitPln: Math.max(0, round2(Number(it?.estUnitPln) || 0)),
          }))
        : [];
      const goods = Number(parsed.estimatedGoodsPln) > 0
        ? round2(Number(parsed.estimatedGoodsPln))
        : round2(Number(input.fallbackGoodsPln) || items.reduce((s, it) => s + it.qty * it.estUnitPln, 0));
      const weight = Number(parsed.estimatedWeightKg) > 0
        ? round2(Number(parsed.estimatedWeightKg))
        : round2(Number(input.fallbackWeightKg) || Math.max(1, items.reduce((s, it) => s + it.qty * 0.5, 0)));
      return {
        language: lang,
        transcript: String(parsed.transcript || rawText).slice(0, 2000),
        items,
        estimatedGoodsPln: goods,
        estimatedWeightKg: weight,
        isInternational: Boolean(parsed.isInternational ?? input.isInternational),
        aiModelUsed: ai.model,
      };
    } catch {
      // Fall through to deterministic fallback below
    }
  }

  return {
    language: baseLang,
    transcript: rawText,
    items: rawText ? [{ name: rawText.slice(0, 120), qty: 1, estUnitPln: round2(Number(input.fallbackGoodsPln) || 0) }] : [],
    estimatedGoodsPln: round2(Number(input.fallbackGoodsPln) || 0),
    estimatedWeightKg: round2(Number(input.fallbackWeightKg) || 1),
    isInternational: Boolean(input.isInternational),
    aiModelUsed: ai.ok ? ai.model : "deterministic-fallback",
  };
}

export interface MistralOcrResult {
  ok: boolean;
  model: string;
  pricePolicy?: "keep_original_receipt_unit_price";
  separateServiceFees?: boolean;
  rawMarkdown: string;
  blocks: unknown[];
  confidenceAvg: number | null;
  extractedTotalPln: number | null;
  variancePln: number | null;
  reconcileStatus: "matched" | "mismatch" | "pending_review" | "error";
  fallbackUsed?: boolean;
  structuredInvoice?: {
    supplierName?: string;
    invoiceDate?: string;
    items?: Array<{ name: string; qty: number; unitPln: number; totalPln: number }>;
    totalPln?: number | null;
  } | null;
  error?: string;
}

export function extractTotalPlnFromMarkdown(markdown: string): number | null {
  if (!markdown) return null;
  const patterns = [
    /(?:razem|suma|total|łącznie|do zapłaty|tổng|summe|celkem|разом)\s*[:=-]?\s*(\d{1,6}(?:[.,]\d{1,2})?)\s*(?:pln|zł|zl)?/gi,
    /(\d{1,6}(?:[.,]\d{2}))\s*(?:pln|zł|zl)\b/gi,
  ];
  let best: number | null = null;
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(markdown)) !== null) {
      const n = Number(m[1].replace(",", "."));
      if (Number.isFinite(n) && n > 0 && n < 500000) {
        if (re === patterns[0]) return round2(n);
        if (best === null || n > best) best = round2(n);
      }
    }
  }
  return best;
}

async function structureInvoiceWithGemini(
  markdown: string,
  env: AiProviderEnv,
  fetchImpl: typeof fetch,
): Promise<MistralOcrResult["structuredInvoice"]> {
  if (!markdown.trim() || (!env.GEMINI_API_KEY?.trim() && !env.ANTHROPIC_API_KEY?.trim())) return null;
  const ai = await runFastEcosystemAI(
    [
      {
        type: "text",
        text: `Extract structured wholesale invoice fields from this OCR markdown. Preserve exact original stall unitPln and totalPln as written on the receipt — NEVER markup, discount, round, or fold sourcing/packing fees into item unit prices. Return ONLY JSON: {"supplierName":"","invoiceDate":"","items":[{"name":"","qty":1,"unitPln":0,"totalPln":0}],"totalPln":null}.\n\n${markdown.slice(0, 6000)}`,
      },
    ],
    "Extract receipt line items verbatim with exact original unit prices and total PLN as strict JSON only.",
    env,
    { fetchImpl, responseJson: true },
  );
  if (!ai.ok) return null;
  try {
    const cleaned = ai.text.replace(/^```json\s*/i, "").replace(/```\s*$/, "").trim();
    return JSON.parse(cleaned) as MistralOcrResult["structuredInvoice"];
  } catch {
    return null;
  }
}

async function runGeminiVisionOcrFallback(
  input: { imageBase64?: string; imageMimeType?: string; imageUrl?: string },
  env: AiProviderEnv,
  reconcile: (total: number | null) => { variancePln: number | null; status: "matched" | "mismatch" | "pending_review" },
  fetchImpl: typeof fetch,
  reason: string,
): Promise<MistralOcrResult | null> {
  if (!env.GEMINI_API_KEY?.trim() && !env.ANTHROPIC_API_KEY?.trim()) return null;
  if (!input.imageBase64) return null;

  const ai = await runFastEcosystemAI(
    [
      { type: "image", data: input.imageBase64, mime_type: input.imageMimeType || "image/jpeg" },
      {
        type: "text",
        text:
          `Read this handwritten/thermal Wólka Kosowska wholesale receipt using Vision OCR. ` +
          `Preserve exact original stall unitPln and totalPln as shown — do NOT markup, discount, round, or merge sourcing/packing fees into item prices. ` +
          `Return ONLY valid JSON: {"markdown":"full transcribed lines","supplierName":"","invoiceDate":"","items":[{"name":"","qty":1,"unitPln":0,"totalPln":0}],"totalPln":0}.`,
      },
    ],
    "Multimodal receipt OCR specialist for Polish/Vietnamese wholesale slips. Strict JSON only.",
    env,
    { fetchImpl, responseJson: true },
  );
  if (!ai.ok) return null;
  try {
    const cleaned = ai.text.replace(/^```json\s*/i, "").replace(/```\s*$/, "").trim();
    const parsed = JSON.parse(cleaned) as {
      markdown?: string;
      supplierName?: string;
      invoiceDate?: string;
      items?: Array<{ name: string; qty: number; unitPln: number; totalPln: number }>;
      totalPln?: number;
    };
    const rawMarkdown = String(parsed.markdown || "").trim() || cleaned;
    const total =
      typeof parsed.totalPln === "number" && Number.isFinite(parsed.totalPln) && parsed.totalPln > 0
        ? round2(parsed.totalPln)
        : extractTotalPlnFromMarkdown(rawMarkdown);
    const { variancePln, status } = reconcile(total);
    return {
      ok: true,
      model: `${ai.model} (vision-fallback)`,
      pricePolicy: "keep_original_receipt_unit_price",
      separateServiceFees: true,
      rawMarkdown,
      blocks: [],
      confidenceAvg: null,
      extractedTotalPln: total,
      variancePln,
      reconcileStatus: status,
      fallbackUsed: true,
      structuredInvoice: {
        supplierName: parsed.supplierName || "",
        invoiceDate: parsed.invoiceDate || "",
        items: Array.isArray(parsed.items) ? parsed.items.slice(0, 50) : [],
        totalPln: total,
      },
      error: reason ? `fallback_from: ${reason}` : undefined,
    };
  } catch {
    return null;
  }
}

export async function runMistralOcrReceipt(
  input: {
    imageUrl?: string;
    imageBase64?: string;
    imageMimeType?: string;
    ledgerExpectedPln?: number | null;
    rawMarkdownOverride?: string;
  },
  env: AiProviderEnv,
  fetchImpl: typeof fetch = fetch,
): Promise<MistralOcrResult> {
  const configuredModel = assertAllowedModel(env.MISTRAL_OCR_MODEL || DEFAULT_MISTRAL_OCR_MODEL);
  const expected =
    input.ledgerExpectedPln !== undefined && input.ledgerExpectedPln !== null && Number.isFinite(Number(input.ledgerExpectedPln))
      ? round2(Number(input.ledgerExpectedPln))
      : null;

  const reconcile = (total: number | null): { variancePln: number | null; status: "matched" | "mismatch" | "pending_review" } => {
    if (total === null || expected === null) return { variancePln: null, status: "pending_review" };
    const diff = round2(total - expected);
    return { variancePln: diff, status: Math.abs(diff) <= 1.0 ? "matched" : "mismatch" };
  };

  if (input.rawMarkdownOverride) {
    const total = extractTotalPlnFromMarkdown(input.rawMarkdownOverride);
    const { variancePln, status } = reconcile(total);
    const structuredInvoice = await structureInvoiceWithGemini(input.rawMarkdownOverride, env, fetchImpl);
    return {
      ok: true,
      model: `${configuredModel} (manual-text)`,
      pricePolicy: "keep_original_receipt_unit_price",
      separateServiceFees: true,
      rawMarkdown: input.rawMarkdownOverride,
      blocks: [],
      confidenceAvg: null,
      extractedTotalPln: total,
      variancePln,
      reconcileStatus: status,
      fallbackUsed: false,
      structuredInvoice,
    };
  }

  const apiKey = (env.MISTRAL_API_KEY || "").trim();
  if (!apiKey) {
    const fallback = await runGeminiVisionOcrFallback(input, env, reconcile, fetchImpl, "Missing MISTRAL_API_KEY");
    if (fallback) return fallback;
    return {
      ok: false,
      model: configuredModel,
      rawMarkdown: "",
      blocks: [],
      confidenceAvg: null,
      extractedTotalPln: null,
      variancePln: null,
      reconcileStatus: "error",
      error: "Missing MISTRAL_API_KEY (and no imageBase64 for Gemini Vision fallback)",
    };
  }

  const documentUrl = input.imageUrl
    ? input.imageUrl.trim()
    : input.imageBase64
      ? `data:${input.imageMimeType || "image/jpeg"};base64,${input.imageBase64}`
      : "";
  if (!documentUrl) {
    return {
      ok: false,
      model: configuredModel,
      rawMarkdown: "",
      blocks: [],
      confidenceAvg: null,
      extractedTotalPln: null,
      variancePln: null,
      reconcileStatus: "error",
      error: "Missing receipt imageUrl or imageBase64",
    };
  }

  const modelsToTry =
    configuredModel === "mistral-ocr-latest" ? [configuredModel] : [configuredModel, "mistral-ocr-latest"];
  let lastErr = "";

  for (const model of modelsToTry) {
    try {
      const res = await fetchImpl("https://api.mistral.ai/v1/ocr", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          document: {
            type: documentUrl.startsWith("data:application/pdf") || /\.pdf(\?|$)/i.test(documentUrl) ? "document_url" : "image_url",
            ...(documentUrl.startsWith("data:application/pdf") || /\.pdf(\?|$)/i.test(documentUrl)
              ? { document_url: documentUrl }
              : { image_url: documentUrl }),
          },
          include_blocks: true,
          confidence_scores_granularity: "block",
          table_format: "markdown",
        }),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        lastErr = `Mistral OCR HTTP ${res.status} (${model}): ${errText.slice(0, 200)}`;
        if ((res.status === 400 || res.status === 404) && model !== "mistral-ocr-latest") {
          continue; // Auto-retry mistral-ocr-latest on slug error
        }
        break;
      }

      const data = (await res.json()) as {
        model?: string;
        pages?: Array<{
          markdown?: string;
          blocks?: Array<{ confidence?: number; [k: string]: unknown }>;
          confidence_scores?: { average_page_confidence_score?: number };
        }>;
      };
      const pages = data.pages || [];
      const rawMarkdown = pages.map((p) => p.markdown || "").join("\n\n---\n\n").trim();
      const blocks = pages.flatMap((p) => p.blocks || []);
      const confScores = blocks
        .map((b) => (typeof b.confidence === "number" ? b.confidence : null))
        .filter((n): n is number => n !== null);
      const confidenceAvg = confScores.length
        ? round2(confScores.reduce((a, b) => a + b, 0) / confScores.length)
        : pages[0]?.confidence_scores?.average_page_confidence_score !== undefined
          ? round2(pages[0].confidence_scores.average_page_confidence_score)
          : null;

      const structuredInvoice = await structureInvoiceWithGemini(rawMarkdown, env, fetchImpl);
      const extractedTotalPln =
        typeof structuredInvoice?.totalPln === "number" && structuredInvoice.totalPln > 0
          ? round2(structuredInvoice.totalPln)
          : extractTotalPlnFromMarkdown(rawMarkdown);
      const { variancePln, status } = reconcile(extractedTotalPln);

      return {
        ok: true,
        model: data.model || model,
        pricePolicy: "keep_original_receipt_unit_price",
        separateServiceFees: true,
        rawMarkdown,
        blocks: blocks.slice(0, 100),
        confidenceAvg,
        extractedTotalPln,
        variancePln,
        reconcileStatus: status,
        fallbackUsed: false,
        structuredInvoice,
      };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : "network_error";
      break;
    }
  }

  const fallback = await runGeminiVisionOcrFallback(input, env, reconcile, fetchImpl, lastErr);
  if (fallback) return fallback;

  return {
    ok: false,
    model: configuredModel,
    rawMarkdown: "",
    blocks: [],
    confidenceAvg: null,
    extractedTotalPln: null,
    variancePln: null,
    reconcileStatus: "error",
    error: lastErr || "Mistral OCR failed",
  };
}

// ============================================================================
// 5. M2 — TikTok Shop Polska Multipack, Unit Economics & Paczkomat C Lock
// ============================================================================

export function isBlockedMultiSizeFashion(categoryOrName: string): boolean {
  return BLOCKED_FASHION_RE.test(categoryOrName || "");
}

export interface PaczkomatCCheckResult {
  ok: boolean;
  sortedDimsCm: [number, number, number];
  weightKg: number;
  penaltyRiskPln: number;
  violations: string[];
}

export function checkPaczkomatCLimits(
  lengthCm: number,
  widthCm: number,
  heightCm: number,
  weightKg: number,
): PaczkomatCCheckResult {
  const dims = [Number(lengthCm) || 0, Number(widthCm) || 0, Number(heightCm) || 0].sort((a, b) => b - a) as [
    number,
    number,
    number,
  ];
  const w = Number(weightKg) || 0;
  const violations: string[] = [];

  if (dims[0] <= 0 || dims[1] <= 0 || dims[2] <= 0 || w <= 0) {
    violations.push("DIMENSIONS_AND_WEIGHT_REQUIRED");
  }
  if (dims[0] >= M2_PACZKOMAT_C_LIMITS.maxLengthCm) {
    violations.push(`LENGTH_EXCEEDS_63CM (${dims[0]} cm >= 63 cm)`);
  }
  if (dims[1] >= M2_PACZKOMAT_C_LIMITS.maxWidthCm) {
    violations.push(`WIDTH_EXCEEDS_40CM (${dims[1]} cm >= 40 cm)`);
  }
  if (dims[2] >= M2_PACZKOMAT_C_LIMITS.maxHeightCm) {
    violations.push(`HEIGHT_EXCEEDS_37CM (${dims[2]} cm >= 37 cm)`);
  }
  if (w >= M2_PACZKOMAT_C_LIMITS.maxWeightKg) {
    violations.push(`WEIGHT_EXCEEDS_24KG (${w} kg >= 24 kg)`);
  }

  const ok = violations.length === 0;
  return {
    ok,
    sortedDimsCm: dims,
    weightKg: round2(w),
    penaltyRiskPln: ok ? 0 : M2_INPOST_PENALTY_PLN,
    violations,
  };
}

export interface M2UnitEconomicsInput {
  categoryMix: M2CategoryMix;
  units: number;
  costPerUnitPln: number;
  salePriceNettoPln: number;
  packagingCostPln?: number;
  shippingCostPln?: number;
  isPromo2Pct?: boolean;
  customPlatformFeePct?: number;
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  weightKg: number;
  productName?: string;
}

export interface M2UnitEconomicsResult {
  categoryMix: M2CategoryMix;
  fashionBlocked: boolean;
  units: number;
  goodsCostPln: number;
  salePriceNettoPln: number;
  platformFeePct: number;
  platformFeePln: number;
  paymentReservePct: number;
  paymentReservePln: number;
  packagingCostPln: number;
  shippingCostPln: number;
  netProfitPln: number;
  marginPct: number;
  breakEvenNettoPln: number;
  paczkomatC: PaczkomatCCheckResult;
  channelBCompare: {
    selmoLiveFeePct: number;
    selmoLiveFeePln: number;
    allegroBiznesFeePctEffective: number;
    allegroBiznesSavingsPln: number;
  };
}

export function calculateM2UnitEconomics(input: M2UnitEconomicsInput): M2UnitEconomicsResult {
  const mix = input.categoryMix in M2_TARGET_MIX ? input.categoryMix : "agd_small";
  const units = Math.max(1, Math.floor(Number(input.units) || 1));
  const costPerUnit = Math.max(0, Number(input.costPerUnitPln) || 0);
  const goodsCostPln = round2(units * costPerUnit);
  const salePriceNettoPln = Math.max(0, round2(Number(input.salePriceNettoPln) || 0));
  const packagingCostPln = Math.max(0, round2(Number(input.packagingCostPln) || 0));
  const shippingCostPln = Math.max(0, round2(Number(input.shippingCostPln) || 0));

  const standardFeePct =
    typeof input.customPlatformFeePct === "number" && input.customPlatformFeePct >= 5 && input.customPlatformFeePct <= 9
      ? input.customPlatformFeePct
      : M2_TARGET_MIX[mix].defaultFeePct;
  const platformFeePct = input.isPromo2Pct ? M2_PROMO_FEE_PCT : standardFeePct;
  const paymentReservePct = M2_PAYMENT_RESERVE_PCT;

  const platformFeePln = round2(salePriceNettoPln * (platformFeePct / 100));
  const paymentReservePln = round2(salePriceNettoPln * (paymentReservePct / 100));
  const netProfitPln = round2(
    salePriceNettoPln - goodsCostPln - platformFeePln - paymentReservePln - packagingCostPln - shippingCostPln,
  );
  const marginPct = salePriceNettoPln > 0 ? round2((netProfitPln / salePriceNettoPln) * 100) : 0;
  const feeRatio = (platformFeePct + paymentReservePct) / 100;
  const breakEvenNettoPln =
    feeRatio < 1 ? round2((goodsCostPln + packagingCostPln + shippingCostPln) / (1 - feeRatio)) : 0;

  const paczkomatC = checkPaczkomatCLimits(input.lengthCm, input.widthCm, input.heightCm, input.weightKg);
  const fashionBlocked = isBlockedMultiSizeFashion(input.productName || "");

  // Channel B comparison: Selmo Live 3% vs Allegro Biznes (-80% fee from 6th unit)
  const selmoLiveFeePct = 3.0;
  const selmoLiveFeePln = round2(salePriceNettoPln * 0.03);
  const unitSale = salePriceNettoPln / units;
  const stdAllegroPerUnit = unitSale * (standardFeePct / 100);
  const fullUnits = Math.min(5, units);
  const discountedUnits = Math.max(0, units - 5);
  const allegroTotalFee = round2(fullUnits * stdAllegroPerUnit + discountedUnits * stdAllegroPerUnit * 0.2);
  const allegroFullFee = round2(units * stdAllegroPerUnit);
  const allegroBiznesFeePctEffective =
    salePriceNettoPln > 0 ? round2((allegroTotalFee / salePriceNettoPln) * 100) : standardFeePct;
  const allegroBiznesSavingsPln = round2(Math.max(0, allegroFullFee - allegroTotalFee));

  return {
    categoryMix: mix,
    fashionBlocked,
    units,
    goodsCostPln,
    salePriceNettoPln,
    platformFeePct,
    platformFeePln,
    paymentReservePct,
    paymentReservePln,
    packagingCostPln,
    shippingCostPln,
    netProfitPln,
    marginPct,
    breakEvenNettoPln,
    paczkomatC,
    channelBCompare: {
      selmoLiveFeePct,
      selmoLiveFeePln,
      allegroBiznesFeePctEffective,
      allegroBiznesSavingsPln,
    },
  };
}

export function generateMultipackTiers(input: {
  parentSku: string;
  baseNamePl: string;
  categoryMix: M2CategoryMix;
  costPerUnitPln: number;
  anchorUnitPriceNettoPln: number;
  packUnits?: number;
  cartonUnits?: number;
  packDiscountPct?: number;
  cartonDiscountPct?: number;
  unitWeightKg: number;
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  packagingCostPln?: number;
  shippingCostPln?: number;
  isPromo2Pct?: boolean;
}) {
  const packUnits = Math.min(6, Math.max(4, Math.floor(Number(input.packUnits) || 6)));
  const cartonUnits = Math.min(24, Math.max(12, Math.floor(Number(input.cartonUnits) || 12)));
  const clampDiscountPct = (v: number | undefined): number => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(90, Math.max(0, round2(n))) : 0;
  };
  const packDiscountPct = clampDiscountPct(input.packDiscountPct);
  const cartonDiscountPct = clampDiscountPct(input.cartonDiscountPct);
  const baseSku = (input.parentSku || "SKU").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");

  const defs = [
    { tier: "anchor_1" as const, units: 1, suffix: "1C", discountPct: 0, weightFactor: 1.0 },
    { tier: "pack_4_6" as const, units: packUnits, suffix: `${packUnits}C`, discountPct: packDiscountPct, weightFactor: packUnits },
    { tier: "carton_12_24" as const, units: cartonUnits, suffix: `${cartonUnits}C`, discountPct: cartonDiscountPct, weightFactor: cartonUnits },
  ];

  return defs.map((d) => {
    const grossOriginal = round2(input.anchorUnitPriceNettoPln * d.units);
    const salePrice = d.discountPct > 0 ? round2(grossOriginal * (1 - d.discountPct / 100)) : grossOriginal;
    const totalWeight = round2(input.unitWeightKg * d.weightFactor + 0.3);
    const econ = calculateM2UnitEconomics({
      categoryMix: input.categoryMix,
      units: d.units,
      costPerUnitPln: input.costPerUnitPln,
      salePriceNettoPln: salePrice,
      packagingCostPln: input.packagingCostPln ?? (d.units === 1 ? 2.5 : d.units <= 6 ? 4.5 : 7.0),
      shippingCostPln: input.shippingCostPln ?? (d.units === 1 ? 11.99 : d.units <= 6 ? 14.99 : 18.99),
      isPromo2Pct: input.isPromo2Pct,
      lengthCm: input.lengthCm,
      widthCm: input.widthCm,
      heightCm: input.heightCm,
      weightKg: totalWeight,
      productName: input.baseNamePl,
    });
    return {
      tier: d.tier,
      sku: `${baseSku}-${d.suffix}`,
      namePl: `${input.baseNamePl} (${d.units} szt.)`,
      units: d.units,
      discountPct: d.discountPct,
      pricePolicy: "keep_original_netto" as const,
      lengthCm: input.lengthCm,
      widthCm: input.widthCm,
      heightCm: input.heightCm,
      weightKg: totalWeight,
      economics: econ,
    };
  });
}

// ============================================================================
// 6. 3-Layer Legal Firewall & Channel A / B Segregation
// ============================================================================

const ART305_PWP_BANNED_RE =
  /\b(?:dupe|1\s*:\s*1|replika|replica|podróbka|podrobka|fake|mirror\s*quality|aaa\+|aa\+|a\+\+|premium\s*fake|klon|inspired\s*by|mystery\s*box|louis\s*vuitton|gucci|chanel|dior|prada|hermes|hermès|balenciaga|burberry|fendi|versace|nike|adidas|puma|jordan|yeezy|monogram|disney|mickey|minnie|pokemon|pokémon|pikachu|sanrio|hello\s*kitty|kuromi|lego|marvel|spider-?man|barbie|harry\s*potter|naruto|paw\s*patrol|psi\s*patrol)\b/i;

const EU_1007_ABBREV_RE = /\b(?:cot\.?|poly\.?|visc\.?|elast\.?|baw\.?|pol\.?|spandex)\b/i;
const EU_1007_VALID_PL_RE = /\b(?:bawełna|bawelna|poliester|wiskoza|elastan)\b/i;

const CHANNEL_A_FORBIDDEN_RE =
  /(?:https?:\/\/|www\.|mixhurtwolka\.shop|whatsapp|wa\.me|messenger|m\.me|telegram|t\.me|viber|instagram\.com|facebook\.com|fb\.com|ulotka|flyer|qr\s*kod|qr\s*code|wizytówka|wizytowka|(?:\+?\d[\d\s\-()]{7,}\d))/gi;

const CHANNEL_A_KNIFE_RE =
  /\b(?:nóż\s*do\s*tapet|noz\s*do\s*tapet|dao\s*rọc\s*giấy|box\s*cutter|utility\s*knife|stanley\s*knife|nożyk\s*tapicerski|nozyk)\b/i;

export interface GpsrComplianceFields {
  categoryMix: M2CategoryMix;
  manufacturerName: string;
  manufacturerAddress: string;
  manufacturerEmail?: string;
  euResponsiblePerson: string;
  ceMarked: boolean;
  en71Certified: boolean;
  rohsCertified: boolean;
  safetyWarningsPl: string;
}

export interface ThreeLayerFirewallInput {
  channel: "A_tiktok" | "B_web_fb_selmo_allegro";
  title: string;
  description?: string;
  scriptOrCaption?: string;
  isShortVideo?: boolean;
  hasAigcLabel?: boolean;
  isLiveStream?: boolean;
  liveUsesHumanOnly?: boolean;
  liveUsesAiVoice?: boolean;
  liveUsesUtilityKnife?: boolean;
  boxContainsQrOrFlyer?: boolean;
  gpsr: GpsrComplianceFields;
  imageBase64?: string;
  imageMimeType?: string;
}

export interface ThreeLayerFirewallResult {
  allowed: boolean;
  layer1IpArt305: { passed: boolean; reasons: string[]; modelUsed: string };
  layer2GpsrPl: { passed: boolean; missingFields: string[] };
  layer3ChannelFirewall: { passed: boolean; violations: string[] };
  allReasons: string[];
}

export function evaluateThreeLayerFirewallSync(input: ThreeLayerFirewallInput): ThreeLayerFirewallResult {
  const combinedText = [input.title, input.description, input.scriptOrCaption].filter(Boolean).join("\n");

  // Layer 1 — Art. 305 PWP (counterfeit logos, monograms, copyrighted characters, dupe/1:1/mystery box)
  const ipReasons: string[] = [];
  const ipMatch = combinedText.match(ART305_PWP_BANNED_RE);
  if (ipMatch) {
    ipReasons.push(`ART_305_PWP_TERM: "${ipMatch[0]}"`);
  }
  const eu1007Match = combinedText.match(EU_1007_ABBREV_RE);
  if (eu1007Match && !EU_1007_VALID_PL_RE.test(combinedText)) {
    ipReasons.push(`EU_1007_2011_TEXTILE_LABEL: "${eu1007Match[0]}" (wymagane pełne nazwy: bawełna, poliester, wiskoza, elastan)`);
  }

  // Layer 2 — Mandatory Polish GPSR / CE / EN 71 / RoHS
  const missingFields: string[] = [];
  const g = input.gpsr;
  if (!g.manufacturerName?.trim()) missingFields.push("manufacturer_name");
  if (!g.manufacturerAddress?.trim()) missingFields.push("manufacturer_address");
  if (!g.euResponsiblePerson?.trim()) missingFields.push("eu_responsible_person");
  if (!g.safetyWarningsPl?.trim()) missingFields.push("safety_warnings_pl");
  if (g.categoryMix === "agd_small") {
    if (!g.ceMarked) missingFields.push("CE");
    if (!g.rohsCertified) missingFields.push("RoHS");
  }
  if (g.categoryMix === "toys") {
    if (!g.ceMarked) missingFields.push("CE");
    if (!g.en71Certified) missingFields.push("EN_71");
  }

  // Layer 3 — Channel A (TikTok Shop Polska) vs Channel B segregation
  const chViolations: string[] = [];
  if (input.channel === "A_tiktok") {
    if (isBlockedMultiSizeFashion(`${input.title} ${input.description || ""}`)) {
      chViolations.push("CHANNEL_A_BLOCK_MULTISIZE_FASHION");
    }
    const leakMatches = combinedText.match(CHANNEL_A_FORBIDDEN_RE);
    if (leakMatches?.length) {
      chViolations.push(`CHANNEL_A_EXTERNAL_LEAK: ${Array.from(new Set(leakMatches)).slice(0, 5).join(", ")}`);
    }
    if (input.boxContainsQrOrFlyer) {
      chViolations.push("CHANNEL_A_QR_OR_FLYER_IN_BOX");
    }
    if (input.isShortVideo && !input.hasAigcLabel) {
      chViolations.push("CHANNEL_A_SHORT_VIDEO_REQUIRES_AIGC_LABEL");
    }
    if (input.isLiveStream) {
      if (input.liveUsesHumanOnly === false || input.liveUsesAiVoice) {
        chViolations.push("CHANNEL_A_LIVE_REQUIRES_100PCT_HUMAN_NO_AI_VOICE");
      }
      if (input.liveUsesUtilityKnife || CHANNEL_A_KNIFE_RE.test(combinedText)) {
        chViolations.push("CHANNEL_A_LIVE_FORBIDS_UTILITY_KNIFE");
      }
    } else if (CHANNEL_A_KNIFE_RE.test(combinedText)) {
      chViolations.push("CHANNEL_A_FORBIDS_UTILITY_KNIFE");
    }
  }

  const l1Passed = ipReasons.length === 0;
  const l2Passed = missingFields.length === 0;
  const l3Passed = chViolations.length === 0;

  return {
    allowed: l1Passed && l2Passed && l3Passed,
    layer1IpArt305: { passed: l1Passed, reasons: ipReasons, modelUsed: "rules-art305-v1" },
    layer2GpsrPl: { passed: l2Passed, missingFields },
    layer3ChannelFirewall: { passed: l3Passed, violations: chViolations },
    allReasons: [
      ...ipReasons,
      ...missingFields.map((f) => `GPSR_MISSING:${f}`),
      ...chViolations,
    ],
  };
}

export async function evaluateThreeLayerFirewallWithVision(
  input: ThreeLayerFirewallInput,
  env: AiProviderEnv,
  fetchImpl?: typeof fetch,
): Promise<ThreeLayerFirewallResult> {
  const base = evaluateThreeLayerFirewallSync(input);
  if (!input.imageBase64 || (!env.GEMINI_API_KEY && !env.ANTHROPIC_API_KEY)) {
    return base;
  }

  const aiRes = await runFastEcosystemAI(
    [
      { type: "image", data: input.imageBase64, mime_type: input.imageMimeType || "image/jpeg" },
      {
        type: "text",
        text:
          `Inspect this product image for Polish IP law Art. 305 PWP counterfeit/trademark/copyright risks. ` +
          `Flag ANY luxury brand logo, monogram (LV, GG, CC, etc.), sports brand swoosh/3-stripes, copyrighted cartoon/toy character (Disney, Pokemon, Sanrio, Lego, Marvel), or visible knife/QR code/phone number. ` +
          `Respond ONLY JSON: {"blocked":false,"reasons":[],"hasQrOrPhone":false,"hasUtilityKnife":false}.`,
      },
    ],
    "Strict IP & TikTok Shop Poland compliance vision auditor. JSON only.",
    env,
    { fetchImpl, responseJson: true },
  );

  if (!aiRes.ok) {
    base.layer1IpArt305.modelUsed = `rules-art305-v1 (vision-unavailable)`;
    return base;
  }

  base.layer1IpArt305.modelUsed = aiRes.model;
  try {
    const cleaned = aiRes.text.replace(/^```json\s*/i, "").replace(/```\s*$/, "").trim();
    const parsed = JSON.parse(cleaned) as {
      blocked?: boolean;
      reasons?: string[];
      hasQrOrPhone?: boolean;
      hasUtilityKnife?: boolean;
    };
    if (parsed.blocked) {
      base.layer1IpArt305.passed = false;
      const rs = (parsed.reasons || ["VISION_IP_VIOLATION"]).map((r) => `VISION_ART305: ${String(r)}`);
      base.layer1IpArt305.reasons.push(...rs);
      base.allReasons.push(...rs);
    }
    if (input.channel === "A_tiktok" && parsed.hasQrOrPhone) {
      base.layer3ChannelFirewall.passed = false;
      base.layer3ChannelFirewall.violations.push("VISION_CHANNEL_A_QR_OR_PHONE");
      base.allReasons.push("VISION_CHANNEL_A_QR_OR_PHONE");
    }
    if (input.channel === "A_tiktok" && parsed.hasUtilityKnife) {
      base.layer3ChannelFirewall.passed = false;
      base.layer3ChannelFirewall.violations.push("VISION_CHANNEL_A_UTILITY_KNIFE");
      base.allReasons.push("VISION_CHANNEL_A_UTILITY_KNIFE");
    }
    base.allowed =
      base.layer1IpArt305.passed &&
      base.layer2GpsrPl.passed &&
      base.layer3ChannelFirewall.passed;
  } catch {
    // Keep rule-based result
  }
  return base;
}

// ============================================================================
// 7. Signed Webhook Dispatcher (n8n Community Hetzner CX23, Easyitem, Sellasist)
// ============================================================================

export async function signHmacSha256Hex(secret: string, body: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(body));
  return toHex(sig);
}

export async function dispatchEcosystemWebhook(params: {
  target: WebhookTarget;
  endpointUrl: string;
  eventType: string;
  payload: Record<string, unknown>;
  signingSecret?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; httpStatus: number | null; error: string }> {
  const url = (params.endpointUrl || "").trim();
  if (!url) return { ok: false, httpStatus: null, error: "MISSING_WEBHOOK_URL" };
  if (isBannedOmsUrl(url)) {
    return { ok: false, httpStatus: null, error: "BLOCKED_BASE_COM_FEE_TRAP" };
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return { ok: false, httpStatus: null, error: "INVALID_URL_SCHEME" };
    }
  } catch {
    return { ok: false, httpStatus: null, error: "INVALID_URL" };
  }

  const body = JSON.stringify({
    target: params.target,
    event: params.eventType,
    timestamp: new Date().toISOString(),
    data: params.payload,
  });
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-MHW-Target": params.target,
    "X-MHW-Event": params.eventType,
  };
  if (params.signingSecret?.trim()) {
    headers["X-MHW-Signature"] = `sha256=${await signHmacSha256Hex(params.signingSecret.trim(), body)}`;
  }

  const fetchImpl = params.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(parsed.toString(), { method: "POST", headers, body });
    return {
      ok: res.ok,
      httpStatus: res.status,
      error: res.ok ? "" : `HTTP_${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      httpStatus: null,
      error: err instanceof Error ? err.message : "network_error",
    };
  }
}

// ============================================================================
// 8. Expert Extensions — DPD Pickup, Parallel Unit Economics + ROAS/CPA,
//    A6 Polish GPSR Thermal Slip, Video Hooks (#AIGC), Sellasist XML Feed
// ============================================================================

export const M2_DPD_PICKUP_LIMITS = {
  maxLengthCm: 59,
  maxWidthCm: 50,
  maxHeightCm: 44,
  maxWeightKg: 19.5,
} as const;

export function checkDpdPickupLimits(
  lengthCm: number,
  widthCm: number,
  heightCm: number,
  weightKg: number,
): { ok: boolean; sortedDimsCm: [number, number, number]; weightKg: number; violations: string[] } {
  const dims = [Number(lengthCm) || 0, Number(widthCm) || 0, Number(heightCm) || 0].sort((a, b) => b - a) as [
    number,
    number,
    number,
  ];
  const w = Number(weightKg) || 0;
  const violations: string[] = [];
  if (dims[0] <= 0 || dims[1] <= 0 || dims[2] <= 0 || w <= 0) violations.push("DIMENSIONS_AND_WEIGHT_REQUIRED");
  if (dims[0] > M2_DPD_PICKUP_LIMITS.maxLengthCm) violations.push(`DPD_LENGTH_GT_59CM (${dims[0]} cm)`);
  if (dims[1] > M2_DPD_PICKUP_LIMITS.maxWidthCm) violations.push(`DPD_WIDTH_GT_50CM (${dims[1]} cm)`);
  if (dims[2] > M2_DPD_PICKUP_LIMITS.maxHeightCm) violations.push(`DPD_HEIGHT_GT_44CM (${dims[2]} cm)`);
  if (w > M2_DPD_PICKUP_LIMITS.maxWeightKg) violations.push(`DPD_WEIGHT_GT_19_5KG (${w} kg)`);
  return { ok: violations.length === 0, sortedDimsCm: dims, weightKg: round2(w), violations };
}

export interface M2ComparisonColumn {
  label: string;
  platformFeePct: number;
  platformFeePln: number;
  paymentReservePct: number;
  paymentReservePln: number;
  expectedReturnCostPln: number;
  netContributionPln: number;
  marginPct: number;
  maxCpaPln: number;
  roasBreakEvenAds: number | null;
}

export function calculateM2Comparison(input: {
  categoryMix: M2CategoryMix;
  units: number;
  costPerUnitPln: number;
  salePriceNettoPln: number;
  packagingCostPln?: number;
  shippingCostPln?: number;
  includePaymentReserve?: boolean;
  returnRatePct?: number;
  returnCogsDepreciationPct?: number;
  returnHandlingFeePln?: number;
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  weightKg: number;
  productName?: string;
}) {
  const mix = input.categoryMix in M2_TARGET_MIX ? input.categoryMix : "agd_small";
  const units = Math.max(1, Math.floor(Number(input.units) || 1));
  const goodsCostPln = round2(units * Math.max(0, Number(input.costPerUnitPln) || 0));
  const sale = Math.max(0, round2(Number(input.salePriceNettoPln) || 0));
  const pack = Math.max(0, round2(Number(input.packagingCostPln ?? (units <= 1 ? 2.5 : units <= 6 ? 4.5 : 7))));
  const ship = Math.max(0, round2(Number(input.shippingCostPln ?? (units <= 1 ? 11.99 : units <= 6 ? 14.99 : 18.99))));
  const reservePct = input.includePaymentReserve === false ? 0 : M2_PAYMENT_RESERVE_PCT;
  const returnRate = Math.min(100, Math.max(0, Number(input.returnRatePct ?? (mix === "agd_small" ? 3 : mix === "toys" ? 2.5 : 5)))) / 100;
  const cogsDepr = Math.min(100, Math.max(0, Number(input.returnCogsDepreciationPct ?? 15))) / 100;
  const returnHandling = Math.max(0, Number(input.returnHandlingFeePln ?? 25));
  const expectedReturnCostPln = round2(returnRate * (goodsCostPln * cogsDepr + returnHandling));

  const buildCol = (label: string, feePct: number): M2ComparisonColumn => {
    const platformFeePln = round2(sale * (feePct / 100));
    const paymentReservePln = round2(sale * (reservePct / 100));
    const netContributionPln = round2(sale - goodsCostPln - pack - ship - platformFeePln - paymentReservePln - expectedReturnCostPln);
    const marginPct = sale > 0 ? round2((netContributionPln / sale) * 100) : 0;
    const maxCpaPln = round2(Math.max(0, netContributionPln));
    const roasBreakEvenAds = maxCpaPln > 0 ? round2(sale / maxCpaPln) : null;
    return {
      label,
      platformFeePct: feePct,
      platformFeePln,
      paymentReservePct: reservePct,
      paymentReservePln,
      expectedReturnCostPln,
      netContributionPln,
      marginPct,
      maxCpaPln,
      roasBreakEvenAds,
    };
  };

  const standardFeePct = mix === "agd_small" ? 5 : 9;
  const promo2pct = buildCol("Ưu đãi 2% (90 ngày)", 2);
  const standard = buildCol(mix === "agd_small" ? "Phí chuẩn 5% AGD" : "Phí chuẩn 9% Khác", standardFeePct);

  return {
    categoryMix: mix,
    units,
    goodsCostPln,
    salePriceNettoPln: sale,
    packagingCostPln: pack,
    shippingCostPln: ship,
    expectedReturnRatePct: round2(returnRate * 100),
    returnCogsDepreciationPct: round2(cogsDepr * 100),
    returnHandlingFeePln: returnHandling,
    fashionBlocked: isBlockedMultiSizeFashion(input.productName || ""),
    highReturnWarning: returnRate >= 0.12,
    paczkomatC: checkPaczkomatCLimits(input.lengthCm, input.widthCm, input.heightCm, input.weightKg),
    dpdPickup: checkDpdPickupLimits(input.lengthCm, input.widthCm, input.heightCm, input.weightKg),
    promo2pct,
    standard,
  };
}

const REVIEW_BEG_RE = /\b(?:zostaw\s+opini[ęe]\s*)?(?:5\s*(?:gwiazd\w*|sao|star\w*)|oce[ńn]\s*nas|zostaw\s*opini[ęe]|[đd][áa]nh\s*gi[áa]\s*5|review\s*5)\b/gi;

export function sanitizeChannelAText(raw: string): string {
  return String(raw || "")
    .replace(CHANNEL_A_FORBIDDEN_RE, "")
    .replace(REVIEW_BEG_RE, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function buildA6GpsrSlip(input: {
  sku: string;
  productNamePl: string;
  batchCode?: string;
  manufacturerName: string;
  manufacturerAddress: string;
  euResponsiblePerson: string;
  ceMarked: boolean;
  en71Certified: boolean;
  rohsCertified: boolean;
  safetyWarningsPl: string;
}) {
  const cleanName = sanitizeChannelAText(input.productNamePl);
  const cleanWarnings = sanitizeChannelAText(input.safetyWarningsPl);
  const cleanMfr = sanitizeChannelAText(input.manufacturerName);
  const cleanAddr = sanitizeChannelAText(input.manufacturerAddress);
  const cleanEuRep = sanitizeChannelAText(input.euResponsiblePerson);
  const marks = [
    input.ceMarked ? "CE" : "",
    input.en71Certified ? "EN 71" : "",
    input.rohsCertified ? "RoHS" : "",
  ].filter(Boolean);
  return {
    format: "A6 (105x148 mm) — Kênh A TikTok Shop Polska (0 link/SĐT/QR/tờ rơi)",
    sku: input.sku.toUpperCase(),
    batchCode: (input.batchCode || `LOT-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}`).slice(0, 40),
    productNamePl: cleanName,
    marks,
    manufacturerName: cleanMfr,
    manufacturerAddress: cleanAddr,
    euResponsiblePerson: cleanEuRep,
    safetyWarningsPl: cleanWarnings,
    strippedExternalLeaks:
      cleanWarnings !== (input.safetyWarningsPl || "").trim() ||
      cleanName !== (input.productNamePl || "").trim(),
  };
}

export function generateShortVideoHooksPl(title: string, categoryMix: M2CategoryMix) {
  const clean = sanitizeChannelAText(title) || "ten produkt";
  const angle =
    categoryMix === "agd_small"
      ? "oszczędza czas w kuchni każdego dnia"
      : categoryMix === "toys"
        ? "hit prezentowy bez logo i z certyfikatem EN 71"
        : "elegancki zestaw na co dzień w cenie pakietowej";
  return {
    aigcReminder: "BẮT BUỘC bật công tắc #AIGC nếu video có hình ảnh/giọng tạo bởi AI (chỉ áp dụng video ngắn).",
    liveReminder: "LIVE: 100% người thật, KHÔNG giọng AI, KHÔNG âm thanh ghi sẵn, KHÔNG ảnh tĩnh >50% khung, CẤT dao rọc giấy khỏi bàn quay.",
    hooks: [
      `Nie przepłacaj w detalu — zobacz, jak ${clean} (${angle}) sprawdza się w teście 10 sekund! #AIGC`,
      `3 powody, dlaczego ${clean} znika z półek w tym tygodniu — numer 2 zaskakuje najbardziej. #AIGC`,
      `Pakiet hurtowy czy 1 sztuka na próbę? Pokazuję realną jakość ${clean} bez filtrów. #AIGC`,
    ],
  };
}

function xmlEsc(s: string): string {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function buildSellasistXmlFeed(
  items: Array<{ sku: string; name: string; category: string; priceNetto: number; stock: string; imageUrl?: string }>,
  options?: { allegroBiznesQty6DiscountPct?: number },
): string {
  const updated = new Date().toISOString();
  const rawPct = Number(options?.allegroBiznesQty6DiscountPct ?? 0);
  const discountPct = Number.isFinite(rawPct) ? Math.min(90, Math.max(0, round2(rawPct))) : 0;
  const rows = items.map((it) => {
    const unit = round2(Math.max(0, Number(it.priceNetto) || 0));
    const bulk6Price = discountPct > 0 ? round2(unit * (1 - discountPct / 100)) : unit;
    const qty = /wyprzed|brak|niedost/i.test(it.stock || "") ? 0 : 50;
    return `  <product>\n    <sku>${xmlEsc(it.sku)}</sku>\n    <name>${xmlEsc(it.name)}</name>\n    <category>${xmlEsc(it.category)}</category>\n    <stock>${qty}</stock>\n    <price_netto>${unit.toFixed(2)}</price_netto>\n    <allegro_biznes_qty6_discount_pct>${discountPct}</allegro_biznes_qty6_discount_pct>\n    <allegro_biznes_qty6_price_netto>${bulk6Price.toFixed(2)}</allegro_biznes_qty6_price_netto>\n    <selmo_live_fee_pct>3</selmo_live_fee_pct>${it.imageUrl ? `\n    <image>${xmlEsc(it.imageUrl)}</image>` : ""}\n  </product>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<offer platform="sellasist" updated="${updated}" price_policy="keep_original_netto" allegro_biznes_min_discount_qty6="${discountPct}%">\n${rows.join("\n")}\n</offer>\n`;
}
