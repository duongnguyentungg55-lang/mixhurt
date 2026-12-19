import { fromHex, toHex } from "./security";

export const VALID_CATEGORIES = [
  "Odzież",
  "Piżamy i Bielizna",
  "Obuwie",
  "Torebki i Plecaki",
  "Biżuteria",
  "Rękawiczki",
  "Skarpety",
  "Akcesoria",
  "Perfumy, Kosmetyki i Zapachy",
  "AGD",
  "Zabawki",
  "Prezenty",
  "Kolekcja Świąteczna",
  "Palety i Kartony",
] as const;

export type StoreCategory = (typeof VALID_CATEGORIES)[number];

export interface ViberExtractedProduct {
  isProduct: boolean;
  ocrText: string;
  name: string;
  sku: string;
  category: StoreCategory;
  supplierUnitPrice: number | null;
  priceType: "per_pack" | "per_piece";
  supplierPackPrice: number | null;
  currency: "PLN" | "EUR" | "USD" | "VND" | "UNKNOWN";
  packSize: number;
  variant: string;
  badge: "" | "NOWOŚĆ" | "BESTSELLER" | "HIT SEZONU";
  desc: string;
  aiUsed: boolean;
  model: string;
  confidence: "high" | "medium" | "low";
}

const PRODUCT_SCHEMA = {
  type: "object",
  properties: {
    isProduct: { type: "boolean" },
    ocrText: { type: "string" },
    name: { type: "string" },
    sku: { type: "string" },
    category: {
      type: "string",
      enum: [...VALID_CATEGORIES],
    },
    price: { type: ["number", "null"] },
    priceType: { type: "string", enum: ["per_pack", "per_piece"] },
    currency: { type: "string", enum: ["PLN", "EUR", "USD", "VND", "UNKNOWN"] },
    packSize: { type: ["integer", "null"] },
    variant: { type: "string" },
    badge: { type: "string", enum: ["", "NOWOŚĆ", "BESTSELLER", "HIT SEZONU"] },
    desc: { type: "string" },
  },
  required: ["isProduct", "ocrText", "name", "category", "priceType", "currency", "desc"],
};

const CATEGORY_PREFIX_MAP: Record<StoreCategory, string> = {
  Odzież: "ODZ",
  "Piżamy i Bielizna": "BIE",
  Obuwie: "OBU",
  "Torebki i Plecaki": "TOR",
  Biżuteria: "BIZ",
  Rękawiczki: "REK",
  Skarpety: "SKR",
  Akcesoria: "AKC",
  "Perfumy, Kosmetyki i Zapachy": "PRF",
  AGD: "AGD",
  Zabawki: "ZAB",
  Prezenty: "PRZ",
  "Kolekcja Świąteczna": "SW",
  "Palety i Kartony": "PAL",
};

export function normalizeCategory(raw: string | undefined, fallback: StoreCategory): StoreCategory {
  const clean = (raw || "").trim();
  for (const cat of VALID_CATEGORIES) {
    if (cat.toLowerCase() === clean.toLowerCase()) return cat;
  }
  return fallback;
}

export function generateAutoSku(category: StoreCategory, seedText = ""): string {
  const prefix = CATEGORY_PREFIX_MAP[category] || "MIX";
  const match = /\b([A-Z]{2,5}[-_ ]?\d{2,6})\b/i.exec(seedText);
  if (match) {
    return match[1].toUpperCase().replace(/[^A-Z0-9-]/g, "-").slice(0, 48);
  }
  const suffix = crypto.randomUUID().replace(/-/g, "").slice(0, 5).toUpperCase();
  return `MHW-${prefix}-${suffix}`;
}

export function applyMarkupAndRounding(
  supplierPackPrice: number,
  markupPercent: number,
  rounding: number,
): number {
  const safeBase = Math.max(0.01, Number(supplierPackPrice) || 0);
  const safeMarkup = Math.max(0, Number(markupPercent) || 0);
  const raw = safeBase * (1 + safeMarkup / 100);
  if (rounding === 5) {
    return Math.max(1, Math.round(raw / 5) * 5);
  }
  if (rounding === 1) {
    return Math.max(1, Math.round(raw));
  }
  return Math.round(raw * 100) / 100;
}

export function detectCategoryFromText(text: string, fallback: StoreCategory): StoreCategory {
  const lower = text.toLowerCase();
  if (/palet|karton mix|mix karton|lot |thùng mix|kiện mix|box mix|stock lot/i.test(lower)) {
    return "Palety i Kartony";
  }
  if (/świąt|choink|mikołaj|noel|giáng sinh|gwiazdk|lampki|renifer|śnież|christmas/i.test(lower)) {
    return "Kolekcja Świąteczna";
  }
  if (/perfum|woda perfumowana|kosmetyk|krem|szampon|żel pod prysznic|mgiełk|zapach|dyfuzor|nước hoa|mỹ phẩm/i.test(lower)) {
    return "Perfumy, Kosmetyki i Zapachy";
  }
  if (/biżuteri|naszyjnik|bransolet|kolczyk|pierścion|łańcusz|trang sức|vòng tay|dây chuyền|nhẫn/i.test(lower)) {
    return "Biżuteria";
  }
  if (/torebk|plecak|listonoszk|nerk|torb|walizk|túi xách|balo|ví /i.test(lower)) {
    return "Torebki i Plecaki";
  }
  if (/rękawiczk|mitenk|găng tay/i.test(lower)) {
    return "Rękawiczki";
  }
  if (/skarpet|stopk|podkolanówk|tất|vớ/i.test(lower)) {
    return "Skarpety";
  }
  if (/piżam|bielizn|biustonosz|majtk|bokserk|figi|szlafrok|đồ ngủ|đồ lót|pijama/i.test(lower)) {
    return "Piżamy i Bielizna";
  }
  if (/obuw|buty|butów|klapk|kapc|trampk|sneakers|kozaki|botki|sandał|giày|dép/i.test(lower)) {
    return "Obuwie";
  }
  if (/zabawk|klocki|lego|lalka|miś|plusz|autko|đồ chơi|gấu bông|puzzle|rc /i.test(lower)) {
    return "Zabawki";
  }
  if (/prezent|upomink|zestaw podar|świec|kubek|dekor|quà|túi quà|nến thơm|gift/i.test(lower)) {
    return "Prezenty";
  }
  if (
    /agd|czajnik|frytkownic|air fryer|odkurzacz|mikser|blender|żelazk|suszark|toster|nồi|bếp|quạt|máy xay|máy sấy|bình đun/i.test(
      lower,
    )
  ) {
    return "AGD";
  }
  if (/pasek|okular|parasol|czapk|szalik|komin|gumk|spink|phụ kiện|mũ|nón|khăn|kính/i.test(lower)) {
    return "Akcesoria";
  }
  if (
    /odzież|bluza|kurtk|spodn|sweter|dres|sukienk|koszul|t-shirt|leggins|płaszcz|áo|quần|váy|đầm|khoác|len|nỉ|bộ đồ|size [smlxs0-9]/i.test(
      lower,
    )
  ) {
    return "Odzież";
  }
  return fallback;
}

function parseNumberToken(raw: string): number | null {
  const normalized = raw.replace(/\s+/g, "").replace(",", ".");
  const n = Number.parseFloat(normalized);
  return Number.isFinite(n) && n > 0 && n < 10_000_000 ? n : null;
}

export function parseWholesaleHeuristic(
  combinedText: string,
  hasImage: boolean,
  defaultCategory: StoreCategory,
  defaultPackSize: number,
): ViberExtractedProduct {
  const text = combinedText.trim();
  const lower = text.toLowerCase();

  // Detect obvious casual non-product chat if no image and short/greeting text
  const hasPriceSignal =
    /(?:\d+[.,]?\d*)\s*(?:zł|zl|pln|eur|euro|€|\$|usd|k\b|vnd)|(?:giá|cena|ceny|price|sỉ|hurt)\s*[:=]?\s*\d+/i.test(
      lower,
    );
  const hasProductKeyword =
    /szt|pacz|karton|palet|dây|lố|ri |kiện|size|rozmiar|s-xl|s-xxl|m-xxl|sku|mã|model|áo|quần|váy|bluza|kurtk|sweter|agd|zabawk|prezent/i.test(
      lower,
    );
  const isCasualOnly =
    !hasImage &&
    !hasPriceSignal &&
    (!hasProductKeyword || text.length < 10) &&
    /^(ok+|oke+|dziękuję|dzięki|cảm ơn|thanks|hi|hello|alo|chào|mai|tối|đợi|chờ|👍|👌|❤️|\?|\.+|\s)+$/i.test(
      lower,
    );

  // Extract pack size
  let packSize = Math.max(1, defaultPackSize || 6);
  const packMatch =
    /(?:paczka|pakiet|karton|op\.|zestaw|dây|ri|lố|kiện|bịch|hộp|set)\s*(?:po\s*)?(\d{1,4})|(\d{1,4})\s*(?:szt\.?|sztuk|cái|chiếc|bộ|đôi|pcs)/i.exec(
      text,
    );
  if (packMatch) {
    const num = Number.parseInt(packMatch[1] || packMatch[2], 10);
    if (Number.isFinite(num) && num >= 1 && num <= 5000) {
      packSize = num;
    }
  }

  // Extract price and determine whether per_piece or per_pack
  let price: number | null = null;
  let priceType: "per_pack" | "per_piece" = "per_pack";
  let currency: ViberExtractedProduct["currency"] = "PLN";

  const priceRegex =
    /(?:(?:giá|cena|hurt|sỉ|pack|paczka|karton)?\s*[:=]?\s*)(\d{1,6}(?:[.,]\d{1,2})?)\s*(zł|zl|pln|€|eur|euro|\$|usd)\s*(?:\/\s*(szt\.?|sztuk|cái|chiếc|bộ|pc|pcs|paczka|pakiet|karton|dây|lố|set))?/gi;
  const matches = Array.from(text.matchAll(priceRegex));
  if (matches.length > 0) {
    const chosen = matches[0];
    price = parseNumberToken(chosen[1]);
    const currRaw = (chosen[2] || "").toLowerCase();
    if (currRaw.includes("eur") || currRaw === "€") currency = "EUR";
    else if (currRaw.includes("usd") || currRaw === "$") currency = "USD";
    else currency = "PLN";

    const perUnitRaw = (chosen[3] || "").toLowerCase();
    if (/^(szt|cái|chiếc|bộ|pc|pcs)/.test(perUnitRaw)) {
      priceType = "per_piece";
    } else if (/\/\s*(szt|cái|chiếc|pc)/i.test(lower)) {
      priceType = "per_piece";
    }
  } else {
    const labeledPrice = /(?:giá|cena|price|sỉ)\s*[:=]?\s*(\d{1,6}(?:[.,]\d{1,2})?)/i.exec(text);
    if (labeledPrice) {
      price = parseNumberToken(labeledPrice[1]);
      if (/\/\s*(szt|cái|chiếc|pc)/i.test(lower)) priceType = "per_piece";
    }
  }

  // Extract size / variant
  const sizeMatch = /\b(?:rozmiary?|size|sz)?\s*[:=]?\s*([xsml]{1,3}\s*[-–/]\s*[x0-9sml]{1,4}|\d{2}\s*[-–/]\s*\d{2})\b/i.exec(
    text,
  );
  const category = detectCategoryFromText(text, defaultCategory);
  const firstLine = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length >= 3);
  const cleanTitle = (firstLine || `Produkt hurtowy ${category}`)
    .replace(/^(?:🔥|⭐|✨|📦|🧥|🏠|🎁|🧸|🎄|✅|👉|\*|-)+\s*/g, "")
    .slice(0, 120);

  const variantParts: string[] = [`Paczka ${packSize} szt.`];
  if (sizeMatch) variantParts.push(`Rozmiary ${sizeMatch[1].toUpperCase()}`);
  const variant = variantParts.join(" • ").slice(0, 140);

  const skuMatch = /\b(?:sku|kod|mã)\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{2,24})\b/i.exec(text);
  const sku = skuMatch ? skuMatch[1].toUpperCase() : generateAutoSku(category, text);

  const supplierPackPrice =
    price !== null
      ? Math.round((priceType === "per_piece" ? price * packSize : price) * 100) / 100
      : null;

  const isProduct = !isCasualOnly && (hasImage || hasPriceSignal || hasProductKeyword);

  return {
    isProduct,
    ocrText: "",
    name: cleanTitle,
    sku,
    category,
    supplierUnitPrice: price,
    priceType,
    supplierPackPrice,
    currency,
    packSize,
    variant,
    badge: isProduct ? "NOWOŚĆ" : "",
    desc: (text || cleanTitle).slice(0, 1500),
    aiUsed: false,
    model: "heuristic",
    confidence: price !== null ? "medium" : "low",
  };
}

function tryParseAiJson(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  const stripped = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```$/i, "")
    .trim();
  try {
    return JSON.parse(stripped) as Record<string, unknown>;
  } catch {
    const start = stripped.indexOf("{");
    const end = stripped.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(stripped.slice(start, end + 1)) as Record<string, unknown>;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export async function analyzeViberMessage(opts: {
  ai?: Ai;
  rawText: string;
  imageDataUrl?: string | null;
  defaultCategory: StoreCategory;
  defaultPackSize: number;
}): Promise<ViberExtractedProduct> {
  const fallback = parseWholesaleHeuristic(
    opts.rawText,
    Boolean(opts.imageDataUrl),
    opts.defaultCategory,
    opts.defaultPackSize,
  );

  if (!opts.ai) {
    return fallback;
  }

  const systemPrompt = [
    "You are a wholesale B2B catalog assistant for Mix Hurt Wolka (a Polish wholesale marketplace in Wólka Kosowska).",
    "You receive a message from a Viber supplier group chat and optionally a product photo.",
    "1) Read ALL text in the Viber message AND inspect/OCR ALL text printed on the image (prices, currency zł/PLN/EUR, pieces per pack/karton/dây, size ranges, colors, product codes/SKU).",
    "2) Determine isProduct=true only if this message/image offers or describes a wholesale product. Return isProduct=false for casual chat, greetings, or empty thanks.",
    "3) Translate/normalize name, variant, and desc into natural Polish B2B wholesale style.",
    "4) Carefully distinguish price per single piece ('per_piece', e.g. '45 zł/szt', '30zl/cái') vs price for the whole pack/carton ('per_pack', e.g. '540 zł/paczka').",
    "5) Choose exactly one category from: Odzież, AGD, Zabawki, Prezenty, Kolekcja Świąteczna, Palety i Kartony.",
    "Return ONLY valid JSON matching the requested schema.",
  ].join("\n");

  const userParts: Array<
    { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }
  > = [
    {
      type: "text",
      text: `Viber group message:\n${opts.rawText.trim() || "(brak tekstu — odczytaj dane bezpośrednio ze zdjęcia)"}`,
    },
  ];

  if (opts.imageDataUrl && opts.imageDataUrl.startsWith("data:image/")) {
    userParts.push({
      type: "image_url",
      image_url: { url: opts.imageDataUrl },
    });
  }

  const candidateModels = [
    "@cf/mistralai/mistral-small-3.1-24b-instruct",
    "@cf/meta/llama-4-scout-17b-16e-instruct",
  ] as const;

  for (const modelId of candidateModels) {
    try {
      const output = (await opts.ai.run(modelId, {
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userParts },
        ],
        guided_json: PRODUCT_SCHEMA,
        max_tokens: 700,
        temperature: 0.1,
      })) as { response?: unknown };

      const parsed = tryParseAiJson(output?.response);
      if (!parsed) continue;

      const ocrText = typeof parsed.ocrText === "string" ? parsed.ocrText.trim().slice(0, 1200) : "";
      const category = normalizeCategory(
        typeof parsed.category === "string" ? parsed.category : undefined,
        fallback.category,
      );
      const packNum = Number(parsed.packSize);
      const packSize =
        Number.isFinite(packNum) && packNum >= 1 && packNum <= 5000
          ? Math.floor(packNum)
          : fallback.packSize;

      const rawPrice =
        parsed.price === null || parsed.price === undefined ? null : Number(parsed.price);
      const validPrice =
        rawPrice !== null && Number.isFinite(rawPrice) && rawPrice > 0 ? rawPrice : null;

      const priceType: "per_pack" | "per_piece" =
        parsed.priceType === "per_piece" ? "per_piece" : "per_pack";

      // Combine OCR text with raw text if heuristic found price when AI missed it
      const enrichedFallback = ocrText
        ? parseWholesaleHeuristic(
            `${opts.rawText}\n${ocrText}`,
            Boolean(opts.imageDataUrl),
            category,
            packSize,
          )
        : fallback;

      const chosenPrice = validPrice ?? enrichedFallback.supplierUnitPrice;
      const chosenType = validPrice !== null ? priceType : enrichedFallback.priceType;
      const supplierPackPrice =
        chosenPrice !== null
          ? Math.round((chosenType === "per_piece" ? chosenPrice * packSize : chosenPrice) * 100) /
            100
          : null;

      const rawName = typeof parsed.name === "string" ? parsed.name.trim() : "";
      const name = (rawName || enrichedFallback.name).slice(0, 180);
      const rawSku = typeof parsed.sku === "string" ? parsed.sku.trim().toUpperCase() : "";
      const sku =
        rawSku && /^[A-Z0-9][A-Z0-9-]{2,47}$/.test(rawSku)
          ? rawSku
          : generateAutoSku(category, `${opts.rawText} ${ocrText}`);
      const variant =
        typeof parsed.variant === "string" && parsed.variant.trim()
          ? parsed.variant.trim().slice(0, 140)
          : enrichedFallback.variant;
      const badgeRaw = typeof parsed.badge === "string" ? parsed.badge.trim() : "";
      const badge: ViberExtractedProduct["badge"] =
        badgeRaw === "NOWOŚĆ" || badgeRaw === "BESTSELLER" || badgeRaw === "HIT SEZONU"
          ? badgeRaw
          : "NOWOŚĆ";
      const desc =
        typeof parsed.desc === "string" && parsed.desc.trim()
          ? parsed.desc.trim().slice(0, 1500)
          : enrichedFallback.desc;
      const currencyRaw = typeof parsed.currency === "string" ? parsed.currency : "PLN";
      const currency: ViberExtractedProduct["currency"] =
        currencyRaw === "PLN" ||
        currencyRaw === "EUR" ||
        currencyRaw === "USD" ||
        currencyRaw === "VND"
          ? currencyRaw
          : enrichedFallback.currency;

      const isProduct = Boolean(parsed.isProduct) || supplierPackPrice !== null;

      return {
        isProduct,
        ocrText,
        name,
        sku,
        category,
        supplierUnitPrice: chosenPrice,
        priceType: chosenType,
        supplierPackPrice,
        currency,
        packSize,
        variant,
        badge,
        desc,
        aiUsed: true,
        model: modelId,
        confidence: supplierPackPrice !== null && ocrText ? "high" : supplierPackPrice !== null ? "medium" : "low",
      };
    } catch (err) {
      console.warn(
        JSON.stringify({
          event: "viber_ai_model_error",
          modelId,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }

  return fallback;
}

export async function verifyViberWebhookSignature(
  rawBody: string,
  signatureHex: string | null,
  authToken: string,
): Promise<boolean> {
  if (!signatureHex || !authToken) return false;
  const cleaned = signatureHex.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(cleaned)) return false;

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(authToken),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(rawBody));
  const expectedHex = toHex(mac).toLowerCase();
  const a = fromHex(cleaned);
  const b = fromHex(expectedHex);
  return a.length === b.length && crypto.subtle.timingSafeEqual(a, b);
}
