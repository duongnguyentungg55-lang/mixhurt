import {
  analyzeViberMessage,
  applyMarkupAndRounding,
  generateAutoSku,
  type StoreCategory,
  VALID_CATEGORIES,
  type ViberExtractedProduct,
} from "./viber-ai";
import {
  decodeImageDataUrl,
  fetchImageBytes,
  type LogoPosition,
  processAndWatermarkImage,
  VALID_LOGO_POSITIONS,
} from "./image-watermark";
import { generateSecureToken } from "./security";

export interface ViberSettingsRow {
  id: number;
  enabled: number;
  groups_only: number;
  allowed_groups: string;
  auto_publish: number;
  markup_percent: number;
  price_rounding: number;
  default_category: string;
  default_pack_size: number;
  auto_logo: number;
  logo_position: string;
  logo_opacity: number;
  logo_scale: number;
  viber_bot_token: string;
  bridge_token: string;
  updated_at: number;
}

export interface ViberPublicConfig {
  enabled: boolean;
  groupsOnly: boolean;
  allowedGroups: string;
  autoPublish: boolean;
  markupPercent: number;
  priceRounding: number;
  defaultCategory: StoreCategory;
  defaultPackSize: number;
  autoLogo: boolean;
  logoPosition: LogoPosition;
  logoOpacity: number;
  logoScale: number;
  hasBotToken: boolean;
  botTokenMask: string;
  bridgeToken: string;
  updatedAt: number;
}

export interface ViberIngestRow {
  id: string;
  source: string;
  chat_type: string;
  chat_id: string;
  chat_name: string;
  sender_name: string;
  external_msg_id: string;
  raw_text: string;
  ocr_text: string;
  raw_image_url: string;
  watermarked_image_url: string;
  ai_json: string;
  supplier_price: number | null;
  final_price: number | null;
  markup_percent: number;
  status: string;
  status_reason: string;
  product_id: string | null;
  created_at: number;
  updated_at: number;
}

export interface SerializedViberItem {
  id: string;
  source: string;
  chatType: string;
  chatId: string;
  chatName: string;
  senderName: string;
  externalMsgId: string;
  rawText: string;
  ocrText: string;
  rawImageUrl: string;
  watermarkedImageUrl: string;
  extracted: Partial<ViberExtractedProduct>;
  supplierPrice: number | null;
  finalPrice: number | null;
  markupPercent: number;
  status: string;
  statusReason: string;
  productId: string | null;
  createdAt: number;
  updatedAt: number;
}

export async function ensureViberSettings(
  db: D1Database,
  env?: any,
): Promise<ViberSettingsRow> {
  const existing = await db
    .prepare(
      `SELECT id, enabled, groups_only, allowed_groups, auto_publish, markup_percent,
              price_rounding, default_category, default_pack_size, auto_logo, logo_position,
              logo_opacity, logo_scale, viber_bot_token, bridge_token, updated_at
       FROM viber_settings WHERE id = 1`,
    )
    .first<ViberSettingsRow>();

  const now = Date.now();
  // Token đọc trực tiếp từ Worker Secrets (env.*), TUYỆT ĐỐI KHÔNG ghi secret thô vào D1.
  const bridgeTokenFallback = existing?.bridge_token || `mhw_vbr_${generateSecureToken(20)}`;

  if (!existing) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO viber_settings (
          id, enabled, groups_only, allowed_groups, auto_publish, markup_percent,
          price_rounding, default_category, default_pack_size, auto_logo, logo_position,
          logo_opacity, logo_scale, viber_bot_token, bridge_token, updated_at
        ) VALUES (1, 1, 1, '', 1, 0, 0, 'Odzież', 6, 1, 'bottom-right', 0.9, 0.24, '', ?, ?)`,
      )
      .bind(bridgeTokenFallback, now)
      .run();
  }

  const row = await db
    .prepare(
      `SELECT id, enabled, groups_only, allowed_groups, auto_publish, markup_percent,
              price_rounding, default_category, default_pack_size, auto_logo, logo_position,
              logo_opacity, logo_scale, viber_bot_token, bridge_token, updated_at
       FROM viber_settings WHERE id = 1`,
    )
    .first<ViberSettingsRow>();

  return row!;
}

export function serializeViberConfig(
  row: ViberSettingsRow,
  env?: any,
): ViberPublicConfig {
  const defaultCategory = VALID_CATEGORIES.includes(row.default_category as StoreCategory)
    ? (row.default_category as StoreCategory)
    : "Odzież";
  const logoPosition = VALID_LOGO_POSITIONS.has(row.logo_position as LogoPosition)
    ? (row.logo_position as LogoPosition)
    : "bottom-right";
  // Token đọc từ Worker Secrets (env.*), D1 chỉ giữ placeholder/chu legacy.
  const envBotToken = (env as any)?.VIBER_BOT_TOKEN ? String((env as any).VIBER_BOT_TOKEN).trim() : "";
  const envBridgeToken = (env as any)?.BRIDGE_TOKEN ? String((env as any).BRIDGE_TOKEN).trim() : "";
  const botToken = envBotToken || (row.viber_bot_token || "").trim();
  const mask = botToken ? `${botToken.slice(0, 6)}••••${botToken.slice(-4)}` : "";

  return {
    enabled: Number(row.enabled) === 1,
    groupsOnly: Number(row.groups_only) === 1,
    allowedGroups: row.allowed_groups || "",
    autoPublish: Number(row.auto_publish) === 1,
    markupPercent: Number(row.markup_percent ?? 0),
    priceRounding: Number(row.price_rounding ?? 0),
    defaultCategory,
    defaultPackSize: Math.max(1, Number(row.default_pack_size ?? 6)),
    autoLogo: Number(row.auto_logo) === 1,
    logoPosition,
    logoOpacity: Number(row.logo_opacity ?? 0.9),
    logoScale: Number(row.logo_scale ?? 0.24),
    hasBotToken: botToken.length > 0,
    botTokenMask: mask,
    bridgeToken: envBridgeToken || row.bridge_token || "",
    updatedAt: Number(row.updated_at || 0),
  };
}

export function serializeViberItem(row: ViberIngestRow): SerializedViberItem {
  let extracted: Partial<ViberExtractedProduct> = {};
  try {
    extracted = JSON.parse(row.ai_json || "{}") as Partial<ViberExtractedProduct>;
  } catch {
    extracted = {};
  }
  return {
    id: row.id,
    source: row.source,
    chatType: row.chat_type,
    chatId: row.chat_id,
    chatName: row.chat_name,
    senderName: row.sender_name,
    externalMsgId: row.external_msg_id,
    rawText: row.raw_text,
    ocrText: row.ocr_text,
    rawImageUrl: row.raw_image_url,
    watermarkedImageUrl: row.watermarked_image_url,
    extracted,
    supplierPrice: row.supplier_price === null ? null : Number(row.supplier_price),
    finalPrice: row.final_price === null ? null : Number(row.final_price),
    markupPercent: Number(row.markup_percent ?? 0),
    status: row.status,
    statusReason: row.status_reason,
    productId: row.product_id,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function matchesAllowedGroups(
  allowedRaw: string,
  chatName: string,
  chatId: string,
): boolean {
  const entries = allowedRaw
    .split(/[\n,;]+/)
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  if (entries.length === 0) return true;
  const hayName = chatName.trim().toLowerCase();
  const hayId = chatId.trim().toLowerCase();
  return entries.some((entry) => hayName.includes(entry) || hayId === entry);
}

export async function insertProductFromViber(
  db: D1Database,
  input: {
    name: string;
    sku: string;
    category: StoreCategory;
    packSize: number;
    packPrice: number;
    variant: string;
    badge: string;
    stock: string;
    imageUrl: string;
    desc: string;
  },
) {
  const now = Date.now();
  const id = `p_${crypto.randomUUID().slice(0, 12)}`;
  let candidateSku = input.sku.trim().toUpperCase().slice(0, 48) || generateAutoSku(input.category);

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await db
        .prepare(
          `INSERT INTO products (
            id, sku, category, name, pack_size, pack_price, variant, badge, stock,
            image_url, description, sort_order, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
        )
        .bind(
          id,
          candidateSku,
          input.category,
          input.name.slice(0, 180),
          Math.max(1, Math.floor(input.packSize)),
          Math.max(0.01, Math.round(input.packPrice * 100) / 100),
          input.variant.slice(0, 140),
          input.badge,
          input.stock,
          input.imageUrl,
          input.desc.slice(0, 1500),
          now,
          now,
        )
        .run();

      return {
        id,
        sku: candidateSku,
        category: input.category,
        name: input.name.slice(0, 180),
        packSize: Math.max(1, Math.floor(input.packSize)),
        packPrice: Math.max(0.01, Math.round(input.packPrice * 100) / 100),
        variant: input.variant.slice(0, 140),
        badge: input.badge,
        stock: input.stock,
        imageUrl: input.imageUrl,
        desc: input.desc.slice(0, 1500),
        sortOrder: 0,
        createdAt: now,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("UNIQUE") && attempt < 2) {
        candidateSku = `${candidateSku.slice(0, 40)}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
        continue;
      }
      throw err;
    }
  }
  throw new Error("Could not allocate unique SKU");
}

export interface IncomingViberPayload {
  source: "webhook" | "bridge" | "manual";
  chatType?: string;
  chatId?: string;
  chatName?: string;
  senderName?: string;
  externalMsgId?: string;
  rawText?: string;
  imageDataUrl?: string;
  watermarkedDataUrl?: string;
  imageUrl?: string;
  customLogoUrl?: string;
  forceDraft?: boolean;
  applyLogo?: boolean;
  logoPosition?: LogoPosition;
  logoOpacity?: number;
  logoScale?: number;
  markupPercent?: number;
}

export async function processIncomingViberMessage(
  env: Env,
  input: IncomingViberPayload,
): Promise<{
  deduplicated?: boolean;
  item: SerializedViberItem;
  product: Awaited<ReturnType<typeof insertProductFromViber>> | null;
  watermarked: boolean;
}> {
  const settingsRow = await ensureViberSettings(env.DB, env);
  const config = serializeViberConfig(settingsRow, env);
  const now = Date.now();

  const rawChatType = (input.chatType || "group").trim().toLowerCase();
  const chatType =
    rawChatType === "direct" ||
    rawChatType === "private" ||
    rawChatType === "1on1" ||
    rawChatType === "dm"
      ? "direct"
      : rawChatType === "channel"
        ? "channel"
        : rawChatType === "community"
          ? "community"
          : "group";
  const chatId = (input.chatId || "").trim().slice(0, 120);
  const chatName = (input.chatName || "").trim().slice(0, 160);
  const senderName = (input.senderName || "").trim().slice(0, 120);
  const externalMsgId = (input.externalMsgId || "").trim().slice(0, 160);
  const rawText = (input.rawText || "").trim().slice(0, 4000);

  if (externalMsgId) {
    const dup = await env.DB.prepare(
      `SELECT id, source, chat_type, chat_id, chat_name, sender_name, external_msg_id,
              raw_text, ocr_text, raw_image_url, watermarked_image_url, ai_json,
              supplier_price, final_price, markup_percent, status, status_reason,
              product_id, created_at, updated_at
       FROM viber_ingest_items WHERE external_msg_id = ? LIMIT 1`,
    )
      .bind(externalMsgId)
      .first<ViberIngestRow>();
    if (dup) {
      return {
        deduplicated: true,
        item: serializeViberItem(dup),
        product: null,
        watermarked: Boolean(dup.watermarked_image_url),
      };
    }
  }

  const itemId = `v_${crypto.randomUUID().slice(0, 12)}`;

  // 1) Enforce "groups only" filter ("chỉ lấy các cuộc trò chuyện nhóm")
  if (config.groupsOnly && chatType === "direct") {
    await env.DB.prepare(
      `INSERT INTO viber_ingest_items (
        id, source, chat_type, chat_id, chat_name, sender_name, external_msg_id,
        raw_text, ocr_text, raw_image_url, watermarked_image_url, ai_json,
        supplier_price, final_price, markup_percent, status, status_reason,
        product_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', '', '', '{}', NULL, NULL, ?, 'skipped_not_group', ?, NULL, ?, ?)`,
    )
      .bind(
        itemId,
        input.source,
        chatType,
        chatId,
        chatName,
        senderName,
        externalMsgId,
        rawText,
        config.markupPercent,
        "Pominięto: czat prywatny (aktywny filtr tylko grup Viber)",
        now,
        now,
      )
      .run();
    const row = await env.DB.prepare("SELECT * FROM viber_ingest_items WHERE id = ?")
      .bind(itemId)
      .first<ViberIngestRow>();
    return { item: serializeViberItem(row!), product: null, watermarked: false };
  }

  if (!matchesAllowedGroups(config.allowedGroups, chatName, chatId)) {
    await env.DB.prepare(
      `INSERT INTO viber_ingest_items (
        id, source, chat_type, chat_id, chat_name, sender_name, external_msg_id,
        raw_text, ocr_text, raw_image_url, watermarked_image_url, ai_json,
        supplier_price, final_price, markup_percent, status, status_reason,
        product_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', '', '', '{}', NULL, NULL, ?, 'skipped_not_group', ?, NULL, ?, ?)`,
    )
      .bind(
        itemId,
        input.source,
        chatType,
        chatId,
        chatName,
        senderName,
        externalMsgId,
        rawText,
        config.markupPercent,
        `Pominięto: grupa "${chatName || chatId}" spoza listy dozwolonych`,
        now,
        now,
      )
      .run();
    const row = await env.DB.prepare("SELECT * FROM viber_ingest_items WHERE id = ?")
      .bind(itemId)
      .first<ViberIngestRow>();
    return { item: serializeViberItem(row!), product: null, watermarked: false };
  }

  // 2) Resolve image bytes (raw for AI OCR + watermarked for storefront)
  const storeSettings = await env.DB.prepare(
    "SELECT custom_logo_url FROM store_settings WHERE id = 1",
  ).first<{ custom_logo_url: string }>();
  const customLogoUrl = input.customLogoUrl ?? storeSettings?.custom_logo_url ?? "";

  const decodedRaw = input.imageDataUrl ? decodeImageDataUrl(input.imageDataUrl) : null;
  const decodedWatermarked = input.watermarkedDataUrl
    ? decodeImageDataUrl(input.watermarkedDataUrl)
    : null;
  const fetchedRemote =
    !decodedRaw && !decodedWatermarked && input.imageUrl
      ? await fetchImageBytes(input.imageUrl)
      : null;

  const baseForStorage = decodedWatermarked || decodedRaw || fetchedRemote;
  const shouldApplyLogo = input.applyLogo ?? config.autoLogo;
  const logoPos = input.logoPosition ?? config.logoPosition;
  const logoOpacity = input.logoOpacity ?? config.logoOpacity;
  const logoScale = input.logoScale ?? config.logoScale;

  let storedImageUrl = "";
  let watermarked = false;
  let aiImageDataUrl: string | null = decodedRaw?.dataUrl || null;

  if (baseForStorage) {
    const imgResult = await processAndWatermarkImage({
      env,
      baseBytes: baseForStorage.bytes,
      baseContentType: baseForStorage.contentType,
      customLogoUrl,
      applyLogo: shouldApplyLogo,
      logoPosition: logoPos,
      logoOpacity,
      logoScale,
      alreadyWatermarked: Boolean(decodedWatermarked),
    });
    storedImageUrl = imgResult.imageUrl;
    watermarked = imgResult.watermarked;
    if (!aiImageDataUrl) {
      aiImageDataUrl = imgResult.dataUrlForAi;
    }
  }

  // 3) AI Vision + OCR + Text Product Extraction
  const extracted = await analyzeViberMessage({
    ai: env.AI,
    rawText,
    imageDataUrl: aiImageDataUrl,
    defaultCategory: config.defaultCategory,
    defaultPackSize: config.defaultPackSize,
  });

  if (!extracted.isProduct) {
    await env.DB.prepare(
      `INSERT INTO viber_ingest_items (
        id, source, chat_type, chat_id, chat_name, sender_name, external_msg_id,
        raw_text, ocr_text, raw_image_url, watermarked_image_url, ai_json,
        supplier_price, final_price, markup_percent, status, status_reason,
        product_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, 'skipped_not_product', ?, NULL, ?, ?)`,
    )
      .bind(
        itemId,
        input.source,
        chatType,
        chatId,
        chatName,
        senderName,
        externalMsgId,
        rawText,
        extracted.ocrText,
        storedImageUrl,
        watermarked ? storedImageUrl : "",
        JSON.stringify(extracted),
        config.markupPercent,
        "Pominięto: wiadomość bez oferty produktu",
        now,
        now,
      )
      .run();
    const row = await env.DB.prepare("SELECT * FROM viber_ingest_items WHERE id = ?")
      .bind(itemId)
      .first<ViberIngestRow>();
    return { item: serializeViberItem(row!), product: null, watermarked };
  }

  // 4) Calculate markup price and guard non-PLN currencies (never publish EUR/USD/VND as PLN!)
  const markupPct = input.markupPercent ?? config.markupPercent;
  const rawSupplierPrice = extracted.supplierPackPrice;
  const currency = extracted.currency || "PLN";
  let supplierPrice = rawSupplierPrice;
  let fxNote = "";
  let currencyRequiresReview = false;

  if (rawSupplierPrice !== null && currency !== "PLN") {
    const eurRate = Number((env as any)?.EUR_PLN_RATE || 0);
    const usdRate = Number((env as any)?.USD_PLN_RATE || 0);
    if (currency === "EUR" && eurRate > 0) {
      supplierPrice = Math.round(rawSupplierPrice * eurRate * 100) / 100;
      fxNote = ` (przeliczono z ${rawSupplierPrice} EUR × ${eurRate})`;
    } else if (currency === "USD" && usdRate > 0) {
      supplierPrice = Math.round(rawSupplierPrice * usdRate * 100) / 100;
      fxNote = ` (przeliczono z ${rawSupplierPrice} USD × ${usdRate})`;
    } else {
      currencyRequiresReview = true;
      fxNote = ` (waluta ${currency} — brak kursu PLN, wymaga akceptacji ceny)`;
    }
  }

  const finalPrice =
    supplierPrice !== null && !currencyRequiresReview
      ? applyMarkupAndRounding(supplierPrice, markupPct, config.priceRounding)
      : null;

  const shouldAutoPublish =
    config.enabled &&
    config.autoPublish &&
    !input.forceDraft &&
    !currencyRequiresReview &&
    finalPrice !== null &&
    finalPrice > 0 &&
    extracted.name.trim().length > 0;

  let createdProduct: Awaited<ReturnType<typeof insertProductFromViber>> | null = null;
  let status = "draft";
  let statusReason = currencyRequiresReview
    ? `Szkic: wykryto cenę w walucie ${currency} (${rawSupplierPrice})${fxNote}`
    : finalPrice === null
      ? "Szkic: nie wykryto ceny na zdjęciu ani w opisie — wpisz cenę i opublikuj"
      : "Zapisano jako szkic do akceptacji";

  if (shouldAutoPublish) {
    createdProduct = await insertProductFromViber(env.DB, {
      name: extracted.name,
      sku: extracted.sku,
      category: extracted.category,
      packSize: extracted.packSize,
      packPrice: finalPrice!,
      variant: extracted.variant,
      badge: extracted.badge || "NOWOŚĆ",
      stock: "Dostępny",
      imageUrl: storedImageUrl,
      desc: extracted.desc,
    });
    status = "published";
    statusReason = watermarked
      ? `Opublikowano automatycznie (marża +${markupPct}%${fxNote}, logo dodane)`
      : `Opublikowano automatycznie (marża +${markupPct}%${fxNote})`;
  }

  await env.DB.prepare(
    `INSERT INTO viber_ingest_items (
      id, source, chat_type, chat_id, chat_name, sender_name, external_msg_id,
      raw_text, ocr_text, raw_image_url, watermarked_image_url, ai_json,
      supplier_price, final_price, markup_percent, status, status_reason,
      product_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      itemId,
      input.source,
      chatType,
      chatId,
      chatName,
      senderName,
      externalMsgId,
      rawText,
      extracted.ocrText,
      storedImageUrl,
      watermarked ? storedImageUrl : "",
      JSON.stringify(extracted),
      supplierPrice,
      finalPrice,
      markupPct,
      status,
      statusReason,
      createdProduct?.id ?? null,
      now,
      now,
    )
    .run();

  const savedRow = await env.DB.prepare("SELECT * FROM viber_ingest_items WHERE id = ?")
    .bind(itemId)
    .first<ViberIngestRow>();

  return {
    item: serializeViberItem(savedRow!),
    product: createdProduct,
    watermarked,
  };
}
