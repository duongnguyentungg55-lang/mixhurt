import { Hono, type MiddlewareHandler } from "hono";
import type { Context } from "hono";
import {
  checkSlidingWindowRateLimit,
  constantTimeEquals,
  generateOrderCode,
  generateSecureToken,
  hashPassword,
  isAllowedAdminOrigin,
  peekSlidingWindowRateLimit,
  sanitizeImageUrl,
  sha256Hex,
  verifyPasswordHash,
  normalizeCategory,
  type StoreCategory,
} from "./security";
import {
  base64ToBytes,
  bytesToBase64,
  type LogoPosition,
  MAX_STORED_MEDIA_BYTES,
  VALID_LOGO_POSITIONS,
} from "./image-watermark";
import {
  analyzeImageForSearch,
  rankProductsForVisualQuery,
} from "./image-search";
import { callGeminiInteractions, type GeminiInputPart, type GeminiRequest } from './gemini';
import { validateFacebookPost, validateFbAlbumDraft } from "./fbValidator";
import {
  formatFbGraphError,
  isRetryableFbGraphFailure,
  parseImageDataUrl,
  type FbGraphErrorPayload,
} from "./fbUpload";
import {
  createAdminAlertsRouter,
  cleanupOldAlerts,
  emitAdminAlert,
  type AdminAlertInput,
  type AlertType,
} from "./adminAlerts";
import { evaluateBrokerOrder, parseMerkandiFeed } from "./brokerV2";
import {
  buildControlledNetQuote,
  extractSkuCandidates,
  MESSENGER_TAKEOVER_HOURS,
  prependAiDisclosureIfFirstTurn,
  sanitizeMessengerOutput,
  type ControlledQuoteResult,
  type QuoteProduct,
} from "./messengerGuard";
import {
  BLOCKED_SUPPLIER_DOMAINS,
  hasBlockedSupplierDomain,
  sanitizeAndValidateIngestPayload,
} from "./ingestDomainGuard";
import {
  handleSkillRoute,
  runScheduledSkills,
  callSkill,
} from "../src/skills/skillManager";
import {
  flushPushOutbox,
  pruneIosIdempotency,
} from "./iosApns";
import {
  buildOrderPickAndPushStatements,
  createIosWarehouseRouter,
} from "./iosWarehouseRoutes";
import {
  createEcosystemAdminRouter,
  createPublicComplianceRouter,
  createWhatsappWebhookRouter,
} from "./ecosystemRoutes";
import {
  createChannelBTiktokPixelRouter,
  createEcosystemExpertAdminRouter,
  createSellasistFeedRouter,
} from "./ecosystemExpertRoutes";
import {
  buildCanonicalProductUrl,
  collectLatestSeoUrls,
  isSeoSafeText,
  pingIndexNow,
  registerSeoPlatformRoutes,
} from "./seoPlatform";
import {
  D1ValidationError,
  clampPageSize,
  cleanupExpiredData,
  decodeKeysetCursor,
  encodeKeysetCursor,
  getD1Session,
  queryInListSafe,
  safeBatch,
  withD1Retry,
} from "./lib/d1-guard";
import {
  DEFAULT_MAX_IMAGE_BYTES,
  MediaValidationError,
  deleteProductsAndMedia,
  drainMediaCleanupQueue,
  extractObjectKeyFromMediaUrl,
  serveMediaFromBucket,
  uploadMediaAndPersist,
  uploadProductMedia,
} from "./lib/r2-media";

type AppEnv = Env & {
  PUBLIC_MEDIA_BASE_URL?: string;
  INDEXNOW_KEY?: string;
  TIKTOK_PIXEL_ID?: string;
  GEMINI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  MISTRAL_API_KEY?: string;
  MISTRAL_OCR_MODEL?: string;
  M1_AI_MODEL?: string;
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
  BOT_API_TOKEN?: string;
  BOT_API_SECRET?: string;
  SHEETS_SYNC_SECRET?: string;
  SCRAPER_INGEST_API_KEY?: string;
  BRAIN_API_KEY?: string;
  SESSION_SECRET?: string;
  FB_PAGE_TOKEN?: string;
  FB_PAGE_ID?: string;
  FB_VERIFY_TOKEN?: string;
  FB_APP_SECRET?: string;
  EUR_PLN_RATE?: string;
  USD_PLN_RATE?: string;
  SHEETS_LOG_WEBHOOK_URL?: string;
  GITHUB_DISPATCH_TOKEN?: string;
  GITHUB_REPO?: string;
  CHAT_KV?: KVNamespace;
  IOS_ADMIN_API_KEY?: string;
  IOS_PICKER_API_KEY?: string;
  MCP_READ_API_KEY?: string;
  APNS_AUTH_KEY_P8?: string;
  APNS_KEY_ID?: string;
  APNS_TEAM_ID?: string;
  APNS_BUNDLE_ID?: string;
};
type AppContext = Context<{ Bindings: AppEnv }>;

interface ProductRow {
  id: string;
  sku: string;
  category: string;
  name: string;
  pack_size: number;
  pack_price: number;
  variant: string;
  badge: string;
  stock: string;
  image_url: string;
  description: string;
  sort_order: number;
  created_at: number;
  updated_at: number;
  is_published?: number;
  name_pl?: string;
  units_per_pack?: number;
  min_floor_price?: number;
  stock_status?: string;
  bot_reply_mode?: string;
  bot_keywords?: string;
  bot_note?: string;
  internal_note?: string;
}

interface SettingsRow {
  id: number;
  store_name: string;
  whatsapp: string;
  messenger_id: string;
  custom_logo_url: string;
  announcement_text: string;
  promo_codes_json: string;
  admin_password_hash: string | null;
  updated_at: number;
}

interface OrderRow {
  id: string;
  order_code: string;
  channel: string;
  status: string;
  customer_name: string;
  customer_phone: string;
  customer_city: string;
  delivery_method: string;
  notes: string;
  promo_code: string | null;
  total_cartons: number;
  total_pieces: number;
  subtotal_pln: number;
  volume_discount_pln: number;
  promo_discount_pln: number;
  total_pln: number;
  items_json: string;
  created_at: number;
  updated_at: number;
}

interface MediaRow {
  id: string;
  content_type: string;
  data_base64: string;
  byte_size: number;
}

const VALID_CATEGORIES = new Set([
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
]);

const VALID_STOCK = new Set(["Dostępny", "Ostatnie sztuki", "Wyprzedany"]);
const VALID_BADGES = new Set(["", "NOWOŚĆ", "BESTSELLER", "HIT SEZONU"]);
const VALID_ORDER_STATUS = new Set([
  "Nowe",
  "W realizacji",
  "Wysłane",
  "Zakończone",
  "Anulowane",
]);

const SESSION_COOKIE_NAME = "mhw_admin_session";
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 10;
const MAX_MEDIA_BYTES = MAX_STORED_MEDIA_BYTES;
const ALLOWED_MEDIA_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

const DEFAULT_PROMO_CODES: Record<string, number> = {
  HURT5: 5,
  SWIETA: 10,
};

const DEFAULT_SEED_PRODUCTS = [
  {
    id: "p1",
    sku: "MHW-ODZ-101",
    category: "Odzież",
    name: "Bluza bawełniana z kapturem unisex 320g",
    packSize: 12,
    packPrice: 540.0,
    variant: "Paczka 12 szt. • Rozmiary S–XXL",
    badge: "NOWOŚĆ",
    stock: "Dostępny",
    sortOrder: 1,
    imageUrl: "https://images.unsplash.com/photo-1556821840-3a63f95609a7?auto=format&fit=crop&w=800&q=80",
    desc: "Gruba bluza z bawełny czesanej 320g z podwójnym kapturem i kieszenią kangurką. Pełna rozmiarówka S–XXL w jednej paczce hurtowej.",
  },
  {
    id: "p2",
    sku: "MHW-ODZ-102",
    category: "Odzież",
    name: "Kurtka puchowa zimowa oversize damska",
    packSize: 6,
    packPrice: 534.0,
    variant: "Paczka 6 szt. • Rozmiary S–XXL",
    badge: "HIT SEZONU",
    stock: "Dostępny",
    sortOrder: 2,
    imageUrl: "https://images.unsplash.com/photo-1539533018447-63fcce2678e3?auto=format&fit=crop&w=800&q=80",
    desc: "Ciepła, lekka kurtka puchowa o modnym kroju oversize z wysokim kołnierzem. Najwyższa rotacja w butikach i sprzedaży online.",
  },
  {
    id: "p3",
    sku: "MHW-ODZ-103",
    category: "Odzież",
    name: "Komplet dresowy welurowy damski premium",
    packSize: 8,
    packPrice: 464.0,
    variant: "Paczka 8 szt. • S, M, L, XL",
    badge: "BESTSELLER",
    stock: "Dostępny",
    sortOrder: 3,
    imageUrl: "https://images.unsplash.com/photo-1515886657613-9f3515b0c78f?auto=format&fit=crop&w=800&q=80",
    desc: "Miękki, elastyczny komplet dresowy z weluru w najpopularniejszych odcieniach sezonu. Gotowy zestaw rozmiarów S–XL.",
  },
  {
    id: "p4",
    sku: "MHW-ODZ-104",
    category: "Odzież",
    name: "Sweter dzianinowy gruby splot mix kolorów",
    packSize: 10,
    packPrice: 390.0,
    variant: "Paczka 10 szt. • Uniwersalny S–XL",
    badge: "NOWOŚĆ",
    stock: "Dostępny",
    sortOrder: 4,
    imageUrl: "https://images.unsplash.com/photo-1576566588028-4147f3842f27?auto=format&fit=crop&w=800&q=80",
    desc: "Przyjemny w dotyku sweter dzianinowy o klasycznym kroju. Paczka 10 sztuk w świetnie sprzedających się kolorach.",
  },
  {
    id: "p5",
    sku: "MHW-ODZ-105",
    category: "Odzież",
    name: "T-shirt bawełniany basic 190g mix",
    packSize: 20,
    packPrice: 340.0,
    variant: "Paczka 20 szt. • Rozmiary S–XXL",
    badge: "",
    stock: "Dostępny",
    sortOrder: 5,
    imageUrl: "https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?auto=format&fit=crop&w=800&q=80",
    desc: "Całoroczny T-shirt z wysokogatunkowej bawełny 190g. Idealna baza pod każdą kolekcję sklepową.",
  },
  {
    id: "p6",
    sku: "MHW-AGD-201",
    category: "AGD",
    name: "Czajnik bezprzewodowy szkło / LED 1.8L",
    packSize: 12,
    packPrice: 444.0,
    variant: "Karton 12 szt. • Podświetlenie LED",
    badge: "BESTSELLER",
    stock: "Dostępny",
    sortOrder: 6,
    imageUrl: "https://images.unsplash.com/photo-1594213114663-d94db9b17125?auto=format&fit=crop&w=800&q=80",
    desc: "Szklany czajnik elektryczny z podświetleniem LED i obrotową podstawą 360°. Pakowany po 12 sztuk w kolorowe pudełka.",
  },
  {
    id: "p7",
    sku: "MHW-AGD-202",
    category: "AGD",
    name: "Zestaw przyborów kuchennych silikon + drewno",
    packSize: 16,
    packPrice: 416.0,
    variant: "Karton 16 kpl. • 12 elementów",
    badge: "NOWOŚĆ",
    stock: "Dostępny",
    sortOrder: 7,
    imageUrl: "https://images.unsplash.com/photo-1556910103-1c02745aae4d?auto=format&fit=crop&w=800&q=80",
    desc: "Kompletny 12-elementowy zestaw przyborów kuchennych z silikonu odpornego na temperaturę i naturalnego drewna.",
  },
  {
    id: "p8",
    sku: "MHW-AGD-203",
    category: "AGD",
    name: "Kubek termiczny stalowy 450 ml + organizer",
    packSize: 24,
    packPrice: 384.0,
    variant: "Karton 24 szt. • Mix 4 kolorów",
    badge: "",
    stock: "Ostatnie sztuki",
    sortOrder: 8,
    imageUrl: "https://images.unsplash.com/photo-1514228742587-6b1558fcca3d?auto=format&fit=crop&w=800&q=80",
    desc: "Szczelny kubek termiczny ze stali nierdzewnej utrzymujący temperaturę do 8 godzin. Bestseller w dziale AGD.",
  },
  {
    id: "p9",
    sku: "MHW-ZAB-301",
    category: "Zabawki",
    name: "Pluszowy miś premium 50 cm z kokardą",
    packSize: 10,
    packPrice: 290.0,
    variant: "Karton 10 szt. • Mix 3 kolorów",
    badge: "BESTSELLER",
    stock: "Dostępny",
    sortOrder: 9,
    imageUrl: "https://images.unsplash.com/photo-1559454403-b8fb88521f11?auto=format&fit=crop&w=800&q=80",
    desc: "Niezwykle miękki miś pluszowy z elegancką kokardą. Świetnie sprzedaje się przez cały rok i w sezonie świątecznym.",
  },
  {
    id: "p10",
    sku: "MHW-ZAB-302",
    category: "Zabawki",
    name: "Zestaw klocków konstrukcyjnych XXL 500 el.",
    packSize: 12,
    packPrice: 336.0,
    variant: "Karton 12 szt. • Walizka",
    badge: "HIT SEZONU",
    stock: "Dostępny",
    sortOrder: 10,
    imageUrl: "https://images.unsplash.com/photo-1587654780291-39c9404d746b?auto=format&fit=crop&w=800&q=80",
    desc: "Kreatywny zestaw 500 kolorowych klocków w poręcznej walizce. Wysoka marża detaliczna w sklepach z zabawkami.",
  },
  {
    id: "p11",
    sku: "MHW-ZAB-303",
    category: "Zabawki",
    name: "Samochód terenowy RC 4x4 zdalnie sterowany",
    packSize: 12,
    packPrice: 468.0,
    variant: "Karton 12 szt. • Pilot 2.4GHz",
    badge: "",
    stock: "Dostępny",
    sortOrder: 11,
    imageUrl: "https://images.unsplash.com/photo-1594787318286-3d835c1d207f?auto=format&fit=crop&w=800&q=80",
    desc: "Wytrzymałe auto RC z dużymi kołami i amortyzacją w estetycznym pudełku z okienkiem.",
  },
  {
    id: "p12",
    sku: "MHW-PRZ-401",
    category: "Prezenty",
    name: "Zestaw kubków ceramicznych matowych 350 ml",
    packSize: 24,
    packPrice: 192.0,
    variant: "Karton 24 szt. • Mix 6 kolorów",
    badge: "BESTSELLER",
    stock: "Dostępny",
    sortOrder: 12,
    imageUrl: "https://images.unsplash.com/photo-1577937927133-66ef06acdf18?auto=format&fit=crop&w=800&q=80",
    desc: "Minimalistyczne kubki ceramiczne o matowym wykończeniu. Idealne na prezent i do codziennego użytku.",
  },
  {
    id: "p13",
    sku: "MHW-PRZ-402",
    category: "Prezenty",
    name: "Zestaw prezentowy świeca sojowa + dyfuzor",
    packSize: 12,
    packPrice: 288.0,
    variant: "Karton 12 kpl. • Pudełko ozdobne",
    badge: "NOWOŚĆ",
    stock: "Dostępny",
    sortOrder: 13,
    imageUrl: "https://images.unsplash.com/photo-1602874801007-bd458bb1b8b6?auto=format&fit=crop&w=800&q=80",
    desc: "Elegancki zestaw zapachowy gotowy do wręczenia w ozdobnym pudełku prezentowym.",
  },
  {
    id: "p14",
    sku: "MHW-SW-501",
    category: "Kolekcja Świąteczna",
    name: "Domek świąteczny LED ceramiczny",
    packSize: 12,
    packPrice: 294.0,
    variant: "Karton 12 szt. • Ciepłe światło LED",
    badge: "HIT SEZONU",
    stock: "Dostępny",
    sortOrder: 14,
    imageUrl: "https://images.unsplash.com/photo-1543589077-47d81606c1bf?auto=format&fit=crop&w=800&q=80",
    desc: "Dekoracyjny biały domek ceramiczny z ciepłym podświetleniem LED. Numer 1 w kolekcji świątecznej.",
  },
  {
    id: "p15",
    sku: "MHW-SW-502",
    category: "Kolekcja Świąteczna",
    name: "Zestaw ozdób i kubków świątecznych",
    packSize: 20,
    packPrice: 260.0,
    variant: "Karton 20 szt. • Mix wzorów",
    badge: "NOWOŚĆ",
    stock: "Dostępny",
    sortOrder: 15,
    imageUrl: "https://images.unsplash.com/photo-1512389142860-9c449e58a543?auto=format&fit=crop&w=800&q=80",
    desc: "Świąteczny mix dekoracji i kubków w kartonie zbiorczym 20 sztuk — natychmiastowa wysyłka 24h.",
  },
  {
    id: "p16",
    sku: "MHW-PAL-601",
    category: "Palety i Kartony",
    name: "Paleta MIX AGD + Dom + Prezenty (120 szt.)",
    packSize: 1,
    packPrice: 1590.0,
    variant: "1 euro-paleta • 120 produktów",
    badge: "BESTSELLER",
    stock: "Ostatnie sztuki",
    sortOrder: 16,
    imageUrl: "https://images.unsplash.com/photo-1586528116311-ad8dd3c8310d?auto=format&fit=crop&w=800&q=80",
    desc: "Kompletna paleta mix z najlepiej rotującymi artykułami AGD, wyposażenia domu i prezentami. Gotowa do odbioru lub wysyłki.",
  },
  {
    id: "p17",
    sku: "MHW-PAL-602",
    category: "Palety i Kartony",
    name: "Karton MIX Odzież Damska Sezonowa (30 szt.)",
    packSize: 1,
    packPrice: 890.0,
    variant: "1 karton • 30 szt. S–XL",
    badge: "NOWOŚĆ",
    stock: "Dostępny",
    sortOrder: 17,
    imageUrl: "https://images.unsplash.com/photo-1558769132-cb1aea458c5e?auto=format&fit=crop&w=800&q=80",
    desc: "Pakiet 30 sztuk nowej odzieży damskiej (swetry, bluzy, komplety) z metkami. Idealny na szybkie zatowarowanie.",
  },
];

const PERFUME_COSMETICS_REGEX =
  /perfum|kosmetyk|zapach|[śs]wiec|dyfuzor|krem|szampon|balsam|maska\s+do|pomadk|tusz|puder|lakier|serum|olejek|myd[łl]|[żz]el\s+pod|dezodorant|woda\s+toalet|woda\s+perfum/i;

function serializeProduct(row: ProductRow) {
  const effectiveCategory = PERFUME_COSMETICS_REGEX.test(row.name || "")
    ? "Perfumy, Kosmetyki i Zapachy"
    : row.category;
  return {
    id: row.id,
    sku: row.sku,
    category: effectiveCategory,
    name: row.name,
    packSize: Number(row.pack_size),
    packPrice: Number(row.pack_price),
    variant: row.variant,
    badge: row.badge,
    stock: row.stock,
    imageUrl: row.image_url,
    desc: row.description,
    sortOrder: Number(row.sort_order),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    isPublished: row.is_published ?? 1,
  };
}

const SENSITIVE_PUBLIC_PRODUCT_KEYS = new Set([
  "source",
  "source_url",
  "source_name",
  "supplier",
  "supplier_url",
  "origin_url",
  "scraped_from",
  "external_id",
  "vendor",
  "raw_url",
  "booth",
  "hall_code",
  "wholesale_origin",
  "source_origin",
  "sourcecode",
  "sourcedomain",
  "hala",
  "stall_name",
  "supplier_unit_netto",
  "source_url_hash",
]);

function stripSensitiveProductKeys<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (SENSITIVE_PUBLIC_PRODUCT_KEYS.has(k.toLowerCase())) continue;
    out[k] = v;
  }
  return out as T;
}

const BLOCKED_SUPPLIER_PATTERN = BLOCKED_SUPPLIER_DOMAINS.map((domain) =>
  domain.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
).join("|");
const BLOCKED_SUPPLIER_URL_RE = new RegExp(
  `(?:https?:\\/\\/)?(?:[a-z0-9-]+\\.)*(?:${BLOCKED_SUPPLIER_PATTERN})(?:\\/[^\\s,;)\\]]*)?`,
  "gi",
);
const EXTERNAL_HTTP_URL_RE = /https?:\/\/(?!(?:www\.)?mixhurtwolka\.shop\b)[^\s,;\])]+/gi;
const EXTERNAL_WWW_URL_RE = /\bwww\.(?!mixhurtwolka\.shop\b)[a-z0-9.-]+\.[a-z]{2,}[^\s,;\])]*/gi;
const INTERNAL_CATALOG_TOKENS_RE =
  /\b(?:supplier_unit_netto|wholesale_origin|raw_encoded_tokens|decoded_candidates_json|cipher_method|cluster_key)\b/gi;
const BOOTH_HALA_RE = /\b(?:hala|boks|stoisko)\s*[:#-]?\s*[A-Za-z0-9_-]*/gi;
const MULTI_WHITESPACE_RE = /\s{2,}/g;
const CATALOG_SANITIZE_FAST_TEST_RE = new RegExp(
  `(?:${BLOCKED_SUPPLIER_PATTERN}|https?:\\/\\/|\\bwww\\.|\\b(?:supplier_unit_netto|wholesale_origin|raw_encoded_tokens|decoded_candidates_json|cipher_method|cluster_key)\\b|\\b(?:hala|boks|stoisko)|\\s{2,})`,
  "i",
);
const FAST_BLOCKED_DOMAIN_TEST_RE = new RegExp(`(?:${BLOCKED_SUPPLIER_PATTERN})`, "i");
const ASCII_SAFE_URL_RE = /^[\x20-\x7e]+$/;

function sanitizePublicCatalogText(raw: string): string {
  if (!raw) return "";
  const trimmed = String(raw).trim();
  if (!trimmed) return "";
  if (!CATALOG_SANITIZE_FAST_TEST_RE.test(trimmed)) return trimmed;
  return trimmed
    .replace(BLOCKED_SUPPLIER_URL_RE, "")
    .replace(EXTERNAL_HTTP_URL_RE, "")
    .replace(EXTERNAL_WWW_URL_RE, "")
    .replace(INTERNAL_CATALOG_TOKENS_RE, "")
    .replace(BOOTH_HALA_RE, "")
    .replace(MULTI_WHITESPACE_RE, " ")
    .trim();
}

function isInternalOrSafeStaticImageUrl(rawUrl: string): boolean {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return true;
  if (
    (trimmed.startsWith("/pimg/") ||
      trimmed.startsWith("/media/") ||
      trimmed.startsWith("/api/media/") ||
      trimmed.startsWith("/api/img/") ||
      trimmed.startsWith("/cdn-img/")) &&
    !trimmed.includes("%") &&
    !trimmed.includes("..") &&
    ASCII_SAFE_URL_RE.test(trimmed) &&
    !FAST_BLOCKED_DOMAIN_TEST_RE.test(trimmed)
  ) {
    return true;
  }
  if (hasBlockedSupplierDomain(trimmed)) return false;
  if (
    trimmed.startsWith("/media/") ||
    trimmed.startsWith("/api/media/") ||
    trimmed.startsWith("/api/img/") ||
    trimmed.startsWith("/cdn-img/") ||
    trimmed.startsWith("/pimg/")
  ) {
    return !trimmed.includes("..");
  }
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return true;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (
      host === "mixhurtwolka.shop" ||
      host.endsWith(".mixhurtwolka.shop") ||
      host.endsWith(".r2.dev") ||
      host.endsWith(".r2.cloudflarestorage.com") ||
      host === "images.unsplash.com"
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function toPublicProductImageUrl(rawUrl: string, sku: string, id: string): string {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return "";
  if (isInternalOrSafeStaticImageUrl(trimmed)) return trimmed;
  const key = (sku || id || "").trim();
  if (!key) return "";
  return `/api/img/${encodeURIComponent(key)}`;
}

// Public catalog serialization: exposes public packPrice per B2B storefront setting,
// while strictly excluding private floor prices, internal notes, supplier URLs, and bot fields.
function serializePublicProduct(row: ProductRow) {
  const effectiveCategory = PERFUME_COSMETICS_REGEX.test(row.name || "")
    ? "Perfumy, Kosmetyki i Zapachy"
    : row.category;
  const safeName = sanitizePublicCatalogText(row.name || "");
  const safeVariant = sanitizePublicCatalogText(row.variant || "");
  const safeDesc = sanitizePublicCatalogText(row.description || "");
  const safeCategory = sanitizePublicCatalogText(effectiveCategory || "Akcesoria") || "Akcesoria";
  return stripSensitiveProductKeys({
    id: row.id,
    sku: row.sku,
    category: safeCategory,
    name: safeName,
    packSize: Number(row.pack_size),
    packPrice: Number(row.pack_price),
    variant: safeVariant,
    badge: row.badge,
    stock: row.stock,
    imageUrl: toPublicProductImageUrl(row.image_url, row.sku, row.id),
    desc: safeDesc,
    sortOrder: Number(row.sort_order),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    isPublished: row.is_published ?? 1,
  });
}

function parsePromoCodes(raw: string | undefined): Record<string, number> {
  if (!raw) return DEFAULT_PROMO_CODES;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const pct = Number(v);
      if (k.trim() && Number.isFinite(pct) && pct > 0 && pct <= 50) {
        out[k.trim().toUpperCase()] = pct;
      }
    }
    return Object.keys(out).length ? out : DEFAULT_PROMO_CODES;
  } catch {
    return DEFAULT_PROMO_CODES;
  }
}

function serializePublicSettings(row: SettingsRow | null) {
  return {
    storeName: row?.store_name || "Mix Hurt Wolka",
    whatsapp: row?.whatsapp || "48880659992",
    messengerId: row?.messenger_id || "61597170003642",
    customLogoUrl: row?.custom_logo_url || "",
    announcementText:
      row?.announcement_text ||
      "Wysyłka 24h PL & UE • DPD / InPost / COD • Wólka Kosowska • Kartony i Palety",
    promoCodes: parsePromoCodes(row?.promo_codes_json),
  };
}

function parseCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

function buildSessionCookie(request: Request, token: string, maxAgeSeconds: number): string {
  const isHttps = new URL(request.url).protocol === "https:";
  const flags = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttps) flags.push("Secure");
  return flags.join("; ");
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(`mhw-admin-session-v2:${secret}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function buildSignedSessionToken(
  secret: string,
  expiresAt: number,
  prefix: "v2" | "v2s",
): Promise<string> {
  const nonce = generateSecureToken(24);
  const payload = `${prefix}.${expiresAt}.${nonce}`;
  const sig = await hmacSha256Hex(secret, payload);
  return `${payload}.${sig}`;
}

async function verifySignedSessionToken(
  secret: string,
  token: string,
  allowedPrefixes: ReadonlyArray<"v2" | "v2s">,
): Promise<boolean> {
  if (!secret) return false;
  const parts = token.split(".");
  if (parts.length !== 4) return false;
  const [prefix, expRaw, nonce, sig] = parts;
  if (!allowedPrefixes.includes(prefix as "v2" | "v2s")) return false;
  if (!nonce || nonce.length < 16 || !sig || sig.length !== 64) return false;
  const expiresAt = Number(expRaw);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return false;
  const expectedSig = await hmacSha256Hex(secret, `${prefix}.${expRaw}.${nonce}`);
  return constantTimeEquals(sig, expectedSig);
}

async function getSettingsRow(db: D1Database): Promise<SettingsRow | null> {
  return db
    .prepare(
      "SELECT id, store_name, whatsapp, messenger_id, custom_logo_url, announcement_text, promo_codes_json, admin_password_hash, updated_at FROM store_settings WHERE id = 1",
    )
    .first<SettingsRow>();
}

async function isAuthenticatedAdmin(c: AppContext): Promise<boolean> {
  const rawToken = parseCookie(c.req.header("Cookie") ?? null, SESSION_COOKIE_NAME);
  if (!rawToken || rawToken.length < 32) return false;
  const sessionSecret = (c.env.SESSION_SECRET || c.env.ADMIN_PASSWORD || "").trim();
  const tokenHash = await sha256Hex(rawToken);
  const now = Date.now();

  let d1Error = false;
  try {
    const row = await c.env.DB.prepare(
      "SELECT token_hash, expires_at FROM admin_sessions WHERE token_hash = ?",
    )
      .bind(tokenHash)
      .first<{ token_hash: string; expires_at: number }>();

    if (row && Number(row.expires_at) > now) {
      return true;
    }
    if (row) {
      c.executionCtx.waitUntil(
        c.env.DB.prepare("DELETE FROM admin_sessions WHERE token_hash = ?")
          .bind(tokenHash)
          .run()
          .catch(() => undefined),
      );
      return false;
    }
  } catch {
    d1Error = true;
  }

  // Allow stateless HMAC-signed tokens when D1 is unavailable (e.g. free-tier quota exceeded)
  // or when the session was issued in stateless fallback mode ("v2s.") during a D1 outage.
  if (d1Error) {
    return verifySignedSessionToken(sessionSecret, rawToken, ["v2", "v2s"]);
  }
  if (rawToken.startsWith("v2s.")) {
    return verifySignedSessionToken(sessionSecret, rawToken, ["v2s"]);
  }
  return false;
}

async function requireAdmin(c: AppContext): Promise<Response | null> {
  const ok = await isAuthenticatedAdmin(c);
  if (!ok) {
    return c.json({ error: "Brak autoryzacji administratora." }, 401);
  }
  return null;
}

const BOOTSTRAP_CACHE_URL = "https://mixhurtwolka.shop/__cache/bootstrap-v6";
const PRODUCTS_CACHE_URL = "https://mixhurtwolka.shop/__cache/products-v4";
const MERKANDI_FEED_CACHE_URL = "https://mixhurtwolka.shop/__cache/merkandi-xml-v2";
const SITEMAP_INDEX_CACHE_URL = "https://mixhurtwolka.shop/__cache/sitemap-index-v2";
const SITEMAP_DYNAMIC_CACHE_URL = "https://mixhurtwolka.shop/__cache/sitemap-dynamic-v1";
const SITEMAP_CORE_CACHE_URL = "https://mixhurtwolka.shop/__cache/sitemap-core-v1";
const SITEMAP_PURGE_MAX_PAGES = 8;
function sitemapProductsCacheUrl(page: number): string {
  return `https://mixhurtwolka.shop/__cache/sitemap-products-${page}-v1`;
}

function hasPrivateAuthSignals(c: AppContext): boolean {
  const cookie = c.req.header("Cookie") || "";
  if (cookie.includes("mhw_admin_session=")) return true;
  if ((c.req.header("Authorization") || "").trim()) return true;
  if ((c.req.header("X-API-Key") || "").trim()) return true;
  return false;
}

const MESSENGER_URL = "https://m.me/61597170003642";
const UNIFIED_FIRST_COMMENT_FOOTER = `🔗 Sklep internetowy: https://mixhurtwolka.shop\n📩 Messenger: ${MESSENGER_URL}`;
const CATALOG_MEMO_TTL_MS = 10 * 60 * 1000;
const PUBLIC_CATALOG_CACHE_CONTROL =
  "public, max-age=600, s-maxage=600, stale-while-revalidate=300";
const IMAGE_SEARCH_RATE_LIMIT = 12;
const IMAGE_SEARCH_WINDOW_MS = 10 * 60 * 1000;
const ORDER_RATE_LIMIT = 10;
const ORDER_WINDOW_MS = 15 * 60 * 1000;

interface CachedCatalogSnapshot {
  products: ReturnType<typeof serializePublicProduct>[];
  rawImageByKey: Record<string, string>;
  hiddenIds: string[];
  hiddenSkus: string[];
  settings: ReturnType<typeof serializePublicSettings>;
  fetchedAt: number;
}

let catalogMemo: CachedCatalogSnapshot | null = null;

function buildRawImageByKey(rows: ProductRow[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const r of rows) {
    const url = (r.image_url || "").trim();
    if (!url) continue;
    if (r.id) map[r.id.toUpperCase()] = url;
    const sku = String(r.sku || "").trim().toUpperCase();
    if (sku) map[sku] = url;
  }
  return map;
}

function getClientIp(c: AppContext): string {
  return (
    c.req.header("CF-Connecting-IP") ||
    c.req.header("X-Forwarded-For")?.split(",")[0]?.trim() ||
    "local"
  );
}

function getEdgeCatalogPurgeUrls(productCacheKeys: readonly string[] = []): string[] {
  const urls = [
    BOOTSTRAP_CACHE_URL,
    PRODUCTS_CACHE_URL,
    MERKANDI_FEED_CACHE_URL,
    SITEMAP_INDEX_CACHE_URL,
    SITEMAP_DYNAMIC_CACHE_URL,
    SITEMAP_CORE_CACHE_URL,
  ];
  for (const category of VALID_CATEGORIES) {
    urls.push(`https://mixhurtwolka.shop/__cache/seo/c/${encodeURIComponent(category)}`);
  }
  for (let page = 1; page <= SITEMAP_PURGE_MAX_PAGES; page++) {
    urls.push(sitemapProductsCacheUrl(page));
  }
  for (const key of productCacheKeys) {
    const encodedKey = encodeURIComponent(key);
    urls.push(
      `https://mixhurtwolka.shop/__cache/seo/p/${encodedKey}`,
      `https://mixhurtwolka.shop/__cache/api/product?key=${encodeURIComponent(key.toUpperCase())}`,
    );
  }
  return urls;
}

function purgeBootstrapCache(c: AppContext, productCacheKeys: readonly string[] = []): void {
  catalogMemo = null;
  const edgeCache =
    typeof caches !== "undefined" ? (caches as unknown as { default?: Cache }).default : undefined;
  if (!edgeCache) return;
  try {
    c.executionCtx.waitUntil(
      Promise.allSettled(
        getEdgeCatalogPurgeUrls(productCacheKeys).map((u) => edgeCache.delete(new Request(u))),
      ),
    );
  } catch {
    // Ignore cache API errors in local/test environments
  }
}

async function purgeEdgeCatalogCaches(productCacheKeys: readonly string[] = []): Promise<void> {
  catalogMemo = null;
  const edgeCache =
    typeof caches !== "undefined" ? (caches as unknown as { default?: Cache }).default : undefined;
  if (!edgeCache) return;
  try {
    await Promise.allSettled(
      getEdgeCatalogPurgeUrls(productCacheKeys).map((u) => edgeCache.delete(new Request(u))),
    );
  } catch {
    // Ignore cache API errors in local/test environments
  }
}

async function loadCatalogWithCache(
  c: AppContext,
  opts: { includeUnpublished?: boolean } = {},
): Promise<{
  products: ReturnType<typeof serializePublicProduct>[];
  rawImageByKey: Record<string, string>;
  hiddenIds: string[];
  hiddenSkus: string[];
  settings: ReturnType<typeof serializePublicSettings>;
  cacheState: "MEMO" | "D1" | "DEGRADED" | "EDGE";
}> {
  const includeUnpublished = Boolean(opts.includeUnpublished);
  const now = Date.now();
  if (!includeUnpublished && catalogMemo && now - catalogMemo.fetchedAt < CATALOG_MEMO_TTL_MS) {
    return {
      products: catalogMemo.products,
      rawImageByKey: catalogMemo.rawImageByKey,
      hiddenIds: catalogMemo.hiddenIds,
      hiddenSkus: catalogMemo.hiddenSkus,
      settings: catalogMemo.settings,
      cacheState: "MEMO",
    };
  }

  // Edge cache (Cloudflare Cache API) cho phản hồi công khai, không yêu cầu xác thực.
  // Giảm lượt đọc D1, giúp tránh hết quota free tier (mã 7500).
  const authenticated = includeUnpublished ? true : await isAuthenticatedAdmin(c);
  const edgeCache =
    typeof caches !== "undefined" ? (caches as unknown as { default?: Cache }).default : undefined;
  const edgeCacheKey = new Request(PRODUCTS_CACHE_URL);
  if (!authenticated && edgeCache) {
    try {
      const cached = await edgeCache.match(edgeCacheKey);
      if (cached) {
        const body = (await cached.json()) as {
          products: ReturnType<typeof serializePublicProduct>[];
          rawImageByKey?: Record<string, string>;
          rawRows?: ProductRow[];
          hiddenIds?: string[];
          hiddenSkus?: string[];
          settings: ReturnType<typeof serializePublicSettings>;
          fetchedAt: number;
        };
        if (body && Array.isArray(body.products)) {
          const rawImageByKey =
            body.rawImageByKey && typeof body.rawImageByKey === "object"
              ? body.rawImageByKey
              : Array.isArray(body.rawRows)
                ? buildRawImageByKey(body.rawRows)
                : {};
          catalogMemo = {
            products: body.products,
            rawImageByKey,
            hiddenIds: Array.isArray(body.hiddenIds) ? body.hiddenIds : [],
            hiddenSkus: Array.isArray(body.hiddenSkus) ? body.hiddenSkus : [],
            settings: body.settings ?? serializePublicSettings(null),
            fetchedAt: body.fetchedAt ?? now,
          };
          return {
            products: catalogMemo.products,
            rawImageByKey: catalogMemo.rawImageByKey,
            hiddenIds: catalogMemo.hiddenIds,
            hiddenSkus: catalogMemo.hiddenSkus,
            settings: catalogMemo.settings,
            cacheState: "EDGE",
          };
        }
      }
    } catch {
      // Ignore cache API errors in local/test environments
    }
  }

  try {
    const productSql = includeUnpublished
      ? `SELECT id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at, is_published
         FROM products
         ORDER BY
           CASE WHEN LOWER(COALESCE(stock, '')) LIKE '%wyprzed%' OR LOWER(COALESCE(stock, '')) LIKE '%brak%' OR LOWER(COALESCE(stock, '')) LIKE '%niedost%' THEN 1 ELSE 0 END ASC,
           CASE WHEN TRIM(COALESCE(image_url, '')) = '' THEN 1 ELSE 0 END ASC,
           created_at DESC,
           updated_at DESC,
           sort_order ASC
         LIMIT 20000`
      : `SELECT id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at, is_published
         FROM products
         WHERE is_published = 1
         ORDER BY
           CASE WHEN LOWER(COALESCE(stock, '')) LIKE '%wyprzed%' OR LOWER(COALESCE(stock, '')) LIKE '%brak%' OR LOWER(COALESCE(stock, '')) LIKE '%niedost%' THEN 1 ELSE 0 END ASC,
           CASE WHEN TRIM(COALESCE(image_url, '')) = '' THEN 1 ELSE 0 END ASC,
           created_at DESC,
           updated_at DESC,
           sort_order ASC
         LIMIT 20000`;

    const [productsRes, settingsRow, hiddenRes] = await Promise.all([
      c.env.DB.prepare(productSql).all<ProductRow>(),
      getSettingsRow(c.env.DB),
      includeUnpublished
        ? Promise.resolve({ results: [] as Array<{ id: string; sku: string }> })
        : c.env.DB.prepare("SELECT id, sku FROM products WHERE is_published = 0 LIMIT 20000").all<{
            id: string;
            sku: string;
          }>(),
    ]);

    const rawRows = productsRes.results ?? [];
    const products = rawRows.map(serializePublicProduct);
    const rawImageByKey = buildRawImageByKey(rawRows);
    const hiddenRows = hiddenRes.results ?? [];
    const hiddenIds = hiddenRows.map((r) => r.id).filter(Boolean);
    const hiddenSkus = Array.from(
      new Set(hiddenRows.map((r) => String(r.sku || "").trim().toUpperCase()).filter(Boolean)),
    );
    const settings = serializePublicSettings(settingsRow);
    if (!includeUnpublished) {
      catalogMemo = { products, rawImageByKey, hiddenIds, hiddenSkus, settings, fetchedAt: now };
    }

    // Lưu vào Edge cache — KHÔNG cache khi D1 ném lỗi.
    // Chỉ lưu `products` + map ảnh gọn `rawImageByKey` (tránh nhân đôi `rawRows` làm tràn CPU khi parse JSON).
    if (!authenticated && edgeCache) {
      try {
        const toCache = new Response(
          JSON.stringify({
            products,
            rawImageByKey,
            hiddenIds,
            hiddenSkus,
            settings,
            fetchedAt: now,
          }),
          {
            status: 200,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": PUBLIC_CATALOG_CACHE_CONTROL,
            },
          },
        );
        c.executionCtx.waitUntil(edgeCache.put(edgeCacheKey, toCache));
      } catch {
        // Ignore cache API errors in local/test environments
      }
    }

    return { products, rawImageByKey, hiddenIds, hiddenSkus, settings, cacheState: "D1" };
  } catch (err) {
    console.error(
      JSON.stringify({
        event: "d1_catalog_degraded",
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    // KHÔNG ghi cache khi D1 throw error để tránh ghim mảng r [] trong 5 phút.
    if (catalogMemo) {
      return {
        products: catalogMemo.products,
        rawImageByKey: catalogMemo.rawImageByKey,
        hiddenIds: catalogMemo.hiddenIds,
        hiddenSkus: catalogMemo.hiddenSkus,
        settings: catalogMemo.settings,
        cacheState: "DEGRADED",
      };
    }
    return {
      products: [],
      rawImageByKey: {},
      hiddenIds: [],
      hiddenSkus: [],
      settings: serializePublicSettings(null),
      cacheState: "DEGRADED",
    };
  }
}

type PublicCatalogProduct = ReturnType<typeof serializePublicProduct>;
const SEO_SHARD_COUNT = 128;
const SEO_SHARD_TTL_MS = 30 * 60 * 1000;
const SEO_SHARD_MAX_CACHE = 16;

interface SeoShardRecord {
  id: string;
  sku: string;
  category: string;
  name: string;
  packSize: number;
  packPrice: number;
  variant: string;
  badge: string;
  stock: string;
  imageUrl: string;
  desc: string;
  updatedAt: number;
}

interface SeoShardMeta {
  total: number;
  shardCount: number;
  categoryCounts: Record<string, number>;
  generatedAt: string;
}

const seoShardCache = new Map<string, { data: Record<string, SeoShardRecord>; fetchedAt: number }>();
let seoShardMetaMemo: { data: SeoShardMeta; fetchedAt: number } | null = null;

/** Deterministic FNV-1a 32-bit hash -> 2-char hex bucket ("00".."7f"). Must match scripts/build-seo-shards.mjs. */
function shardPrefixForKey(rawKey: string): string {
  const key = String(rawKey || "").trim().toUpperCase();
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const bucket = (hash >>> 0) % SEO_SHARD_COUNT;
  return bucket.toString(16).padStart(2, "0");
}

function normalizeShardRecord(r: SeoShardRecord, now: number): PublicCatalogProduct {
  const safeCategory = sanitizePublicCatalogText(r.category || "Akcesoria") || "Akcesoria";
  const rawImageUrl = typeof r.imageUrl === "string" ? r.imageUrl.trim() : "";
  const updatedAt = Number.isFinite(Number(r.updatedAt)) && Number(r.updatedAt) > 0 ? Number(r.updatedAt) : now;
  return {
    id: r.id,
    sku: r.sku || r.id,
    category: safeCategory,
    name: sanitizePublicCatalogText(r.name),
    packSize: Number.isFinite(Number(r.packSize)) && Number(r.packSize) > 0 ? Math.round(Number(r.packSize)) : 1,
    packPrice: Math.round(Number(r.packPrice) * 100) / 100,
    variant: sanitizePublicCatalogText(r.variant || ""),
    badge: r.badge || "",
    stock: r.stock || "Dostępny",
    imageUrl: toPublicProductImageUrl(rawImageUrl, r.sku, r.id),
    desc: sanitizePublicCatalogText(r.desc || ""),
    sortOrder: 0,
    createdAt: updatedAt,
    updatedAt,
    isPublished: 1,
  };
}

async function loadStaticShardMeta(c: AppContext): Promise<SeoShardMeta | null> {
  const now = Date.now();
  if (seoShardMetaMemo && now - seoShardMetaMemo.fetchedAt < SEO_SHARD_TTL_MS) {
    return seoShardMetaMemo.data;
  }
  if (!c.env.ASSETS) return null;
  try {
    const res = await c.env.ASSETS.fetch(new Request("https://mixhurtwolka.shop/pimg/seo-shards/meta.json"));
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (!res.ok || !ct.includes("json")) return seoShardMetaMemo?.data ?? null;
    const data = (await res.json()) as SeoShardMeta;
    if (!data || typeof data.total !== "number") return seoShardMetaMemo?.data ?? null;
    seoShardMetaMemo = { data, fetchedAt: now };
    return data;
  } catch {
    return seoShardMetaMemo?.data ?? null;
  }
}

async function loadSeoShardBucket(
  c: AppContext,
  prefix: string,
): Promise<Record<string, SeoShardRecord> | null> {
  const now = Date.now();
  const cached = seoShardCache.get(prefix);
  if (cached && now - cached.fetchedAt < SEO_SHARD_TTL_MS) {
    return cached.data;
  }
  if (!c.env.ASSETS) return null;
  try {
    const res = await c.env.ASSETS.fetch(
      new Request(`https://mixhurtwolka.shop/pimg/seo-shards/${prefix}.json`),
    );
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (!res.ok || !ct.includes("json")) return null;
    const data = (await res.json()) as Record<string, SeoShardRecord>;
    if (!data || typeof data !== "object") return null;
    if (seoShardCache.size >= SEO_SHARD_MAX_CACHE && !seoShardCache.has(prefix)) {
      const oldestKey = seoShardCache.keys().next().value;
      if (oldestKey) seoShardCache.delete(oldestKey);
    }
    seoShardCache.set(prefix, { data, fetchedAt: now });
    return data;
  } catch {
    return null;
  }
}

async function loadStaticShardItem(
  c: AppContext,
  idOrSku: string,
): Promise<{ product: PublicCatalogProduct; rawImageUrl: string } | null> {
  const key = String(idOrSku || "").trim().toUpperCase();
  if (!key) return null;
  const bucket = await loadSeoShardBucket(c, shardPrefixForKey(key));
  const record = bucket?.[key];
  if (!record || !record.id || !record.name || !(Number(record.packPrice) > 0)) return null;
  return {
    product: normalizeShardRecord(record, Date.now()),
    rawImageUrl: (record.imageUrl || "").trim(),
  };
}

async function loadStaticShardItemsBatch(
  c: AppContext,
  idsOrSkus: string[],
): Promise<Map<string, PublicCatalogProduct>> {
  const result = new Map<string, PublicCatalogProduct>();
  const prefixes = Array.from(new Set(idsOrSkus.map((k) => shardPrefixForKey(k))));
  const buckets = await Promise.all(prefixes.map(async (p) => [p, await loadSeoShardBucket(c, p)] as const));
  const bucketMap = new Map(buckets);
  const now = Date.now();
  for (const rawId of idsOrSkus) {
    const key = String(rawId || "").trim().toUpperCase();
    const record = bucketMap.get(shardPrefixForKey(key))?.[key];
    if (record && record.id && record.name && Number(record.packPrice) > 0) {
      result.set(rawId, normalizeShardRecord(record, now));
    }
  }
  return result;
}

async function loadFullPublicCatalog(c: AppContext): Promise<{
  products: PublicCatalogProduct[];
  d1Count: number;
  staticCount: number;
  hiddenIds: string[];
  hiddenSkus: string[];
  settings: ReturnType<typeof serializePublicSettings>;
  cacheState: "MEMO" | "D1" | "DEGRADED" | "EDGE";
}> {
  const [catalog, meta] = await Promise.all([
    loadCatalogWithCache(c),
    loadStaticShardMeta(c),
  ]);
  return {
    products: catalog.products,
    d1Count: catalog.products.length,
    staticCount: meta?.total ?? 0,
    hiddenIds: catalog.hiddenIds,
    hiddenSkus: catalog.hiddenSkus,
    settings: catalog.settings,
    cacheState: catalog.cacheState,
  };
}

const app = new Hono<{ Bindings: AppEnv }>();

async function hasValidAdminApiKey(c: AppContext, allowedKeys: Array<string | undefined>): Promise<boolean> {
  const apiKey = (c.req.header("X-API-Key") || "").trim();
  if (!apiKey) return false;
  const validKeys = allowedKeys.map((k) => (k || "").trim()).filter((k) => k.length > 0);
  for (const validKey of validKeys) {
    if (await constantTimeEquals(apiKey, validKey)) {
      return true;
    }
  }
  return false;
}

// Skill Manager: chặn /api/skills/* trước khi đến middleware API chung.
// Chỉ /api/skills/health là công khai; mọi route còn lại (bao gồm image-proxy và quét đối thủ) bắt buộc Admin + CSRF!
app.use("/api/skills/*", async (c) => {
  if (c.req.path !== "/api/skills/health") {
    if (!isAllowedAdminOrigin(c.req.raw)) {
      return c.json({ ok: false, error: "Nieprawidłowe źródło żądania (ochrona CSRF)." }, 403);
    }
    const denied = await requireAdmin(c);
    if (denied) return denied;
  }
  const skillRes = await handleSkillRoute(c.req.raw, c.env, c.executionCtx);
  if (skillRes) return skillRes;
  return c.json({ ok: false, error: "Skill route not handled" }, 404);
});

// Structured observability logging & API security headers
app.use("/api/*", async (c, next) => {
  const start = Date.now();
  await next();
  const isMedia =
    c.req.path.startsWith("/api/media/") ||
    c.req.path.startsWith("/api/img/") ||
    c.req.path.startsWith("/cdn-img/");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", isMedia ? "no-referrer" : "strict-origin-when-cross-origin");
  c.header("X-Robots-Tag", "noindex, nofollow");
  c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  c.header("Cross-Origin-Resource-Policy", isMedia ? "cross-origin" : "same-origin");
  if (!c.res.headers.has("Content-Security-Policy")) {
    c.header("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  }
  if (
    !isMedia &&
    !c.req.path.startsWith("/api/ios/v1/") &&
    c.req.path !== "/api/bootstrap" &&
    c.req.path !== "/api/products" &&
    c.req.path !== "/api/product" &&
    c.req.path !== "/api/bestsellers" &&
    c.req.path !== "/api/search"
  ) {
    c.header("Cache-Control", "no-store");
  }
  console.log(
    JSON.stringify({
      event: "api_request",
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs: Date.now() - start,
    }),
  );
});

// Strict CSRF/Origin enforcement + automatic bootstrap cache invalidation on admin mutations
app.use("/api/admin/*", async (c, next) => {
  const validApiKey = await hasValidAdminApiKey(c, [
    c.env.SCRAPER_INGEST_API_KEY,
    c.env.BRAIN_API_KEY,
    c.env.BOT_API_TOKEN,
  ]);
  if (!validApiKey && !isAllowedAdminOrigin(c.req.raw)) {
    return c.json({ error: "Nieprawidłowe źródło żądania (ochrona CSRF)." }, 403);
  }
  await next();
  const method = c.req.method.toUpperCase();
  if (
    (method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE") &&
    c.res.status >= 200 &&
    c.res.status < 300 &&
    !c.req.path.endsWith("/login") &&
    !c.req.path.endsWith("/logout") &&
    !c.req.path.endsWith("/facebook/upload-photo")
  ) {
    purgeBootstrapCache(c);
  }
});

// /api/admin/alerts — admin session hoặc X-API-Key (timing-safe), chạy SAU middleware bảo mật & CSRF.
const adminAlertGuard: MiddlewareHandler<{ Bindings: AppEnv }> = async (c, next) => {
  if (await hasValidAdminApiKey(c, [c.env.BOT_API_TOKEN])) {
    await next();
    return;
  }
  const denied = await requireAdmin(c);
  if (denied) return denied;
  await next();
};

app.route("/api/admin/alerts", createAdminAlertsRouter<{ Bindings: AppEnv }>(adminAlertGuard));
app.route(
  "/api/ios/v1",
  createIosWarehouseRouter({
    onCatalogMutated: purgeEdgeCatalogCaches,
  }),
);
app.route("/api/webhooks/whatsapp", createWhatsappWebhookRouter<{ Bindings: AppEnv }>());
app.route("/api/compliance", createPublicComplianceRouter<{ Bindings: AppEnv }>());
app.route("/api/admin", createEcosystemAdminRouter<{ Bindings: AppEnv }>(adminAlertGuard));
app.route("/api/admin", createEcosystemExpertAdminRouter<{ Bindings: AppEnv }>(adminAlertGuard));
app.route("/feeds", createSellasistFeedRouter<{ Bindings: AppEnv }>());
app.route("/api/config", createChannelBTiktokPixelRouter<{ Bindings: AppEnv }>());

async function isAuthorizedScraperOrAdmin(c: AppContext): Promise<boolean> {
  if (await hasValidAdminApiKey(c, [c.env.SCRAPER_INGEST_API_KEY, c.env.BRAIN_API_KEY, c.env.BOT_API_TOKEN])) {
    return true;
  }
  return isAuthenticatedAdmin(c);
}

const scraperOrAdminGuard: MiddlewareHandler<{ Bindings: AppEnv }> = async (c, next) => {
  if (await isAuthorizedScraperOrAdmin(c as unknown as AppContext)) {
    await next();
    return;
  }
  return c.json({ error: "Brak autoryzacji." }, 401);
};

registerSeoPlatformRoutes<{ Bindings: AppEnv }>(app, adminAlertGuard, scraperOrAdminGuard);

// ==========================================
// BOT 1 & BOT 5 — VPS SCRAPER BRIDGE ENDPOINTS
// ==========================================

// POST /api/admin/scraper/ingest — Ingest batch of 25-50 products from VPS
app.post("/api/admin/scraper/ingest", async (c) => {
  if (!(await isAuthorizedScraperOrAdmin(c))) {
    return c.json({ error: "Brak autoryzacji (nieprawidłowy klucz API lub brak sesji)." }, 401);
  }

  let body: {
    sourceCode?: string;
    sourceDomain?: string;
    sourceName?: string;
    items?: Array<{
      sku: string;
      name: string;
      category?: string;
      pack_size?: number;
      pack_price?: number;
      supplier_unit_netto?: number;
      sell_netto_pln?: number;
      image_urls?: string[];
      image_url?: string;
      description?: string;
      stock_status?: string;
      is_hot_hit?: boolean;
      hot_score?: number;
      hala?: string;
      booth?: string;
      stall_name?: string;
      source_url?: string;
      source_url_hash?: string;
      cluster_key?: string;
    }>;
    total_source_items?: number;
  };

  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Nieprawidłowy format JSON." }, 400);
  }

  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (rawItems.length === 0) {
    return c.json({ error: "Brak pozycji do zaimportowania." }, 400);
  }

  const guardResult = await sanitizeAndValidateIngestPayload(body as Record<string, unknown>);
  if (!guardResult.ok) {
    return c.json(
      {
        ok: false,
        error: "INGEST_DOMAIN_POLICY_VIOLATION",
        violations: guardResult.violations,
      },
      422,
    );
  }
  body = guardResult.sanitized as typeof body;
  const items = Array.isArray(body.items) ? body.items : [];

  const sourceCode = (body.sourceCode || "mhw").toLowerCase().trim();
  const sourceDomain = (body.sourceDomain || `${sourceCode}.pl`).toLowerCase().trim();

  // Anomaly Guard: if total_source_items provided and previous run dropped by > 40%
  if (typeof body.total_source_items === "number" && body.total_source_items > 0) {
    const lastRun = await c.env.DB.prepare(
      "SELECT items_scraped FROM scraper_runs WHERE source_domain = ? AND status = 'completed' ORDER BY started_at DESC LIMIT 1"
    ).bind(sourceDomain).first<{ items_scraped: number }>();

    if (lastRun && Number(lastRun.items_scraped) > 20) {
      const dropPct = (Number(lastRun.items_scraped) - body.total_source_items) / Number(lastRun.items_scraped);
      if (dropPct > 0.40) {
        await emitAdminAlert(c.env.DB, {
          alertType: "ANOMALY_409",
          severity: "critical",
          sourceCode,
          refId: `drop-${sourceCode}-${Math.floor(Date.now() / 3600000)}`,
          title: `Anomaly Guard 409: spadek ${(dropPct * 100).toFixed(1)}%`,
          payload: {
            sourceCode,
            previous: Number(lastRun.items_scraped),
            current: body.total_source_items,
            dropPct: Math.round(dropPct * 1000) / 10,
          },
        }).catch(() => undefined);
        return c.json({
          error: "ANOMALY_DETECTED_LARGE_DROP",
          message: `Wykryto spadek liczby produktów o ${(dropPct * 100).toFixed(1)}% (poprzednio: ${lastRun.items_scraped}, teraz: ${body.total_source_items}). Import wstrzymany.`
        }, 409);
      }
    }
  }

  const now = Date.now();
  const supplierId = `sup_${sourceCode}`;

  // Ensure supplier exists
  await c.env.DB.prepare(
    `INSERT INTO suppliers (id, name, domain, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(domain) DO UPDATE SET updated_at = excluded.updated_at`
  ).bind(supplierId, body.sourceName || sourceDomain, sourceDomain, now, now).run().catch(() => undefined);

  // Process items in D1 batches (chunks of 20 to stay well under param & statement limits)
  const chunkSize = 20;
  let importedCount = 0;
  let skippedNoPrice = 0;
  const hotHitRefreshStmts: D1PreparedStatement[] = [];

  const SUPPLIER_DESC_NEEDLES = [
    "hurtowniawolka",
    "wolka-centrum",
    "wolkacentrum",
    "wolka24",
    "wolkahurt",
    "wukonghurtownia",
    "ehurtwolka",
    "centrumhurt",
    "gdonline",
    "e24wolka",
    "asg3hurt",
    "ikonka.eu",
    "hurtowniazabawek",
    "hurtowniaprzemyslowa",
    "http://",
    "https://",
  ] as const;
  const dirtyDescSql = (tableAlias: string) =>
    SUPPLIER_DESC_NEEDLES.map(
      (needle) => `INSTR(LOWER(COALESCE(${tableAlias}.description, '')), '${needle}') > 0`,
    ).join(" OR ");
  const dirtyOffersDescSql = dirtyDescSql("supplier_offers");
  const dirtyProductsDescSql = dirtyDescSql("products");

  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize);
    const statements: D1PreparedStatement[] = [];

    for (const item of chunk) {
      const sku = (item.sku || "").trim().toUpperCase();
      if (!sku) continue;

      const name = (item.name || "").trim() || sku;
      const category = normalizeCategory(item.category, "Odzież");
      const packSize = Math.max(1, Math.floor(Number(item.pack_size) || 1));
      const rawPackPrice = Number(item.pack_price ?? item.sell_netto_pln ?? 0);
      if (!Number.isFinite(rawPackPrice) || rawPackPrice <= 0) {
        skippedNoPrice += 1;
        continue;
      }
      const packPrice = Math.round(rawPackPrice * 100) / 100;
      const isHotHit = item.is_hot_hit ? 1 : 0;
      const hotScore = Math.max(0, Math.floor(Number(item.hot_score) || (isHotHit ? 90 : 50)));
      const imageUrls = Array.isArray(item.image_urls) && item.image_urls.length > 0 ? item.image_urls : (item.image_url ? [item.image_url] : []);
      const primaryImageUrl = imageUrls[0] || "";
      const desc = (item.description || "").trim();
      const stockStatus = item.stock_status || "Dostępny";
      const offerId = `off_${sourceCode}_${sku.toLowerCase().replace(/[^a-z0-9_-]/g, "")}`;
      const prodId = `p_${sku.toLowerCase().replace(/[^a-z0-9_-]/g, "")}`;

      // 1. Upsert supplier_offers
      statements.push(
        c.env.DB.prepare(
          `INSERT INTO supplier_offers (id, supplier_id, supplier_sku, source_url, category, name_pl, pack_size, pack_price, image_urls_json, description, stock_status, scraped_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             pack_price = excluded.pack_price,
             image_urls_json = excluded.image_urls_json,
             description = CASE
               WHEN TRIM(COALESCE(excluded.description, '')) = '' THEN supplier_offers.description
               WHEN TRIM(COALESCE(supplier_offers.description, '')) = '' THEN excluded.description
               WHEN (${dirtyOffersDescSql})
                 OR INSTR(LOWER(COALESCE(supplier_offers.description, '')), 'cena hurtowa:') = 1
                 OR INSTR(LOWER(COALESCE(supplier_offers.description, '')), 'cena ze źródła:') = 1
               THEN excluded.description
               ELSE supplier_offers.description
             END,
             stock_status = excluded.stock_status,
             scraped_at = excluded.scraped_at`
        ).bind(
          offerId,
          supplierId,
          sku,
          item.source_url_hash || "",
          category,
          name,
          packSize,
          packPrice,
          JSON.stringify(imageUrls),
          desc,
          stockStatus,
          now
        )
      );

      // 2. Upsert public_catalog (products table)
            statements.push(
              c.env.DB.prepare(
                `INSERT INTO products (id, sku, category, name, name_pl, pack_size, pack_price, image_url, description, is_published, is_archived, is_daily_hot, hot_score, created_at, updated_at, last_synced_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?, ?)
                 ON CONFLICT(sku) DO UPDATE SET
                   name = excluded.name,
                   name_pl = excluded.name_pl,
                   pack_size = excluded.pack_size,
                   pack_price = excluded.pack_price,
                   image_url = CASE
                     WHEN TRIM(COALESCE(excluded.image_url, '')) <> '' THEN excluded.image_url
                     ELSE products.image_url
                   END,
                   description = CASE
                     WHEN TRIM(COALESCE(excluded.description, '')) = '' THEN products.description
                     WHEN TRIM(COALESCE(products.description, '')) = '' THEN excluded.description
                     WHEN (${dirtyProductsDescSql})
                       OR INSTR(LOWER(COALESCE(products.description, '')), 'cena hurtowa:') = 1
                       OR INSTR(LOWER(COALESCE(products.description, '')), 'cena ze źródła:') = 1
                     THEN excluded.description
                     ELSE products.description
                   END,
                   is_published = 1,
                   is_archived = 0,
                   is_daily_hot = excluded.is_daily_hot,
                   hot_score = excluded.hot_score,
                   updated_at = excluded.updated_at,
                   last_synced_at = excluded.last_synced_at`,
              ).bind(
                prodId,
                sku,
                category,
                name,
                name,
                packSize,
                packPrice,
                primaryImageUrl,
                desc,
                isHotHit,
                hotScore,
                now,
                now,
                now,
              ),
            );

      if (isHotHit === 1 || hotScore >= 80) {
        const dateKey = warsawDateKey(new Date(now));
        hotHitRefreshStmts.push(
          c.env.DB.prepare(
            `INSERT INTO product_hot_hit_daily (product_id, date_key, posted_to_fb, score_24h, score_7d, rank_position, updated_at)
             VALUES (?, ?, 0, ?, ?, 0, ?)
             ON CONFLICT(product_id, date_key) DO UPDATE SET
               score_24h = MAX(product_hot_hit_daily.score_24h, excluded.score_24h),
               score_7d = MAX(product_hot_hit_daily.score_7d, excluded.score_7d),
               updated_at = excluded.updated_at`
          ).bind(prodId, dateKey, hotScore, hotScore, now)
        );
      }

      importedCount++;
    }

    if (statements.length > 0) {
      await safeBatch(c.env.DB, statements);
    }
  }

  // Refresh Hot Hit ranking cache in bounded chunks via d1-guard
  if (hotHitRefreshStmts.length > 0) {
    await safeBatch(c.env.DB, hotHitRefreshStmts, 20).catch(() => undefined);
  }

  // Record scraper run
    await c.env.DB.prepare(
      `INSERT INTO scraper_runs (id, source_domain, status, items_scraped, items_new, started_at, completed_at)
       VALUES (?, ?, 'completed', ?, ?, ?, ?)`
    ).bind(`run_${now}`, sourceDomain, items.length, importedCount, now, Date.now()).run().catch(() => undefined);

  // Immediately refresh /api/bootstrap, /api/products, and /feeds/merkandi.xml caches
  purgeBootstrapCache(c);

  if (importedCount > 0) {
    const newUrls = items
      .filter((it) => it && it.sku && it.name && isSeoSafeText(`${it.name} ${it.sku}`))
      .slice(0, 200)
      .map((it) => buildCanonicalProductUrl(String(it.name), String(it.sku)));
    if (newUrls.length > 0) {
      c.executionCtx.waitUntil(
        pingIndexNow(c.env, newUrls, "scraper_ingest").catch(() => undefined),
      );
    }
  }

  return c.json({
    ok: true,
    count: importedCount,
    skipped_no_price: skippedNoPrice,
    hot_hit_refreshed: hotHitRefreshStmts.length,
    cache_refreshed: true,
    cache_revalidated: true,
    sourceCode,
  });
});

// GET /api/admin/scraper/checkpoint/:sourceCode
app.get("/api/admin/scraper/checkpoint/:sourceCode", async (c) => {
  if (!(await isAuthorizedScraperOrAdmin(c))) {
    return c.json({ error: "Brak autoryzacji." }, 401);
  }
  const sourceCode = c.req.param("sourceCode").toLowerCase().trim();
  const row = await c.env.DB.prepare(
    "SELECT domain, last_sku, last_page, paused_antibot, updated_at FROM scraper_checkpoints WHERE domain = ?"
  ).bind(sourceCode).first<{ domain: string; last_sku: string; last_page: number; paused_antibot: number; updated_at: number }>();

  return c.json({
    ok: true,
    checkpoint: row ? {
      last_sku: row.last_sku || "",
      last_page: Number(row.last_page) || 1,
      paused_antibot: Number(row.paused_antibot) || 0,
      updated_at: Number(row.updated_at) || 0,
    } : null,
  });
});

// POST /api/admin/scraper/checkpoint/:sourceCode
app.post("/api/admin/scraper/checkpoint/:sourceCode", async (c) => {
  if (!(await isAuthorizedScraperOrAdmin(c))) {
    return c.json({ error: "Brak autoryzacji." }, 401);
  }
  const sourceCode = c.req.param("sourceCode").toLowerCase().trim();
  let body: { last_sku?: string; last_page?: number; paused_antibot?: number };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Nieprawidłowy JSON." }, 400);
  }

  const now = Date.now();
  await c.env.DB.prepare(
    `INSERT INTO scraper_checkpoints (domain, last_sku, last_page, paused_antibot, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(domain) DO UPDATE SET
       last_sku = excluded.last_sku,
       last_page = excluded.last_page,
       paused_antibot = excluded.paused_antibot,
       updated_at = excluded.updated_at`
  ).bind(
    sourceCode,
    body.last_sku || "",
    Number(body.last_page) || 1,
    body.paused_antibot ? 1 : 0,
    now
  ).run();

  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Autopilot control plane (drives /command-center tabs; admin session + CSRF)
// ---------------------------------------------------------------------------

const AUTOPILOT_SOURCES: ReadonlyArray<{ id: string; name: string; domain: string }> = [
  { id: "ik", name: "ikonka.eu", domain: "ikonka.eu" },
  { id: "hw", name: "hurtowniawolka.com", domain: "hurtowniawolka.com" },
  { id: "wc", name: "wolka-centrum.eu", domain: "wolka-centrum.eu" },
  { id: "w24", name: "wolka24.com", domain: "wolka24.com" },
  { id: "wh", name: "wolkahurt.pl", domain: "wolkahurt.pl" },
  { id: "wht", name: "wolkahurtownia.pl", domain: "wolkahurtownia.pl" },
  { id: "wk", name: "wukonghurtownia.pl", domain: "wukonghurtownia.pl" },
  { id: "eh", name: "ehurtwolka.pl", domain: "ehurtwolka.pl" },
  { id: "ch", name: "centrumhurt.pl", domain: "centrumhurt.pl" },
  { id: "gd", name: "gdonline.pl", domain: "gdonline.pl" },
  { id: "e24", name: "e24wolka.eu", domain: "e24wolka.eu" },
  { id: "asg3", name: "asg3hurt.com", domain: "asg3hurt.com" },
  { id: "hz", name: "hurtowniazabawek.pl", domain: "hurtowniazabawek.pl" },
  { id: "hp", name: "hurtowniaprzemyslowa.pl", domain: "hurtowniaprzemyslowa.pl" },
];

async function ensureAutopilotSources(db: D1Database): Promise<void> {
  const now = Date.now();
  const statements = AUTOPILOT_SOURCES.map((s) =>
    db
      .prepare(
        `INSERT INTO suppliers (id, name, domain, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(domain) DO UPDATE SET updated_at = excluded.updated_at`,
      )
      .bind(`sup_${s.id}`, s.name, s.domain, now, now),
  );
  if (statements.length > 0) await safeBatch(db, statements);
}

async function writeAdminAudit(
  db: D1Database,
  action: string,
  details: Record<string, unknown>,
  performedBy: string,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO admin_audit_log (id, action, details_json, performed_by, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(
      `aal_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      action,
      JSON.stringify(details),
      performedBy,
      Date.now(),
    )
    .run()
    .catch(() => undefined);
}

app.get("/api/admin/autopilot/status", async (c) => {
  if (!(await isAuthorizedScraperOrAdmin(c))) return c.json({ error: "Unauthorized" }, 401);
  const db = c.env.DB;
  await ensureAutopilotSources(db);

  const fb = await db
    .prepare(
      `SELECT id, page_id, page_name, autopilot_enabled, updated_at
         FROM admin_fb_config WHERE id = 1`,
    )
    .first<{ id: number; page_id: string; page_name: string; autopilot_enabled: number; updated_at: number }>();

  const sourceRows = await db
    .prepare(
      `SELECT s.id, s.name, s.domain,
              COALESCE(cd.last_sku, cs.last_sku) AS last_sku,
              COALESCE(cd.last_page, cs.last_page) AS last_page,
              MAX(COALESCE(cd.paused_antibot, 0), COALESCE(cs.paused_antibot, 0)) AS paused_antibot,
              MAX(COALESCE(cd.paused, 0), COALESCE(cs.paused, 0)) AS paused,
              COALESCE(NULLIF(cd.pause_reason, ''), cs.pause_reason) AS pause_reason,
              MAX(COALESCE(cd.updated_at, 0), COALESCE(cs.updated_at, 0)) AS updated_at,
              (SELECT r.status FROM scraper_runs r WHERE r.source_domain = s.domain ORDER BY r.started_at DESC LIMIT 1) AS last_status,
              (SELECT r.items_scraped FROM scraper_runs r WHERE r.source_domain = s.domain ORDER BY r.started_at DESC LIMIT 1) AS last_items,
              (SELECT r.started_at FROM scraper_runs r WHERE r.source_domain = s.domain ORDER BY r.started_at DESC LIMIT 1) AS last_started
         FROM suppliers s
         LEFT JOIN scraper_checkpoints cd ON cd.domain = s.domain
         LEFT JOIN scraper_checkpoints cs ON cs.domain = REPLACE(s.id, 'sup_', '') AND cs.domain != s.domain
        ORDER BY s.domain`,
    )
    .all<{
      id: string;
      name: string;
      domain: string;
      last_sku: string | null;
      last_page: number;
      paused_antibot: number;
      paused: number;
      pause_reason: string;
      updated_at: number;
      last_status: string | null;
      last_items: number | null;
      last_started: number | null;
    }>();

  const runs = await db
    .prepare(
      `SELECT id, source_domain, status, items_scraped, items_new, error_message, started_at, completed_at
         FROM scraper_runs ORDER BY started_at DESC LIMIT 20`,
    )
    .all<{
      id: string;
      source_domain: string;
      status: string;
      items_scraped: number;
      items_new: number;
      error_message: string | null;
      started_at: number;
      completed_at: number | null;
    }>();

  const cipher = await db
    .prepare(
      `SELECT id, domain, cipher_method, status, is_active, created_at
         FROM domain_cipher_rules
        WHERE status = 'proposed_needs_approval'
        ORDER BY created_at DESC LIMIT 50`,
    )
    .all<{ id: string; domain: string; cipher_method: string; status: string; is_active: number; created_at: number }>();

  const alerts = await db
    .prepare(
      `SELECT id, severity, event_type, title, payload_json, occurrence_count, created_at, status
         FROM admin_alerts WHERE status = 'open'
        ORDER BY created_at DESC LIMIT 50`,
    )
    .all<{
      id: string;
      severity: string;
      event_type: string;
      title: string;
      payload_json: string;
      occurrence_count: number;
      created_at: number;
      status: string;
    }>();

  const heartbeat = await db
    .prepare(`SELECT status, last_seen, jobs_json, metrics_json FROM system_heartbeat WHERE id = 1`)
    .first<{ status: string; last_seen: number; jobs_json: string; metrics_json: string }>();

  const counts = await db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM products WHERE is_archived = 0) AS active_products,
              (SELECT COUNT(*) FROM products WHERE is_archived = 1) AS archived_products,
              (SELECT COUNT(*) FROM fb_delayed_comments WHERE status = 'pending') AS pending_comments,
              (SELECT COUNT(*) FROM domain_cipher_rules WHERE status = 'proposed_needs_approval') AS pending_cipher_rules`,
    )
    .first<{ active_products: number; archived_products: number; pending_comments: number; pending_cipher_rules: number }>();

  return c.json({
    ok: true,
    fb: fb
      ? {
          page_id: fb.page_id,
          page_name: fb.page_name,
          autopilot_enabled: Number(fb.autopilot_enabled) !== 0,
          updated_at: Number(fb.updated_at) || 0,
        }
      : { page_id: "", page_name: "", autopilot_enabled: true, updated_at: 0 },
    sources: (sourceRows.results || []).map((r) => ({
      id: r.id,
      name: r.name,
      domain: r.domain,
      paused: Number(r.paused) !== 0,
      paused_antibot: Number(r.paused_antibot) !== 0,
      pause_reason: r.pause_reason || "",
      last_sku: r.last_sku || "",
      last_page: Number(r.last_page) || 1,
      updated_at: Number(r.updated_at) || 0,
      last_status: r.last_status || "",
      last_items: Number(r.last_items) || 0,
      last_started: Number(r.last_started) || 0,
    })),
    runs: (runs.results || []).map((r) => ({ ...r, started_at: Number(r.started_at) || 0 })),
    pending_cipher_rules: (cipher.results || []).map((r) => ({ ...r, created_at: Number(r.created_at) || 0 })),
    alerts: (alerts.results || []).map((r) => ({ ...r, created_at: Number(r.created_at) || 0 })),
    heartbeat: heartbeat
      ? {
          status: heartbeat.status,
          last_seen: Number(heartbeat.last_seen) || 0,
          jobs: JSON.parse(heartbeat.jobs_json || "{}"),
          metrics: JSON.parse(heartbeat.metrics_json || "{}"),
        }
      : null,
    counts: {
      active_products: Number(counts?.active_products || 0),
      archived_products: Number(counts?.archived_products || 0),
      pending_comments: Number(counts?.pending_comments || 0),
      pending_cipher_rules: Number(counts?.pending_cipher_rules || 0),
    },
  });
});

app.post("/api/admin/autopilot/fb-config", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;
  let body: { autopilot_enabled?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Nieprawidłowy JSON." }, 400);
  }
  const enabled = body.autopilot_enabled === true;
  const now = Date.now();
  await c.env.DB.prepare(
    `INSERT INTO admin_fb_config (id, page_id, page_name, page_token, autopilot_enabled, updated_at)
     VALUES (1, '', '', '', ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       autopilot_enabled = excluded.autopilot_enabled,
       updated_at = excluded.updated_at`,
  )
    .bind(enabled ? 1 : 0, now)
    .run();
  await writeAdminAudit(c.env.DB, "FB_AUTOPILOT_TOGGLE", { autopilot_enabled: enabled }, "admin");
  return c.json({ ok: true, autopilot_enabled: enabled });
});

app.post("/api/admin/autopilot/source", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;
  let body: { source?: unknown; paused?: unknown; reason?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Nieprawidłowy JSON." }, 400);
  }
  const domain = String(body.source || "").trim().toLowerCase();
  if (!domain) return c.json({ error: "Thiếu source." }, 400);
  const paused = body.paused === true;
  const now = Date.now();
  await c.env.DB.prepare(
    `INSERT INTO scraper_checkpoints (domain, last_sku, last_page, paused_antibot, paused, pause_reason, updated_at)
     VALUES (?, '', 1, 0, ?, ?, ?)
     ON CONFLICT(domain) DO UPDATE SET
       paused = excluded.paused,
       pause_reason = excluded.pause_reason,
       updated_at = excluded.updated_at`,
  )
    .bind(domain, paused ? 1 : 0, paused ? String(body.reason || "admin pause") : "", now)
    .run();
  await writeAdminAudit(c.env.DB, "SOURCE_TOGGLE", { domain, paused }, "admin");
  return c.json({ ok: true, domain, paused });
});

app.post("/api/admin/autopilot/cipher", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;
  let body: { id?: unknown; action?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Nieprawidłowy JSON." }, 400);
  }
  const id = String(body.id || "");
  const action = String(body.action || "");
  if (!id || (action !== "approve" && action !== "reject")) {
    return c.json({ error: "id/action không hợp lệ." }, 400);
  }
  const approve = action === "approve";
  const now = Date.now();
  const res = await c.env.DB.prepare(
    `UPDATE domain_cipher_rules
        SET status = ?, is_active = ?, updated_at = ?
      WHERE id = ?`,
  )
    .bind(approve ? "approved" : "rejected", approve ? 1 : 0, now, id)
    .run();
  if ((res.meta?.changes ?? 0) === 0) return c.json({ error: "Không tìm thấy quy tắc." }, 404);
  await writeAdminAudit(c.env.DB, "CIPHER_RULE_DECISION", { id, action }, "admin");
  return c.json({ ok: true, id, action });
});

// Canonical Wólka Kosowska 10-zone opening-hour route resolver (shared with Bot 5 & Command Center)
const PICK_ZONE_RULES: ReadonlyArray<{ zone: string; slot: string; priority: number; aliases: ReadonlyArray<string> }> = [
  { zone: "Chợ đêm", slot: "03:00", priority: 1, aliases: ["cho dem", "chợ đêm", "pch", "chi dem"] },
  { zone: "EACC", slot: "05:00", priority: 2, aliases: ["eacc"] },
  { zone: "GD1", slot: "07:00", priority: 3, aliases: ["gd1", "gd 1"] },
  { zone: "GD2", slot: "07:00", priority: 3, aliases: ["gd2", "gd 2"] },
  { zone: "GD3", slot: "07:00", priority: 3, aliases: ["gd3", "gd 3"] },
  { zone: "GD4", slot: "07:00", priority: 3, aliases: ["gd4", "gd 4"] },
  { zone: "GD5", slot: "07:00", priority: 3, aliases: ["gd5", "gd 5"] },
  { zone: "GD6", slot: "07:00", priority: 3, aliases: ["gd6", "gd 6"] },
  { zone: "ASG", slot: "08:00", priority: 4, aliases: ["asg"] },
  { zone: "EUROPEAN", slot: "08:30+", priority: 5, aliases: ["european", "eu"] },
];

function foldDiacritics(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const COMPILED_PICK_ZONE_MATCHERS = PICK_ZONE_RULES.map((rule) => ({
  rule,
  patterns: rule.aliases.map((alias) => new RegExp(`(?<!\\w)${alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\w)`)),
}));

function resolvePickLocation(rawText: string, explicitHala?: string | null, explicitBooth?: string | null) {
  const halaSource = foldDiacritics(explicitHala || "");
  const fullFolded = foldDiacritics(`${explicitHala || ""} ${rawText || ""}`);

  let matched: (typeof PICK_ZONE_RULES)[number] | null = null;
  for (const candidate of [halaSource, fullFolded]) {
    if (!candidate) continue;
    for (const entry of COMPILED_PICK_ZONE_MATCHERS) {
      if (entry.patterns.some((re) => re.test(candidate))) {
        matched = entry.rule;
        break;
      }
    }
    if (matched) break;
  }

  const boothRaw = `${explicitBooth || ""} ${rawText || ""}`;
  const stallMatch = boothRaw.match(/\b([A-Za-z])\s?[-_]?\s?([1-9][0-9]?)\b/);
  const booth = stallMatch ? `${stallMatch[1].toUpperCase()}${Number(stallMatch[2])}` : "";

  return {
    zone: matched?.zone || "UNASSIGNED",
    hala: (explicitHala || "").trim() || (matched?.zone || ""),
    booth,
    time_slot: matched?.slot || "—",
    sort_priority: matched?.priority ?? 99,
  };
}

function stallSortTuple(booth: string): [string, number] {
  const m = /^([A-Z])(\d+)$/.exec((booth || "").toUpperCase());
  if (!m) return ["ZZZ", 999];
  return [m[1], Number(m[2])];
}

// GET /api/broker/pick-route — Pick route sorted by opening hours (PCH 03:00 -> EACC 05:00 -> GD1-6 07:00 -> ASG 08:00 -> EUROPEAN 08:30+)
app.get("/api/broker/pick-route", async (c) => {
  if (!(await isAuthorizedScraperOrAdmin(c))) {
    return c.json({ error: "Brak autoryzacji." }, 401);
  }

  const orders = await c.env.DB.prepare(
    `SELECT id, order_code, customer_name, customer_phone, notes, items_json, total_pln, status, created_at
     FROM orders
     WHERE status IN ('Nowe', 'new', 'confirmed', 'pending')
     ORDER BY created_at ASC LIMIT 100`
  ).all<{
    id: string;
    order_code: string;
    customer_name: string;
    customer_phone: string;
    notes: string;
    items_json: string;
    total_pln: number;
    status: string;
    created_at: number;
  }>();

  interface SupplierLoc {
    hala: string;
    booth: string;
    stall_name: string;
  }

  const locBySku = new Map<string, SupplierLoc>();
  try {
    const locRows = await c.env.DB.prepare(
      `SELECT UPPER(TRIM(o.supplier_sku)) AS sku_u,
              COALESCE(s.hala, '') AS hala,
              COALESCE(s.booth, '') AS booth,
              COALESCE(s.stall_name, '') AS stall_name
       FROM supplier_offers o
       LEFT JOIN suppliers s ON s.id = o.supplier_id
       WHERE o.is_archived = 0
       ORDER BY o.scraped_at DESC
       LIMIT 2000`
    ).all<{ sku_u: string; hala: string; booth: string; stall_name: string }>();
    for (const r of locRows.results ?? []) {
      if (r.sku_u && !locBySku.has(r.sku_u)) {
        locBySku.set(r.sku_u, { hala: r.hala || "", booth: r.booth || "", stall_name: r.stall_name || "" });
      }
    }
  } catch {
    // supplier_offers / suppliers table may not exist on older local DBs
  }

  interface PickItem {
    order_id: string;
    order_code: string;
    customer_name: string;
    sku: string;
    product_name: string;
    cartons: number;
    hala: string;
    booth: string;
    stall_name: string;
    zone: string;
    time_slot: string;
    sort_priority: number;
    location_source: "supplier_db" | "order_note" | "unassigned";
  }

  const pickItems: PickItem[] = [];

  for (const o of orders.results ?? []) {
    let items: Array<{ sku?: string; name?: string; cartons?: number; qty?: number; hala?: string; booth?: string }> = [];
    try {
      items = JSON.parse(o.items_json);
    } catch {
      continue;
    }

    for (const it of items) {
      const sku = (it.sku || "").trim();
      const sup = locBySku.get(sku.toUpperCase());
      const resolved = resolvePickLocation(
        `${o.notes || ""} ${sup?.stall_name || ""}`,
        it.hala || sup?.hala || "",
        it.booth || sup?.booth || "",
      );
      const locationSource: PickItem["location_source"] =
        (sup && (sup.hala || sup.booth || sup.stall_name)) || it.hala || it.booth
          ? "supplier_db"
          : resolved.zone !== "UNASSIGNED" || resolved.booth
            ? "order_note"
            : "unassigned";

      pickItems.push({
        order_id: o.id,
        order_code: o.order_code,
        customer_name: o.customer_name || "Klient B2B",
        sku,
        product_name: it.name || sku,
        cartons: Math.max(1, Number(it.cartons ?? it.qty) || 1),
        hala: resolved.hala,
        booth: resolved.booth,
        stall_name: sup?.stall_name || "",
        zone: resolved.zone,
        time_slot: resolved.time_slot,
        sort_priority: resolved.sort_priority,
        location_source: locationSource,
      });
    }
  }

  pickItems.sort((a, b) => {
    if (a.sort_priority !== b.sort_priority) return a.sort_priority - b.sort_priority;
    if (a.zone !== b.zone) return a.zone.localeCompare(b.zone);
    const [la, na] = stallSortTuple(a.booth);
    const [lb, nb] = stallSortTuple(b.booth);
    if (la !== lb) return la.localeCompare(lb);
    if (na !== nb) return na - nb;
    return a.order_code.localeCompare(b.order_code);
  });

  return c.json({
    ok: true,
    route: pickItems,
    count: pickItems.length,
    unassigned_count: pickItems.filter((p) => p.zone === "UNASSIGNED").length,
    schedule: [
      { zone: "Chợ đêm / PCH", opens: "03:00" },
      { zone: "EACC", opens: "05:00" },
      { zone: "GD1-GD6", opens: "07:00" },
      { zone: "ASG", opens: "08:00" },
      { zone: "EUROPEAN", opens: "08:30+" },
    ],
  });
});

// GET /api/admin/sources — List 14 wholesale sources for Admin panel
app.get("/api/admin/sources", async (c) => {
  if (!(await isAuthenticatedAdmin(c))) {
    return c.json({ error: "Brak autoryzacji." }, 401);
  }

  const sources = [
    { code: "ik", name: "Ikonka B2B", domain: "ikonka.eu", tier: "T1 XML", focus: "AGD & RTV" },
    { code: "hw", name: "Hurtownia Wólka", domain: "hurtowniawolka.com", tier: "T2 HTML", focus: "Odzież & AGD" },
    { code: "wc", name: "Wólka Centrum", domain: "wolka-centrum.eu", tier: "T2 HTML", focus: "Nowości & Polecane" },
    { code: "w24", name: "Wólka 24", domain: "wolka24.com", tier: "T3 Playwright", focus: "Moda damska" },
    { code: "wh", name: "Wólka Hurt", domain: "wolkahurt.pl", tier: "T2 HTML", focus: "Zabawki & AGD" },
    { code: "wht", name: "Wólka Hurtownia", domain: "wolkahurtownia.pl", tier: "T2 HTML", focus: "Odzież & Bielizna" },
    { code: "wk", name: "Wukong Hurtownia", domain: "wukonghurtownia.pl", tier: "T2 HTML", focus: "Obuwie & Skarpety" },
    { code: "eh", name: "E-Hurt Wólka", domain: "ehurtwolka.pl", tier: "T2 HTML", focus: "Wielobranżowe" },
    { code: "ch", name: "Centrum Hurt", domain: "centrumhurt.pl", tier: "T2 HTML", focus: "Odzież & Dodatki" },
    { code: "gd", name: "GD Online", domain: "gdonline.pl", tier: "T2 HTML", focus: "Hale GD1-GD6" },
    { code: "e24", name: "E24 Wólka", domain: "e24wolka.eu", tier: "T2 HTML", focus: "Moda & Galanteria" },
    { code: "asg3", name: "ASG 3 Hurt", domain: "asg3hurt.com", tier: "T2/T3", focus: "Bielizna & Skarpety" },
    { code: "hz", name: "Hurtownia Zabawek", domain: "hurtowniazabawek.pl", tier: "T2 HTML", focus: "Zabawki & Dziecięce" },
    { code: "hp", name: "Hurtownia Przemysłowa", domain: "hurtowniaprzemyslowa.pl", tier: "T2 HTML", focus: "Artykuły Przemysłowe" },
  ];

  return c.json({ ok: true, sources });
});

async function safeTableCount(db: D1Database, sql: string): Promise<number> {
  try {
    const row = await db.prepare(sql).first<{ n: number }>();
    return Number(row?.n ?? 0);
  } catch {
    return 0;
  }
}

function escapeCsvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value);
  // Neutralize Excel formula injection (=, +, -, @, leading tab/CR)
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function escapeTsvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  return text.replace(/[\t\r\n]+/g, " ");
}

async function writeAdminAuditLog(db: D1Database, action: string, details: Record<string, unknown>, actor = "admin"): Promise<void> {
  try {
    const now = Date.now();
    await db
      .prepare(
        `INSERT INTO admin_audit_log (id, action, details_json, performed_by, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .bind(`aud_${now}_${crypto.randomUUID().slice(0, 8)}`, action, JSON.stringify(details).slice(0, 4000), actor, Math.floor(now / 1000))
      .run();
  } catch {
    // Do not break primary admin operation if audit table is missing
  }
}

// GET /api/admin/ops/status — Health & readiness across all 6 bots/tools (never leaks secret values)
app.get("/api/admin/ops/status", async (c) => {
  if (!(await isAuthenticatedAdmin(c))) {
    return c.json({ error: "Brak autoryzacji." }, 401);
  }
  const db = c.env.DB;
  const [
    productsTotal,
    productsPublished,
    productsUnpublished,
    ordersPending,
    alertsOpen,
    fbQueued,
    proposalsPending,
    syncPending,
    delayedCommentsPending,
    hotHitCachePending,
    supplierOffersCount,
    pausedSources,
  ] = await Promise.all([
    safeTableCount(db, "SELECT COUNT(*) AS n FROM products"),
    safeTableCount(db, "SELECT COUNT(*) AS n FROM products WHERE is_published = 1"),
    safeTableCount(db, "SELECT COUNT(*) AS n FROM products WHERE is_published = 0"),
    safeTableCount(db, "SELECT COUNT(*) AS n FROM orders WHERE status IN ('Nowe','new','confirmed','pending')"),
    safeTableCount(db, "SELECT COUNT(*) AS n FROM admin_alerts WHERE status = 'open'"),
    safeTableCount(db, "SELECT COUNT(*) AS n FROM fb_post_queue WHERE status != 'POSTED'"),
    safeTableCount(db, "SELECT COUNT(*) AS n FROM daily_proposals WHERE status != 'PUBLISHED'"),
    safeTableCount(db, "SELECT COUNT(*) AS n FROM sync_queue WHERE status != 'approved'"),
    safeTableCount(db, "SELECT COUNT(*) AS n FROM fb_delayed_comments WHERE status IN ('pending','failed')"),
    safeTableCount(db, "SELECT COUNT(*) AS n FROM hot_hit_cache WHERE status = 'Chưa đăng'"),
    safeTableCount(db, "SELECT COUNT(*) AS n FROM supplier_offers WHERE is_archived = 0"),
    safeTableCount(db, "SELECT COUNT(*) AS n FROM scraper_checkpoints WHERE paused_antibot = 1"),
  ]);

  return c.json({
    ok: true,
    timestamp: new Date().toISOString(),
    architecture: "v6.1 Zero-VPS / No-Telegram",
    graphApiVersion: FB_GRAPH_VER,
    secretsConfigured: {
      ADMIN_PASSWORD: Boolean((c.env.ADMIN_PASSWORD || "").trim()),
      SESSION_SECRET: Boolean((c.env.SESSION_SECRET || "").trim()),
      BOT_API_TOKEN: Boolean((c.env.BOT_API_TOKEN || "").trim()),
      SCRAPER_INGEST_API_KEY: Boolean((c.env.SCRAPER_INGEST_API_KEY || "").trim()),
      SHEETS_SYNC_SECRET: Boolean((c.env.SHEETS_SYNC_SECRET || "").trim()),
      GEMINI_API_KEY: Boolean((c.env.GEMINI_API_KEY || "").trim()),
      FB_PAGE_TOKEN: Boolean((c.env.FB_PAGE_TOKEN || "").trim()),
      FB_APP_SECRET: Boolean((c.env.FB_APP_SECRET || "").trim()),
      FB_VERIFY_TOKEN: Boolean((c.env.FB_VERIFY_TOKEN || "").trim()),
    },
    counts: {
      productsTotal,
      productsPublished,
      productsUnpublished,
      ordersPending,
      alertsOpen,
      fbQueued,
      proposalsPending,
      syncPending,
      delayedCommentsPending,
      hotHitCachePending,
      supplierOffersCount,
      pausedSources,
    },
  });
});

const ALL_WHOLESALE_SOURCE_CODES = [
  "ik", "hw", "wc", "w24", "wh", "wht", "wk",
  "eh", "ch", "gd", "e24", "asg3", "hz", "hp",
] as const;

interface ToolSettingsConfig {
  pricing: {
    markup_percent: 0;
    price_rounding: 0;
    vat_rate: number;
    currency: "PLN";
  };
  scraper: {
    enabled: boolean;
    slow_mode_delay_min_sec: number;
    slow_mode_delay_max_sec: number;
    max_items_per_shift: number;
    auto_pause_on_antibot: boolean;
    shift_hours_cet: string[];
    enabled_sources: string[];
  };
  ai: {
    model: string;
    fallback_model: string;
    hot_hit_cycle_days: number;
    hot_hit_max_per_cycle: number;
    vision_min_confidence: number;
    media_target_px: number;
    d1_media_max_kb: number;
  };
  facebook: {
    auto_post_enabled: boolean;
    worker_cron_publish_enabled: boolean;
    graph_version: string;
    max_posts_per_day: number;
    min_gap_hours: number;
    album_max_images: number;
    dedup_sku_days: number;
    first_comment_delay_sec: number;
    block_prices_on_fb: true;
    block_links_in_main_post: true;
    schedule_windows_cet: {
      morning: string;
      noon_fallback: string;
      evening: string;
    };
  };
  alerts: {
    poll_interval_sec: number;
    alerts_retention_days: number;
    audit_retention_days: number;
    alert_on_antibot: boolean;
    alert_on_fb_error: boolean;
    d1_usage_warn_pct: number;
  };
  broker: {
    zones: Array<{ name: string; opens_cet: string }>;
    merkandi_block_price_tags: true;
    wdt_enabled: false;
  };
  export: {
    default_scope: "all" | "published" | "unpublished" | "hothit";
    include_static_catalog: boolean;
    include_utf8_bom: boolean;
    baseline_since_date: string;
    auto_backup_hour_cet: string;
    backup_retention_days: number;
  };
}

export const DEFAULT_TOOL_SETTINGS: ToolSettingsConfig = {
  pricing: { markup_percent: 0, price_rounding: 0, vat_rate: 23, currency: "PLN" },
  scraper: {
    enabled: true,
    slow_mode_delay_min_sec: 5,
    slow_mode_delay_max_sec: 12,
    max_items_per_shift: 50,
    auto_pause_on_antibot: true,
    shift_hours_cet: ["06:00", "13:00"],
    enabled_sources: [...ALL_WHOLESALE_SOURCE_CODES],
  },
  ai: {
    model: "gemini-4-hydrogen",
    fallback_model: "gemini-3.5-flash-lite",
    hot_hit_cycle_days: 5,
    hot_hit_max_per_cycle: 50,
    vision_min_confidence: 0.72,
    media_target_px: 1920,
    d1_media_max_kb: 720,
  },
  facebook: {
    auto_post_enabled: true,
    worker_cron_publish_enabled: false,
    graph_version: "v26.0",
    max_posts_per_day: 2,
    min_gap_hours: 6,
    album_max_images: 20,
    dedup_sku_days: 14,
    first_comment_delay_sec: 45,
    block_prices_on_fb: true,
    block_links_in_main_post: true,
    schedule_windows_cet: {
      morning: "07:30-08:30",
      noon_fallback: "12:00-13:00",
      evening: "19:30-20:30",
    },
  },
  alerts: {
    poll_interval_sec: 90,
    alerts_retention_days: 30,
    audit_retention_days: 90,
    alert_on_antibot: true,
    alert_on_fb_error: true,
    d1_usage_warn_pct: 80,
  },
  broker: {
    zones: [
      { name: "Chợ đêm / PCH", opens_cet: "03:00" },
      { name: "EACC", opens_cet: "05:00" },
      { name: "GD1–GD6", opens_cet: "07:00" },
      { name: "ASG", opens_cet: "08:00" },
      { name: "EUROPEAN", opens_cet: "08:30" },
    ],
    merkandi_block_price_tags: true,
    wdt_enabled: false,
  },
  export: {
    default_scope: "all",
    include_static_catalog: true,
    include_utf8_bom: true,
    baseline_since_date: "2026-12-24",
    auto_backup_hour_cet: "03:00",
    backup_retention_days: 30,
  },
};

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function clampFloat(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n * 100) / 100));
}

function sanitizeTimeStr(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const s = value.trim().slice(0, 16);
  return /^\d{2}:\d{2}(\s*-\s*\d{2}:\d{2})?$/.test(s) ? s : fallback;
}

function sanitizeModelId(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const s = value.trim();
  return /^[a-zA-Z0-9._-]{3,64}$/.test(s) && !/^gemini-(2\.5|2\.0|1\.5)-|^gemini-4-argon$/i.test(s) ? s : fallback;
}

export function normalizeToolSettings(raw: unknown): ToolSettingsConfig {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const sc = obj.scraper && typeof obj.scraper === "object" ? (obj.scraper as Record<string, unknown>) : {};
  const ai = obj.ai && typeof obj.ai === "object" ? (obj.ai as Record<string, unknown>) : {};
  const fb = obj.facebook && typeof obj.facebook === "object" ? (obj.facebook as Record<string, unknown>) : {};
  const fbw = fb.schedule_windows_cet && typeof fb.schedule_windows_cet === "object" ? (fb.schedule_windows_cet as Record<string, unknown>) : {};
  const al = obj.alerts && typeof obj.alerts === "object" ? (obj.alerts as Record<string, unknown>) : {};
  const br = obj.broker && typeof obj.broker === "object" ? (obj.broker as Record<string, unknown>) : {};
  const ex = obj.export && typeof obj.export === "object" ? (obj.export as Record<string, unknown>) : {};

  const delayMin = clampInt(sc.slow_mode_delay_min_sec, DEFAULT_TOOL_SETTINGS.scraper.slow_mode_delay_min_sec, 5, 60);
  const delayMax = Math.max(delayMin, clampInt(sc.slow_mode_delay_max_sec, DEFAULT_TOOL_SETTINGS.scraper.slow_mode_delay_max_sec, 5, 120));

  const validSourceSet = new Set<string>(ALL_WHOLESALE_SOURCE_CODES);
  const enabledSources = Array.isArray(sc.enabled_sources)
    ? Array.from(new Set(sc.enabled_sources.map((x) => String(x || "").toLowerCase()).filter((x) => validSourceSet.has(x))))
    : [...DEFAULT_TOOL_SETTINGS.scraper.enabled_sources];

  const shiftHours = Array.isArray(sc.shift_hours_cet)
    ? sc.shift_hours_cet.map((x) => sanitizeTimeStr(x, "")).filter((x) => /^\d{2}:\d{2}$/.test(x)).slice(0, 6)
    : [...DEFAULT_TOOL_SETTINGS.scraper.shift_hours_cet];

  const zones = Array.isArray(br.zones) && br.zones.length > 0
    ? br.zones.slice(0, 12).map((z, idx) => {
        const zObj = z && typeof z === "object" ? (z as Record<string, unknown>) : {};
        const fallbackZone = DEFAULT_TOOL_SETTINGS.broker.zones[idx] || { name: `Zone ${idx + 1}`, opens_cet: "07:00" };
        const name = typeof zObj.name === "string" && zObj.name.trim() ? zObj.name.trim().slice(0, 48) : fallbackZone.name;
        return { name, opens_cet: sanitizeTimeStr(zObj.opens_cet, fallbackZone.opens_cet) };
      })
    : DEFAULT_TOOL_SETTINGS.broker.zones.map((z) => ({ ...z }));

  const scopeRaw = String(ex.default_scope || DEFAULT_TOOL_SETTINGS.export.default_scope);
  const defaultScope: ToolSettingsConfig["export"]["default_scope"] =
    scopeRaw === "published" || scopeRaw === "unpublished" || scopeRaw === "hothit" ? scopeRaw : "all";

  const baselineRaw = typeof ex.baseline_since_date === "string" ? ex.baseline_since_date.trim() : "";
  const baselineSince = /^\d{4}-\d{2}-\d{2}$/.test(baselineRaw)
    ? baselineRaw
    : DEFAULT_TOOL_SETTINGS.export.baseline_since_date;

  return {
    // Hard invariants preserved regardless of client input
    pricing: { markup_percent: 0, price_rounding: 0, vat_rate: 23, currency: "PLN" },
    scraper: {
      enabled: typeof sc.enabled === "boolean" ? sc.enabled : DEFAULT_TOOL_SETTINGS.scraper.enabled,
      slow_mode_delay_min_sec: delayMin,
      slow_mode_delay_max_sec: delayMax,
      max_items_per_shift: clampInt(sc.max_items_per_shift, DEFAULT_TOOL_SETTINGS.scraper.max_items_per_shift, 1, 200),
      auto_pause_on_antibot: typeof sc.auto_pause_on_antibot === "boolean" ? sc.auto_pause_on_antibot : true,
      shift_hours_cet: shiftHours.length > 0 ? shiftHours : ["06:00", "13:00"],
      enabled_sources: enabledSources,
    },
    ai: {
      model: sanitizeModelId(ai.model, DEFAULT_TOOL_SETTINGS.ai.model),
      fallback_model: sanitizeModelId(ai.fallback_model, DEFAULT_TOOL_SETTINGS.ai.fallback_model),
      hot_hit_cycle_days: clampInt(ai.hot_hit_cycle_days, DEFAULT_TOOL_SETTINGS.ai.hot_hit_cycle_days, 1, 30),
      hot_hit_max_per_cycle: clampInt(ai.hot_hit_max_per_cycle, DEFAULT_TOOL_SETTINGS.ai.hot_hit_max_per_cycle, 5, 200),
      vision_min_confidence: clampFloat(ai.vision_min_confidence, DEFAULT_TOOL_SETTINGS.ai.vision_min_confidence, 0.3, 0.99),
      media_target_px: clampInt(ai.media_target_px, DEFAULT_TOOL_SETTINGS.ai.media_target_px, 1280, 1920),
      d1_media_max_kb: clampInt(ai.d1_media_max_kb, DEFAULT_TOOL_SETTINGS.ai.d1_media_max_kb, 120, 720),
    },
    facebook: {
      auto_post_enabled: typeof fb.auto_post_enabled === "boolean" ? fb.auto_post_enabled : DEFAULT_TOOL_SETTINGS.facebook.auto_post_enabled,
      worker_cron_publish_enabled:
        typeof fb.worker_cron_publish_enabled === "boolean"
          ? fb.worker_cron_publish_enabled
          : DEFAULT_TOOL_SETTINGS.facebook.worker_cron_publish_enabled,
      graph_version: FB_GRAPH_VER,
      max_posts_per_day: clampInt(fb.max_posts_per_day, DEFAULT_TOOL_SETTINGS.facebook.max_posts_per_day, 1, 2),
      min_gap_hours: clampInt(fb.min_gap_hours, DEFAULT_TOOL_SETTINGS.facebook.min_gap_hours, 6, 24),
      album_max_images: clampInt(fb.album_max_images, DEFAULT_TOOL_SETTINGS.facebook.album_max_images, 1, 20),
      dedup_sku_days: clampInt(fb.dedup_sku_days, DEFAULT_TOOL_SETTINGS.facebook.dedup_sku_days, 7, 90),
      first_comment_delay_sec: clampInt(fb.first_comment_delay_sec, DEFAULT_TOOL_SETTINGS.facebook.first_comment_delay_sec, 30, 180),
      block_prices_on_fb: true,
      block_links_in_main_post: true,
      schedule_windows_cet: {
        morning: sanitizeTimeStr(fbw.morning, DEFAULT_TOOL_SETTINGS.facebook.schedule_windows_cet.morning),
        noon_fallback: sanitizeTimeStr(fbw.noon_fallback, DEFAULT_TOOL_SETTINGS.facebook.schedule_windows_cet.noon_fallback),
        evening: sanitizeTimeStr(fbw.evening, DEFAULT_TOOL_SETTINGS.facebook.schedule_windows_cet.evening),
      },
    },
    alerts: {
      poll_interval_sec: clampInt(al.poll_interval_sec, DEFAULT_TOOL_SETTINGS.alerts.poll_interval_sec, 30, 300),
      alerts_retention_days: clampInt(al.alerts_retention_days, DEFAULT_TOOL_SETTINGS.alerts.alerts_retention_days, 7, 180),
      audit_retention_days: clampInt(al.audit_retention_days, DEFAULT_TOOL_SETTINGS.alerts.audit_retention_days, 14, 365),
      alert_on_antibot: typeof al.alert_on_antibot === "boolean" ? al.alert_on_antibot : true,
      alert_on_fb_error: typeof al.alert_on_fb_error === "boolean" ? al.alert_on_fb_error : true,
      d1_usage_warn_pct: clampInt(al.d1_usage_warn_pct, DEFAULT_TOOL_SETTINGS.alerts.d1_usage_warn_pct, 50, 95),
    },
    broker: {
      zones,
      merkandi_block_price_tags: true,
      wdt_enabled: false,
    },
    export: {
      default_scope: defaultScope,
      include_static_catalog: typeof ex.include_static_catalog === "boolean" ? ex.include_static_catalog : true,
      include_utf8_bom: typeof ex.include_utf8_bom === "boolean" ? ex.include_utf8_bom : true,
      baseline_since_date: baselineSince,
      auto_backup_hour_cet: sanitizeTimeStr(ex.auto_backup_hour_cet, DEFAULT_TOOL_SETTINGS.export.auto_backup_hour_cet),
      backup_retention_days: clampInt(ex.backup_retention_days, DEFAULT_TOOL_SETTINGS.export.backup_retention_days, 7, 90),
    },
  };
}

let toolSettingsTableEnsured = false;

async function ensureToolSettingsTable(db: D1Database): Promise<void> {
  if (toolSettingsTableEnsured) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS tool_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        settings_json TEXT NOT NULL,
        updated_by TEXT,
        updated_at INTEGER NOT NULL
      )`,
    )
    .run();
  toolSettingsTableEnsured = true;
}

export async function loadToolSettings(db: D1Database): Promise<ToolSettingsConfig> {
  try {
    await ensureToolSettingsTable(db);
    const row = await db
      .prepare("SELECT settings_json FROM tool_settings WHERE id = 1")
      .first<{ settings_json?: string }>();
    if (!row?.settings_json) return DEFAULT_TOOL_SETTINGS;
    try {
      return normalizeToolSettings(JSON.parse(row.settings_json));
    } catch {
      return DEFAULT_TOOL_SETTINGS;
    }
  } catch {
    return DEFAULT_TOOL_SETTINGS;
  }
}

// GET /api/admin/tools/settings — Full persistent tool settings + storefront public settings + baseline marker
app.get("/api/admin/tools/settings", async (c) => {
  if (!(await isAuthenticatedAdmin(c))) {
    return c.json({ error: "Brak autoryzacji." }, 401);
  }
  const db = c.env.DB;
  let savedRow: { settings_json?: string; updated_by?: string; updated_at?: number } | null = null;
  try {
    await ensureToolSettingsTable(db);
    savedRow = await db
      .prepare("SELECT settings_json, updated_by, updated_at FROM tool_settings WHERE id = 1")
      .first<{ settings_json?: string; updated_by?: string; updated_at?: number }>();
  } catch {
    savedRow = null;
  }

  let parsed: unknown = null;
  if (savedRow?.settings_json) {
    try {
      parsed = JSON.parse(savedRow.settings_json);
    } catch {
      parsed = null;
    }
  }

  let baselineMarker: { since_date?: string; created_at?: number } | null = null;
  try {
    const markerRow = await db
      .prepare("SELECT details_json, created_at FROM admin_audit_log WHERE action = 'QUEUE_BASELINE_RESET' ORDER BY created_at DESC LIMIT 1")
      .first<{ details_json?: string; created_at?: number }>();
    if (markerRow?.details_json) {
      const det = JSON.parse(markerRow.details_json) as Record<string, unknown>;
      baselineMarker = {
        since_date: typeof det.since_date === "string" ? det.since_date : "2026-12-24",
        created_at: markerRow.created_at,
      };
    }
  } catch {
    baselineMarker = null;
  }

  const storeRow = await getSettingsRow(db);
  const { pageId, pageToken } = resolveFbCredentials(c.env);
  const fbSaved = await getFbConfigRow(db);

  return c.json({
    ok: true,
    settings: normalizeToolSettings(parsed),
    updatedAt: savedRow?.updated_at ?? 0,
    updatedBy: savedRow?.updated_by ?? null,
    baselineMarker,
    store: serializePublicSettings(storeRow),
    facebook: {
      pageId: pageId || fbSaved?.page_id || DEFAULT_FB_PAGE_ID,
      pageName: fbSaved?.page_name || "",
      hasToken: Boolean(pageToken.trim()),
      maskedToken: maskFbToken(pageToken.trim()),
      graphApiVersion: FB_GRAPH_VER,
    },
  });
});

// PUT /api/admin/tools/settings — Validate & persist settings for all 6 tools inside D1
app.put("/api/admin/tools/settings", async (c) => {
  if (!(await isAuthenticatedAdmin(c))) {
    return c.json({ error: "Brak autoryzacji." }, 401);
  }
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Nieprawidłowy JSON." }, 400);
  }

  const payload = body && typeof body === "object" && "settings" in (body as Record<string, unknown>)
    ? (body as Record<string, unknown>).settings
    : body;

  const normalized = normalizeToolSettings(payload);
  const now = Math.floor(Date.now() / 1000);
  const db = c.env.DB;
  await ensureToolSettingsTable(db);
  await db
    .prepare(
      `INSERT INTO tool_settings (id, settings_json, updated_by, updated_at)
       VALUES (1, ?, 'admin', ?)
       ON CONFLICT(id) DO UPDATE SET
         settings_json = excluded.settings_json,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`,
    )
    .bind(JSON.stringify(normalized), now)
    .run();

  await writeAdminAuditLog(db, "TOOLS_SETTINGS_UPDATE", {
    model: normalized.ai.model,
    scraper_enabled: normalized.scraper.enabled,
    enabled_sources_count: normalized.scraper.enabled_sources.length,
    fb_max_posts_per_day: normalized.facebook.max_posts_per_day,
    baseline_since_date: normalized.export.baseline_since_date,
  });

  return c.json({ ok: true, settings: normalized, updatedAt: now });
});

// GET /api/admin/scraper/status — Scraper checkpoints & recent runs for Command Center Bot 1 panel
app.get("/api/admin/scraper/status", async (c) => {
  if (!(await isAuthenticatedAdmin(c))) {
    return c.json({ error: "Brak autoryzacji." }, 401);
  }
  const db = c.env.DB;
  let checkpoints: unknown[] = [];
  let runs: unknown[] = [];
  try {
    const res = await db
      .prepare("SELECT domain, last_sku, last_page, paused_antibot, updated_at FROM scraper_checkpoints ORDER BY updated_at DESC LIMIT 50")
      .all();
    checkpoints = res.results ?? [];
  } catch { /* table may not exist */ }
  try {
    const res = await db
      .prepare("SELECT id, source_domain, status, items_scraped, items_new, error_message, started_at, completed_at FROM scraper_runs ORDER BY started_at DESC LIMIT 20")
      .all();
    runs = res.results ?? [];
  } catch { /* table may not exist */ }

  return c.json({ ok: true, checkpoints, runs });
});

// GET /api/admin/facebook/autopilot — Current FB Auto-Post Autopilot switch state
app.get("/api/admin/facebook/autopilot", async (c) => {
  if (!(await isAuthenticatedAdmin(c))) {
    return c.json({ error: "Brak autoryzacji." }, 401);
  }
  c.header("Cache-Control", "no-store");
  const settings = await loadToolSettings(c.env.DB);
  return c.json({
    ok: true,
    enabled: settings.facebook.auto_post_enabled,
    graph_version: settings.facebook.graph_version,
    max_posts_per_day: settings.facebook.max_posts_per_day,
    min_gap_hours: settings.facebook.min_gap_hours,
    dedup_sku_days: settings.facebook.dedup_sku_days,
    first_comment_delay_sec: settings.facebook.first_comment_delay_sec,
    scraper_enabled: settings.scraper.enabled,
  });
});

// PUT /api/admin/facebook/autopilot — 1-tap toggle for automated Facebook Album posting
app.put("/api/admin/facebook/autopilot", async (c) => {
  if (!(await isAuthenticatedAdmin(c))) {
    return c.json({ error: "Brak autoryzacji." }, 401);
  }
  c.header("Cache-Control", "no-store");
  let body: { enabled?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Nieprawidłowy JSON." }, 400);
  }
  if (typeof body.enabled !== "boolean") {
    return c.json({ error: "Wymagane pole boolean: enabled." }, 400);
  }
  const db = c.env.DB;
  const current = await loadToolSettings(db);
  const updated = normalizeToolSettings({
    ...current,
    facebook: { ...current.facebook, auto_post_enabled: body.enabled },
  });
  const now = Date.now();
  await ensureToolSettingsTable(db);
  await db
    .prepare(
      `INSERT INTO tool_settings (id, settings_json, updated_by, updated_at)
       VALUES (1, ?, 'admin', ?)
       ON CONFLICT(id) DO UPDATE SET
         settings_json = excluded.settings_json,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`,
    )
    .bind(JSON.stringify(updated), now)
    .run();
  await db
    .prepare(
      `UPDATE admin_fb_config SET autopilot_enabled = ?, updated_at = ? WHERE id = 1`,
    )
    .bind(updated.facebook.auto_post_enabled ? 1 : 0, now)
    .run()
    .catch(() => undefined);
  await writeAdminAuditLog(db, "FB_AUTOPILOT_TOGGLE", {
    enabled: updated.facebook.auto_post_enabled,
    at: now,
  });
  return c.json({ ok: true, enabled: updated.facebook.auto_post_enabled, updatedAt: now });
});

// GET /api/internal/autopilot/status — Read by GitHub Actions fb-autopilot before live publishing
app.get("/api/internal/autopilot/status", async (c) => {
  const authorized = await isAuthorizedScraperOrAdmin(c);
  if (!authorized) {
    const authHeader = (c.req.header("Authorization") || "").trim();
    const bearer = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
    const botToken = String(c.env.BOT_API_TOKEN || "").trim();
    if (!(bearer && botToken && (await constantTimeEquals(bearer, botToken)))) {
      return c.json({ error: "Brak autoryzacji." }, 401);
    }
  }
  c.header("Cache-Control", "no-store");
  const settings = await loadToolSettings(c.env.DB);
  return c.json({
    ok: true,
    fb_auto_post_enabled: settings.facebook.auto_post_enabled,
    scraper_enabled: settings.scraper.enabled,
    graph_version: settings.facebook.graph_version,
    max_posts_per_day: settings.facebook.max_posts_per_day,
    min_gap_hours: settings.facebook.min_gap_hours,
    dedup_sku_days: settings.facebook.dedup_sku_days,
  });
});

// GET /api/admin/cipher-rules — Queue of SKU cipher decoder rules (default: proposed_needs_approval)
app.get("/api/admin/cipher-rules", async (c) => {
  if (!(await isAuthenticatedAdmin(c))) {
    return c.json({ error: "Brak autoryzacji." }, 401);
  }
  c.header("Cache-Control", "no-store");
  const statusParam = (c.req.query("status") || "proposed_needs_approval").trim();
  const safeStatus =
    statusParam === "all" || statusParam === "approved" || statusParam === "rejected"
      ? statusParam
      : "proposed_needs_approval";
  const rawLimit = Number(c.req.query("limit") || "50");
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 100) : 50;

  try {
    const sql =
      safeStatus === "all"
        ? `SELECT id, domain, pattern_json, cipher_method, status, is_active, created_at, updated_at
           FROM domain_cipher_rules ORDER BY updated_at DESC LIMIT ?`
        : `SELECT id, domain, pattern_json, cipher_method, status, is_active, created_at, updated_at
           FROM domain_cipher_rules WHERE status = ? ORDER BY updated_at DESC LIMIT ?`;
    const res =
      safeStatus === "all"
        ? await c.env.DB.prepare(sql).bind(limit).all()
        : await c.env.DB.prepare(sql).bind(safeStatus, limit).all();
    return c.json({ ok: true, rules: res.results ?? [] });
  } catch {
    return c.json({ ok: true, rules: [] });
  }
});

const CIPHER_RULE_ID_RE = /^[A-Za-z0-9_.-]{1,128}$/;

async function transitionCipherRule(
  c: AppContext,
  nextStatus: "approved" | "rejected",
  nextActive: 0 | 1,
  auditAction: "CIPHER_RULE_APPROVE" | "CIPHER_RULE_REJECT",
) {
  if (!(await isAuthenticatedAdmin(c))) {
    return c.json({ error: "Brak autoryzacji." }, 401);
  }
  c.header("Cache-Control", "no-store");
  const id = (c.req.param("id") || "").trim();
  if (!CIPHER_RULE_ID_RE.test(id)) {
    return c.json({ ok: false, error: "INVALID_CIPHER_RULE_ID" }, 400);
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const res = await c.env.DB.prepare(
    `UPDATE domain_cipher_rules
        SET status = ?, is_active = ?, updated_at = ?
      WHERE id = ?`,
  )
    .bind(nextStatus, nextActive, nowSec, id)
    .run();
  await writeAdminAuditLog(c.env.DB, auditAction, { id, status: nextStatus, is_active: nextActive });
  return c.json({ ok: true, id, status: nextStatus, is_active: nextActive, changes: Number(res.meta?.changes ?? 0) });
}

app.post("/api/admin/cipher-rules/:id/approve", async (c) =>
  transitionCipherRule(c, "approved", 1, "CIPHER_RULE_APPROVE"),
);

app.post("/api/admin/cipher-rules/:id/reject", async (c) =>
  transitionCipherRule(c, "rejected", 0, "CIPHER_RULE_REJECT"),
);

// GET /api/admin/queue/summary — Counts of ALL pending/unpublished images & queue items
app.get("/api/admin/queue/summary", async (c) => {
  if (!(await isAuthenticatedAdmin(c))) {
    return c.json({ error: "Brak autoryzacji." }, 401);
  }
  const db = c.env.DB;
  const [fbQueuePending, dailyProposalsPending, syncQueuePending, delayedCommentsPending, hotHitCachePending, unpublishedProducts, unpublishedProductImages] =
    await Promise.all([
      safeTableCount(db, "SELECT COUNT(*) AS n FROM fb_post_queue WHERE status != 'POSTED'"),
      safeTableCount(db, "SELECT COUNT(*) AS n FROM daily_proposals WHERE status != 'PUBLISHED'"),
      safeTableCount(db, "SELECT COUNT(*) AS n FROM sync_queue WHERE status != 'approved'"),
      safeTableCount(db, "SELECT COUNT(*) AS n FROM fb_delayed_comments WHERE status IN ('pending','failed')"),
      safeTableCount(db, "SELECT COUNT(*) AS n FROM hot_hit_cache WHERE status = 'Chưa đăng'"),
      safeTableCount(db, "SELECT COUNT(*) AS n FROM products WHERE is_published = 0"),
      safeTableCount(db, "SELECT COUNT(*) AS n FROM product_images WHERE product_id IN (SELECT id FROM products WHERE is_published = 0)"),
    ]);

  return c.json({
    ok: true,
    queues: {
      fb_post_queue: fbQueuePending,
      daily_proposals: dailyProposalsPending,
      sync_queue: syncQueuePending,
      fb_delayed_comments: delayedCommentsPending,
      hot_hit_cache: hotHitCachePending,
      unpublished_products: unpublishedProducts,
      unpublished_product_images: unpublishedProductImages,
      total_pending: fbQueuePending + dailyProposalsPending + syncQueuePending + delayedCommentsPending + hotHitCachePending,
    },
  });
});

// POST /api/admin/queue/clear — Safely delete pending/unpublished images & queue rows (never deletes published products or orders)
app.post("/api/admin/queue/clear", async (c) => {
  if (!(await isAuthenticatedAdmin(c))) {
    return c.json({ error: "Brak autoryzacji." }, 401);
  }

  let body: { confirm?: boolean; scopes?: string[]; includeUnpublishedProducts?: boolean };
  try {
    body = await c.req.json();
  } catch {
    body = {};
  }

  if (body.confirm !== true) {
    return c.json({ error: "Wymagane confirm: true aby wyczyścić kolejki oczekujące." }, 400);
  }

  const allowedScopes = new Set(["fb_post_queue", "daily_proposals", "sync_queue", "fb_delayed_comments", "hot_hit_cache"]);
  const requested = Array.isArray(body.scopes) && body.scopes.length > 0
    ? body.scopes.filter((s) => allowedScopes.has(String(s)))
    : Array.from(allowedScopes);

  const db = c.env.DB;
  const deleted: Record<string, number> = {};

  const execDelete = async (key: string, sql: string) => {
    try {
      const r = await db.prepare(sql).run();
      deleted[key] = Number(r.meta?.changes ?? 0);
    } catch {
      deleted[key] = 0;
    }
  };

  if (requested.includes("fb_post_queue")) {
    await execDelete("fb_post_queue", "DELETE FROM fb_post_queue WHERE status != 'POSTED'");
  }
  if (requested.includes("daily_proposals")) {
    await execDelete("daily_proposals", "DELETE FROM daily_proposals WHERE status != 'PUBLISHED'");
  }
  if (requested.includes("sync_queue")) {
    await execDelete("sync_queue", "DELETE FROM sync_queue WHERE status != 'approved'");
  }
  if (requested.includes("fb_delayed_comments")) {
    await execDelete("fb_delayed_comments", "DELETE FROM fb_delayed_comments WHERE status IN ('pending','failed')");
  }
  if (requested.includes("hot_hit_cache")) {
    await execDelete("hot_hit_cache", "DELETE FROM hot_hit_cache WHERE status = 'Chưa đăng'");
  }
  if (body.includeUnpublishedProducts === true) {
    await execDelete(
      "unpublished_product_images",
      "DELETE FROM product_images WHERE product_id IN (SELECT id FROM products WHERE is_published = 0)",
    );
    await execDelete(
      "unpublished_product_image_urls",
      "UPDATE products SET image_url = '', updated_at = strftime('%s','now') * 1000 WHERE is_published = 0 AND image_url != ''",
    );
  }

  await writeAdminAuditLog(db, "QUEUE_CLEAR", { scopes: requested, includeUnpublishedProducts: body.includeUnpublishedProducts === true, deleted });
  return c.json({ ok: true, deleted, totalDeleted: Object.values(deleted).reduce((a, b) => a + b, 0) });
});

// GET /api/admin/fb/queue — Inspect pending/failed/posted FB queue rows & delayed comments
app.get("/api/admin/fb/queue", async (c) => {
  if (!(await isAuthenticatedAdmin(c))) {
    return c.json({ error: "Brak autoryzacji." }, 401);
  }
  const db = c.env.DB;
  let fbPostQueue: unknown[] = [];
  let dailyProposals: unknown[] = [];
  let delayedComments: unknown[] = [];
  try {
    const r = await db
      .prepare("SELECT id, sku, name_pl, category, image_url, status, scheduled_at, posted_at, fb_post_id, updated_at FROM fb_post_queue ORDER BY created_at DESC LIMIT 100")
      .all();
    fbPostQueue = r.results ?? [];
  } catch { /* table may not exist */ }
  try {
    const r = await db
      .prepare("SELECT id, sku, name_pl, category, trend_score, status, fb_post_id, images_json, created_at FROM daily_proposals ORDER BY created_at DESC LIMIT 100")
      .all();
    dailyProposals = r.results ?? [];
  } catch { /* table may not exist */ }
  try {
    const r = await db
      .prepare("SELECT id, fb_post_id, status, scheduled_at, posted_at, created_at FROM fb_delayed_comments ORDER BY created_at DESC LIMIT 50")
      .all();
    delayedComments = r.results ?? [];
  } catch { /* table may not exist */ }

  return c.json({ ok: true, fbPostQueue, dailyProposals, delayedComments });
});

// GET /api/admin/trends/inbox — Read-only Trend Inbox signals (0 prices) for standalone FB autopilot
app.get("/api/admin/trends/inbox", async (c) => {
  if (!(await isAuthorizedScraperOrAdmin(c))) {
    return c.json({ error: "Brak autoryzacji." }, 401);
  }
  c.header("Cache-Control", "no-store");
  const db = c.env.DB;
  const keywordsSet = new Set<string>();
  const hotCatsSet = new Set<string>();
  const boostSkusSet = new Set<string>();

  try {
    const hotRows = await db
      .prepare(
        `SELECT sku, category, category_group, name_pl
           FROM hot_hit_cache
          WHERE status = 'Chưa đăng'
          ORDER BY score DESC
          LIMIT 30`,
      )
      .all<{ sku: string; category: string | null; category_group: string | null; name_pl: string | null }>();
    for (const r of hotRows.results ?? []) {
      const sku = String(r.sku || "").trim().toUpperCase();
      if (sku.startsWith("MHW-")) boostSkusSet.add(sku);
      const cat = String(r.category || r.category_group || "").trim();
      if (cat) hotCatsSet.add(cat);
      const nameWords = String(r.name_pl || "")
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !/^\d+$/.test(w))
        .slice(0, 3);
      for (const w of nameWords) keywordsSet.add(w);
    }
  } catch { /* optional table in minimal tests */ }

  try {
    const propRows = await db
      .prepare(
        `SELECT sku, category, name_pl
           FROM daily_proposals
          WHERE status IN ('PROPOSED', 'APPROVED')
          ORDER BY trend_score DESC, created_at DESC
          LIMIT 20`,
      )
      .all<{ sku: string; category: string | null; name_pl: string | null }>();
    for (const r of propRows.results ?? []) {
      const sku = String(r.sku || "").trim().toUpperCase();
      if (sku.startsWith("MHW-")) boostSkusSet.add(sku);
      const cat = String(r.category || "").trim();
      if (cat) hotCatsSet.add(cat);
      const nameWords = String(r.name_pl || "")
        .toLowerCase()
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !/^\d+$/.test(w))
        .slice(0, 3);
      for (const w of nameWords) keywordsSet.add(w);
    }
  } catch { /* optional table in minimal tests */ }

  return c.json({
    ok: true,
    keywords: Array.from(keywordsSet).slice(0, 25),
    hot_categories: Array.from(hotCatsSet).slice(0, 15),
    boost_skus: Array.from(boostSkusSet).slice(0, 30),
  });
});

// POST /api/admin/fb/delayed-comments — Fallback outbox for +45s First Comment when runner comment fails
app.post("/api/admin/fb/delayed-comments", async (c) => {
  if (!(await isAuthorizedScraperOrAdmin(c))) {
    return c.json({ error: "Brak autoryzacji." }, 401);
  }
  c.header("Cache-Control", "no-store");
  let body: { fb_post_id?: unknown; comment_text?: unknown; delay_seconds?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ ok: false, error: "INVALID_JSON" }, 400);
  }

  const fbPostId = typeof body.fb_post_id === "string" ? body.fb_post_id.trim() : "";
  const commentText = typeof body.comment_text === "string" ? body.comment_text.trim() : "";
  if (!/^[A-Za-z0-9_]{3,128}$/.test(fbPostId) || !commentText) {
    return c.json({ ok: false, error: "INVALID_DELAYED_COMMENT_PAYLOAD" }, 400);
  }

  const check = validateFbAlbumDraft({
    mainPost:
      "📦 Nowa dostawa hurtowa w Wólce Kosowskiej już gotowa dla sklepów, butików oraz sprzedawców online. " +
      "Wszystkie modele w pełnych paczkach, kartonach oraz paletach z wysyłką dwadzieścia cztery godziny w Polsce i UE. " +
      "Oferta dla sklepów stacjonarnych, Allegro i transmisji Live. Sprawdź szczegóły albumu i wybierz produkty dla siebie. " +
      "🚚 🏷️ 📲 Zapytaj o cenę hurtową — szczegóły w pierwszym komentarzu lub na WhatsApp. " +
      "#MixHurtWolka #WolkaKosowska #HurtB2B #NowaDostawa",
    photoCaptions: [{ sku: "MHW-CHECK-1", caption: "https://mixhurtwolka.shop/?produkt=MHW-CHECK-1" }],
    firstComment: commentText,
    blockedDomains: PROPOSAL_BLOCKED_DOMAINS,
  });
  const commentErrors = check.errors.filter((e: string) => e.startsWith("FIRST_COMMENT_"));
  if (commentErrors.length > 0) {
    return c.json({ ok: false, error: "FORBIDDEN_CONTENT", details: commentErrors }, 400);
  }

  const now = Date.now();
  const delaySecRaw = Number(body.delay_seconds ?? 45);
  const delaySec = Number.isFinite(delaySecRaw) ? Math.min(Math.max(Math.trunc(delaySecRaw), 0), 3600) : 45;
  const dueAt = now + delaySec * 1000;
  const id = `fc_${fbPostId}_${now}`;

  await c.env.DB.prepare(
    `INSERT OR IGNORE INTO fb_delayed_comments
       (id, fb_post_id, comment_text, scheduled_at, publish_after_at, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
  )
    .bind(id, fbPostId, commentText, now, dueAt, now)
    .run();

  return c.json({ ok: true, id, fb_post_id: fbPostId, publish_after_at: dueAt });
});

// GET /api/admin/audit-log — Latest 50 admin actions
app.get("/api/admin/audit-log", async (c) => {
  if (!(await isAuthenticatedAdmin(c))) {
    return c.json({ error: "Brak autoryzacji." }, 401);
  }
  try {
    const r = await c.env.DB
      .prepare("SELECT id, action, details_json, performed_by, created_at FROM admin_audit_log ORDER BY created_at DESC LIMIT 50")
      .all();
    return c.json({ ok: true, entries: r.results ?? [] });
  } catch {
    return c.json({ ok: true, entries: [] });
  }
});

// GET /api/admin/export/products — Full product catalog export for Excel (.csv UTF-8 BOM), Google Sheets (.tsv), or JSON
app.get("/api/admin/export/products", async (c) => {
  if (!(await isAuthenticatedAdmin(c))) {
    return c.json({ error: "Brak autoryzacji." }, 401);
  }

  const formatRaw = (c.req.query("format") || "csv").toLowerCase();
  const format = formatRaw === "tsv" || formatRaw === "json" ? formatRaw : "csv";
  const scopeRaw = (c.req.query("scope") || "all").toLowerCase();
  const includeStatic = c.req.query("includeStatic") !== "0";

  let whereSql = "WHERE 1=1";
  if (scopeRaw === "published") whereSql += " AND p.is_published = 1";
  else if (scopeRaw === "unpublished") whereSql += " AND p.is_published = 0";
  else if (scopeRaw === "hothit") whereSql += " AND (p.is_daily_hot = 1 OR p.badge LIKE '%HOT%' OR p.badge LIKE '%HIT%' OR p.badge LIKE '%BESTSELLER%')";

  const db = c.env.DB;
  const rows: Array<Record<string, unknown>> = [];
  const seenSkus = new Set<string>();

  // Load supplier location map safely
  const locBySku = new Map<string, { hala: string; booth: string; stall_name: string }>();
  try {
    const locRes = await db
      .prepare(
        `SELECT UPPER(TRIM(o.supplier_sku)) AS sku_u,
                COALESCE(s.hala, '') AS hala,
                COALESCE(s.booth, '') AS booth,
                COALESCE(s.stall_name, '') AS stall_name
         FROM supplier_offers o
         LEFT JOIN suppliers s ON s.id = o.supplier_id
         WHERE o.is_archived = 0
         ORDER BY o.scraped_at DESC
         LIMIT 5000`
      )
      .all<{ sku_u: string; hala: string; booth: string; stall_name: string }>();
    for (const r of locRes.results ?? []) {
      if (r.sku_u && !locBySku.has(r.sku_u)) {
        locBySku.set(r.sku_u, { hala: r.hala || "", booth: r.booth || "", stall_name: r.stall_name || "" });
      }
    }
  } catch { /* optional tables */ }

  // Read D1 products in bounded keyset pages (zero OFFSET full-table scans)
  let d1Rows: Array<Record<string, unknown>> = [];
  try {
    const pageSize = 500;
    let lastSortOrder: number | null = null;
    let lastSku: string | null = null;
    for (let pageIdx = 0; pageIdx < 50; pageIdx += 1) {
      const hasCursor: boolean = lastSortOrder !== null && lastSku !== null;
      const cursorSql: string = hasCursor
        ? " AND (p.sort_order > ? OR (p.sort_order = ? AND p.sku > ?))"
        : "";
      const bindParams: Array<number | string> = hasCursor
        ? [lastSortOrder!, lastSortOrder!, lastSku!, pageSize]
        : [pageSize];
      const res: D1Result<Record<string, unknown>> = await withD1Retry(
        (): Promise<D1Result<Record<string, unknown>>> =>
          db
            .prepare(
              `SELECT p.id, p.sku, p.category, p.name, p.pack_size, p.pack_price, p.variant, p.badge, p.stock,
                      p.image_url, p.description, p.sort_order, p.created_at, p.updated_at,
                      COALESCE(p.is_published, 1) AS is_published,
                      COALESCE(p.is_archived, 0) AS is_archived,
                      COALESCE(p.is_daily_hot, 0) AS is_daily_hot,
                      COALESCE(p.hot_score, 0) AS hot_score,
                      p.name_pl, p.units_per_pack, p.min_floor_price, p.stock_status,
                      p.bot_reply_mode, p.bot_keywords, p.bot_note, p.internal_note, p.cluster_key
               FROM products p ${whereSql}${cursorSql}
               ORDER BY p.sort_order ASC, p.sku ASC
               LIMIT ?`,
            )
            .bind(...bindParams)
            .all<Record<string, unknown>>(),
      );
      const batch: Array<Record<string, unknown>> = res.results ?? [];
      d1Rows.push(...batch);
      if (batch.length < pageSize) break;
      const tail: Record<string, unknown> = batch[batch.length - 1]!;
      lastSortOrder = Number(tail.sort_order ?? 0);
      lastSku = String(tail.sku ?? "");
    }
  } catch {
    // Fallback query if migration 0012/0013 columns are absent
    const res = await db
      .prepare(
        `SELECT p.id, p.sku, p.category, p.name, p.pack_size, p.pack_price, p.variant, p.badge, p.stock,
                p.image_url, p.description, p.sort_order, p.created_at, p.updated_at,
                COALESCE(p.is_published, 1) AS is_published
         FROM products p ${whereSql}
         ORDER BY p.sort_order ASC, p.sku ASC
         LIMIT 5000`
      )
      .all<Record<string, unknown>>();
    d1Rows = res.results ?? [];
  }

  const mapRow = (r: Record<string, unknown>, origin: "D1_DB" | "STATIC_CATALOG") => {
    const sku = String(r.sku || "").trim();
    const packSize = Math.max(1, Number(r.pack_size) || 1);
    const packPriceNetto = Number(r.pack_price) || 0;
    const packPriceBrutto = Math.round(packPriceNetto * 1.23 * 100) / 100;
    const unitPriceNetto = Math.round((packPriceNetto / packSize) * 100) / 100;
    const rawImg = String(r.image_url ?? r.imageUrl ?? "");
    const fullImg = rawImg && !hasBase64Image(rawImg)
      ? rawImg.startsWith("http")
        ? rawImg
        : `https://mixhurtwolka.shop${rawImg.startsWith("/") ? "" : "/"}${rawImg}`
      : "";
    const sup = locBySku.get(sku.toUpperCase());
    const loc = resolvePickLocation(sup?.stall_name || "", sup?.hala || "", sup?.booth || "");
    const createdAtNum = Number(r.created_at ?? r.createdAt ?? 0);
    const updatedAtNum = Number(r.updated_at ?? r.updatedAt ?? createdAtNum);
    return {
      id: String(r.id || ""),
      sku,
      name: String(r.name || ""),
      name_pl: String(r.name_pl || r.name || ""),
      category: String(r.category || ""),
      pack_size: packSize,
      units_per_pack: Number(r.units_per_pack) || 1,
      pack_price_netto_pln: packPriceNetto.toFixed(2),
      pack_price_brutto_23_pln: packPriceBrutto.toFixed(2),
      unit_price_netto_pln: unitPriceNetto.toFixed(2),
      min_floor_price_pln: r.min_floor_price !== null && r.min_floor_price !== undefined ? Number(r.min_floor_price).toFixed(2) : "",
      currency: "PLN",
      variant: String(r.variant || ""),
      badge: String(r.badge || ""),
      stock: String(r.stock || ""),
      stock_status: String(r.stock_status || stockStatusFrom(String(r.stock || ""))),
      is_published: Number(r.is_published ?? 1),
      is_archived: Number(r.is_archived ?? 0),
      is_daily_hot: Number(r.is_daily_hot ?? 0),
      hot_score: Number(r.hot_score ?? 0),
      sort_order: Number(r.sort_order ?? r.sortOrder ?? 0),
      image_url: rawImg,
      full_image_url: fullImg,
      description: String(r.description ?? r.desc ?? ""),
      source_origin: origin,
      hala: sup?.hala || "",
      booth: sup?.booth || "",
      stall_name: sup?.stall_name || "",
      zone: loc.zone === "UNASSIGNED" ? "" : loc.zone,
      cluster_key: String(r.cluster_key || ""),
      bot_reply_mode: String(r.bot_reply_mode || "ASK_ADMIN"),
      bot_keywords: String(r.bot_keywords || ""),
      bot_note: String(r.bot_note || ""),
      internal_note: String(r.internal_note || ""),
      created_at_iso: createdAtNum > 0 ? new Date(createdAtNum).toISOString() : "",
      updated_at_iso: updatedAtNum > 0 ? new Date(updatedAtNum).toISOString() : "",
      sync_action: "KEEP",
      sync_status: origin === "D1_DB" ? "DA DONG BO" : "STATIC_CATALOG",
    };
  };

  for (const r of d1Rows) {
    const skuKey = String(r.sku || "").trim().toUpperCase();
    if (skuKey) seenSkus.add(skuKey);
    rows.push(mapRow(r, "D1_DB"));
  }

  // Runtime Worker intentionally skips parsing full static catalog JSON to stay within Free Tier CPU budget.
  void includeStatic;

  const columns = [
    "id", "sku", "name", "name_pl", "category", "pack_size", "units_per_pack",
    "pack_price_netto_pln", "pack_price_brutto_23_pln", "unit_price_netto_pln",
    "min_floor_price_pln", "currency", "variant", "badge", "stock", "stock_status",
    "is_published", "is_archived", "is_daily_hot", "hot_score", "sort_order",
    "image_url", "full_image_url", "description", "source_origin", "hala", "booth",
    "stall_name", "zone", "cluster_key", "bot_reply_mode", "bot_keywords", "bot_note",
    "internal_note", "created_at_iso", "updated_at_iso", "sync_action", "sync_status",
  ];
  const dateStamp = new Date().toISOString().slice(0, 10);

  if (format === "json") {
    return c.json({ ok: true, exportedAt: new Date().toISOString(), count: rows.length, columns, items: rows });
  }

  if (format === "tsv") {
    const lines = [columns.join("\t")];
    for (const row of rows) {
      lines.push(columns.map((col) => escapeTsvCell(row[col])).join("\t"));
    }
    return new Response(lines.join("\n"), {
      status: 200,
      headers: {
        "Content-Type": "text/tab-separated-values; charset=utf-8",
        "Content-Disposition": `attachment; filename="mixhurtwolka-products-${dateStamp}.tsv"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const csvLines = [columns.join(",")];
  for (const row of rows) {
    csvLines.push(columns.map((col) => escapeCsvCell(row[col])).join(","));
  }
  return new Response("\uFEFF" + csvLines.join("\r\n"), {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="mixhurtwolka-products-${dateStamp}.csv"`,
      "Cache-Control": "no-store",
    },
  });
});

app.onError((err, c) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(
    JSON.stringify({
      event: "unhandled_error",
      method: c.req.method,
      path: c.req.path,
      error: message,
    }),
  );
  return c.json({ error: "Wystąpił błąd serwera." }, 500);
});

// Health endpoint verifying D1 connectivity
app.get("/api/health", async (c) => {
  const row = await c.env.DB.prepare("SELECT 1 AS ok").first<{ ok: number }>();
  return c.json({
    ok: row?.ok === 1,
    service: "mixhurtwolka",
    environment: c.env.ENVIRONMENT || "production",
    timestamp: new Date().toISOString(),
  });
});

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function formatSitemapLastmod(ts?: number): string {
  const now = Date.now();
  const safe =
    typeof ts === "number" && Number.isFinite(ts) && ts > 1_577_836_800_000
      ? Math.min(ts, now)
      : now;
  return new Date(safe).toISOString().slice(0, 10);
}

const SITEMAP_HEADERS = {
  "Content-Type": "application/xml; charset=utf-8",
  "Cache-Control": "public, max-age=600, s-maxage=3600, stale-while-revalidate=3600",
  "X-Content-Type-Options": "nosniff",
};

const SITEMAP_CHUNK_SIZE = 2500;
const SITEMAP_DYNAMIC_HEADERS = {
  "Content-Type": "application/xml; charset=utf-8",
  "Cache-Control": "public, max-age=3600, s-maxage=21600, stale-while-revalidate=3600",
  "X-Content-Type-Options": "nosniff",
};
const MERKANDI_FEED_HEADERS = {
  "Content-Type": "application/xml; charset=utf-8",
  "Cache-Control": "public, max-age=900, s-maxage=7200, stale-while-revalidate=3600",
  "X-Content-Type-Options": "nosniff",
};

// Lightweight XML Sitemap Index: static shard sitemap (0 ms Worker CPU) + dynamic D1 sitemap (Edge-cached 6h)
app.get("/sitemap.xml", async (c) => {
  const cacheKey = new Request(SITEMAP_INDEX_CACHE_URL);
  const edgeCache = typeof caches !== "undefined" ? (caches as unknown as { default?: Cache }).default : undefined;
  if (edgeCache) {
    try {
      const cached = await edgeCache.match(cacheKey);
      if (cached) {
        return new Response(cached.body, { status: cached.status, headers: cached.headers });
      }
    } catch {
      // Ignore cache API errors in local/test environments
    }
  }

  const baseUrl = "https://mixhurtwolka.shop";
  const today = new Date().toISOString().slice(0, 10);
  const entries = [
    `  <sitemap><loc>${baseUrl}/sitemaps/core.xml</loc><lastmod>${today}</lastmod></sitemap>`,
    `  <sitemap><loc>${baseUrl}/pimg/seo-shards/sitemap-static.xml</loc><lastmod>${today}</lastmod></sitemap>`,
    `  <sitemap><loc>${baseUrl}/sitemap-dynamic.xml</loc><lastmod>${today}</lastmod></sitemap>`,
  ];
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join("\n")}\n</sitemapindex>`;
  const response = new Response(xml, { status: 200, headers: SITEMAP_HEADERS });
  if (edgeCache) {
    try {
      c.executionCtx.waitUntil(edgeCache.put(cacheKey, response.clone()));
    } catch {
      // Ignore cache API errors in local/test environments
    }
  }
  return response;
});

// Dynamic sitemap containing only D1-backed published SKUs with LIMIT, Edge-cached 6h
app.get("/sitemap-dynamic.xml", async (c) => {
  const cacheKey = new Request(SITEMAP_DYNAMIC_CACHE_URL);
  const edgeCache = typeof caches !== "undefined" ? (caches as unknown as { default?: Cache }).default : undefined;
  if (edgeCache) {
    try {
      const cached = await edgeCache.match(cacheKey);
      if (cached) {
        return new Response(cached.body, { status: cached.status, headers: cached.headers });
      }
    } catch {
      // Ignore cache API errors in local/test environments
    }
  }

  const baseUrl = "https://mixhurtwolka.shop";
  let rows: Array<{ id: string; updated_at: number; created_at: number }> = [];
  let ok = true;
  try {
    const res = await c.env.DB.prepare(
      `SELECT id, updated_at, created_at
         FROM products
        WHERE is_published = 1
        ORDER BY updated_at DESC
        LIMIT 5000`,
    ).all<{ id: string; updated_at: number; created_at: number }>();
    rows = res.results ?? [];
  } catch {
    ok = false;
  }

  const urls = rows
    .filter((r) => r && r.id)
    .map(
      (r) =>
        `  <url><loc>${xmlEscape(`${baseUrl}/?produkt=${encodeURIComponent(r.id)}`)}</loc><lastmod>${formatSitemapLastmod(r.updated_at || r.created_at)}</lastmod><changefreq>weekly</changefreq><priority>0.7</priority></url>`,
    );
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>`;
  const response = new Response(xml, {
    status: 200,
    headers: ok ? SITEMAP_DYNAMIC_HEADERS : { ...SITEMAP_DYNAMIC_HEADERS, "Cache-Control": "no-store" },
  });
  if (edgeCache && ok) {
    try {
      c.executionCtx.waitUntil(edgeCache.put(cacheKey, response.clone()));
    } catch {
      // Ignore cache API errors in local/test environments
    }
  }
  return response;
});

// Child sitemaps: /sitemaps/core.xml and /sitemaps/products-1.xml .. /sitemaps/products-N.xml (D1-only, no 3.7 MB JSON parse)
app.get("/sitemaps/:part", async (c) => {
  const part = c.req.param("part") || "";
  const baseUrl = "https://mixhurtwolka.shop";
  const today = new Date().toISOString().slice(0, 10);
  const edgeCache = typeof caches !== "undefined" ? (caches as unknown as { default?: Cache }).default : undefined;

  if (part === "core.xml") {
    const cacheKey = new Request(SITEMAP_CORE_CACHE_URL);
    if (edgeCache) {
      try {
        const cached = await edgeCache.match(cacheKey);
        if (cached) {
          return new Response(cached.body, { status: cached.status, headers: cached.headers });
        }
      } catch {
        // Ignore cache API errors in local/test environments
      }
    }
    const urls: string[] = [
      `  <url><loc>${baseUrl}/</loc><lastmod>${today}</lastmod><changefreq>daily</changefreq><priority>1.0</priority></url>`,
    ];
    for (const cat of VALID_CATEGORIES) {
      urls.push(
        `  <url><loc>${xmlEscape(`${baseUrl}/?kategoria=${encodeURIComponent(cat)}`)}</loc><lastmod>${today}</lastmod><changefreq>daily</changefreq><priority>0.8</priority></url>`,
      );
    }
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>`;
    const response = new Response(xml, { status: 200, headers: SITEMAP_HEADERS });
    if (edgeCache) {
      try {
        c.executionCtx.waitUntil(edgeCache.put(cacheKey, response.clone()));
      } catch {
        // Ignore cache API errors in local/test environments
      }
    }
    return response;
  }

  const m = /^products-(\d+)\.xml$/.exec(part);
  if (!m) {
    return c.text("Not Found", 404);
  }
  const page = Number.parseInt(m[1], 10);
  if (!Number.isFinite(page) || page < 1) {
    return c.text("Not Found", 404);
  }

  const cacheKey = new Request(sitemapProductsCacheUrl(page));
  if (edgeCache) {
    try {
      const cached = await edgeCache.match(cacheKey);
      if (cached) {
        return new Response(cached.body, { status: cached.status, headers: cached.headers });
      }
    } catch {
      // Ignore cache API errors in local/test environments
    }
  }

  const full = await loadCatalogWithCache(c);
  const totalChunks = Math.max(1, Math.ceil(full.products.length / SITEMAP_CHUNK_SIZE));
  if (page > totalChunks) {
    return c.text("Not Found", 404);
  }

  const start = (page - 1) * SITEMAP_CHUNK_SIZE;
  const slice = full.products.slice(start, start + SITEMAP_CHUNK_SIZE);
  const urls = slice.map(
    (p) =>
      `  <url><loc>${xmlEscape(`${baseUrl}/?produkt=${encodeURIComponent(p.id)}`)}</loc><lastmod>${formatSitemapLastmod(p.updatedAt || p.createdAt)}</lastmod><changefreq>weekly</changefreq><priority>0.6</priority></url>`,
  );
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>`;
  const response = new Response(xml, { status: 200, headers: SITEMAP_HEADERS });
  if (edgeCache && full.cacheState !== "DEGRADED") {
    try {
      c.executionCtx.waitUntil(edgeCache.put(cacheKey, response.clone()));
    } catch {
      // Ignore cache API errors in local/test environments
    }
  }
  return response;
});

// GET /feeds/merkandi.xml — Zero-price public B2B catalog XML feed (strict & escaping, Edge-cached 2h, no supplier leaks)
app.get("/feeds/merkandi.xml", async (c) => {
  const cacheKey = new Request(MERKANDI_FEED_CACHE_URL);
  const edgeCache = typeof caches !== "undefined" ? (caches as unknown as { default?: Cache }).default : undefined;
  if (edgeCache) {
    try {
      const cached = await edgeCache.match(cacheKey);
      if (cached) {
        return new Response(cached.body, { status: cached.status, headers: cached.headers });
      }
    } catch {
      // Ignore cache API errors in local/test environments
    }
  }

  const baseUrl = "https://mixhurtwolka.shop";
  let rows: Array<{
    id: string;
    sku: string;
    category: string;
    name: string;
    pack_size: number;
    stock: string;
    image_url: string;
    description: string;
  }> = [];

  try {
    const res = await c.env.DB.prepare(
      `SELECT id, sku, category, name, pack_size, stock, image_url, description
         FROM public_catalog
        ORDER BY updated_at DESC
        LIMIT 500`,
    ).all<{
      id: string;
      sku: string;
      category: string;
      name: string;
      pack_size: number;
      stock: string;
      image_url: string;
      description: string;
    }>();
    rows = res.results ?? [];
  } catch {
    const catalog = await loadCatalogWithCache(c);
    rows = catalog.products.slice(0, 500).map((p) => ({
      id: p.id,
      sku: p.sku || p.id,
      category: p.category || "Ogólne",
      name: p.name || p.id,
      pack_size: Number(p.packSize) || 1,
      stock: p.stock || "Dostępny",
      image_url: p.imageUrl || "",
      description: p.desc || "",
    }));
  }

  const itemsXml = rows
    .filter((r) => r && r.sku && r.name)
    .map((r) => {
      const sku = sanitizePublicCatalogText(r.sku).toUpperCase();
      const name = sanitizePublicCatalogText(r.name);
      const category = sanitizePublicCatalogText(r.category || "Ogólne");
      const desc = sanitizePublicCatalogText(
        r.description || `${category} — pakiet ${Math.max(1, Number(r.pack_size) || 1)} szt. Wysyłka 24h PL i UE.`,
      );
      const link = `${baseUrl}/?produkt=${encodeURIComponent(r.id || sku)}`;
      const rawImg = (r.image_url || "").trim();
      const fullImg = rawImg
        ? rawImg.startsWith("http")
          ? rawImg
          : `${baseUrl}${rawImg.startsWith("/") ? "" : "/"}${rawImg}`
        : "";
      const imgAllowed =
        fullImg &&
        !PROPOSAL_BLOCKED_DOMAINS.some((d) => fullImg.toLowerCase().includes(d)) &&
        /\.(jpe?g|png)(\?.*)?$/i.test(fullImg);
      const availability = r.stock === "Wyprzedany" ? "out of stock" : "in stock";

      return [
        "  <item>",
        `    <sku>${xmlEscape(sku)}</sku>`,
        `    <name>${xmlEscape(name)}</name>`,
        `    <category>${xmlEscape(category)}</category>`,
        `    <description>${xmlEscape(desc)}</description>`,
        `    <pack_size>${Math.max(1, Math.floor(Number(r.pack_size) || 1))}</pack_size>`,
        `    <availability>${availability}</availability>`,
        `    <url>${xmlEscape(link)}</url>`,
        imgAllowed ? `    <image>${xmlEscape(fullImg)}</image>` : "",
        "  </item>",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<catalog name="Mix Hurt Wolka" url="${xmlEscape(baseUrl)}" updated="${new Date().toISOString()}">\n${itemsXml}\n</catalog>`;
  const response = new Response(xml, { status: 200, headers: MERKANDI_FEED_HEADERS });
  if (edgeCache) {
    try {
      c.executionCtx.waitUntil(edgeCache.put(cacheKey, response.clone()));
    } catch {
      // Ignore cache API errors
    }
  }
  return response;
});

// Bootstrap endpoint for storefront initial load (Edge-cached 60s + SWR 300s, bypassed for admin/auth requests)
app.get("/api/bootstrap", async (c) => {
  const bypassCache = hasPrivateAuthSignals(c);
  const authenticated = bypassCache ? await isAuthenticatedAdmin(c) : false;
  const cacheKey = new Request(BOOTSTRAP_CACHE_URL);
  const edgeCache = typeof caches !== "undefined" ? (caches as unknown as { default?: Cache }).default : undefined;

  if (!bypassCache && edgeCache) {
    try {
      const cached = await edgeCache.match(cacheKey);
      if (cached) {
        const headers = new Headers(cached.headers);
        headers.set("Cache-Control", PUBLIC_CATALOG_CACHE_CONTROL);
        headers.set("Vary", "Cookie, Authorization, X-API-Key");
        headers.set("X-Cache", "HIT");
        return new Response(cached.body, { status: cached.status, headers });
      }
    } catch {
      // Ignore cache API errors in local/test environments
    }
  }

  const catalog = await loadCatalogWithCache(c, { includeUnpublished: authenticated });
  const degraded = catalog.cacheState === "DEGRADED";

  const payload = JSON.stringify({
    products: catalog.products,
    hiddenIds: authenticated ? [] : catalog.hiddenIds,
    hiddenSkus: authenticated ? [] : catalog.hiddenSkus,
    settings: catalog.settings,
    authenticated,
    ...(degraded ? { degraded: true } : {}),
  });

  if (!bypassCache && !authenticated && !degraded && edgeCache) {
    try {
      const toCache = new Response(payload, {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": PUBLIC_CATALOG_CACHE_CONTROL,
        },
      });
      c.executionCtx.waitUntil(edgeCache.put(cacheKey, toCache));
    } catch {
      // Ignore cache API errors in local/test environments
    }
  }

  return new Response(payload, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control":
        bypassCache || authenticated || degraded
          ? "no-store"
          : PUBLIC_CATALOG_CACHE_CONTROL,
      Vary: "Cookie, Authorization, X-API-Key",
      "X-Cache": catalog.cacheState,
    },
  });
});

app.get("/api/products", async (c) => {
  const bypassCache = hasPrivateAuthSignals(c);
  const category = (c.req.query("category") || "").trim();
  const q = (c.req.query("q") || "").trim().toLowerCase();
  const source = (c.req.query("source") || "").trim().toLowerCase();
  const cursorRaw = c.req.query("cursor");
  const compact = c.req.query("compact") === "1";

  // Keyset (cursor-based) D1 pagination mode: zero OFFSET scans, clamped 1..100, FTS5 search
  if (cursorRaw !== undefined || source === "d1_cursor") {
    const pageLimit = clampPageSize(c.req.query("limit"));
    const cursor = decodeKeysetCursor(cursorRaw);
    const db = getD1Session(c.env.DB, "first-unconstrained");
    const selectCols = compact
      ? "p.id, p.sku, p.category, p.name, p.pack_size, p.pack_price, p.variant, p.badge, p.stock, p.image_url, '' AS description, p.sort_order, p.created_at, p.updated_at, p.is_published"
      : "p.id, p.sku, p.category, p.name, p.pack_size, p.pack_price, p.variant, p.badge, p.stock, p.image_url, p.description, p.sort_order, p.created_at, p.updated_at, p.is_published";

    const whereClauses = ["p.is_published = 1"];
    const params: Array<string | number> = [];
    let fromClause = "FROM products p";

    if (category && category !== "Wszystkie") {
      whereClauses.push("p.category = ?");
      params.push(category);
    }
    if (q) {
      const ftsTokens = q
        .replace(/[^\p{L}\p{N}\s_-]+/gu, " ")
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 6)
        .map((t) => `"${t}"*`);
      if (ftsTokens.length > 0) {
        fromClause = "FROM products p INNER JOIN products_fts f ON f.rowid = p.rowid";
        whereClauses.push("products_fts MATCH ?");
        params.push(ftsTokens.join(" AND "));
      }
    }
    if (cursor) {
      whereClauses.push("(p.created_at < ? OR (p.created_at = ? AND p.id < ?))");
      params.push(cursor.createdAt, cursor.createdAt, cursor.id);
    }
    params.push(pageLimit + 1);

    let res: D1Result<ProductRow>;
    try {
      res = await withD1Retry(() =>
        db
          .prepare(
            `SELECT ${selectCols}
             ${fromClause}
             WHERE ${whereClauses.join(" AND ")}
             ORDER BY p.created_at DESC, p.id DESC
             LIMIT ?`,
          )
          .bind(...params)
          .all<ProductRow>(),
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (q && /no such table.*products_fts|fts5/i.test(msg)) {
        const fbWhere = ["p.is_published = 1"];
        const fbParams: Array<string | number> = [];
        if (category && category !== "Wszystkie") {
          fbWhere.push("p.category = ?");
          fbParams.push(category);
        }
        fbWhere.push("(LOWER(p.name) LIKE ? OR LOWER(p.sku) LIKE ?)");
        const likeKw = `%${q}%`;
        fbParams.push(likeKw, likeKw);
        if (cursor) {
          fbWhere.push("(p.created_at < ? OR (p.created_at = ? AND p.id < ?))");
          fbParams.push(cursor.createdAt, cursor.createdAt, cursor.id);
        }
        fbParams.push(pageLimit + 1);
        res = await withD1Retry(() =>
          db
            .prepare(
              `SELECT ${selectCols}
               FROM products p
               WHERE ${fbWhere.join(" AND ")}
               ORDER BY p.created_at DESC, p.id DESC
               LIMIT ?`,
            )
            .bind(...fbParams)
            .all<ProductRow>(),
        );
      } else {
        throw err;
      }
    }
    const fetched = res.results ?? [];
    const hasMore = fetched.length > pageLimit;
    const pageRows = hasMore ? fetched.slice(0, pageLimit) : fetched;
    const tail = pageRows[pageRows.length - 1];
    const nextCursor =
      hasMore && tail
        ? encodeKeysetCursor({ createdAt: Number(tail.created_at), id: tail.id })
        : null;

    return c.json({
      products: pageRows.map(serializePublicProduct),
      limit: pageLimit,
      hasMore,
      nextCursor,
    });
  }

  const pageRaw = parseInt(c.req.query("page") || "1", 10);
  const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? pageRaw : 1;
  const limitRaw = c.req.query("limit");
  const limit = limitRaw ? Math.max(1, Math.min(2000, parseInt(limitRaw, 10) || 24)) : undefined;
  const offsetRaw = c.req.query("offset");
  const hasOffset = offsetRaw !== undefined && offsetRaw !== "";
  const offset = hasOffset ? Math.max(0, parseInt(offsetRaw || "0", 10) || 0) : (limit !== undefined ? (page - 1) * limit : 0);

  const catalog =
    source === "d1"
      ? await loadCatalogWithCache(c).then((r) => ({
          products: r.products,
          d1Count: r.products.length,
          staticCount: 0,
          cacheState: r.cacheState,
        }))
      : await loadFullPublicCatalog(c);

  let filtered = catalog.products;
  if (category && category !== "Wszystkie") {
    filtered = filtered.filter((p) => p.category === category);
  }
  if (q) {
    filtered = filtered.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        (p.variant || "").toLowerCase().includes(q),
    );
  }
  const total = source === "d1" || category || q ? filtered.length : catalog.d1Count + catalog.staticCount;
  const products =
    limit !== undefined ? filtered.slice(offset, offset + limit) : filtered;
  const cacheControl =
    bypassCache || catalog.cacheState === "DEGRADED"
      ? "no-store"
      : PUBLIC_CATALOG_CACHE_CONTROL;
  const payload = JSON.stringify({
    products,
    total,
    d1Count: catalog.d1Count,
    staticCount: catalog.staticCount,
    page,
    offset,
    limit: limit ?? total,
  });
  const response = new Response(payload, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cacheControl,
      Vary: "Cookie, Authorization, X-API-Key",
      "X-Cache": bypassCache ? "BYPASS" : catalog.cacheState,
    },
  });
  return response;
});

async function findPublicProductByIdOrSku(
  c: AppContext,
  rawQuery: string,
  opts: { includeUnpublished?: boolean } = {},
): Promise<PublicCatalogProduct | undefined> {
  const trimmed = rawQuery.trim();
  if (!trimmed) return undefined;
  const stripped = trimmed.replace(/[.,;:!?)\]]+$/, "").trim();
  const candidates = stripped && stripped !== trimmed ? [trimmed, stripped] : [trimmed];
  const includeUnpublished = Boolean(opts.includeUnpublished);

  // 1. Indexed single-row D1 query on `products` first (handles both id and SKU, sanitized via serializePublicProduct)
  for (const candidate of candidates) {
    const norm = candidate.toUpperCase();
    try {
      const sql = includeUnpublished
        ? `SELECT id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at, is_published
             FROM products
            WHERE id = ? OR UPPER(TRIM(sku)) = ?
            LIMIT 1`
        : `SELECT id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at, is_published
             FROM products
            WHERE is_published = 1 AND (id = ? OR UPPER(TRIM(sku)) = ?)
            LIMIT 1`;
      const row = await c.env.DB.prepare(sql).bind(candidate, norm).first<ProductRow>();
      if (row) {
        return serializePublicProduct(row) as PublicCatalogProduct;
      }
    } catch {
      // Fallback to public_catalog view if `products` column layout differs
    }

    try {
      const row = await c.env.DB.prepare(
        `SELECT id, sku, category, name, pack_size, pack_price, stock, image_url, description
           FROM public_catalog
          WHERE id = ? OR UPPER(TRIM(sku)) = ?
          LIMIT 1`,
      )
        .bind(candidate, norm)
        .first<{
          id: string;
          sku: string;
          category: string;
          name: string;
          pack_size: number;
          pack_price: number;
          stock: string;
          image_url: string;
          description: string;
        }>();
      if (row) {
        return serializePublicProduct({
          id: row.id,
          sku: row.sku || row.id,
          category: row.category || "Ogólne",
          name: row.name || row.sku,
          pack_size: Number(row.pack_size) || 1,
          pack_price: Number(row.pack_price) || 0,
          variant: "",
          badge: "",
          stock: row.stock || "Dostępny",
          image_url: row.image_url || "",
          description: row.description || "",
          sort_order: 0,
          created_at: 0,
          updated_at: 0,
          is_published: 1,
        }) as PublicCatalogProduct;
      }
    } catch {
      // public_catalog view may not exist on unmigrated local DB
    }
  }

  // 2. Fallback to compact SEO shard lookup (~58 KB, <1 ms CPU), respecting unpublished rows for non-admin callers
  for (const candidate of candidates) {
    const shardHit = await loadStaticShardItem(c, candidate);
    const extra = shardHit?.product;
    if (!extra) continue;
    if (!includeUnpublished) {
      try {
        const hidden = await c.env.DB.prepare(
          `SELECT 1 AS hidden FROM products WHERE is_published = 0 AND (id = ? OR UPPER(TRIM(sku)) = ?) LIMIT 1`,
        )
          .bind(extra.id, String(extra.sku || "").trim().toUpperCase())
          .first<{ hidden: number }>();
        if (hidden) return undefined;
      } catch {
        // Ignore if D1 unavailable
      }
    }
    return extra;
  }

  return undefined;
}

app.get("/api/product", async (c) => {
  const rawQuery = (
    c.req.query("produkt") ||
    c.req.query("sku") ||
    c.req.query("id") ||
    ""
  ).trim();
  if (!rawQuery) {
    return c.json({ error: "Brak parametru produkt." }, 400);
  }
  const bypassCache = hasPrivateAuthSignals(c);
  const edgeCache =
    typeof caches !== "undefined" ? (caches as unknown as { default?: Cache }).default : undefined;
  const cacheKey =
    !bypassCache && edgeCache
      ? new Request(
          `https://mixhurtwolka.shop/__cache/api/product?key=${encodeURIComponent(rawQuery.toUpperCase())}`,
        )
      : null;
  if (cacheKey && edgeCache) {
    try {
      const cached = await edgeCache.match(cacheKey);
      if (cached) {
        const headers = new Headers(cached.headers);
        headers.set("Cache-Control", PUBLIC_CATALOG_CACHE_CONTROL);
        headers.set("Vary", "Cookie, Authorization, X-API-Key");
        headers.set("X-Cache", "HIT");
        return new Response(cached.body, { status: cached.status, headers });
      }
    } catch {
      // Ignore cache API errors in local/test environments
    }
  }
  const authenticated = bypassCache ? await isAuthenticatedAdmin(c) : false;
  const product = await findPublicProductByIdOrSku(c, rawQuery, {
    includeUnpublished: authenticated,
  });
  if (!product) {
    return c.json({ error: "Nie znaleziono produktu." }, 404);
  }
  const response = c.json(
    { product },
    200,
    {
      "Cache-Control":
        bypassCache || authenticated
          ? "no-store"
          : PUBLIC_CATALOG_CACHE_CONTROL,
      Vary: "Cookie, Authorization, X-API-Key",
      "X-Cache": "MISS",
    },
  );
  if (cacheKey && edgeCache && !authenticated) {
    try {
      c.executionCtx.waitUntil(edgeCache.put(cacheKey, response.clone()));
    } catch {
      // Ignore cache API errors in local/test environments
    }
  }
  return response;
});

app.get("/api/bestsellers", async (c) => {
  const limitRaw = parseInt(c.req.query("limit") || "12", 10);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(48, limitRaw) : 12;

  const catalog = await loadFullPublicCatalog(c);
  const best = catalog.products
    .filter((p) => p.badge === "BESTSELLER" || p.badge === "HIT SEZONU")
    .slice(0, limit);
  const cacheControl =
    catalog.cacheState === "DEGRADED"
      ? "no-store"
      : PUBLIC_CATALOG_CACHE_CONTROL;
  const payload = JSON.stringify({ products: best, total: best.length });
  const response = new Response(payload, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cacheControl,
    },
  });
  return response;
});

app.get("/api/search", async (c) => {
  const q = sanitizePublicCatalogText((c.req.query("q") || "").trim()).toLowerCase();
  const category = (c.req.query("category") || "").trim();
  const limitRaw = parseInt(c.req.query("limit") || "24", 10);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(100, limitRaw) : 24;

  const catalog = await loadFullPublicCatalog(c);
  let filtered = catalog.products;
  if (category && category !== "Wszystkie") {
    filtered = filtered.filter((p) => p.category === category);
  }
  if (q) {
    filtered = filtered.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        (p.variant || "").toLowerCase().includes(q),
    );
  }
  const cacheControl = catalog.cacheState === "DEGRADED" ? "no-store" : PUBLIC_CATALOG_CACHE_CONTROL;
  const payload = JSON.stringify({ products: filtered.slice(0, limit), total: filtered.length });
  const response = new Response(payload, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cacheControl,
    },
  });
  return response;
});

// Public AI visual product search endpoint (Workers AI Vision + cached catalog ranking)
app.post("/api/search/image", async (c) => {
  const rl = checkSlidingWindowRateLimit(
    "image-search",
    getClientIp(c),
    IMAGE_SEARCH_RATE_LIMIT,
    IMAGE_SEARCH_WINDOW_MS,
  );
  if (!rl.allowed) {
    c.header("Retry-After", String(rl.retryAfterSeconds));
    return c.json(
      { error: "Zbyt wiele zapytań wyszukiwania AI. Odczekaj chwilę i spróbuj ponownie." },
      429,
    );
  }

  let body: {
    imageDataUrl?: unknown;
    limit?: unknown;
    hint?: unknown;
    dominantColors?: unknown;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Nieprawidłowe dane JSON." }, 400);
  }

  const imageDataUrl = typeof body.imageDataUrl === "string" ? body.imageDataUrl.trim() : "";
  const dataUrlMatch = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(
    imageDataUrl,
  );
  if (!dataUrlMatch) {
    return c.json(
      { error: "Prześlij poprawne zdjęcie w formacie JPG, PNG lub WebP." },
      400,
    );
  }

  const approxBytes = Math.floor((dataUrlMatch[2].length * 3) / 4);
  if (approxBytes > 2_600_000) {
    return c.json(
      { error: "Zdjęcie jest zbyt duże (maks. 2,5 MB). Spróbuj mniejszy plik." },
      413,
    );
  }

  const limitRaw = Number(body.limit);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(48, Math.floor(limitRaw)) : 24;
  const hint = typeof body.hint === "string" ? body.hint.trim().slice(0, 120) : "";
  const dominantColors = Array.isArray(body.dominantColors)
    ? body.dominantColors
        .map((v) => (typeof v === "string" ? v.trim() : ""))
        .filter((v) => v.length >= 2)
        .slice(0, 3)
    : [];

  const catalog = await loadCatalogWithCache(c);
  const rows = catalog.products;
  const categories = Array.from(new Set(rows.map((r) => r.category).filter(Boolean)));

  const analysis = await analyzeImageForSearch({
    ai: c.env.AI,
    geminiApiKey: c.env.GEMINI_API_KEY,
    imageDataUrl,
    categories,
    hint,
    dominantColors,
  });

  const searchable = rows.map((r) => ({
    id: r.id,
    sku: r.sku,
    category: r.category,
    name: r.name,
    variant: r.variant,
    description: r.desc,
    badge: r.badge,
    stock: r.stock,
    packPrice: r.packPrice,
    packSize: r.packSize,
    imageUrl: r.imageUrl,
  }));

  const matches = rankProductsForVisualQuery(searchable, analysis, limit);

  if (!analysis.aiUsed && matches.length === 0) {
    return c.json(
      {
        error: analysis.quotaExceeded
          ? "Dzienny limit darmowych zapytań Cloudflare AI (10 000 neuronów) został wyczerpany (reset o 00:00 UTC). Możesz ulepszyć plan Cloudflare Workers Paid lub wpisać słowo kluczowe."
          : "Usługa analizy AI jest chwilowo niedostępna. Spróbuj ponownie za chwilę.",
        analysis,
        matches: [],
      },
      analysis.quotaExceeded ? 429 : 503,
    );
  }

  return c.json({
    analysis,
    matches,
    totalCatalog: rows.length,
  });
});

async function serveMediaAssetById(
  c: AppContext,
  rawKey: string,
  cacheControl = "public, max-age=31536000, immutable",
): Promise<Response> {
  return serveMediaFromBucket(c.env, rawKey, {
    cacheControl,
    request: c.req.raw,
    legacyD1Fallback: async (key) => {
      if (!/^[a-zA-Z0-9_-]{8,64}$/.test(key)) return null;
      const row = await withD1Retry(() =>
        c.env.DB.prepare(
          "SELECT id, content_type, data_base64, byte_size FROM media_assets WHERE id = ?",
        )
          .bind(key)
          .first<MediaRow>(),
      );
      if (!row || !ALLOWED_MEDIA_TYPES.has(row.content_type)) return null;
      return { bytes: base64ToBytes(row.data_base64), contentType: row.content_type };
    },
  });
}

// Serve R2 MEDIA_BUCKET objects via zero-copy streaming (supports nested keys products/YYYY/MM/uuid.ext + ETag/304)
app.get("/media/*", async (c) => {
  const key = c.req.path.slice("/media/".length);
  return serveMediaAssetById(c, key);
});

app.get("/api/media/*", async (c) => {
  const key = c.req.path.slice("/api/media/".length);
  return serveMediaAssetById(c, key);
});

// Privacy-shielded image proxy: streams external/R2/local product images without exposing supplier origin headers
async function handleProductImageProxy(c: AppContext): Promise<Response> {
  const rawKey = decodeURIComponent(c.req.param("sku") || "").trim();
  if (!rawKey || rawKey.length > 120) {
    return c.json({ error: "Nieprawidłowy klucz produktu." }, 400);
  }
  const upperKey = rawKey.toUpperCase();

  // Check Edge Cache FIRST before any D1 or catalog load
  const proxyCacheKey = new Request(
    `https://mixhurtwolka.shop/__cache/img-proxy/${encodeURIComponent(upperKey)}`,
  );
  const edgeCache =
    typeof caches !== "undefined" ? (caches as unknown as { default?: Cache }).default : undefined;
  if (edgeCache) {
    try {
      const cached = await edgeCache.match(proxyCacheKey);
      if (cached) {
        const headers = new Headers(cached.headers);
        headers.set("Cache-Control", "public, max-age=604800");
        headers.set("Referrer-Policy", "no-referrer");
        return new Response(cached.body, { status: 200, headers });
      }
    } catch {
      // Ignore cache API errors
    }
  }

  // 1. Indexed single-row D1 query FIRST (avoids full catalog / 3.7 MB static JSON parse)
  let targetUrl = "";
  try {
    const dbRow = await c.env.DB.prepare(
      "SELECT image_url FROM products WHERE (UPPER(TRIM(sku)) = ? OR UPPER(TRIM(id)) = ?) AND is_published = 1 LIMIT 1",
    )
      .bind(upperKey, upperKey)
      .first<{ image_url?: string }>();
    if (dbRow?.image_url) targetUrl = dbRow.image_url.trim();
  } catch {
    // ignore fallback query errors
  }

  // 2. Check already-warmed catalog memo before hitting static assets or full catalog
  if (!targetUrl && catalogMemo?.rawImageByKey?.[upperKey]) {
    targetUrl = catalogMemo.rawImageByKey[upperKey].trim();
  }

  // 3. Fallback to single compact SEO shard lookup (~55 KB, <1 ms CPU)
  if (!targetUrl) {
    const shardHit = await loadStaticShardItem(c, upperKey);
    if (shardHit?.rawImageUrl) targetUrl = shardHit.rawImageUrl.trim();
  }

  // 4. Final fallback to cached catalog raw image map
  if (!targetUrl) {
    const catalog = await loadCatalogWithCache(c);
    const cachedRaw = catalog.rawImageByKey[upperKey];
    if (cachedRaw) targetUrl = cachedRaw.trim();
  }

  if (!targetUrl) {
    return c.json({ error: "Nie znaleziono zdjęcia produktu." }, 404);
  }

  const r2ObjectKey = extractObjectKeyFromMediaUrl(targetUrl, c.env.PUBLIC_MEDIA_BASE_URL);
  if (r2ObjectKey) {
    return serveMediaAssetById(c, r2ObjectKey, "public, max-age=604800");
  }

  if (targetUrl.startsWith("/pimg/") && c.env.ASSETS) {
    const assetPath = targetUrl.split("?")[0];
    const assetRes = await c.env.ASSETS.fetch(new Request(`https://mixhurtwolka.shop${assetPath}`));
    if (!assetRes.ok) return c.json({ error: "Nie znaleziono pliku." }, 404);
    const headers = new Headers(assetRes.headers);
    headers.delete("server");
    headers.delete("via");
    headers.delete("x-powered-by");
    headers.delete("referer");
    headers.delete("set-cookie");
    headers.set("Cache-Control", "public, max-age=604800");
    headers.set("Referrer-Policy", "no-referrer");
    headers.set("X-Content-Type-Options", "nosniff");
    return new Response(assetRes.body, { status: 200, headers });
  }

  let parsedUpstream: URL;
  try {
    parsedUpstream = new URL(targetUrl);
  } catch {
    return c.json({ error: "Nieprawidłowy adres obrazu." }, 400);
  }
  if (parsedUpstream.protocol !== "https:" && parsedUpstream.protocol !== "http:") {
    return c.json({ error: "Niedozwolony protokół." }, 400);
  }

  try {
    const upstreamRes = await fetch(parsedUpstream.toString(), {
      method: "GET",
      headers: {
        "User-Agent": "MixHurtWolka-ImageProxy/1.0",
        Accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8",
      },
      redirect: "follow",
    });
    if (!upstreamRes.ok) {
      return c.json({ error: "Błąd pobierania zdjęcia." }, 502);
    }
    const contentType = (upstreamRes.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!contentType.startsWith("image/")) {
      return c.json({ error: "Nieobsługiwany typ zasobu." }, 415);
    }

    const bytes = await upstreamRes.arrayBuffer();
    const outHeaders = new Headers({
      "Content-Type": contentType,
      "Content-Length": String(bytes.byteLength),
      "Cache-Control": "public, max-age=604800",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Content-Security-Policy": "default-src 'none'",
    });

    if (edgeCache) {
      try {
        c.executionCtx.waitUntil(
          edgeCache.put(proxyCacheKey, new Response(bytes, { status: 200, headers: outHeaders })),
        );
      } catch {
        // Ignore cache errors
      }
    }

    return new Response(bytes, { status: 200, headers: outHeaders });
  } catch {
    return c.json({ error: "Usługa obrazu chwilowo niedostępna." }, 502);
  }
}

app.get("/api/img/:sku", handleProductImageProxy);
app.get("/cdn-img/:sku", handleProductImageProxy);

// Submit wholesale order (authoritative server-side price & discount calculation)
app.post("/api/orders", async (c) => {
  const rl = checkSlidingWindowRateLimit(
    "orders",
    getClientIp(c),
    ORDER_RATE_LIMIT,
    ORDER_WINDOW_MS,
  );
  if (!rl.allowed) {
    c.header("Retry-After", String(rl.retryAfterSeconds));
    return c.json(
      { error: "Zbyt wiele zamówień w krótkim czasie. Spróbuj ponownie za kilka minut." },
      429,
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Nieprawidłowy format JSON." }, 400);
  }

  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (rawItems.length === 0 || rawItems.length > 100) {
    return c.json({ error: "Koszyk musi zawierać od 1 do 100 pozycji." }, 400);
  }

  const itemMap = new Map<string, number>();
  for (const entry of rawItems) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as { productId?: unknown; cartons?: unknown };
    const productId = typeof item.productId === "string" ? item.productId.trim() : "";
    const cartons = Math.floor(Number(item.cartons));
    if (!productId || !Number.isFinite(cartons) || cartons < 1 || cartons > 5000) {
      return c.json({ error: "Nieprawidłowa pozycja w koszyku." }, 400);
    }
    itemMap.set(productId, (itemMap.get(productId) ?? 0) + cartons);
  }

  if (itemMap.size === 0) {
    return c.json({ error: "Koszyk jest pusty." }, 400);
  }

  // Chống trùng mã đơn hàng (HTTP 409 DUPLICATE_ORDER_CODE)
  const customOrderCode = typeof body.orderCode === "string" ? body.orderCode.trim() : (typeof body.order_code === "string" ? body.order_code.trim() : "");
  if (customOrderCode) {
    const existing = await c.env.DB.prepare("SELECT id FROM orders WHERE order_code = ?").bind(customOrderCode).first();
    if (existing) {
      return c.json({ error: "DUPLICATE_ORDER_CODE", message: "Kod zamówienia już istnieje." }, 409);
    }
  }

  const isMissingSchemaError = (err: unknown): boolean => {
    const msg = err instanceof Error ? err.message : String(err);
    return /no such table|no such column/i.test(msg);
  };

  const productIds = Array.from(itemMap.keys());
  let productRows: ProductRow[];
  try {
    productRows = await queryInListSafe<ProductRow>(c.env.DB, {
      buildSql: (ph) =>
        `SELECT id, sku, category, name, pack_size, pack_price, min_floor_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at, is_published FROM products WHERE id IN (${ph})`,
      inValues: productIds,
    });
  } catch (err) {
    if (!isMissingSchemaError(err)) throw err;
    productRows = await queryInListSafe<ProductRow>(c.env.DB, {
      buildSql: (ph) =>
        `SELECT id, sku, category, name, pack_size, pack_price, min_floor_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at FROM products WHERE id IN (${ph})`,
      inValues: productIds,
    });
  }

  const productById = new Map<string, ProductRow>();
  const hiddenPrimaryIds = new Set<string>();
  for (const row of productRows) {
    if (Number(row.is_published) === 0) {
      hiddenPrimaryIds.add(row.id);
      continue;
    }
    productById.set(row.id, row);
  }

  // Fallback for static catalog items not yet persisted in D1:
  // authoritative server-side price lookup from compact SEO shards, never trusting client prices.
  if (productById.size + hiddenPrimaryIds.size < productIds.length) {
    const missingIds = productIds.filter((id) => !productById.has(id) && !hiddenPrimaryIds.has(id));
    const shardItems = await loadStaticShardItemsBatch(c, missingIds);
    const candidates: PublicCatalogProduct[] = [];
    for (const id of missingIds) {
      const p = shardItems.get(id);
      if (p) candidates.push(p);
    }
    if (candidates.length > 0) {
      const hiddenIds = new Set<string>();
      const hiddenSkus = new Set<string>();
      const candIds = candidates.map((p) => p.id);
      const candSkus = Array.from(
        new Set(candidates.map((p) => String(p.sku || "").trim().toUpperCase()).filter(Boolean)),
      );
      try {
        const hiddenById = await queryInListSafe<{ id: string; sku: string | null }>(c.env.DB, {
          buildSql: (ph) => `SELECT id, sku FROM products WHERE is_published = 0 AND id IN (${ph})`,
          inValues: candIds,
        });
        for (const r of hiddenById) {
          if (r.id) hiddenIds.add(r.id);
          const s = String(r.sku || "").trim().toUpperCase();
          if (s) hiddenSkus.add(s);
        }
        if (candSkus.length > 0) {
          const hiddenBySku = await queryInListSafe<{ id: string; sku: string | null }>(c.env.DB, {
            buildSql: (ph) =>
              `SELECT id, sku FROM products WHERE is_published = 0 AND UPPER(TRIM(sku)) IN (${ph})`,
            inValues: candSkus,
          });
          for (const r of hiddenBySku) {
            if (r.id) hiddenIds.add(r.id);
            const s = String(r.sku || "").trim().toUpperCase();
            if (s) hiddenSkus.add(s);
          }
        }
      } catch (err) {
        if (!isMissingSchemaError(err)) {
          throw err;
        }
      }
      for (const p of candidates) {
        const upperSku = String(p.sku || "").trim().toUpperCase();
        if (hiddenIds.has(p.id) || (upperSku && hiddenSkus.has(upperSku))) continue;
        productById.set(p.id, {
          id: p.id,
          sku: p.sku,
          category: p.category,
          name: p.name,
          pack_size: p.packSize,
          pack_price: p.packPrice,
          variant: p.variant,
          badge: p.badge,
          stock: p.stock,
          image_url: p.imageUrl,
          description: p.desc,
          sort_order: p.sortOrder,
          created_at: p.createdAt,
          updated_at: p.updatedAt,
          is_published: 1,
        });
      }
    }
  }

  let totalCartons = 0;
  let totalPieces = 0;
  let subtotal = 0;
  const orderItems: Array<{
    productId: string;
    sku: string;
    name: string;
    packSize: number;
    packPrice: number;
    cartons: number;
    pieces: number;
    lineTotal: number;
  }> = [];

  for (const [productId, cartons] of itemMap.entries()) {
    const product = productById.get(productId);
    if (!product) {
      return c.json({ error: `Produkt ${productId} nie istnieje w katalogu.` }, 400);
    }
    if (product.stock === "Wyprzedany") {
      return c.json({ error: `Produkt "${product.name}" jest wyprzedany.` }, 400);
    }
    const packSize = Number(product.pack_size);
    const packPrice = Number(product.pack_price);

    // Khóa sàn giá bán B2B (HTTP 422 BELOW_MIN_FLOOR_PRICE)
    const minFloor = Number(product.min_floor_price);
    if (Number.isFinite(minFloor) && minFloor > 0 && packPrice < minFloor) {
      return c.json(
        {
          error: "BELOW_MIN_FLOOR_PRICE",
          message: `Cena produktu "${product.name}" (${packPrice} PLN) jest poniżej ceny minimalnej (${minFloor} PLN).`,
          productId: product.id,
        },
        422,
      );
    }

    const pieces = cartons * packSize;
    const lineTotal = Math.round(cartons * packPrice * 100) / 100;
    totalCartons += cartons;
    totalPieces += pieces;
    subtotal += lineTotal;
    orderItems.push({
      productId: product.id,
      sku: product.sku,
      name: product.name,
      packSize,
      packPrice,
      cartons,
      pieces,
      lineTotal,
    });
  }

  subtotal = Math.round(subtotal * 100) / 100;
  const volRate = totalCartons >= 10 ? 0.1 : totalCartons >= 3 ? 0.05 : 0;
  const volumeDiscount = Math.round(subtotal * volRate * 100) / 100;
  const afterVol = subtotal - volumeDiscount;

  const settingsRow = await getSettingsRow(c.env.DB);
  const promoCodes = parsePromoCodes(settingsRow?.promo_codes_json);
  const rawPromo =
    typeof body.promoCode === "string" ? body.promoCode.trim().toUpperCase() : "";
  const promoPct = rawPromo && promoCodes[rawPromo] ? promoCodes[rawPromo] : 0;
  const appliedPromo = promoPct > 0 ? rawPromo : null;
  const promoDiscount = Math.round(afterVol * (promoPct / 100) * 100) / 100;
  const totalPln = Math.max(0, Math.round((afterVol - promoDiscount) * 100) / 100);

  const channelRaw = typeof body.channel === "string" ? body.channel.trim().toLowerCase() : "";
  const channel =
    channelRaw === "messenger" || channelRaw === "direct" ? channelRaw : "whatsapp";
  const customerName =
    typeof body.customerName === "string" ? body.customerName.trim().slice(0, 120) : "";
  const customerPhone =
    typeof body.customerPhone === "string" ? body.customerPhone.trim().slice(0, 40) : "";
  const customerCity =
    typeof body.customerCity === "string" ? body.customerCity.trim().slice(0, 120) : "";
  const deliveryMethod =
    typeof body.deliveryMethod === "string" && body.deliveryMethod.trim()
      ? body.deliveryMethod.trim().slice(0, 120)
      : "Kurier DPD";
  const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 500) : "";

  const now = Date.now();
  const id = crypto.randomUUID();
  const orderCode = generateOrderCode();

  const orderInsertStmt = c.env.DB.prepare(
    `INSERT INTO orders (
      id, order_code, channel, status, customer_name, customer_phone, customer_city,
      delivery_method, notes, promo_code, total_cartons, total_pieces,
      subtotal_pln, volume_discount_pln, promo_discount_pln, total_pln, items_json,
      created_at, updated_at
    ) VALUES (?, ?, ?, 'Nowe', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    id,
    orderCode,
    channel,
    customerName,
    customerPhone,
    customerCity,
    deliveryMethod,
    notes,
    appliedPromo,
    totalCartons,
    totalPieces,
    subtotal,
    volumeDiscount,
    promoDiscount,
    totalPln,
    JSON.stringify(orderItems),
    now,
    now,
  );

  const pickAndPushStmts = await buildOrderPickAndPushStatements(c.env.DB, {
    orderCode,
    notes,
    deliveryMethod,
    totalCartons,
    items: orderItems.map((it) => ({
      sku: it.sku,
      cartons: it.cartons,
      packSize: it.packSize,
    })),
    nowIso: new Date(now).toISOString(),
  });

  // Always keep the order + push_outbox + initial pick items atomic in the first D1 batch
  const pushStmt = pickAndPushStmts[pickAndPushStmts.length - 1];
  const pickStmts = pickAndPushStmts.slice(0, -1);
  const firstPickChunk = pickStmts.slice(0, 38);
  const restPickStmts = pickStmts.slice(38);

  await safeBatch(c.env.DB, [
    orderInsertStmt,
    ...firstPickChunk,
    ...(pushStmt ? [pushStmt] : []),
  ]);
  if (restPickStmts.length > 0) {
    await safeBatch(c.env.DB, restPickStmts, 40);
  }

  // Non-blocking APNs delivery (no-op if APNS_* secrets are not yet configured)
  try {
    c.executionCtx.waitUntil(flushPushOutbox(c.env).catch(() => undefined));
  } catch {
    // Safe fallback if executionCtx is unavailable in direct invocation
  }

  console.log(
    JSON.stringify({
      event: "order_created",
      orderCode,
      channel,
      totalCartons,
      totalPln,
    }),
  );

  return c.json(
    {
      order: {
        id,
        orderCode,
        channel,
        status: "Nowe",
        totalCartons,
        totalPieces,
        subtotalPln: subtotal,
        volumeDiscountPln: volumeDiscount,
        promoDiscountPln: promoDiscount,
        totalPln,
        promoCode: appliedPromo,
        deliveryMethod,
        customerName,
        customerPhone,
        customerCity,
        items: orderItems,
        createdAt: now,
      },
    },
    201,
  );
});

// Admin authentication
app.get("/api/admin/me", async (c) => {
  const authenticated = await isAuthenticatedAdmin(c);
  return c.json({ authenticated });
});

app.post("/api/admin/login", async (c) => {
  let body: { username?: unknown; password?: unknown };
  try {
    body = (await c.req.json()) as { username?: unknown; password?: unknown };
  } catch {
    return c.json({ error: "Nieprawidłowe dane logowania." }, 400);
  }

  const username = typeof body.username === "string" ? body.username.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!username || !password) {
    return c.json({ error: "Podaj login i hasło." }, 400);
  }

  const clientIp =
    c.req.header("CF-Connecting-IP") || c.req.header("X-Forwarded-For") || "local";
  const ipKey = await sha256Hex(clientIp);
  const now = Date.now();

  // Fast in-memory IP rate-limit check BEFORE D1 or PBKDF2 (blocks CPU burn bursts)
  const memPreCheck = peekSlidingWindowRateLimit(
    "admin-login-ip",
    ipKey,
    MAX_LOGIN_ATTEMPTS,
    LOGIN_WINDOW_MS,
    now,
  );
  if (!memPreCheck.allowed) {
    c.header("Retry-After", String(memPreCheck.retryAfterSeconds));
    return c.json(
      { error: "Zbyt wiele nieudanych prób logowania. Spróbuj ponownie za kilka minut." },
      429,
    );
  }

  let d1Available = true;
  let attemptRow: {
    ip_key: string;
    attempts: number;
    window_start: number;
    blocked_until: number;
  } | null = null;

  try {
    attemptRow = await c.env.DB.prepare(
      "SELECT ip_key, attempts, window_start, blocked_until FROM admin_login_attempts WHERE ip_key = ?",
    )
      .bind(ipKey)
      .first<{
        ip_key: string;
        attempts: number;
        window_start: number;
        blocked_until: number;
      }>();
  } catch {
    d1Available = false;
  }

  if (attemptRow && Number(attemptRow.blocked_until) > now) {
    return c.json(
      { error: "Zbyt wiele nieudanych prób logowania. Spróbuj ponownie za kilka minut." },
      429,
    );
  }

  const expectedUsername = (c.env.ADMIN_USERNAME || "admin").trim();
  let storedHash: string | null = null;
  if (d1Available) {
    try {
      const settingsRow = await getSettingsRow(c.env.DB);
      storedHash = settingsRow?.admin_password_hash ?? null;
    } catch {
      d1Available = false;
    }
  }

  let passwordValid = false;
  if (storedHash) {
    passwordValid = await verifyPasswordHash(password, storedHash);
  } else if (c.env.ADMIN_PASSWORD) {
    passwordValid = await constantTimeEquals(password, c.env.ADMIN_PASSWORD);
  } else {
    return c.json(
      { error: "Hasło administratora nie zostało skonfigurowane na serwerze." },
      503,
    );
  }

  const usernameValid = await constantTimeEquals(username, expectedUsername);
  if (!usernameValid || !passwordValid) {
    checkSlidingWindowRateLimit("admin-login-ip", ipKey, MAX_LOGIN_ATTEMPTS, LOGIN_WINDOW_MS, now);
    if (d1Available) {
      const inWindow = attemptRow !== null && now - Number(attemptRow.window_start) < LOGIN_WINDOW_MS;
      const nextAttempts = inWindow && attemptRow ? Number(attemptRow.attempts) + 1 : 1;
      const windowStart = inWindow && attemptRow ? Number(attemptRow.window_start) : now;
      const blockedUntil = nextAttempts >= MAX_LOGIN_ATTEMPTS ? now + LOGIN_WINDOW_MS : 0;

      try {
        await c.env.DB.prepare(
          `INSERT INTO admin_login_attempts (ip_key, attempts, window_start, blocked_until)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(ip_key) DO UPDATE SET
             attempts = excluded.attempts,
             window_start = excluded.window_start,
             blocked_until = excluded.blocked_until`,
        )
          .bind(ipKey, nextAttempts, windowStart, blockedUntil)
          .run();
      } catch {
        // Ignore D1 quota error during failed login tracking
      }
    } else {
      const fallbackRl = checkSlidingWindowRateLimit(
        "admin-login-fallback",
        ipKey,
        MAX_LOGIN_ATTEMPTS,
        LOGIN_WINDOW_MS,
      );
      if (!fallbackRl.allowed) {
        c.header("Retry-After", String(fallbackRl.retryAfterSeconds));
        return c.json(
          { error: "Zbyt wiele nieudanych prób logowania. Spróbuj ponownie za kilka minut." },
          429,
        );
      }
    }

    return c.json({ error: "Nieprawidłowy login lub hasło." }, 401);
  }

  const expiresAt = now + SESSION_TTL_MS;
  const sessionSecret = (c.env.SESSION_SECRET || c.env.ADMIN_PASSWORD || "").trim();
  let rawToken = sessionSecret
    ? await buildSignedSessionToken(sessionSecret, expiresAt, "v2")
    : generateSecureToken(32);

  let storedInD1 = false;
  if (d1Available) {
    try {
      const tokenHash = await sha256Hex(rawToken);
      await safeBatch(c.env.DB, [
        c.env.DB.prepare("DELETE FROM admin_login_attempts WHERE ip_key = ?").bind(ipKey),
        c.env.DB.prepare(
          "INSERT INTO admin_sessions (token_hash, expires_at, created_at) VALUES (?, ?, ?)",
        ).bind(tokenHash, expiresAt, now),
      ]);
      storedInD1 = true;

      c.executionCtx.waitUntil(
        c.env.DB.prepare(
          "DELETE FROM admin_sessions WHERE rowid IN (SELECT rowid FROM admin_sessions WHERE expires_at <= ? LIMIT 500)",
        )
          .bind(now)
          .run()
          .catch(() => undefined),
      );
    } catch {
      storedInD1 = false;
    }
  }

  if (!storedInD1) {
    if (!sessionSecret) {
      return c.json({ error: "Błąd bazy danych D1 podczas tworzenia sesji." }, 503);
    }
    rawToken = await buildSignedSessionToken(sessionSecret, expiresAt, "v2s");
  }

  c.header("Set-Cookie", buildSessionCookie(c.req.raw, rawToken, SESSION_TTL_MS / 1000));
  return c.json({ authenticated: true, ...(storedInD1 ? {} : { sessionMode: "stateless" }) });
});

app.post("/api/admin/logout", async (c) => {
  const rawToken = parseCookie(c.req.header("Cookie") ?? null, SESSION_COOKIE_NAME);
  if (rawToken) {
    const tokenHash = await sha256Hex(rawToken);
    try {
      await c.env.DB.prepare("DELETE FROM admin_sessions WHERE token_hash = ?")
        .bind(tokenHash)
        .run();
    } catch {
      // Clear cookie even when D1 is temporarily unavailable
    }
  }
  c.header("Set-Cookie", buildSessionCookie(c.req.raw, "", 0));
  return c.json({ authenticated: false });
});

// Admin orders management (keyset cursor pagination via idx_orders_created_id_desc / idx_orders_status_created_id_desc)
app.get("/api/admin/orders", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  const cursorRaw = c.req.query("cursor");
  const cursor = decodeKeysetCursor(cursorRaw);
  const statusFilter = (c.req.query("status") || "").trim();
  const limit =
    cursorRaw !== undefined
      ? clampPageSize(c.req.query("limit"), 24, 100)
      : clampPageSize(c.req.query("limit"), 100, 100);

  const daysQuery = parseInt(c.req.query("days") || "0", 10);
  const cutoffTime = Number.isFinite(daysQuery) && daysQuery > 0
    ? Date.now() - daysQuery * 24 * 60 * 60 * 1000
    : 0;

  let resRows: OrderRow[] = [];
  let hasMore = false;
  let nextCursor: string | null = null;
  let degraded = false;
  try {
    const whereClauses: string[] = [];
    const params: Array<string | number> = [];

    if (statusFilter) {
      whereClauses.push("status = ?");
      params.push(statusFilter);
    }
    if (cutoffTime > 0) {
      whereClauses.push("created_at >= ?");
      params.push(cutoffTime);
    }
    if (cursor) {
      whereClauses.push("(created_at < ? OR (created_at = ? AND id < ?))");
      params.push(cursor.createdAt, cursor.createdAt, cursor.id);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";
    params.push(limit + 1);

    const db = getD1Session(c.env.DB, "first-unconstrained");
    const res = await withD1Retry(() =>
      db
        .prepare(
          `SELECT id, order_code, channel, status, customer_name, customer_phone, customer_city,
                  delivery_method, notes, promo_code, total_cartons, total_pieces,
                  subtotal_pln, volume_discount_pln, promo_discount_pln, total_pln, items_json,
                  created_at, updated_at
           FROM orders ${whereSql}
           ORDER BY created_at DESC, id DESC
           LIMIT ?`,
        )
        .bind(...params)
        .all<OrderRow>(),
    );
    const fetched = res.results ?? [];
    hasMore = fetched.length > limit;
    resRows = hasMore ? fetched.slice(0, limit) : fetched;
    const tail = resRows[resRows.length - 1];
    if (hasMore && tail) {
      nextCursor = encodeKeysetCursor({ createdAt: Number(tail.created_at), id: tail.id });
    }
  } catch {
    degraded = true;
  }

  const orders = resRows.map((row) => {
    let items: unknown[] = [];
    try {
      items = JSON.parse(row.items_json) as unknown[];
    } catch {
      items = [];
    }
    return {
      id: row.id,
      orderCode: row.order_code,
      channel: row.channel,
      status: row.status,
      customerName: row.customer_name,
      customerPhone: row.customer_phone,
      customerCity: row.customer_city,
      deliveryMethod: row.delivery_method,
      notes: row.notes,
      promoCode: row.promo_code,
      totalCartons: Number(row.total_cartons),
      totalPieces: Number(row.total_pieces),
      subtotalPln: Number(row.subtotal_pln),
      volumeDiscountPln: Number(row.volume_discount_pln),
      promoDiscountPln: Number(row.promo_discount_pln),
      totalPln: Number(row.total_pln),
      items,
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  });

  return c.json({
    orders,
    limit,
    hasMore,
    nextCursor,
    ...(degraded ? { degraded: true } : {}),
  });
});

app.patch("/api/admin/orders/:id", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  const id = c.req.param("id");
  let body: { status?: unknown };
  try {
    body = (await c.req.json()) as { status?: unknown };
  } catch {
    return c.json({ error: "Nieprawidłowy JSON." }, 400);
  }

  const status = typeof body.status === "string" ? body.status.trim() : "";
  if (!VALID_ORDER_STATUS.has(status)) {
    return c.json({ error: "Nieprawidłowy status zamówienia." }, 400);
  }

  const res = await c.env.DB.prepare(
    "UPDATE orders SET status = ?, updated_at = ? WHERE id = ?",
  )
    .bind(status, Date.now(), id)
    .run();

  if ((res.meta.changes ?? 0) === 0) {
    return c.json({ error: "Nie znaleziono zamówienia." }, 404);
  }

  return c.json({ ok: true, id, status });
});

// Admin products management
function parseProductBody(body: Record<string, unknown>) {
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 180) : "";
  const sku = typeof body.sku === "string" ? body.sku.trim().toUpperCase().slice(0, 48) : "";
  const category = typeof body.category === "string" ? body.category.trim() : "";
  const packPrice = Number(body.packPrice);
  const packSize = Math.floor(Number(body.packSize));
  const variant = typeof body.variant === "string" ? body.variant.trim().slice(0, 140) : "";
  const badge = typeof body.badge === "string" ? body.badge.trim() : "";
  const stock = typeof body.stock === "string" ? body.stock.trim() : "Dostępny";
  const desc = typeof body.desc === "string" ? body.desc.trim().slice(0, 1500) : "";
  const imageUrl =
    typeof body.imageUrl === "string" ? sanitizeImageUrl(body.imageUrl) : "";

  if (!name || !sku) {
    return { error: "Nazwa produktu oraz SKU są wymagane." };
  }
  if (!VALID_CATEGORIES.has(category)) {
    return { error: "Nieprawidłowa kategoria produktu." };
  }
  if (!Number.isFinite(packPrice) || packPrice <= 0 || packPrice > 1_000_000) {
    return { error: "Cena pakietu musi być dodatnia." };
  }
  if (!Number.isFinite(packSize) || packSize < 1 || packSize > 100_000) {
    return { error: "Liczba sztuk w pakiecie musi wynosić co najmniej 1." };
  }
  if (!VALID_BADGES.has(badge)) {
    return { error: "Nieprawidłowa odznaka produktu." };
  }
  if (!VALID_STOCK.has(stock)) {
    return { error: "Nieprawidłowy stan magazynowy." };
  }

  return {
    data: {
      name,
      sku,
      category,
      packPrice: Math.round(packPrice * 100) / 100,
      packSize,
      variant,
      badge,
      stock,
      desc,
      imageUrl,
    },
  };
}

app.post("/api/admin/products", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Nieprawidłowy format JSON." }, 400);
  }

  const parsed = parseProductBody(body);
  if ("error" in parsed) {
    return c.json({ error: parsed.error }, 400);
  }

  const now = Date.now();
  const id = `p_${crypto.randomUUID().slice(0, 12)}`;
  const d = parsed.data;

  try {
    await c.env.DB.prepare(
      `INSERT INTO products (
        id, sku, category, name, pack_size, pack_price, variant, badge, stock,
        image_url, description, sort_order, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    )
      .bind(
        id,
        d.sku,
        d.category,
        d.name,
        d.packSize,
        d.packPrice,
        d.variant,
        d.badge,
        d.stock,
        d.imageUrl,
        d.desc,
        now,
        now,
      )
      .run();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("UNIQUE")) {
      return c.json({ error: `Kod SKU "${d.sku}" już istnieje w katalogu.` }, 409);
    }
    throw err;
  }

  purgeBootstrapCache(c, [id, d.sku]);
  const created = await c.env.DB.prepare(
    "SELECT id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at FROM products WHERE id = ?",
  )
    .bind(id)
    .first<ProductRow>();

  if (created && isSeoSafeText(`${created.name} ${created.sku}`)) {
    c.executionCtx.waitUntil(
      pingIndexNow(c.env, [buildCanonicalProductUrl(created.name, created.sku)], "product_create").catch(() => undefined),
    );
  }

  return c.json({ product: created ? serializeProduct(created) : null }, 201);
});

app.put("/api/admin/products/:id", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  const id = c.req.param("id");
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Nieprawidłowy format JSON." }, 400);
  }

  const parsed = parseProductBody(body);
  if ("error" in parsed) {
    return c.json({ error: parsed.error }, 400);
  }

  const d = parsed.data;
  const now = Date.now();
  const previous = await c.env.DB.prepare("SELECT sku FROM products WHERE id = ? LIMIT 1")
    .bind(id)
    .first<{ sku: string }>();

  try {
    const res = await c.env.DB.prepare(
      `UPDATE products SET
        sku = ?, category = ?, name = ?, pack_size = ?, pack_price = ?,
        variant = ?, badge = ?, stock = ?, image_url = ?, description = ?, updated_at = ?
       WHERE id = ?`,
    )
      .bind(
        d.sku,
        d.category,
        d.name,
        d.packSize,
        d.packPrice,
        d.variant,
        d.badge,
        d.stock,
        d.imageUrl,
        d.desc,
        now,
        id,
      )
      .run();

    if ((res.meta.changes ?? 0) === 0) {
      return c.json({ error: "Nie znaleziono produktu." }, 404);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("UNIQUE")) {
      return c.json({ error: `Kod SKU "${d.sku}" już istnieje w katalogu.` }, 409);
    }
    throw err;
  }

  purgeBootstrapCache(c, [id, d.sku, ...(previous?.sku ? [previous.sku] : [])]);
  const updated = await c.env.DB.prepare(
    "SELECT id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at FROM products WHERE id = ?",
  )
    .bind(id)
    .first<ProductRow>();

  if (updated && isSeoSafeText(`${updated.name} ${updated.sku}`)) {
    c.executionCtx.waitUntil(
      pingIndexNow(c.env, [buildCanonicalProductUrl(updated.name, updated.sku)], "product_update").catch(() => undefined),
    );
  }

  return c.json({ product: updated ? serializeProduct(updated) : null });
});

app.patch("/api/admin/products/:id/price", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  const id = c.req.param("id");
  let body: { packPrice?: unknown };
  try {
    body = (await c.req.json()) as { packPrice?: unknown };
  } catch {
    return c.json({ error: "Nieprawidłowy format JSON." }, 400);
  }

  const rawPrice = Number(body.packPrice);
  if (!Number.isFinite(rawPrice) || rawPrice <= 0 || rawPrice > 1_000_000) {
    return c.json({ error: "Podaj poprawną cenę netto (większą od 0)." }, 400);
  }

  const packPrice = Math.round(rawPrice * 100) / 100;
  const now = Date.now();
  const res = await c.env.DB.prepare(
    "UPDATE products SET pack_price = ?, updated_at = ? WHERE id = ?",
  )
    .bind(packPrice, now, id)
    .run();

  if ((res.meta.changes ?? 0) === 0) {
    return c.json({ error: "Nie znaleziono produktu." }, 404);
  }

  const updated = await c.env.DB.prepare(
    "SELECT id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at FROM products WHERE id = ?",
  )
    .bind(id)
    .first<ProductRow>();
  purgeBootstrapCache(c, [id, updated?.sku ?? ""]);

  return c.json({ product: updated ? serializeProduct(updated) : null });
});

app.delete("/api/admin/products/:id", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  const id = c.req.param("id");
  const product = await c.env.DB.prepare("SELECT sku FROM products WHERE id = ? LIMIT 1")
    .bind(id)
    .first<{ sku: string }>();
  if (!product) {
    return c.json({ error: "Nie znaleziono produktu." }, 404);
  }
  const syncResult = await deleteProductsAndMedia(c.env, [id]);
  if (syncResult.deletedProducts === 0) {
    return c.json({ error: "Nie znaleziono produktu." }, 404);
  }
  purgeBootstrapCache(c, [id, product.sku]);
  return c.json({
    ok: true,
    id,
    deletedR2Keys: syncResult.deletedKeys,
    queuedR2Keys: syncResult.queuedKeys,
  });
});

// Synchronized bulk deletion of products across D1 + R2 MEDIA_BUCKET
app.post("/api/admin/products/bulk-delete", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  let body: { ids?: unknown };
  try {
    body = (await c.req.json()) as { ids?: unknown };
  } catch {
    return c.json({ error: "Nieprawidłowy JSON." }, 400);
  }

  const rawIds = Array.isArray(body.ids) ? body.ids : [];
  const ids = Array.from(
    new Set(
      rawIds
        .filter((x): x is string => typeof x === "string")
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  ).slice(0, 500);

  if (ids.length === 0) {
    return c.json({ error: "Wymagana lista identyfikatorów produktów (ids)." }, 400);
  }

  const skuRows = await queryInListSafe<{ id: string; sku: string }>(c.env.DB, {
    buildSql: (ph) => `SELECT id, sku FROM products WHERE id IN (${ph})`,
    inValues: ids,
  });
  const syncResult = await deleteProductsAndMedia(c.env, ids);
  purgeBootstrapCache(
    c,
    skuRows.flatMap((r) => [r.id, r.sku]),
  );

  return c.json({
    ok: true,
    deletedProducts: syncResult.deletedProducts,
    deletedR2Keys: syncResult.deletedKeys,
    queuedR2Keys: syncResult.queuedKeys,
  });
});

// Synchronized product image upload: R2 MEDIA_BUCKET first -> D1 product_images (+ optional thumbnail_key) -> compensating R2 delete on error
app.post("/api/admin/products/:id/media", async (c) => {
  if (!(await isAuthorizedScraperOrAdmin(c))) {
    return c.json({ error: "Brak autoryzacji." }, 401);
  }
  const productId = (c.req.param("id") || "").trim();
  if (!productId) {
    return c.json({ error: "Brak identyfikatora produktu." }, 400);
  }
  const existing = await c.env.DB.prepare("SELECT id, sku FROM products WHERE id = ? LIMIT 1")
    .bind(productId)
    .first<{ id: string; sku: string }>();
  if (!existing) {
    return c.json({ error: "Nie znaleziono produktu." }, 404);
  }

  const reqCt = (c.req.header("Content-Type") || "").toLowerCase();
  let bytes: Uint8Array | null = null;
  let declaredMime: string | null = null;
  let setAsThumbnail = false;
  let imageType: "overview" | "detail" | "packaging" = "detail";
  let sortOrder = 0;

  if (reqCt.includes("multipart/form-data")) {
    let form: FormData;
    try {
      form = await c.req.formData();
    } catch {
      return c.json({ error: "Nieprawidłowy formularz multipart." }, 400);
    }
    const file = form.get("file");
    if (!file || typeof file === "string") {
      return c.json({ error: "Wymagane pole pliku (file)." }, 400);
    }
    const blob = file as Blob;
    declaredMime = blob.type || null;
    bytes = new Uint8Array(await blob.arrayBuffer());
    setAsThumbnail = String(form.get("setAsThumbnail") || "").toLowerCase() === "true" || form.get("setAsThumbnail") === "1";
    const rawType = String(form.get("imageType") || "detail").trim();
    if (rawType === "overview" || rawType === "packaging" || rawType === "detail") imageType = rawType;
    sortOrder = Math.max(0, Number.parseInt(String(form.get("sortOrder") || "0"), 10) || 0);
  } else {
    let body: {
      dataUrl?: unknown;
      setAsThumbnail?: unknown;
      imageType?: unknown;
      sortOrder?: unknown;
    };
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ error: "Nieprawidłowy JSON." }, 400);
    }
    const dataUrl = typeof body.dataUrl === "string" ? body.dataUrl.trim() : "";
    const match = /^data:(image\/(?:jpeg|jpg|png|webp|avif));base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl);
    if (!match) {
      return c.json({ error: "Obsługiwane formaty zdjęć to WebP, JPEG, PNG lub AVIF." }, 400);
    }
    declaredMime = match[1]!.toLowerCase();
    try {
      bytes = base64ToBytes(match[2]!);
    } catch {
      return c.json({ error: "Nieprawidłowy ciąg base64." }, 400);
    }
    setAsThumbnail = Boolean(body.setAsThumbnail);
    if (body.imageType === "overview" || body.imageType === "packaging" || body.imageType === "detail") {
      imageType = body.imageType;
    }
    sortOrder = Math.max(0, Number(body.sortOrder) || 0);
  }

  try {
    const result = await uploadProductMedia(c.env, {
      productId,
      bytes,
      declaredMime,
      imageType,
      sortOrder,
      setAsThumbnail,
      maxBytes: DEFAULT_MAX_IMAGE_BYTES,
      routePrefix: "/media",
    });
    if (setAsThumbnail) {
      purgeBootstrapCache(c, [existing.id, existing.sku]);
    }
    return c.json(
      {
        id: result.objectKey,
        imageId: result.imageId,
        objectKey: result.objectKey,
        url: result.url,
        contentType: result.contentType,
        byteSize: result.byteSize,
        storage: result.storage,
      },
      201,
    );
  } catch (err) {
    if (err instanceof MediaValidationError) {
      return c.json({ error: err.message, code: err.code }, err.status === 413 ? 413 : err.status === 415 ? 415 : 400);
    }
    if (err instanceof D1ValidationError) {
      return c.json({ error: err.message, code: err.code }, 400);
    }
    throw err;
  }
});

// POST /api/admin/products/:id/publish — publish/unpublish single product (1 chạm)
app.post("/api/admin/products/:id/publish", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  const rawId = c.req.param("id");
  const id = (rawId || "").trim();
  if (!id) {
    return c.json({ error: "Thiếu mã định danh sản phẩm." }, 400);
  }

  let body: {
    is_published?: unknown;
    bumpToTop?: unknown;
    sku?: unknown;
    name?: unknown;
    category?: unknown;
    pack_size?: unknown;
    pack_price?: unknown;
    variant?: unknown;
    badge?: unknown;
    stock?: unknown;
    image_url?: unknown;
    description?: unknown;
    sort_order?: unknown;
    created_at?: unknown;
    updated_at?: unknown;
  };
  try {
    body = await c.req.json();
  } catch {
    body = {};
  }
  const isPublished = typeof body.is_published === "boolean" ? body.is_published : true;
  const bumpToTop = typeof body.bumpToTop === "boolean" && body.bumpToTop;

  const now = Date.now();

  // Bước 1: Tìm sản phẩm đã tồn tại theo id hoặc sku (khớp linh hoạt, trim + case-insensitive)
  let existing: ProductRow | null = null;
  try {
    const found = await c.env.DB.prepare(
      `SELECT id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at, is_published
       FROM products WHERE id = ? OR UPPER(TRIM(sku)) = UPPER(TRIM(?)) LIMIT 1`
    )
      .bind(id, id)
      .first<ProductRow>();
    existing = found || null;
  } catch {
    // Bỏ qua lỗi tìm kiếm, tiếp tục nhánh Insert
  }

  if (existing) {
    // Cập nhật sản phẩm đã có trong D1
    let sortOrder = existing.sort_order;
    if (bumpToTop) {
      const maxRes = await c.env.DB.prepare(
        "SELECT MAX(sort_order) AS max_so FROM products"
      ).first<{ max_so: number | null }>();
      sortOrder = (maxRes?.max_so ?? 0) + 1;
    }
    const res = await c.env.DB.prepare(
      `UPDATE products SET is_published = ?, updated_at = ?${bumpToTop ? ", sort_order = ?" : ""} WHERE id = ?`
    )
      .bind(isPublished ? 1 : 0, now, ...(bumpToTop ? [sortOrder] : []), existing.id)
      .run();

    // Xóa cache ngay sau khi đăng để sản phẩm hiện tức thì trên web
    purgeBootstrapCache(c, [existing.id, existing.sku]);
    return c.json({
      ok: true,
      id: existing.id,
      sku: existing.sku,
      is_published: isPublished ? 1 : 0,
      bumped_to_top: bumpToTop ? true : false,
      inserted: false,
      message: isPublished ? "Sản phẩm đã được đăng lên web." : "Sản phẩm đã được ẩn khỏi web.",
    });
  }

  // Bước 2: Không tìm thấy trong D1 → INSERT mới (dùng dữ liệu gửi kèm từ frontend, v.d. extra-products.json)
  const sku = typeof body.sku === "string" ? body.sku.trim() : "";
  const name = typeof body.name === "string" ? body.name : "Sản phẩm mới";
  const category = typeof body.category === "string" ? body.category : "Akcesoria";
  const packSize = typeof body.pack_size === "number" && body.pack_size >= 1 ? Math.floor(body.pack_size) : 1;
  const rawPackPrice = typeof body.pack_price === "number" ? body.pack_price : 0;
  if (!Number.isFinite(rawPackPrice) || rawPackPrice <= 0) {
    return c.json({ error: "Podaj poprawną cenę hurtową (> 0 zł) przed dodaniem nowego produktu." }, 400);
  }
  const packPrice = Math.round(rawPackPrice * 100) / 100;
  const variant = typeof body.variant === "string" ? body.variant : "";
  const badge = typeof body.badge === "string" ? body.badge : "";
  const stock = typeof body.stock === "string" ? body.stock : "Dostępny";
  const imageUrl = typeof body.image_url === "string" ? body.image_url : "";
  const desc = typeof body.description === "string" ? body.description : "";
  const sortOrder = typeof body.sort_order === "number" ? body.sort_order : 0;
  const createdAt = typeof body.created_at === "number" ? body.created_at : now;
  const updatedAt = now;

  const newId = id || `prod_${sku || Date.now()}`;
  try {
    await c.env.DB.prepare(
      `INSERT INTO products (id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at, is_published) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(newId, sku, category, name, packSize, packPrice, variant, badge, stock, imageUrl, desc, sortOrder, createdAt, updatedAt, isPublished ? 1 : 0)
      .run();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("UNIQUE")) {
      return c.json({ error: `Mã định danh "${newId}" đã tồn tại trong katalog.` }, 409);
    }
    console.error(`[Publish Insert Error] id=${newId}:`, msg);
    return c.json({ error: `Lỗi chèn sản phẩm mới: ${msg}` }, 500);
  }

  // Xóa cache ngay sau khi đăng để sản phẩm hiện tức thì trên web
  purgeBootstrapCache(c, [newId, sku]);
  return c.json({
    ok: true,
    id: newId,
    sku,
    is_published: isPublished ? 1 : 0,
    bumped_to_top: false,
    inserted: true,
    message: isPublished ? "Sản phẩm đã được thêm và đăng lên web." : "Sản phẩm đã được thêm (chưa đăng).",
  });
});

// POST /api/admin/products/bulk-publish — publish/unpublish hàng loạt
app.post("/api/admin/products/bulk-publish", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  let body: { ids?: unknown; is_published?: unknown };
  try {
    body = await c.req.json();
  } catch {
    body = {};
  }
  const ids = Array.isArray(body.ids)
    ? body.ids.filter((id): id is string => typeof id === "string" && id.trim().length > 0).map((id) => id.trim())
    : [];
  const isPublished = typeof body.is_published === "boolean" ? body.is_published : true;

  if (ids.length === 0) {
    return c.json({ error: "Danh sách ID sản phẩm trống." }, 400);
  }

  const now = Date.now();
  let updated = 0;
  const notFound: string[] = [];
  const productCacheKeys = new Set(ids);

  for (const id of ids) {
    // Tìm sản phẩm theo id hoặc sku trước khi cập nhật
    let existingId: string | null = null;
    try {
      const found = await c.env.DB.prepare(
        `SELECT id FROM products WHERE id = ? OR UPPER(TRIM(sku)) = UPPER(TRIM(?)) LIMIT 1`
      )
        .bind(id, id)
        .first<{ id: string }>();
      existingId = found?.id || null;
    } catch {
      // Bỏ qua lỗi, đánh dấu không tìm thấy
    }

    if (existingId) {
      await c.env.DB.prepare("UPDATE products SET is_published = ?, updated_at = ? WHERE id = ?")
        .bind(isPublished ? 1 : 0, now, existingId)
        .run();
      productCacheKeys.add(existingId);
      updated++;
    } else {
      notFound.push(id);
    }
  }

  // Xóa cache ngay sau khi đăng để sản phẩm hiện tức thì trên web
  purgeBootstrapCache(c, [...productCacheKeys]);

  return c.json({
    ok: true,
    updated,
    not_found: notFound,
    total: ids.length,
    is_published: isPublished ? 1 : 0,
    message: isPublished
      ? `Đã đăng ${updated}/${ids.length} sản phẩm lên web.${notFound.length > 0 ? ` ${notFound.length} không tìm thấy trong D1.` : ""}`
      : `Đã ẩn ${updated}/${ids.length} sản phẩm khỏi web.${notFound.length > 0 ? ` ${notFound.length} không tìm thấy trong D1.` : ""}`,
  });
});

app.post("/api/admin/products/restore", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  const now = Date.now();
  const statements = DEFAULT_SEED_PRODUCTS.map((p) =>
    c.env.DB.prepare(
      `INSERT INTO products (
        id, sku, category, name, pack_size, pack_price, variant, badge, stock,
        image_url, description, sort_order, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        sku = excluded.sku,
        category = excluded.category,
        name = excluded.name,
        pack_size = excluded.pack_size,
        pack_price = excluded.pack_price,
        variant = excluded.variant,
        badge = excluded.badge,
        stock = excluded.stock,
        image_url = excluded.image_url,
        description = excluded.description,
        sort_order = excluded.sort_order,
        updated_at = excluded.updated_at`,
    ).bind(
      p.id,
      p.sku,
      p.category,
      p.name,
      p.packSize,
      p.packPrice,
      p.variant,
      p.badge,
      p.stock,
      p.imageUrl,
      p.desc,
      p.sortOrder,
      now - p.sortOrder * 1000,
      now,
    ),
  );

  await safeBatch(c.env.DB, statements);
  purgeBootstrapCache(
    c,
    DEFAULT_SEED_PRODUCTS.flatMap((product) => [product.id, product.sku]),
  );
  const res = await c.env.DB.prepare(
    "SELECT id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at FROM products ORDER BY sort_order ASC, created_at DESC LIMIT 20000",
  ).all<ProductRow>();

  return c.json({ products: (res.results ?? []).map(serializeProduct) });
});

// Admin & Scraper image/logo upload — strictly stored in R2 MEDIA_BUCKET (zero Base64 in D1)
app.post("/api/admin/media", async (c) => {
  if (!(await isAuthorizedScraperOrAdmin(c))) {
    return c.json({ error: "Brak autoryzacji (wymagana sesja admina lub poprawny klucz API)." }, 401);
  }

  const reqCt = (c.req.header("Content-Type") || "").toLowerCase();
  let bytes: Uint8Array | null = null;
  let declaredMime: string | null = null;
  let productId = "";
  let setAsThumbnail = false;
  let imageType: "overview" | "detail" | "packaging" = "detail";
  let sortOrder = 0;

  if (reqCt.includes("multipart/form-data")) {
    let form: FormData;
    try {
      form = await c.req.formData();
    } catch {
      return c.json({ error: "Nieprawidłowy formularz multipart." }, 400);
    }
    const file = form.get("file");
    if (!file || typeof file === "string") {
      return c.json({ error: "Wymagane pole pliku (file)." }, 400);
    }
    const blob = file as Blob;
    declaredMime = blob.type || null;
    bytes = new Uint8Array(await blob.arrayBuffer());
    productId = String(form.get("productId") || "").trim();
    setAsThumbnail =
      String(form.get("setAsThumbnail") || "").toLowerCase() === "true" ||
      form.get("setAsThumbnail") === "1";
    const rawType = String(form.get("imageType") || "detail").trim();
    if (rawType === "overview" || rawType === "packaging" || rawType === "detail") {
      imageType = rawType;
    }
    sortOrder = Math.max(0, Number.parseInt(String(form.get("sortOrder") || "0"), 10) || 0);
  } else {
    let body: {
      dataUrl?: unknown;
      productId?: unknown;
      setAsThumbnail?: unknown;
      imageType?: unknown;
      sortOrder?: unknown;
    };
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ error: "Nieprawidłowy JSON." }, 400);
    }

    const dataUrl = typeof body.dataUrl === "string" ? body.dataUrl.trim() : "";
    const match = /^data:(image\/(?:jpeg|jpg|png|webp|avif));base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl);
    if (!match) {
      return c.json({ error: "Obsługiwane formaty zdjęć to WebP, JPEG, PNG lub AVIF." }, 400);
    }
    declaredMime = match[1]!.toLowerCase();
    try {
      bytes = base64ToBytes(match[2]!);
    } catch {
      return c.json({ error: "Nieprawidłowy ciąg base64." }, 400);
    }
    productId = typeof body.productId === "string" ? body.productId.trim() : "";
    setAsThumbnail = Boolean(body.setAsThumbnail);
    if (body.imageType === "overview" || body.imageType === "packaging" || body.imageType === "detail") {
      imageType = body.imageType;
    }
    sortOrder = Math.max(0, Number(body.sortOrder) || 0);
  }

  try {
    if (productId) {
      const uploaded = await uploadProductMedia(c.env, {
        productId,
        bytes,
        declaredMime,
        imageType,
        sortOrder,
        setAsThumbnail,
        maxBytes: DEFAULT_MAX_IMAGE_BYTES,
        routePrefix: "/media",
      });
      return c.json(
        {
          id: uploaded.objectKey,
          imageId: uploaded.imageId,
          objectKey: uploaded.objectKey,
          url: uploaded.url,
          contentType: uploaded.contentType,
          byteSize: uploaded.byteSize,
          storage: uploaded.storage,
        },
        201,
      );
    }

    const uploaded = await uploadMediaAndPersist(c.env, {
      bytes,
      declaredMime,
      maxBytes: DEFAULT_MAX_IMAGE_BYTES,
      routePrefix: "/media",
    });
    return c.json(
      {
        id: uploaded.objectKey,
        objectKey: uploaded.objectKey,
        url: uploaded.url,
        contentType: uploaded.contentType,
        byteSize: uploaded.byteSize,
        storage: uploaded.storage,
      },
      201,
    );
  } catch (err) {
    if (err instanceof MediaValidationError) {
      const status =
        err.status === 503 ? 503 : err.status === 413 ? 413 : err.status === 415 ? 415 : 400;
      return c.json({ error: err.message, code: err.code }, status);
    }
    if (err instanceof D1ValidationError) {
      return c.json({ error: err.message, code: err.code }, 400);
    }
    throw err;
  }
});

// Admin settings & password update
app.put("/api/admin/settings", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  let body: {
    whatsapp?: unknown;
    messengerId?: unknown;
    customLogoUrl?: unknown;
    announcementText?: unknown;
    newPassword?: unknown;
  };
  try {
    body = (await c.req.json()) as typeof body;
  } catch {
    return c.json({ error: "Nieprawidłowy JSON." }, 400);
  }

  const current = await getSettingsRow(c.env.DB);
  const whatsapp =
    typeof body.whatsapp === "string" && body.whatsapp.replace(/\D/g, "")
      ? body.whatsapp.replace(/\D/g, "").slice(0, 20)
      : current?.whatsapp || "48880659992";
  const messengerId =
    typeof body.messengerId === "string" && body.messengerId.trim()
      ? body.messengerId.trim().slice(0, 80)
      : current?.messenger_id || "61597170003642";
  const customLogoUrl =
    body.customLogoUrl === ""
      ? ""
      : typeof body.customLogoUrl === "string"
        ? sanitizeImageUrl(body.customLogoUrl) || current?.custom_logo_url || ""
        : current?.custom_logo_url || "";
  const announcementText =
    typeof body.announcementText === "string" && body.announcementText.trim()
      ? body.announcementText.trim().slice(0, 200)
      : current?.announcement_text ||
        "Wysyłka 24h PL & UE • DPD / InPost / COD • Wólka Kosowska • Kartony i Palety";

  let nextPasswordHash = current?.admin_password_hash ?? null;
  if (typeof body.newPassword === "string" && body.newPassword.trim()) {
    const newPass = body.newPassword.trim();
    if (newPass.length < 8) {
      return c.json({ error: "Nowe hasło musi mieć co najmniej 8 znaków." }, 400);
    }
    nextPasswordHash = await hashPassword(newPass);
  }

  const now = Date.now();
  await c.env.DB.prepare(
    `INSERT INTO store_settings (
      id, store_name, whatsapp, messenger_id, custom_logo_url, announcement_text,
      promo_codes_json, admin_password_hash, updated_at
    ) VALUES (1, 'Mix Hurt Wolka', ?, ?, ?, ?, '{"HURT5":5,"SWIETA":10}', ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      whatsapp = excluded.whatsapp,
      messenger_id = excluded.messenger_id,
      custom_logo_url = excluded.custom_logo_url,
      announcement_text = excluded.announcement_text,
      admin_password_hash = excluded.admin_password_hash,
      updated_at = excluded.updated_at`,
  )
    .bind(whatsapp, messengerId, customLogoUrl, announcementText, nextPasswordHash, now)
    .run();

  const updated = await getSettingsRow(c.env.DB);
  return c.json({
    settings: serializePublicSettings(updated),
    passwordUpdated: Boolean(
      typeof body.newPassword === "string" && body.newPassword.trim(),
    ),
  });
});

// Admin-only server Gemini proxy for Command Center (with automatic Gemini model fallback + Cloudflare Workers AI fallback)
async function runWorkersAiFallback(
  ai: Ai,
  payload: Record<string, unknown>,
): Promise<{ text: string; model: string } | null> {
  const contents = Array.isArray(payload.contents) ? payload.contents : [];
  const textChunks: string[] = [];
  const imageDataUrls: string[] = [];

  const sys = payload.system_instruction;
  if (typeof sys === "string" && sys.trim()) {
    textChunks.push(sys.trim());
  } else if (sys && typeof sys === "object" && Array.isArray((sys as { parts?: unknown }).parts)) {
    for (const p of (sys as { parts: Array<{ text?: unknown }> }).parts) {
      if (typeof p?.text === "string" && p.text.trim()) textChunks.push(p.text.trim());
    }
  }

  if (typeof payload.input === "string" && payload.input.trim()) {
    textChunks.push(payload.input.trim());
  } else if (Array.isArray(payload.input)) {
    for (const item of payload.input) {
      if (typeof item === "string" && item.trim()) {
        textChunks.push(item.trim());
        continue;
      }
      if (!item || typeof item !== "object") continue;
      const part = item as { type?: unknown; text?: unknown; data?: unknown; mime_type?: unknown };
      if ((part.type === "text" || part.type === undefined) && typeof part.text === "string" && part.text.trim()) {
        textChunks.push(part.text.trim());
      } else if (part.type === "image" && typeof part.data === "string" && part.data) {
        const mime = typeof part.mime_type === "string" && part.mime_type ? part.mime_type : "image/jpeg";
        imageDataUrls.push(`data:${mime};base64,${part.data}`);
      }
    }
  }

  for (const item of contents) {
    if (typeof item === "string" && item.trim()) {
      textChunks.push(item.trim());
      continue;
    }
    const parts = Array.isArray((item as { parts?: unknown })?.parts)
      ? ((item as { parts: unknown[] }).parts)
      : [];
    for (const part of parts) {
      if (part && typeof part === "object") {
        const p = part as {
          text?: unknown;
          inlineData?: { mimeType?: unknown; data?: unknown };
          inline_data?: { mime_type?: unknown; data?: unknown };
        };
        if (typeof p.text === "string" && p.text.trim()) {
          textChunks.push(p.text);
        }
        const inline = p.inlineData || p.inline_data;
        if (inline && typeof inline.data === "string" && inline.data) {
          const rawMime =
            ("mimeType" in inline ? inline.mimeType : undefined) ??
            ("mime_type" in inline ? inline.mime_type : undefined);
          const mime = typeof rawMime === "string" && rawMime ? rawMime : "image/jpeg";
          imageDataUrls.push(`data:${mime};base64,${inline.data}`);
        }
      }
    }
  }

  const promptText = textChunks.join("\n\n").trim() || "OK";
  const hasImages = imageDataUrls.length > 0;

  if (hasImages) {
    const userContent: Array<
      | { type: "text"; text: string }
      | { type: "image_url"; image_url: { url: string } }
    > = [{ type: "text", text: promptText }];
    for (const url of imageDataUrls.slice(0, 4)) {
      userContent.push({ type: "image_url", image_url: { url } });
    }
    const visionModels = [
      "@cf/mistralai/mistral-small-3.1-24b-instruct",
      "@cf/meta/llama-4-scout-17b-16e-instruct",
    ] as const;
    for (const modelId of visionModels) {
      try {
        const out = (await ai.run(modelId as keyof AiModels, {
          messages: [{ role: "user", content: userContent }],
          max_tokens: 1400,
          temperature: 0.2,
        })) as { response?: unknown };
        const txt = typeof out?.response === "string" ? out.response.trim() : "";
        if (txt) return { text: txt, model: modelId };
      } catch {
        // try next vision model
      }
    }
    return null;
  }

  const textModels = [
    "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    "@cf/mistralai/mistral-small-3.1-24b-instruct",
  ] as const;
  for (const modelId of textModels) {
    try {
      const out = (await ai.run(modelId as keyof AiModels, {
        messages: [{ role: "user", content: promptText }],
        max_tokens: 1400,
        temperature: 0.2,
      })) as { response?: unknown };
      const txt = typeof out?.response === "string" ? out.response.trim() : "";
      if (txt) return { text: txt, model: modelId };
    } catch {
      // try next text model
    }
  }
  return null;
}

function flattenSystemInstructionText(raw: unknown): string | undefined {
  if (typeof raw === "string") return raw.trim() ? raw : undefined;
  if (raw && typeof raw === "object" && Array.isArray((raw as { parts?: unknown }).parts)) {
    const joined = ((raw as { parts: Array<{ text?: unknown }> }).parts)
      .map((p) => (typeof p?.text === "string" ? p.text : ""))
      .filter(Boolean)
      .join("\n")
      .trim();
    return joined || undefined;
  }
  return undefined;
}

// Translate legacy generateContent payloads (contents/system_instruction/
// generationConfig) or pass through native Interactions API payloads.
// response_format stays top-level; the API key is never placed in the URL.
function toInteractionsPayload(payloadObj: Record<string, unknown>): Record<string, unknown> {
  const {
    input,
    contents,
    system_instruction,
    generationConfig,
    generation_config,
    response_format: legacyResponseFormat,
  } = payloadObj;

  const rawSystem =
    system_instruction ??
    (generationConfig as { systemInstruction?: unknown } | undefined)?.systemInstruction ??
    (generation_config as { systemInstruction?: unknown } | undefined)?.systemInstruction;
  const system = flattenSystemInstructionText(rawSystem);

  const inputParts: GeminiInputPart[] = [];
  if (typeof input === "string" && input.trim()) {
    inputParts.push({ type: "text", text: input });
  } else if (Array.isArray(input)) {
    for (const item of input) {
      if (typeof item === "string" && item) {
        inputParts.push({ type: "text", text: item });
        continue;
      }
      if (!item || typeof item !== "object") continue;
      const p = item as { type?: unknown; text?: unknown; data?: unknown; mime_type?: unknown };
      if ((p.type === "text" || p.type === undefined) && typeof p.text === "string") {
        inputParts.push({ type: "text", text: p.text });
      } else if (p.type === "image" && typeof p.data === "string" && p.data) {
        inputParts.push({
          type: "image",
          data: p.data,
          mime_type: typeof p.mime_type === "string" && p.mime_type ? p.mime_type : "image/jpeg",
        });
      }
    }
  }

  if (inputParts.length === 0 && Array.isArray(contents)) {
    for (const item of contents) {
      if (typeof item === 'string') {
        inputParts.push({ type: 'text', text: item });
        continue;
      }
      if (!item || typeof item !== 'object') continue;
      const content = item as { parts?: unknown };
      if (!Array.isArray(content.parts)) continue;
      for (const part of content.parts) {
        if (!part || typeof part !== 'object') continue;
        const p = part as Record<string, unknown>;
        if (typeof p.text === 'string') {
          inputParts.push({ type: 'text', text: p.text });
          continue;
        }
        const inline = (p.inline_data ?? p.inlineData) as
          | { mime_type?: string; mimeType?: string; data?: string }
          | undefined;
        if (inline?.data) {
          inputParts.push({
            type: 'image',
            data: inline.data,
            mime_type: inline.mime_type || inline.mimeType || 'image/jpeg',
          });
        }
      }
    }
  }

  const legacyGen = (generationConfig || generation_config || {}) as Record<string, unknown>;
  const generationConfigOut: Record<string, unknown> = {};
  if (typeof legacyGen.temperature === 'number') generationConfigOut.temperature = legacyGen.temperature;
  const topP = typeof legacyGen.top_p === 'number' ? legacyGen.top_p : legacyGen.topP;
  if (typeof topP === 'number') generationConfigOut.top_p = topP;
  const maxOutput = typeof legacyGen.max_output_tokens === 'number' ? legacyGen.max_output_tokens : legacyGen.maxOutputTokens;
  if (typeof maxOutput === 'number') {
    generationConfigOut.max_output_tokens = maxOutput;
  }

  const responseFormat =
    (legacyResponseFormat as Record<string, unknown> | undefined) ??
    (typeof legacyGen.responseMimeType === 'string'
      ? {
          type: 'text',
          mime_type: legacyGen.responseMimeType,
          ...(legacyGen.responseSchema ? { schema: legacyGen.responseSchema } : {}),
        }
      : undefined);

  const output: Record<string, unknown> = { input: inputParts };
  if (system !== undefined) output.system_instruction = system;
  if (Object.keys(generationConfigOut).length > 0) output.generation_config = generationConfigOut;
  if (responseFormat) output.response_format = responseFormat;
  return output;
}

app.post("/api/admin/gemini", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  let body: { model?: unknown; payload?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Nieprawidłowe dane JSON." }, 400);
  }

  const rawModel = typeof body.model === "string" ? body.model.trim() : "gemini-4-hydrogen";
  if (!/^[a-zA-Z0-9._-]{3,80}$/.test(rawModel)) {
    return c.json({ error: "Nieprawidłowa nazwa modelu Gemini." }, 400);
  }
  if (!body.payload || typeof body.payload !== "object") {
    return c.json({ error: "Brak parametru payload." }, 400);
  }

  const serverKey = (c.env.GEMINI_API_KEY || "").trim();
  const payloadObj = body.payload as Record<string, unknown>;
  const settings = await loadToolSettings(c.env.DB);
  const interactionsPayload = toInteractionsPayload(payloadObj);
  const preferredModel = (settings.ai?.model as string | undefined) || rawModel;

  let lastStatus = 503;
  let lastText = JSON.stringify({ error: "Brak skonfigurowanego GEMINI_API_KEY na serwerze." });
  let lastContentType = "application/json; charset=utf-8";

  if (serverKey) {
    const geminiRequest = { ...interactionsPayload, model: rawModel } as unknown as GeminiRequest;
    const gemini = await callGeminiInteractions(geminiRequest, {
      apiKey: serverKey,
      models: [preferredModel, "gemini-4-hydrogen", "gemini-3.5-flash-lite"],
    });

    if (gemini.ok) {
      return c.json(
        { candidates: [{ content: { parts: [{ text: gemini.text }] } }] },
        200,
      );
    }

    lastStatus = gemini.status || 503;
    lastText = JSON.stringify({ error: gemini.error || "Gemini request failed" });
    lastContentType = "application/json; charset=utf-8";
  }

  // Automatic Cloudflare Workers AI fallback when Gemini fails or key is missing
  if (c.env.AI) {
    const aiRes = await runWorkersAiFallback(c.env.AI, payloadObj);
    if (aiRes) {
      return c.json(
        {
          candidates: [{ content: { parts: [{ text: aiRes.text }] } }],
          fallbackProvider: "cloudflare-workers-ai",
          fallbackModel: aiRes.model,
        },
        200,
      );
    }
  }

  return new Response(lastText, {
    status: lastStatus,
    headers: {
      "Content-Type": lastContentType,
      "Cache-Control": "no-store",
    },
  });
});

// System Admin Facebook Page Posting API (stored in D1 admin_fb_config, auto-exchanges User Token -> Page Token)
const FB_GRAPH_VER = "v26.0";
const DEFAULT_FB_PAGE_ID = "1487853314410075";

interface FbConfigRow {
  id: number;
  page_id: string;
  page_name: string;
  page_token: string;
  updated_at: number;
}

let fbConfigTableEnsured = false;

async function ensureFbConfigTable(db: D1Database): Promise<void> {
  if (fbConfigTableEnsured) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS admin_fb_config (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        page_id TEXT NOT NULL DEFAULT '${DEFAULT_FB_PAGE_ID}',
        page_name TEXT NOT NULL DEFAULT '',
        page_token TEXT NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL
      )`,
    )
    .run();
  fbConfigTableEnsured = true;
}

async function getFbConfigRow(db: D1Database): Promise<FbConfigRow | null> {
  try {
    await ensureFbConfigTable(db);
    return await db
      .prepare("SELECT id, page_id, page_name, page_token, updated_at FROM admin_fb_config WHERE id = 1")
      .first<FbConfigRow>();
  } catch {
    return null;
  }
}

// Đọc FB Page credentials từ Worker Secrets (env.*), KHÔNG từ văn bản thô trong D1.
function resolveFbCredentials(env: AppEnv): { pageId: string; pageToken: string } {
  const pageToken = ((env as any).FB_PAGE_TOKEN || "").trim();
  const pageId = ((env as any).FB_PAGE_ID || "").trim() || DEFAULT_FB_PAGE_ID;
  return { pageId, pageToken };
}

function maskFbToken(token: string): string {
  const t = token.trim();
  if (!t) return "";
  if (t.length <= 14) return `${t.slice(0, 4)}••••`;
  return `${t.slice(0, 8)}••••••${t.slice(-6)}`;
}

const FB_TOKEN_CACHE_TTL_MS = 5 * 60 * 1000;
const fbResolvedTokenCache = new Map<
  string,
  { pageId: string; pageToken: string; expiresAt: number }
>();

async function getCachedResolvedFbToken(
  inputToken: string,
  targetPageId: string,
): Promise<{ pageId: string; pageToken: string } | null> {
  const key = `${targetPageId}:${await sha256Hex(inputToken)}`;
  const cached = fbResolvedTokenCache.get(key);
  if (!cached) return null;
  if (cached.expiresAt <= Date.now()) {
    fbResolvedTokenCache.delete(key);
    return null;
  }
  return { pageId: cached.pageId, pageToken: cached.pageToken };
}

async function setCachedResolvedFbToken(
  inputToken: string,
  requestedPageId: string,
  pageId: string,
  pageToken: string,
): Promise<void> {
  if (fbResolvedTokenCache.size >= 16) {
    fbResolvedTokenCache.clear();
  }
  const key = `${requestedPageId}:${await sha256Hex(inputToken)}`;
  fbResolvedTokenCache.set(key, {
    pageId,
    pageToken,
    expiresAt: Date.now() + FB_TOKEN_CACHE_TTL_MS,
  });
}

async function invalidateCachedFbToken(inputToken: string, requestedPageId: string): Promise<void> {
  if (!inputToken) return;
  const key = `${requestedPageId}:${await sha256Hex(inputToken)}`;
  fbResolvedTokenCache.delete(key);
}

async function checkPagePostingPermissions(pageToken: string): Promise<string | null> {
  try {
    const res = await fetch(
      `https://graph.facebook.com/${FB_GRAPH_VER}/me/permissions`,
      { headers: { Authorization: `Bearer ${pageToken}` } },
    );
    if (!res.ok) return null;
    const data = (await res.json().catch(() => ({}))) as {
      data?: Array<{ permission?: string; status?: string }>;
    };
    if (!Array.isArray(data.data)) return null;
    const granted = new Set(
      data.data.filter((p) => p.status === "granted" && p.permission).map((p) => p.permission!),
    );
    const missing: string[] = [];
    if (!granted.has("pages_manage_posts")) missing.push("pages_manage_posts");
    if (!granted.has("pages_read_engagement")) missing.push("pages_read_engagement");
    if (missing.length > 0) {
      return `Page Token thiếu quyền bắt buộc để đăng bài: ${missing.join(", ")}. Hãy cấp đủ cả 2 quyền pages_manage_posts và pages_read_engagement (với quyền Quản trị viên / Toàn quyền trên Fanpage) rồi tạo lại token.`;
    }
  } catch {
    // ignore if /me/permissions is unavailable
  }
  return null;
}

async function resolveAndVerifyFbToken(
  inputToken: string,
  preferredPageId: string,
): Promise<{
  ok: boolean;
  pageId: string;
  pageName: string;
  resolvedToken: string;
  exchangedFromUserToken: boolean;
  error?: string;
}> {
  const cleanToken = inputToken.trim();
  const targetPageId = preferredPageId.trim() || DEFAULT_FB_PAGE_ID;

  // 0) If inputToken is a User Token, /me/permissions works and lets us catch missing posting permissions immediately
  const userPermErr = await checkPagePostingPermissions(cleanToken);
  if (userPermErr) {
    return {
      ok: false,
      pageId: targetPageId,
      pageName: "",
      resolvedToken: "",
      exchangedFromUserToken: false,
      error: userPermErr,
    };
  }

  // 1) Try direct /{targetPageId}?fields=id,name,category,access_token first (works even when /me/accounts is empty!)
  try {
    const directRes = await fetch(
      `https://graph.facebook.com/${FB_GRAPH_VER}/${encodeURIComponent(targetPageId)}?fields=id,name,category,access_token`,
      { headers: { Authorization: `Bearer ${cleanToken}` } },
    );
    const directData = (await directRes.json().catch(() => ({}))) as {
      id?: string;
      name?: string;
      category?: string;
      access_token?: string;
    };
    if (directRes.ok && directData.id === targetPageId && directData.category && directData.access_token) {
      // Verify posting permissions on the RESOLVED Page token (not just the input token):
      // a User token can pass step 0 yet exchange to a Page token lacking posting rights.
      // Skip the extra API call when the resolved token is identical to the already-checked input.
      if (directData.access_token !== cleanToken) {
        const resolvedPermErr = await checkPagePostingPermissions(directData.access_token);
        if (resolvedPermErr) {
          return {
            ok: false,
            pageId: directData.id,
            pageName: directData.name || "Facebook Page",
            resolvedToken: "",
            exchangedFromUserToken: true,
            error: resolvedPermErr,
          };
        }
      }
      return {
        ok: true,
        pageId: directData.id,
        pageName: directData.name || "Facebook Page",
        resolvedToken: directData.access_token,
        exchangedFromUserToken: directData.access_token !== cleanToken,
      };
    }
  } catch {
    // Continue to /me/accounts check
  }

  // 2) Try /me/accounts: if inputToken is a User Access Token with pages_show_list, extract ONLY the exact targetPageId!
  try {
    const accRes = await fetch(
      `https://graph.facebook.com/${FB_GRAPH_VER}/me/accounts?fields=id,name,access_token`,
      { headers: { Authorization: `Bearer ${cleanToken}` } },
    );
    const accData = (await accRes.json().catch(() => ({}))) as {
      data?: Array<{ id?: string; name?: string; access_token?: string }>;
    };
    if (accRes.ok && Array.isArray(accData.data) && accData.data.length > 0) {
      const matched = accData.data.find((p) => p.id === targetPageId && p.access_token);
      if (matched?.access_token) {
        // The exchanged Page token may lack posting rights even when the input User token passed step 0.
        const resolvedPermErr = await checkPagePostingPermissions(matched.access_token);
        if (resolvedPermErr) {
          return {
            ok: false,
            pageId: matched.id || targetPageId,
            pageName: matched.name || "Facebook Page",
            resolvedToken: "",
            exchangedFromUserToken: true,
            error: resolvedPermErr,
          };
        }
        return {
          ok: true,
          pageId: matched.id || targetPageId,
          pageName: matched.name || "Facebook Page",
          resolvedToken: matched.access_token,
          exchangedFromUserToken: true,
        };
      }
      const available = accData.data
        .map((p) => `${p.name || "Page"} (ID: ${p.id})`)
        .join(", ");
      return {
        ok: false,
        pageId: targetPageId,
        pageName: "",
        resolvedToken: "",
        exchangedFromUserToken: false,
        error: `Token KHÔNG có quyền trên Page ID ${targetPageId}! Token hiện chỉ được cấp quyền cho: ${available}. Khi bấm Generate Access Token trong Graph API Explorer, hãy bấm "Chỉnh sửa quyền truy cập" (Edit Access) và tích chọn đúng Fanpage có ID ${targetPageId}!`,
      };
    }
  } catch {
    // Continue to /me check
  }

  // 3) Check /me?fields=id,name,category — for a real Page Access Token, /me MUST equal targetPageId AND have a Page category (rejects personal User Profile IDs!).
  try {
    const meRes = await fetch(
      `https://graph.facebook.com/${FB_GRAPH_VER}/me?fields=id,name,category`,
      { headers: { Authorization: `Bearer ${cleanToken}` } },
    );
    const meData = (await meRes.json().catch(() => ({}))) as {
      id?: string;
      name?: string;
      category?: string;
      error?: { message?: string; code?: number };
    };
    if (meRes.ok && meData.id) {
      if (meData.id === targetPageId && meData.category) {
        return {
          ok: true,
          pageId: meData.id,
          pageName: meData.name || "Facebook Page",
          resolvedToken: cleanToken,
          exchangedFromUserToken: false,
        };
      }
      if (!meData.category) {
        return {
          ok: false,
          pageId: targetPageId,
          pageName: "",
          resolvedToken: "",
          exchangedFromUserToken: false,
          error: `ID "${meData.id}" (${meData.name || "User"}) là TÀI KHOẢN CÁ NHÂN, KHÔNG phải Fanpage! Hãy nhập đúng Facebook Page ID (ví dụ: ${DEFAULT_FB_PAGE_ID} cho fb.com/mixhurtwolka) và dùng Page Access Token của Fanpage đó.`,
        };
      }
      return {
        ok: false,
        pageId: targetPageId,
        pageName: "",
        resolvedToken: "",
        exchangedFromUserToken: false,
        error: `Token bạn nhập thuộc về "${meData.name || meData.id}" (ID: ${meData.id}), KHÔNG khớp với Page ID mục tiêu ${targetPageId}. Để tránh đăng nhầm trang, vui lòng nhập đúng Page ID hoặc tạo lại Page Access Token cho đúng trang ${targetPageId}.`,
      };
    }
    return {
      ok: false,
      pageId: targetPageId,
      pageName: "",
      resolvedToken: cleanToken,
      exchangedFromUserToken: false,
      error: formatFbGraphError(meData.error, meRes.status),
    };
  } catch (err) {
    return {
      ok: false,
      pageId: targetPageId,
      pageName: "",
      resolvedToken: cleanToken,
      exchangedFromUserToken: false,
      error: err instanceof Error ? err.message : "Lỗi kết nối Graph API.",
    };
  }
}

app.get("/api/admin/facebook/config", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  // Đọc từ Worker Secrets (env.FB_PAGE_TOKEN / env.FB_PAGE_ID), KHÔNG đọc token thô từ D1.
  const { pageId, pageToken } = resolveFbCredentials(c.env);
  const token = pageToken.trim();
  const saved = await getFbConfigRow(c.env.DB);
  return c.json({
    pageId: pageId || saved?.page_id || DEFAULT_FB_PAGE_ID,
    pageName: saved?.page_name || "",
    hasToken: Boolean(token),
    maskedToken: maskFbToken(token),
    tokenSource: token ? "secret" : "none",
    secretManaged: true,
    updatedAt: saved?.updated_at || 0,
  });
});

app.put("/api/admin/facebook/config", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  let body: { pageId?: unknown; token?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Nieprawidłowe dane JSON." }, 400);
  }

  const existing = await getFbConfigRow(c.env.DB);
  const envCreds = resolveFbCredentials(c.env);
  const effectiveEnvToken = envCreds.pageToken.trim();
  const currentPageId = envCreds.pageId || existing?.page_id || DEFAULT_FB_PAGE_ID;
  const rawPageId =
    typeof body.pageId === "string" && body.pageId.trim()
      ? body.pageId.trim().slice(0, 64)
      : currentPageId;
  const rawToken = typeof body.token === "string" ? body.token.trim() : "";

  if (!/^\d{5,32}$/.test(rawPageId)) {
    return c.json({ error: "Facebook Page ID không hợp lệ (chỉ gồm chữ số)." }, 400);
  }

  let finalPageId = rawPageId;
  let finalPageName = existing?.page_name || "";
  let exchanged = false;

  const tokenToVerify = rawToken || (rawPageId !== currentPageId ? effectiveEnvToken : "");
  if (!tokenToVerify && rawPageId !== currentPageId) {
    return c.json(
      { error: "Đổi Facebook Page ID yêu cầu nhập Page Access Token (bắt đầu bằng EAA...) của đúng Fanpage đó để xác thực." },
      400,
    );
  }
  if (tokenToVerify) {
    if (!tokenToVerify.startsWith("EAA")) {
      return c.json(
        { error: "Facebook Token không đúng định dạng (phải bắt đầu bằng EAA..., không dùng App Secret)." },
        400,
      );
    }
    const check = await resolveAndVerifyFbToken(tokenToVerify, rawPageId);
    if (!check.ok) {
      return c.json({ error: check.error || "Không xác thực được Facebook Token." }, 400);
    }
    finalPageId = check.pageId;
    finalPageName = check.pageName;
    exchanged = check.exchangedFromUserToken;
  }

  // Không lưu raw Page Access Token vào D1 — luôn quản lý qua Worker Secret FB_PAGE_TOKEN.
  const now = Date.now();
  await ensureFbConfigTable(c.env.DB);
  await c.env.DB.prepare(
    `INSERT INTO admin_fb_config (id, page_id, page_name, page_token, updated_at)
     VALUES (1, ?, ?, '', ?)
     ON CONFLICT(id) DO UPDATE SET
       page_id = excluded.page_id,
       page_name = excluded.page_name,
       page_token = '',
       updated_at = excluded.updated_at`,
  )
    .bind(finalPageId, finalPageName, now)
    .run();

  return c.json({
    ok: true,
    pageId: finalPageId,
    pageName: finalPageName,
    hasToken: Boolean(effectiveEnvToken),
    maskedToken: maskFbToken(effectiveEnvToken),
    tokenSource: effectiveEnvToken ? "secret" : "none",
    secretManaged: true,
    ...(rawToken
      ? {
          warning:
            "Token đã được xác thực nhưng KHÔNG lưu dạng văn bản thô vào D1. Để đăng bài tự động, hãy cập nhật Worker Secret bằng `wrangler secret put FB_PAGE_TOKEN`.",
        }
      : {}),
    exchangedFromUserToken: exchanged,
    updatedAt: now,
  });
});

app.post("/api/admin/facebook/test", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  let body: { pageId?: unknown; token?: unknown } = {};
  try {
    body = (await c.req.json()) as { pageId?: unknown; token?: unknown };
  } catch {
    body = {};
  }

  const envCreds = resolveFbCredentials(c.env);
  const pageId =
    typeof body.pageId === "string" && body.pageId.trim()
      ? body.pageId.trim()
      : envCreds.pageId || DEFAULT_FB_PAGE_ID;
  const token =
    typeof body.token === "string" && body.token.trim()
      ? body.token.trim()
      : envCreds.pageToken.trim();

  if (!token) {
    return c.json({ ok: false, error: "Chưa có Facebook Token trong Worker Secrets (FB_PAGE_TOKEN)." }, 400);
  }
  if (!token.startsWith("EAA")) {
    return c.json(
      { ok: false, error: "Token sai định dạng (phải bắt đầu bằng EAA..., không dùng App Secret)." },
      400,
    );
  }

  const check = await resolveAndVerifyFbToken(token, pageId);
  if (!check.ok) {
    return c.json({ ok: false, error: check.error }, 400);
  }
  return c.json({
    ok: true,
    pageId: check.pageId,
    pageName: check.pageName,
    exchangedFromUserToken: check.exchangedFromUserToken,
  });
});

const MAX_FB_POST_PHOTOS = 50;

async function resolveFbPublishCredentials(
  c: AppContext,
  body: { pageId?: unknown; token?: unknown },
): Promise<{ ok: true; pageId: string; pageToken: string; cacheInputToken: string; requestedPageId: string } | { ok: false; error: string }> {
  // Ưu tiên token từ Worker Secrets (env.FB_PAGE_TOKEN), KHÔNG đọc D1 admin_fb_config.
  const { pageId: envPageId, pageToken: envToken } = resolveFbCredentials(c.env);
  const requestedPageId =
    typeof body.pageId === "string" && body.pageId.trim()
      ? body.pageId.trim()
      : envPageId || DEFAULT_FB_PAGE_ID;
  const savedToken = envToken.trim();
  const bodyToken = typeof body.token === "string" ? body.token.trim() : "";

  let pageId = requestedPageId;
  let pageToken = savedToken;
  let cacheInputToken = "";

  // Reuse recently verified Page Access Token to avoid 2-4 redundant Graph API calls per photo in 20-photo album uploads.
  if (pageToken) {
    const cached = await getCachedResolvedFbToken(pageToken, requestedPageId);
    if (cached) {
      return { ok: true, pageId: cached.pageId, pageToken: cached.pageToken, cacheInputToken: pageToken, requestedPageId };
    }
  } else if (bodyToken) {
    const cached = await getCachedResolvedFbToken(bodyToken, requestedPageId);
    if (cached) {
      return { ok: true, pageId: cached.pageId, pageToken: cached.pageToken, cacheInputToken: bodyToken, requestedPageId };
    }
  }

  // If no saved Page Token in Secrets (or user passed a fresh token while none saved), resolve/exchange it to a real Page Access Token!
  if (!pageToken && bodyToken) {
    const resolved = await resolveAndVerifyFbToken(bodyToken, requestedPageId);
    if (!resolved.ok) {
      return { ok: false, error: resolved.error || "Token Facebook không hợp lệ." };
    }
    pageToken = resolved.resolvedToken;
    pageId = resolved.pageId;
    cacheInputToken = bodyToken;
  } else if (pageToken) {
    // Ensure saved token is genuinely a Page Token (if an older User Token was saved before, auto-exchange it now)
    const resolved = await resolveAndVerifyFbToken(pageToken, pageId);
    if (resolved.ok) {
      pageToken = resolved.resolvedToken;
      pageId = resolved.pageId;
      cacheInputToken = savedToken;
    } else if (bodyToken) {
      const retry = await resolveAndVerifyFbToken(bodyToken, requestedPageId);
      if (!retry.ok) {
        return { ok: false, error: retry.error || resolved.error || "Token Facebook không hợp lệ." };
      }
      pageToken = retry.resolvedToken;
      pageId = retry.pageId;
      cacheInputToken = bodyToken;
    } else {
      return {
        ok: false,
        error: resolved.error || "Token Facebook đã lưu không phải Page Access Token hợp lệ.",
      };
    }
  }

  if (!pageToken) {
    return {
      ok: false,
      error: "Chưa cấu hình Facebook Page Access Token trong Quản trị hệ thống (Cấu hình API).",
    };
  }

  if (cacheInputToken) {
    await setCachedResolvedFbToken(cacheInputToken, requestedPageId, pageId, pageToken);
  }
  return { ok: true, pageId, pageToken, cacheInputToken, requestedPageId };
}

async function uploadSingleFbUnpublishedPhoto(
  pageId: string,
  pageToken: string,
  dataUrl: string,
  caption: string,
  indexLabel: number,
): Promise<
  | { ok: true; mediaFbid: string }
  | { ok: false; error: string; status?: number; code?: number; retryable?: boolean }
> {
  const parsed = parseImageDataUrl(dataUrl, indexLabel);
  if (!parsed.ok) {
    return { ok: false, error: parsed.error, status: 400, retryable: false };
  }

  const maxAttempts = 2;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const formData = new FormData();
    formData.append(
      "source",
      new Blob([parsed.bytes], { type: parsed.mime }),
      `product-${indexLabel}.${parsed.ext}`,
    );
    formData.append("published", "false");
    if (caption) {
      formData.append("caption", caption);
    }

    let upRes: Response;
    try {
      upRes = await fetch(
        `https://graph.facebook.com/${FB_GRAPH_VER}/${encodeURIComponent(pageId)}/photos`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${pageToken}` },
          body: formData,
        },
      );
    } catch (err) {
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 700));
        continue;
      }
      return {
        ok: false,
        error: err instanceof Error ? `Lỗi kết nối Graph API: ${err.message}` : "Lỗi kết nối Graph API.",
        status: 502,
        retryable: true,
      };
    }

    const rawText = await upRes.text().catch(() => "");
    let upData: { id?: string; error?: FbGraphErrorPayload } = {};
    if (rawText) {
      try {
        upData = JSON.parse(rawText) as { id?: string; error?: FbGraphErrorPayload };
      } catch {
        upData = {};
      }
    }

    if (upRes.ok && upData.id) {
      return { ok: true, mediaFbid: upData.id };
    }

    const retryable = isRetryableFbGraphFailure(upRes.status, upData.error);
    if (retryable && attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, 700));
      continue;
    }

    return {
      ok: false,
      error: formatFbGraphError(upData.error, upRes.status, rawText),
      status: upRes.status,
      code: upData.error?.code,
      retryable,
    };
  }

  return { ok: false, error: "Lỗi không xác định khi tải ảnh lên Facebook.", status: 500, retryable: true };
}

app.post("/api/admin/facebook/upload-photo", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  let body: {
    dataUrl?: unknown;
    caption?: unknown;
    index?: unknown;
    pageId?: unknown;
    token?: unknown;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Nieprawidłowe dane JSON." }, 400);
  }

  const dataUrl = typeof body.dataUrl === "string" ? body.dataUrl.trim() : "";
  if (!dataUrl.startsWith("data:image/")) {
    return c.json({ error: "Thiếu dữ liệu ảnh hợp lệ để tải lên Facebook." }, 400);
  }
  const caption = typeof body.caption === "string" ? body.caption.trim().slice(0, 2000) : "";
  const indexLabel = typeof body.index === "number" && body.index > 0 ? Math.floor(body.index) : 1;

  const creds = await resolveFbPublishCredentials(c, body);
  if (!creds.ok) {
    return c.json({ error: creds.error }, 400);
  }

  const uploaded = await uploadSingleFbUnpublishedPhoto(
    creds.pageId,
    creds.pageToken,
    dataUrl,
    caption,
    indexLabel,
  );
  if (!uploaded.ok) {
    if (uploaded.code === 190 || uploaded.status === 401) {
      await invalidateCachedFbToken(creds.cacheInputToken, creds.requestedPageId);
    }
    const respStatus =
      uploaded.status === 429 || uploaded.retryable
        ? uploaded.status && uploaded.status >= 500
          ? 502
          : 429
        : 400;
    return c.json(
      {
        error: uploaded.error,
        upstreamStatus: uploaded.status,
        retryable: Boolean(uploaded.retryable),
      },
      respStatus,
    );
  }

  return c.json({ media_fbid: uploaded.mediaFbid, pageId: creds.pageId });
});

app.post("/api/admin/facebook/publish", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  let body: {
    message?: unknown;
    images?: unknown;
    mediaFbids?: unknown;
    pageId?: unknown;
    token?: unknown;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Nieprawidłowe dane JSON." }, 400);
  }

  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message) {
    return c.json({ error: "Nội dung bài đăng không được để trống." }, 400);
  }

  const creds = await resolveFbPublishCredentials(c, body);
  if (!creds.ok) {
    return c.json({ error: creds.error }, 400);
  }
  const { pageId, pageToken } = creds;

  const preUploadedMedia: Array<{ media_fbid: string }> = Array.isArray(body.mediaFbids)
    ? body.mediaFbids
        .filter((id): id is string => typeof id === "string" && /^\d{5,40}$/.test(id.trim()))
        .slice(0, MAX_FB_POST_PHOTOS)
        .map((id) => ({ media_fbid: id.trim() }))
    : [];

  interface PublishImageItem {
    dataUrl: string;
    caption: string;
  }
  const images: PublishImageItem[] =
    preUploadedMedia.length > 0
      ? []
      : Array.isArray(body.images)
        ? body.images
            .map((v): PublishImageItem | null => {
              if (typeof v === "string" && v.startsWith("data:image/")) {
                return { dataUrl: v, caption: "" };
              }
              if (v && typeof v === "object") {
                const obj = v as { dataUrl?: unknown; caption?: unknown };
                if (typeof obj.dataUrl === "string" && obj.dataUrl.startsWith("data:image/")) {
                  return {
                    dataUrl: obj.dataUrl,
                    caption: typeof obj.caption === "string" ? obj.caption.trim().slice(0, 2000) : "",
                  };
                }
              }
              return null;
            })
            .filter((x): x is PublishImageItem => x !== null)
            .slice(0, MAX_FB_POST_PHOTOS)
        : [];

  if (preUploadedMedia.length === 0 && images.length === 0) {
    const res = await fetch(`https://graph.facebook.com/${FB_GRAPH_VER}/${encodeURIComponent(pageId)}/feed`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${pageToken}` },
      body: JSON.stringify({ message }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      id?: string;
      error?: { message?: string; code?: number };
    };
    if (!res.ok) {
      return c.json({ error: formatFbGraphError(data.error, res.status) }, 400);
    }
    return c.json({ id: data.id, pageId });
  }

  const attachedMedia: Array<{ media_fbid: string }> = [...preUploadedMedia];
  for (let i = 0; i < images.length; i++) {
    const uploaded = await uploadSingleFbUnpublishedPhoto(
      pageId,
      pageToken,
      images[i].dataUrl,
      images[i].caption,
      i + 1,
    );
    if (!uploaded.ok) {
      return c.json({ error: uploaded.error }, 400);
    }
    attachedMedia.push({ media_fbid: uploaded.mediaFbid });
  }

  const postRes = await fetch(
    `https://graph.facebook.com/${FB_GRAPH_VER}/${encodeURIComponent(pageId)}/feed`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${pageToken}` },
      body: JSON.stringify({
        message,
        attached_media: attachedMedia,
      }),
    },
  );
  const postData = (await postRes.json().catch(() => ({}))) as {
    id?: string;
    error?: { message?: string; code?: number };
  };
  if (!postRes.ok) {
    return c.json({ error: formatFbGraphError(postData.error, postRes.status) }, 400);
  }
  return c.json({ id: postData.id, pageId, mediaCount: attachedMedia.length });
});

app.post("/api/admin/facebook/comment", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  let body: {
    postId?: unknown;
    message?: unknown;
    pageId?: unknown;
    token?: unknown;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Nieprawidłowe dane JSON." }, 400);
  }

  const postId = typeof body.postId === "string" ? body.postId.trim() : "";
  if (!/^[0-9_]{5,80}$/.test(postId)) {
    return c.json({ error: "postId không hợp lệ." }, 400);
  }
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message) {
    return c.json({ error: "Nội dung bình luận đầu tiên không được để trống." }, 400);
  }

  const creds = await resolveFbPublishCredentials(c, body);
  if (!creds.ok) {
    return c.json({ error: creds.error }, 400);
  }

  const commentRes = await fetch(
    `https://graph.facebook.com/${FB_GRAPH_VER}/${encodeURIComponent(postId)}/comments`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${creds.pageToken}`,
      },
      body: JSON.stringify({ message }),
    },
  );
  const rawText = await commentRes.text().catch(() => "");
  let commentData: { id?: string; error?: FbGraphErrorPayload } = {};
  if (rawText) {
    try {
      commentData = JSON.parse(rawText) as { id?: string; error?: FbGraphErrorPayload };
    } catch {
      commentData = {};
    }
  }
  if (!commentRes.ok || !commentData.id) {
    return c.json(
      { error: formatFbGraphError(commentData.error, commentRes.status, rawText) },
      400,
    );
  }
  return c.json({ id: commentData.id, postId });
});

// Serve Enterprise B2B AI Command Center at /command-center (with tailored CSP + noindex; admin session gate inside UI + API)
const COMMAND_CENTER_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdn.tailwindcss.com https://unpkg.com https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https:; connect-src 'self' https://generativelanguage.googleapis.com https://aiplatform.googleapis.com https://graph.facebook.com https://en.wikipedia.org https://commons.wikimedia.org https://cloudflareinsights.com; worker-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; upgrade-insecure-requests";

async function serveCommandCenter(c: AppContext) {
  const assetRes = await c.env.ASSETS.fetch(new Request("https://local.assets/command-center.html"));
  if (!assetRes.ok) {
    return c.text("Command Center asset not found.", 404);
  }
  const headers = new Headers(assetRes.headers);
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "private, no-store");
  headers.set("X-Robots-Tag", "noindex, nofollow");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("X-Permitted-Cross-Domain-Policies", "none");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Content-Security-Policy", COMMAND_CENTER_CSP);
  return new Response(assetRes.body, { status: 200, headers });
}

app.get("/command-center", serveCommandCenter);
app.get("/command-center/", serveCommandCenter);
app.get("/command-center.html", serveCommandCenter);



// YYYY-MM-DD in Warsaw local time (handles CET/CEST).
function warsawDateKey(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

interface WarsawParts {
  dateKey: string;
  hour: number;
  minute: number;
}

function warsawParts(date = new Date()): WarsawParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? "00";
  const year = Number(get("year"));
  const month = Number(get("month"));
  const day = Number(get("day"));
  let hour = Number(get("hour"));
  if (hour === 24) hour = 0;
  const minute = Number(get("minute"));
  return {
    dateKey: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    hour,
    minute,
  };
}

interface ClockWindow {
  start: number;
  end: number;
}

function parseClockWindow(window: string): ClockWindow | null {
  const m = /^\s*(\d{1,2}):(\d{2})(?:\s*-\s*(\d{1,2}):(\d{2}))?\s*$/.exec(window);
  if (!m) return null;
  const start = Number(m[1]) * 60 + Number(m[2]);
  const end = m[3] ? Number(m[3]) * 60 + Number(m[4]) : start + 60;
  return { start, end: end <= start ? end + 1440 : end };
}

function isInClockWindow(hour: number, minute: number, window: string): boolean {
  const w = parseClockWindow(window);
  if (!w) return false;
  const t = hour * 60 + minute;
  return w.start <= w.end ? t >= w.start && t < w.end : t >= w.start || t < w.end;
}

type PublishPhase = 'am' | 'pm' | 'noon';

function resolvePublishPhase(settings: ToolSettingsConfig, now: Date, manual: boolean): PublishPhase | null {
  const w = warsawParts(now);
  const windows = settings.facebook.schedule_windows_cet;
  if (manual) {
    return isInClockWindow(w.hour, w.minute, windows.evening) ? 'pm' : 'am';
  }
  if (isInClockWindow(w.hour, w.minute, windows.morning)) return 'am';
  if (isInClockWindow(w.hour, w.minute, windows.noon_fallback)) return 'noon';
  if (isInClockWindow(w.hour, w.minute, windows.evening)) return 'pm';
  return null;
}

interface CronLockResult<T> {
  ran: boolean;
  result?: T;
  reason?: 'locked' | 'error';
}

let cronRunsTableEnsured = false;

async function ensureCronRunsTable(db: D1Database): Promise<void> {
  if (cronRunsTableEnsured) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS cron_runs (
        job TEXT NOT NULL,
        run_key TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        finished_at INTEGER,
        status TEXT NOT NULL,
        details TEXT,
        PRIMARY KEY (job, run_key)
      )`,
    )
    .run();
  cronRunsTableEnsured = true;
}

async function claimCronRun(db: D1Database, job: string, runKey: string, details?: string | null): Promise<boolean> {
  await ensureCronRunsTable(db);
  const res = await db
    .prepare(
      `INSERT OR IGNORE INTO cron_runs (job, run_key, started_at, status, details)
       VALUES (?, ?, ?, 'running', ?)`,
    )
    .bind(job, runKey, Date.now(), details ?? null)
    .run();
  return (res.meta?.changes ?? 0) === 1;
}

async function finishCronRun(
  db: D1Database,
  job: string,
  runKey: string,
  status: 'success' | 'failed',
  details?: string | null,
): Promise<void> {
  await db
    .prepare(
      `UPDATE cron_runs
         SET status = ?, finished_at = ?, details = COALESCE(?, details)
       WHERE job = ? AND run_key = ?`,
    )
    .bind(status, Date.now(), details ?? null, job, runKey)
    .run();
}

export async function withCronLock<T>(
  db: D1Database,
  job: string,
  runKey: string,
  fn: () => Promise<T>,
  details?: string | null,
): Promise<CronLockResult<T>> {
  await ensureCronRunsTable(db);
  const inserted = await db
    .prepare(
      `INSERT OR IGNORE INTO cron_runs (job, run_key, started_at, status, details)
       VALUES (?, ?, ?, 'running', ?)`,
    )
    .bind(job, runKey, Date.now(), details ?? null)
    .run();
  if ((inserted.meta?.changes ?? 0) !== 1) {
    return { ran: false, reason: 'locked' };
  }
  try {
    const result = await fn();
    await finishCronRun(db, job, runKey, 'success');
    return { ran: true, result };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await finishCronRun(db, job, runKey, 'failed', message.slice(0, 2000)).catch(() => {});
    throw err;
  }
}

// ============================================================================
// PUBLIC HOT HIT INTERACTION (no auth required - for shop customers)
// ============================================================================

app.post("/api/hothit/interaction", async (c) => {
  const rl = checkSlidingWindowRateLimit("hothit-interaction", getClientIp(c), 60, 60_000);
  if (!rl.allowed) {
    c.header("Retry-After", String(rl.retryAfterSeconds));
    return c.json({ error: "Zbyt wiele żądań. Spróbuj ponownie za chwilę." }, 429);
  }

  let body: { product_id?: unknown; action?: unknown; source?: unknown; meta_json?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Nieprawidłowe dane JSON." }, 400);
  }

  const productId = typeof body.product_id === "string" ? body.product_id.trim() : "";
  const action = typeof body.action === "string" ? body.action.trim() : "";
  const source = typeof body.source === "string" ? body.source.trim() : "shop";
  const metaJson = typeof body.meta_json === "string" ? body.meta_json : "{}";

  if (!productId || !action) {
    return c.json({ error: "product_id i action są wymagane." }, 400);
  }

  const validActions = new Set(["add_to_cart", "fb_post_prepare", "new_product_source"]);
  if (!validActions.has(action)) {
    return c.json({ error: "Nieprawidłowy typ akcji." }, 400);
  }

  const id = `${action}_${productId}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  const now = Date.now();

  try {
    await c.env.DB.prepare(
      `INSERT INTO product_interactions (id, product_id, action, source, meta_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
      .bind(id, productId, action, source, metaJson, now)
      .run();
  } catch (err) {
    // Silent fail - interaction tracking should not break UX
    return c.json({ ok: true, id });
  }

  return c.json({ ok: true, id });
});

// ============================================================================
// HOT HIT / BESTSELLER DAILY TRACKING API
// ============================================================================

// Record a product interaction (view, add_to_cart, fb_post_prepare, new_product_source)
app.post("/api/admin/hothit/interaction", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  let body: { product_id?: unknown; action?: unknown; source?: unknown; meta_json?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Nieprawidłowe dane JSON." }, 400);
  }

  const productId = typeof body.product_id === "string" ? body.product_id.trim() : "";
  const action = typeof body.action === "string" ? body.action.trim() : "";
  const source = typeof body.source === "string" ? body.source.trim() : "shop";
  const metaJson = typeof body.meta_json === "string" ? body.meta_json : "{}";

  if (!productId || !action) {
    return c.json({ error: "product_id i action są wymagane." }, 400);
  }

  const validActions = new Set(["add_to_cart", "fb_post_prepare", "new_product_source"]);
  if (!validActions.has(action)) {
    return c.json({ error: "Nieprawidłowy typ akcji." }, 400);
  }

  const id = `${action}_${productId}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  const now = Date.now();

  try {
    await c.env.DB.prepare(
      `INSERT INTO product_interactions (id, product_id, action, source, meta_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
      .bind(id, productId, action, source, metaJson, now)
      .run();
  } catch (err) {
    return c.json({ error: `Błąd zapisywania interakcji: ${err instanceof Error ? err.message : String(err)}` }, 500);
  }

  return c.json({ ok: true, id });
});

// Get hot-hit ranking for a specific date (default today, Warsaw time)
app.get("/api/admin/hothit/ranking", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  const dateParam = c.req.query("date"); // YYYY-MM-DD
  const today = warsawDateKey();
  const dateKey = dateParam || today;

  try {
    const rows = await c.env.DB.prepare(
      `SELECT h.product_id, p.sku, p.name, p.category, p.badge, p.pack_price, p.pack_size,
              p.image_url, h.posted_to_fb, h.score_24h, h.score_7d, h.rank_position
       FROM product_hot_hit_daily h
       LEFT JOIN products p ON p.id = h.product_id
       WHERE h.date_key = ?
       ORDER BY h.score_7d DESC, h.score_24h DESC
       LIMIT 100`,
    )
      .bind(dateKey)
      .all<{
        product_id: string;
        sku: string;
        name: string;
        category: string;
        badge: string;
        pack_price: number;
        pack_size: number;
        image_url: string;
        posted_to_fb: number;
        score_24h: number;
        score_7d: number;
        rank_position: number;
      }>();

    return c.json({ date: dateKey, products: rows.results || [] });
  } catch (err) {
    return c.json({ error: `Błąd pobierania rankingu: ${err instanceof Error ? err.message : String(err)}` }, 500);
  }
});

// Mark a product as already posted to FB today
app.post("/api/admin/hothit/mark-posted", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  let body: { product_id?: unknown; posted?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Nieprawidłowe dane JSON." }, 400);
  }

  const productId = typeof body.product_id === "string" ? body.product_id.trim() : "";
  const posted = typeof body.posted === "boolean" ? body.posted : true;

  if (!productId) {
    return c.json({ error: "product_id jest wymagany." }, 400);
  }

  const now = Date.now();
  const today = warsawDateKey();

  try {
    await c.env.DB.prepare(
      `INSERT INTO product_hot_hit_daily (product_id, date_key, posted_to_fb, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(product_id, date_key) DO UPDATE SET
         posted_to_fb = excluded.posted_to_fb,
         updated_at = excluded.updated_at`,
    )
      .bind(productId, today, posted ? 1 : 0, now)
      .run();
  } catch (err) {
    return c.json({ error: `Błąd oznaczania produktu: ${err instanceof Error ? err.message : String(err)}` }, 500);
  }

  return c.json({ ok: true, product_id: productId, posted, date: today });
});

// ============================================================================
// HOT HIT — Đa nguồn & quản lý sản phẩm hot (admin)
// ============================================================================

// POST /api/admin/hot-hit/scan-multi-source — quét đa nguồn qua skill competitor-news-monitor
app.post("/api/admin/hot-hit/scan-multi-source", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  try {
    const result = await callSkill(
      "competitor-news-monitor",
      { forceRefresh: true, targetCount: 100 },
      c.env,
      undefined as any
    );
    return c.json({ ok: result.ok, ...result.data, error: result.error });
  } catch (err) {
    return c.json({ error: `Lỗi quét đa nguồn: ${err instanceof Error ? err.message : String(err)}` }, 500);
  }
});

// GET /api/admin/hot-hit/list — lấy danh sách sản phẩm hot từ cache D1 (có bộ lọc)
app.get("/api/admin/hot-hit/list", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  const db = c.env.DB;
  const group = c.req.query("group") || "";
  const status = c.req.query("status") || "";
  const unPostedOnly = c.req.query("unPostedOnly") === "true";
  const limit = Math.min(parseInt(c.req.query("limit") || "100", 10), 500);

  try {
    let sql = `SELECT sku, name_pl, category_group, category, source, pack_size, image_url, badge, stock, score, status, fetched_at FROM hot_hit_cache WHERE 1=1`;
    const params: any[] = [];

    if (group && group !== "Tất cả") {
      sql += ` AND category_group = ?`;
      params.push(group);
    }
    if (status && status !== "Tất cả") {
      sql += ` AND status = ?`;
      params.push(status);
    }
    if (unPostedOnly) {
      sql += ` AND status = 'Chưa đăng'`;
    }

    sql += ` ORDER BY score DESC LIMIT ?`;
    params.push(limit);

    const rows = await db.prepare(sql).bind(...params).all();
    return c.json({
      ok: true,
      products: (rows.results || []).map((r: any) => ({
        sku: r.sku,
        name_pl: r.name_pl,
        category_group: r.category_group,
        category: r.category,
        source: r.source,
        pack_size: r.pack_size,
        image_url: r.image_url,
        badge: r.badge,
        stock: r.stock,
        score: r.score,
        status: r.status,
        fetched_at: r.fetched_at,
      })),
      count: (rows.results || []).length,
    });
  } catch (err) {
    return c.json({ ok: true, products: [], count: 0, note: "Chưa có cache Hot Hit." });
  }
});

// POST /api/admin/hot-hit/approve-to-catalog — đồng bộ sản phẩm hot vào D1 products (chờ nhập giá, is_published = 0)
app.post("/api/admin/hot-hit/approve-to-catalog", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  const db = c.env.DB;
  const now = Date.now();
  let body: { sku?: string; approveAll?: boolean };
  try {
    body = await c.req.json();
  } catch {
    body = {};
  }

  const insertHotHitProduct = async (p: Record<string, unknown>) => {
    const sku = String(p.sku || "").trim();
    if (!sku) return false;
    const id = `prod_${sku}`;
    const rawCat = String(p.category || "");
    const safeCategory = VALID_CATEGORIES.has(rawCat) ? rawCat : "Akcesoria";
    const safePackSize = Number(p.pack_size) > 0 ? Number(p.pack_size) : 1;
    const namePl = String(p.name_pl || sku);
    const source = String(p.source || "hot-hit");
    const desc = `[CHỜ NHẬP GIÁ] Sản phẩm hot từ ${source} — ${namePl}`;
    // Lưu pack_price = 0.01 và is_published = 0 để tuân thủ CHECK (pack_price > 0) cho tới khi admin đặt giá thật.
    await db.prepare(
      `INSERT OR IGNORE INTO products (id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, is_published, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0.01, ?, ?, ?, ?, ?, 0, 0, ?, ?)`
    ).bind(
      id,
      sku,
      safeCategory,
      namePl,
      safePackSize,
      String(p.variant || ""),
      String(p.badge || "NOWOŚĆ"),
      String(p.stock || "Dostępny"),
      String(p.image_url || ""),
      desc,
      now,
      now
    ).run();
    await db.prepare(
      `UPDATE hot_hit_cache SET status = 'Đã đăng' WHERE sku = ?`
    ).bind(sku).run();
    return true;
  };

  try {
    if (body.approveAll) {
      const rows = await db.prepare(
        `SELECT sku, name_pl, category, source, pack_size, image_url, variant, badge, stock
         FROM hot_hit_cache WHERE status = 'Chưa đăng' ORDER BY score DESC LIMIT 50`
      ).all<Record<string, unknown>>();
      const products = rows.results || [];
      let inserted = 0;
      for (const p of products) {
        if (await insertHotHitProduct(p)) inserted++;
      }
      if (inserted > 0) purgeBootstrapCache(c);
      return c.json({ ok: true, inserted, message: `Đã nạp ${inserted} sản phẩm vào kho (nháp chờ nhập giá).` });
    }

    if (!body.sku) {
      return c.json({ error: "Thiếu sku." }, 400);
    }

    const p = await db.prepare(
      "SELECT sku, name_pl, category, source, pack_size, image_url, variant, badge, stock FROM hot_hit_cache WHERE sku = ? LIMIT 1",
    ).bind(body.sku).first<Record<string, unknown>>();
    if (!p) return c.json({ error: "Không tìm thấy sản phẩm trong cache Hot Hit." }, 404);

    await insertHotHitProduct(p);
    purgeBootstrapCache(c);

    return c.json({ ok: true, sku: p.sku, message: "Đã nạp sản phẩm vào kho (nháp chờ nhập giá)." });
  } catch (err) {
    return c.json({ error: `Lỗi nạp vào kho: ${err instanceof Error ? err.message : String(err)}` }, 500);
  }
});

// POST /api/admin/hot-hit/preview-fb — soạn nội dung FB + kiểm tra an toàn trước khi đăng
app.post("/api/admin/hot-hit/preview-fb", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  try {
    const body = await c.req.json();
    const result = await callSkill(
      "b2b-wholesale-ops",
      {
        action: "generate-caption",
        productName: body.name_pl,
        category: body.category_group,
        source: body.source,
        hookIndex: body.hookIndex || 0,
      },
      c.env,
      undefined as any
    );
    return c.json({ ok: result.ok, ...result.data, error: result.error });
  } catch (err) {
    return c.json({ error: `Lỗi soạn nội dung FB: ${err instanceof Error ? err.message : String(err)}` }, 500);
  }
});

// POST /api/admin/hot-hit/post-fb — đăng bài FB với quy tắc chống shadowban (2 bước: caption → first comment sau 30-60s)
app.post("/api/admin/hot-hit/post-fb", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  const db = c.env.DB;
  const now = Date.now();
  const today = warsawDateKey();

  let body: {
    sku?: string;
    caption?: string;
    firstComment?: string;
    images?: string[];
    productName?: string;
    category?: string;
    source?: string;
    hookIndex?: number;
    lastPostedAt?: number;
  };
  try {
    body = await c.req.json();
  } catch {
    body = {};
  }

  // Kiểm tra quy tắc đăng qua skill b2b-wholesale-ops
  try {
    const canPost = await callSkill(
      "b2b-wholesale-ops",
      {
        action: "can-post",
        sku: body.sku,
        lastPostedAt: body.lastPostedAt,
        postHistory: [],
      },
      c.env,
      undefined as any
    );
    if (canPost.ok && canPost.data && !canPost.data.allowed) {
      return c.json({
        ok: false,
        status: "BLOCKED",
        reasons: canPost.data.reasons,
        message: "Không thể đăng bài — vi phạm quy tắc chống spam/shadowban.",
      }, 400);
    }
  } catch {
    // Bỏ qua nếu skill lỗi, vẫn cho phép đăng (fallback)
  }

  // Lấy token FB từ Worker Secrets (env.FB_PAGE_TOKEN), KHÔNG đọc D1.
  const { pageId, pageToken } = resolveFbCredentials(c.env);

  if (!pageToken) {
    return c.json({ ok: false, error: "Chưa cấu hình FB_PAGE_TOKEN (Worker Secret) — giữ PENDING." }, 400);
  }

  const images = body.images || [];
  const caption = body.caption || "";
  const firstComment = body.firstComment || UNIFIED_FIRST_COMMENT_FOOTER;

  // Kiểm tra an toàn trước khi đăng (pre-flight)
  try {
    const safety = await callSkill(
      "b2b-wholesale-ops",
      { action: "validate", caption, firstComment },
      c.env,
      undefined as any
    );
    if (safety.ok && safety.data && !safety.data.safe) {
      return c.json({
        ok: false,
        status: "UNSAFE",
        safetyScore: safety.data.safetyScore,
        issues: safety.data.issues,
        message: "Nội dung bài đăng không an toàn — đã bị chặn trước khi gửi lên Facebook.",
      }, 400);
    }
  } catch {
    // Fallback nếu skill lỗi
  }

  // Đăng bài (dùng autoPostFbAlbum hiện có)
  const result = await autoPostFbAlbum(c.env, pageId, pageToken, {
    caption,
    firstComment,
    images,
    productName: body.productName || "",
    productSku: body.sku || "",
    productCategory: body.category || "",
  });

  if (result.ok) {
    // Lưu vào post_history
    await db.prepare(
      `INSERT INTO post_history (id, date, sku, name_pl, category, pack_size, badge, hook_type, hook_text, status, fb_post_id, posted_at, caption_pl, first_comment_pl, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PUBLISHED', ?, ?, ?, ?, ?, ?)`
    ).bind(
      `ph_${Date.now()}`,
      today,
      body.sku || null,
      body.productName || "",
      body.category || "",
      null,
      null,
      null,
      caption,
      result.postId,
      now,
      caption,
      firstComment,
      now,
      now
    ).run();

    // Cập nhật status trong hot_hit_cache
    if (body.sku) {
      await db.prepare(`UPDATE hot_hit_cache SET status = 'Đã đăng' WHERE sku = ?`).bind(body.sku).run();
    }

    return c.json({ ok: true, postId: result.postId, status: "PUBLISHED" });
  }

  return c.json({ ok: false, error: result.error, status: "FAILED" }, 400);
});

// POST /api/admin/hot-hit/queue-bulk — đưa nhiều sản phẩm vào hàng chờ đăng FB theo lịch giãn cách
app.post("/api/admin/hot-hit/queue-bulk", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  const db = c.env.DB;
  const now = Date.now();
  let body: { skus?: string[] };
  try {
    body = await c.req.json();
  } catch {
    body = {};
  }

  const skus = body.skus || [];
  if (skus.length === 0) return c.json({ error: "Danh sách SKU trống." }, 400);

  try {
    // Tạo bảng hàng chờ nếu chưa có
    await db.prepare(
      `CREATE TABLE IF NOT EXISTS fb_post_queue (
        id TEXT PRIMARY KEY,
        sku TEXT NOT NULL,
        name_pl TEXT NOT NULL,
        category TEXT NOT NULL,
        image_url TEXT NOT NULL DEFAULT '',
        caption_pl TEXT NOT NULL DEFAULT '',
        first_comment_pl TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'QUEUED',
        scheduled_at INTEGER NOT NULL,
        posted_at INTEGER,
        fb_post_id TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`
    ).run();
    await db.prepare(`CREATE INDEX IF NOT EXISTS idx_fb_post_queue_status ON fb_post_queue(status)`).run();

    // Lấy thông tin sản phẩm từ cache
    const inserted: string[] = [];
    let baseSlot = now;
    for (let i = 0; i < skus.length; i++) {
      const sku = skus[i];
      const p = await db.prepare(
        "SELECT sku, name_pl, category_group, source, image_url FROM hot_hit_cache WHERE sku = ? LIMIT 1",
      ).bind(sku).first();
      if (!p) continue;

      const hookIndex = i % 5;
      try {
        const captionResult = await callSkill(
          "b2b-wholesale-ops",
          {
            action: "generate-caption",
            productName: p.name_pl,
            category: p.category_group,
            source: p.source,
            hookIndex,
          },
          c.env,
          undefined as any
        );
        const caption = captionResult.ok && captionResult.data ? captionResult.data.caption : p.name_pl;
        const firstComment = captionResult.ok && captionResult.data ? captionResult.data.firstComment : "";

        // Mỗi bài cách nhau ít nhất 3.5 giờ + jitter 3-4 phút
        const jitterMs = 3 * 60 * 1000 + Math.floor(Math.random() * 60 * 1000);
        const scheduledAt = baseSlot + i * (3.5 * 60 * 60 * 1000) + jitterMs;

        await db.prepare(
          `INSERT INTO fb_post_queue (id, sku, name_pl, category, image_url, caption_pl, first_comment_pl, status, scheduled_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'QUEUED', ?, ?, ?)`
        ).bind(
          `queue_${sku}_${Date.now()}_${i}`,
          p.sku,
          p.name_pl,
          p.category_group,
          p.image_url || "",
          caption,
          firstComment,
          scheduledAt,
          now,
          now
        ).run();
        inserted.push(String(p.sku));
      } catch {
        // Bỏ qua sản phẩm này nếu lỗi skill
      }
    }

    return c.json({ ok: true, queued: inserted.length, skus: inserted });
  } catch (err) {
    return c.json({ error: `Lỗi tạo hàng chờ: ${err instanceof Error ? err.message : String(err)}` }, 500);
  }
});

// ============================================================================

// Recompute hot-hit scores for a date (24h and 7d windows)
app.post("/api/admin/hothit/update", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  let body: { date?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Nieprawidłowe dane JSON." }, 400);
  }

  const now = Date.now();
  const today = warsawDateKey();
  const dateKey = typeof body.date === "string" ? body.date.trim() : today;

  // Weight constants
  const W_VIEW = 1;
  const W_ADD_CART = 5;
  const W_FB_POST = 10;
  const W_NEW_SOURCE = 3;

  try {
    // Count interactions per product in last 24h and 7d
    const ms24h = 24 * 60 * 60 * 1000;
    const ms7d = 7 * 24 * 60 * 60 * 1000;
    const nowTs = Date.now();
    const cutoff24h = nowTs - ms24h;
    const cutoff7d = nowTs - ms7d;

    const interactionRows = await c.env.DB.prepare(
      `SELECT product_id, action, COUNT(*) as cnt, SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) as cnt_24h, MAX(created_at) as last_ts
       FROM product_interactions
       WHERE created_at >= ?
       GROUP BY product_id, action
       LIMIT 10000`,
    )
      .bind(cutoff24h, cutoff7d)
      .all<{ product_id: string; action: string; cnt: number; cnt_24h: number; last_ts: number }>();

    // Aggregate scores per product
    const scores = new Map<string, { score24h: number; score7d: number; lastTs: number }>();
    for (const r of interactionRows.results || []) {
      let w = 0;
      if (r.action === "view") w = W_VIEW;
      else if (r.action === "add_to_cart") w = W_ADD_CART;
      else if (r.action === "fb_post_prepare") w = W_FB_POST;
      else if (r.action === "new_product_source") w = W_NEW_SOURCE;

      const existing = scores.get(r.product_id) || { score24h: 0, score7d: 0, lastTs: 0 };
      existing.score7d += w * r.cnt;
      existing.lastTs = Math.max(existing.lastTs, r.last_ts);
      existing.score24h += w * r.cnt_24h;
      scores.set(r.product_id, existing);
    }

    // Build ranked list sorted by 7d desc, then 24h desc
    const ranked = Array.from(scores.entries())
      .map(([productId, s]) => ({ productId, ...s }))
      .sort((a, b) => b.score7d - a.score7d || b.score24h - a.score24h || b.lastTs - a.lastTs);

    // Upsert daily records in bounded safeBatch chunks (preserves existing posted_to_fb flag atomically)
    const rankedStmts = ranked.map((item, i) =>
      c.env.DB.prepare(
        `INSERT INTO product_hot_hit_daily (product_id, date_key, posted_to_fb, score_24h, score_7d, rank_position, updated_at)
         VALUES (?, ?, 0, ?, ?, ?, ?)
         ON CONFLICT(product_id, date_key) DO UPDATE SET
           score_24h = excluded.score_24h,
           score_7d = excluded.score_7d,
           rank_position = excluded.rank_position,
           updated_at = excluded.updated_at`,
      ).bind(item.productId, dateKey, item.score24h, item.score7d, i + 1, now),
    );
    await safeBatch(c.env.DB, rankedStmts);

    // Also insert zero-score rows for products that have badge BESTSELLER/HIT SEZONU but no interactions today
    const badgeRows = await c.env.DB.prepare(
      `SELECT id FROM products WHERE badge IN ('BESTSELLER', 'HIT SEZONU') LIMIT 2000`,
    ).all<{ id: string }>();

    const badgeStmts = (badgeRows.results || []).map((r) =>
      c.env.DB.prepare(
        `INSERT OR IGNORE INTO product_hot_hit_daily (product_id, date_key, posted_to_fb, score_24h, score_7d, rank_position, updated_at)
         VALUES (?, ?, 0, 0, 0, 0, ?)`,
      ).bind(r.id, dateKey, now),
    );
    await safeBatch(c.env.DB, badgeStmts);

    return c.json({
      ok: true,
      date: dateKey,
      computed: ranked.length,
      message: "Zaktualizowano wyniki Hot Hit.",
    });
  } catch (err) {
    return c.json({ error: `Błąd aktualizacji Hot Hit: ${err instanceof Error ? err.message : String(err)}` }, 500);
  }
});

// Get manual hot-hit source links
app.get("/api/admin/hothit/sources", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  try {
    const rows = await c.env.DB.prepare(
      `SELECT id, title, url, source_type, notes, created_at, updated_at
       FROM hothit_source_links
       ORDER BY created_at DESC
       LIMIT 500`,
    ).all<{ id: string; title: string; url: string; source_type: string; notes: string; created_at: number; updated_at: number }>();

    return c.json({ sources: rows.results || [] });
  } catch (err) {
    return c.json({ error: `Błąd pobierania źródeł: ${err instanceof Error ? err.message : String(err)}` }, 500);
  }
});

// Add a manual hot-hit source link
app.post("/api/admin/hothit/sources", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  let body: { title?: unknown; url?: unknown; source_type?: unknown; notes?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Nieprawidłowe dane JSON." }, 400);
  }

  const title = typeof body.title === "string" ? body.title.trim() : "";
  const url = typeof body.url === "string" ? body.url.trim() : "";
  const sourceType = typeof body.source_type === "string" ? body.source_type.trim() : "manual";
  const notes = typeof body.notes === "string" ? body.notes.trim() : "";

  if (!title || !url) {
    return c.json({ error: "title i url są wymagane." }, 400);
  }

  const id = `link_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  const now = Date.now();

  try {
    await c.env.DB.prepare(
      `INSERT INTO hothit_source_links (id, title, url, source_type, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(id, title, url, sourceType, notes, now, now)
      .run();
  } catch (err) {
    return c.json({ error: `Błąd dodawania źródła: ${err instanceof Error ? err.message : String(err)}` }, 500);
  }

  return c.json({ ok: true, id });
});

// ============================================================================
// PRODUCTION 24/7 AUTO-SYNC & AUTO-POST (Cloudflare Workers + D1)
// ============================================================================

interface SyncQueueRow {
  id: string;
  sku: string;
  category: string;
  name_pl: string;
  pack_size: number;
  badge: string;
  stock: string;
  image_url: string;
  image_urls_json: string;
  description: string;
  source: string;
  status: string;
  created_at: number;
  updated_at: number;
}

interface PostHistoryRow {
  id: string;
  date: string;
  sku: string | null;
  name_pl: string;
  category: string;
  pack_size: string | null;
  badge: string | null;
  hook_type: string | null;
  hook_text: string | null;
  status: string;
  fb_post_id: string | null;
  fb_post_url: string | null;
  posted_at: number | null;
  image_file: string | null;
  caption_pl: string | null;
  first_comment_pl: string | null;
  created_at: number;
  updated_at: number;
}

interface DailyProposalRow {
  id: string;
  sku: string;
  name_pl: string;
  category: string;
  pack_size: string | null;
  badge: string;
  trend_score: number;
  hook_type: string;
  hook_pl: string;
  caption_pl: string;
  first_comment_pl: string;
  images_json: string;
  suggested_slot_cet: string;
  seo_score: number;
  status: string;
  fb_post_id: string | null;
  created_at: number;
  updated_at: number;
}

interface ApiConfigRow {
  id: number;
  fb_page_id: string;
  fb_page_token: string;
  fb_page_name: string;
  updated_at: number;
}

async function getApiConfig(db: D1Database): Promise<ApiConfigRow | null> {
  try {
    return await db
      .prepare("SELECT id, fb_page_id, fb_page_token, fb_page_name, updated_at FROM api_config WHERE id = 1")
      .first<ApiConfigRow>();
  } catch {
    return null;
  }
}

// 5-day cycle key: floor((days since epoch) / 5)
function cycle5Key(date = new Date()): string {
  const d = warsawDateKey(date);
  const ms = Date.parse(d + "T00:00:00+01:00");
  const cycle = Math.floor(ms / (5 * 24 * 60 * 60 * 1000));
  return `cycle5-${cycle}`;
}

async function emitCronFailure(
  env: AppEnv,
  job: string,
  err: unknown,
  severity: 'warn' | 'critical' = 'critical',
): Promise<void> {
  try {
    await emitAdminAlert(env.DB, {
      alertType: 'OPS_FAILURE',
      severity,
      sourceCode: 'cron',
      refId: `${job}:${warsawDateKey()}`,
      title: `Cron job ${job} failed`,
      payload: {
        job,
        error: err instanceof Error ? err.message : String(err),
        at: new Date().toISOString(),
      },
    });
  } catch (alertErr) {
    console.error(`[Cron ${job}] failed to emit alert:`, alertErr);
  }
}

async function checkD1UsageAndAlert(
  env: AppEnv,
  settings: ToolSettingsConfig,
  dateKey: string,
): Promise<void> {
  try {
    const pageCountRes = await env.DB.prepare("PRAGMA page_count").all<{ page_count: number }>();
    const pageSizeRes = await env.DB.prepare("PRAGMA page_size").all<{ page_size: number }>();
    const pageCount = Number(pageCountRes.results?.[0]?.page_count ?? 0);
    const pageSize = Number(pageSizeRes.results?.[0]?.page_size ?? 0);
    if (!pageCount || !pageSize) return;

    const usedBytes = pageCount * pageSize;
    const limitBytes = 500 * 1024 * 1024;
    const pct = (usedBytes / limitBytes) * 100;
    if (pct >= settings.alerts.d1_usage_warn_pct) {
      await emitAdminAlert(env.DB, {
        alertType: 'OPS_FAILURE',
        severity: 'warn',
        sourceCode: 'd1-maintenance',
        refId: `d1-quota-${dateKey}`,
        title: 'D1 gần chạm ngưỡng Free Tier 500MB',
        payload: {
          used_mb: Math.round(usedBytes / 1024 / 1024),
          pct: Math.round(pct * 10) / 10,
          limit_mb: 500,
        },
      });
    }
  } catch (err) {
    console.warn('[Maintenance] D1 usage check skipped:', err instanceof Error ? err.message : String(err));
  }
}

export async function runMaintenance(env: AppEnv, settings: ToolSettingsConfig): Promise<void> {
  const db = env.DB;
  const now = Date.now();
  const dateKey = warsawDateKey(new Date(now));

  await cleanupOldAlerts(db, settings.alerts.alerts_retention_days);

  const cleanupReport = await cleanupExpiredData(db, {
    nowMs: now,
    auditRetentionDays: settings.alerts.audit_retention_days,
  });
  if (cleanupReport.totalDeleted > 0) {
    console.log(
      JSON.stringify({
        event: "d1_maintenance_cleanup",
        totalDeleted: cleanupReport.totalDeleted,
        byTable: cleanupReport.byTable,
      }),
    );
  }

  try {
    const r2Drain = await drainMediaCleanupQueue(env, { nowMs: now });
    if (r2Drain.deletedFromR2 > 0 || r2Drain.rescheduled > 0) {
      console.log(JSON.stringify({ event: "r2_orphan_drain", ...r2Drain }));
    }
  } catch (err) {
    console.warn('[Maintenance] R2 media cleanup skipped:', err instanceof Error ? err.message : String(err));
  }

  try {
    await db.prepare("PRAGMA optimize").run();
  } catch (err) {
    console.warn('[Maintenance] PRAGMA optimize skipped:', err instanceof Error ? err.message : String(err));
  }

  await checkD1UsageAndAlert(env, settings, dateKey);
}

// ---------------------------------------------------------------------------
// Hourly autopilot: 48h stale archive + delayed-comment outbox + heartbeat
// ---------------------------------------------------------------------------

const STALE_HIDE_HOURS = 48;

async function hideStaleProducts(db: D1Database, now: number): Promise<number> {
  const cutoff = now - STALE_HIDE_HOURS * 3600_000;
  const res = await db
    .prepare(
      `UPDATE products
          SET is_archived = 1, updated_at = ?
        WHERE is_archived = 0
          AND last_synced_at IS NOT NULL
          AND last_synced_at < ?`,
    )
    .bind(now, cutoff)
    .run();
  const changed = res.meta?.changes ?? 0;
  if (changed > 0) {
    await purgeEdgeCatalogCaches();
  }
  return changed;
}

interface DelayedCommentRow {
  id: string;
  fb_post_id: string;
  comment_text: string;
  attempts: number;
}

async function drainFbDelayedComments(
  env: AppEnv,
  pageToken: string,
  now: number,
): Promise<{ posted: number; failed: number }> {
  const db = env.DB;
  const res = await db
    .prepare(
      `SELECT id, fb_post_id, comment_text, attempts
         FROM fb_delayed_comments
        WHERE status = 'pending'
          AND publish_after_at IS NOT NULL
          AND publish_after_at <= ?
        ORDER BY publish_after_at ASC
        LIMIT 20`,
    )
    .bind(now)
    .all<DelayedCommentRow>();

  let posted = 0;
  let failed = 0;
  for (const row of res.results || []) {
    const ok = await postFbFirstComment(pageToken, row.fb_post_id, row.comment_text);
    const attempts = Number(row.attempts) + 1;
    if (ok) {
      await db
        .prepare(
          `UPDATE fb_delayed_comments
              SET status = 'posted', posted_at = ?, attempts = ?, last_error = NULL
            WHERE id = ?`,
        )
        .bind(now, attempts, row.id)
        .run();
      await db
        .prepare(
          `UPDATE fb_post_queue SET status = 'POSTED', updated_at = ?
            WHERE fb_post_id = ? AND status = 'WAIT_COMMENT'`,
        )
        .bind(now, row.fb_post_id)
        .run();
      posted += 1;
    } else {
      const nextAt = now + Math.min(30, attempts) * 60_000;
      await db
        .prepare(
          `UPDATE fb_delayed_comments
              SET attempts = ?, last_error = ?, publish_after_at = ?,
                  status = CASE WHEN ? >= 5 THEN 'failed' ELSE 'pending' END
            WHERE id = ?`,
        )
        .bind(attempts, "Graph API comment failed", nextAt, attempts, row.id)
        .run();
      failed += 1;
    }
  }
  return { posted, failed };
}

async function writeSystemHeartbeat(
  env: AppEnv,
  jobs: Record<string, string>,
  metrics: Record<string, unknown>,
): Promise<void> {
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO system_heartbeat (id, status, last_seen, jobs_json, metrics_json)
     VALUES (1, 'ok', ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       status = 'ok',
       last_seen = excluded.last_seen,
       jobs_json = excluded.jobs_json,
       metrics_json = excluded.metrics_json`,
  )
    .bind(now, JSON.stringify(jobs), JSON.stringify(metrics))
    .run();
}

async function runHourlyAutopilot(env: AppEnv, settings?: ToolSettingsConfig): Promise<void> {
  const now = Date.now();
  const jobs: Record<string, string> = {};
  const metrics: Record<string, unknown> = {};
  let hasError = false;

  try {
    metrics.stale_hidden = await hideStaleProducts(env.DB, now);
    jobs.stale_hide = "ok";
  } catch (err) {
    hasError = true;
    jobs.stale_hide = "error";
    metrics.stale_hide_error = err instanceof Error ? err.message : String(err);
  }

  const { pageToken } = resolveFbCredentials(env);
  if (pageToken) {
    try {
      const result = await drainFbDelayedComments(env, pageToken, now);
      jobs.delayed_comments = "ok";
      metrics.delayed_comments_posted = result.posted;
      metrics.delayed_comments_failed = result.failed;
    } catch (err) {
      hasError = true;
      jobs.delayed_comments = "error";
      metrics.delayed_comments_error = err instanceof Error ? err.message : String(err);
    }
  } else {
    jobs.delayed_comments = "skipped_no_page_token";
  }

  try {
    const fb = await env.DB.prepare("SELECT autopilot_enabled FROM admin_fb_config WHERE id = 1")
      .first<{ autopilot_enabled: number }>();
    metrics.autopilot_enabled = Number(fb?.autopilot_enabled ?? 1);
  } catch {
    metrics.autopilot_enabled = null;
  }

  try {
    const failedRow = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM cron_runs WHERE status = 'failed' AND started_at >= ?",
    )
      .bind(now - 6 * 3600_000)
      .first<{ n: number }>();
    metrics.failed_cron_6h = Number(failedRow?.n ?? 0);
  } catch {
    metrics.failed_cron_6h = null;
  }

  try {
    await writeSystemHeartbeat(env, jobs, metrics);
  } catch (err) {
    console.warn("[Autopilot] heartbeat write failed:", err);
  }

  if (hasError) {
    await emitCronFailure(
      env,
      "autopilot_hourly",
      new Error("one or more hourly autopilot jobs failed"),
      "warn",
    ).catch(() => undefined);
  }
}

export async function dispatchGitHubFbAutopilot(
  env: AppEnv,
  meta: { dateKey: string; phase: PublishPhase },
): Promise<{ ok: true; repo: string; workflow: string; phase: PublishPhase }> {
  const token = String(env.GITHUB_DISPATCH_TOKEN || "").trim();
  if (!token) {
    throw new Error("GITHUB_DISPATCH_TOKEN secret is not configured");
  }
  const repo = String(env.GITHUB_REPO || "duongnguyentungg55-lang/mixhurt").trim();
  const workflow = "fb-autopilot.yml";
  const url = `https://api.github.com/repos/${repo}/actions/workflows/${workflow}/dispatches`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "MixHurtWolka-Worker-Cron/1.0",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      ref: "main",
      inputs: {
        dry_run: "false",
        init_page: "false",
      },
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `GitHub workflow_dispatch failed (${res.status}) for ${meta.dateKey}:${meta.phase}: ${errText.slice(0, 200)}`,
    );
  }
  return { ok: true, repo, workflow, phase: meta.phase };
}

// ---- Cron handler: Warsaw-hour scan, windowed publish/dispatch, hourly maintenance + autopilot ----
export async function scheduled(controller: ScheduledController, env: AppEnv, ctx: ExecutionContext): Promise<void> {
  const cron = controller?.cron || "";
  const now =
    typeof controller?.scheduledTime === "number" && controller.scheduledTime > 0
      ? new Date(controller.scheduledTime)
      : new Date();
  const warsaw = warsawParts(now);

  ctx.waitUntil((async () => {
    const settings = await loadToolSettings(env.DB);

    if (cron === "0 3 * * *") {
      try {
        await withCronLock(env.DB, 'maintenance', `maintenance:${warsaw.dateKey}`, async () =>
          runMaintenance(env, settings),
        );
      } catch (err) {
        await emitCronFailure(env, 'maintenance', err, 'critical');
      }
      try {
        await drainMediaCleanupQueue(env, { nowMs: now.getTime() });
      } catch (err) {
        await emitCronFailure(env, 'media_cleanup_queue', err, 'warn');
      }
      return;
    }

    if (cron === "0 * * * *") {
      // Stagger heavy Free Tier cron jobs by Warsaw hour so 06:00 scan runs alone (<10ms CPU).
      if (warsaw.hour === 3) {
        try {
          await withCronLock(env.DB, 'maintenance', `maintenance:${warsaw.dateKey}`, async () =>
            runMaintenance(env, settings),
          );
        } catch (err) {
          await emitCronFailure(env, 'maintenance', err, 'critical');
        }
      }

      try {
        await withCronLock(env.DB, 'autopilot_hourly', `hourly:${warsaw.dateKey}:${warsaw.hour}`, async () =>
          runHourlyAutopilot(env, settings),
        );
      } catch (err) {
        await emitCronFailure(env, 'autopilot_hourly', err, 'warn');
      }

      try {
        await flushPushOutbox(env, 25);
      } catch (err) {
        await emitCronFailure(env, 'ios_push_outbox', err, 'warn');
      }

      if (warsaw.hour === 4) {
        try {
          await pruneIosIdempotency(env);
        } catch (err) {
          await emitCronFailure(env, 'ios_idempotency_prune', err, 'warn');
        }
      }
    }

    if ((warsaw.hour === 6 || warsaw.hour === 13) && cron === "0 * * * *") {
      try {
        await withCronLock(env.DB, "indexnow_ping", `indexnow:${warsaw.dateKey}:${warsaw.hour}`, async () => {
          const urls = await collectLatestSeoUrls(env.DB, 100);
          return pingIndexNow(env, urls, `cron_${warsaw.hour}h_cet`);
        });
      } catch (err) {
        await emitCronFailure(env, "indexnow_ping", err, "warn");
      }
    }

    if (warsaw.hour === 6 && settings.scraper.enabled) {
      try {
        await withCronLock(env.DB, 'scan', `scan:${warsaw.dateKey}`, async () =>
          scanAndSyncProducts(env, ctx, settings),
        );
      } catch (err) {
        await emitCronFailure(env, 'scan', err, 'critical');
      }
    }

    const morning = isInClockWindow(warsaw.hour, warsaw.minute, settings.facebook.schedule_windows_cet.morning);
    const evening = isInClockWindow(warsaw.hour, warsaw.minute, settings.facebook.schedule_windows_cet.evening);
    if ((morning || evening) && settings.facebook.auto_post_enabled) {
      const phase: PublishPhase = morning ? 'am' : 'pm';
      if (settings.facebook.worker_cron_publish_enabled) {
        try {
          await withCronLock(env.DB, 'publish', `publish:${warsaw.dateKey}:${phase}`, async () =>
            publishScheduledPosts(env, ctx, settings, { phase, auto: true }),
          );
        } catch (err) {
          await emitCronFailure(env, 'publish', err, 'critical');
        }
      } else {
        try {
          await withCronLock(env.DB, 'fb_dispatch', `fb_dispatch:${warsaw.dateKey}:${phase}`, async () =>
            dispatchGitHubFbAutopilot(env, { dateKey: warsaw.dateKey, phase }),
          );
        } catch (err) {
          await emitCronFailure(env, 'fb_dispatch', err, 'critical');
        }
      }
    }

    // Skills run only on the hourly cron, skipping 06:00 Warsaw so scanAndSyncProducts runs alone.
    if (cron === "0 * * * *" && warsaw.hour !== 6) {
      try {
        await runScheduledSkills({ cron }, env, ctx, settings);
      } catch (err) {
        await emitCronFailure(env, 'skills', err, 'warn');
      }
    }
  })());
}

// ============================================================================
// Hot Hit -> daily_proposals (internal queue, no prices, no internal fields)
// ============================================================================

interface HotHitCacheRow {
  sku: string;
  name_pl: string;
  category_group?: string;
  category?: string;
  pack_size?: number | string | null;
  image_url?: string;
  badge?: string;
  score?: number | string | null;
  status?: string;
}

interface DailyProposalDraft {
  id: string;
  sku: string;
  name_pl: string;
  category: string;
  pack_size: string;
  badge: string;
  trend_score: number;
  hook_type: string;
  hook_pl: string;
  caption_pl: string;
  first_comment_pl: string;
  images_json: string;
  suggested_slot_cet: string;
  seo_score: number;
  status: "PROPOSED";
  created_at: number;
  updated_at: number;
}

const HOT_HOOKS = [
  "Sprawdź, co wraca w ofercie —",
  "Ten hit schodzi z magazynu —",
  "Nowość w Wólce Kosowskiej —",
  "Polecane do zapakowania —",
] as const;

const FIRST_COMMENT_FOOTER = UNIFIED_FIRST_COMMENT_FOOTER;

const PROPOSAL_BLOCKED_DOMAINS = [
  "ikonka.eu",
  "hurtowniawolka.com",
  "wolka-centrum.eu",
  "wolka24.com",
  "wolkahurt.pl",
  "wolkahurtownia.pl",
  "wukonghurtownia.pl",
  "ehurtwolka.pl",
  "centrumhurt.pl",
  "gdonline.pl",
  "e24wolka.eu",
  "asg3hurt.com",
  "hurtowniazabawek.pl",
  "hurtowniaprzemyslowa.pl",
  "wolkacentrum.eu",
  "media.wukonghurtownia.pl",
] as const;

const PROPOSAL_NAV_STOPWORDS = new Set([
  "nowości",
  "bestsellery",
  "sprzedaż hurtowa",
  "hurtownia",
  "kontakt",
  "o nas",
  "regulamin",
  "polityka prywatności",
  "dostawa",
  "zwroty",
  "produkty",
  "kategorie",
  "sklep",
  "promocje",
]);

const PROPOSAL_BLOCKED_DOMAIN_RE = new RegExp(
  PROPOSAL_BLOCKED_DOMAINS.map((domain) => domain.replace(/\./g, "\\.")).join("|"),
  "gi",
);

const SYNTHETIC_PROPOSAL_SKU_RE = /-\d{12,}-\d+$/;

function isJunkProposalImage(value: unknown): boolean {
  const raw = String(value ?? "").trim();
  if (!raw) return true;
  const lower = raw.toLowerCase();
  if (lower.includes("unsplash.com")) return true;
  if (
    lower.includes("polish.png") ||
    lower.includes("nobckgr") ||
    lower.includes("placeholder") ||
    lower.includes("no-image") ||
    lower.includes("/logo") ||
    lower.includes("/icon") ||
    lower.includes("/flag") ||
    lower.includes("avatar")
  ) {
    return true;
  }

  const absolute = /^https:\/\//i.test(raw);
  const relative = /^\/(?:api\/media\/|pimg\/)/i.test(raw);
  if (!absolute && !relative) return true;

  if (absolute) {
    try {
      const host = new URL(raw).hostname.toLowerCase();
      if (PROPOSAL_BLOCKED_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`))) {
        return true;
      }
    } catch {
      return true;
    }
  }
  return false;
}

function isJunkProposalName(value: unknown): boolean {
  const name = String(value ?? "").trim();
  if (name.length < 12) return true;
  if (/<[^>]*>/.test(name)) return true;
  if (/&(?:lt|gt|amp|#\d+);/i.test(name)) return true;
  return PROPOSAL_NAV_STOPWORDS.has(name.toLowerCase());
}

function isSyntheticProposalSku(sku: string): boolean {
  return SYNTHETIC_PROPOSAL_SKU_RE.test(sku);
}

function cleanProposalText(value: unknown, fallback: string): string {
  let text = String(value ?? "").trim();
  if (!text) return fallback;
  text = text.replace(/https?:\/\/\S+/gi, " ");
  text = text.replace(/\bwww\.[^\s]+/gi, " ");
  text = text.replace(/unsplash\.com/gi, " ");
  text = text.replace(/\b\d+[.,]?\d*\s*(?:zł|pln|netto|brutto|vat)(?!\w)/gi, " ");
  text = text.replace(/\b(?:cena|rabat|promocja)\b/gi, " ");
  text = text.replace(/\b(?:zł|pln|netto|brutto|vat)\b/gi, " ");
  text = text.replace(/\b(?:supplier_unit_netto|hala|boks|stoisko)\b/gi, " ");
  text = text.replace(PROPOSAL_BLOCKED_DOMAIN_RE, " ");
  return text.replace(/\s{2,}/g, " ").trim() || fallback;
}

function cleanProposalCaption(value: unknown): string {
  let text = String(value ?? "").trim();
  text = text.replace(/https?:\/\/\S+/gi, " ");
  text = text.replace(/\bwww\.[^\s]+/gi, " ");
  text = text.replace(/unsplash\.com/gi, " ");
  text = text.replace(/\b\d+[.,]?\d*\s*(?:zł|pln|netto|brutto|vat)(?!\w)/gi, " ");
  text = text.replace(/\b(?:cena|rabat|promocja)\b/gi, " ");
  text = text.replace(/\b(?:zł|pln|netto|brutto|vat)\b/gi, " ");
  text = text.replace(/\b(?:supplier_unit_netto|hala|boks|stoisko)\b/gi, " ");
  text = text.replace(PROPOSAL_BLOCKED_DOMAIN_RE, " ");
  return text.replace(/\s{2,}/g, " ").trim();
}

export function buildHotHitProposals(
  rows: HotHitCacheRow[],
  existingProposalSkus: Iterable<string>,
  limit = 50,
  slotCet = "07:30-08:30",
  now = Date.now(),
): DailyProposalDraft[] {
  const existing = new Set(
    Array.from(existingProposalSkus, (sku) => String(sku ?? "").trim().toUpperCase()),
  );
  const selected = new Map<string, HotHitCacheRow>();

  for (const row of rows) {
    if (String(row.status ?? "").trim() !== "Chưa đăng") continue;
    const sku = String(row.sku ?? "").trim().toUpperCase();
    if (!sku || existing.has(sku) || selected.has(sku)) continue;
    if (isSyntheticProposalSku(sku)) continue;
    if (isJunkProposalName(row.name_pl)) continue;
    if (isJunkProposalImage(row.image_url)) continue;
    selected.set(sku, row);
  }

  const sorted = Array.from(selected.entries()).sort((a, b) => {
    const aScore = Number(a[1].score ?? 0);
    const bScore = Number(b[1].score ?? 0);
    return (Number.isFinite(bScore) ? bScore : 0) - (Number.isFinite(aScore) ? aScore : 0);
  });

  const sortedWithCategories = sorted.map(([sku, row]) => ({
    sku,
    row,
    category: cleanProposalText(row.category || row.category_group, "Akcesoria"),
  }));

  const grouped = new Map<string, typeof sortedWithCategories>();
  for (const item of sortedWithCategories) {
    const bucket = grouped.get(item.category);
    if (bucket) bucket.push(item);
    else grouped.set(item.category, [item]);
  }

  const ordered: typeof sortedWithCategories = [];
  const maxRound =
    grouped.size === 0 ? 0 : Math.max(...Array.from(grouped.values()).map((bucket) => bucket.length));
  for (let round = 0; round < maxRound; round += 1) {
    for (const bucket of grouped.values()) {
      const item = bucket[round];
      if (item) ordered.push(item);
    }
  }

  return ordered.slice(0, Math.max(0, Math.trunc(limit))).map(({ sku, row, category }, index) => {
    const name = cleanProposalText(row.name_pl, sku);
    const rawScore = Number(row.score ?? 0);
    const score = Number.isFinite(rawScore) ? Math.max(0, Math.min(100, rawScore)) : 0;
    const hook = HOT_HOOKS[index % HOT_HOOKS.length];
    const imageUrl = String(row.image_url ?? "").trim();
    const packSize = String(row.pack_size ?? 5).trim() || "5";
    const caption = cleanProposalCaption(
      `${hook} ${name}. ${category}. Zapytaj o warunki hurtowe i dostępność — wysyłka PL/EU.`,
    );

    return {
      id: `dp_hot_${sku}`,
      sku,
      name_pl: name,
      category,
      pack_size: packSize,
      badge: cleanProposalText(row.badge, "NOWOŚĆ") || "NOWOŚĆ",
      trend_score: score,
      hook_type: "B",
      hook_pl: hook,
      caption_pl: caption,
      first_comment_pl: FIRST_COMMENT_FOOTER,
      images_json: JSON.stringify(imageUrl ? [imageUrl] : []),
      suggested_slot_cet: slotCet,
      seo_score: score,
      status: "PROPOSED",
      created_at: now,
      updated_at: now,
    };
  });
}

// ---- Quét wolka-centrum.eu & đẩy sản phẩm mới vào sync_queue (D1, single source of truth) ----
async function scanAndSyncProducts(
  env: AppEnv,
  _ctx: ExecutionContext,
  settings?: ToolSettingsConfig,
  options?: { manual?: boolean },
): Promise<void> {
  const db = env.DB;
  if (!options?.manual && settings && !settings.scraper.enabled) {
    console.log('[Cron] Scraper disabled by tool_settings — skip scan.');
    return;
  }
  const now = Date.now();

  // SKU hiện có trong D1 products (single source of truth, không dùng local JSON)
  const existing = await db.prepare("SELECT sku FROM products LIMIT 20000").all<{ sku: string }>();
  const existingSkus = new Set((existing.results || []).map((r) => r.sku));

  let scraped: Array<{
    sku: string;
    category: string;
    name_pl: string;
    pack_size: number;
    image_url: string;
    image_urls: string[];
    description: string;
  }> = [];

  try {
    const res = await fetch("https://wolka-centrum.eu/nowosci.html", {
      headers: { "User-Agent": "MixHurtWolka-Bot/1.0" },
    });
    if (res.ok) {
      const html = await res.text();
      const productMatches = html.matchAll(
        /<article[^>]*class="[^"]*product[^"]*"[^>]*>(.*?)<\/article>/gs
      );
      for (const match of productMatches) {
        const block = match[1];
        const skuMatch = block.match(/data-sku="([^"]+)"/);
        const nameMatch = block.match(/<h[23][^>]*>(.*?)<\/h[23]>/);
        const sku = skuMatch ? skuMatch[1] : `WC-${now}-${Math.random().toString(36).slice(2, 6)}`;
        if (!existingSkus.has(sku)) {
          scraped.push({
            sku,
            category: "Akcesoria",
            name_pl: nameMatch ? nameMatch[1].replace(/<[^>]*>/g, "").trim() : "Produkt nowy z Wolka Centrum",
            pack_size: 1,
            image_url: "",
            image_urls: [],
            description: "Produkt quét từ wolka-centrum.eu/Nowości — chờ duyệt và bổ sung ảnh HD WebP.",
          });
        }
      }
    }
  } catch {
    // wolka-centrum.eu chưa truy cập được — tiếp tục với danh sách rỗng
  }

  let inserted = 0;
  for (const p of scraped) {
    const id = `sync_${p.sku}_${now}`;
    await db.prepare(
      `INSERT INTO sync_queue (id, sku, category, name_pl, pack_size, badge, stock, image_url, image_urls_json, description, source, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'NOWOŚĆ', 'Dostępny', ?, ?, ?, 'wolka-centrum.eu', 'pending', ?, ?)`
    )
      .bind(id, p.sku, p.category, p.name_pl, p.pack_size, p.image_url, JSON.stringify(p.image_urls), p.description, now, now)
      .run();
    inserted++;
  }

  // Hot Hit queue: proposals come from hot_hit_cache and catalog products.
  // Dedupe by SKU against daily_proposals and post_history; a SKU already in
  // products is still proposed when it has no active proposal/post.
  const slotCet = warsawParts().hour < 12 ? "07:30-08:30" : "19:30-20:30";
  const dedupDays = Math.max(1, Number(settings?.facebook?.dedup_sku_days ?? 14));
  const cutoff = now - dedupDays * 24 * 60 * 60 * 1000;

  const proposalSkusRes = await db
    .prepare("SELECT sku FROM daily_proposals WHERE status IN ('PROPOSED', 'APPROVED', 'PUBLISHED') LIMIT 5000")
    .all<{ sku: string }>();
  const postedSkusRes = await db
    .prepare("SELECT sku FROM post_history WHERE status = 'PUBLISHED' AND created_at >= ? LIMIT 5000")
    .bind(cutoff)
    .all<{ sku: string }>();
  const existingProposalSkus = Array.from(
    new Set(
      [...(proposalSkusRes.results || []), ...(postedSkusRes.results || [])].map((row) =>
        String(row.sku ?? "").trim().toUpperCase(),
      ),
    ),
  );

  const hotRowsRes = await db
    .prepare(
      "SELECT sku, name_pl, category_group, category, source, pack_size, image_url, badge, score, status FROM hot_hit_cache WHERE status = 'Chưa đăng' ORDER BY score DESC LIMIT 200",
    )
    .all<HotHitCacheRow>();

  const productCandidatesRes = await db
    .prepare(
      `SELECT sku, name, category, pack_size, image_url, badge, hot_score
       FROM products
       WHERE is_published = 1 AND is_archived = 0 AND pack_price > 0 AND image_url != ''
       ORDER BY updated_at DESC
       LIMIT 200`
    )
    .all<{
      sku: string;
      name: string;
      category: string;
      pack_size: number;
      image_url: string;
      badge: string;
      hot_score: number | null;
    }>();

  const productRows: HotHitCacheRow[] = (productCandidatesRes.results || []).map((row) => ({
    sku: row.sku,
    name_pl: row.name,
    category_group: row.category,
    category: row.category,
    pack_size: row.pack_size,
    image_url: row.image_url,
    badge: row.badge || "NOWOŚĆ",
    score: row.hot_score ?? 50,
    status: "Chưa đăng",
  }));

  const drafts = buildHotHitProposals(
    [...(hotRowsRes.results || []), ...productRows],
    existingProposalSkus,
    20,
    slotCet,
    now,
  );

  let proposalsInserted = 0;
  if (drafts.length > 0) {
    const insertStatement = (draft: DailyProposalDraft) =>
      db.prepare(
        `INSERT OR IGNORE INTO daily_proposals
          (id, sku, name_pl, category, pack_size, badge, trend_score, hook_type, hook_pl, caption_pl, first_comment_pl, images_json, suggested_slot_cet, seo_score, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        draft.id,
        draft.sku,
        draft.name_pl,
        draft.category,
        draft.pack_size,
        draft.badge,
        draft.trend_score,
        draft.hook_type,
        draft.hook_pl,
        draft.caption_pl,
        draft.first_comment_pl,
        draft.images_json,
        draft.suggested_slot_cet,
        draft.seo_score,
        draft.status,
        draft.created_at,
        draft.updated_at,
      );

    const results = await safeBatch(db, drafts.map(insertStatement), 20);
    for (const result of results) proposalsInserted += Number(result.meta?.changes ?? 0);
  }

  console.log(
    `[Cron 06:00 CET] Scan complete: ${scraped.length} sản phẩm mới, ${inserted} đã chèn vào sync_queue (D1); ` +
      `hot-hit proposals: ${proposalsInserted}/${drafts.length} vào daily_proposals.`
  );
}

interface FbPostQueueRow {
  id: string;
  sku: string;
  name_pl: string;
  category: string;
  image_url: string;
  caption_pl: string;
  first_comment_pl: string;
  status: string;
  scheduled_at: number;
  posted_at: number | null;
  fb_post_id: string | null;
}

function buildFbFirstComment(raw: string): string {
  const trimmed = (raw || "").trim();
  if (/mixhurtwolka\.shop/i.test(trimmed) && /m\.me\/61597170003642/i.test(trimmed)) {
    return trimmed;
  }
  if (/mixhurtwolka\.shop/i.test(trimmed)) {
    return `${trimmed}\n📩 Messenger: ${MESSENGER_URL}`;
  }
  return trimmed ? `${UNIFIED_FIRST_COMMENT_FOOTER}\n\n${trimmed}` : UNIFIED_FIRST_COMMENT_FOOTER;
}

async function postFbFirstComment(
  pageToken: string,
  postId: string,
  rawComment: string
): Promise<boolean> {
  const FB_GRAPH_VER = "v26.0";
  const commentBody = buildFbFirstComment(rawComment);
  try {
    const commentRes = await fetch(`https://graph.facebook.com/${FB_GRAPH_VER}/${encodeURIComponent(postId)}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${pageToken}` },
      body: JSON.stringify({
        message: commentBody,
      }),
    });
    if (!commentRes.ok) {
      const data = await commentRes.text().catch(() => "");
      console.warn(`[FB Comment] Failed for post ${postId} (${commentRes.status}): ${data.slice(0, 200)}`);
      return false;
    }
    return true;
  } catch (err) {
    console.warn(`[FB Comment] Network error for post ${postId}:`, err instanceof Error ? err.message : String(err));
    return false;
  }
}

async function processFbPostQueue(
  env: AppEnv,
  pageId: string,
  pageToken: string,
  today: string,
  now: number,
  maxNewPosts = 2,
): Promise<number> {
  const db = env.DB;
  let postedNew = 0;

  // 1) Hoàn tất các bài đang chờ thả bình luận đầu tiên (WAIT_COMMENT) từ lần chạy trước
  let waitingRows: FbPostQueueRow[] = [];
  try {
    const waitingRes = await db
      .prepare(
        `SELECT id, sku, name_pl, category, image_url, caption_pl, first_comment_pl, status, scheduled_at, posted_at, fb_post_id
         FROM fb_post_queue
         WHERE status = 'WAIT_COMMENT' AND fb_post_id IS NOT NULL
         ORDER BY posted_at ASC
         LIMIT 10`,
      )
      .all<FbPostQueueRow>();
    waitingRows = waitingRes.results || [];
  } catch {
    // Bảng fb_post_queue chưa được tạo — bỏ qua an toàn
    return 0;
  }

  for (const row of waitingRows) {
    if (row.fb_post_id) {
      await postFbFirstComment(pageToken, row.fb_post_id, row.first_comment_pl);
    }
    await db
      .prepare("UPDATE fb_post_queue SET status = 'POSTED', updated_at = ? WHERE id = ?")
      .bind(Date.now(), row.id)
      .run();
  }

  // 2) Lấy tối đa maxNewPosts bài QUEUED đã đến giờ đăng
  const dueRes = await db
    .prepare(
      `SELECT id, sku, name_pl, category, image_url, caption_pl, first_comment_pl, status, scheduled_at, posted_at, fb_post_id
       FROM fb_post_queue
       WHERE status = 'QUEUED' AND scheduled_at <= ?
       ORDER BY scheduled_at ASC
       LIMIT ?`,
    )
    .bind(now, maxNewPosts)
    .all<FbPostQueueRow>();

  const dueRows = dueRes.results || [];
  for (const row of dueRows) {
    if (postedNew >= maxNewPosts) break;

    const fiveDaysAgo = now - 5 * 24 * 60 * 60 * 1000;
    const cycleCount = await db
      .prepare(`SELECT COUNT(*) as cnt FROM post_history WHERE status = 'PUBLISHED' AND created_at >= ?`)
      .bind(fiveDaysAgo)
      .first<{ cnt: number }>();
    if (Number(cycleCount?.cnt || 0) >= 50) {
      console.log(`[Cron Queue] Đã đạt giới hạn 50 bài/chu kỳ 5 ngày — giữ lại ${row.sku}`);
      break;
    }

    const images = row.image_url ? [row.image_url] : [];
    const result = await autoPostFbAlbum(
      env,
      pageId,
      pageToken,
      {
        caption: row.caption_pl || row.name_pl,
        firstComment: row.first_comment_pl || "",
        images,
        productName: row.name_pl,
        productSku: row.sku,
        productCategory: row.category,
      },
      { deferComment: true },
    );

    const ts = Date.now();
    if (!result.ok) {
      await db
        .prepare("UPDATE fb_post_queue SET status = 'FAILED', updated_at = ? WHERE id = ?")
        .bind(ts, row.id)
        .run();
      console.log(`[Cron Queue] Đăng thất bại ${row.sku}: ${result.error}`);
      continue;
    }

    // Ghi WAIT_COMMENT ngay sau khi tạo bài để không bao giờ mất bình luận nếu isolate khởi động lại
    const hasComment = Boolean((row.first_comment_pl || "").trim());
    await db
      .prepare(
        `UPDATE fb_post_queue SET status = ?, fb_post_id = ?, posted_at = ?, updated_at = ? WHERE id = ?`,
      )
      .bind(hasComment ? "WAIT_COMMENT" : "POSTED", result.postId, ts, ts, row.id)
      .run();

    await db
      .prepare(
        `INSERT OR IGNORE INTO post_history (id, date, sku, name_pl, category, pack_size, badge, hook_type, hook_text, status, fb_post_id, fb_post_url, posted_at, image_file, caption_pl, first_comment_pl, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, 'PUBLISHED', ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        `ph_${row.id}`,
                today,
                row.sku,
                row.name_pl,
                row.category,
        result.postId,
        `https://facebook.com/${pageId}/posts/${result.postId}`,
        ts,
        JSON.stringify(images),
        row.caption_pl || row.name_pl,
        row.first_comment_pl || "",
        ts,
        ts,
      )
      .run();

    if (hasComment) {
      // Ghi outbox +45s; cron hàng giờ (runHourlyAutopilot) thả bình luận và
      // đóng lượt fb_post_queue khi xong. Tránh chờ 30s trong isolate.
      const commentId = `fc_${result.postId}`;
      const dueAt = ts + 45_000;
      await db
        .prepare(
          `INSERT OR IGNORE INTO fb_delayed_comments
             (id, fb_post_id, comment_text, scheduled_at, publish_after_at, status, attempts, created_at)
           VALUES (?, ?, ?, ?, ?, 'pending', 0, ?)`,
        )
        .bind(commentId, result.postId, row.first_comment_pl || "", ts, dueAt, ts)
        .run();
    }

    postedNew += 1;
    console.log(`[Cron Queue] Auto-posted ${row.sku} → FB post ${result.postId}`);
  }

  return postedNew;
}
async function publishScheduledPosts(
  env: AppEnv,
  _ctx: ExecutionContext,
  settings?: ToolSettingsConfig,
  options?: { phase?: PublishPhase; auto?: boolean; manual?: boolean },
): Promise<void> {
  const db = env.DB;
  const settingsResolved = settings ?? (await loadToolSettings(env.DB));
  const today = warsawDateKey();
  const now = Date.now();
  const manual = options?.manual ?? false;
  if (!manual && !settingsResolved.facebook.auto_post_enabled) {
    console.log(`[Cron ${today}] FB Autopilot wyłączony (tool_settings.facebook.auto_post_enabled=false) — skip.`);
    return;
  }
  const phase = options?.phase ?? resolvePublishPhase(settingsResolved, new Date(now), manual);
  if (!phase && !manual) {
    console.log(`[Cron ${today}] Ngoài cửa sổ đăng bài — skip.`);
    return;
  }
  const effectivePhase: PublishPhase = phase ?? 'am';

  const maxPosts = Math.max(1, settingsResolved.facebook.max_posts_per_day);
  const startOfDayMs = new Date(`${today}T00:00:00Z`).getTime();
  const postedRow = await db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM post_history WHERE date = ? AND status = 'PUBLISHED') +
         (SELECT COUNT(*) FROM fb_post_queue q
          WHERE q.status = 'POSTED' AND q.posted_at >= ?
            AND (q.fb_post_id IS NULL
                 OR q.fb_post_id NOT IN (SELECT ph.fb_post_id FROM post_history ph WHERE ph.fb_post_id IS NOT NULL))) AS cnt`,
    )
    .bind(today, startOfDayMs)
    .first<{ cnt: number }>();
  let postedToday = Number(postedRow?.cnt ?? 0);
  if (postedToday >= maxPosts) {
    console.log(`[Cron ${today}] Đã đạt giới hạn ${maxPosts} bài/ngày — skip.`);
    return;
  }

  // Lấy token FB từ Worker Secrets (env.FB_PAGE_TOKEN), KHÔNG đọc D1.
  const { pageId, pageToken } = resolveFbCredentials(env);

  if (!pageToken) {
    console.log(
      `[Cron ${warsawDateKey()} ${hms(now)} CET] Chưa có FB Page Access Token trong Worker Secrets (FB_PAGE_TOKEN) — giữ READY_MANUAL, không đăng tự động.`
    );
    return;
  }

  // Xử lý hàng đợi fb_post_queue (WAIT_COMMENT & QUEUED) trước
  const queuePosted = await processFbPostQueue(
    env,
    pageId,
    pageToken,
    today,
    now,
    Math.max(0, maxPosts - postedToday),
  );
  postedToday += queuePosted;
  if (postedToday >= maxPosts) return;
  console.log(`[Cron ${today}] phase=${effectivePhase} limit=${maxPosts}/day posted=${postedToday}`);

  const proposals = await db
    .prepare(
      `SELECT id, sku, name_pl, category, pack_size, badge, trend_score, hook_type, hook_pl,
              caption_pl, first_comment_pl, images_json, suggested_slot_cet, seo_score, status,
              fb_post_id, created_at, updated_at
       FROM daily_proposals WHERE status = 'PROPOSED'
       ORDER BY trend_score DESC, created_at ASC LIMIT 5`
    )
    .all<DailyProposalRow>();

  for (const proposal of proposals.results || []) {
      if (postedToday >= maxPosts) break;
      // Khóa trùng danh mục trong ngày (xoay 5 hook, không cùng danh mục 2 bài liên tiếp)
    const recentCat = await db
      .prepare(
        `SELECT 1 AS ok FROM post_history WHERE date = ? AND category = ? LIMIT 1`
      )
      .bind(today, proposal.category)
      .first<{ ok: number }>();

    if (recentCat) {
      // Same category today: skip without marking the proposal REJECTED.
      continue;
    }

    // Khóa trùng SKU trong 14 ngày
    const fourteenDaysAgo = now - 14 * 24 * 60 * 60 * 1000;
    const skuPosted = await db
      .prepare(`SELECT 1 AS ok FROM post_history WHERE sku = ? AND created_at >= ? LIMIT 1`)
      .bind(proposal.sku, fourteenDaysAgo)
      .first<{ ok: number }>();

    if (skuPosted) {
      await db
        .prepare("UPDATE daily_proposals SET status = 'REJECTED', updated_at = ? WHERE id = ?")
        .bind(now, proposal.id)
        .run();
      continue;
    }

    // Kiểm tra bộ đếm chu kỳ 5 ngày (< 50 bài/5 ngày)
    const fiveDaysAgo = now - 5 * 24 * 60 * 60 * 1000;
    const cycleCount = await db
      .prepare(
        `SELECT COUNT(*) as cnt FROM post_history WHERE status = 'PUBLISHED' AND created_at >= ?`
      )
      .bind(fiveDaysAgo)
      .first<{ cnt: number }>();
    if (Number(cycleCount?.cnt || 0) >= 50) {
      await db
        .prepare("UPDATE daily_proposals SET status = 'REJECTED', updated_at = ? WHERE id = ?")
        .bind(now, proposal.id)
        .run();
      console.log(`[Cron] Đã đạt giới hạn 50 bài/chu kỳ 5 ngày — từ chối ${proposal.sku}`);
      continue;
    }

    let images: string[] = [];
    try {
      const parsed = JSON.parse(proposal.images_json || "[]");
      images = Array.isArray(parsed) ? parsed : [];
    } catch {
      images = [];
    }
    const result = await autoPostFbAlbum(env, pageId, pageToken, {
      caption: proposal.caption_pl,
      firstComment: proposal.first_comment_pl,
      images,
      productName: proposal.name_pl,
      productSku: proposal.sku,
      productCategory: proposal.category,
    });

    if (result.ok) {
      await db
        .prepare("UPDATE daily_proposals SET status = 'PUBLISHED', fb_post_id = ?, updated_at = ? WHERE id = ?")
        .bind(result.postId, now, proposal.id)
        .run();

      await db.prepare(
        `INSERT OR IGNORE INTO post_history (id, date, sku, name_pl, category, pack_size, badge, hook_type, hook_text, status, fb_post_id, fb_post_url, posted_at, image_file, caption_pl, first_comment_pl, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PUBLISHED', ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          `ph_${proposal.id}`,
          today,
          proposal.sku,
          proposal.name_pl,
          proposal.category,
          proposal.pack_size,
          proposal.badge,
          proposal.hook_type,
          proposal.hook_pl,
          result.postId,
          `https://facebook.com/${pageId}/posts/${result.postId}`,
          now,
          proposal.images_json,
          proposal.caption_pl,
          proposal.first_comment_pl,
          now,
          now
        )
        .run();

      postedToday += 1;
            console.log(`[Cron] Auto-posted ${proposal.sku} → FB post ${result.postId}`);
          } else {
      await db
        .prepare("UPDATE daily_proposals SET status = 'FAILED', updated_at = ? WHERE id = ?")
        .bind(now, proposal.id)
        .run();
      console.log(`[Cron] Auto-post thất bại ${proposal.sku}: ${result.error}`);
    }
  }
}

function hms(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

// ---- Auto-post FB album (2 bước chuẩn thuật toán) ----
async function readMediaAssetDataUrl(env: AppEnv, idOrUrl: string): Promise<string | null> {
  const key = extractObjectKeyFromMediaUrl(idOrUrl, env.PUBLIC_MEDIA_BASE_URL) ?? idOrUrl.trim();
  if (key && env.MEDIA_BUCKET) {
    try {
      const obj = await env.MEDIA_BUCKET.get(key);
      const mime = obj?.httpMetadata?.contentType || "";
      if (obj && ALLOWED_MEDIA_TYPES.has(mime)) {
        const ab = await obj.arrayBuffer();
        if (ab.byteLength > 0) {
          return `data:${mime};base64,${bytesToBase64(new Uint8Array(ab))}`;
        }
      }
    } catch {
      // fall through to legacy read-only D1 fallback
    }
  }
  const row = await env.DB.prepare("SELECT content_type, data_base64 FROM media_assets WHERE id = ?")
    .bind(key)
    .first<MediaRow>();
  if (!row || !ALLOWED_MEDIA_TYPES.has(row.content_type) || !row.data_base64) return null;
  return `data:${row.content_type};base64,${row.data_base64}`;
}

async function autoPostFbAlbum(
  env: AppEnv,
  pageId: string,
  pageToken: string,
  payload: {
    caption: string;
    firstComment: string;
    images: string[];
    productName: string;
    productSku: string;
    productCategory: string;
  },
  options?: { deferComment?: boolean }
): Promise<{ ok: true; postId: string; commentDeferred?: boolean } | { ok: false; error: string }> {
  const FB_GRAPH_VER = "v26.0";
  const MAX_PHOTOS = 10;

  // Bước 1: upload nhiều ảnh dạng unpublished (/{page-id}/photos, published=false)
  const mediaFbids: string[] = [];
  for (let i = 0; i < Math.min(payload.images.length, MAX_PHOTOS); i++) {
    const rawImgUrl = (payload.images[i] || "").trim();
    if (!rawImgUrl) continue;

    let dataUrl = "";
    if (rawImgUrl.startsWith("data:")) {
      dataUrl = rawImgUrl;
    } else {
      const mediaMatch = rawImgUrl.match(/(?:^|\/)api\/media\/([^/?#]+)/i);
      if (mediaMatch) {
        dataUrl = (await readMediaAssetDataUrl(env, decodeURIComponent(mediaMatch[1]))) || "";
      }
      if (!dataUrl) {
        const resolvedUrl = rawImgUrl.startsWith("/")
          ? `https://mixhurtwolka.shop${rawImgUrl}`
          : rawImgUrl;
        try {
          const imgRes = await fetch(resolvedUrl);
          if (imgRes.ok) {
            const arrayBuffer = await imgRes.arrayBuffer();
            const bytes = new Uint8Array(arrayBuffer);
            const base64 = bytesToBase64(bytes);
            const contentType = imgRes.headers.get("content-type") || "image/webp";
            dataUrl = `data:${contentType};base64,${base64}`;
          }
        } catch {
          // Fall through to the next image.
        }
      }
    }

    if (!dataUrl) continue;

    const uploaded = await uploadSingleFbUnpublishedPhoto(pageId, pageToken, dataUrl, "", i + 1);
    if (uploaded.ok) {
      mediaFbids.push(uploaded.mediaFbid);
    }
  }

  if (mediaFbids.length === 0) {
    return { ok: false, error: "Không upload được ảnh nào lên FB (unpublished)." };
  }

  // Bước 1b: gom attached_media đăng 1 bài album hoàn chỉnh lên /{page-id}/feed
  const attachedMedia = mediaFbids.map((fid) => ({ media_fbid: fid }));
  const postRes = await fetch(`https://graph.facebook.com/${FB_GRAPH_VER}/${encodeURIComponent(pageId)}/feed`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${pageToken}` },
    body: JSON.stringify({
      message: payload.caption,
      attached_media: attachedMedia,
    }),
  });
  const postData = (await postRes.json().catch(() => ({}))) as {
    id?: string;
    error?: { message?: string; code?: number };
  };
  if (!postRes.ok || !postData.id) {
    return { ok: false, error: formatFbGraphError(postData.error, postRes.status) };
  }
  const postId = postData.id!;

  if (options?.deferComment) {
    return { ok: true, postId, commentDeferred: true };
  }

  // Bước 2: chờ 30-60 giây (random) rồi gọi /{post_id}/comments để thả bình luận đầu tiên
  const commentDelaySec = 30 + Math.floor(Math.random() * 31);
  try {
    await new Promise((resolve) => setTimeout(resolve, commentDelaySec * 1000));
  } catch {
    // ignore
  }

  await postFbFirstComment(pageToken, postId, payload.firstComment);
  return { ok: true, postId };
}

// ============================================================================
// API ENDPOINTS (admin, cần requireAdmin)
// ============================================================================

// POST /api/admin/sync/scan — quét wolka-centrum.eu, đối chiếu D1 products, đẩy mới vào sync_queue
app.post("/api/admin/sync/scan", async (c) => {
  const denied = await requireAdmin(c);
    if (denied) return denied;
    const settings = await loadToolSettings(c.env.DB);
    await scanAndSyncProducts(c.env, { waitUntil: (p: Promise<unknown>) => p } as unknown as ExecutionContext, settings, { manual: true });
    return c.json({ ok: true, message: "Đã quét wolka-centrum.eu và đẩy sản phẩm mới vào sync_queue (D1)." });
});

// POST /api/admin/sync/approve — duyệt sync_queue vào D1 products (admin panel)
app.post("/api/admin/sync/approve", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;
  let body: { ids?: unknown; approveAll?: unknown };
  try {
    body = await c.req.json();
  } catch {
    body = {};
  }
  const db = c.env.DB;
  const now = Date.now();

  const insertSyncRow = async (row: SyncQueueRow) => {
    const safeCategory = VALID_CATEGORIES.has(row.category) ? row.category : "Akcesoria";
    const safePackSize = Number(row.pack_size) > 0 ? Number(row.pack_size) : 1;
    const desc = (row.description || "").includes("[CHỜ NHẬP GIÁ]")
      ? row.description
      : `[CHỜ NHẬP GIÁ] ${row.description || ""}`.trim();
    // Lưu is_published = 0 và pack_price = 0.01 để vượt qua ràng buộc CHECK (pack_price > 0) cho tới khi admin đặt giá thật.
    await db.prepare(
      `INSERT OR IGNORE INTO products (id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, is_published, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0.01, '', ?, ?, ?, ?, 0, 0, ?, ?)`
    )
      .bind(row.id, row.sku, safeCategory, row.name_pl, safePackSize, row.badge || "NOWOŚĆ", row.stock || "Dostępny", row.image_url || "", desc, now, now)
      .run();
    await db.prepare("UPDATE sync_queue SET status = 'approved', updated_at = ? WHERE id = ?").bind(now, row.id).run();
  };

  if (body.approveAll === true) {
    const pending = await db.prepare(
      `SELECT id, sku, category, name_pl, pack_size, badge, stock, image_url, image_urls_json,
              description, source, status, created_at, updated_at
       FROM sync_queue WHERE status = 'pending' ORDER BY created_at ASC LIMIT 500`,
    ).all<SyncQueueRow>();
    const rows = pending.results || [];
    for (const row of rows) {
      await insertSyncRow(row);
    }
    if (rows.length > 0) purgeBootstrapCache(c);
    return c.json({ ok: true, approved: rows.length });
  }

  const ids = Array.isArray(body.ids) ? body.ids.filter((id): id is string => typeof id === "string") : [];
  let approved = 0;
  for (const id of ids) {
    const row = await db
      .prepare(
        `SELECT id, sku, category, name_pl, pack_size, badge, stock, image_url, image_urls_json,
                description, source, status, created_at, updated_at
         FROM sync_queue WHERE id = ? AND status = 'pending' LIMIT 1`,
      )
      .bind(id)
      .first<SyncQueueRow>();
    if (!row) continue;
    await insertSyncRow(row);
    approved++;
  }
  if (approved > 0) purgeBootstrapCache(c);
  return c.json({ ok: true, approved });
});

// POST /api/admin/posts/push-proposals — đẩy daily-proposals.json lên D1 daily_proposals (tab Bestseller Hot Hit)
app.post("/api/admin/posts/push-proposals", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;
  let body: { proposals?: unknown };
  try {
    body = await c.req.json();
  } catch {
    body = {};
  }
  const db = c.env.DB;
  const now = Date.now();
  const proposals = Array.isArray(body.proposals) ? body.proposals : [];
  let inserted = 0;
  for (const p of proposals) {
    const id = `dp_${p.sku || Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    await db.prepare(
      `INSERT INTO daily_proposals (id, sku, name_pl, category, pack_size, badge, trend_score, hook_type, hook_pl, caption_pl, first_comment_pl, images_json, suggested_slot_cet, seo_score, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PROPOSED', ?, ?)`
    )
      .bind(
        id,
        p.sku,
        p.name_pl,
        p.category,
        p.pack_size || "",
        p.badge || "NOWOŚĆ",
        Number(p.trend_score || 0),
        p.hook_type || "B",
        p.hook_pl || "",
        p.caption_pl || "",
        p.first_comment_pl || "",
        JSON.stringify(p.images || []),
        p.suggested_slot_cet || "",
        Number(p.seo_score || 0),
        now,
        now
      )
      .run();
    inserted++;
  }
  return c.json({ ok: true, inserted });
});

// POST /api/admin/posts/push-history — đẩy post-history.json lên D1 post_history
app.post("/api/admin/posts/push-history", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;
  let body: { history?: unknown };
  try {
    body = await c.req.json();
  } catch {
    body = {};
  }
  const db = c.env.DB;
  const now = Date.now();
  const history = Array.isArray(body.history) ? body.history : [];
  let inserted = 0;
  for (const h of history) {
    const id = `ph_${h.date || Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    await db.prepare(
      `INSERT INTO post_history (id, date, sku, name_pl, category, pack_size, badge, hook_type, hook_text, status, fb_post_id, fb_post_url, posted_at, image_file, caption_pl, first_comment_pl, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        h.date,
        h.sku || null,
        h.name_pl,
        h.category,
        h.pack_size || null,
        h.badge || null,
        h.hook_type || null,
        h.hook_text || null,
        h.status || "DRAFT",
        h.fb_post_id || null,
        h.fb_post_url || null,
        h.posted_at || null,
        h.image_file || null,
        h.caption_pl || null,
        h.first_comment_pl || null,
        now,
        now
      )
      .run();
    inserted++;
  }
  return c.json({ ok: true, inserted });
});

// GET /api/admin/counters — bộ đếm "đã đăng bài hôm nay" + "chu kỳ 5 ngày (x/50)" từ D1 post_history
app.get("/api/admin/counters", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;
  const db = c.env.DB;
  const today = warsawDateKey();
  const now = Date.now();

  const postedToday = await db
    .prepare(`SELECT COUNT(*) as cnt FROM post_history WHERE status = 'PUBLISHED' AND date = ?`)
    .bind(today)
    .first<{ cnt: number }>();

  const fiveDaysAgo = now - 5 * 24 * 60 * 60 * 1000;
  const cycle5Count = await db
    .prepare(`SELECT COUNT(*) as cnt FROM post_history WHERE status = 'PUBLISHED' AND created_at >= ?`)
    .bind(fiveDaysAgo)
    .first<{ cnt: number }>();

  const count5 = Number(cycle5Count?.cnt || 0);
  return c.json({
    ok: true,
    date: today,
    posted_today: Number(postedToday?.cnt || 0),
    cycle_5_count: count5,
    cycle_5_limit: 50,
    cycle_5_remaining: Math.max(0, 50 - count5),
  });
});

// POST /api/admin/fb/auto-post — đăng 1 proposal lên FB (2 bước), cập nhật D1 + post-history.json
app.post("/api/admin/fb/auto-post", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;
  let body: { proposalId?: unknown };
  try {
    body = await c.req.json();
  } catch {
    body = {};
  }
  const db = c.env.DB;
  const now = Date.now();

  // Lấy token FB từ Worker Secrets (env.FB_PAGE_TOKEN), KHÔNG đọc D1.
  const { pageId, pageToken } = resolveFbCredentials(c.env);

  if (!pageToken) {
    return c.json({ ok: false, error: "Chưa có Facebook Page Access Token trong Worker Secrets (FB_PAGE_TOKEN) — giữ READY_MANUAL." }, 400);
  }

  const proposalId = typeof body.proposalId === "string" ? body.proposalId.trim() : "";
  if (!proposalId) {
    return c.json({ ok: false, error: "Thiếu proposalId." }, 400);
  }

  const proposal = await db
    .prepare(
      `SELECT id, sku, name_pl, category, pack_size, badge, trend_score, hook_type, hook_pl,
              caption_pl, first_comment_pl, images_json, suggested_slot_cet, seo_score, status,
              fb_post_id, created_at, updated_at
       FROM daily_proposals WHERE id = ? AND status = 'PROPOSED' LIMIT 1`,
    )
    .bind(proposalId)
    .first<DailyProposalRow>();
  if (!proposal) {
    return c.json({ ok: false, error: "Không tìm thấy đề xuất PROPOSED." }, 404);
  }

  const images = JSON.parse(proposal.images_json || "[]");
  const result = await autoPostFbAlbum(c.env, pageId, pageToken, {
    caption: proposal.caption_pl,
    firstComment: proposal.first_comment_pl,
    images,
    productName: proposal.name_pl,
    productSku: proposal.sku,
    productCategory: proposal.category,
  });

  if (result.ok) {
    await db
      .prepare("UPDATE daily_proposals SET status = 'PUBLISHED', fb_post_id = ?, updated_at = ? WHERE id = ?")
      .bind(result.postId, now, proposalId)
      .run();

    await db.prepare(
      `INSERT INTO post_history (id, date, sku, name_pl, category, pack_size, badge, hook_type, hook_text, status, fb_post_id, posted_at, caption_pl, first_comment_pl, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PUBLISHED', ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        `ph_${proposalId}`,
        warsawDateKey(),
        proposal.sku,
        proposal.name_pl,
        proposal.category,
        proposal.pack_size,
        proposal.badge,
        proposal.hook_type,
        proposal.hook_pl,
        result.postId,
        now,
        proposal.caption_pl,
        proposal.first_comment_pl,
        now,
        now
      )
      .run();

    return c.json({ ok: true, postId: result.postId, status: "PUBLISHED" });
  }

  await db.prepare("UPDATE daily_proposals SET status = 'FAILED', updated_at = ? WHERE id = ?").bind(now, proposalId).run();
  return c.json({ ok: false, error: result.error, status: "READY_MANUAL" }, 400);
});

  // ============================================================================
  // FACEBOOK MESSENGER BOT — Webhook (GET verify + POST process, 24/7)
  // ============================================================================

  const MESSENGER_SEND_API = `https://graph.facebook.com/v26.0/me/messages`;

  async function messengerGetFbPageToken(env: any): Promise<string | null> {
    try {
      return ((env as any).FB_PAGE_TOKEN || "").trim() || null;
    } catch { return null; }
  }

  async function messengerIsMidSeen(db: any, mid: string): Promise<boolean> {
    try {
      const row = await db.prepare("SELECT 1 FROM messenger_seen_mids WHERE mid = ?").bind(mid).first();
      return !!row;
    } catch { return false; }
  }

  async function messengerMarkMidSeen(db: any, mid: string, senderId: string): Promise<void> {
    try {
      await db.prepare("INSERT OR IGNORE INTO messenger_seen_mids (mid, sender_id, received_at) VALUES (?, ?, ?)")
        .bind(mid, senderId, Date.now()).run();
    } catch {}
  }

  async function messengerCleanupSeenMids(db: any): Promise<void> {
    try {
      const cutoff = Date.now() - 24 * 60 * 60 * 1000;
      await db.prepare("DELETE FROM messenger_seen_mids WHERE received_at < ?").bind(cutoff).run();
    } catch {}
  }

  async function messengerIsHumanTakeoverActive(db: any, senderId: string): Promise<boolean> {
    try {
      const row = await db.prepare("SELECT pause_until FROM messenger_human_takeover WHERE sender_id = ? AND pause_until > ?")
        .bind(senderId, Date.now()).first();
      return !!row;
    } catch { return false; }
  }

  async function messengerSetHumanTakeover(db: any, senderId: string, hours: number): Promise<void> {
    try {
      const pauseUntil = Date.now() + hours * 60 * 60 * 1000;
      await db.prepare("INSERT OR REPLACE INTO messenger_human_takeover (sender_id, pause_until, reason, updated_at) VALUES (?, ?, ?, ?)")
        .bind(senderId, pauseUntil, "admin_replied", Date.now()).run();
    } catch {}
  }

  async function messengerSaveConversation(db: any, senderId: string, role: string, content: string): Promise<void> {
    try {
      await db.prepare("INSERT INTO messenger_conversations (id, sender_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)")
        .bind(`msg_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`, senderId, role, content.slice(0, 2000), Date.now()).run();
      await db.prepare("DELETE FROM messenger_conversations WHERE sender_id = ? AND id NOT IN (SELECT id FROM messenger_conversations WHERE sender_id = ? ORDER BY created_at DESC LIMIT 50)")
        .bind(senderId, senderId).run();
    } catch {}
  }

  async function messengerGetHistory(db: any, senderId: string, limit: number = 10): Promise<Array<{ role: string; content: string }>> {
    try {
      const rows = await db.prepare("SELECT role, content FROM messenger_conversations WHERE sender_id = ? ORDER BY created_at DESC LIMIT ?")
        .bind(senderId, limit).all();
      return (rows.results || []).reverse();
    } catch { return []; }
  }

  async function messengerSendText(pageToken: string, senderId: string, text: string): Promise<boolean> {
    if (!pageToken || !senderId) return false;
    try {
      const res = await fetch(MESSENGER_SEND_API, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${pageToken}` },
        body: JSON.stringify({
          recipient: { id: senderId },
          message: { text: text.slice(0, 4000) },
        }),
      });
      return res.ok;
    } catch { return false; }
  }

  function messengerDetectLanguage(text: string): "pl" | "vi" | "en" {
    const viKw = ["giá", "sản phẩm", "hàng", "mua", "bao nhiêu", "liên hệ", "messenger", "thùng", "palet"];
    const plKw = ["cena", "produkt", "towar", "kupić", "ile kosztuje", "kontakt", "messenger", "hurtowy", "karton", "sztuki"];
    const lower = text.toLowerCase();
    let v = 0, p = 0;
    for (const kw of viKw) if (lower.includes(kw)) v++;
    for (const kw of plKw) if (lower.includes(kw)) p++;
    if (v > p) return "vi";
    if (p > v) return "pl";
    return "en";
  }

  const MESSENGER_BLOCKED_DOMAINS: readonly string[] = [
    ...AUTOPILOT_SOURCES.map((s) => s.domain),
    "wolkacentrum.eu",
    "media.wukonghurtownia.pl",
  ];

  function messengerExtractCartons(text: string): number {
    const m = String(text || "").match(/(\d{1,4})\s*(?:karton|kart\.?|pacz|pakiet|thùng|carton|box|boxes)/i);
    if (!m) return 1;
    return Math.max(1, Math.min(5000, parseInt(m[1], 10) || 1));
  }

  async function messengerLookupQuotes(db: any, userText: string): Promise<ControlledQuoteResult[]> {
    const skus = extractSkuCandidates(userText);
    if (!skus.length) return [];
    const cartons = messengerExtractCartons(userText);
    const quotes: ControlledQuoteResult[] = [];
    for (const sku of skus) {
      try {
        const row = (await db
          .prepare(
            `SELECT sku, name, pack_size, pack_price, min_floor_price, stock, stock_status, bot_reply_mode
             FROM products
             WHERE UPPER(TRIM(sku)) = ? AND is_published = 1 AND is_archived = 0
             LIMIT 1`,
          )
          .bind(sku)
          .first()) as QuoteProduct | null;
        if (row) quotes.push(buildControlledNetQuote(row, cartons));
      } catch {
        // Ignore missing optional columns on older schemas and continue
      }
    }
    return quotes;
  }

  async function messengerGenerateReply(
    env: AppEnv,
    history: Array<{ role: string; content: string }>,
    userText: string,
    hasImage: boolean,
    language: "pl" | "vi" | "en",
    quotes: ControlledQuoteResult[] = [],
  ): Promise<string> {
    const quoteBlock = quotes.length
      ? `\nZWERYFIKOWANE WYCENY NETTO (PRZEKAZUJ DOKŁADNIE, NIE OBNIŻAJ PONIŻEJ):\n${quotes.map((q) => `- ${q.summary}`).join("\n")}\n`
      : "";
    const histText = history.map((h) => `${h.role}: ${h.content}`).join("\n");
    const imageNote = hasImage
      ? "\nKlient wysłał również zdjęcie produktu — rozpoznaj towar i zapytaj o ilość hurtową."
      : "";

    const langInstruction =
      language === "pl"
        ? "Odpowiadaj po polsku."
        : language === "vi"
          ? "Trả lời bằng tiếng Việt."
          : "Reply in English.";

    const systemInstruction = `Jesteś automatycznym asystentem AI hurtowni B2B Mix Hurt Wolka (Wólka Kosowska, Polska).
ZASADY BEZWZGLĘDNE:
1. ${langInstruction}
2. Możesz podawać WYŁĄCZNIE zweryfikowane ceny NETTO z sekcji ZWERYFIKOWANE WYCENY NETTO (jeśli sekcja jest pusta, NIE wymyślaj cen i poproś o kod SKU lub przekieruj do konsultanta).
3. Nigdy nie schodź poniżej cen z sekcji wyceny i nie zdradzaj cen zakupu, marży, źródeł dostawców, domen hurtowni, numerów hali, boksu ani telefonów źródeł.
4. Pytaj o liczbę kartonów/palet, kod SKU i adres dostawy (Polska/UE).
5. Styl: naturalny, rzeczowy, pomocny, maksymalnie 4-5 zdań. Nie udawaj człowieka.`;

    const userPrompt = `${quoteBlock}KONTEKST ROZMOWY:\n${histText}\n\nWIADOMOŚĆ KLIENTA:\n${userText}${imageNote}\n\nODPOWIEDŹ:`;

    let rawReply = "";
    const geminiKey = String((env as any).GEMINI_API_KEY || "").trim();
    if (geminiKey) {
      const gem = await callGeminiInteractions(
        {
          model: "gemini-4-hydrogen",
          system_instruction: systemInstruction,
          input: [{ type: "text", text: userPrompt }],
          generation_config: { temperature: 0.35, max_output_tokens: 400 },
          store: false,
        },
        { apiKey: geminiKey, timeoutMs: 12000 },
      );
      if (gem.ok && gem.text.trim()) {
        rawReply = gem.text.trim();
      }
    }

    if (!rawReply && env.AI) {
      try {
        const res = await env.AI.run("@cf/meta/llama-3.1-8b-instruct", {
          prompt: `${systemInstruction}\n\n${userPrompt}`,
        });
        const text = (res as any)?.response || "";
        if (text && text.trim()) rawReply = text.trim();
      } catch {
        /* fallback below */
      }
    }

    if (!rawReply) {
      if (quotes.length > 0) {
        rawReply = quotes.map((q) => q.summary).join(" ");
      } else {
        rawReply =
          language === "pl"
            ? `Dziękujemy za wiadomość! Podaj proszę kod SKU, liczbę kartonów/palet oraz adres dostawy, abyśmy przygotowali wycenę netto. Możesz też sprawdzić katalog na mixhurtwolka.shop.`
            : language === "vi"
              ? `Cảm ơn bạn đã nhắn Mix Hurt Wolka! Vui lòng gửi mã SKU, số lượng thùng/palet và địa chỉ giao hàng để mình báo giá net chuẩn nhé. Xem thêm tại mixhurtwolka.shop.`
              : `Thank you for messaging Mix Hurt Wolka! Please share the SKU, number of cartons/pallets, and delivery address so we can prepare a net wholesale quote. Browse more at mixhurtwolka.shop.`;
      }
    }

    const withDisclosure = prependAiDisclosureIfFirstTurn(rawReply, history, language);
    return sanitizeMessengerOutput(withDisclosure, MESSENGER_BLOCKED_DOMAINS).text;
  }

  function messengerEscapeHtml(text: string): string {
    return text.replace(/[<>&"']/g, (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" }[ch] || ch));
  }

  async function verifyFbWebhookSignature(
    rawBody: string,
    sigHeader: string,
    appSecret: string,
  ): Promise<boolean> {
    if (!sigHeader.startsWith("sha256=") || !appSecret) return false;
    const expectedHex = sigHeader.slice(7).trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(expectedHex)) return false;
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      enc.encode(appSecret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const mac = await crypto.subtle.sign("HMAC", key, enc.encode(rawBody));
    const computedHex = Array.from(new Uint8Array(mac))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    return constantTimeEquals(computedHex, expectedHex);
  }

  async function messengerProcessEvent(
    db: any,
    env: AppEnv,
    event: any,
    pageToken: string | null,
    execCtx: any
  ): Promise<void> {
    const sender = event.sender?.id;
    const recipient = event.recipient?.id;
    const message = event.message;
    const postback = event.postback;

    // Bỏ qua sự kiện khách đã nhận/đọc tin nhắn
    if (event.read || event.delivery) {
      await messengerCleanupSeenMids(db);
      return;
    }

    // Tạm dừng bot 30 phút khi nhân viên trả lời tay từ Page (is_echo và KHÔNG có app_id)
    // Khi is_echo=true, ID khách hàng nằm ở event.recipient.id (sender.id là ID của Fanpage!).
    if (message?.is_echo) {
      if (!message.app_id && recipient) {
        await messengerSetHumanTakeover(db, recipient, MESSENGER_TAKEOVER_HOURS);
      }
      await messengerCleanupSeenMids(db);
      return;
    }

    if (!sender) return;

    // Bot wstrzymany przez człowieka — nie odpowiadaj
    if (await messengerIsHumanTakeoverActive(db, sender)) {
      await messengerCleanupSeenMids(db);
      return;
    }

    // Deduplikacja po message.mid
    if (message?.mid) {
      if (await messengerIsMidSeen(db, message.mid)) return;
      await messengerMarkMidSeen(db, message.mid, sender);
    }

    const hasImage = message?.attachments?.some((a: any) => a.type === "image") || false;
    const userText = message?.text || (postback?.payload || "");
    const language = messengerDetectLanguage(userText);

    if (userText) await messengerSaveConversation(db, sender, "user", userText);
    const history = await messengerGetHistory(db, sender, 10);
    const quotes = userText ? await messengerLookupQuotes(db, userText) : [];

    const reply = await messengerGenerateReply(env, history, userText, hasImage, language, quotes);
    if (reply) await messengerSaveConversation(db, sender, "assistant", reply);

    if (pageToken && reply) {
      execCtx.waitUntil(messengerSendText(pageToken, sender, reply));
    }

    // Emit admin_alerts for high-intent leads or quotes requiring human confirmation
    const needsAdminQuote = quotes.some(
      (q) => q.action === "BELOW_FLOOR_ASK_ADMIN" || q.action === "ASK_ADMIN",
    );
    const intentKw = ["zamów", "kup", "mówię", "chcę", "mua", "đặt hàng", "chốt", "order", "carton", "palet", "thùng", "sztuk", "szt.", "pakiet"];
    const isHighIntent = intentKw.some((kw) => userText.toLowerCase().includes(kw));
    if (needsAdminQuote || isHighIntent) {
      const alert: AdminAlertInput = {
        alertType: needsAdminQuote ? "HANDOVER" : "MESSENGER_LEAD",
        severity: needsAdminQuote ? "warn" : "info",
        sourceCode: "MESSENGER",
        refId: String(sender),
        title: needsAdminQuote ? "Messenger — cần admin xác nhận giá sàn/báo giá" : "Messenger — ý định đặt hàng",
        payload: {
          sender: String(sender),
          language,
          quotes: quotes.map((q) => ({ sku: q.sku, action: q.action, cartons: q.cartons })),
          preview: userText.slice(0, 500),
          reply: reply.slice(0, 500),
        },
      };
      execCtx.waitUntil(emitAdminAlert(env.DB, alert));
    }

    await messengerCleanupSeenMids(db);
  }

  // GET — weryfikacja webhook Meta (hub.verify_token / hub.challenge)
  app.get("/api/messenger/webhook", async (c) => {
    const mode = c.req.query("hub.mode");
    const token = c.req.query("hub.verify_token");
    const challenge = c.req.query("hub.challenge");
    const verifyToken = (c.env as any).FB_VERIFY_TOKEN || "";
    if (mode === "subscribe" && verifyToken && token && (await constantTimeEquals(token, verifyToken)) && challenge) {
      return c.text(challenge, 200);
    }
    return c.text("Forbidden", 403);
  });

  // POST — weryfikacja X-Hub-Signature-256 i parsowanie rawBody PRZED waitUntil
  app.post("/api/messenger/webhook", async (c) => {
    const appSecret = String((c.env as any).FB_APP_SECRET || "").trim();
    if (!appSecret) {
      return c.json({ error: "Brak skonfigurowanego FB_APP_SECRET" }, 503);
    }
    const rawBody = await c.req.text();
    const sigHeader = c.req.header("X-Hub-Signature-256") || "";
    const sigValid = await verifyFbWebhookSignature(rawBody, sigHeader, appSecret);
    if (!sigValid) {
      return c.json({ error: "Invalid webhook signature" }, 403);
    }

    let body: { entry?: Array<{ messaging?: unknown[] }> };
    try {
      body = JSON.parse(rawBody);
    } catch {
      return c.json({ error: "Invalid JSON" }, 400);
    }

    const db = c.env.DB;
    const pageToken = await messengerGetFbPageToken(c.env);
    const execCtx = c.executionCtx;
    const entries = Array.isArray(body.entry) ? body.entry : [];

    execCtx.waitUntil(
      (async () => {
        try {
          for (const e of entries) {
            const messaging = Array.isArray(e.messaging) ? e.messaging : [];
            for (const ev of messaging) {
              await messengerProcessEvent(db, c.env, ev, pageToken, execCtx);
            }
          }
        } catch (err) {
          console.error("[Messenger webhook] error:", err instanceof Error ? err.message : String(err));
        }
      })(),
    );

    return c.json({ status: "received" }, 200);
  });

// ============================================================================
// ENDPOINT NOI BO (bao mat bang Bearer token) — cho Google Sheets & Bot AI
// KHONG thay doi GET /api/products, GET /api/skills/health hoac route khac.
// ============================================================================

async function internalAuth(c: AppContext): Promise<Response | null> {
  const auth = c.req.header("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) return c.json({ error: "Thieu Bearer token" }, 401);
  const secrets = [
    String((c.env as any).SHEETS_SYNC_SECRET || "").trim(),
    String((c.env as any).BOT_API_TOKEN || "").trim(),
    String((c.env as any).BOT_API_SECRET || "").trim(),
  ].filter(Boolean);
  if (secrets.length === 0) {
    return c.json({ error: "Chua cau hinh secret noi bo tren Worker" }, 503);
  }
  for (const s of secrets) {
    if (await constantTimeEquals(token, s)) {
      return null;
    }
  }
  return c.json({ error: "Token khong chinh xac" }, 401);
}

function hasBase64Image(url: string): boolean {
  return /data:image/i.test(url) || /base64/i.test(url);
}

function isValidPrice(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0;
}

function normalizeSku(s: string): string {
  return String(s ?? "").trim().toUpperCase();
}

function stockStatusFrom(stock: string | null): string {
  const v = String(stock ?? "").trim().toLowerCase();
  if (v === "wyprzedany") return "HẾT HÀNG";
  if (v === "ostatnie sztuki") return "SẮP HẾT";
  if (v === "dostępny") return "CÒN HÀNG";
  return "HỎI KHO";
}

function botDecision(
  found: boolean,
  stockStatus: string,
  pack_price: number | null,
  min_floor_price: number | null,
  offered_price: number | null,
  bot_reply_mode: string,
): string {
  if (!found) return "NOT_FOUND";
  if (stockStatus === "HẾT HÀNG" || bot_reply_mode === "OUT_OF_STOCK") return "OUT_OF_STOCK";
  if (!pack_price || pack_price <= 0) return "ASK_ADMIN";
  if (offered_price != null && min_floor_price != null && offered_price < min_floor_price)
    return "BELOW_FLOOR_ASK_ADMIN";
  if (bot_reply_mode === "HOLD" || bot_reply_mode === "ASK_ADMIN") return "ASK_ADMIN";
  return "AUTO_QUOTE";
}

// GET /api/internal/sheets/products — danh sach san pham cho Google Sheet
app.get("/api/internal/sheets/products", async (c) => {
  const denied = await internalAuth(c);
  if (denied) return denied;

  const db = getD1Session(c.env.DB, "first-unconstrained");
  const cursorSku = (c.req.query("cursor") || "").trim();
  const offset = Math.max(0, parseInt(c.req.query("offset") || "0", 10) || 0);
  const limit = Math.min(500, Math.max(1, parseInt(c.req.query("limit") || "100", 10) || 100));
  const published = c.req.query("published") || "all";

  let whereSql = "WHERE 1=1";
  if (published === "1") whereSql += " AND is_published = 1";
  else if (published === "0") whereSql += " AND is_published = 0";

  const countRes = await withD1Retry(() =>
    db.prepare(`SELECT COUNT(*) as n FROM products ${whereSql}`).first<{ n: number }>(),
  );
  const total = countRes?.n ?? 0;

  let afterSku = cursorSku;
  if (!afterSku && offset > 0) {
    // Covering-index seek via unique SKU index instead of scanning full product rows with OFFSET
    const anchor = await withD1Retry(() =>
      db
        .prepare(`SELECT sku FROM products ${whereSql} ORDER BY sku ASC LIMIT 1 OFFSET ?`)
        .bind(offset - 1)
        .first<{ sku: string }>(),
    );
    if (!anchor) {
      return c.json({ ok: true, total, offset, limit, hasMore: false, nextCursor: null, items: [] });
    }
    afterSku = anchor.sku;
  }

  const rows = await withD1Retry(() =>
    afterSku
      ? db
          .prepare(
            `SELECT id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at, is_published, name_pl, units_per_pack, min_floor_price, stock_status, bot_reply_mode, bot_keywords, bot_note, internal_note
               FROM products ${whereSql} AND sku > ?
              ORDER BY sku ASC
              LIMIT ?`,
          )
          .bind(afterSku, limit + 1)
          .all<ProductRow>()
      : db
          .prepare(
            `SELECT id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at, is_published, name_pl, units_per_pack, min_floor_price, stock_status, bot_reply_mode, bot_keywords, bot_note, internal_note
               FROM products ${whereSql}
              ORDER BY sku ASC
              LIMIT ?`,
          )
          .bind(limit + 1)
          .all<ProductRow>(),
  );

  const fetched = rows.results ?? [];
  const hasMore = fetched.length > limit;
  const pageRows = hasMore ? fetched.slice(0, limit) : fetched;
  const nextCursor = hasMore ? pageRows[pageRows.length - 1]?.sku ?? null : null;

  const items = pageRows.map((r) => ({
    id: r.id,
    sku: r.sku,
    sku_upper: normalizeSku(r.sku),
    name: r.name,
    name_pl: r.name_pl || r.name,
    category: r.category || "",
    source_origin: "D1_DB",
    pack_size: r.pack_size ?? 0,
    units_per_pack: r.units_per_pack ?? 1,
    pack_price: r.pack_price ?? null,
    unit_price_auto: (r.pack_size && r.pack_size > 0 && r.pack_price)
      ? Math.round((r.pack_price / r.pack_size) * 100) / 100
      : null,
    min_floor_price: r.min_floor_price ?? null,
    currency: "PLN",
    variant: r.variant || "",
    badge: r.badge || "",
    description: r.description || "",
    stock: r.stock || "",
    stock_status: r.stock_status || stockStatusFrom(r.stock),
    is_published: r.is_published ?? 1,
    sort_order: r.sort_order ?? 0,
    image_url: r.image_url || "",
    full_image_url: (r.image_url && !hasBase64Image(r.image_url))
      ? (r.image_url.startsWith("http") ? r.image_url : `https://mixhurtwolka.shop${r.image_url.startsWith("/") ? "" : "/"}${r.image_url}`)
      : "",
    created_at: r.created_at ?? 0,
    updated_at: r.updated_at ?? 0,
    bot_reply_mode: r.bot_reply_mode || "ASK_ADMIN",
    bot_keywords: r.bot_keywords || "",
    bot_note: r.bot_note || "",
    bot_check_status: "",
    sync_action: "KEEP",
    sync_status: "DA DONG BO",
    last_synced_at: new Date().toISOString(),
    sync_error: "",
    internal_note: r.internal_note || "",
  }));

  return c.json({
    ok: true,
    total,
    offset,
    limit,
    hasMore,
    nextCursor,
    items,
  });
});

// POST /api/internal/sheets/products/batch — cap nhat hang tu Google Sheet
app.post("/api/internal/sheets/products/batch", async (c) => {
  const denied = await internalAuth(c);
  if (denied) return denied;

  const db = c.env.DB;
  let body: {
    items?: unknown;
    confirmDelete?: unknown;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "JSON khong hop le" }, 400);
  }

  const items = Array.isArray(body.items) ? body.items : [];
  const confirmDelete = body.confirmDelete === true;
  if (items.length === 0) return c.json({ error: "Danh sach items trong" }, 400);
  if (items.length > 200) return c.json({ error: "Toi da 200 dong/lan" }, 400);

  const now = Date.now();
  const results: Array<{ sku: string; id: string; action: string; ok: boolean; error?: string }> = [];
  let hasWrite = false;

  for (const it of items) {
    const sku = String(it.sku || "").trim();
    const id = String(it.id || "").trim() || undefined;
    const action = String(it.sync_action || "KEEP").toUpperCase();
    if (!sku && !id) {
      results.push({ sku, id: id || "", action, ok: false, error: "Thieu sku va id" });
      continue;
    }

    // Tim hang ton tai theo id hoac sku
    let existingId: string | null = null;
    try {
      const found = await db
        .prepare(`SELECT id FROM products WHERE id = ? OR UPPER(TRIM(sku)) = UPPER(TRIM(?)) LIMIT 1`)
        .bind(id || sku, id || sku)
        .first<{ id: string }>();
      existingId = found?.id || null;
    } catch {
      // bo qua
    }

    try {
      switch (action) {
        case "KEEP": {
          results.push({ sku, id: existingId || id || "", action, ok: true });
          break;
        }
        case "PUSH_PRICE": {
          if (!existingId) {
            results.push({ sku, id: id || "", action, ok: false, error: "Khong tim thay trong D1" });
            break;
          }
          const pp = isValidPrice(it.pack_price) ? it.pack_price : null;
          const mfp = isValidPrice(it.min_floor_price) ? it.min_floor_price : null;
          if (pp != null && mfp != null && pp < mfp) {
            results.push({ sku, id: existingId, action, ok: false, error: "pack_price < min_floor_price" });
            break;
          }
          await db.prepare(
            `UPDATE products SET pack_price = COALESCE(?, pack_price), min_floor_price = COALESCE(?, min_floor_price), stock = COALESCE(?, stock), stock_status = COALESCE(?, stock_status), bot_reply_mode = COALESCE(?, bot_reply_mode), bot_keywords = COALESCE(?, bot_keywords), bot_note = COALESCE(?, bot_note), updated_at = ? WHERE id = ?`
          )
            .bind(pp, mfp, it.stock ?? null, it.stock_status ?? null, it.bot_reply_mode ?? null, it.bot_keywords ?? null, it.bot_note ?? null, now, existingId)
            .run();
          hasWrite = true;
          results.push({ sku, id: existingId, action, ok: true });
          break;
        }
        case "PUSH_FULL": {
          const pp = isValidPrice(it.pack_price) ? it.pack_price : null;
          const mfp = isValidPrice(it.min_floor_price) ? it.min_floor_price : null;
          if (pp != null && mfp != null && pp < mfp) {
            results.push({ sku, id: id || "", action, ok: false, error: "pack_price < min_floor_price" });
            break;
          }
          const imageUrl = String(it.image_url || "");
          if (hasBase64Image(imageUrl)) {
            results.push({ sku, id: id || "", action, ok: false, error: "Anh base64 khong duoc phep" });
            break;
          }
          const newId = id || `prod_${sku || Date.now()}`;
          if (existingId) {
            await db.prepare(
              `UPDATE products SET sku = ?, category = ?, name = ?, pack_size = ?, pack_price = ?, variant = ?, badge = ?, stock = ?, image_url = ?, description = ?, sort_order = ?, updated_at = ?, min_floor_price = ?, units_per_pack = ?, name_pl = ?, bot_reply_mode = ?, bot_keywords = ?, bot_note = ?, internal_note = ? WHERE id = ?`
            )
              .bind(
                sku, it.category ?? "", it.name ?? "", Number(it.pack_size) || 1, pp,
                it.variant ?? "", it.badge ?? "", it.stock ?? "", imageUrl, it.description ?? "",
                Number(it.sort_order) || 0, now, mfp, Number(it.units_per_pack) || 1,
                it.name_pl ?? "", it.bot_reply_mode ?? "ASK_ADMIN", it.bot_keywords ?? "",
                it.bot_note ?? "", it.internal_note ?? "", existingId
              )
              .run();
          } else {
            await db.prepare(
              `INSERT INTO products (id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at, is_published, min_floor_price, units_per_pack, name_pl, bot_reply_mode, bot_keywords, bot_note, internal_note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`
            )
              .bind(
                newId, sku, it.category ?? "", it.name ?? "", Number(it.pack_size) || 1, pp,
                it.variant ?? "", it.badge ?? "", it.stock ?? "", imageUrl, it.description ?? "",
                Number(it.sort_order) || 0, now, now, mfp, Number(it.units_per_pack) || 1,
                it.name_pl ?? "", it.bot_reply_mode ?? "ASK_ADMIN", it.bot_keywords ?? "",
                it.bot_note ?? "", it.internal_note ?? ""
              )
              .run();
          }
          hasWrite = true;
          results.push({ sku, id: newId, action, ok: true });
          break;
        }
        case "PUBLISH": {
          if (!existingId) {
            // Insert moi tu EXTRA_JSON roi doi is_published = 1
            const newId = id || `prod_${sku || Date.now()}`;
            await db.prepare(
              `INSERT INTO products (id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at, is_published) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
            )
              .bind(
                newId, sku, it.category ?? "", it.name ?? "", Number(it.pack_size) || 1,
                isValidPrice(it.pack_price) ? it.pack_price : null,
                it.variant ?? "", it.badge ?? "", it.stock ?? "", String(it.image_url || ""),
                it.description ?? "", Number(it.sort_order) || 0, now, now
              )
              .run();
            hasWrite = true;
            results.push({ sku, id: newId, action, ok: true });
          } else {
            await db.prepare("UPDATE products SET is_published = 1, updated_at = ? WHERE id = ?")
              .bind(now, existingId)
              .run();
            hasWrite = true;
            results.push({ sku, id: existingId, action, ok: true });
          }
          break;
        }
        case "UNPUBLISH": {
          if (!existingId) {
            results.push({ sku, id: id || "", action, ok: false, error: "Khong tim thay trong D1" });
            break;
          }
          await db.prepare("UPDATE products SET is_published = 0, updated_at = ? WHERE id = ?")
            .bind(now, existingId)
            .run();
          hasWrite = true;
          results.push({ sku, id: existingId, action, ok: true });
          break;
        }
        case "DELETE": {
          if (!confirmDelete) {
            results.push({ sku, id: id || "", action, ok: false, error: "Can confirmDelete=true de xoa" });
            break;
          }
          if (!existingId) {
            results.push({ sku, id: id || "", action, ok: false, error: "Khong tim thay trong D1" });
            break;
          }
          await deleteProductsAndMedia(c.env, [existingId]);
          hasWrite = true;
          results.push({ sku, id: existingId, action, ok: true });
          break;
        }
        default: {
          results.push({ sku, id: id || "", action, ok: false, error: "Action khong ho tro" });
        }
      }
    } catch (err) {
      results.push({
        sku,
        id: id || "",
        action,
        ok: false,
        error: err instanceof Error ? err.message : "Loi khong xac dinh",
      });
    }
  }

  if (hasWrite) {
    purgeBootstrapCache(
      c,
      results.filter((result) => result.ok).flatMap((result) => [result.id, result.sku]),
    );
  }

  return c.json({ ok: true, results, processed: results.length });
});

// GET /api/internal/bot/price — tra gia voi bot AI
app.get("/api/internal/bot/price", async (c) => {
  const denied = await internalAuth(c);
  if (denied) return denied;

  const sku = normalizeSku(c.req.query("sku") || "");
  if (!sku) return c.json({ error: "Thieu sku" }, 400);

  const db = c.env.DB;
  const row = await db
    .prepare(
      `SELECT id, sku, category, name, name_pl, pack_size, units_per_pack, pack_price, min_floor_price, stock, stock_status, bot_reply_mode, bot_keywords, bot_note, is_published FROM products WHERE UPPER(TRIM(sku)) = ? LIMIT 1`
    )
    .bind(sku)
    .first<ProductRow>();

  if (!row) {
    return c.json({
      found: false,
      sku_upper: sku,
      sku: "",
      decision: "NOT_FOUND",
    });
  }

  const pack_price = row.pack_price ?? null;
  const min_floor_price = row.min_floor_price ?? null;
  const unit_price = (row.pack_size && row.pack_size > 0 && pack_price)
    ? Math.round((pack_price / row.pack_size) * 100) / 100
    : null;
  const stock_status = row.stock_status || stockStatusFrom(row.stock);
  const decision = botDecision(
    true,
    stock_status,
    pack_price,
    min_floor_price,
    null,
    row.bot_reply_mode || "ASK_ADMIN",
  );

  let suggestedReplyPl = "";
  if (decision === "ASK_ADMIN" || decision === "BELOW_FLOOR_ASK_ADMIN" || decision === "NOT_FOUND") {
    suggestedReplyPl =
      `Zapytaj o cenę hurtową — napisz na Messenger (${MESSENGER_URL}) lub odwiedź mixhurtwolka.shop.`;
  } else if (decision === "OUT_OF_STOCK") {
    suggestedReplyPl =
      `Produkt jest wyprzedany. Zapytaj o dostępność na Messenger (${MESSENGER_URL}).`;
  } else {
    suggestedReplyPl =
      `Cena hurtowa: ${pack_price?.toFixed(2)} PLN za opakowanie. Napisz na Messenger (${MESSENGER_URL}).`;
  }

  return c.json({
    found: true,
    sku_upper: normalizeSku(row.sku),
    sku: row.sku,
    name: row.name || "",
    name_pl: row.name_pl || row.name,
    pack_size: row.pack_size ?? 0,
    units_per_pack: row.units_per_pack ?? 1,
    pack_price,
    unit_price,
    min_floor_price,
    currency: "PLN",
    stock: row.stock || "",
    stock_status,
    is_published: row.is_published ?? 1,
    bot_reply_mode: row.bot_reply_mode || "ASK_ADMIN",
    bot_note: row.bot_note || "",
    decision,
    suggestedReplyPl,
  });
});

// POST /api/internal/bot/check-cart — kiem tra gio hang cho bot
app.post("/api/internal/bot/check-cart", async (c) => {
  const denied = await internalAuth(c);
  if (denied) return denied;

  const db = c.env.DB;
  let body: { items?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "JSON khong hop le" }, 400);
  }

  const items = Array.isArray(body.items) ? body.items : [];
  if (items.length === 0) return c.json({ error: "Danh sach items trong" }, 400);

  const results = [];
  for (const it of items) {
    const sku = normalizeSku(it.sku || "");
    const qty = Number(it.qty) || 1;
    const offered = isValidPrice(it.offered_price) ? it.offered_price : null;

    const row = await db
      .prepare(
        `SELECT id, sku, name, pack_size, units_per_pack, pack_price, min_floor_price, stock, stock_status, bot_reply_mode, is_published FROM products WHERE UPPER(TRIM(sku)) = ? LIMIT 1`
      )
      .bind(sku)
      .first<ProductRow>();

    if (!row) {
      results.push({ sku, qty, found: false, decision: "NOT_FOUND" });
      continue;
    }

    const pack_price = row.pack_price ?? null;
    const min_floor_price = row.min_floor_price ?? null;
    const stock_status = row.stock_status || stockStatusFrom(row.stock);
    const decision = botDecision(
      true,
      stock_status,
      pack_price,
      min_floor_price,
      offered,
      row.bot_reply_mode || "ASK_ADMIN",
    );

    results.push({
      sku,
      qty,
      found: true,
      name: row.name || "",
      pack_size: row.pack_size ?? 0,
      pack_price,
      min_floor_price,
      stock: row.stock || "",
      stock_status,
      is_published: row.is_published ?? 1,
      bot_reply_mode: row.bot_reply_mode || "ASK_ADMIN",
      decision,
      line_total: pack_price ? Math.round(pack_price * qty * 100) / 100 : null,
    });
  }

  return c.json({ ok: true, results });
});

// POST /api/internal/bot/order-log — chuyen don tu Bot AI sang Google Sheet
app.post("/api/internal/bot/order-log", async (c) => {
  const denied = await internalAuth(c);
  if (denied) return denied;

  const webhookUrl = (c.env as any).SHEETS_LOG_WEBHOOK_URL || "";
  if (!webhookUrl) return c.json({ error: "Chua cau hinh SHEETS_LOG_WEBHOOK_URL" }, 500);

  let body: Record<string, unknown>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "JSON khong hop le" }, 400);
  }

  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      return c.json({ error: `Webhook tra ve ${res.status}` }, 502);
    }
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : "Loi gui webhook" }, 502);
  }
});

// ============================================================================
// Dynamic OpenGraph / Twitter / SEO + JSON-LD metadata injection on root HTML requests (?produkt= / ?kategoria=)
function serializeSafeJsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function injectSeoMetadata(
  res: Response,
  meta: {
    title: string;
    description: string;
    url: string;
    image?: string;
    ogType?: string;
    jsonLd?: Record<string, unknown> | Array<Record<string, unknown>>;
  },
): Response {
  if (typeof HTMLRewriter === "undefined") return res;
  const headers = new Headers(res.headers);
  headers.delete("etag");
  headers.set("Content-Type", "text/html; charset=utf-8");
  const cleanRes = new Response(res.body, { status: res.status, headers });
  const rewriter = new HTMLRewriter()
    .on("title", {
      element(el) {
        el.setInnerContent(meta.title);
      },
    })
    .on('meta[name="description"]', {
      element(el) {
        el.setAttribute("content", meta.description);
      },
    })
    .on('meta[property="og:title"]', {
      element(el) {
        el.setAttribute("content", meta.title);
      },
    })
    .on('meta[property="og:description"]', {
      element(el) {
        el.setAttribute("content", meta.description);
      },
    })
    .on('meta[property="og:url"]', {
      element(el) {
        el.setAttribute("content", meta.url);
      },
    })
    .on('meta[name="twitter:title"]', {
      element(el) {
        el.setAttribute("content", meta.title);
      },
    })
    .on('meta[name="twitter:description"]', {
      element(el) {
        el.setAttribute("content", meta.description);
      },
    })
    .on('link[rel="canonical"]', {
      element(el) {
        el.setAttribute("href", meta.url);
      },
    });
  if (meta.ogType) {
    const ogType = meta.ogType;
    rewriter.on('meta[property="og:type"]', {
      element(el) {
        el.setAttribute("content", ogType);
      },
    });
  }
  if (meta.image) {
    const imageUrl = meta.image;
    rewriter
      .on('meta[property="og:image"]', {
        element(el) {
          el.setAttribute("content", imageUrl);
        },
      })
      .on('meta[name="twitter:image"]', {
        element(el) {
          el.setAttribute("content", imageUrl);
        },
      });
  }
  if (meta.jsonLd) {
    const blocks = Array.isArray(meta.jsonLd) ? meta.jsonLd : [meta.jsonLd];
    const scriptsHtml = blocks
      .map((obj) => `\n    <script type="application/ld+json">${serializeSafeJsonLd(obj)}</script>`)
      .join("");
    rewriter.on("head", {
      element(el) {
        el.append(scriptsHtml, { html: true });
      },
    });
  }
  return rewriter.transform(cleanRes);
}

app.post("/api/admin/fb/preview", async (c) => {
  if (!(await isAuthenticatedAdmin(c))) return c.json({ error: "Unauthorized" }, 401);
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Nieprawidłowy format JSON." }, 400);
  }
  const rawHistory = Array.isArray(body.history) ? body.history : [];
  const result = validateFacebookPost({
    main: String(body.main ?? ""),
    firstComment: String(body.firstComment ?? ""),
    history: rawHistory.map((h) => ({
      publishedAt: Number((h as { publishedAt?: number }).publishedAt ?? 0),
      sku: (h as { sku?: string | null }).sku ?? null,
      category: (h as { category?: string | null }).category ?? null,
    })),
    now: body.now ? Number(body.now) : undefined,
  });
  return c.json({
    ok: result.ok,
    score: result.score,
    issues: result.issues,
    metrics: result.metrics,
  });
});

app.post("/api/broker/merkandi", async (c) => {
  const expected = String(c.env.BOT_API_TOKEN ?? "");
  const provided = c.req.header("X-Broker-Token") ?? "";
  const tokenOk = Boolean(expected && provided && (await constantTimeEquals(provided, expected)));
  const adminOk = !tokenOk && isAllowedAdminOrigin(c.req.raw) && (await isAuthenticatedAdmin(c));
  if (!tokenOk && !adminOk) {
    return c.json({ error: "Unauthorized" }, 401);
  }
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ error: "Nieprawidłowy format JSON." }, 400);
    }
    const xml = String(body.xml ?? "");
  if (!xml) return c.json({ error: "Brak treści XML." }, 400);
  const parsed = parseMerkandiFeed(xml);
  return c.json({
    ok: true,
    count: parsed.items.length,
    ignoredPriceTags: parsed.ignoredPriceTags,
    ignoredImageCount: parsed.ignoredImageCount,
    items: parsed.items.slice(0, 50).map((i) => ({
      sku: i.sku,
      name: i.name,
      imageCount: i.imageUrls.length,
    })),
  });
});

app.post("/api/broker/orders/evaluate", async (c) => {
  const expected = String(c.env.BOT_API_TOKEN ?? "");
  const provided = c.req.header("X-Broker-Token") ?? "";
  const tokenOk = Boolean(expected && provided && (await constantTimeEquals(provided, expected)));
  const adminOk = !tokenOk && isAllowedAdminOrigin(c.req.raw) && (await isAuthenticatedAdmin(c));
  if (!tokenOk && !adminOk) {
    return c.json({ error: "Unauthorized" }, 401);
  }
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ error: "Nieprawidłowy format JSON." }, 400);
    }
    const rawProducts = Array.isArray(body.products) ? body.products : [];
  const rawItems = Array.isArray(body.items) ? body.items : [];
  const evaluation = evaluateBrokerOrder({
    orderCode: String(body.orderCode ?? ""),
    items: rawItems.map((i) => ({
      productId: String((i as { productId?: string }).productId ?? ""),
      cartons: Number((i as { cartons?: number }).cartons ?? 0),
    })),
    products: rawProducts.map((p) => ({
      id: String((p as { id?: string }).id ?? ""),
      pack_price: Number((p as { pack_price?: number }).pack_price ?? 0),
      min_floor_price:
        (p as { min_floor_price?: number | null }).min_floor_price ?? null,
    })),
    existingOrderCodes: new Set(Array.isArray(body.existingOrderCodes) ? body.existingOrderCodes.map(String) : []),
  });
  return c.json(evaluation, evaluation.ok ? 200 : 422);
});

// Fallback for non-API routes -> delegate to Static Assets (SPA handling + dynamic SEO across ~15,000+ products)
app.all("*", async (c) => {
  if (c.req.path === "/api" || c.req.path.startsWith("/api/")) {
    return c.json({ error: "Not found" }, 404);
  }
  if (c.req.path !== "/") {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  const prodId = (c.req.query("produkt") || "").trim();
  const cat = (c.req.query("kategoria") || "").trim();
  // Plain GET / fast-path: zero catalog/D1/cache work
  if (!prodId && !cat) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  // Short-circuit invalid categories BEFORE any D1/catalog/cache work
  if (!prodId && !VALID_CATEGORIES.has(cat)) {
    return c.env.ASSETS.fetch(c.req.raw);
  }

  const isGet = c.req.method === "GET";
  const bypassSeoCache = hasPrivateAuthSignals(c);
  const edgeCache =
    typeof caches !== "undefined" ? (caches as unknown as { default?: Cache }).default : undefined;
  const seoCacheKey =
    isGet && !bypassSeoCache
      ? new Request(
          prodId
            ? `https://mixhurtwolka.shop/__cache/seo/p/${encodeURIComponent(prodId)}`
            : `https://mixhurtwolka.shop/__cache/seo/c/${encodeURIComponent(cat)}`,
        )
      : null;

  if (edgeCache && seoCacheKey) {
    try {
      const cached = await edgeCache.match(seoCacheKey);
      if (cached) {
        const headers = new Headers(cached.headers);
        headers.set("Cache-Control", PUBLIC_CATALOG_CACHE_CONTROL);
        return new Response(cached.body, { status: cached.status, headers });
      }
    } catch {
      // Ignore cache API errors in local/test environments
    }
  }

  const assetRes = await c.env.ASSETS.fetch(c.req.raw);
  const contentType = assetRes.headers.get("content-type") || "";
  if (!contentType.includes("text/html")) {
    return assetRes;
  }

  const cacheAndReturnSeo = (htmlRes: Response, targetKey: Request | null): Response => {
    const shouldCache = Boolean(edgeCache && targetKey && htmlRes.status === 200);
    const headers = new Headers(htmlRes.headers);
    headers.set(
      "Cache-Control",
      shouldCache ? PUBLIC_CATALOG_CACHE_CONTROL : bypassSeoCache ? "no-store" : PUBLIC_CATALOG_CACHE_CONTROL,
    );
    const response = new Response(htmlRes.body, {
      status: htmlRes.status,
      statusText: htmlRes.statusText,
      headers,
    });
    if (shouldCache && edgeCache && targetKey) {
      try {
        c.executionCtx.waitUntil(edgeCache.put(targetKey, response.clone()));
      } catch {
        // Ignore cache API errors in local/test environments
      }
    }
    return response;
  };

  try {
    if (prodId) {
      const p = await findPublicProductByIdOrSku(c, prodId);
      if (p) {
        const safeName = sanitizePublicCatalogText(p.name);
        const safeCat = sanitizePublicCatalogText(p.category || "Ogólne");
        const safeSku = sanitizePublicCatalogText(p.sku || p.id);
        const productUrl = `https://mixhurtwolka.shop/?produkt=${encodeURIComponent(p.id)}`;
        const catUrl = `https://mixhurtwolka.shop/?kategoria=${encodeURIComponent(safeCat)}`;
        const proxiedImg = toPublicProductImageUrl(p.imageUrl || "", p.sku, p.id);
        const img = proxiedImg
          ? proxiedImg.startsWith("http")
            ? proxiedImg
            : `https://mixhurtwolka.shop${proxiedImg.startsWith("/") ? "" : "/"}${proxiedImg}`
          : "https://mixhurtwolka.shop/og-image.png";
        const priceNote = p.packPrice > 0 ? ` — ${p.packPrice.toFixed(2)} zł netto/pak.` : "";
        const description = `${safeCat} • Pakiet ${p.packSize} szt.${priceNote}. Wysyłka 24h PL i UE z Wólki Kosowskiej.`;
        const safeDesc = sanitizePublicCatalogText(p.desc || description) || description;
        const productJsonLd: Record<string, unknown> = {
          "@context": "https://schema.org",
          "@type": "Product",
          "@id": `${productUrl}#product`,
          url: productUrl,
          sku: safeSku,
          name: safeName,
          category: safeCat,
          image: [img],
          description: safeDesc,
          brand: { "@type": "Brand", name: "Mix Hurt Wolka" },
          offers: {
            "@type": "Offer",
            url: productUrl,
            priceCurrency: "PLN",
            price: Number(p.packPrice || 0).toFixed(2),
            priceValidUntil: new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10),
            availability:
              p.stock === "Wyprzedany"
                ? "https://schema.org/OutOfStock"
                : "https://schema.org/InStock",
            itemCondition: "https://schema.org/NewCondition",
            seller: {
              "@type": "Organization",
              name: "Mix Hurt Wolka",
              url: "https://mixhurtwolka.shop",
            },
          },
        };
        const breadcrumbJsonLd: Record<string, unknown> = {
          "@context": "https://schema.org",
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "Strona główna", item: "https://mixhurtwolka.shop/" },
            { "@type": "ListItem", position: 2, name: safeCat, item: catUrl },
            { "@type": "ListItem", position: 3, name: safeName, item: productUrl },
          ],
        };
        return cacheAndReturnSeo(
          injectSeoMetadata(assetRes, {
            title: `${safeName} — Hurtownia Mix Hurt Wolka`,
            description,
            url: productUrl,
            image: img,
            ogType: "product",
            jsonLd: [productJsonLd, breadcrumbJsonLd],
          }),
          seoCacheKey,
        );
      }
    }
    if (cat && VALID_CATEGORIES.has(cat)) {
      const catUrl = `https://mixhurtwolka.shop/?kategoria=${encodeURIComponent(cat)}`;
      let d1Count = 0;
      let d1CountOk = true;
      try {
        const countRow = await c.env.DB.prepare(
          "SELECT COUNT(*) AS n FROM public_catalog WHERE category = ?",
        )
          .bind(cat)
          .first<{ n: number }>();
        d1Count = Number(countRow?.n ?? 0);
      } catch {
        d1Count = 0;
        d1CountOk = false;
      }
      const shardMeta = await loadStaticShardMeta(c);
      const staticCount = shardMeta?.categoryCounts?.[cat] ?? 0;
      const catCount = d1Count + staticCount;
      const collectionJsonLd: Record<string, unknown> = {
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        name: `${cat} (hurt) — Mix Hurt Wolka`,
        url: catUrl,
        description: `Oferta hurtowa w kategorii ${cat} (${catCount} produktów) — pełne pakiety i kartony z Wólki Kosowskiej, wysyłka 24h PL i UE.`,
        mainEntity: {
          "@type": "ItemList",
          numberOfItems: catCount,
        },
      };
      const breadcrumbJsonLd: Record<string, unknown> = {
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Strona główna", item: "https://mixhurtwolka.shop/" },
          { "@type": "ListItem", position: 2, name: cat, item: catUrl },
        ],
      };
      // Only cache CollectionPage HTML under /__cache/seo/c/<cat> when not a missed ?produkt= fallback and D1 count succeeded
      const catCacheKey =
        isGet && !bypassSeoCache && !prodId && d1CountOk
          ? new Request(`https://mixhurtwolka.shop/__cache/seo/c/${encodeURIComponent(cat)}`)
          : null;
      return cacheAndReturnSeo(
        injectSeoMetadata(assetRes, {
          title: `${cat} (hurt) — Mix Hurt Wolka`,
          description: `Oferta hurtowa w kategorii ${cat} (${catCount} produktów) — pełne pakiety i kartony z Wólki Kosowskiej, wysyłka 24h PL i UE.`,
          url: catUrl,
          jsonLd: [collectionJsonLd, breadcrumbJsonLd],
        }),
        catCacheKey,
      );
    }
  } catch {
    // Serve original HTML safely if catalog lookup fails
  }
  return assetRes;
});

export default {
  fetch: app.fetch,
  scheduled,
} satisfies ExportedHandler<AppEnv>;
export { scheduled as onScheduled };
