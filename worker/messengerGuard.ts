/**
 * Messenger AI 24/7 guardrails & controlled B2B net quote helper.
 *
 * Rules confirmed by shop owner:
 * - EU AI Act Art. 50: disclose AI assistant transparently on first turn.
 * - Controlled net quotes are allowed ONLY in private Messenger chat when:
 *     - product is in stock and has pack_price > 0
 *     - bot_reply_mode is not HOLD / ASK_ADMIN / OUT_OF_STOCK
 *     - effective discounted pack price >= min_floor_price (hard floor!)
 * - Volume discount preserves the existing formula: 3+ cartons = -5%, 10+ cartons = -10%.
 * - Output Guard Regex strips/redacts supplier domains and internal cost/warehouse fields.
 */

export type MessengerLang = "pl" | "vi" | "en";

export const MESSENGER_TAKEOVER_HOURS = 0.5; // 30 minutes pause after manual admin reply

export const EU_AI_DISCLOSURE: Record<MessengerLang, string> = {
  pl: "Informacja: Rozmawiasz z automatycznym asystentem AI Mix Hurt Wolka. W razie potrzeby konsultant przejmie rozmowę.",
  vi: "Lưu ý: Bạn đang trò chuyện với Trợ lý AI tự động của Mix Hurt Wolka. Nhân viên sẽ hỗ trợ trực tiếp ngay khi cần.",
  en: "Notice: You are chatting with the automated AI assistant of Mix Hurt Wolka. A human consultant can take over anytime.",
};

const INTERNAL_LEAK_PATTERNS: ReadonlyArray<RegExp> = [
  /\bsupplier_unit_netto\b/gi,
  /\bmin_floor_price\b/gi,
  /\bcost_price\b/gi,
  /\bwholesale_cost\b/gi,
  /\bpurchase_price\b/gi,
  /\bcena\s+zakupu\b/gi,
  /\bmarża\s+własna\b/gi,
  /\bgiá\s+vốn\b/gi,
  /\bsđt\s+nguồn\b/gi,
  /\b(?:hala|boks|stoisko)\s*(?:GD\s*[1-6]|EACC|ASG|EUROPEAN|PCH|[A-Z]{1,3}\s*\d{1,3}|\d{1,3})\b/gi,
  /\bquầy\s*(?:[A-Z]{1,3}\s*\d{1,3}|\d{1,3})\b/gi,
  /\b(?:chợ\s*đêm|GD[1-6]|EACC)\b/gi,
];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Append EU AI Act Art. 50 disclosure only on the first assistant turn of a conversation.
 */
export function prependAiDisclosureIfFirstTurn(
  reply: string,
  history: ReadonlyArray<{ role: string; content: string }>,
  language: MessengerLang,
): string {
  const trimmed = (reply || "").trim();
  const hasPriorAssistant = history.some((m) => m.role === "assistant");
  if (hasPriorAssistant) return trimmed;
  const disclosure = EU_AI_DISCLOSURE[language] ?? EU_AI_DISCLOSURE.pl;
  if (trimmed.toLowerCase().includes("asystentem ai") ||
      trimmed.toLowerCase().includes("trợ lý ai") ||
      trimmed.toLowerCase().includes("ai assistant")) {
    return trimmed;
  }
  return trimmed ? `${disclosure}\n\n${trimmed}` : disclosure;
}

export interface SanitizeResult {
  text: string;
  redacted: boolean;
  hits: string[];
}

const compiledDomainRegexCache = new Map<string, { urlRe: RegExp; bareRe: RegExp }>();

function getCompiledDomainRegex(domain: string): { urlRe: RegExp; bareRe: RegExp } {
  const existing = compiledDomainRegexCache.get(domain);
  if (existing) {
    existing.urlRe.lastIndex = 0;
    existing.bareRe.lastIndex = 0;
    return existing;
  }
  const escaped = escapeRegex(domain);
  const compiled = {
    urlRe: new RegExp(`https?:\\/\\/[^\\s]*${escaped}[^\\s]*`, "gi"),
    bareRe: new RegExp(escaped, "gi"),
  };
  if (compiledDomainRegexCache.size < 256) {
    compiledDomainRegexCache.set(domain, compiled);
  }
  return compiled;
}

/**
 * Output Guard Regex: redact supplier domains and internal warehouse/cost markers
 * before any AI message is stored or sent to a customer.
 */
export function sanitizeMessengerOutput(
  text: string,
  blockedDomains: readonly string[],
): SanitizeResult {
  let out = String(text || "");
  const hits: string[] = [];

  for (const rawDomain of blockedDomains) {
    const domain = String(rawDomain || "").trim().toLowerCase().replace(/^https?:\/\//, "").split("/")[0];
    if (!domain) continue;
    const { urlRe, bareRe } = getCompiledDomainRegex(domain);
    if (urlRe.test(out)) {
      hits.push(`domain_url:${domain}`);
      urlRe.lastIndex = 0;
      out = out.replace(urlRe, "[link usunięty]");
    }
    if (bareRe.test(out)) {
      hits.push(`domain:${domain}`);
      bareRe.lastIndex = 0;
      out = out.replace(bareRe, "[źródło wewnętrzne]");
    }
  }

  for (const pattern of INTERNAL_LEAK_PATTERNS) {
    pattern.lastIndex = 0;
    if (pattern.test(out)) {
      hits.push(`internal:${pattern.source}`);
      pattern.lastIndex = 0;
      out = out.replace(pattern, "[dane wewnętrzne]");
    }
  }

  return { text: out.trim(), redacted: hits.length > 0, hits };
}

/**
 * Extract likely SKU codes from a customer message (e.g. "MHW-1234", "AB1234").
 */
export function extractSkuCandidates(text: string): string[] {
  const matches = String(text || "").toUpperCase().match(/\b[A-Z]{2,6}-?[0-9][A-Z0-9-]{1,16}\b/g) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of matches) {
    if (!seen.has(m)) {
      seen.add(m);
      out.push(m);
    }
    if (out.length >= 3) break;
  }
  return out;
}

export interface QuoteProduct {
  sku: string;
  name: string;
  pack_size: number;
  pack_price: number | null;
  min_floor_price: number | null;
  stock?: string | null;
  stock_status?: string | null;
  bot_reply_mode?: string | null;
}

export type QuoteAction = "AUTO_QUOTE" | "BELOW_FLOOR_ASK_ADMIN" | "ASK_ADMIN" | "OUT_OF_STOCK";

export interface ControlledQuoteResult {
  action: QuoteAction;
  sku: string;
  name: string;
  cartons: number;
  packSize: number;
  basePackPriceNetPln: number | null;
  discountRate: number;
  effectivePackPriceNetPln: number | null;
  unitPriceNetPln: number | null;
  totalNetPln: number | null;
  summary: string;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Preserves the repository's existing volume discount formula:
 * - 10+ cartons: 10%
 * - 3+ cartons: 5%
 * - <3 cartons: 0%
 */
export function existingVolumeDiscountRate(cartons: number): number {
  if (cartons >= 10) return 0.1;
  if (cartons >= 3) return 0.05;
  return 0;
}

export function buildControlledNetQuote(
  product: QuoteProduct,
  requestedCartons: number = 1,
): ControlledQuoteResult {
  const cartons = Math.max(1, Math.min(5000, Math.floor(Number(requestedCartons) || 1)));
  const stockLower = String(product.stock || "").trim().toLowerCase();
  const statusUpper = String(product.stock_status || "").trim().toUpperCase();
  const modeUpper = String(product.bot_reply_mode || "AUTO_QUOTE").trim().toUpperCase();
  const basePrice = Number(product.pack_price);
  const packSize = Math.max(1, Number(product.pack_size) || 1);
  const floor = product.min_floor_price !== null && product.min_floor_price !== undefined
    ? Number(product.min_floor_price)
    : null;

  if (stockLower === "wyprzedany" || statusUpper === "HẾT HÀNG" || modeUpper === "OUT_OF_STOCK") {
    return {
      action: "OUT_OF_STOCK",
      sku: product.sku,
      name: product.name,
      cartons,
      packSize,
      basePackPriceNetPln: null,
      discountRate: 0,
      effectivePackPriceNetPln: null,
      unitPriceNetPln: null,
      totalNetPln: null,
      summary: `SKU ${product.sku} (${product.name}): obecnie brak na stanie.`,
    };
  }

  if (!Number.isFinite(basePrice) || basePrice <= 0 || modeUpper === "HOLD" || modeUpper === "ASK_ADMIN") {
    return {
      action: "ASK_ADMIN",
      sku: product.sku,
      name: product.name,
      cartons,
      packSize,
      basePackPriceNetPln: Number.isFinite(basePrice) && basePrice > 0 ? round2(basePrice) : null,
      discountRate: 0,
      effectivePackPriceNetPln: null,
      unitPriceNetPln: null,
      totalNetPln: null,
      summary: `SKU ${product.sku} (${product.name}): wymaga potwierdzenia ceny przez konsultanta.`,
    };
  }

  const discountRate = existingVolumeDiscountRate(cartons);
  const effectivePack = round2(basePrice * (1 - discountRate));
  if (floor !== null && Number.isFinite(floor) && effectivePack < floor) {
    return {
      action: "BELOW_FLOOR_ASK_ADMIN",
      sku: product.sku,
      name: product.name,
      cartons,
      packSize,
      basePackPriceNetPln: round2(basePrice),
      discountRate,
      effectivePackPriceNetPln: effectivePack,
      unitPriceNetPln: null,
      totalNetPln: null,
      summary: `SKU ${product.sku} (${product.name}): cena po rabacie wymaga weryfikacji przez konsultanta.`,
    };
  }

  const unitPrice = round2(effectivePack / packSize);
  const totalNet = round2(effectivePack * cartons);
  return {
    action: "AUTO_QUOTE",
    sku: product.sku,
    name: product.name,
    cartons,
    packSize,
    basePackPriceNetPln: round2(basePrice),
    discountRate,
    effectivePackPriceNetPln: effectivePack,
    unitPriceNetPln: unitPrice,
    totalNetPln: totalNet,
    summary:
      `SKU ${product.sku} (${product.name}): ${effectivePack.toFixed(2)} PLN netto / karton ` +
      `(${packSize} szt., ~${unitPrice.toFixed(2)} PLN/szt. netto). ` +
      `Dla ${cartons} kart.: ${totalNet.toFixed(2)} PLN netto` +
      (discountRate > 0 ? ` (rabat ${Math.round(discountRate * 100)}%).` : "."),
  };
}
