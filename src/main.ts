import "./styles.css";
import { getTaxMode } from "./theme";
import { t, translateBadge, translateCategory, translateStock } from "./i18n";
import viberBridgeTemplate from "../tools/viber-desktop-bridge/viber_bridge.py?raw";

type LogoPosition =
  | "bottom-right"
  | "bottom-left"
  | "top-right"
  | "top-left"
  | "center"
  | "watermark-tile";

interface ViberConfig {
  enabled: boolean;
  groupsOnly: boolean;
  allowedGroups: string;
  autoPublish: boolean;
  markupPercent: number;
  priceRounding: number;
  defaultCategory: string;
  defaultPackSize: number;
  autoLogo: boolean;
  logoPosition: LogoPosition;
  logoOpacity: number;
  logoScale: number;
  hasBotToken: boolean;
  botTokenMask: string;
  bridgeToken: string;
}

interface ViberIngestItem {
  id: string;
  source: string;
  chatType: string;
  chatId: string;
  chatName: string;
  senderName: string;
  rawText: string;
  ocrText: string;
  rawImageUrl: string;
  watermarkedImageUrl: string;
  extracted: {
    name?: string;
    sku?: string;
    category?: string;
    packSize?: number;
    variant?: string;
    badge?: string;
    desc?: string;
    model?: string;
  };
  supplierPrice: number | null;
  finalPrice: number | null;
  markupPercent: number;
  status: string;
  statusReason: string;
  productId: string | null;
  createdAt: number;
}

interface Product {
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
  sortOrder?: number;
  createdAt?: number;
  isPublished?: number;
}

interface StoreSettings {
  storeName: string;
  whatsapp: string;
  messengerId: string;
  customLogoUrl: string;
  announcementText: string;
  promoCodes: Record<string, number>;
}

interface CartItem {
  productId: string;
  cartons: number;
}

interface OrderRecord {
  id: string;
  orderCode: string;
  channel: string;
  status: string;
  customerName: string;
  customerPhone: string;
  customerCity: string;
  deliveryMethod: string;
  notes: string;
  promoCode: string | null;
  totalCartons: number;
  totalPieces: number;
  subtotalPln: number;
  volumeDiscountPln: number;
  promoDiscountPln: number;
  totalPln: number;
  items: Array<{
    productId: string;
    sku: string;
    name: string;
    packSize: number;
    packPrice: number;
    cartons: number;
    pieces: number;
    lineTotal: number;
  }>;
  createdAt: number;
}

const OFFICIAL_LOGO_SVG = `
  <svg viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" class="w-full h-full">
    <path d="M40 43 V27 C40 16 55 16 55 27 V36" stroke="#18102D" stroke-width="5.2" stroke-linecap="round"/>
    <path d="M58 23 C63 23 66 26 66 32" stroke="#FF7A00" stroke-width="4.5" stroke-linecap="round"/>
    <polygon points="18,45 60,25 102,45 60,65" fill="#FFFFFF" stroke="#18102D" stroke-width="5" stroke-linejoin="round"/>
    <polygon points="34,37.4 45,32.1 76,47.2 65,52.5" fill="#FFB800"/>
    <polygon points="18,45 60,65 60,104 18,84" fill="#18102D" stroke="#18102D" stroke-width="5" stroke-linejoin="round"/>
    <polygon points="33,52.2 44,57.5 44,71.5 33,66.2" fill="#FF7A00"/>
    <line x1="25" y1="74" x2="38" y2="80.2" stroke="#FFB800" stroke-width="3.6" stroke-linecap="round"/>
    <line x1="25" y1="81" x2="34" y2="85.3" stroke="#FF7A00" stroke-width="3.6" stroke-linecap="round"/>
    <path d="M56 49 V31 C56 18 75 18 75 31 V46" stroke="#18102D" stroke-width="5.2" stroke-linecap="round"/>
    <circle cx="75" cy="46.5" r="3" fill="#FF7A00"/>
    <path d="M58 66 L82 50 L106 66 V104 H58 V66 Z" fill="#FFFFFF" stroke="#18102D" stroke-width="5" stroke-linejoin="round"/>
    <rect x="66" y="74" width="32" height="30" rx="2" fill="#18102D"/>
    <rect x="70" y="78" width="24" height="5" rx="1" fill="#FFB800"/>
    <rect x="70" y="92" width="10" height="10" rx="1" fill="#FF7A00"/>
    <rect x="83" y="86" width="11" height="16" rx="1" fill="#FFB800"/>
  </svg>
`;

const CATEGORY_LIST = [
  { id: "Wszystkie", label: "Wszystkie kategorie" },
  { id: "Odzież", label: "🧥 Odzież" },
  { id: "Odzież (inne)", label: "👕 Odzież (inne)" },
  { id: "Piżamy i Bielizna", label: "🌙 Piżamy i Bielizna" },
  { id: "Obuwie", label: "🥾 Obuwie" },
  { id: "Torebki i Plecaki", label: "👜 Torebki i Plecaki" },
  { id: "Biżuteria", label: "💍 Biżuteria" },
  { id: "Rękawiczki", label: "🧤 Rękawiczki" },
  { id: "Skarpety", label: "🧦 Skarpety & Rajstopy" },
  { id: "Akcesoria", label: "🧣 Akcesoria" },
  { id: "Perfumy, Kosmetyki i Zapachy", label: "🧴 Perfumy, Kosmetyki i Zapachy" },
  { id: "AGD", label: "🏠 AGD i Elektronika" },
  { id: "Zabawki", label: "🧸 Zabawki" },
  { id: "Prezenty", label: "🎁 Prezenty" },
  { id: "Kolekcja Świąteczna", label: "🎄 Kolekcja Świąteczna" },
  { id: "Palety i Kartony", label: "📦 Palety i Kartony" },
];

interface ImageSearchAnalysis {
  summary: string;
  category: string;
  productType: string;
  keywords: string[];
  colors: string[];
  material: string;
  detectedSku: string;
  aiUsed: boolean;
  model: string;
}

interface ImageSearchMatch {
  productId: string;
  score: number;
  matchPercent: number;
  matchedTerms: string[];
  matchType?: "exact" | "similar";
  isExact?: boolean;
}

const DEFAULT_PAGE_SIZE = 24;
const ALL_PAGE_SIZE = 999_999;
const ALL_BATCH_SIZE = 200;
const VALID_PAGE_SIZES = new Set([24, 48, 96, 200, ALL_PAGE_SIZE]);

const state: {
  products: Product[];
  settings: StoreSettings;
  cart: CartItem[];
  promoCode: string | null;
  category: string;
  currentPage: number;
  pageSize: number;
  expandedCategory: string;
  productGroup: string;
  visibleCount: number;
  search: string;
  sort: string;
  viewMode: "grid" | "table";
  cardQty: Record<string, number>;
  isAdmin: boolean;
  orders: OrderRecord[];
  pendingImageUrl: string;
  qvQty: number;
  qvProductId: string | null;
  viberConfig: ViberConfig;
  viberItems: ViberIngestItem[];
  viberStats: { total: number; published: number; drafts: number; skipped: number };
  viberCapabilities: { ai: boolean; images: boolean };
  viberEndpoints: { webhookUrl: string; ingestUrl: string };
  viberRawDataUrl: string;
  viberWatermarkedDataUrl: string;
  imageSearch: {
    active: boolean;
    pendingDataUrl: string;
    activeDataUrl: string;
    loading: boolean;
    hasExactMatch: boolean;
    analysis: ImageSearchAnalysis | null;
    matches: ImageSearchMatch[];
    scoreById: Record<string, ImageSearchMatch>;
  };
} = {
  products: [],
  settings: {
    storeName: "Mix Hurt Wolka",
    whatsapp: "48880659992",
    messengerId: "61597170003642",
    customLogoUrl: "",
    announcementText:
      "Wysyłka 24h PL & UE • DPD / InPost / COD • Wólka Kosowska • Kartony i Palety",
    promoCodes: { HURT5: 5, SWIETA: 10 },
  },
  cart: [],
  promoCode: null,
  category: "Wszystkie",
  expandedCategory: "",
  productGroup: "Wszystkie",
  currentPage: 1,
  pageSize: DEFAULT_PAGE_SIZE,
  visibleCount: DEFAULT_PAGE_SIZE,
  search: "",
  sort: "featured",
  viewMode: "grid",
  cardQty: {},
  isAdmin: false,
  orders: [],
  pendingImageUrl: "",
  qvQty: 1,
  qvProductId: null,
  viberConfig: {
    enabled: true,
    groupsOnly: true,
    allowedGroups: "",
    autoPublish: true,
    markupPercent: 0,
    priceRounding: 0,
    defaultCategory: "Odzież",
    defaultPackSize: 6,
    autoLogo: true,
    logoPosition: "bottom-right",
    logoOpacity: 0.9,
    logoScale: 0.24,
    hasBotToken: false,
    botTokenMask: "",
    bridgeToken: "",
  },
  viberItems: [],
  viberStats: { total: 0, published: 0, drafts: 0, skipped: 0 },
  viberCapabilities: { ai: false, images: false },
  viberEndpoints: { webhookUrl: "", ingestUrl: "" },
  viberRawDataUrl: "",
  viberWatermarkedDataUrl: "",
  imageSearch: {
    active: false,
    pendingDataUrl: "",
    activeDataUrl: "",
    loading: false,
    hasExactMatch: false,
    analysis: null,
    matches: [],
    scoreById: {},
  },
};

// Admin "Danh sách sản phẩm" UI state (bulk select, filter, pagination)
const ADMIN_MANAGE_PAGE_SIZE = 50;
let adminManageSelected = new Set<string>();
let adminManageFilter: "all" | "published" | "unpublished" = "all";
let adminManagePage = 1;

function escapeHtml(raw: unknown): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function recordInteraction(productId: string, action: string, source = "shop", meta: Record<string, unknown> = {}) {
  try {
    const metaJson = JSON.stringify(meta);
    const res = await fetch("/api/hothit/interaction", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ product_id: productId, action, source, meta_json: metaJson }),
    });
    if (!res.ok) {
      // Silent fail - interaction tracking should not break UX
      console.warn("[hothit] interaction tracking failed:", res.status);
    }
  } catch {
    // Silent fail
  }
}

const CLIENT_MAX_MEDIA_BYTES = 710 * 1024;
let cachedWebpEncodeSupport: boolean | null = null;

function supportsWebpEncoding(): boolean {
  if (cachedWebpEncodeSupport !== null) return cachedWebpEncodeSupport;
  try {
    const testCanvas = document.createElement("canvas");
    testCanvas.width = 2;
    testCanvas.height = 2;
    cachedWebpEncodeSupport = testCanvas.toDataURL("image/webp", 0.9).startsWith("data:image/webp");
  } catch {
    cachedWebpEncodeSupport = false;
  }
  return cachedWebpEncodeSupport;
}

function upgradeExternalThumbUrl(url: string): { hdUrl: string; rawUrl: string } {
  const trimmed = (url || "").trim();
  if (!trimmed.startsWith("https://") && !trimmed.startsWith("http://")) {
    return { hdUrl: trimmed, rawUrl: trimmed };
  }
  // Strip small WordPress/WooCommerce thumbnail suffixes like -150x150, -300x300, -300x225
  const upgraded = trimmed.replace(
    /-(\d{2,3})x(\d{2,3})(\.(?:jpe?g|png|webp))(?=$|[?#])/i,
    (full, wStr, hStr, ext) => {
      const w = Number.parseInt(wStr, 10);
      const h = Number.parseInt(hStr, 10);
      return w < 600 && h < 600 ? ext : full;
    },
  );
  return { hdUrl: upgraded, rawUrl: trimmed };
}

function safeImageSrc(url: string): string {
  const trimmed = (url || "").trim();
  if (!trimmed) return "";
  if (
    trimmed.startsWith("/api/media/") ||
    trimmed.startsWith("/pimg/") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://")
  ) {
    const { hdUrl } = upgradeExternalThumbUrl(trimmed);
    const separator = hdUrl.includes("?") ? "&" : "?";
    return `${hdUrl}${separator}v=fhd1`;
  }
  return "";
}

function safeRawImageSrc(url: string): string {
  const trimmed = (url || "").trim();
  if (!trimmed) return "";
  if (
    trimmed.startsWith("/api/media/") ||
    trimmed.startsWith("/pimg/") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://")
  ) {
    return trimmed;
  }
  return "";
}

function classifyImageResolution(w: number, h: number): {
  tier: "FULL HD" | "HD" | "SD";
  badgeClass: string;
} {
  const maxDim = Math.max(w || 0, h || 0);
  if (maxDim >= 1080) {
    return {
      tier: "FULL HD",
      badgeClass: "bg-emerald-500 text-white",
    };
  }
  if (maxDim >= 800) {
    return {
      tier: "HD",
      badgeClass: "bg-amberbrand-500 text-navy-900",
    };
  }
  return {
    tier: "SD",
    badgeClass: "bg-slate-600 text-white",
  };
}

function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx < 0) return 0;
  return Math.floor(((dataUrl.length - commaIdx - 1) * 3) / 4);
}

function encodeCanvasFullHd(
  sourceCanvas: HTMLCanvasElement,
  preferredMime: "image/webp" | "image/jpeg" | "image/png" = "image/webp",
  maxBytes = CLIENT_MAX_MEDIA_BYTES,
): string {
  const useWebp = supportsWebpEncoding();
  if (preferredMime === "image/png") {
    const pngUrl = sourceCanvas.toDataURL("image/png");
    if (estimateDataUrlBytes(pngUrl) <= maxBytes) return pngUrl;
    if (useWebp) {
      for (const q of [0.95, 0.9, 0.85]) {
        const webpUrl = sourceCanvas.toDataURL("image/webp", q);
        if (estimateDataUrlBytes(webpUrl) <= maxBytes) return webpUrl;
      }
    }
  }

  const targetMime =
    preferredMime === "image/jpeg"
      ? "image/jpeg"
      : useWebp
        ? "image/webp"
        : "image/jpeg";

  let currentCanvas = sourceCanvas;
  for (let pass = 0; pass < 3; pass++) {
    for (const q of [0.92, 0.88, 0.84, 0.78]) {
      const encoded = currentCanvas.toDataURL(targetMime, q);
      if (estimateDataUrlBytes(encoded) <= maxBytes) {
        return encoded;
      }
    }
    const nextW = Math.max(640, Math.round(currentCanvas.width * 0.85));
    const nextH = Math.max(640, Math.round(currentCanvas.height * 0.85));
    if (nextW === currentCanvas.width && nextH === currentCanvas.height) break;
    const resized = document.createElement("canvas");
    resized.width = nextW;
    resized.height = nextH;
    const rctx = resized.getContext("2d");
    if (!rctx) break;
    rctx.imageSmoothingEnabled = true;
    rctx.imageSmoothingQuality = "high";
    rctx.drawImage(currentCanvas, 0, 0, nextW, nextH);
    currentCanvas = resized;
  }

  return currentCanvas.toDataURL(targetMime, 0.76);
}

const VAT_RATE = 0.23;

function formatBasePLN(val: number): string {
  return (
    Number(val || 0)
      .toFixed(2)
      .replace(".", ",")
      .replace(/\B(?=(\d{3})+(?!\d))/g, " ") + " zł"
  );
}

function formatPLN(val: number): string {
  return formatBasePLN(val) + " netto";
}

function getGrossPrice(netVal: number): number {
  return Math.round(Number(netVal || 0) * (1 + VAT_RATE) * 100) / 100;
}

function formatGrossPLN(netVal: number): string {
  return formatBasePLN(getGrossPrice(netVal)) + " brutto";
}

function isBruttoMode(): boolean {
  return getTaxMode() === "brutto";
}

function getDisplayPrice(netVal: number): number {
  return isBruttoMode() ? getGrossPrice(netVal) : Number(netVal || 0);
}

function getTaxLabel(): string {
  return isBruttoMode() ? t("price_gross_label") : t("price_net_label");
}

function getVatSubLabel(): string {
  return isBruttoMode() ? t("price_with_vat") : t("price_no_vat");
}

function formatDisplayPLN(netVal: number): string {
  return `${formatBasePLN(getDisplayPrice(netVal))} ${getTaxLabel()}`;
}

/**
 * Wholesale pack breakdown: p.packPrice is the unit price (per szt./par).
 * Shows: unitPrice × N szt. = (unitPrice × N) /pak. (scaled by +23% VAT in Brutto mode).
 */
function formatPackBreakdownHtml(p: Product): string {
  const packSize = Math.max(1, getEffectivePackSize(p));
  const perUnit = Math.round(getDisplayPrice(p.packPrice) * 100) / 100;
  const totalPack = Math.round(perUnit * packSize * 100) / 100;
  return `<span class="pack-calc-line text-[11px] font-mono text-slate-600 font-semibold leading-tight">${formatBasePLN(perUnit)} × ${packSize} ${escapeHtml(t("unit_szt"))} = <strong class="text-navy-900">${formatBasePLN(totalPack)}</strong> <span class="text-[10px] font-sans font-bold text-slate-500">/${escapeHtml(t("pack_short"))}</span></span>`;
}

function syncStaticI18nAndTaxLabels(): void {
  const thPriceMain = document.getElementById("thPriceMain");
  if (thPriceMain) {
    thPriceMain.textContent = isBruttoMode() ? t("th_price_main_gross") : t("th_price_main_net");
  }
  const footerMetaTax = document.getElementById("footerMetaTax");
  if (footerMetaTax) {
    footerMetaTax.textContent = isBruttoMode() ? t("footer_meta_gross") : t("footer_meta_net");
  }
  const labelSumBase = document.getElementById("labelSumBase");
  if (labelSumBase) {
    labelSumBase.textContent = isBruttoMode() ? t("cart_sum_base_gross") : t("cart_sum_base_net");
  }
  const labelSumFinal = document.getElementById("labelSumFinal");
  if (labelSumFinal) {
    labelSumFinal.textContent = isBruttoMode() ? t("cart_sum_final_gross") : t("cart_sum_final_net");
  }
  const pageSizeSelect = document.getElementById("pageSizeSelect") as HTMLSelectElement | null;
  if (pageSizeSelect) {
    Array.from(pageSizeSelect.options).forEach((opt) => {
      if (opt.value === "all") {
        opt.textContent = t("all_products_btn");
      } else {
        opt.textContent = `${opt.value} ${t("per_page_suffix")}`;
      }
    });
  }
  const catAllOpt = document.querySelector<HTMLOptionElement>('#categorySelect option[value="Wszystkie"]');
  if (catAllOpt) catAllOpt.textContent = t("all_categories_opt");
  const grpAllOpt = document.querySelector<HTMLOptionElement>('#productGroupSelect option[value="Wszystkie"]');
  if (grpAllOpt) grpAllOpt.textContent = t("all_groups_opt");
}

function getUnitPrice(p: Product): number {
  return p.packPrice;
}

function getBadgeStyle(badge: string): string {
  if (badge === "NOWOŚĆ") return "bg-amberbrand-500 text-navy-900";
  if (badge === "BESTSELLER") return "bg-navy-900 text-white";
  if (badge === "HIT SEZONU") return "bg-rose-600 text-white";
  return "bg-navy-900 text-white";
}

function applyImageFallback(imgEl: HTMLImageElement, label: string) {
  const wrapper = document.createElement("div");
  wrapper.className =
    "w-full h-full bg-gradient-to-br from-navy-900 to-navy-800 flex flex-col items-center justify-center p-4 text-center";
  wrapper.innerHTML = `
    <div class="w-12 h-12 bg-white rounded-xl p-1.5 mb-2 shadow-sm">${OFFICIAL_LOGO_SVG}</div>
    <span class="text-[11px] font-bold tracking-wide text-white/90 line-clamp-1">${escapeHtml(label)}</span>
  `;
  imgEl.replaceWith(wrapper);
}

function wireImageFallback(imgEl: HTMLImageElement, label: string) {
  if (!imgEl.getAttribute("src")) {
    applyImageFallback(imgEl, label);
    return;
  }
  imgEl.addEventListener("error", () => {
    const rawFallback = imgEl.dataset.rawSrc || "";
    if (rawFallback && imgEl.getAttribute("src") !== rawFallback) {
      imgEl.dataset.rawSrc = "";
      imgEl.src = rawFallback;
      return;
    }
    applyImageFallback(imgEl, label);
  });
}

function showToast(msg: string, type: "success" | "error" = "success") {
  const c = document.getElementById("toastContainer");
  if (!c) return;
  const el = document.createElement("div");
  el.className = `pointer-events-auto bg-navy-900 text-white px-4 py-3 rounded-2xl shadow-xl text-xs sm:text-sm font-medium flex items-center justify-between gap-3 border ${
    type === "error" ? "border-rose-500/60" : "border-amberbrand-500/40"
  } animate-toast`;

  const left = document.createElement("div");
  left.className = "flex items-center gap-2.5";
  const icon = document.createElement("span");
  icon.className = `${type === "error" ? "text-rose-400" : "text-amberbrand-500"} font-bold`;
  icon.textContent = type === "error" ? "✕" : "✓";
  const text = document.createElement("span");
  text.textContent = msg;
  left.append(icon, text);
  el.appendChild(left);
  c.appendChild(el);

  setTimeout(() => {
    if (!el.parentNode) return;
    el.style.opacity = "0";
    el.style.transition = "opacity 0.25s";
    setTimeout(() => el.remove(), 250);
  }, 3400);
}

async function copyText(text: string, successMsg?: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      if (successMsg) showToast(successMsg);
      return true;
    }
  } catch {
    // Fallback below
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand("copy");
    if (successMsg) showToast(successMsg);
    return true;
  } catch {
    showToast("Nie udało się skopiować tekstu", "error");
    return false;
  } finally {
    document.body.removeChild(ta);
  }
}

function loadCartStorage() {
  try {
    const c = localStorage.getItem("mhw_cart_v3");
    const pr = localStorage.getItem("mhw_promo_v3");
    if (c) state.cart = JSON.parse(c) as CartItem[];
    if (pr) state.promoCode = JSON.parse(pr) as string | null;
  } catch {
    state.cart = [];
    state.promoCode = null;
  }
}

function saveCartStorage() {
  try {
    localStorage.setItem("mhw_cart_v3", JSON.stringify(state.cart));
    localStorage.setItem("mhw_promo_v3", JSON.stringify(state.promoCode));
  } catch {
    // Ignore storage failures
  }
}

function syncCardQty() {
  for (const p of state.products) {
    if (!state.cardQty[p.id]) state.cardQty[p.id] = 1;
  }
  // Remove cart items no longer present in catalog
  const validIds = new Set(state.products.map((p) => p.id));
  state.cart = state.cart.filter((item) => validIds.has(item.productId) && item.cartons > 0);
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, {
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
      signal: controller.signal,
      ...init,
    });
    clearTimeout(timeoutId);
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) {
      throw new Error(data.error || `Błąd serwera (${res.status})`);
    }
    return data;
  } catch (err) {
    clearTimeout(timeoutId);
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error("Przekroczono czas oczekiwania na odpowiedź serwera (8 s). Spróbuj ponownie.");
    }
    throw err;
  }
}

function renderBrandLogos() {
  const logoSrc = safeImageSrc(state.settings.customLogoUrl);
  document.querySelectorAll<HTMLElement>(".brand-logo-slot").forEach((slot) => {
    if (logoSrc) {
      slot.innerHTML = `<img src="${escapeHtml(logoSrc)}" alt="Mix Hurt Wolka Logo" class="w-full h-full object-contain rounded-lg">`;
    } else {
      slot.innerHTML = OFFICIAL_LOGO_SVG;
    }
  });

  const fav = document.getElementById("dynamicFavicon") as HTMLLinkElement | null;
  if (fav) {
    fav.href = logoSrc || "/favicon.svg";
  }
}

function updateContactLinks() {
  const wa = (state.settings.whatsapp || "48880659992").replace(/\D/g, "");
  const msg = (state.settings.messengerId || "61597170003642").trim();
  const fWa = document.getElementById("footerWaLink") as HTMLAnchorElement | null;
  const floatWa = document.getElementById("floatingWaLink") as HTMLAnchorElement | null;
  const fMsg = document.getElementById("footerMsgLink") as HTMLAnchorElement | null;
  if (fWa) fWa.href = `https://wa.me/${wa}`;
  if (floatWa) floatWa.href = `https://wa.me/${wa}`;
  if (fMsg) fMsg.href = `https://m.me/${encodeURIComponent(msg)}`;

  const ann = document.getElementById("announcementText");
  if (ann && state.settings.announcementText) {
    ann.textContent = state.settings.announcementText;
  }
}

function updateAdminUI() {
  const pill = document.getElementById("adminStatusPill");
  if (pill) {
    pill.classList.toggle("hidden", !state.isAdmin);
    pill.classList.toggle("inline-flex", state.isAdmin);
  }
  if (state.products.length > 0) {
    renderCatalog();
    renderBestseller();
    if (state.imageSearch.active) {
      renderImageSearchBanner();
    }
  }
}

const UNIFIED_GROUP_RULES: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /maskotk.*kocyk/i, label: "Maskotki z kocykiem" },
  {
    pattern:
      /zabawk|pluszak|maskotk|lalk|klock|samochodzik|\bgra\b|\bgry\b|figurk|pistolet|kolejk|puzzle|robot|dron|gniotek/i,
    label: "Zabawki i Pluszaki",
  },
  {
    pattern: /r[ęe]kawiczk/i,
    label: "Rękawiczki",
  },
  {
    pattern: /czapk|kominiark|beret|szalik|nausznik|opask|komin|kapelusz/i,
    label: "Czapki, Szaliki i Komplety",
  },
  {
    pattern: /skarpet|rajstop|podkolan|stopk|zakolan|getr/i,
    label: "Skarpety, Rajstopy i Podkolanówki",
  },
  {
    pattern:
      /botk|traper|p[óo][łl]but|buty|obuwi|kroks|kalosz|klapk|kapci|sanda[łl]|trampk|sneakers|adidasy|kozaki|[śs]niegowc|balerin|mokasyn|szpilk|cz[óo][łl]enk/i,
    label: "Obuwie",
  },
  {
    pattern: /torebk|portfel|plecak|nerk[ai]|listonoszk|kuferk|kopert[óo]wk|saszetk/i,
    label: "Torebki, Portfele i Plecaki",
  },
  {
    pattern:
      /bransolet|kolczyk|bi[żz]uteri|naszyjnik|[łl]a[ńn]cusz|pier[śs]cion|broszk|zegarek|okular|pasek|spink|gumk|wachlarz|parasol|brelok/i,
    label: "Biżuteria i Dodatki",
  },
  {
    pattern: /pi[żz]am|koszul[ak]\s+nocn|szlafrok|halk[ai]|gorset|biustonosz|figi|majtk|stringi|bokserk|slipy|bielizn/i,
    label: "Piżamy i Bielizna",
  },
  {
    pattern: /dzieci|niemowl|ch[łl]opi[ęe]|dziewcz|body\s+niemowl|[śs]pioszk|pajacyk/i,
    label: "Odzież dziecięca i niemowlęca",
  },
  {
    pattern:
      /(?:swet(?:er|r)|kurtk|bluz|spodni|koszul|t-shirt|polo|kamizelk|dres|szort|marynark|p[łl]aszcz|bezr[ęe]kawnik).*\bm[ęe]sk|\bm[ęe]sk.*(?:swet(?:er|r)|kurtk|bluz|spodni|koszul|dres)/i,
    label: "Odzież męska",
  },
  {
    pattern:
      /spodni|leggins|jeans|kurtk|kamizelk|bluzk|bluz[ay]|swet(?:er|r)|sukienk|tunik|koszul|ponczo|narzutk|p[łl]aszcz|marynark|sp[óo]dnic|dres|kombinezon|\btop\b|\bbody\b|kardigan|bolerk|odzie[żz]/i,
    label: "Odzież damska",
  },
  {
    pattern:
      /perfum|kosmetyk|zapach|[śs]wiec|dyfuzor|krem|szampon|balsam|maska\s+do|pomadk|tusz|puder|lakier|serum|olejek|myd[łl]|[żz]el\s+pod|dezodorant|woda\s+toalet|woda\s+perfum/i,
    label: "Perfumy, Kosmetyki i Zapachy",
  },
  {
    pattern:
      /[żz][aá]r[óo]wk|\bled\b|[łl]adowark|transmiter|wentylator|\bfan\b|subwoofer|przed[łl]u[żz]acz|g[łl]o[śs]nik|s[łl]uchawk|kabel|powerbank|lampk|latark|bateri|radio|mikrofon|kamera|uchwyt\s+samochod|adapter|listwa|gniazdk|czujnik|elektronik|\bzegar\b/i,
    label: "Elektronika i Oświetlenie LED",
  },
  {
    pattern:
      /bie[żz]nik|serwetk|obrus|kuchenn|r[ęe]kawic.*kuch|mata|dywanik|dywan|poduszk|\bkoc\b|kocyk|po[śs]ciel|r[ęe]cznik|zas[łl]on|firank|firan|agd|kubek|szklank|talerz|garnek|patelni|termos|bidon|pojemnik|koszyk|wieszak|szczotk|\bmop\b|g[ąa]bk|sciereczk|[śs]cierk|pude[łl]k|organizer|wazon|doniczk|ramk/i,
    label: "Dom, Kuchnia i Tekstylia",
  },
  {
    pattern:
      /maneki\s+neko|kotek\s+szcz|prezent|dekorac|ozdob|[śs]wi[ąa]tecz|choink|miko[łl]aj|bombk|stroik|kwiat|bukiet|skarbonk|pami[ąa]tk/i,
    label: "Prezenty i Dekoracje",
  },
];

const CATEGORY_GROUP_FALLBACK: Record<string, string> = {
  Odzież: "Odzież damska",
  "Piżamy i Bielizna": "Piżamy i Bielizna",
  Obuwie: "Obuwie",
  "Torebki i Plecaki": "Torebki, Portfele i Plecaki",
  Biżuteria: "Biżuteria i Dodatki",
  Rękawiczki: "Rękawiczki",
  Skarpety: "Skarpety, Rajstopy i Podkolanówki",
  Akcesoria: "Czapki, Szaliki i Komplety",
  "Perfumy, Kosmetyki i Zapachy": "Perfumy, Kosmetyki i Zapachy",
  AGD: "Dom, Kuchnia i Tekstylia",
  Zabawki: "Zabawki i Pluszaki",
  Prezenty: "Prezenty i Dekoracje",
  "Kolekcja Świąteczna": "Prezenty i Dekoracje",
};

function getProductGroup(p: Product): string {
  const rawName = (p.name || "").trim();
  for (const rule of UNIFIED_GROUP_RULES) {
    if (rule.pattern.test(rawName)) {
      return rule.label;
    }
  }
  return CATEGORY_GROUP_FALLBACK[p.category] || "Prezenty i Dekoracje";
}

// All D1 /api/media/ product images have been migrated to static /pimg/ assets
const HIDE_D1_MEDIA_UNTIL_MIGRATED = false;
let pimgManifestMap: Record<string, string> = {};
let staticExtraProducts: Product[] = [];

function formatPlNumber(n: number): string {
  return Math.max(0, Math.round(n)).toLocaleString("pl-PL");
}

function applyStaticImageManifest(p: Product): Product {
  const mapped = pimgManifestMap[p.id];
  if (mapped && (!p.imageUrl || !p.imageUrl.trim() || p.imageUrl.startsWith("/api/media/"))) {
    return { ...p, imageUrl: mapped };
  }
  return p;
}

function isProductImageAvailable(p: Product): boolean {
  const src = safeImageSrc(p.imageUrl);
  if (!src) return false;
  if (HIDE_D1_MEDIA_UNTIL_MIGRATED && src.startsWith("/api/media/")) {
    return false;
  }
  return true;
}

// Show every published product (all ~15,000+ D1 + extra-products.json items) in the main catalog;
// missing images render cleanly with the branded SVG placeholder via applyImageFallback().
function isProductVisibleInCatalog(p: Product): boolean {
  if (!p || !p.id) return false;
  if (!state.isAdmin && p.isPublished === 0) return false;
  const src = safeImageSrc(p.imageUrl);
  if (HIDE_D1_MEDIA_UNTIL_MIGRATED && src.startsWith("/api/media/")) {
    return false;
  }
  return true;
}

function mergeCatalogWithExtras(
  dbProductsRaw: Product[],
  hiddenIdsRaw: string[] = [],
  hiddenSkusRaw: string[] = [],
  isAdmin = false,
): Product[] {
  const dbProducts = (dbProductsRaw || []).map(applyStaticImageManifest);
  const seenIds = new Set(dbProducts.map((p) => p.id));
  const seenSkus = new Set(
    dbProducts.map((p) => String(p.sku || "").trim().toUpperCase()).filter(Boolean),
  );
  const hiddenIds = new Set(isAdmin ? [] : hiddenIdsRaw || []);
  const hiddenSkus = new Set(
    isAdmin
      ? []
      : (hiddenSkusRaw || []).map((s) => String(s || "").trim().toUpperCase()).filter(Boolean),
  );

  // D1 (~5,108 SP) + extra-products.json (~10,162 SP) => đầy đủ ~15,268 sản phẩm.
  // Ưu tiên bản D1 và loại bản tĩnh trùng ID/SKU hoặc đã bị admin ẩn (is_published = 0).
  const mergedExtras = (staticExtraProducts || []).filter((p) => {
    if (!p || !p.id) return false;
    const normSku = String(p.sku || "").trim().toUpperCase();
    if (seenIds.has(p.id) || hiddenIds.has(p.id)) return false;
    if (normSku && (seenSkus.has(normSku) || hiddenSkus.has(normSku))) return false;
    seenIds.add(p.id);
    if (normSku) seenSkus.add(normSku);
    return true;
  });
  return [...dbProducts, ...mergedExtras];
}

function getDisplayProductName(p: Product): string {
  const raw = (p.name || "").trim();
  if (state.isAdmin) return raw;
  let cleaned = raw
    // Remove explicit code/SKU/model labels anywhere in the title
    .replace(/\b(?:kod(?:\s+produktu)?|sku|symbol|art\.?|nr\.?|model(?:u)?|mod\.?)\s*[:#-]?\s*[A-Za-z0-9#/_.-]{2,}/gi, "")
    // Remove explicit SKU token if it appears inside the title
    .replace(/\bHW-[A-Za-z0-9_-]+\b/gi, "")
    // Remove standalone alphanumeric supplier codes containing digits (e.g. NUA-19, PA-968, AN001-4, D45351369, PM3308-1)
    // while preserving sizes like S-XL, 36-41, 2XL, 3XL, 40*55, 3D, 2w1, 100ml, 220g
    .replace(/\b(?!(?:[2-6]XL|S-?\d?XL|\d+[Ww]\d|\d+[Dd]\b))([A-Z]{1,5}[-_/#]?\d{2,}[A-Z0-9#/_-]*|\d{2,}[A-Z]{1,4}[A-Z0-9#/_-]*)\b/g, "")
    // Remove trailing 4-9 digit catalog IDs (repeated pass for pairs like "6870 6536660")
    .replace(/(?:[\s,–—-]+)?\b\d{4,9}\b\s*$/g, "")
    .replace(/(?:[\s,–—-]+)?\b\d{4,9}\b\s*$/g, "")
    // Clean stray punctuation left after code stripping
    .replace(/\(\s*\)/g, "")
    .replace(/\s*[,–—-]\s*$/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+,/g, ",")
    .trim();
  return cleaned || raw;
}

function getEffectivePackSize(p: Product): number {
  const base = Number(p.packSize);
  if (Number.isFinite(base) && base > 1) return Math.round(base);
  const hay = `${p.variant || ""} ${p.name || ""}`;
  const m = hay.match(/(\d{1,4})\s*(?:szt\.?|kpl\.?|par)\b/i);
  if (m) {
    const parsed = Number.parseInt(m[1], 10);
    if (Number.isFinite(parsed) && parsed > 0 && parsed <= 10000) return parsed;
  }
  return Number.isFinite(base) && base > 0 ? Math.round(base) : 1;
}

function getFilteredProducts(): Product[] {
  let list = state.products.filter(isProductVisibleInCatalog);
  if (state.imageSearch.active) {
    list = list.filter((p) => Boolean(state.imageSearch.scoreById[p.id]));
  }
  if (state.category !== "Wszystkie") {
    list = list.filter((p) => p.category === state.category);
  }
  if (state.productGroup !== "Wszystkie") {
    list = list.filter((p) => getProductGroup(p) === state.productGroup);
  }
  if (state.search.trim()) {
    const q = state.search.toLowerCase().trim();
    list = list.filter(
      (p) =>
        getDisplayProductName(p).toLowerCase().includes(q) ||
        (state.isAdmin && p.sku.toLowerCase().includes(q)) ||
        (p.variant || "").toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        getProductGroup(p).toLowerCase().includes(q),
    );
  }
  if (state.sort === "price-asc") {
    list.sort((a, b) => a.packPrice - b.packPrice);
  } else if (state.sort === "price-desc") {
    list.sort((a, b) => b.packPrice - a.packPrice);
  } else if (state.sort === "newest") {
    list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  } else if (state.imageSearch.active) {
    list.sort((a, b) => {
      const ma = state.imageSearch.scoreById[a.id];
      const mb = state.imageSearch.scoreById[b.id];
      const exactDiff = (mb?.isExact ? 1 : 0) - (ma?.isExact ? 1 : 0);
      if (exactDiff !== 0) return exactDiff;
      return (mb?.score || 0) - (ma?.score || 0);
    });
  } else {
    const badgeRank = (b: Product) => {
      if (b.badge === "BESTSELLER") return 0;
      if (b.badge === "HIT SEZONU") return 1;
      if (b.badge === "NOWOŚĆ") return 2;
      return 3;
    };
    list.sort((a, b) => {
      const aRank = badgeRank(a);
      const bRank = badgeRank(b);
      if (aRank !== bRank) return aRank - bRank;
      const aStatic = (a.imageUrl || "").startsWith("/pimg/") ? 0 : 1;
      const bStatic = (b.imageUrl || "").startsWith("/pimg/") ? 0 : 1;
      return aStatic - bStatic;
    });
  }
  return list;
}

function getAvailableGroups(categoryFilter: string): Array<{ group: string; count: number }> {
  const counts = new Map<string, number>();
  for (const p of state.products) {
    if (!isProductVisibleInCatalog(p)) continue;
    if (categoryFilter !== "Wszystkie" && p.category !== categoryFilter) continue;
    const g = getProductGroup(p);
    counts.set(g, (counts.get(g) || 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([group, count]) => ({ group, count }))
    .sort((a, b) => b.count - a.count || a.group.localeCompare(b.group, "pl"));
}

function buildShareUrl(opts?: {
  category?: string;
  group?: string;
  search?: string;
  productId?: string;
  page?: number;
  pageSize?: number;
}): string {
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  const cat = opts?.category !== undefined ? opts.category : state.category;
  const grp = opts?.group !== undefined ? opts.group : state.productGroup;
  const q = opts?.search !== undefined ? opts.search : state.search.trim();
  const pid = opts?.productId;
  const pg = opts?.page !== undefined ? opts.page : state.currentPage;
  const ps = opts?.pageSize !== undefined ? opts.pageSize : state.pageSize;

  if (pid) {
    url.searchParams.set("produkt", pid);
  } else {
    if (cat && cat !== "Wszystkie") url.searchParams.set("kategoria", cat);
    if (grp && grp !== "Wszystkie") url.searchParams.set("grupa", grp);
    if (q) url.searchParams.set("szukaj", q);
    if (pg && pg > 1) url.searchParams.set("page", String(pg));
    else url.searchParams.delete("page");
    if (ps === ALL_PAGE_SIZE) url.searchParams.set("perPage", "all");
    else if (ps && ps !== DEFAULT_PAGE_SIZE) url.searchParams.set("perPage", String(ps));
    else url.searchParams.delete("perPage");
  }
  return url.toString();
}

function syncUrlWithState(productId?: string) {
  try {
    const nextUrl = buildShareUrl(productId ? { productId } : undefined);
    if (window.location.href !== nextUrl) {
      window.history.replaceState(null, "", nextUrl);
    }
  } catch {
    // Ignore history API restrictions
  }
}

function renderCategoryPills() {
  const validProducts = state.products.filter(isProductVisibleInCatalog);
  const catSelect = document.getElementById("categorySelect") as HTMLSelectElement | null;
  const groupSelect = document.getElementById("productGroupSelect") as HTMLSelectElement | null;
  const navCats = document.getElementById("navDropdownCategories");
  const navGroups = document.getElementById("navDropdownGroups");
  const clearBtn = document.getElementById("btnClearCatFilters");
  const heroCatalogCount = document.getElementById("heroCatalogCount");
  if (heroCatalogCount && validProducts.length > 0) {
    heroCatalogCount.textContent = `✓ ${formatPlNumber(validProducts.length)} produktów w ofercie`;
  }

  const activeCategories = CATEGORY_LIST.map((cat) => {
    const count =
      cat.id === "Wszystkie"
        ? validProducts.length
        : validProducts.filter((p) => p.category === cat.id).length;
    return { ...cat, count };
  }).filter((c) => c.id === "Wszystkie" || c.count > 0);

  if (catSelect) {
    catSelect.innerHTML = activeCategories
      .map(
        (cat) =>
          `<option value="${escapeHtml(cat.id)}" ${
            state.category === cat.id ? "selected" : ""
          }>${escapeHtml(cat.id === "Wszystkie" ? t("all_categories_opt") : translateCategory(cat.label))} (${formatPlNumber(cat.count)})</option>`,
      )
      .join("");
  }

  const allLabel = `${t("all_products_btn")} (${formatPlNumber(validProducts.length)})`;
  const btnAllLabel = document.getElementById("btnAllProductsLabel");
  if (btnAllLabel) {
    const activeCat = activeCategories.find((c) => c.id === state.category);
    btnAllLabel.textContent =
      state.category !== "Wszystkie" && activeCat
        ? `${translateCategory(activeCat.label)} (${formatPlNumber(activeCat.count)})`
        : allLabel;
  }
  const pageSizeAllOpt = document.getElementById("pageSizeAllOption") as HTMLOptionElement | null;
  if (pageSizeAllOpt) {
    pageSizeAllOpt.textContent = allLabel;
  }
  const allMenuCats = document.getElementById("catalogAllMenuCats");
  if (allMenuCats) {
    allMenuCats.innerHTML = activeCategories
      .map((cat) => {
        const isActive = state.category === cat.id;
        const label = cat.id === "Wszystkie" ? t("all_products_btn") : translateCategory(cat.label);
        return `<button type="button" role="menuitem" data-all-cat="${escapeHtml(cat.id)}" class="w-full text-left px-2.5 py-2 rounded-xl text-xs font-bold flex items-center justify-between gap-2 transition cursor-pointer ${
          isActive ? "view-btn-active" : "cmd-row"
        }">
          <span class="truncate">${escapeHtml(label)}</span>
          <span class="font-mono text-[10px] px-1.5 py-0.5 rounded-full ${
            isActive ? "bg-white/25 text-white" : "bg-muted sub-text"
          }">${formatPlNumber(cat.count)}</span>
        </button>`;
      })
      .join("");
  }
  const allMenuSizes = document.getElementById("catalogAllMenuSizes");
  if (allMenuSizes) {
    const suf = t("per_page_suffix");
    const sizeChoices: Array<{ value: string; sizeNum: number; label: string }> = [
      { value: "24", sizeNum: 24, label: `24 ${suf}` },
      { value: "48", sizeNum: 48, label: `48 ${suf}` },
      { value: "96", sizeNum: 96, label: `96 ${suf}` },
      { value: "200", sizeNum: 200, label: `200 ${suf}` },
      { value: "all", sizeNum: ALL_PAGE_SIZE, label: allLabel },
    ];
    allMenuSizes.innerHTML = sizeChoices
      .map((item) => {
        const isActive = state.pageSize === item.sizeNum;
        return `<button type="button" role="menuitem" data-all-size="${item.value}" class="w-full text-left px-2.5 py-2 rounded-xl text-xs font-bold flex items-center justify-between gap-2 transition cursor-pointer ${
          isActive ? "view-btn-active" : "cmd-row"
        }">
          <span>${escapeHtml(item.label)}</span>
          <span class="text-[10px] font-mono">${isActive ? "✓" : ""}</span>
        </button>`;
      })
      .join("");
  }

  const groups = getAvailableGroups(state.category);
  if (
    state.productGroup !== "Wszystkie" &&
    !groups.some((g) => g.group === state.productGroup)
  ) {
    state.productGroup = "Wszystkie";
  }

  if (groupSelect) {
    const totalInCat =
      state.category === "Wszystkie"
        ? validProducts.length
        : validProducts.filter((p) => p.category === state.category).length;
    groupSelect.innerHTML = [
      `<option value="Wszystkie" ${
        state.productGroup === "Wszystkie" ? "selected" : ""
      }>${escapeHtml(t("all_groups_opt"))} (${formatPlNumber(totalInCat)})</option>`,
      ...groups.map(
        (g) =>
          `<option value="${escapeHtml(g.group)}" ${
            state.productGroup === g.group ? "selected" : ""
          }>${escapeHtml(g.group)} (${formatPlNumber(g.count)})</option>`,
      ),
    ].join("");
  }

  if (navCats) {
    navCats.innerHTML = activeCategories
      .map(
        (cat) => `
        <a href="${escapeHtml(buildShareUrl({ category: cat.id, group: "Wszystkie" }))}" data-scroll-category="${escapeHtml(cat.id)}" class="w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
          state.category === cat.id
            ? "bg-navy-900 text-white"
            : "text-navy-900 hover:bg-surface"
        }">
          <span class="truncate">${escapeHtml(cat.label)}</span>
          <span class="text-[10px] px-1.5 py-0.5 rounded-full ${
            state.category === cat.id ? "bg-amberbrand-500 text-navy-900" : "bg-surface text-slate-500"
          }">${formatPlNumber(cat.count)}</span>
        </a>
      `,
      )
      .join("");
  }

  if (navGroups) {
    const allGroups = getAvailableGroups("Wszystkie");
    navGroups.innerHTML = allGroups
      .map(
        (g) => `
        <a href="${escapeHtml(buildShareUrl({ category: "Wszystkie", group: g.group }))}" data-select-group="${escapeHtml(g.group)}" class="w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
          state.productGroup === g.group
            ? "bg-amberbrand-50 text-amberbrand-600 font-bold"
            : "text-slate-700 hover:bg-surface hover:text-navy-900"
        }">
          <span class="truncate">${escapeHtml(g.group)}</span>
          <span class="text-[10px] text-slate-400 font-bold ml-2 shrink-0">${formatPlNumber(g.count)}</span>
        </a>
      `,
      )
      .join("");
  }

  if (clearBtn) {
    const hasFilter =
      state.category !== "Wszystkie" ||
      state.productGroup !== "Wszystkie" ||
      Boolean(state.search.trim()) ||
      state.imageSearch.active;
    clearBtn.classList.toggle("hidden", !hasFilter);
  }

  renderCategoryAccordion();
}

function renderCategoryAccordion() {
  const container = document.getElementById("categoryAccordion");
  if (!container) return;

  const validProducts = state.products.filter(isProductVisibleInCatalog);
  const activeCategories = CATEGORY_LIST.map((cat) => {
    const count =
      cat.id === "Wszystkie"
        ? validProducts.length
        : validProducts.filter((p) => p.category === cat.id).length;
    return { ...cat, count };
  }).filter((c) => c.id === "Wszystkie" || c.count > 0);

  container.innerHTML = activeCategories
    .map((cat) => {
      const isExpanded = state.expandedCategory === cat.id;
      const isActive = state.category === cat.id;
      const groups =
        cat.id !== "Wszystkie" ? getAvailableGroups(cat.id) : [];
      const hasGroups = groups.length > 0;

      return `
        <div class="border border-line rounded-xl overflow-hidden transition-all duration-200 ${isExpanded ? "bg-navy-50" : "bg-white"}" id="cat-accordion-${escapeHtml(cat.id)}">
          <div
            data-toggle-cat="${escapeHtml(cat.id)}"
            class="flex items-center justify-between px-3 py-2.5 cursor-pointer hover:bg-surface transition"
          >
            <span class="flex items-center gap-2 text-xs font-bold text-navy-900">
              ${escapeHtml(cat.label)}
              <span class="ml-auto text-[10px] px-1.5 py-0.5 rounded-full bg-amberbrand-50 text-amberbrand-600 font-bold">${formatPlNumber(cat.count)}</span>
            </span>
            <span class="text-[10px] ${
              isExpanded ? "text-amberbrand-600 font-bold" : "text-slate-500"
            } transition-transform duration-200 ${isExpanded ? "rotate-180" : ""}">
              ${isExpanded ? "▲" : "▼"}
            </span>
          </div>
          ${
            isExpanded && hasGroups
              ? `
              <div class="border-t border-line/50 px-3 pb-2">
                ${groups
                  .map(
                    (g) => `
                    <a
                      href="${escapeHtml(
                        buildShareUrl({ category: cat.id, group: g.group })
                      )}"
                      data-select-group="${escapeHtml(g.group)}"
                      class="block px-3 py-1.5 text-xs text-slate-600 hover:bg-surface hover:text-navy-900 transition rounded-lg ${state.productGroup === g.group ? "bg-amberbrand-50 text-amberbrand-600 font-bold" : ""}"
                    >
                      <span class="truncate">${escapeHtml(g.group)}</span>
                      <span class="text-[10px] text-slate-400 font-bold ml-2 shrink-0">${formatPlNumber(g.count)}</span>
                    </a>
                  `
                  )
                  .join("")}
              </div>
              `
              : ""
          }
        </div>
      `;
    })
    .join("");
}

function renderCatalog() {
  const fullList = getFilteredProducts();
  const pageSize = state.pageSize || DEFAULT_PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(fullList.length / pageSize));
  if (state.currentPage > totalPages) {
    state.currentPage = totalPages;
  }
  if (state.currentPage < 1) state.currentPage = 1;
  const start = pageSize === ALL_PAGE_SIZE ? 0 : (state.currentPage - 1) * pageSize;
  const pageSpan =
    pageSize === ALL_PAGE_SIZE
      ? Math.max(ALL_BATCH_SIZE, state.visibleCount || ALL_BATCH_SIZE)
      : Math.max(pageSize, state.visibleCount || pageSize);
  const list = fullList.slice(start, start + pageSpan);
  const grid = document.getElementById("productGrid");
  const tableWrap = document.getElementById("productTableWrap");
  const tableBody = document.getElementById("productTableBody");
  const empty = document.getElementById("emptyState");
  const countText = document.getElementById("catalogCountText");
  const loadMoreWrap = document.getElementById("loadMoreWrap");
  const loadMoreMeta = document.getElementById("loadMoreMeta");
  if (!grid || !tableWrap || !tableBody || !empty || !countText) return;

  const groupNote =
    state.productGroup !== "Wszystkie" ? ` • ${state.productGroup}` : "";
  const exactMatchesCount = state.imageSearch.active
    ? fullList.filter((p) => Boolean(state.imageSearch.scoreById[p.id]?.isExact)).length
    : 0;
  const rangeStart = fullList.length > 0 ? start + 1 : 0;
  const rangeEnd = Math.min(fullList.length, start + list.length);
  countText.textContent = state.imageSearch.active
    ? exactMatchesCount > 0
      ? `Dokładne dopasowanie AI (100%): ${formatPlNumber(exactMatchesCount)} + ${formatPlNumber(Math.max(0, fullList.length - exactMatchesCount))} podobnych${groupNote} • Ceny netto i brutto (+23% VAT)`
      : `Produkty podobne (AI — brak 100% identycznego): ${formatPlNumber(fullList.length)} produktów${groupNote} • Ceny netto i brutto (+23% VAT)`
    : fullList.length > 0
      ? `Wyświetlono ${formatPlNumber(rangeStart)}–${formatPlNumber(rangeEnd)} z ${formatPlNumber(fullList.length)} produktów (Strona ${formatPlNumber(state.currentPage)} z ${formatPlNumber(totalPages)})${groupNote} • Ceny netto (bez VAT) i brutto (+23% VAT)`
      : `Wyświetlono 0 produktów${groupNote}`;

  if (loadMoreWrap) {
    const remaining = Math.max(0, fullList.length - (start + list.length));
    loadMoreWrap.classList.toggle("hidden", remaining <= 0);
    if (loadMoreMeta && remaining > 0) {
      loadMoreMeta.textContent = `Pokazano ${formatPlNumber(rangeStart)}–${formatPlNumber(rangeEnd)} z ${formatPlNumber(fullList.length)} (pozostało ${formatPlNumber(remaining)})`;
    }
  }

  if (fullList.length === 0) {
    grid.classList.add("hidden");
    tableWrap.classList.add("hidden");
    empty.classList.remove("hidden");
    return;
  }
  empty.classList.add("hidden");

  if (state.viewMode === "grid") {
    grid.classList.remove("hidden");
    tableWrap.classList.add("hidden");

    grid.innerHTML = list
      .map((p, idx) => {
        const qty = state.cardQty[p.id] || 1;
        const isSoldOut = p.stock === "Wyprzedany";
        const imgSrc = safeImageSrc(p.imageUrl);
        const loadingAttrs =
          idx < 12 ? 'loading="eager" fetchpriority="high" decoding="async"' : 'loading="lazy" decoding="async"';
        const isExactAiMatch = Boolean(
          state.imageSearch.active && state.imageSearch.scoreById[p.id]?.isExact,
        );

        return `
          <article data-quick-view="${escapeHtml(p.id)}" class="product-card h-full flex flex-col group cursor-pointer ${isSoldOut ? "opacity-70" : ""}">
            <div data-quick-view="${escapeHtml(p.id)}" class="relative aspect-square bg-white border-b border-line/60 overflow-hidden cursor-pointer flex items-center justify-center shrink-0">
              <img
                src="${escapeHtml(imgSrc)}"
                data-raw-src="${escapeHtml(safeRawImageSrc(p.imageUrl))}"
                alt="${escapeHtml(getDisplayProductName(p))}"
                ${loadingAttrs}
                data-fallback-label="${escapeHtml(getDisplayProductName(p))}"
                data-hd-zoom="${escapeHtml(p.id)}"
                class="js-prod-img hd-product-img catalog-card-img w-full h-full object-contain cursor-zoom-in"
              >
              <div class="absolute top-2.5 left-2.5 flex flex-wrap gap-1">
                ${
                  isExactAiMatch
                    ? `<span class="px-2 py-0.5 rounded-full text-[9px] font-extrabold uppercase tracking-wide shadow-sm bg-emerald-600 text-white">${escapeHtml(t("exact_ai_match"))}</span>`
                    : p.badge
                      ? `<span class="px-2 py-0.5 rounded-full text-[9px] font-extrabold uppercase tracking-wide shadow-xs ${getBadgeStyle(
                          p.badge,
                        )}">${escapeHtml(translateBadge(p.badge))}</span>`
                      : ""
                }
                ${
                  p.stock !== "Dostępny"
                    ? `<span class="px-2 py-0.5 rounded-full text-[9px] font-bold bg-white/95 text-navy-900 shadow-xs">${escapeHtml(
                        translateStock(p.stock),
                      )}</span>`
                    : ""
                }
              </div>
              <div class="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-1.5 opacity-95 sm:opacity-0 sm:group-hover:opacity-100 transition">
                <button type="button" data-hd-zoom="${escapeHtml(p.id)}" title="Powiększ zdjęcie Full HD (do 500%)" class="px-2 py-1 rounded-full bg-navy-900/90 hover:bg-navy-900 backdrop-blur-md text-white text-[10px] font-bold shadow-sm transition cursor-pointer">${escapeHtml(t("full_hd"))}</button>
                <span class="hidden sm:inline-block px-2 py-1 rounded-full bg-white/95 backdrop-blur-md text-navy-900 text-[10px] font-bold shadow-sm truncate">${escapeHtml(t("quick_view"))}</span>
              </div>
            </div>

            <div class="p-3 flex-1 flex flex-col min-w-0">
              <div class="h-5 flex items-center justify-between gap-1 text-[10px] mb-1.5 min-w-0">
                ${
                  state.isAdmin
                    ? `<span class="font-mono font-semibold text-slate-400 truncate" translate="no">${escapeHtml(p.sku)}</span>`
                    : `<span class="px-1.5 py-0.5 rounded bg-amberbrand-50 text-amberbrand-600 font-bold text-[9.5px] uppercase tracking-tighter truncate">${escapeHtml(
                        translateCategory(p.category),
                      )}</span>`
                }
                ${
                  state.isAdmin
                    ? `<span class="px-1.5 py-0.5 rounded bg-amberbrand-50 text-amberbrand-600 font-bold text-[9.5px] uppercase tracking-tighter truncate max-w-[60%]">${escapeHtml(
                        translateCategory(p.category),
                      )}</span>`
                    : ""
                }
              </div>

              <h3 data-quick-view="${escapeHtml(
                p.id,
              )}" class="font-display font-bold text-navy-900 text-[13px] leading-snug mb-1 cursor-pointer hover:text-amberbrand-600 transition line-clamp-2 min-h-[2.25rem]">
                ${escapeHtml(getDisplayProductName(p))}
              </h3>

              <p class="text-[11px] text-slate-500 mb-2 line-clamp-1 min-h-[1rem]">${escapeHtml(
                p.variant || `${t("qv_pack_prefix")} ${p.packSize} ${t("unit_szt")}`,
              )}</p>

              <div class="bg-surface rounded-xl p-2 border border-line/80 mb-2.5 flex flex-col justify-between min-h-[5.35rem]">
                <div class="flex flex-col min-w-0">
                  ${
                    Number.isFinite(p.packPrice) && p.packPrice > 0
                      ? `<span class="font-display font-extrabold text-[14px] leading-tight text-navy-900 whitespace-nowrap">${formatDisplayPLN(p.packPrice)}</span>
                      <span class="text-[9.5px] font-semibold text-slate-500 leading-tight mt-0.5">${escapeHtml(getVatSubLabel())}</span>`
                      : `<span class="font-display font-extrabold text-xs text-amberbrand-600 truncate">${escapeHtml(t("price_on_request"))}</span>
                      <span class="text-[9.5px] font-semibold text-transparent leading-tight mt-0.5" aria-hidden="true">-</span>`
                  }
                </div>
                <div class="text-[10.5px] text-slate-500 mt-1 flex items-start min-h-[1.85rem] leading-tight overflow-hidden">
                  ${
                    Number.isFinite(p.packPrice) && p.packPrice > 0
                      ? formatPackBreakdownHtml(p)
                      : `<span class="text-[10px] text-slate-400 italic">${escapeHtml(t("contact_wa_short"))}</span>`
                  }
                </div>
              </div>

              <div class="mt-auto flex items-center gap-1.5">
                <div class="flex items-center border border-line rounded-xl bg-white shrink-0">
                  <button type="button" data-card-qty="${escapeHtml(p.id)}" data-delta="-1" ${
                    isSoldOut ? "disabled" : ""
                  } class="w-6 h-8 font-bold text-slate-500 hover:text-navy-900 text-xs cursor-pointer">−</button>
                  <span id="qty-${escapeHtml(
                    p.id,
                  )}" class="w-5 text-center text-[11px] font-bold text-navy-900">${qty}</span>
                  <button type="button" data-card-qty="${escapeHtml(p.id)}" data-delta="1" ${
                    isSoldOut ? "disabled" : ""
                  } class="w-6 h-8 font-bold text-slate-500 hover:text-navy-900 text-xs cursor-pointer">+</button>
                </div>
                <button type="button" data-add-cart="${escapeHtml(p.id)}" ${
                  isSoldOut ? "disabled" : ""
                } class="flex-1 min-w-0 h-8 px-1.5 btn-amber ${isSoldOut ? "opacity-50 cursor-not-allowed" : ""} text-[11px] font-bold transition shadow-xs truncate">
                  ${escapeHtml(isSoldOut ? t("sold_out_short") : t("add_short"))}
                </button>
              </div>
              ${
                state.isAdmin
                  ? `<div class="mt-2 pt-2 border-t border-line/80 flex items-center gap-1">
                      <button type="button" data-admin-quick-price="${escapeHtml(p.id)}" class="flex-1 py-1 px-1.5 rounded-lg bg-amberbrand-50 hover:bg-amberbrand-500 text-amberbrand-600 hover:text-navy-900 text-[10px] font-bold transition cursor-pointer truncate">💰 Cena</button>
                      <button type="button" data-admin-open-edit="${escapeHtml(p.id)}" class="py-1 px-1.5 rounded-lg bg-surface hover:bg-navy-900 text-navy-900 hover:text-white text-[10px] font-bold transition cursor-pointer">Edytuj</button>
                      <button type="button" data-admin-delete="${escapeHtml(p.id)}" class="py-1 px-1.5 rounded-lg bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white text-[10px] font-bold transition cursor-pointer">Usuń</button>
                    </div>`
                  : ""
              }
            </div>
          </article>
        `;
      })
      .join("");
  } else {
    grid.classList.add("hidden");
    tableWrap.classList.remove("hidden");

    tableBody.innerHTML = list
      .map((p) => {
        const qty = state.cardQty[p.id] || 1;
        const isSoldOut = p.stock === "Wyprzedany";
        const imgSrc = safeImageSrc(p.imageUrl);
        return `
          <tr data-quick-view="${escapeHtml(p.id)}" class="hover:bg-surface/70 transition cursor-pointer">
            <td class="py-3.5 px-5">
              <div class="flex items-center gap-3.5">
                <div class="w-20 h-20 rounded-xl overflow-hidden shrink-0 bg-white p-0.5 border border-line relative group/thumb flex items-center justify-center">
                  <img src="${escapeHtml(imgSrc)}" data-raw-src="${escapeHtml(safeRawImageSrc(p.imageUrl))}" alt="${escapeHtml(getDisplayProductName(p))}" data-fallback-label="${escapeHtml(
                    getDisplayProductName(p),
                  )}" data-hd-zoom="${escapeHtml(p.id)}" title="Kliknij, aby powiększyć w Full HD" loading="lazy" decoding="async" class="js-prod-img hd-product-img w-full h-full object-contain cursor-zoom-in">
                  <span class="pointer-events-none absolute bottom-1 right-1 px-1 py-0.5 rounded bg-navy-900/75 text-white text-[9px] font-bold opacity-85 group-hover/thumb:opacity-100">🔍</span>
                </div>
                <div class="min-w-0">
                  <p data-quick-view="${escapeHtml(
                    p.id,
                  )}" class="font-bold text-navy-900 hover:text-amberbrand-600 cursor-pointer truncate max-w-xs">${escapeHtml(
                    getDisplayProductName(p),
                  )}</p>
                  <p class="text-[11px] font-mono text-slate-400">${
                    state.isAdmin ? `${escapeHtml(p.sku)} • ` : ""
                  }${escapeHtml(
                    translateCategory(p.category),
                  )}</p>
                </div>
              </div>
            </td>
            <td class="py-3.5 px-3 text-xs text-slate-600">${escapeHtml(p.variant || "—")}</td>
            <td class="py-3.5 px-3 text-center text-xs font-bold text-navy-900">${getEffectivePackSize(p)} ${escapeHtml(t("unit_szt"))}/${escapeHtml(t("pack_short"))}</td>
            <td class="py-3.5 px-3 text-right font-display font-extrabold whitespace-nowrap">${
              Number.isFinite(p.packPrice) && p.packPrice > 0
                ? formatDisplayPLN(p.packPrice)
                : `<span class="text-amberbrand-600 text-xs">${escapeHtml(t("price_on_request_short"))}</span>`
            }</td>
            <td class="py-3.5 px-3 text-right whitespace-nowrap">${
              Number.isFinite(p.packPrice) && p.packPrice > 0
                ? formatPackBreakdownHtml(p)
                : `<span class="text-[10px] text-slate-400 italic">${escapeHtml(t("contact_wa_short"))}</span>`
            }</td>
            <td class="py-3.5 px-5">
              <div class="flex items-center justify-end gap-2">
                <div class="flex items-center border border-line rounded-xl bg-white">
                  <button type="button" data-card-qty="${escapeHtml(p.id)}" data-delta="-1" ${
                    isSoldOut ? "disabled" : ""
                  } class="w-7 h-8 font-bold text-slate-500 cursor-pointer">−</button>
                  <span id="tqty-${escapeHtml(p.id)}" class="w-6 text-center text-xs font-bold">${qty}</span>
                  <button type="button" data-card-qty="${escapeHtml(p.id)}" data-delta="1" ${
                    isSoldOut ? "disabled" : ""
                  } class="w-7 h-8 font-bold text-slate-500 cursor-pointer">+</button>
                </div>
                <button type="button" data-add-cart="${escapeHtml(p.id)}" ${
                  isSoldOut ? "disabled" : ""
                } class="px-3.5 py-2 ${
                  isSoldOut
                    ? "bg-slate-200 text-slate-400"
                    : "bg-navy-900 hover:bg-navy-800 text-white cursor-pointer"
                } text-xs font-bold rounded-xl transition">
                  ${escapeHtml(isSoldOut ? t("sold_out_short") : t("add_plus"))}
                </button>
              </div>
            </td>
          </tr>
        `;
      })
      .join("");
  }

  document.querySelectorAll<HTMLImageElement>("img.js-prod-img").forEach((img) => {
    wireImageFallback(img, img.dataset.fallbackLabel || "Mix Hurt Wolka");
  });

  renderPagination(fullList.length);
}

function renderBestseller() {
  const grid = document.getElementById("bestsellerGrid");
  const empty = document.getElementById("bestsellerEmpty");
  const section = document.getElementById("bestseller-section");
  if (!grid || !empty || !section) return;

  const best = state.products
    .filter((p) => (p.badge === "BESTSELLER" || p.badge === "HIT SEZONU") && isProductImageAvailable(p))
    .slice(0, 12);

  if (best.length === 0) {
    section.classList.add("hidden");
    empty.classList.remove("hidden");
    return;
  }
  section.classList.remove("hidden");
  empty.classList.add("hidden");

  grid.innerHTML = best
      .map((p, idx) => {
        const imgSrc = safeImageSrc(p.imageUrl);
        const loadingAttrs =
          idx < 6 ? 'loading="eager" fetchpriority="high" decoding="async"' : 'loading="lazy" decoding="async"';
        const hasPrice = Number.isFinite(p.packPrice) && p.packPrice > 0;
        return `
          <article data-quick-view="${escapeHtml(p.id)}" class="product-card h-full flex flex-col group cursor-pointer">
            <div class="relative aspect-square bg-white border-b border-line/60 overflow-hidden cursor-pointer flex items-center justify-center shrink-0">
              <img src="${escapeHtml(imgSrc)}" data-raw-src="${escapeHtml(safeRawImageSrc(p.imageUrl))}" alt="${escapeHtml(getDisplayProductName(p))}" class="js-prod-img hd-product-img catalog-card-img w-full h-full object-contain cursor-zoom-in" ${loadingAttrs} data-fallback-label="${escapeHtml(getDisplayProductName(p))}" data-hd-zoom="${escapeHtml(p.id)}">
              <div class="absolute top-2.5 left-2.5">
                <span class="px-2 py-0.5 rounded-full text-[9px] font-extrabold uppercase tracking-wide shadow-xs ${getBadgeStyle(p.badge)}">${escapeHtml(translateBadge(p.badge))}</span>
              </div>
              <div class="absolute bottom-2 right-2 opacity-95 sm:opacity-0 sm:group-hover:opacity-100 transition">
                <button type="button" data-hd-zoom="${escapeHtml(p.id)}" title="Powiększ zdjęcie Full HD" class="px-2 py-1 rounded-full bg-navy-900/90 hover:bg-navy-900 backdrop-blur-md text-white text-[10px] font-bold shadow-sm transition cursor-pointer">${escapeHtml(t("full_hd"))}</button>
              </div>
            </div>
            <div class="p-3 flex-1 flex flex-col min-w-0">
              <div class="h-5 flex items-center justify-between gap-1 text-[10px] mb-1.5 min-w-0">
                <span class="px-1.5 py-0.5 rounded bg-amberbrand-50 text-amberbrand-600 font-bold text-[9.5px] uppercase tracking-tighter truncate">${escapeHtml(translateCategory(p.category))}</span>
              </div>
              <h3 data-quick-view="${escapeHtml(p.id)}" class="font-display font-bold text-navy-900 text-[13px] leading-snug mb-1 cursor-pointer hover:text-amberbrand-600 transition line-clamp-2 min-h-[2.25rem]">${escapeHtml(getDisplayProductName(p))}</h3>
              <p class="text-[11px] text-slate-500 mb-2 line-clamp-1 min-h-[1rem]">${escapeHtml(p.variant || `${t("qv_pack_prefix")} ${p.packSize} ${t("unit_szt")}`)}</p>
              <div class="bg-surface rounded-xl p-2 border border-line/80 mb-2.5 flex flex-col justify-between min-h-[5.35rem]">
                <div class="flex flex-col min-w-0">
                  ${
                    hasPrice
                      ? `<span class="font-display font-extrabold text-[14px] leading-tight text-navy-900 whitespace-nowrap">${formatDisplayPLN(p.packPrice)}</span>
                         <span class="text-[9.5px] font-semibold text-slate-500 leading-tight mt-0.5">${escapeHtml(getVatSubLabel())}</span>`
                      : `<span class="font-display font-extrabold text-xs text-amberbrand-600 truncate">${escapeHtml(t("price_on_request"))}</span>
                         <span class="text-[9.5px] font-semibold text-transparent leading-tight mt-0.5" aria-hidden="true">-</span>`
                  }
                </div>
                <div class="text-[10.5px] text-slate-500 mt-1 flex items-start min-h-[1.85rem] leading-tight overflow-hidden">
                  ${
                    hasPrice
                      ? formatPackBreakdownHtml(p)
                      : `<span class="text-[10px] text-slate-400 italic">${escapeHtml(t("contact_wa_short"))}</span>`
                  }
                </div>
              </div>
              <div class="mt-auto flex items-center gap-1.5">
                <button type="button" data-add-cart="${escapeHtml(p.id)}" class="flex-1 min-w-0 h-8 px-1.5 btn-amber text-[11px] font-bold transition shadow-xs truncate">${escapeHtml(t("add_short"))}</button>
                <button type="button" data-quick-view="${escapeHtml(p.id)}" class="w-8 h-8 shrink-0 text-navy-600 hover:text-amberbrand-600 transition"><span class="text-xs">↗</span></button>
              </div>
            </div>
          </article>
        `;
    })
    .join("");

  grid.querySelectorAll<HTMLImageElement>("img.js-prod-img").forEach((img) => {
    wireImageFallback(img, img.dataset.fallbackLabel || "Mix Hurt Wolka");
  });
}


function renderPagination(totalItems: number) {
  const pageSize = state.pageSize || DEFAULT_PAGE_SIZE;
  const totalPages = Math.ceil(totalItems / pageSize);
  const current = state.currentPage;
  const container = document.getElementById("paginationWrap");
  if (!container) return;

  if (totalPages <= 1) {
    container.innerHTML = "";
    container.classList.add("hidden");
    return;
  }

  container.classList.remove("hidden");

  // Build smart compact page list with first/last page + ellipsis (scales cleanly to 600+ pages / 15k+ items)
  const pageTokens: Array<number | "ellipsis"> = [];
  const pushPage = (p: number) => {
    if (p >= 1 && p <= totalPages && !pageTokens.includes(p)) {
      pageTokens.push(p);
    }
  };
  pushPage(1);
  if (current - 2 > 2) pageTokens.push("ellipsis");
  for (let p = Math.max(2, current - 2); p <= Math.min(totalPages - 1, current + 2); p++) {
    pushPage(p);
  }
  if (current + 2 < totalPages - 1) pageTokens.push("ellipsis");
  pushPage(totalPages);

  let html = "";
  const makePageLink = (p: number, label: string, active = false) => {
    const href = escapeHtml(buildShareUrl({ page: p }));
    const cls = active
      ? "bg-amberbrand-500 text-navy-900 border border-amberbrand-500 shadow-xs"
      : "bg-white text-navy-900 border border-line hover:bg-surface";
    return `<a href="${href}" data-page="${p}" class="px-3 py-1.5 rounded-xl text-xs font-bold transition ${cls}">${label}</a>`;
  };

  // Previous
  if (current <= 1) {
    html += `<span class="px-3 py-1.5 rounded-xl text-xs font-bold opacity-30 cursor-not-allowed bg-white border border-line">&#8249;</span>`;
  } else {
    html += makePageLink(current - 1, "&#8249;");
  }

  for (const tok of pageTokens) {
    if (tok === "ellipsis") {
      html += `<span class="px-2 py-1.5 text-xs font-bold text-slate-400 select-none">…</span>`;
    } else {
      html += makePageLink(tok, formatPlNumber(tok), tok === current);
    }
  }

  // Next
  if (current >= totalPages) {
    html += `<span class="px-3 py-1.5 rounded-xl text-xs font-bold opacity-30 cursor-not-allowed bg-white border border-line">&#8250;</span>`;
  } else {
    html += makePageLink(current + 1, "&#8250;");
  }

  // Direct Jump-to-Page control for fast browsing of 15,000+ products
  html += `
    <form id="paginationJumpForm" class="inline-flex items-center gap-1.5 ml-2 pl-2 border-l border-line">
      <label for="paginationJumpInput" class="text-[11px] font-semibold text-slate-500">Strona</label>
      <input id="paginationJumpInput" type="number" min="1" max="${totalPages}" value="${current}" class="w-16 px-2 py-1 rounded-xl border border-line bg-white text-xs font-bold text-navy-900 text-center focus:outline-none focus:border-navy-900">
      <span class="text-[11px] font-semibold text-slate-400">/ ${formatPlNumber(totalPages)}</span>
      <button type="submit" class="px-2.5 py-1 rounded-xl bg-navy-900 hover:bg-navy-800 text-white text-[11px] font-bold transition cursor-pointer">Idź</button>
    </form>
  `;

  container.innerHTML = html;
}

let fbpostFilter = { group: "", status: "" };
let fbpostSelectedSkus: Set<string> = new Set();
let fbpostCurrentPreview: { sku: string; name_pl: string; category_group: string; source: string; image_url: string } | null = null;

function renderBestsellerFbTab() {
  const listEl = document.getElementById("fbpostList");
  if (!listEl) return;

  listEl.innerHTML = `<div class="flex flex-col items-center justify-center py-8">
    <div class="w-8 h-8 rounded-full border-2 border-navy-900 border-t-transparent animate-spin shrink-0 mb-2"></div>
    <p class="text-xs text-slate-500">Ładowanie listy bestsellerów...</p>
  </div>`;

  (async () => {
    try {
      const [prodRes, counterRes] = await Promise.all([
        fetch(`/api/admin/hot-hit/list?limit=100`),
        fetch("/api/admin/counters"),
      ]);

      let products: any[] = [];
      let counters: any = null;

      if (prodRes.ok) {
        const data = await prodRes.json();
        products = (data.products || []).filter((p: any) => {
          if (fbpostFilter.group && fbpostFilter.group !== "Tất cả") {
            return p.category_group === fbpostFilter.group;
          }
          return true;
        });
        if (fbpostFilter.status === "Chưa đăng FB") {
          products = products.filter((p: any) => p.status !== "Đã đăng");
        }
      }
      if (counterRes.ok) {
        counters = await counterRes.json();
      }

      // Stat cards
      const unposted = products.filter((p: any) => p.status !== "Đã đăng").length;
      const hotTodayEl = document.getElementById("statHotToday");
      const postedTodayEl = document.getElementById("statPostedToday");
      const unpostedEl = document.getElementById("statUnposted");
      const dateEl = document.getElementById("statDate");
      const cycleEl = document.getElementById("statCycle5");
      const statsEl = document.getElementById("fbpostStats");

      if (hotTodayEl) hotTodayEl.textContent = String(products.length);
      if (postedTodayEl && counters) postedTodayEl.textContent = String(counters.posted_today || 0);
      if (unpostedEl) unpostedEl.textContent = String(unposted);
      if (dateEl && counters) dateEl.textContent = counters.date || "";
      if (cycleEl && counters) cycleEl.textContent = `${counters.cycle_5_count || 0}/${counters.cycle_5_limit || 50}`;
      if (statsEl) statsEl.textContent = `${products.length} sản phẩm • ${unposted} chưa đăng`;

      if (products.length === 0) {
        listEl.innerHTML = `<div class="text-center py-10 bg-surface rounded-2xl border border-line text-sm text-slate-500">Chưa có sản phẩm Hot Hit. Bấm "Quét đa nguồn" để tải từ các nguồn sỉ.</div>`;
        return;
      }

      listEl.innerHTML = products.map((p) => {
        const imgSrc = safeImageSrc(p.image_url || "");
        const posted = p.status === "Đã đăng";
        const score = Math.round((p.score || 0) * 10) / 10;
        const scoreColor = score >= 70 ? "text-emerald-600" : score >= 40 ? "text-amberbrand-600" : "text-slate-500";
        const sourceLabel = p.source || "N/A";
        const groupLabel = p.category_group || "Khác";
        const groupColor =
          groupLabel === "Zabawki" ? "bg-blue-50 text-blue-700 border-blue-100" :
          groupLabel === "AGD" ? "bg-purple-50 text-purple-700 border-purple-100" :
          groupLabel === "Sezonowe" ? "bg-orange-50 text-orange-700 border-orange-100" :
          "bg-slate-50 text-slate-700 border-slate-100";

        return `
          <div data-product-sku="${escapeHtml(p.sku)}" class="flex flex-col sm:flex-row gap-3 p-3 rounded-2xl border border-line bg-white ${posted ? "opacity-60" : ""}">
            <div class="relative aspect-square w-16 h-16 sm:w-20 sm:h-20 rounded-xl overflow-hidden bg-white p-0.5 border border-line flex items-center justify-center flex-shrink-0">
              <img src="${escapeHtml(imgSrc || "")}" data-raw-src="${escapeHtml(safeRawImageSrc(p.image_url || ""))}" alt="${escapeHtml(p.name_pl)}" ${imgSrc ? `data-hd-zoom-url="${escapeHtml(imgSrc)}" data-hd-zoom-title="${escapeHtml(p.name_pl)}" title="Kliknij, aby powiększyć w Full HD"` : ""} decoding="async" class="hd-product-img w-full h-full object-contain ${imgSrc ? "cursor-zoom-in" : "opacity-30"}">
              ${p.badge ? `<span class="absolute top-1 left-1 px-2 py-0.5 rounded text-[9px] font-extrabold ${getBadgeStyle(p.badge)}">${escapeHtml(p.badge)}</span>` : ""}
              <span class="absolute top-1 right-1 px-2 py-0.5 rounded text-[9px] font-extrabold ${scoreColor}">#${score}</span>
            </div>
            <div class="flex-1 min-w-0">
              <div class="flex items-center gap-1 mb-1">
                <span class="px-2 py-0.5 rounded text-[9px] font-bold border ${groupColor}">${escapeHtml(groupLabel)}</span>
                <span class="px-2 py-0.5 rounded text-[9px] font-bold bg-slate-100 text-slate-600 border border-slate-200">${escapeHtml(sourceLabel)}</span>
                ${posted ? `<span class="px-2 py-0.5 rounded text-[9px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-100">✓ Đã đăng</span>` : ""}
              </div>
              <h4 class="font-bold text-navy-900 text-sm leading-snug line-clamp-2">${escapeHtml(p.name_pl)}</h4>
              <p class="text-xs text-slate-500 mt-0.5">SKU: ${escapeHtml(p.sku)} • ${escapeHtml(String(p.pack_size || 5))} szt</p>
            </div>
            <div class="flex flex-col sm:flex-row gap-2">
              ${!posted ? `
                <button type="button" data-action="approve-to-catalog" data-sku="${escapeHtml(p.sku)}" class="px-2.5 py-1.5 rounded-xl bg-surface hover:bg-slate-100 text-xs font-bold text-slate-600 border border-line transition cursor-pointer">Nạp vào kho</button>
                <button type="button" data-action="preview-fb" data-sku="${escapeHtml(p.sku)}" data-name="${escapeHtml(p.name_pl)}" data-category="${escapeHtml(p.category_group || "")}" data-source="${escapeHtml(p.source || "")}" data-image="${escapeHtml(p.image_url || "")}" class="px-2.5 py-1.5 rounded-xl bg-amberbrand-50 hover:bg-amberbrand-100 text-amberbrand-700 border border-amberbrand-200 text-xs font-bold transition cursor-pointer">Soạn & Xem trước</button>
                <button type="button" data-action="post-fb" data-sku="${escapeHtml(p.sku)}" data-name="${escapeHtml(p.name_pl)}" data-category="${escapeHtml(p.category_group || "")}" data-source="${escapeHtml(p.source || "")}" data-image="${escapeHtml(p.image_url || "")}" class="px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-bold transition cursor-pointer">Đăng FB ngay</button>
                <button type="button" data-action="toggle-queue" data-sku="${escapeHtml(p.sku)}" class="px-2.5 py-1.5 rounded-xl bg-navy-50 hover:bg-navy-100 text-navy-700 border border-navy-100 text-xs font-bold transition cursor-pointer">${fbpostSelectedSkus.has(p.sku) ? "✓ Hàng chờ" : "⏰ Hàng chờ"}</button>
              ` : `
                <button type="button" disabled class="px-2.5 py-1.5 rounded-xl bg-slate-100 text-slate-400 border border-slate-200 text-xs font-bold cursor-not-allowed">Đã đăng</button>
              `}
            </div>
          </div>
        `;
      }).join("");

      attachFbpostEventListeners();
      updateQueueButton();
    } catch (err) {
      listEl.innerHTML = `<div class="text-center py-10 bg-surface rounded-2xl border border-line text-sm text-slate-500">Lỗi tải danh sách: ${err instanceof Error ? err.message : "Lỗi không xác định"}</div>`;
    }
  })();
}

function attachFbpostEventListeners() {
  const listEl = document.getElementById("fbpostList");
  if (!listEl) return;

  // Filter chips
  listEl.querySelectorAll<HTMLElement>("[data-action='approve-to-catalog']").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const sku = btn.dataset.sku || "";
      try {
        const res = await fetch("/api/admin/hot-hit/approve-to-catalog", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sku }),
        });
        if (res.ok) {
          showToast("Đã nạp sản phẩm vào kho (B2B, không giá công khai)!");
          renderBestsellerFbTab();
        } else {
          showToast("Không nạp được sản phẩm vào kho", "error");
        }
      } catch {
        showToast("Lỗi kết nối khi nạp vào kho", "error");
      }
    });
  });

  listEl.querySelectorAll<HTMLElement>("[data-action='preview-fb']").forEach((btn) => {
    btn.addEventListener("click", () => {
      const sku = btn.dataset.sku || "";
      const name = btn.dataset.name || "";
      const category = btn.dataset.category || "";
      const source = btn.dataset.source || "";
      const image = btn.dataset.image || "";
      openFbPreview({ sku, name_pl: name, category_group: category, source, image_url: image });
    });
  });

  listEl.querySelectorAll<HTMLElement>("[data-action='post-fb']").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const sku = btn.dataset.sku || "";
      const name = btn.dataset.name || "";
      const category = btn.dataset.category || "";
      const source = btn.dataset.source || "";
      const image = btn.dataset.image || "";

      // Tự động soạn nội dung trước khi đăng
      try {
        const prevRes = await fetch("/api/admin/hot-hit/preview-fb", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name_pl: name, category_group: category, source, hookIndex: 0 }),
        });
        if (prevRes.ok) {
          const data = await prevRes.json();
          openFbPreview({ sku, name_pl: name, category_group: category, source, image_url: image }, data.caption || "", data.firstComment || data.first_comment || "");
        } else {
          openFbPreview({ sku, name_pl: name, category_group: category, source, image_url: image });
        }
      } catch {
        openFbPreview({ sku, name_pl: name, category_group: category, source, image_url: image });
      }
    });
  });

  listEl.querySelectorAll<HTMLElement>("[data-action='toggle-queue']").forEach((btn) => {
    btn.addEventListener("click", () => {
      const sku = btn.dataset.sku || "";
      if (fbpostSelectedSkus.has(sku)) {
        fbpostSelectedSkus.delete(sku);
      } else {
        fbpostSelectedSkus.add(sku);
      }
      renderBestsellerFbTab();
      updateQueueButton();
    });
  });
}

function updateQueueButton() {
  const btn = document.getElementById("btnQueueBulk") as HTMLButtonElement | null;
  const countEl = document.getElementById("queueSelectedCount");
  if (!btn) return;
  if (fbpostSelectedSkus.size === 0) {
    btn.disabled = true;
    if (countEl) countEl.textContent = "";
  } else {
    btn.disabled = false;
    if (countEl) countEl.textContent = `(${fbpostSelectedSkus.size} đã chọn)`;
  }
}

function openFbPreview(product: { sku: string; name_pl: string; category_group: string; source: string; image_url: string }, caption?: string, firstComment?: string) {
  fbpostCurrentPreview = product;
  const modal = document.getElementById("fbPreviewModal");
  const captionEl = document.getElementById("fbPreviewCaption") as HTMLTextAreaElement | null;
  const firstCommentEl = document.getElementById("fbPreviewFirstComment") as HTMLTextAreaElement | null;
  const safetyEl = document.getElementById("fbPreviewSafety");
  const issuesEl = document.getElementById("fbPreviewIssues");
  const hookEl = document.getElementById("fbPreviewHook");
  const sourceEl = document.getElementById("fbPreviewSource");

  const hooks = ["A (mới về kho)", "B (top khách hỏi)", "C (gợi ý nguồn hàng)", "D (đập hộp lô hàng)", "E (xu hướng mùa lễ)"];
  const hookIndex = 0;

  // Fallback caption nếu API lỗi — luôn có nội dung sẵn ngay khi mở modal
  const fallbackCaption = `Nowa dostawa trafia do naszego hurtowego magazynu w Wólce Kosowskiej — ${product.name_pl} już dostępne w pełnych kartonach dla sklepów i sprzedawców.

Kategoria: ${product.category_group}. Źródło: ${product.source}.

Dostępne w pełnych opakowaniach hurtowych — wysyłka 24h z Wólki Kosowskiej na terenie Polski i UE.

Napisz HURT w komentarzu lub na Messengerze — wyślemy aktualną ofertę hurtową i zdjęcia z magazynu.

Kontakt hurtowy: WhatsApp +48 880 659 992`;

  const fallbackFirstComment = `🔗 Sklep internetowy: https://mixhurtwolka.shop
💬 WhatsApp — ceny hurtowe: https://wa.me/48880659992

Zapytaj o hurtową cenę i dostępność "${product.name_pl}" w naszym magazynie w Wólce Kosowskiej.

#WólkaKosowska #MixHurtWolka #HurtowniaZabawek #HurtowniaAGD #Hurtownia #ZabawkiHurt #AGDHurt #SprzedażHurtowa #Dystrybucja #EcommercePL #Wólka #Hurt #SklepDlaSprzedawców #AsortymentHurtowy #Dostawa24h #PolskaHurtownia #B2BPolska #HurtowyImport #ZaopatrzenieSklepów #SprzedażInternetowa #ProduktyDlaSklepów #DlaSprzedawców #HandelHurtowy #MagazynHurtowy #OfertaHurtowa #ProduktyDlaBiznesu #Dystrybutor #Zaopatrzenie #DlaSklepów #HandelDetaliczny #DystrybucjaProduktów #DlaPrzedsiębiorców #AsortymentDlaSklepów #HurtowyAsortyment #WólkaKosowskaHurt`;

  if (modal) modal.classList.remove("hidden");
  if (captionEl) captionEl.value = caption || fallbackCaption;
  if (firstCommentEl) firstCommentEl.value = firstComment || fallbackFirstComment;
  if (safetyEl) safetyEl.textContent = "100% An toàn";
  if (safetyEl) safetyEl.className = "px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-100";
  if (issuesEl) issuesEl.classList.add("hidden");
  if (hookEl) hookEl.textContent = hooks[hookIndex];
  if (sourceEl) sourceEl.textContent = product.source;

  // Chạy pre-flight safety check — nếu lỗi vẫn giữ fallback caption
  void (async () => {
    try {
      const res = await fetch("/api/skills/b2b-wholesale-ops", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "validate", caption: captionEl?.value || "", firstComment: firstCommentEl?.value || "" }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.ok && data.data) {
          const d = data.data as { safe: boolean; score: number; issues: string[] };
          const score = typeof d.score === "number" ? d.score : 100;
          if (safetyEl) {
            safetyEl.textContent = `${score}% An toàn`;
            safetyEl.className = d.safe
              ? `px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-100`
              : `px-2 py-0.5 rounded text-[10px] font-bold bg-red-50 text-red-700 border border-red-100`;
          }
          if (issuesEl) {
            if (d.issues.length > 0) {
              issuesEl.classList.remove("hidden");
              issuesEl.textContent = d.issues.join(" ");
            } else {
              issuesEl.classList.add("hidden");
            }
          }
        }
      }
    } catch {
      // silent — fallback caption đã được hiển thị
    }
  })();
}

// Gắn sự kiện cho các nút ngoài danh sách (nút action trong header tab)
document.getElementById("refresh-fbpost")?.addEventListener("click", () => {
  fbpostFilter = { group: "", status: "" };
  document.querySelectorAll<HTMLElement>(".filter-chip").forEach((el) => {
    el.className = el.dataset.filter === "group:Tất cả"
      ? "filter-chip px-3 py-1.5 rounded-xl bg-amberbrand-50 text-amberbrand-700 border border-amberbrand-100 text-xs font-bold transition cursor-pointer active-filter"
      : "filter-chip px-3 py-1.5 rounded-xl bg-white text-slate-600 border border-line text-xs font-bold transition cursor-pointer";
  });
  renderBestsellerFbTab();
});

document.getElementById("scan-multi-source")?.addEventListener("click", async () => {
  const btn = document.getElementById("scan-multi-source");
  const original = btn?.textContent || "";
  if (btn) btn.textContent = "Đang quét...";
  try {
    const res = await fetch("/api/admin/hot-hit/scan-multi-source", { method: "POST" });
    if (res.ok) {
      const data = await res.json();
      showToast(`Đã quét: ${data.total || 0} sản phẩm từ ${(data.sources_used || []).join(", ")}`);
      renderBestsellerFbTab();
    } else {
      showToast("Không quét được nguồn hàng", "error");
    }
  } catch {
    showToast("Lỗi kết nối khi quét nguồn", "error");
  } finally {
    if (btn) btn.textContent = original;
  }
});

// Filter chip clicks (delegated)
document.getElementById("adminTabFbpost")?.addEventListener("click", (e) => {
  const target = e.target as HTMLElement | null;
  if (!target || !target.matches(".filter-chip")) return;
  const filter = target.dataset.filter || "";
  const [type, value] = filter.split(":");
  fbpostFilter = { group: type === "group" ? value : "", status: type === "status" ? value : "" };

  document.querySelectorAll<HTMLElement>(".filter-chip").forEach((el) => {
    const isActive = el.dataset.filter === filter;
    el.className = isActive
      ? "filter-chip px-3 py-1.5 rounded-xl bg-amberbrand-50 text-amberbrand-700 border border-amberbrand-100 text-xs font-bold transition cursor-pointer active-filter"
      : "filter-chip px-3 py-1.5 rounded-xl bg-white text-slate-600 border border-line text-xs font-bold transition cursor-pointer";
  });
  renderBestsellerFbTab();
});

// Nút nạp hàng loạt
document.getElementById("btnQueueBulk")?.addEventListener("click", async () => {
  if (fbpostSelectedSkus.size === 0) return;
  const btn = document.getElementById("btnQueueBulk");
  const original = btn?.textContent || "";
  if (btn) btn.textContent = "Đang nạp hàng chờ...";
  try {
    const res = await fetch("/api/admin/hot-hit/queue-bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ skus: Array.from(fbpostSelectedSkus) }),
    });
    if (res.ok) {
      const data = await res.json();
      showToast(`Đã đưa ${data.queued || 0} sản phẩm vào hàng chờ đăng FB.`);
      fbpostSelectedSkus.clear();
      updateQueueButton();
      renderBestsellerFbTab();
    } else {
      showToast("Không tạo được hàng chờ", "error");
    }
  } catch {
    showToast("Lỗi kết nối khi tạo hàng chờ", "error");
  } finally {
    if (btn) btn.textContent = original;
  }
});

// Modal events
document.getElementById("close-fb-preview")?.addEventListener("click", () => {
  document.getElementById("fbPreviewModal")?.classList.add("hidden");
  fbpostCurrentPreview = null;
});

document.getElementById("fb-preview-change-hook")?.addEventListener("click", () => {
  if (!fbpostCurrentPreview) return;
  const hooks = ["A (mới về kho)", "B (top khách hỏi)", "C (gợi ý nguồn hàng)", "D (đập hộp lô hàng)", "E (xu hướng mùa lễ)"];
  const current = document.getElementById("fbPreviewHook")?.textContent || "";
  const idx = hooks.indexOf(current);
  const nextIdx = (idx + 1) % hooks.length;
  const next = hooks[nextIdx];
  document.getElementById("fbPreviewHook")!.textContent = next;

  // Gọi lại preview với hook mới — có fallback tức thì nếu API lỗi
  const captionEl = document.getElementById("fbPreviewCaption") as HTMLTextAreaElement | null;
  const firstCommentEl = document.getElementById("fbPreviewFirstComment") as HTMLTextAreaElement | null;

  const fallbackCaption = `Nowa dostawa trafia do naszego hurtowego magazynu w Wólce Kosowskiej — ${fbpostCurrentPreview.name_pl} już dostępne w pełnych kartonach dla sklepów i sprzedawców.

Kategoria: ${fbpostCurrentPreview.category_group}. Źródło: ${fbpostCurrentPreview.source}.

Dostępne w pełnych opakowaniach hurtowych — wysyłka 24h z Wólki Kosowskiej na terenie Polski i UE.

Napisz HURT w komentarzu lub na Messengerze — wyślemy aktualną ofertę hurtową i zdjęcia z magazynu.

Kontakt hurtowy: WhatsApp +48 880 659 992`;

  const fallbackFirstComment = `🔗 Sklep internetowy: https://mixhurtwolka.shop
💬 WhatsApp — ceny hurtowe: https://wa.me/48880659992

Zapytaj o hurtową cenę i dostępność "${fbpostCurrentPreview.name_pl}" w naszym magazynie w Wólce Kosowskiej.

#WólkaKosowska #MixHurtWolka #HurtowniaZabawek #HurtowniaAGD #Hurtownia #ZabawkiHurt #AGDHurt #SprzedażHurtowa #Dystrybucja #EcommercePL #Wólka #Hurt #SklepDlaSprzedawców #AsortymentHurtowy #Dostawa24h #PolskaHurtownia #B2BPolska #HurtowyImport #ZaopatrzenieSklepów #SprzedażInternetowa #ProduktyDlaSklepów #DlaSprzedawców #HandelHurtowy #MagazynHurtowy #OfertaHurtowa #ProduktyDlaBiznesu #Dystrybutor #Zaopatrzenie #DlaSklepów #HandelDetaliczny #DystrybucjaProduktów #DlaPrzedsiębiorców #AsortymentDlaSklepów #HurtowyAsortyment #WólkaKosowskaHurt`;

  if (captionEl) captionEl.value = fallbackCaption;
  if (firstCommentEl) firstCommentEl.value = fallbackFirstComment;

  void (async () => {
    try {
      const res = await fetch("/api/admin/hot-hit/preview-fb", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name_pl: fbpostCurrentPreview!.name_pl, category_group: fbpostCurrentPreview!.category_group, source: fbpostCurrentPreview!.source, hookIndex: nextIdx }),
      });
      if (res.ok) {
        const data = await res.json();
        if (captionEl) captionEl.value = data.caption || fallbackCaption;
        if (firstCommentEl) firstCommentEl.value = data.firstComment || data.first_comment || fallbackFirstComment;
      }
    } catch {
      // silent — fallback caption đã được gán
    }
  })();
});

document.getElementById("fb-preview-post")?.addEventListener("click", async () => {
  if (!fbpostCurrentPreview) return;
  const btn = document.getElementById("fb-preview-post") as HTMLButtonElement | null;
  const captionEl = document.getElementById("fbPreviewCaption") as HTMLTextAreaElement | null;
  const firstCommentEl = document.getElementById("fbPreviewFirstComment") as HTMLTextAreaElement | null;
  const caption = captionEl?.value || "";
  const firstComment = firstCommentEl?.value || "";

  // Khóa nút + spinner khi đang gửi
  if (btn) { btn.disabled = true; btn.textContent = "📱 Đang đăng..."; }

  try {
    // Pre-flight safety check
    try {
      const res = await fetch("/api/skills/b2b-wholesale-ops", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "validate", caption, firstComment }),
      });
      if (res.ok) {
        const data = (await res.json()) as { ok?: boolean; data?: { safe?: boolean } };
        if (data.ok && data.data && !(data.data.safe)) {
          showToast("Nội dung không an toàn — vui lòng sửa lại trước khi đăng", "error");
          return;
        }
      }
    } catch {
      // fallback
    }

    const postRes = await fetch("/api/admin/hot-hit/post-fb", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sku: fbpostCurrentPreview!.sku,
        caption,
        firstComment,
        images: [fbpostCurrentPreview!.image_url].filter(Boolean),
        productName: fbpostCurrentPreview!.name_pl,
        category: fbpostCurrentPreview!.category_group,
        source: fbpostCurrentPreview!.source,
      }),
    });
    if (postRes.ok) {
      const data = (await postRes.json()) as { postId?: string };
      showToast(`Đã đăng FB: ${data.postId || "OK"}`);
      document.getElementById("fbPreviewModal")?.classList.add("hidden");
      fbpostCurrentPreview = null;
      renderBestsellerFbTab();
    } else {
      const errData = await postRes.json().catch(() => ({})) as { message?: string };
      showToast(errData.message || "Không đăng được bài FB", "error");
    }
  } catch {
    showToast("Lỗi kết nối khi đăng FB", "error");
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "📱 Đăng FB ngay"; }
  }
});

document.getElementById("fb-preview-queue")?.addEventListener("click", () => {
  if (!fbpostCurrentPreview) return;
  fbpostSelectedSkus.add(fbpostCurrentPreview.sku);
  updateQueueButton();
  renderBestsellerFbTab();
  document.getElementById("fbPreviewModal")?.classList.add("hidden");
  fbpostCurrentPreview = null;
  showToast("Đã đưa vào hàng chờ giờ vàng!");
});




function openQuickView(id: string) {
  const p = state.products.find((x) => x.id === id);
  if (!p) return;
  state.qvProductId = id;
  state.qvQty = 1;
  void recordInteraction(id, "view", "shop", { source: "quick_view" });
  const isSoldOut = p.stock === "Wyprzedany";
  const imgSrc = safeImageSrc(p.imageUrl);
  const rawSrc = safeRawImageSrc(p.imageUrl);
  const content = document.getElementById("quickViewContent");
  if (!content) return;

  content.innerHTML = `
    <div class="grid grid-cols-1 md:grid-cols-12">
      <div class="md:col-span-7 bg-white border-b md:border-b-0 md:border-r border-line/70 min-h-[340px] md:min-h-[540px] max-h-[82vh] p-3 sm:p-5 flex items-center justify-center relative group">
        <img
          src="${escapeHtml(imgSrc)}"
          data-raw-src="${escapeHtml(rawSrc)}"
          alt="${escapeHtml(getDisplayProductName(p))}"
          decoding="sync"
          fetchpriority="high"
          data-hd-zoom="${escapeHtml(p.id)}"
          data-fallback-label="${escapeHtml(getDisplayProductName(p))}"
          title="Kliknij, aby powiększyć zdjęcie w jakości Full HD (do 500%)"
          class="js-qv-img hd-product-img max-w-full max-h-[76vh] w-full h-full object-contain cursor-zoom-in"
        >
        ${
          p.badge
            ? `<span class="absolute top-4 left-4 px-3 py-1 rounded-full text-xs font-extrabold ${getBadgeStyle(
                p.badge,
              )}">${escapeHtml(p.badge)}</span>`
            : ""
        }
        <span id="qvImageResBadge" class="hidden absolute top-4 right-14 md:right-4 px-2.5 py-1 rounded-full text-[10px] font-mono font-extrabold shadow-xs"></span>
        <div class="absolute bottom-3.5 left-3.5 right-3.5 flex items-center justify-between gap-2 pointer-events-none">
          ${
            imgSrc
              ? `<a href="${escapeHtml(imgSrc)}" target="_blank" rel="noopener noreferrer" download title="Otwórz / pobierz oryginał zdjęcia" class="pointer-events-auto px-3 py-1.5 rounded-full bg-white/95 hover:bg-surface border border-line text-navy-900 text-xs font-bold shadow-sm flex items-center gap-1 transition"><span>⬇</span><span class="hidden sm:inline">Oryginał</span></a>`
              : `<span></span>`
          }
          <button
            type="button"
            data-hd-zoom="${escapeHtml(p.id)}"
            title="Otwórz pełny ekran Full HD (zoom do 500%)"
            class="pointer-events-auto px-3.5 py-1.5 rounded-full bg-navy-900/90 hover:bg-navy-900 backdrop-blur-md text-white text-xs font-bold shadow-md flex items-center gap-1.5 transition cursor-pointer"
          >
            <span>🔍</span>
            <span>Full HD 500%</span>
          </button>
        </div>
      </div>
      <div class="md:col-span-5 p-6 sm:p-7 flex flex-col justify-between space-y-5">
        <div class="space-y-3">
          <div class="flex flex-wrap items-center gap-2 text-xs">
            <span class="px-2.5 py-1 rounded-full font-bold bg-amberbrand-50 text-amberbrand-600">${escapeHtml(
              p.category,
            )}</span>
            ${
              state.isAdmin
                ? `<span class="font-mono text-slate-400" translate="no">${escapeHtml(p.sku)}</span>`
                : ""
            }
            <span class="px-2.5 py-1 rounded-full font-bold bg-navy-900/5 border border-navy-900/10 text-navy-900">📦 ${getEffectivePackSize(
              p,
            )} ${escapeHtml(t("unit_szt"))}/${escapeHtml(t("pack_short"))}</span>
            <span class="px-2.5 py-1 rounded-full font-semibold ${
              isSoldOut ? "bg-slate-200 text-slate-600" : "bg-emerald-50 text-emerald-700"
            }">${escapeHtml(translateStock(p.stock))}</span>
          </div>
          <h3 class="font-display text-xl sm:text-2xl font-extrabold text-navy-900 leading-tight">${escapeHtml(
            getDisplayProductName(p),
          )}</h3>
          <p class="text-xs font-semibold text-slate-500">${escapeHtml(
            p.variant || `${t("qv_pack_prefix")} ${p.packSize} ${t("unit_szt")}`,
          )}</p>
          <p class="text-sm text-slate-600 leading-relaxed">${escapeHtml(
            p.desc || t("qv_default_desc"),
          )}</p>

          <div class="bg-surface rounded-2xl p-3.5 border border-line space-y-2">
            ${
              hasValidPrice(p)
                ? `<p class="text-[11px] font-bold uppercase tracking-wider text-slate-500">${escapeHtml(
                    isBruttoMode() ? t("qv_tiers_gross") : t("qv_tiers_net"),
                  )}</p>
            <div class="grid grid-cols-3 gap-2 text-center text-xs">
              <div class="bg-white p-2 rounded-xl border border-line">
                <span class="text-[10px] text-slate-500 block">${escapeHtml(t("qv_c_1_2"))}</span>
                <strong class="text-navy-900 font-bold">${formatDisplayPLN(p.packPrice)}</strong>
              </div>
              <div class="bg-white p-2 rounded-xl border border-amberbrand-500/40">
                <span class="text-[10px] text-amberbrand-600 font-bold block">${escapeHtml(t("qv_c_3_9"))}</span>
                <strong class="text-navy-900 font-bold">${formatDisplayPLN(p.packPrice * 0.95)}</strong>
              </div>
              <div class="bg-white p-2 rounded-xl border border-emerald-400/60">
                <span class="text-[10px] text-emerald-700 font-bold block">${escapeHtml(t("qv_c_10"))}</span>
                <strong class="text-navy-900 font-bold">${formatDisplayPLN(p.packPrice * 0.9)}</strong>
              </div>
            </div>
            <p class="text-[11px] text-slate-500 text-center">${formatPackBreakdownHtml(p)}</p>`
                : `<p class="text-[11px] text-center text-amberbrand-600 font-semibold" translate="no">${escapeHtml(t("contact_wa_quote"))} • +48 880 659 992</p>`
            }
          </div>
        </div>

        <div class="flex items-center gap-2 sm:gap-3 pt-2">
          <div class="flex items-center border border-line rounded-2xl bg-surface">
            <button type="button" data-qv-delta="-1" class="w-10 h-12 font-bold text-slate-600 hover:text-navy-900 cursor-pointer">−</button>
            <span id="qvQtyVal" class="w-8 text-center text-sm font-extrabold text-navy-900">1</span>
            <button type="button" data-qv-delta="1" class="w-10 h-12 font-bold text-slate-600 hover:text-navy-900 cursor-pointer">+</button>
          </div>
          <button type="button" data-action="qv-add-cart" ${
            isSoldOut ? "disabled" : ""
          } class="flex-1 h-12 ${
            isSoldOut
              ? "bg-slate-200 text-slate-400"
              : "bg-navy-900 hover:bg-navy-800 text-white cursor-pointer"
          } font-bold text-sm rounded-2xl transition shadow-sm">
            ${escapeHtml(isSoldOut ? t("sold_out") : t("add_to_cart"))}
          </button>
          <button type="button" data-action="copy-product-link" title="${escapeHtml(t("qv_copy_title"))}" class="h-12 px-3.5 rounded-2xl bg-surface hover:bg-amberbrand-50 text-navy-900 border border-line text-xs font-bold transition cursor-pointer shrink-0">
            🔗
          </button>
        </div>
      </div>
    </div>
  `;

  const qvImg = content.querySelector<HTMLImageElement>("img.js-qv-img");
  const qvResBadge = content.querySelector<HTMLElement>("#qvImageResBadge");
  if (qvImg) {
    const qvLabel = getDisplayProductName(p);
    const showQvRes = () => {
      if (!qvResBadge || qvImg.naturalWidth <= 0 || qvImg.naturalHeight <= 0) return;
      const cls = classifyImageResolution(qvImg.naturalWidth, qvImg.naturalHeight);
      qvResBadge.textContent = `${cls.tier} • ${qvImg.naturalWidth}×${qvImg.naturalHeight}`;
      qvResBadge.className = `absolute top-4 right-14 md:right-4 px-2.5 py-1 rounded-full text-[10px] font-mono font-extrabold shadow-xs ${cls.badgeClass}`;
    };
    qvImg.addEventListener("load", showQvRes, { once: true });
    if (qvImg.complete && qvImg.naturalWidth > 0) showQvRes();
    wireImageFallback(qvImg, qvLabel);
  }

  document.getElementById("quickViewModal")?.classList.remove("hidden");
  document.body.style.overflow = "hidden";
  syncUrlWithState(id);
}

function closeQuickView() {
  document.getElementById("quickViewModal")?.classList.add("hidden");
  document.body.style.overflow = "";
  syncUrlWithState();
}

const hdLightboxState = {
  scale: 1,
  x: 0,
  y: 0,
  dragging: false,
  moved: false,
  startX: 0,
  startY: 0,
  currentProductId: "" as string,
  galleryIds: [] as string[],
  activePointers: new Map<number, { x: number; y: number }>(),
  pinchStartDist: 0,
  pinchStartScale: 1,
};

function applyHdLightboxTransform() {
  const img = document.getElementById("hdLightboxImg") as HTMLImageElement | null;
  const stage = document.getElementById("hdLightboxStage");
  const label = document.getElementById("hdLightboxZoomLabel");
  if (img) {
    img.style.transform = `translate3d(${hdLightboxState.x}px, ${hdLightboxState.y}px, 0) scale(${hdLightboxState.scale})`;
  }
  if (stage) {
    stage.classList.toggle("cursor-zoom-in", hdLightboxState.scale <= 1);
    stage.classList.toggle("cursor-grab", hdLightboxState.scale > 1 && !hdLightboxState.dragging);
    stage.classList.toggle("cursor-grabbing", hdLightboxState.scale > 1 && hdLightboxState.dragging);
  }
  if (label) {
    label.textContent = `${Math.round(hdLightboxState.scale * 100)}%`;
  }
}

function setHdLightboxZoom(nextScale: number) {
  const clamped = Math.min(5, Math.max(1, Math.round(nextScale * 100) / 100));
  hdLightboxState.scale = clamped;
  if (clamped <= 1) {
    hdLightboxState.x = 0;
    hdLightboxState.y = 0;
  }
  applyHdLightboxTransform();
}

function setHdLightboxNativeZoom() {
  const img = document.getElementById("hdLightboxImg") as HTMLImageElement | null;
  if (!img || img.naturalWidth <= 0) return;
  const rect = img.getBoundingClientRect();
  const baseWidth = rect.width / Math.max(hdLightboxState.scale, 0.01);
  if (baseWidth <= 0) return;
  const nativeScale = Math.min(5, Math.max(1, img.naturalWidth / baseWidth));
  if (Math.abs(hdLightboxState.scale - nativeScale) < 0.08) {
    setHdLightboxZoom(1);
  } else {
    hdLightboxState.x = 0;
    hdLightboxState.y = 0;
    setHdLightboxZoom(nativeScale);
  }
}

function toggleHdLightboxFullscreen() {
  const modal = document.getElementById("hdLightboxModal");
  if (!modal) return;
  if (document.fullscreenElement) {
    void document.exitFullscreen().catch(() => {});
  } else if (modal.requestFullscreen) {
    void modal.requestFullscreen().catch(() => {});
  }
}

function updateHdLightboxResolutionBadge(w: number, h: number) {
  const resEl = document.getElementById("hdLightboxRes");
  const badgeEl = document.getElementById("hdLightboxQualityBadge");
  if (w <= 0 || h <= 0) return;
  if (resEl) {
    resEl.textContent = `${w}×${h} px`;
    resEl.classList.remove("hidden");
  }
  if (badgeEl) {
    const cls = classifyImageResolution(w, h);
    badgeEl.textContent = cls.tier;
    badgeEl.className = `px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider shrink-0 ${cls.badgeClass}`;
  }
}

function renderHdLightboxImage(imgSrc: string, rawSrc: string, displayTitle: string, downloadName: string) {
  const modal = document.getElementById("hdLightboxModal");
  const img = document.getElementById("hdLightboxImg") as HTMLImageElement | null;
  const titleEl = document.getElementById("hdLightboxTitle");
  const resEl = document.getElementById("hdLightboxRes");
  const dlEl = document.getElementById("hdLightboxDownload") as HTMLAnchorElement | null;
  if (!modal || !img) return;

  hdLightboxState.scale = 1;
  hdLightboxState.x = 0;
  hdLightboxState.y = 0;
  hdLightboxState.dragging = false;
  hdLightboxState.moved = false;
  hdLightboxState.activePointers.clear();
  hdLightboxState.pinchStartDist = 0;

  if (titleEl) titleEl.textContent = displayTitle;
  if (resEl) resEl.textContent = "Ładowanie Full HD…";
  if (dlEl) {
    dlEl.href = imgSrc;
    dlEl.download = downloadName;
  }

  img.alt = displayTitle;
  img.dataset.rawSrc = rawSrc;
  img.onerror = () => {
    if (img.dataset.rawSrc && img.getAttribute("src") !== img.dataset.rawSrc) {
      const next = img.dataset.rawSrc;
      img.dataset.rawSrc = "";
      img.src = next;
    }
  };
  img.onload = () => {
    updateHdLightboxResolutionBadge(img.naturalWidth, img.naturalHeight);
  };
  img.src = imgSrc;
  if (img.complete && img.naturalWidth > 0) {
    updateHdLightboxResolutionBadge(img.naturalWidth, img.naturalHeight);
  }

  applyHdLightboxTransform();
  modal.classList.remove("hidden");
  document.body.style.overflow = "hidden";
}

function updateHdLightboxGalleryControls() {
  const prevBtn = document.getElementById("hdLightboxPrev");
  const nextBtn = document.getElementById("hdLightboxNext");
  const counterEl = document.getElementById("hdLightboxCounter");
  const total = hdLightboxState.galleryIds.length;
  const idx = hdLightboxState.currentProductId
    ? hdLightboxState.galleryIds.indexOf(hdLightboxState.currentProductId)
    : -1;
  const showNav = total > 1 && idx >= 0;

  prevBtn?.classList.toggle("hidden", !showNav);
  nextBtn?.classList.toggle("hidden", !showNav);
  if (counterEl) {
    if (showNav) {
      counterEl.textContent = `${formatPlNumber(idx + 1)} / ${formatPlNumber(total)}`;
      counterEl.classList.remove("hidden");
    } else {
      counterEl.textContent = "";
      counterEl.classList.add("hidden");
    }
  }
}

function openHdLightbox(productId: string) {
  const p = state.products.find((x) => x.id === productId);
  if (!p) return;
  const imgSrc = safeImageSrc(p.imageUrl);
  if (!imgSrc) return;

  const filteredIds = getFilteredProducts().map((x) => x.id);
  if (filteredIds.includes(productId)) {
    hdLightboxState.galleryIds = filteredIds;
  } else {
    hdLightboxState.galleryIds = [productId];
  }
  hdLightboxState.currentProductId = productId;

  const displayTitle = getDisplayProductName(p);
  const safeSlug = (p.sku || p.id || "mixhurt").replace(/[^a-zA-Z0-9_-]+/g, "-");
  renderHdLightboxImage(imgSrc, safeRawImageSrc(p.imageUrl), displayTitle, `${safeSlug}-fullhd.webp`);
  updateHdLightboxGalleryControls();

  // Preload adjacent product images for instant Full HD switching
  const idx = hdLightboxState.galleryIds.indexOf(productId);
  if (idx >= 0 && hdLightboxState.galleryIds.length > 1) {
    for (const offset of [-1, 1]) {
      const adjId = hdLightboxState.galleryIds[(idx + offset + hdLightboxState.galleryIds.length) % hdLightboxState.galleryIds.length];
      const adjProd = state.products.find((x) => x.id === adjId);
      const adjSrc = adjProd ? safeImageSrc(adjProd.imageUrl) : "";
      if (adjSrc) {
        const preload = new Image();
        preload.src = adjSrc;
      }
    }
  }
}

function openHdLightboxUrl(url: string, title = "Zdjęcie produktu Full HD") {
  const safeUrl = url.startsWith("data:image/") ? url : safeImageSrc(url);
  if (!safeUrl) return;
  hdLightboxState.currentProductId = "";
  hdLightboxState.galleryIds = [];
  renderHdLightboxImage(safeUrl, url.startsWith("data:image/") ? url : safeRawImageSrc(url), title, "mixhurt-fullhd.webp");
  updateHdLightboxGalleryControls();
}

function stepHdLightbox(delta: number) {
  const total = hdLightboxState.galleryIds.length;
  if (total <= 1 || !hdLightboxState.currentProductId) return;
  const currentIdx = hdLightboxState.galleryIds.indexOf(hdLightboxState.currentProductId);
  if (currentIdx < 0) return;
  const nextIdx = (currentIdx + delta + total) % total;
  openHdLightbox(hdLightboxState.galleryIds[nextIdx]);
}

function closeHdLightbox() {
  const modal = document.getElementById("hdLightboxModal");
  if (!modal || modal.classList.contains("hidden")) return;
  if (document.fullscreenElement === modal) {
    void document.exitFullscreen().catch(() => {});
  }
  modal.classList.add("hidden");
  hdLightboxState.scale = 1;
  hdLightboxState.x = 0;
  hdLightboxState.y = 0;
  hdLightboxState.dragging = false;
  hdLightboxState.activePointers.clear();
  hdLightboxState.pinchStartDist = 0;
  applyHdLightboxTransform();
  if (document.getElementById("quickViewModal")?.classList.contains("hidden")) {
    document.body.style.overflow = "";
  }
}

function bindHdLightboxInteractions() {
  const stage = document.getElementById("hdLightboxStage");
  const img = document.getElementById("hdLightboxImg") as HTMLImageElement | null;
  if (!stage || !img) return;

  const getPinchDistance = (): number => {
    const pts = Array.from(hdLightboxState.activePointers.values());
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  };

  stage.addEventListener(
    "wheel",
    (e) => {
      if (document.getElementById("hdLightboxModal")?.classList.contains("hidden")) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.35 : -0.35;
      setHdLightboxZoom(hdLightboxState.scale + delta);
    },
    { passive: false },
  );

  stage.addEventListener("pointerdown", (e) => {
    if ((e.target as HTMLElement | null)?.closest("button")) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    hdLightboxState.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (hdLightboxState.activePointers.size === 2) {
      hdLightboxState.dragging = false;
      hdLightboxState.moved = true;
      hdLightboxState.pinchStartDist = getPinchDistance();
      hdLightboxState.pinchStartScale = hdLightboxState.scale;
      img.classList.add("is-dragging");
      return;
    }

    if (hdLightboxState.scale <= 1) return;
    hdLightboxState.dragging = true;
    hdLightboxState.moved = false;
    hdLightboxState.startX = e.clientX - hdLightboxState.x;
    hdLightboxState.startY = e.clientY - hdLightboxState.y;
    img.classList.add("is-dragging");
    try {
      stage.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer capture error
    }
    applyHdLightboxTransform();
  });

  stage.addEventListener("pointermove", (e) => {
    if (hdLightboxState.activePointers.has(e.pointerId)) {
      hdLightboxState.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    if (hdLightboxState.activePointers.size === 2 && hdLightboxState.pinchStartDist > 10) {
      const dist = getPinchDistance();
      if (dist > 0) {
        hdLightboxState.moved = true;
        setHdLightboxZoom(hdLightboxState.pinchStartScale * (dist / hdLightboxState.pinchStartDist));
      }
      return;
    }
    if (!hdLightboxState.dragging) return;
    const nx = e.clientX - hdLightboxState.startX;
    const ny = e.clientY - hdLightboxState.startY;
    if (Math.abs(nx - hdLightboxState.x) > 3 || Math.abs(ny - hdLightboxState.y) > 3) {
      hdLightboxState.moved = true;
    }
    hdLightboxState.x = nx;
    hdLightboxState.y = ny;
    applyHdLightboxTransform();
  });

  const endDrag = (e: PointerEvent) => {
    hdLightboxState.activePointers.delete(e.pointerId);
    if (hdLightboxState.activePointers.size < 2) {
      hdLightboxState.pinchStartDist = 0;
    }
    if (!hdLightboxState.dragging && hdLightboxState.activePointers.size === 0) {
      img.classList.remove("is-dragging");
      return;
    }
    hdLightboxState.dragging = false;
    img.classList.remove("is-dragging");
    applyHdLightboxTransform();
  };
  stage.addEventListener("pointerup", endDrag);
  stage.addEventListener("pointercancel", endDrag);

  stage.addEventListener("click", (e) => {
    if ((e.target as HTMLElement | null)?.closest("button")) return;
    if (hdLightboxState.moved) {
      hdLightboxState.moved = false;
      return;
    }
    if (e.target === stage && hdLightboxState.scale <= 1) {
      closeHdLightbox();
      return;
    }
    if (e.target === img) {
      setHdLightboxZoom(hdLightboxState.scale > 1.2 ? 1 : 2.5);
    }
  });
}

function hasValidPrice(p: Product): boolean {
  return Number.isFinite(p.packPrice) && p.packPrice > 0;
}

function calcCart() {
  let totalCartons = 0;
  let totalPieces = 0;
  let baseSum = 0;
  let hasUnpriced = false;
  for (const item of state.cart) {
    const p = state.products.find((x) => x.id === item.productId);
    if (!p) continue;
    totalCartons += item.cartons;
    totalPieces += item.cartons * getEffectivePackSize(p);
    if (hasValidPrice(p)) {
      baseSum += p.packPrice * item.cartons;
    } else {
      hasUnpriced = true;
    }
  }
  const volRate = totalCartons >= 10 ? 0.1 : totalCartons >= 3 ? 0.05 : 0;
  const volDiscount = baseSum * volRate;
  const afterVol = baseSum - volDiscount;
  const promoPct = state.promoCode ? state.settings.promoCodes[state.promoCode] || 0 : 0;
  const promoRate = promoPct / 100;
  const promoDiscount = afterVol * promoRate;
  const finalTotal = Math.max(0, afterVol - promoDiscount);
  return {
    totalCartons,
    totalPieces,
    baseSum,
    volRate,
    volDiscount,
    promoRate,
    promoDiscount,
    finalTotal,
    hasUnpriced,
  };
}

function formatCartTotalLabel(total: number, hasUnpriced: boolean): string {
  if (hasUnpriced && total <= 0) return t("cart_quote_ind");
  if (hasUnpriced) return `${formatDisplayPLN(total)} ${t("cart_plus_quote")}`;
  return formatDisplayPLN(total);
}

function updateCartBadges() {
  const c = calcCart();
  const badge = document.getElementById("headerCartBadge");
  const total = document.getElementById("headerCartTotal");
  const totalLabel = formatCartTotalLabel(c.finalTotal, c.hasUnpriced);
  if (badge) badge.textContent = String(c.totalCartons);
  if (total) total.textContent = totalLabel;

  const floatBar = document.getElementById("mobileFloatingCart");
  if (floatBar) {
    if (c.totalCartons > 0) {
      floatBar.classList.remove("hidden");
      const cnt = document.getElementById("mobileFloatCount");
      const pcs = document.getElementById("mobileFloatPieces");
      const tot = document.getElementById("mobileFloatTotal");
      if (cnt) cnt.textContent = String(c.totalCartons);
      if (pcs) pcs.textContent = `${c.totalPieces} ${t("unit_szt")}`;
      if (tot) tot.textContent = totalLabel;
    } else {
      floatBar.classList.add("hidden");
    }
  }
}

function renderCartDrawer() {
  const c = calcCart();
  const meta = document.getElementById("drawerCartMeta");
  if (meta) meta.textContent = `${c.totalCartons} kart. • ${c.totalPieces} ${t("unit_szt")}`;
  document.getElementById("messengerCopiedBanner")?.classList.add("hidden");

  const pct = Math.min(100, Math.round((c.totalCartons / 10) * 100));
  const bar = document.getElementById("tierProgressBar");
  const tBadge = document.getElementById("tierProgressBadge");
  const tierText = document.getElementById("tierProgressText");
  if (bar) bar.style.width = `${pct}%`;
  if (tBadge) tBadge.textContent = `${c.totalCartons} / 10`;

  if (tierText) {
    if (c.totalCartons >= 10) {
      tierText.innerHTML = `<span class="text-emerald-600 font-bold">✓ ${escapeHtml(t("cart_tier_10"))}</span>`;
    } else if (c.totalCartons >= 3) {
      tierText.innerHTML = `<span class="text-emerald-600 font-bold">✓ ${escapeHtml(t("cart_tier_3"))}</span> • <strong>${
        10 - c.totalCartons
      }</strong> → -10%`;
    } else {
      tierText.innerHTML = `<strong>${3 - c.totalCartons}</strong> → <strong>${escapeHtml(t("cart_tier_3"))}</strong>`;
    }
  }

  const container = document.getElementById("cartItemsContainer");
  const orderSec = document.getElementById("cartOrderSection");
  if (!container || !orderSec) return;

  if (state.cart.length === 0) {
    container.innerHTML = `<div class="text-center py-12 text-slate-500 text-sm">${t("cart_empty")}</div>`;
    orderSec.classList.add("hidden");
    return;
  }
  orderSec.classList.remove("hidden");

  container.innerHTML = state.cart
    .map((item, idx) => {
      const p = state.products.find((x) => x.id === item.productId);
      if (!p) return "";
      const priced = hasValidPrice(p);
      const linePriceLabel = priced ? formatDisplayPLN(p.packPrice * item.cartons) : t("price_on_request");
      const imgSrc = safeImageSrc(p.imageUrl);
      return `
        <div class="flex gap-3.5 p-3 rounded-2xl border border-line bg-white">
          <div class="w-16 h-16 rounded-xl overflow-hidden shrink-0 bg-white p-0.5 border border-line flex items-center justify-center">
            <img src="${escapeHtml(imgSrc)}" data-raw-src="${escapeHtml(safeRawImageSrc(p.imageUrl))}" alt="${escapeHtml(getDisplayProductName(p))}" data-fallback-label="${escapeHtml(
              getDisplayProductName(p),
            )}" data-hd-zoom="${escapeHtml(p.id)}" title="Kliknij, aby powiększyć w Full HD" decoding="async" class="js-cart-img hd-product-img w-full h-full object-contain cursor-zoom-in">
          </div>
          <div class="flex-1 min-w-0">
            <div class="flex justify-between gap-2">
              <h4 class="font-bold text-xs text-navy-900 truncate">${escapeHtml(getDisplayProductName(p))}</h4>
              <button type="button" data-cart-remove="${idx}" class="text-slate-400 hover:text-rose-600 text-xs cursor-pointer">✕</button>
            </div>
            <p class="text-[11px] text-slate-400 font-mono">${
              state.isAdmin ? `${escapeHtml(p.sku)} • ` : ""
            }${getEffectivePackSize(p)} ${escapeHtml(t("unit_szt"))}/${escapeHtml(t("pack_short"))}</p>
            <div class="flex items-center justify-between mt-2">
              <div class="flex items-center border border-line rounded-xl bg-surface">
                <button type="button" data-cart-idx="${idx}" data-delta="-1" class="w-6 h-6 text-xs font-bold cursor-pointer">−</button>
                <span class="px-2 text-xs font-bold">${item.cartons}</span>
                <button type="button" data-cart-idx="${idx}" data-delta="1" class="w-6 h-6 text-xs font-bold cursor-pointer">+</button>
              </div>
              <span class="font-display font-extrabold text-xs ${priced ? "text-navy-900" : "text-amberbrand-600"}">${linePriceLabel}</span>
            </div>
          </div>
        </div>
      `;
    })
    .join("");

  container.querySelectorAll<HTMLImageElement>("img.js-cart-img").forEach((img) => {
    wireImageFallback(img, img.dataset.fallbackLabel || "Mix Hurt Wolka");
  });

  const sumBase = document.getElementById("sumBase");
  const rowVol = document.getElementById("rowVolDiscount");
  const labelVol = document.getElementById("labelVolDiscount");
  const sumVol = document.getElementById("sumVolDiscount");
  const rowPromo = document.getElementById("rowPromoDiscount");
  const labelPromo = document.getElementById("labelPromoDiscount");
  const sumPromo = document.getElementById("sumPromoDiscount");
  const sumFinal = document.getElementById("sumFinal");
  const sumFinalGross = document.getElementById("sumFinalGross");

  if (sumBase) sumBase.textContent = formatCartTotalLabel(c.baseSum, c.hasUnpriced);
  rowVol?.classList.toggle("hidden", c.volDiscount <= 0);
  if (labelVol) labelVol.textContent = `${t("cart_vol_disc")} (-${Math.round(c.volRate * 100)}%)`;
  if (sumVol) sumVol.textContent = "-" + formatDisplayPLN(c.volDiscount);

  rowPromo?.classList.toggle("hidden", c.promoDiscount <= 0);
  if (labelPromo) labelPromo.textContent = `${t("cart_promo_disc")} (${state.promoCode || ""})`;
  if (sumPromo) sumPromo.textContent = "-" + formatDisplayPLN(c.promoDiscount);
  if (sumFinal) sumFinal.textContent = formatCartTotalLabel(c.finalTotal, c.hasUnpriced);
  if (sumFinalGross) {
    sumFinalGross.textContent =
      c.hasUnpriced && c.finalTotal <= 0
        ? t("cart_after_confirm")
        : c.hasUnpriced
          ? `${formatGrossPLN(c.finalTotal)} ${t("cart_plus_quote")}`
          : formatGrossPLN(c.finalTotal);
  }
}

function buildOrderMessage(orderCode?: string): string {
  const c = calcCart();
  const custName = (document.getElementById("custName") as HTMLInputElement | null)?.value.trim() || "";
  const custPhone = (document.getElementById("custPhone") as HTMLInputElement | null)?.value.trim() || "";
  const custCity = (document.getElementById("custCity") as HTMLInputElement | null)?.value.trim() || "";
  const delivery =
    (document.getElementById("custDelivery") as HTMLSelectElement | null)?.value || "Kurier DPD";
  const notes = (document.getElementById("custNotes") as HTMLTextAreaElement | null)?.value.trim() || "";

  const lines = [
    orderCode
      ? `🛒 ZAMÓWIENIE ${orderCode} — MIX HURT WOLKA`
      : "🛒 NOWE ZAMÓWIENIE — MIX HURT WOLKA",
    "------------------------------------",
  ];
  state.cart.forEach((item, i) => {
    const p = state.products.find((x) => x.id === item.productId);
    if (!p) return;
    const pcs = item.cartons * getEffectivePackSize(p);
    lines.push(`${i + 1}. ${getDisplayProductName(p)}`);
    if (hasValidPrice(p)) {
      const lineSum = p.packPrice * item.cartons;
      lines.push(
        `   Ilość: ${item.cartons} kart./pak. (${pcs} szt.) × ${formatPLN(p.packPrice)} = ${formatPLN(lineSum)}`,
      );
    } else {
      lines.push(`   Ilość: ${item.cartons} kart./pak. (${pcs} szt.) — wycena indywidualna`);
    }
  });
  lines.push("------------------------------------");
  if (c.volDiscount > 0) {
    lines.push(`Rabat ilościowy (-${Math.round(c.volRate * 100)}%): -${formatPLN(c.volDiscount)}`);
  }
  if (c.promoDiscount > 0) {
    lines.push(`Kod rabatowy (${state.promoCode}): -${formatPLN(c.promoDiscount)}`);
  }
  if (c.hasUnpriced && c.finalTotal <= 0) {
    lines.push(`💰 RAZEM NETTO (BEZ VAT): wycena indywidualna (kontakt WhatsApp)`);
  } else if (c.hasUnpriced) {
    lines.push(`💰 RAZEM NETTO (BEZ VAT): ${formatPLN(c.finalTotal)} + wycena indywidualna`);
    lines.push(`🧾 RAZEM BRUTTO (Z VAT 23%): ${formatGrossPLN(c.finalTotal)} + wycena indywidualna`);
  } else {
    lines.push(`💰 RAZEM NETTO (BEZ VAT): ${formatPLN(c.finalTotal)}`);
    lines.push(`🧾 RAZEM BRUTTO (Z VAT 23%): ${formatGrossPLN(c.finalTotal)}`);
  }
  lines.push(`🚚 Dostawa: ${delivery}`);
  if (custName) lines.push(`👤 Klient / Sklep: ${custName}`);
  if (custPhone) lines.push(`📞 Telefon: ${custPhone}`);
  if (custCity) lines.push(`📍 Miasto / Kraj: ${custCity}`);
  if (notes) lines.push(`📝 Uwagi: ${notes}`);
  return lines.join("\n");
}

async function submitOrderToServer(channel: "whatsapp" | "messenger" | "direct"): Promise<string | undefined> {
  if (state.cart.length === 0) return undefined;
  const custName = (document.getElementById("custName") as HTMLInputElement | null)?.value.trim() || "";
  const custPhone = (document.getElementById("custPhone") as HTMLInputElement | null)?.value.trim() || "";
  const custCity = (document.getElementById("custCity") as HTMLInputElement | null)?.value.trim() || "";
  const deliveryMethod =
    (document.getElementById("custDelivery") as HTMLSelectElement | null)?.value || "Kurier DPD";
  const notes = (document.getElementById("custNotes") as HTMLTextAreaElement | null)?.value.trim() || "";

  try {
    const res = await apiJson<{ order: OrderRecord }>("/api/orders", {
      method: "POST",
      body: JSON.stringify({
        channel,
        items: state.cart,
        promoCode: state.promoCode,
        customerName: custName,
        customerPhone: custPhone,
        customerCity: custCity,
        deliveryMethod,
        notes,
      }),
    });
    const code = res.order?.orderCode;
    const banner = document.getElementById("orderConfirmBanner");
    const codeEl = document.getElementById("confirmedOrderCode");
    if (code && banner && codeEl) {
      codeEl.textContent = code;
      banner.classList.remove("hidden");
    }
    return code;
  } catch (err) {
    console.warn("Order persistence fallback:", err);
    return undefined;
  }
}

async function sendOrderWhatsApp() {
  if (state.cart.length === 0) return;
  const code = await submitOrderToServer("whatsapp");
  const wa = (state.settings.whatsapp || "48880659992").replace(/\D/g, "");
  const text = encodeURIComponent(buildOrderMessage(code));
  window.open(`https://wa.me/${wa}?text=${text}`, "_blank", "noopener");
  showToast(
    code
      ? `Zapisano ${code} i otwarto WhatsApp!`
      : "Otwieranie WhatsApp z gotowym zamówieniem...",
  );
}

async function sendOrderMessenger() {
  if (state.cart.length === 0) return;
  const code = await submitOrderToServer("messenger");
  const msgId = (state.settings.messengerId || "61597170003642").trim();
  await copyText(buildOrderMessage(code));
  document.getElementById("messengerCopiedBanner")?.classList.remove("hidden");
  showToast(
    code
      ? `Zapisano ${code} i skopiowano treść do Messenger!`
      : "Skopiowano treść zamówienia! Wklej ją w oknie Messenger.",
  );
  window.open(`https://m.me/${encodeURIComponent(msgId)}`, "_blank", "noopener");
}

async function sendOrderDirect() {
  if (state.cart.length === 0) return;
  const custPhone = (document.getElementById("custPhone") as HTMLInputElement | null)?.value.trim() || "";
  const custName = (document.getElementById("custName") as HTMLInputElement | null)?.value.trim() || "";
  if (!custName && !custPhone) {
    showToast("Podaj imię/nazwę sklepu lub telefon do kontaktu.", "error");
    return;
  }
  const code = await submitOrderToServer("direct");
  if (code) {
    showToast(`Złożono zamówienie ${code}!`);
    state.cart = [];
    state.promoCode = null;
    saveCartStorage();
    updateCartBadges();
    renderCartDrawer();
  } else {
    showToast("Nie udało się zapisać zamówienia. Spróbuj przez WhatsApp.", "error");
  }
}

function addToCart(productId: string, cartons = 1) {
  const p = state.products.find((x) => x.id === productId);
  if (!p || p.stock === "Wyprzedany") return;
  void recordInteraction(productId, "add_to_cart", "shop", { cartons, source: "add_to_cart" });
  const ex = state.cart.find((i) => i.productId === productId);
  if (ex) ex.cartons += cartons;
  else state.cart.push({ productId, cartons });
  saveCartStorage();
  updateCartBadges();
  renderCartDrawer();
  showToast(`Dodano ${cartons} × ${p.name}`);
}

function openCartDrawer() {
  renderCartDrawer();
  document.getElementById("cartDrawerOverlay")?.classList.remove("hidden");
  document.body.style.overflow = "hidden";
}

function closeCartDrawer() {
  document.getElementById("cartDrawerOverlay")?.classList.add("hidden");
  document.body.style.overflow = "";
}

function applyPromo() {
  const input = document.getElementById("promoInput") as HTMLInputElement | null;
  const msg = document.getElementById("promoMsg");
  if (!input || !msg) return;
  const code = input.value.trim().toUpperCase();
  msg.classList.remove("hidden", "text-emerald-600", "text-rose-600");
  const pct = state.settings.promoCodes[code];
  if (pct) {
    state.promoCode = code;
    saveCartStorage();
    renderCartDrawer();
    updateCartBadges();
    msg.textContent = `✓ Aktywowano kod ${code} (-${pct}%)!`;
    msg.classList.add("text-emerald-600", "font-bold");
    showToast(`Zastosowano kod rabatowy: ${code}`);
  } else {
    msg.textContent = "✕ Nieprawidłowy kod. Użyj: HURT5 lub SWIETA";
    msg.classList.add("text-rose-600", "font-semibold");
  }
}

// --- ADMIN PANEL ---
function openAdminEntry() {
  if (state.isAdmin) {
    void openAdminPanel();
  } else {
    document.getElementById("loginErrorMsg")?.classList.add("hidden");
    document.getElementById("adminLoginModal")?.classList.remove("hidden");
    document.body.style.overflow = "hidden";
  }
}

function closeAdminLogin() {
  document.getElementById("adminLoginModal")?.classList.add("hidden");
  document.body.style.overflow = "";
}

async function handleAdminLogin(e: SubmitEvent) {
  e.preventDefault();
  const u = (document.getElementById("loginUser") as HTMLInputElement | null)?.value.trim() || "";
  const p = (document.getElementById("loginPass") as HTMLInputElement | null)?.value || "";
  const errEl = document.getElementById("loginErrorMsg");
  const btn = document.getElementById("loginSubmitBtn") as HTMLButtonElement | null;
  if (btn) btn.disabled = true;

  try {
    await apiJson("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ username: u, password: p }),
    });
    state.isAdmin = true;
    updateAdminUI();
    closeAdminLogin();
    await openAdminPanel();
    showToast("Zalogowano do Panelu Admina");
  } catch (err) {
    if (errEl) {
      errEl.textContent = err instanceof Error ? err.message : "Błąd logowania.";
      errEl.classList.remove("hidden");
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function logoutAdmin() {
  try {
    await apiJson("/api/admin/logout", { method: "POST" });
  } catch {
    // Ignore logout network error
  }
  state.isAdmin = false;
  state.orders = [];
  updateAdminUI();
  closeAdminPanel();
  showToast("Wylogowano z Panelu Admina");
}

async function openAdminPanel() {
  const waInput = document.getElementById("setWhatsapp") as HTMLInputElement | null;
  const msgInput = document.getElementById("setMessenger") as HTMLInputElement | null;
  const annInput = document.getElementById("setAnnouncement") as HTMLInputElement | null;
  const passInput = document.getElementById("setNewPassword") as HTMLInputElement | null;
  if (waInput) waInput.value = state.settings.whatsapp;
  if (msgInput) msgInput.value = state.settings.messengerId;
  if (annInput) annInput.value = state.settings.announcementText;
  if (passInput) passInput.value = "";

  renderAdminProductList();
  document.getElementById("adminPanelModal")?.classList.remove("hidden");
  document.body.style.overflow = "hidden";
  await loadAdminOrders();
}

function closeAdminPanel() {
  document.getElementById("adminPanelModal")?.classList.add("hidden");
  document.body.style.overflow = "";
}

function switchAdminTab(tab: "orders" | "add" | "manage" | "settings" | "viber" | "fbpost") {
  const map: Array<{ key: "orders" | "add" | "manage" | "settings" | "viber" | "fbpost"; id: string }> = [
    { key: "orders", id: "Orders" },
    { key: "add", id: "Add" },
    { key: "manage", id: "Manage" },
    { key: "settings", id: "Settings" },
    { key: "viber", id: "Viber" },
    { key: "fbpost", id: "Fbpost" },
  ];
  for (const item of map) {
    const active = item.key === tab;
    document.getElementById(`adminTab${item.id}`)?.classList.toggle("hidden", !active);
    const btn = document.getElementById(`tabBtn${item.id}`);
    if (btn) {
      btn.className = active
        ? "py-3.5 px-4 text-xs sm:text-sm font-bold border-b-2 border-navy-900 text-navy-900 whitespace-nowrap cursor-pointer"
        : "py-3.5 px-4 text-xs sm:text-sm font-bold border-b-2 border-transparent text-slate-500 hover:text-navy-900 whitespace-nowrap cursor-pointer";
    }
  }
  if (tab === "manage") renderAdminProductList();
  if (tab === "orders") void loadAdminOrders();
  if (tab === "viber") void loadViberHub();
  if (tab === "fbpost") renderBestsellerFbTab();
  if (tab === "settings") {
    // Mở mặc định sub-trang Cấu hình chung
    void switchSettingsSub("general");
  }
}

let settingsSub = "general";

function switchSettingsSub(sub: string) {
  settingsSub = sub;
  const subs = ["general", "facebook", "telegram", "sources", "cron"];
  for (const s of subs) {
    const el = document.getElementById(`settings-sub-${s}`);
    const btn = document.querySelector<HTMLElement>(`[data-settings-sub="${s}"]`);
    const active = s === sub;
    el?.classList.toggle("hidden", !active);
    if (btn) {
      btn.className = active
        ? "settings-sub-tab px-4 py-3 text-xs sm:text-sm font-bold border-b-2 border-navy-900 text-navy-900 whitespace-nowrap cursor-pointer"
        : "settings-sub-tab px-4 py-3 text-xs sm:text-sm font-bold border-b-2 border-transparent text-slate-500 hover:text-navy-900 whitespace-nowrap cursor-pointer";
    }
  }
  if (sub === "facebook") void loadFbConfigStatus();
  if (sub === "sources") void loadSkillHealth();
}

async function loadFbConfigStatus() {
  const el = document.getElementById("fbConfigStatus");
  if (!el) return;
  try {
    const data = await apiJson<{ pageId: string; pageName: string; hasToken: boolean; maskedToken: string }>("/api/admin/facebook/config");
    el.innerHTML = `
      <div class="flex items-center gap-2 mb-1">
        <span class="w-2 h-2 rounded-full ${data.hasToken ? "bg-emerald-500" : "bg-rose-500"}"></span>
        <span class="text-xs font-semibold text-navy-900">Page ID:</span>
        <span class="text-xs font-mono text-slate-500" translate="no">${data.pageId}</span>
      </div>
      ${data.hasToken ? `<p class="text-xs text-emerald-600">Token đã lưu: ${data.maskedToken}</p>` : `<p class="text-xs text-rose-600">Chưa có Page Access Token — vui lòng nhập ở trên.</p>`}
    `;
  } catch {
    el.innerHTML = `<p class="text-xs text-rose-600">Không tải được trạng thái Facebook.</p>`;
  }
}

async function loadSkillHealth() {
  const el = document.getElementById("skillHealthStatus");
  if (!el) return;
  try {
    const res = await fetch("/api/skills/health");
    if (res.ok) {
      const data = (await res.json()) as { loadedSkills?: string[] };
      const skills = (data.loadedSkills || []).join(", ");
      el.innerHTML = `<p class="text-xs text-emerald-600">✓ Skill đang chạy: ${skills}</p>`;
    } else {
      el.innerHTML = `<p class="text-xs text-rose-600">Không tải được trạng thái Skill.</p>`;
    }
  } catch {
    el.innerHTML = `<p class="text-xs text-rose-600">Không kết nối được đến Skill API.</p>`;
  }
}

async function loadAdminOrders() {
  if (!state.isAdmin) return;
  try {
    const data = await apiJson<{ orders: OrderRecord[] }>("/api/admin/orders");
    state.orders = data.orders || [];
    renderAdminOrders();
  } catch (err) {
    showToast(err instanceof Error ? err.message : "Nie udało się pobrać zamówień", "error");
  }
}

function renderAdminOrders() {
  const statsEl = document.getElementById("adminOrderStats");
  const listEl = document.getElementById("adminOrdersList");
  if (!statsEl || !listEl) return;

  const totalOrders = state.orders.length;
  const newCount = state.orders.filter((o) => o.status === "Nowe").length;
  const totalRevenue = state.orders
    .filter((o) => o.status !== "Anulowane")
    .reduce((sum, o) => sum + o.totalPln, 0);

  statsEl.innerHTML = `
    <div class="p-4 rounded-2xl bg-surface border border-line">
      <p class="text-[11px] font-bold uppercase text-slate-500">Wszystkie zamówienia</p>
      <p class="font-display font-extrabold text-2xl text-navy-900 mt-1">${totalOrders}</p>
    </div>
    <div class="p-4 rounded-2xl bg-amberbrand-50 border border-amberbrand-100">
      <p class="text-[11px] font-bold uppercase text-amberbrand-600">Nowe do realizacji</p>
      <p class="font-display font-extrabold text-2xl text-navy-900 mt-1">${newCount}</p>
    </div>
    <div class="p-4 rounded-2xl bg-emerald-50 border border-emerald-200">
      <p class="text-[11px] font-bold uppercase text-emerald-700">Wartość aktywnych zamówień</p>
      <p class="font-display font-extrabold text-2xl text-navy-900 mt-1">${formatPLN(totalRevenue)}</p>
    </div>
  `;

  if (state.orders.length === 0) {
    listEl.innerHTML = `<div class="text-center py-10 bg-surface rounded-2xl border border-line text-sm text-slate-500">Brak zapisanych zamówień.</div>`;
    return;
  }

  listEl.innerHTML = state.orders
    .map((o) => {
      const dt = new Date(o.createdAt).toLocaleString("pl-PL");
      const itemsPreview = (o.items || [])
        .map((it) => `${escapeHtml(it.name)} × ${it.cartons} kart.`)
        .join(", ");
      const statuses = ["Nowe", "W realizacji", "Wysłane", "Zakończone", "Anulowane"];
      return `
        <div class="p-4 rounded-2xl border border-line bg-white space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-mono font-extrabold text-xs text-navy-900 bg-surface px-2.5 py-1 rounded-lg border border-line">${escapeHtml(
                o.orderCode,
              )}</span>
              <span class="text-[11px] font-bold uppercase px-2 py-0.5 rounded-lg bg-amberbrand-50 text-amberbrand-600">${escapeHtml(
                o.channel,
              )}</span>
              <span class="text-xs text-slate-400">${escapeHtml(dt)}</span>
            </div>
            <div class="flex items-center gap-2">
              <strong class="font-display text-sm text-navy-900">${formatPLN(o.totalPln)}</strong>
              <select data-order-status="${escapeHtml(o.id)}" class="px-2.5 py-1.5 rounded-xl border border-line bg-surface text-xs font-bold text-navy-900">
                ${statuses
                  .map(
                    (s) =>
                      `<option value="${s}" ${o.status === s ? "selected" : ""}>${s}</option>`,
                  )
                  .join("")}
              </select>
            </div>
          </div>
          <div class="text-xs text-slate-600">
            <strong>Klient:</strong> ${escapeHtml(o.customerName || "—")} •
            <strong>Tel:</strong> ${escapeHtml(o.customerPhone || "—")} •
            <strong>Miasto:</strong> ${escapeHtml(o.customerCity || "—")} •
            <strong>Dostawa:</strong> ${escapeHtml(o.deliveryMethod)}
          </div>
          <div class="text-xs text-slate-500">
            <strong>Produkty (${o.totalCartons} kart. / ${o.totalPieces} szt.):</strong> ${itemsPreview}
          </div>
        </div>
      `;
    })
    .join("");
}

function updateLiveUnitCalc() {
  const pr = parseFloat((document.getElementById("prodPackPrice") as HTMLInputElement | null)?.value || "0") || 0;
  const sz = parseInt((document.getElementById("prodPackSize") as HTMLInputElement | null)?.value || "1", 10) || 1;
  const el = document.getElementById("liveUnitCalc");
  if (el) el.textContent = `Przeliczeniowo: ${formatPLN(pr / sz)} / szt.`;
}

function clearProductImage() {
  state.pendingImageUrl = "";
  const fileEl = document.getElementById("prodImageFile") as HTMLInputElement | null;
  const urlEl = document.getElementById("prodImageUrl") as HTMLInputElement | null;
  const prevEl = document.getElementById("prodImagePreview");
  if (fileEl) fileEl.value = "";
  if (urlEl) urlEl.value = "";
  if (prevEl) prevEl.textContent = "Podgląd zdjęcia";
}

function resetProductForm() {
  (document.getElementById("adminProductForm") as HTMLFormElement | null)?.reset();
  const editEl = document.getElementById("prodEditId") as HTMLInputElement | null;
  const titleEl = document.getElementById("productFormTitle");
  const saveBtn = document.getElementById("saveProdBtn");
  const cancelBtn = document.getElementById("cancelEditBtn");
  const calcEl = document.getElementById("liveUnitCalc");
  if (editEl) editEl.value = "";
  if (titleEl) titleEl.textContent = "Dodaj nowy produkt";
  if (saveBtn) saveBtn.textContent = "Zapisz i opublikuj produkt";
  cancelBtn?.classList.add("hidden");
  if (calcEl) calcEl.textContent = "Przeliczeniowo: 0,00 zł netto / szt.";
  clearProductImage();
}

async function compressAndUploadImage(
  file: File,
  maxDim: number,
  mime: "image/webp" | "image/jpeg" | "image/png" = "image/webp",
): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Nie udało się odczytać pliku"));
    reader.readAsDataURL(file);
  });

  const resizedDataUrl = await new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("Brak kontekstu canvas"));
        return;
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(encodeCanvasFullHd(canvas, mime));
    };
    img.onerror = () => reject(new Error("Nieprawidłowy obraz"));
    img.src = dataUrl;
  });

  const uploaded = await apiJson<{ url: string }>("/api/admin/media", {
    method: "POST",
    body: JSON.stringify({ dataUrl: resizedDataUrl }),
  });
  return uploaded.url;
}

async function saveAdminProduct(e: SubmitEvent) {
  e.preventDefault();
  const editId = (document.getElementById("prodEditId") as HTMLInputElement | null)?.value || "";
  const payload = {
    name: (document.getElementById("prodName") as HTMLInputElement).value.trim(),
    sku: (document.getElementById("prodSku") as HTMLInputElement).value.trim().toUpperCase(),
    category: (document.getElementById("prodCategory") as HTMLSelectElement).value,
    packPrice: parseFloat((document.getElementById("prodPackPrice") as HTMLInputElement).value),
    packSize: parseInt((document.getElementById("prodPackSize") as HTMLInputElement).value, 10),
    variant: (document.getElementById("prodVariant") as HTMLInputElement).value.trim(),
    badge: (document.getElementById("prodBadge") as HTMLSelectElement).value,
    stock: (document.getElementById("prodStock") as HTMLSelectElement).value,
    desc: (document.getElementById("prodDesc") as HTMLTextAreaElement).value.trim(),
    imageUrl: state.pendingImageUrl,
  };

  try {
    if (editId) {
      const res = await apiJson<{ product: Product }>(`/api/admin/products/${encodeURIComponent(editId)}`, {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      if (res.product) {
        const idx = state.products.findIndex((p) => p.id === editId);
        if (idx >= 0) state.products[idx] = applyStaticImageManifest(res.product);
      }
      showToast("Zaktualizowano produkt w bazie!");
    } else {
      const res = await apiJson<{ product: Product }>("/api/admin/products", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      if (res.product) {
        state.products.unshift(res.product);
      }
      showToast("Dodano nowy produkt do katalogu!");
    }

    syncCardQty();
    renderCategoryPills();
    renderCatalog();
    renderAdminProductList();
    resetProductForm();
  } catch (err) {
    showToast(err instanceof Error ? err.message : "Błąd zapisu produktu", "error");
  }
}

function renderAdminProductList() {
  const q = ((document.getElementById("adminManageSearch") as HTMLInputElement | null)?.value || "")
    .toLowerCase()
    .trim();

  let list = state.products.filter(
    (p) =>
      p.name.toLowerCase().includes(q) ||
      p.sku.toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q),
  );

  // Apply publish filter
  if (adminManageFilter === "published") {
    list = list.filter((p) => p.isPublished === 1);
  } else if (adminManageFilter === "unpublished") {
    list = list.filter((p) => p.isPublished !== 1);
  }

  const total = list.length;
  const totalPages = Math.ceil(total / ADMIN_MANAGE_PAGE_SIZE) || 1;
  if (adminManagePage > totalPages) adminManagePage = totalPages;
  if (adminManagePage < 1) adminManagePage = 1;

  const start = (adminManagePage - 1) * ADMIN_MANAGE_PAGE_SIZE;
  const shown = list.slice(start, start + ADMIN_MANAGE_PAGE_SIZE);

  const container = document.getElementById("adminProductList");
  if (!container) return;

  // Build filter + bulk action toolbar
  const filterBtn = (key: string, label: string, active: boolean) =>
    `<button type="button" data-admin-manage-filter="${key}" class="px-3 py-1.5 rounded-xl text-xs font-bold border ${active ? "bg-amberbrand-50 text-amberbrand-700 border-amberbrand-100" : "bg-white text-slate-600 border-line"} transition cursor-pointer whitespace-nowrap">${escapeHtml(label)}</button>`;

  const bulkToolbar =
    total > 0
      ? `
      <div class="flex flex-wrap items-center justify-between gap-3 mb-2 px-2">
        <div class="flex items-center gap-2">
          <input type="checkbox" id="adminManageSelectAll" class="w-4 h-4 rounded border-line text-amberbrand-600 focus:ring-amberbrand-500 cursor-pointer" translate="no">
          <label for="adminManageSelectAll" class="text-xs font-semibold text-slate-600 cursor-pointer whitespace-nowrap" translate="no">Chọn tất cả trang hiện tại</label>
        </div>
        <div class="flex items-center gap-1.5">
          <button type="button" data-admin-manage-bulk-publish="1" class="px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-bold transition cursor-pointer ${adminManageSelected.size === 0 ? "opacity-50 cursor-not-allowed" : ""}" translate="no" ${adminManageSelected.size === 0 ? "disabled" : ""}>
            📤 Đăng mục đã chọn lên web
          </button>
          <button type="button" data-admin-manage-bulk-unpublish="1" class="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold transition cursor-pointer ${adminManageSelected.size === 0 ? "opacity-50 cursor-not-allowed" : ""}" translate="no" ${adminManageSelected.size === 0 ? "disabled" : ""}>
            🙈 Ẩn mục đã chọn
          </button>
        </div>
      </div>
      `
      : "";

  const filterToolbar = `
    <div class="flex flex-wrap items-center justify-between gap-2 mb-2 px-2">
      <div class="flex items-center gap-1.5">
        ${filterBtn("all", "Tất cả", adminManageFilter === "all")}
        ${filterBtn("published", "Đang trên web", adminManageFilter === "published")}
        ${filterBtn("unpublished", "Chưa đăng", adminManageFilter === "unpublished")}
      </div>
      <div class="text-[11px] text-slate-500 whitespace-nowrap" translate="no">
        Tổng: ${total} • Trang ${adminManagePage}/${totalPages}
      </div>
    </div>
  `;

  if (list.length === 0) {
    container.innerHTML = `<p class="text-center py-8 text-sm text-slate-500">Brak produktów.</p>`;
    return;
  }

  container.innerHTML =
    filterToolbar +
    bulkToolbar +
    shown
      .map((p) => {
        const imgSrc = safeImageSrc(p.imageUrl);
        const isPublished = p.isPublished === 1;
        const isSelected = adminManageSelected.has(p.id);
        const statusBadge = isPublished
          ? `<span class="px-2.5 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-100" translate="no">Đang trên web</span>`
          : `<span class="px-2.5 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-500 border border-slate-200" translate="no">Chưa đăng</span>`;
        const toggleLabel = isPublished ? "Ẩn khỏi web" : "Đăng lên web";
        const toggleVariant = isPublished
          ? "bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200"
          : "bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200";
        const toggleIcon = isPublished ? "🙈" : "📤";

        return `
        <div class="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 p-3 rounded-2xl border border-line bg-white">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-16 h-16 rounded-xl overflow-hidden shrink-0 bg-white p-0.5 border border-line flex items-center justify-center">
              <img src="${escapeHtml(imgSrc)}" data-raw-src="${escapeHtml(safeRawImageSrc(p.imageUrl))}" alt="${escapeHtml(p.name)}" data-fallback-label="${escapeHtml(p.sku)}" data-hd-zoom="${escapeHtml(p.id)}" title="Kliknij, aby powiększyć w Full HD" decoding="async" class="js-adm-img hd-product-img w-full h-full object-contain cursor-zoom-in">
            </div>
            <div class="min-w-0">
              <p class="font-bold text-xs sm:text-sm text-navy-900 truncate">${escapeHtml(p.name)}</p>
              <p class="text-[11px] text-slate-500 font-mono" translate="no">${escapeHtml(p.sku)} • ${escapeHtml(p.category)}</p>
              <div class="flex items-center gap-2 mt-1">
                ${statusBadge}
                <input type="checkbox" data-admin-manage-select="${escapeHtml(p.id)}" class="w-4 h-4 rounded border-line text-amberbrand-600 focus:ring-amberbrand-500 cursor-pointer" translate="no" ${isSelected ? "checked" : ""}>
              </div>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-1.5 shrink-0 ml-auto">
            <button type="button" data-admin-manage-publish="${escapeHtml(p.id)}" class="px-2.5 py-1.5 rounded-xl ${toggleVariant} text-xs font-bold transition cursor-pointer whitespace-nowrap" translate="no" title="${toggleLabel}">
              ${toggleIcon} ${toggleLabel}
            </button>
            <button type="button" data-admin-manage-bump="${escapeHtml(p.id)}" class="px-2.5 py-1.5 rounded-xl bg-amberbrand-50 hover:bg-amberbrand-100 text-amberbrand-700 border border-amberbrand-200 text-xs font-bold transition cursor-pointer whitespace-nowrap" translate="no" title="Đẩy lên đầu web">
              ⬆️ Đầu web
            </button>
            <button type="button" data-admin-edit="${escapeHtml(p.id)}" class="px-2.5 py-1.5 rounded-xl bg-navy-900 text-white text-xs font-bold hover:bg-navy-800 cursor-pointer whitespace-nowrap" translate="no">Edytuj</button>
            <button type="button" data-admin-delete="${escapeHtml(p.id)}" class="px-2.5 py-1.5 rounded-xl bg-rose-50 text-rose-600 hover:bg-rose-600 hover:text-white text-xs font-bold transition cursor-pointer whitespace-nowrap" translate="no">Usuń</button>
          </div>
        </div>
      `;
      })
      .join("");

  // Pagination controls
  const pagination =
    totalPages > 1
      ? `
      <div class="flex items-center justify-between gap-2 mt-3 px-2">
        <button type="button" data-admin-manage-page-prev="1" class="px-3 py-1.5 rounded-xl bg-surface hover:bg-slate-100 text-xs font-bold text-navy-900 border border-line transition cursor-pointer ${adminManagePage === 1 ? "opacity-40 cursor-not-allowed" : ""}" translate="no" ${adminManagePage === 1 ? "disabled" : ""}>
          ◀ Trang trước
        </button>
        <span class="text-[11px] font-bold text-slate-600 whitespace-nowrap" translate="no">Trang ${adminManagePage} / ${totalPages}</span>
        <button type="button" data-admin-manage-page-next="1" class="px-3 py-1.5 rounded-xl bg-surface hover:bg-slate-100 text-xs font-bold text-navy-900 border border-line transition cursor-pointer ${adminManagePage === totalPages ? "opacity-40 cursor-not-allowed" : ""}" translate="no" ${adminManagePage === totalPages ? "disabled" : ""}>
          Trang sau ▶
        </button>
      </div>
      `
      : "";

  container.innerHTML = container.innerHTML + pagination;

  // Wire up image fallbacks
  container.querySelectorAll<HTMLImageElement>("img.js-adm-img").forEach((img) => {
    wireImageFallback(img, img.dataset.fallbackLabel || "Mix Hurt Wolka");
  });

  // Select all checkbox
  const selectAll = document.getElementById("adminManageSelectAll") as HTMLInputElement | null;
  if (selectAll) {
    selectAll.checked = shown.length > 0 && shown.every((p) => adminManageSelected.has(p.id));
    selectAll.onchange = () => {
      if (selectAll.checked) {
        shown.forEach((p) => adminManageSelected.add(p.id));
      } else {
        shown.forEach((p) => adminManageSelected.delete(p.id));
      }
      renderAdminProductList();
    };
  }

  // Row checkboxes
  container.querySelectorAll<HTMLElement>("[data-admin-manage-select]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const id = cb.dataset.adminManageSelect || "";
      if ((cb as HTMLInputElement).checked) adminManageSelected.add(id);
      else adminManageSelected.delete(id);
      renderAdminProductList();
    });
  });

  // Per-row publish toggle
  container.querySelectorAll<HTMLButtonElement>("[data-admin-manage-publish]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.adminManagePublish || "";
      const prod = state.products.find((x) => x.id === id);
      if (!prod) return;
      const currentlyPublished = prod.isPublished === 1;
      const originalText = btn.textContent || "";
      btn.textContent = "Đang xử lý...";
      btn.disabled = true;
      await publishProduct(id, !currentlyPublished);
      btn.textContent = originalText;
      btn.disabled = false;
    });
  });

  // Per-row bump to top
  container.querySelectorAll<HTMLButtonElement>("[data-admin-manage-bump]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.adminManageBump || "";
      const originalText = btn.textContent || "";
      btn.textContent = "Đang đẩy...";
      btn.disabled = true;
      await publishProduct(id, true, true);
      btn.textContent = originalText;
      btn.disabled = false;
    });
  });

  // Bulk publish
  const bulkPublishBtn = document.querySelector<HTMLButtonElement>("[data-admin-manage-bulk-publish]");
  if (bulkPublishBtn) {
    bulkPublishBtn.onclick = async () => {
      const ids = Array.from(adminManageSelected);
      const originalText = bulkPublishBtn.textContent || "";
      bulkPublishBtn.textContent = "Đang đăng...";
      bulkPublishBtn.disabled = true;
      await bulkPublishProducts(ids, true);
      adminManageSelected.clear();
      bulkPublishBtn.textContent = originalText;
      bulkPublishBtn.disabled = false;
      renderAdminProductList();
    };
  }

  // Bulk unpublish
  const bulkUnpublishBtn = document.querySelector<HTMLButtonElement>("[data-admin-manage-bulk-unpublish]");
  if (bulkUnpublishBtn) {
    bulkUnpublishBtn.onclick = async () => {
      const ids = Array.from(adminManageSelected);
      const originalText = bulkUnpublishBtn.textContent || "";
      bulkUnpublishBtn.textContent = "Đang ẩn...";
      bulkUnpublishBtn.disabled = true;
      await bulkPublishProducts(ids, false);
      adminManageSelected.clear();
      bulkUnpublishBtn.textContent = originalText;
      bulkUnpublishBtn.disabled = false;
      renderAdminProductList();
    };
  }

  // Filter buttons
  container.querySelectorAll<HTMLElement>("[data-admin-manage-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      adminManageFilter = (btn.dataset.adminManageFilter as any) || "all";
      adminManagePage = 1;
      adminManageSelected.clear();
      renderAdminProductList();
    });
  });

  // Pagination
  const prevBtn = document.querySelector<HTMLButtonElement>("[data-admin-manage-page-prev]");
  if (prevBtn) {
    prevBtn.onclick = () => {
      if (adminManagePage > 1) {
        adminManagePage--;
        adminManageSelected.clear();
        renderAdminProductList();
      }
    };
  }
  const nextBtn = document.querySelector<HTMLButtonElement>("[data-admin-manage-page-next]");
  if (nextBtn) {
    nextBtn.onclick = () => {
      if (adminManagePage < totalPages) {
        adminManagePage++;
        adminManageSelected.clear();
        renderAdminProductList();
      }
    };
  }
}

async function updateAdminProductPrice(id: string, rawPrice: number) {
  const prod = state.products.find((x) => x.id === id);
  if (!prod) return;
  if (!Number.isFinite(rawPrice) || rawPrice <= 0) {
    showToast("Podaj poprawną cenę netto (większą od 0).", "error");
    return;
  }
  try {
    const res = await apiJson<{ product: Product }>(
      `/api/admin/products/${encodeURIComponent(id)}/price`,
      {
        method: "PATCH",
        body: JSON.stringify({ packPrice: Math.round(rawPrice * 100) / 100 }),
      },
    );
    if (res.product) {
      const idx = state.products.findIndex((x) => x.id === id);
      if (idx >= 0) state.products[idx] = applyStaticImageManifest(res.product);
    }
    renderCatalog();
    renderAdminProductList();
    updateCartBadges();
    showToast(`Zaktualizowano cenę ${prod.sku}: ${formatPLN(rawPrice)} netto`);
  } catch (err) {
    showToast(err instanceof Error ? err.message : "Błąd aktualizacji ceny", "error");
  }
}

async function publishProduct(id: string, isPublished: boolean, bumpToTop?: boolean) {
  try {
    const prod = state.products.find((x) => x.id === id);
    const res = await apiJson<{ ok: boolean; id: string; sku: string; is_published: number; bumped_to_top?: boolean; inserted?: boolean; message: string }>(
      `/api/admin/products/${encodeURIComponent(id)}/publish`,
      {
        method: "POST",
        body: JSON.stringify({
          is_published: isPublished,
          bumpToTop: bumpToTop || false,
          // Gửi đầy đủ dữ liệu sản phẩm để backend có thể INSERT nếu chưa có trong D1
          sku: prod?.sku || "",
          name: prod?.name || "",
          category: prod?.category || "",
          pack_size: prod?.packSize ?? 1,
          pack_price: prod?.packPrice ?? 0,
          variant: prod?.variant || "",
          badge: prod?.badge || "",
          stock: prod?.stock || "Dostępny",
          image_url: prod?.imageUrl || "",
          description: prod?.desc || "",
          sort_order: prod?.sortOrder ?? 0,
          created_at: prod?.createdAt ?? Date.now(),
          updated_at: Date.now(),
        }),
      },
    );
    if (res.ok) {
      const idx = state.products.findIndex((x) => x.id === id);
      if (idx >= 0) {
        state.products[idx].isPublished = res.is_published;
        if (res.inserted && res.id !== id) {
          // Nếu backend tạo id mới, cập nhật ref trong state
          state.products[idx].id = res.id;
        }
        if (res.bumped_to_top) {
          state.products[idx].sortOrder = 999999;
        }
      }
      renderAdminProductList();
      renderCatalog();
      showToast(res.message);
    } else {
      showToast("Không cập nhật được trạng thái sản phẩm", "error");
    }
  } catch (err) {
    showToast(err instanceof Error ? err.message : "Lỗi kết nối khi đăng sản phẩm", "error");
  }
}

async function bulkPublishProducts(ids: string[], isPublished: boolean) {
  if (ids.length === 0) return;
  try {
    const res = await apiJson<{ ok: boolean; updated: number; is_published: number; message: string }>(
      "/api/admin/products/bulk-publish",
      {
        method: "POST",
        body: JSON.stringify({ ids, is_published: isPublished }),
      },
    );
    if (res.ok) {
      for (const id of ids) {
        const idx = state.products.findIndex((x) => x.id === id);
        if (idx >= 0) state.products[idx].isPublished = res.is_published;
      }
      renderAdminProductList();
      renderCatalog();
      showToast(res.message);
    } else {
      showToast("Không cập nhật được hàng loạt sản phẩm", "error");
    }
  } catch (err) {
    showToast(err instanceof Error ? err.message : "Lỗi kết nối khi đăng hàng loạt", "error");
  }
}

function promptQuickPriceEdit(id: string) {
  const prod = state.products.find((x) => x.id === id);
  if (!prod) return;
  const currentPrice = Number.isFinite(prod.packPrice) && prod.packPrice > 0 ? prod.packPrice : 0;
  const input = window.prompt(
    `Nowa cena NETTO (bez VAT, zł) dla:\n${prod.name} [${prod.sku}]`,
    currentPrice.toFixed(2),
  );
  if (input === null) return;
  const parsed = Number(input.replace(",", ".").trim());
  void updateAdminProductPrice(id, parsed);
}

async function openAdminEditFromStorefront(id: string) {
  if (!state.isAdmin) return;
  await openAdminPanel();
  editAdminProduct(id);
}

function editAdminProduct(id: string) {
  const p = state.products.find((x) => x.id === id);
  if (!p) return;
  (document.getElementById("prodEditId") as HTMLInputElement).value = p.id;
  (document.getElementById("prodName") as HTMLInputElement).value = p.name;
  (document.getElementById("prodSku") as HTMLInputElement).value = p.sku;
  (document.getElementById("prodCategory") as HTMLSelectElement).value = p.category;
  (document.getElementById("prodPackPrice") as HTMLInputElement).value = String(p.packPrice);
  (document.getElementById("prodPackSize") as HTMLInputElement).value = String(p.packSize);
  (document.getElementById("prodVariant") as HTMLInputElement).value = p.variant || "";
  (document.getElementById("prodBadge") as HTMLSelectElement).value = p.badge || "";
  (document.getElementById("prodStock") as HTMLSelectElement).value = p.stock || "Dostępny";
  (document.getElementById("prodDesc") as HTMLTextAreaElement).value = p.desc || "";
  state.pendingImageUrl = safeImageSrc(p.imageUrl);
  (document.getElementById("prodImageUrl") as HTMLInputElement).value = state.pendingImageUrl;

  const prevEl = document.getElementById("prodImagePreview");
  if (prevEl) {
    prevEl.innerHTML = state.pendingImageUrl
      ? `<img src="${escapeHtml(state.pendingImageUrl)}" data-hd-zoom-url="${escapeHtml(state.pendingImageUrl)}" data-hd-zoom-title="${escapeHtml(p.name)}" title="Kliknij, aby powiększyć w Full HD" class="hd-product-img w-full h-full object-contain bg-white cursor-zoom-in">`
      : "Podgląd zdjęcia";
  }

  const titleEl = document.getElementById("productFormTitle");
  const saveBtn = document.getElementById("saveProdBtn");
  if (titleEl) titleEl.textContent = `Edycja: ${p.sku}`;
  if (saveBtn) saveBtn.textContent = "Zapisz zmiany";
  document.getElementById("cancelEditBtn")?.classList.remove("hidden");
  updateLiveUnitCalc();
  switchAdminTab("add");
}

async function deleteAdminProduct(id: string) {
  const prod = state.products.find((x) => x.id === id);
  if (!prod) return;
  if (!window.confirm(`Czy na pewno usunąć produkt "${prod.name}" [${prod.sku}]?`)) {
    return;
  }
  try {
    await apiJson(`/api/admin/products/${encodeURIComponent(id)}`, { method: "DELETE" });
    state.products = state.products.filter((x) => x.id !== id);
    syncCardQty();
    renderCategoryPills();
    renderCatalog();
    renderAdminProductList();
    updateCartBadges();
    showToast(`Usunięto: ${prod.sku}`);
  } catch (err) {
    showToast(err instanceof Error ? err.message : "Błąd usuwania produktu", "error");
  }
}

async function restoreDefaultProducts() {
  try {
    const res = await apiJson<{ products: Product[] }>("/api/admin/products/restore", {
      method: "POST",
    });
    state.products = mergeCatalogWithExtras(res.products || [], [], [], state.isAdmin);
    syncCardQty();
    renderCategoryPills();
    renderCatalog();
    renderAdminProductList();
    showToast("Przywrócono domyślny katalog produktów");
  } catch (err) {
    showToast(err instanceof Error ? err.message : "Błąd przywracania katalogu", "error");
  }
}

async function saveAdminSettings(e: SubmitEvent) {
  e.preventDefault();
  const whatsapp = (document.getElementById("setWhatsapp") as HTMLInputElement).value
    .replace(/\D/g, "")
    .trim();
  const messengerId = (document.getElementById("setMessenger") as HTMLInputElement).value.trim();
  const announcementText = (document.getElementById("setAnnouncement") as HTMLInputElement).value.trim();
  const newPassword = (document.getElementById("setNewPassword") as HTMLInputElement).value.trim();

  try {
    const res = await apiJson<{ settings: StoreSettings; passwordUpdated: boolean }>(
      "/api/admin/settings",
      {
        method: "PUT",
        body: JSON.stringify({
          whatsapp,
          messengerId,
          announcementText,
          newPassword: newPassword || undefined,
        }),
      },
    );
    state.settings = res.settings;
    updateContactLinks();
    renderBrandLogos();
    (document.getElementById("setNewPassword") as HTMLInputElement).value = "";
    showToast(
      res.passwordUpdated
        ? "Zapisano ustawienia i zmieniono hasło Admina!"
        : "Zapisano ustawienia sklepu!",
    );
  } catch (err) {
    showToast(err instanceof Error ? err.message : "Błąd zapisu ustawień", "error");
  }
}

// --- VIBER AI + AUTO-LOGO HUB ---
async function loadViberHub() {
  if (!state.isAdmin) return;
  try {
    const data = await apiJson<{
      config: ViberConfig;
      items: ViberIngestItem[];
      stats: { total: number; published: number; drafts: number; skipped: number };
      capabilities: { ai: boolean; images: boolean };
      endpoints: { webhookUrl: string; ingestUrl: string };
    }>("/api/admin/viber/config");
    state.viberConfig = data.config;
    state.viberItems = data.items || [];
    state.viberStats = data.stats;
    state.viberCapabilities = data.capabilities;
    state.viberEndpoints = data.endpoints;
    syncViberConfigUI();
    renderViberFeed();
  } catch (err) {
    showToast(err instanceof Error ? err.message : "Nie udało się pobrać danych Viber", "error");
  }
}

function syncViberConfigUI() {
  const cfg = state.viberConfig;
  const setVal = (id: string, val: string) => {
    const el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
    if (el) el.value = val;
  };
  const setChk = (id: string, val: boolean) => {
    const el = document.getElementById(id) as HTMLInputElement | null;
    if (el) el.checked = val;
  };
  const setText = (id: string, txt: string) => {
    const el = document.getElementById(id);
    if (el) el.textContent = txt;
  };

  setText("viberStatPublished", String(state.viberStats.published));
  setText("viberStatDrafts", String(state.viberStats.drafts));
  setText("viberStatSkipped", String(state.viberStats.skipped));
  setText(
    "viberCapabilitiesText",
    `AI OCR: ${state.viberCapabilities.ai ? "Aktywne" : "Tryb Reguł"} • Logo Images: ${state.viberCapabilities.images ? "Aktywne + Canvas" : "Canvas Browser"}`,
  );

  setChk("viberCfgEnabled", cfg.enabled);
  setChk("viberCfgGroupsOnly", cfg.groupsOnly);
  setChk("viberCfgAutoPublish", cfg.autoPublish);
  setChk("viberCfgAutoLogo", cfg.autoLogo);
  setVal("viberCfgAllowedGroups", cfg.allowedGroups);
  setVal("viberCfgMarkup", String(cfg.markupPercent));
  setVal("viberCfgRounding", String(cfg.priceRounding));
  setVal("viberCfgDefaultCategory", cfg.defaultCategory);
  setVal("viberCfgDefaultPackSize", String(cfg.defaultPackSize));
  setVal("viberCfgLogoPos", cfg.logoPosition);
  setVal("viberCfgLogoScale", String(Math.round(cfg.logoScale * 100)));
  setVal("viberCfgLogoOpacity", String(cfg.logoOpacity));

  setChk("viberImpApplyLogo", cfg.autoLogo);
  setChk("viberImpAutoPub", cfg.autoPublish);

  setVal("viberIngestUrl", state.viberEndpoints.ingestUrl);
  setVal("viberBridgeToken", cfg.bridgeToken);
  setVal("viberWebhookUrl", state.viberEndpoints.webhookUrl);

  const botInput = document.getElementById("viberBotTokenInput") as HTMLInputElement | null;
  if (botInput) {
    botInput.placeholder = cfg.hasBotToken
      ? `Zapisany token: ${cfg.botTokenMask} (wpisz nowy, aby zmienić)`
      : "Wklej X-Viber-Auth-Token bota / kanału";
  }
  const botBadge = document.getElementById("viberBotStatusBadge");
  if (botBadge) {
    botBadge.textContent = cfg.hasBotToken ? "Token zapisany ✓" : "Niepodłączony";
    botBadge.className = cfg.hasBotToken
      ? "text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700"
      : "text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-200 text-slate-700";
  }
}

function getSelectedLogoSettings(): {
  applyLogo: boolean;
  logoPosition: LogoPosition;
  logoScale: number;
  logoOpacity: number;
} {
  const applyEl = document.getElementById("viberImpApplyLogo") as HTMLInputElement | null;
  const posEl = document.getElementById("viberCfgLogoPos") as HTMLSelectElement | null;
  const scaleEl = document.getElementById("viberCfgLogoScale") as HTMLInputElement | null;
  const opEl = document.getElementById("viberCfgLogoOpacity") as HTMLInputElement | null;

  const scaleRaw = Number(scaleEl?.value || Math.round(state.viberConfig.logoScale * 100));
  const opRaw = Number(opEl?.value || state.viberConfig.logoOpacity);
  return {
    applyLogo: applyEl ? applyEl.checked : state.viberConfig.autoLogo,
    logoPosition: (posEl?.value || state.viberConfig.logoPosition) as LogoPosition,
    logoScale: Math.min(0.5, Math.max(0.1, scaleRaw / 100)),
    logoOpacity: Math.min(1, Math.max(0.2, opRaw)),
  };
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Nie udało się wczytać obrazu"));
    img.src = src;
  });
}

async function fileToResizedDataUrl(
  file: Blob,
  maxDim = 1920,
  preferredMime: "image/webp" | "image/jpeg" = "image/webp",
): Promise<string> {
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Błąd odczytu pliku"));
    reader.readAsDataURL(file);
  });
  const img = await loadHtmlImage(rawUrl);
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return rawUrl;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return encodeCanvasFullHd(canvas, preferredMime);
}

async function renderViberCanvasPreview() {
  const canvas = document.getElementById("viberWatermarkCanvas") as HTMLCanvasElement | null;
  const emptyEl = document.getElementById("viberCanvasEmpty");
  const badgeEl = document.getElementById("viberCanvasBadge");
  if (!canvas) return;

  if (!state.viberRawDataUrl) {
    state.viberWatermarkedDataUrl = "";
    canvas.classList.add("hidden");
    emptyEl?.classList.remove("hidden");
    if (badgeEl) {
      badgeEl.textContent = "Brak zdjęcia";
      badgeEl.className = "text-[11px] font-semibold px-2 py-0.5 rounded-lg bg-white border border-line text-slate-500";
    }
    return;
  }

  try {
    const baseImg = await loadHtmlImage(state.viberRawDataUrl);
    const scale = Math.min(1, 1920 / Math.max(baseImg.width, baseImg.height));
    canvas.width = Math.max(1, Math.round(baseImg.width * scale));
    canvas.height = Math.max(1, Math.round(baseImg.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(baseImg, 0, 0, canvas.width, canvas.height);

    const opts = getSelectedLogoSettings();
    let logoApplied = false;

    if (opts.applyLogo) {
      const logoSrc = safeImageSrc(state.settings.customLogoUrl) || "/brand-watermark.png";
      try {
        const logoImg = await loadHtmlImage(logoSrc);
        const logoW = Math.max(88, Math.min(canvas.width - 20, Math.round(canvas.width * opts.logoScale)));
        const logoH = Math.max(24, Math.round(logoW * (logoImg.height / logoImg.width)));
        const margin = Math.max(14, Math.round(canvas.width * 0.025));

        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        if (opts.logoPosition === "watermark-tile") {
          ctx.globalAlpha = Math.min(opts.logoOpacity, 0.35);
          const stepX = logoW + 64;
          const stepY = logoH + 64;
          for (let y = margin; y < canvas.height; y += stepY) {
            for (let x = margin; x < canvas.width; x += stepX) {
              ctx.drawImage(logoImg, x, y, logoW, logoH);
            }
          }
        } else {
          ctx.globalAlpha = opts.logoOpacity;
          let x = canvas.width - logoW - margin;
          let y = canvas.height - logoH - margin;
          if (opts.logoPosition === "bottom-left") {
            x = margin;
            y = canvas.height - logoH - margin;
          } else if (opts.logoPosition === "top-right") {
            x = canvas.width - logoW - margin;
            y = margin;
          } else if (opts.logoPosition === "top-left") {
            x = margin;
            y = margin;
          } else if (opts.logoPosition === "center") {
            x = Math.round((canvas.width - logoW) / 2);
            y = Math.round((canvas.height - logoH) / 2);
          }
          ctx.drawImage(logoImg, x, y, logoW, logoH);
        }
        ctx.restore();
        logoApplied = true;
      } catch {
        logoApplied = false;
      }
    }

    state.viberWatermarkedDataUrl = encodeCanvasFullHd(canvas, "image/webp");
    canvas.classList.remove("hidden");
    emptyEl?.classList.add("hidden");
    if (badgeEl) {
      const dimsLabel = `${canvas.width}×${canvas.height} px`;
      badgeEl.textContent = logoApplied
        ? `Nałożono logo ✓ (${dimsLabel})`
        : `Full HD bez logo (${dimsLabel})`;
      badgeEl.className = logoApplied
        ? "text-[11px] font-bold px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-700"
        : "text-[11px] font-semibold px-2 py-0.5 rounded-lg bg-white border border-line text-slate-600";
    }
  } catch (err) {
    showToast(err instanceof Error ? err.message : "Błąd renderowania zdjęcia", "error");
  }
}

function clearViberImport() {
  state.viberRawDataUrl = "";
  state.viberWatermarkedDataUrl = "";
  const fileEl = document.getElementById("viberImpFile") as HTMLInputElement | null;
  const textEl = document.getElementById("viberImpText") as HTMLTextAreaElement | null;
  const boxEl = document.getElementById("viberLastResultBox");
  if (fileEl) fileEl.value = "";
  if (textEl) textEl.value = "";
  if (boxEl) {
    boxEl.innerHTML = "";
    boxEl.classList.add("hidden");
  }
  void renderViberCanvasPreview();
}

async function submitViberImport(forceDraft = false) {
  const chatName =
    (document.getElementById("viberImpGroup") as HTMLInputElement | null)?.value.trim() ||
    "Grupa Viber";
  const rawText =
    (document.getElementById("viberImpText") as HTMLTextAreaElement | null)?.value.trim() || "";
  const autoPubCheck =
    (document.getElementById("viberImpAutoPub") as HTMLInputElement | null)?.checked ?? true;
  const btn = document.getElementById("viberImportSubmitBtn") as HTMLButtonElement | null;
  const resultBox = document.getElementById("viberLastResultBox");

  if (!rawText && !state.viberRawDataUrl) {
    showToast("Wklej wiadomość z grupy Viber lub dodaj zdjęcie produktu.", "error");
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = "⏳ Analiza AI i dodawanie logo...";
  }

  try {
    const logoOpts = getSelectedLogoSettings();
    const res = await apiJson<{
      item: ViberIngestItem;
      product: Product | null;
      watermarked: boolean;
    }>("/api/admin/viber/import", {
      method: "POST",
      body: JSON.stringify({
        chatType: "group",
        chatName,
        rawText,
        imageDataUrl: state.viberRawDataUrl || undefined,
        watermarkedDataUrl:
          logoOpts.applyLogo && state.viberWatermarkedDataUrl
            ? state.viberWatermarkedDataUrl
            : undefined,
        applyLogo: logoOpts.applyLogo,
        logoPosition: logoOpts.logoPosition,
        logoOpacity: logoOpts.logoOpacity,
        logoScale: logoOpts.logoScale,
        forceDraft: forceDraft || !autoPubCheck,
      }),
    });

    if (res.product) {
      state.products.unshift(res.product);
      syncCardQty();
      renderCategoryPills();
      renderCatalog();
      renderAdminProductList();
    }

    if (resultBox) {
      const ex = res.item.extracted || {};
      resultBox.classList.remove("hidden");
      resultBox.innerHTML = `
        <div class="flex items-center justify-between gap-2">
          <strong class="text-navy-900">${escapeHtml(ex.name || "Wynik analizy")}</strong>
          <span class="px-2 py-0.5 rounded-lg text-[10px] font-bold ${
            res.item.status === "published"
              ? "bg-emerald-100 text-emerald-700"
              : "bg-amberbrand-50 text-amberbrand-600"
          }">${escapeHtml(res.item.statusReason)}</span>
        </div>
        <p class="text-slate-600">
          SKU: <span class="font-mono font-bold">${escapeHtml(ex.sku || "—")}</span> •
          Kat.: <strong>${escapeHtml(ex.category || "—")}</strong> •
          Cena hurt.: <strong>${res.item.supplierPrice !== null ? formatPLN(res.item.supplierPrice) : "brak"}</strong> →
          Po marży (+${res.item.markupPercent}%): <strong class="text-emerald-700">${
            res.item.finalPrice !== null ? formatPLN(res.item.finalPrice) : "uzupełnij ręcznie"
          }</strong>
        </p>
        ${
          res.item.ocrText
            ? `<p class="text-[11px] text-slate-500"><strong>Tekst odczytany ze zdjęcia (OCR):</strong> ${escapeHtml(res.item.ocrText)}</p>`
            : ""
        }
      `;
    }

    showToast(
      res.product
        ? `Opublikowano produkt ${res.product.sku} (+logo +marża)!`
        : res.item.statusReason || "Zapisano wynik analizy Viber",
    );
    await loadViberHub();
  } catch (err) {
    showToast(err instanceof Error ? err.message : "Błąd przetwarzania Viber", "error");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "🤖 Analizuj AI, nałóż logo i publikuj";
    }
  }
}

async function saveViberConfig(e: SubmitEvent) {
  e.preventDefault();
  try {
    const res = await apiJson<{ config: ViberConfig }>("/api/admin/viber/config", {
      method: "PUT",
      body: JSON.stringify({
        enabled: (document.getElementById("viberCfgEnabled") as HTMLInputElement).checked,
        groupsOnly: (document.getElementById("viberCfgGroupsOnly") as HTMLInputElement).checked,
        allowedGroups: (document.getElementById("viberCfgAllowedGroups") as HTMLInputElement).value.trim(),
        autoPublish: (document.getElementById("viberCfgAutoPublish") as HTMLInputElement).checked,
        autoLogo: (document.getElementById("viberCfgAutoLogo") as HTMLInputElement).checked,
        markupPercent: parseFloat((document.getElementById("viberCfgMarkup") as HTMLInputElement).value || "0"),
        priceRounding: parseInt((document.getElementById("viberCfgRounding") as HTMLSelectElement).value || "0", 10),
        defaultCategory: (document.getElementById("viberCfgDefaultCategory") as HTMLSelectElement).value,
        defaultPackSize: parseInt((document.getElementById("viberCfgDefaultPackSize") as HTMLInputElement).value || "6", 10),
        logoPosition: (document.getElementById("viberCfgLogoPos") as HTMLSelectElement).value,
        logoScale:
          (parseFloat((document.getElementById("viberCfgLogoScale") as HTMLInputElement).value || "24") || 24) /
          100,
        logoOpacity: parseFloat(
          (document.getElementById("viberCfgLogoOpacity") as HTMLInputElement).value || "0.9",
        ),
      }),
    });
    state.viberConfig = res.config;
    syncViberConfigUI();
    void renderViberCanvasPreview();
    showToast("Zapisano reguły Viber, auto-marżę i ustawienia logo!");
  } catch (err) {
    showToast(err instanceof Error ? err.message : "Błąd zapisu reguł Viber", "error");
  }
}

function downloadViberBridgeScript() {
  const apiUrl = state.viberEndpoints.ingestUrl || `${window.location.origin}/api/viber/ingest`;
  const token = state.viberConfig.bridgeToken || "";
  if (!token) {
    showToast("Brak tokena Bridge — odśwież zakładkę Viber.", "error");
    return;
  }
  const customized = viberBridgeTemplate
    .replace(
      'DEFAULT_API_URL = os.environ.get("MIXHURT_API_URL", "https://mixhurtwolka.shop/api/viber/ingest")',
      `DEFAULT_API_URL = os.environ.get("MIXHURT_API_URL", ${JSON.stringify(apiUrl)})`,
    )
    .replace(
      'DEFAULT_BRIDGE_TOKEN = os.environ.get("MIXHURT_BRIDGE_TOKEN", "")',
      `DEFAULT_BRIDGE_TOKEN = os.environ.get("MIXHURT_BRIDGE_TOKEN", ${JSON.stringify(token)})`,
    );
  const blob = new Blob([customized], { type: "text/x-python;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "mixhurtwolka_viber_bridge.py";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast("Pobrano skrypt mixhurtwolka_viber_bridge.py!");
}

function renderViberFeed() {
  const container = document.getElementById("viberFeedList");
  if (!container) return;

  if (state.viberItems.length === 0) {
    container.innerHTML = `<div class="p-6 text-center rounded-2xl bg-surface border border-line text-xs text-slate-500">Brak pobranych wiadomości z grup Viber. Użyj formularza powyżej, Desktop Bridge albo Webhooka Bota.</div>`;
    return;
  }

  container.innerHTML = state.viberItems
    .map((item) => {
      const imgUrl = safeImageSrc(item.watermarkedImageUrl || item.rawImageUrl);
      const ex = item.extracted || {};
      const badgeCls =
        item.status === "published"
          ? "bg-emerald-100 text-emerald-700"
          : item.status === "draft"
            ? "bg-amberbrand-50 text-amberbrand-600"
            : "bg-slate-200 text-slate-700";

      return `
        <div class="p-3.5 rounded-2xl border border-line bg-white flex flex-col sm:flex-row gap-3 items-start">
          <div class="w-20 h-20 rounded-xl overflow-hidden bg-white p-0.5 border border-line shrink-0 flex items-center justify-center text-[11px] text-slate-400">
            ${
              imgUrl
                ? `<img src="${escapeHtml(imgUrl)}" alt="Viber" data-hd-zoom-url="${escapeHtml(imgUrl)}" data-hd-zoom-title="${escapeHtml(ex.name || item.chatName || "Zdjęcie z Viber")}" title="Kliknij, aby powiększyć w Full HD" class="hd-product-img w-full h-full object-contain cursor-zoom-in">`
                : "Brak foto"
            }
          </div>
          <div class="flex-1 min-w-0 space-y-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="px-2 py-0.5 rounded-lg text-[10px] font-bold ${badgeCls}">${escapeHtml(
                item.statusReason || item.status,
              )}</span>
              <span class="text-[11px] font-bold text-navy-900">${escapeHtml(
                item.chatName || "Grupa Viber",
              )}</span>
              <span class="text-[10px] uppercase font-mono px-1.5 py-0.5 rounded bg-surface border border-line text-slate-500">${escapeHtml(
                item.source,
              )} • ${escapeHtml(item.chatType)}</span>
              <span class="text-[11px] text-slate-400">${new Date(item.createdAt).toLocaleString(
                "pl-PL",
              )}</span>
            </div>
            <p class="font-bold text-xs text-navy-900">${escapeHtml(
              ex.name || item.rawText.slice(0, 90) || "(Brak tytułu)",
            )}</p>
            ${
              item.rawText
                ? `<p class="text-[11px] text-slate-600 line-clamp-2">${escapeHtml(item.rawText)}</p>`
                : ""
            }
            ${
              item.ocrText
                ? `<p class="text-[11px] text-amberbrand-600"><strong>OCR ze zdjęcia:</strong> ${escapeHtml(
                    item.ocrText,
                  )}</p>`
                : ""
            }
            <p class="text-[11px] text-slate-500">
              Hurt: <strong>${
                item.supplierPrice !== null ? formatPLN(item.supplierPrice) : "—"
              }</strong> • Sklep (+${item.markupPercent}%): <strong class="text-emerald-700">${
                item.finalPrice !== null ? formatPLN(item.finalPrice) : "—"
              }</strong>
            </p>
          </div>
          <div class="flex sm:flex-col gap-1.5 shrink-0 w-full sm:w-auto">
            ${
              item.productId
                ? `<button type="button" data-admin-edit="${escapeHtml(
                    item.productId,
                  )}" class="px-3 py-1.5 rounded-xl bg-navy-900 text-white text-[11px] font-bold hover:bg-navy-800 cursor-pointer">Edytuj produkt</button>`
                : `<button type="button" data-viber-publish="${escapeHtml(
                    item.id,
                  )}" class="px-3 py-1.5 rounded-xl bg-amberbrand-500 hover:bg-amberbrand-600 text-navy-900 text-[11px] font-bold cursor-pointer">Opublikuj teraz</button>`
            }
            <button type="button" data-viber-delete="${escapeHtml(
              item.id,
            )}" class="px-3 py-1.5 rounded-xl bg-rose-50 text-rose-600 hover:bg-rose-600 hover:text-white text-[11px] font-bold transition cursor-pointer">Usuń</button>
          </div>
        </div>
      `;
    })
    .join("");
}

async function publishViberDraft(id: string) {
  const item = state.viberItems.find((x) => x.id === id);
  if (!item) return;
  const ex = item.extracted || {};
  const defaultPrice = item.finalPrice && item.finalPrice > 0 ? String(item.finalPrice) : "100";
  const priceInput = window.prompt(
    `Podaj końcową cenę pakietu w zł dla "${ex.name || "produktu"}":`,
    defaultPrice,
  );
  if (priceInput === null) return;
  const packPrice = Number.parseFloat(priceInput.replace(",", "."));
  if (!Number.isFinite(packPrice) || packPrice <= 0) {
    showToast("Podaj poprawną cenę pakietu większą od 0.", "error");
    return;
  }

  try {
    const res = await apiJson<{ product: Product }>(
      `/api/admin/viber/items/${encodeURIComponent(id)}/publish`,
      {
        method: "POST",
        body: JSON.stringify({
          name: ex.name || item.rawText.slice(0, 120) || "Produkt z grupy Viber",
          sku: ex.sku || `MHW-VBR-${Math.floor(100 + Math.random() * 899)}`,
          category: ex.category || state.viberConfig.defaultCategory,
          packPrice,
          packSize: ex.packSize || state.viberConfig.defaultPackSize,
          variant: ex.variant || "",
          badge: ex.badge || "NOWOŚĆ",
          desc: ex.desc || item.rawText || item.ocrText || "",
          imageUrl: item.watermarkedImageUrl || item.rawImageUrl,
        }),
      },
    );
    if (res.product) {
      state.products.unshift(res.product);
      syncCardQty();
      renderCategoryPills();
      renderCatalog();
      renderAdminProductList();
      showToast(`Opublikowano ${res.product.sku}!`);
    }
    await loadViberHub();
  } catch (err) {
    showToast(err instanceof Error ? err.message : "Błąd publikacji wpisu Viber", "error");
  }
}

function toggleNavDropdown(force?: boolean) {
  const menu = document.getElementById("navCategoryMenu");
  const toggle = document.getElementById("navCategoryToggle");
  if (!menu) return;
  const shouldOpen = typeof force === "boolean" ? force : menu.classList.contains("hidden");
  menu.classList.toggle("hidden", !shouldOpen);
  toggle?.setAttribute("aria-expanded", String(shouldOpen));
}

function selectCategory(cat: string) {
  state.category = cat;
  state.productGroup = "Wszystkie";
  state.currentPage = 1;
  state.visibleCount = state.pageSize;
  toggleNavDropdown(false);
  renderCategoryPills();
  renderCatalog();
  syncUrlWithState();
}

function selectCategoryAndScroll(cat: string) {
  selectCategory(cat);
  document.getElementById("katalog")?.scrollIntoView({ behavior: "smooth" });
}

function selectProductGroup(group: string, scroll = true) {
  if (scroll) {
    state.category = "Wszystkie";
  }
  state.productGroup = group;
  state.currentPage = 1;
  state.visibleCount = state.pageSize;
  toggleNavDropdown(false);
  renderCategoryPills();
  renderCatalog();
  syncUrlWithState();
  if (scroll) {
    document.getElementById("katalog")?.scrollIntoView({ behavior: "smooth" });
  }
}

function openImageSearchModal() {
  const modal = document.getElementById("imageSearchModal");
  const errEl = document.getElementById("imageSearchError");
  if (errEl) {
    errEl.textContent = "";
    errEl.classList.add("hidden");
  }
  modal?.classList.remove("hidden");
  document.body.style.overflow = "hidden";
}

function closeImageSearchModal() {
  document.getElementById("imageSearchModal")?.classList.add("hidden");
  document.body.style.overflow = "";
}

function syncImageSearchModalUI() {
  const emptyEl = document.getElementById("imageSearchEmptyState");
  const prevWrap = document.getElementById("imageSearchPreviewWrap");
  const prevImg = document.getElementById("imageSearchPreviewImg") as HTMLImageElement | null;
  const loadEl = document.getElementById("imageSearchLoading");
  const runBtn = document.getElementById("btnRunImageSearch") as HTMLButtonElement | null;

  const hasImg = Boolean(state.imageSearch.pendingDataUrl);
  emptyEl?.classList.toggle("hidden", hasImg);
  prevWrap?.classList.toggle("hidden", !hasImg);
  if (prevImg && hasImg) {
    prevImg.src = state.imageSearch.pendingDataUrl;
  }
  loadEl?.classList.toggle("hidden", !state.imageSearch.loading);
  if (runBtn) {
    runBtn.disabled = !hasImg || state.imageSearch.loading;
    runBtn.textContent = state.imageSearch.loading
      ? "Analizowanie..."
      : "🔍 Szukaj podobnych produktów";
  }
}

async function handleImageSearchFile(file: File | Blob) {
  const errEl = document.getElementById("imageSearchError");
  if (errEl) {
    errEl.textContent = "";
    errEl.classList.add("hidden");
  }
  try {
    const resized = await fileToResizedDataUrl(file, 1024, "image/jpeg");
    state.imageSearch.pendingDataUrl = resized;
    syncImageSearchModalUI();
    await runImageSearch();
  } catch (err) {
    if (errEl) {
      errEl.textContent =
        err instanceof Error ? err.message : "Nie udało się wczytać wybranego zdjęcia.";
      errEl.classList.remove("hidden");
    }
  }
}

function normalizeSearchCodeCompact(raw: string): string {
  return (raw || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

function isStrictStaticCodeMatch(detectedSku: string, p: Product): boolean {
  const det = normalizeSearchCodeCompact(detectedSku);
  if (det.length < 4 || !/\d/.test(det)) return false;
  const prodSku = normalizeSearchCodeCompact(p.sku);
  if (prodSku && (prodSku === det || prodSku === `hw${det}`)) return true;
  const nameTokens = (p.name || "")
    .split(/[\s,();/]+/)
    .map(normalizeSearchCodeCompact)
    .filter((t) => t.length >= 4 && /\d/.test(t));
  return nameTokens.some((tok) => tok === det);
}

interface VisualSignature {
  rgb: Float32Array;
  grad: Float32Array;
}

async function computeVisualSignature(src: string): Promise<VisualSignature | null> {
  try {
    const img = await loadHtmlImage(src);
    const size = 16;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;

    // Sample center 84% square crop so corner logo/watermark or minor framing doesn't skew exact-photo comparison
    const minSide = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
    const crop = Math.max(1, Math.round(minSide * 0.84));
    const sx = Math.max(0, Math.round(((img.naturalWidth || img.width) - crop) / 2));
    const sy = Math.max(0, Math.round(((img.naturalHeight || img.height) - crop) / 2));
    ctx.drawImage(img, sx, sy, crop, crop, 0, 0, size, size);

    const data = ctx.getImageData(0, 0, size, size).data;
    const rgb = new Float32Array(size * size * 3);
    const lum = new Float32Array(size * size);
    for (let i = 0; i < size * size; i++) {
      const r = data[i * 4] / 255;
      const g = data[i * 4 + 1] / 255;
      const b = data[i * 4 + 2] / 255;
      rgb[i * 3] = r;
      rgb[i * 3 + 1] = g;
      rgb[i * 3 + 2] = b;
      lum[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    }

    const grad = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = y * size + x;
        const dx = x + 1 < size ? lum[idx + 1] - lum[idx] : 0;
        const dy = y + 1 < size ? lum[idx + size] - lum[idx] : 0;
        grad[idx] = Math.hypot(dx, dy);
      }
    }
    return { rgb, grad };
  } catch {
    return null;
  }
}

function compareVisualSignatures(a: VisualSignature, b: VisualSignature): number {
  let maeSum = 0;
  for (let i = 0; i < a.rgb.length; i++) {
    maeSum += Math.abs(a.rgb[i] - b.rgb[i]);
  }
  const colorSim = Math.max(0, 1 - maeSum / a.rgb.length);

  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.grad.length; i++) {
    dot += a.grad[i] * b.grad[i];
    normA += a.grad[i] * a.grad[i];
    normB += b.grad[i] * b.grad[i];
  }
  const structSim = normA > 1e-6 && normB > 1e-6 ? dot / (Math.sqrt(normA) * Math.sqrt(normB)) : 0;
  return colorSim * 0.55 + structSim * 0.45;
}

function renderImageSearchBanner() {
  const banner = document.getElementById("imageSearchBanner");
  if (!banner) return;

  if (!state.imageSearch.active || !state.imageSearch.analysis) {
    banner.classList.add("hidden");
    return;
  }

  banner.classList.remove("hidden");
  const thumb = document.getElementById("imageSearchBannerThumb");
  const countEl = document.getElementById("imageSearchBannerCount");
  const summaryEl = document.getElementById("imageSearchBannerSummary");
  const tagsEl = document.getElementById("imageSearchBannerTags");

  const a = state.imageSearch.analysis;
  const exactMatch = state.imageSearch.matches.find((m) => m.isExact);
  const hasExact = Boolean(exactMatch);
  const exactId = exactMatch?.productId || "";

  if (thumb && state.imageSearch.activeDataUrl) {
    thumb.innerHTML = `<img src="${escapeHtml(state.imageSearch.activeDataUrl)}" alt="Szukane zdjęcie" class="hd-product-img w-full h-full object-contain bg-white">`;
    if (hasExact && exactId) {
      thumb.dataset.searchPick = exactId;
      thumb.classList.add("cursor-pointer", "hover:opacity-90", "transition");
      thumb.title = "Kliknij, aby otworzyć dokładny produkt (100%)";
    } else {
      delete thumb.dataset.searchPick;
      thumb.classList.remove("cursor-pointer", "hover:opacity-90", "transition");
      thumb.title = "";
    }
  }
  if (countEl) {
    const n = state.imageSearch.matches.length;
    if (hasExact) {
      countEl.textContent = "✓ 100% Identyczny produkt";
      countEl.className =
        "px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-extrabold border border-emerald-200";
    } else {
      countEl.textContent =
        n > 0 ? `≈ Produkty zbliżone (${n})` : "Brak dopasowań";
      countEl.className =
        "px-2.5 py-0.5 rounded-full bg-amberbrand-50 text-amberbrand-700 text-[11px] font-extrabold border border-amberbrand-200";
    }
  }
  if (summaryEl) {
    const baseSummary = a.summary || a.productType || "Wyniki wyszukiwania zdjęciem";
    summaryEl.textContent = hasExact
      ? baseSummary
      : `${baseSummary} — brak 100% identycznego produktu, pokazano najbardziej podobne`;
    if (hasExact && exactId) {
      summaryEl.dataset.searchPick = exactId;
      summaryEl.classList.add("cursor-pointer", "hover:text-amberbrand-600", "transition");
      summaryEl.title = "Kliknij, aby otworzyć dokładny produkt (100%)";
    } else {
      delete summaryEl.dataset.searchPick;
      summaryEl.classList.remove("cursor-pointer", "hover:text-amberbrand-600", "transition");
      summaryEl.title = "";
    }
  }
  if (tagsEl) {
    const chips = [
      a.category ? `Kat: ${a.category}` : "",
      state.isAdmin && a.detectedSku ? `SKU: ${a.detectedSku}` : "",
      ...a.colors.slice(0, 2),
      ...a.keywords.slice(0, 4),
    ].filter(Boolean);
    const openExactBtn =
      hasExact && exactId
        ? `<button type="button" data-search-pick="${escapeHtml(exactId)}" class="px-2.5 py-0.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-extrabold transition cursor-pointer">✓ Otwórz dokładny produkt →</button>`
        : `<span class="px-2.5 py-0.5 rounded-lg bg-amberbrand-50 border border-amberbrand-200 text-amberbrand-700 text-[10px] font-bold">Tylko produkty podobne</span>`;
    tagsEl.innerHTML =
      openExactBtn +
      chips
        .map(
          (tag) =>
            `<span class="px-2 py-0.5 rounded-lg bg-surface border border-line text-[10px] font-semibold text-slate-600">${escapeHtml(
              tag,
            )}</span>`,
        )
        .join("");
  }
}

function clearImageSearch() {
  state.imageSearch.active = false;
  state.imageSearch.activeDataUrl = "";
  state.imageSearch.hasExactMatch = false;
  state.imageSearch.analysis = null;
  state.imageSearch.matches = [];
  state.imageSearch.scoreById = {};
  renderImageSearchBanner();
  renderCatalog();
}

async function runImageSearch() {
  if (!state.imageSearch.pendingDataUrl || state.imageSearch.loading) return;
  const errEl = document.getElementById("imageSearchError");
  if (errEl) {
    errEl.textContent = "";
    errEl.classList.add("hidden");
  }

  state.imageSearch.loading = true;
  syncImageSearchModalUI();

  try {
    const hint = (document.getElementById("imageSearchHint") as HTMLInputElement | null)?.value.trim() || "";
    const [res, querySig] = await Promise.all([
      apiJson<{
        analysis: ImageSearchAnalysis;
        matches: ImageSearchMatch[];
      }>("/api/search/image", {
        method: "POST",
        body: JSON.stringify({
          imageDataUrl: state.imageSearch.pendingDataUrl,
          hint,
          limit: 24,
        }),
      }),
      computeVisualSignature(state.imageSearch.pendingDataUrl),
    ]);

    const serverMatches = res.matches || [];
    const scoreById: Record<string, ImageSearchMatch> = {};
    for (const m of serverMatches) {
      const isExact = Boolean(m.isExact || m.matchType === "exact");
      scoreById[m.productId] = {
        ...m,
        isExact,
        matchType: isExact ? "exact" : "similar",
        matchPercent: isExact ? 100 : Math.min(89, m.matchPercent),
      };
    }

    // Match against static-catalog products (extra-products.json), checking strict SKU/code match first
    const analysis = res.analysis;
    if (analysis) {
      const terms = [
        analysis.productType || "",
        ...(analysis.keywords || []),
        ...(analysis.colors || []),
        analysis.material || "",
      ]
        .map((t) => t.toLowerCase().trim())
        .filter((t) => t.length >= 2);
      const targetCat = (analysis.category || "").toLowerCase().trim();
      const detectedSku = (analysis.detectedSku || "").trim();

      for (const p of state.products) {
        if (!isProductImageAvailable(p) || scoreById[p.id]) continue;
        const exactByCode = Boolean(detectedSku && isStrictStaticCodeMatch(detectedSku, p));
        const hay = `${p.name} ${p.category} ${p.variant || ""} ${p.desc || ""}`.toLowerCase();
        let score = exactByCode ? 200 : 0;
        const matched: string[] = exactByCode ? [p.sku || detectedSku] : [];
        if (targetCat && p.category.toLowerCase().includes(targetCat)) {
          score += 22;
        }
        for (const t of terms) {
          if (hay.includes(t)) {
            score += t === (analysis.productType || "").toLowerCase().trim() ? 35 : 14;
            matched.push(t);
          }
        }
        if (exactByCode || score >= 18) {
          scoreById[p.id] = {
            productId: p.id,
            score,
            matchPercent: exactByCode ? 100 : Math.min(89, Math.max(40, Math.round(score))),
            matchedTerms: matched.slice(0, 5),
            matchType: exactByCode ? "exact" : "similar",
            isExact: exactByCode,
          };
        }
      }
    }

    const preliminary = Object.values(scoreById)
      .filter((m) => {
        const prod = state.products.find((p) => p.id === m.productId);
        return Boolean(prod && isProductImageAvailable(prod));
      })
      .sort((a, b) => {
        const exactDiff = (b.isExact ? 1 : 0) - (a.isExact ? 1 : 0);
        if (exactDiff !== 0) return exactDiff;
        return b.score - a.score;
      })
      .slice(0, 36);

    // Visual pixel & structure verification on top 12 same-origin candidates to confirm true 100% identical image matches
    if (querySig && preliminary.length > 0 && !preliminary.some((m) => m.isExact)) {
      const topCandidates = preliminary.slice(0, 12);
      await Promise.all(
        topCandidates.map(async (m) => {
          const prod = state.products.find((p) => p.id === m.productId);
          const imgUrl = prod ? safeImageSrc(prod.imageUrl) : "";
          if (!imgUrl || !imgUrl.startsWith("/")) return;
          const candSig = await computeVisualSignature(imgUrl);
          if (!candSig) return;
          const sim = compareVisualSignatures(querySig, candSig);
          if (sim >= 0.93) {
            m.isExact = true;
            m.matchType = "exact";
            m.matchPercent = 100;
            m.score = Math.max(m.score + 200, 260);
          } else {
            // Re-rank similar items softly by real visual closeness without falsely promoting to exact
            m.score += Math.round(sim * 25);
          }
        }),
      );
      preliminary.sort((a, b) => {
        const exactDiff = (b.isExact ? 1 : 0) - (a.isExact ? 1 : 0);
        if (exactDiff !== 0) return exactDiff;
        return b.score - a.score;
      });
    }

    const matches = preliminary;
    const hasExactMatch = matches.some((m) => Boolean(m.isExact));

    const visibleScoreById: Record<string, ImageSearchMatch> = {};
    for (const m of matches) {
      visibleScoreById[m.productId] = m;
    }

    state.imageSearch.active = true;
    state.imageSearch.activeDataUrl = state.imageSearch.pendingDataUrl;
    state.imageSearch.hasExactMatch = hasExactMatch;
    state.imageSearch.analysis = res.analysis;
    state.imageSearch.matches = matches;
    state.imageSearch.scoreById = visibleScoreById;

    // Reset category/text filters so all AI results are visible immediately
    state.category = "Wszystkie";
    state.productGroup = "Wszystkie";
    state.visibleCount = state.pageSize;
    state.search = "";
    state.sort = "featured";
    const sd = document.getElementById("searchDesktop") as HTMLInputElement | null;
    const sm = document.getElementById("searchMobile") as HTMLInputElement | null;
    const ss = document.getElementById("sortSelect") as HTMLSelectElement | null;
    if (sd) sd.value = "";
    if (sm) sm.value = "";
    if (ss) ss.value = "featured";

    closeImageSearchModal();
    renderCategoryPills();
    renderImageSearchBanner();
    renderCatalog();
    document.getElementById("katalog")?.scrollIntoView({ behavior: "smooth" });
    showToast(
      hasExactMatch
        ? "✓ Znaleziono 100% identyczny produkt w katalogu!"
        : matches.length > 0
          ? `Brak 100% identycznego produktu — pokazano ${matches.length} najbardziej podobnych.`
          : "AI przeanalizowało zdjęcie, ale nie znaleziono pasujących produktów.",
      matches.length > 0 ? "success" : "error",
    );
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Nie udało się wyszukać produktów ze zdjęcia.";
    if (errEl) {
      errEl.textContent = msg;
      errEl.classList.remove("hidden");
    }
    showToast(msg, "error");
  } finally {
    state.imageSearch.loading = false;
    syncImageSearchModalUI();
  }
}

function resetFilters() {
  state.category = "Wszystkie";
  state.productGroup = "Wszystkie";
  state.currentPage = 1;
  state.visibleCount = state.pageSize;
  state.search = "";
  state.sort = "featured";
  state.imageSearch.active = false;
  state.imageSearch.activeDataUrl = "";
  state.imageSearch.analysis = null;
  state.imageSearch.matches = [];
  state.imageSearch.scoreById = {};
  const sd = document.getElementById("searchDesktop") as HTMLInputElement | null;
  const sm = document.getElementById("searchMobile") as HTMLInputElement | null;
  const ss = document.getElementById("sortSelect") as HTMLSelectElement | null;
  if (sd) sd.value = "";
  if (sm) sm.value = "";
  if (ss) ss.value = "featured";
  toggleNavDropdown(false);
  closeSearchDropdown();
  renderCategoryPills();
  renderImageSearchBanner();
  renderCatalog();
  syncUrlWithState();
}

function setViewMode(mode: "grid" | "table") {
  state.viewMode = mode;
  const g = document.getElementById("btnViewGrid");
  const t = document.getElementById("btnViewTable");
  if (g) {
    g.className =
      mode === "grid"
        ? "view-btn-active h-8 px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
        : "view-btn-idle h-8 px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap";
  }
  if (t) {
    t.className =
      mode === "table"
        ? "view-btn-active h-8 px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
        : "view-btn-idle h-8 px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap";
  }
  renderCatalog();
}

function closeSearchDropdown() {
  document.getElementById("searchDropdownDesktop")?.classList.add("hidden");
  document.getElementById("searchDropdownMobile")?.classList.add("hidden");
}

function bindEvents() {
  document.addEventListener("click", (e) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;

    // Overlay backdrop clicks
    if (target.id === "quickViewModal") {
      closeQuickView();
      return;
    }
    if (target.id === "cartDrawerOverlay") {
      closeCartDrawer();
      return;
    }
    if (target.id === "adminLoginModal") {
      closeAdminLogin();
      return;
    }
    if (target.id === "adminPanelModal") {
      closeAdminPanel();
      return;
    }
    if (target.id === "imageSearchModal") {
      closeImageSearchModal();
      return;
    }
    if (target.id === "fbPreviewModal") {
      document.getElementById("fbPreviewModal")?.classList.add("hidden");
      fbpostCurrentPreview = null;
      return;
    }

    if (!target.closest("#navCategoryWrap")) {
      toggleNavDropdown(false);
    }
    if (
      !target.closest("#searchDesktop") &&
      !target.closest("#searchMobile") &&
      !target.closest("#searchDropdownDesktop") &&
      !target.closest("#searchDropdownMobile")
    ) {
      closeSearchDropdown();
    }

    const searchPickBtn = target.closest<HTMLElement>("[data-search-pick]");
    if (searchPickBtn?.dataset.searchPick) {
      closeSearchDropdown();
      openQuickView(searchPickBtn.dataset.searchPick);
      return;
    }

    const catBtn = target.closest<HTMLElement>("[data-category]");
    if (catBtn?.dataset.category) {
      selectCategory(catBtn.dataset.category);
      return;
    }

    const scrollCatBtn = target.closest<HTMLElement>("[data-scroll-category]");
    if (scrollCatBtn?.dataset.scrollCategory) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      selectCategoryAndScroll(scrollCatBtn.dataset.scrollCategory);
      return;
    }

    const groupBtn = target.closest<HTMLElement>("[data-select-group]");
    if (groupBtn?.dataset.selectGroup) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      selectProductGroup(groupBtn.dataset.selectGroup, true);
      return;
    }

    const viewBtn = target.closest<HTMLElement>("[data-view-mode]");
    if (viewBtn?.dataset.viewMode === "grid" || viewBtn?.dataset.viewMode === "table") {
      setViewMode(viewBtn.dataset.viewMode);
      return;
    }

    const hdZoomBtn = target.closest<HTMLElement>("[data-hd-zoom]");
    if (hdZoomBtn?.dataset.hdZoom) {
      e.stopPropagation();
      openHdLightbox(hdZoomBtn.dataset.hdZoom);
      return;
    }

    const hdZoomUrlBtn = target.closest<HTMLElement>("[data-hd-zoom-url]");
    if (hdZoomUrlBtn?.dataset.hdZoomUrl) {
      e.stopPropagation();
      openHdLightboxUrl(
        hdZoomUrlBtn.dataset.hdZoomUrl,
        hdZoomUrlBtn.dataset.hdZoomTitle || "Zdjęcie produktu Full HD",
      );
      return;
    }

    const qvBtn = target.closest<HTMLElement>("[data-quick-view]");
    if (qvBtn?.dataset.quickView && !target.closest("button, input, a")) {
      openQuickView(qvBtn.dataset.quickView);
      return;
    }

    const cardQtyBtn = target.closest<HTMLElement>("[data-card-qty]");
    if (cardQtyBtn?.dataset.cardQty) {
      const id = cardQtyBtn.dataset.cardQty;
      const delta = Number(cardQtyBtn.dataset.delta || "0");
      state.cardQty[id] = Math.max(1, (state.cardQty[id] || 1) + delta);
      const e1 = document.getElementById(`qty-${id}`);
      const e2 = document.getElementById(`tqty-${id}`);
      if (e1) e1.textContent = String(state.cardQty[id]);
      if (e2) e2.textContent = String(state.cardQty[id]);
      return;
    }

    const addCartBtn = target.closest<HTMLElement>("[data-add-cart]");
    if (addCartBtn?.dataset.addCart) {
      const id = addCartBtn.dataset.addCart;
      addToCart(id, state.cardQty[id] || 1);
      return;
    }

    const qvDeltaBtn = target.closest<HTMLElement>("[data-qv-delta]");
    if (qvDeltaBtn?.dataset.qvDelta) {
      state.qvQty = Math.max(1, state.qvQty + Number(qvDeltaBtn.dataset.qvDelta));
      const el = document.getElementById("qvQtyVal");
      if (el) el.textContent = String(state.qvQty);
      return;
    }

    const cartDeltaBtn = target.closest<HTMLElement>("[data-cart-idx]");
    if (cartDeltaBtn?.dataset.cartIdx !== undefined) {
      const idx = Number(cartDeltaBtn.dataset.cartIdx);
      const delta = Number(cartDeltaBtn.dataset.delta || "0");
      if (state.cart[idx]) {
        state.cart[idx].cartons += delta;
        if (state.cart[idx].cartons <= 0) state.cart.splice(idx, 1);
        saveCartStorage();
        updateCartBadges();
        renderCartDrawer();
      }
      return;
    }

    const cartRmBtn = target.closest<HTMLElement>("[data-cart-remove]");
    if (cartRmBtn?.dataset.cartRemove !== undefined) {
      const idx = Number(cartRmBtn.dataset.cartRemove);
      state.cart.splice(idx, 1);
      saveCartStorage();
      updateCartBadges();
      renderCartDrawer();
      return;
    }

    const tabBtn = target.closest<HTMLElement>("[data-admin-tab]");
    if (tabBtn?.dataset.adminTab) {
      const tab = tabBtn.dataset.adminTab as "orders" | "add" | "manage" | "settings" | "viber";
      switchAdminTab(tab);
      return;
    }

    const settingsSubBtn = target.closest<HTMLElement>("[data-settings-sub]");
    if (settingsSubBtn?.dataset.settingsSub) {
      switchSettingsSub(settingsSubBtn.dataset.settingsSub);
      return;
    }

    const savePriceBtn = target.closest<HTMLElement>("[data-admin-save-price]");
    if (savePriceBtn?.dataset.adminSavePrice) {
      const id = savePriceBtn.dataset.adminSavePrice;
      const inp = document.getElementById(`admPrice-${id}`) as HTMLInputElement | null;
      const val = Number((inp?.value || "").replace(",", ".").trim());
      void updateAdminProductPrice(id, val);
      return;
    }

    const quickPriceBtn = target.closest<HTMLElement>("[data-admin-quick-price]");
    if (quickPriceBtn?.dataset.adminQuickPrice) {
      promptQuickPriceEdit(quickPriceBtn.dataset.adminQuickPrice);
      return;
    }

    const openEditBtn = target.closest<HTMLElement>("[data-admin-open-edit]");
    if (openEditBtn?.dataset.adminOpenEdit) {
      void openAdminEditFromStorefront(openEditBtn.dataset.adminOpenEdit);
      return;
    }

    const editBtn = target.closest<HTMLElement>("[data-admin-edit]");
    if (editBtn?.dataset.adminEdit) {
      editAdminProduct(editBtn.dataset.adminEdit);
      return;
    }

    const delBtn = target.closest<HTMLElement>("[data-admin-delete]");
    if (delBtn?.dataset.adminDelete) {
      void deleteAdminProduct(delBtn.dataset.adminDelete);
      return;
    }

    const viberPubBtn = target.closest<HTMLElement>("[data-viber-publish]");
    if (viberPubBtn?.dataset.viberPublish) {
      void publishViberDraft(viberPubBtn.dataset.viberPublish);
      return;
    }

    const viberDelBtn = target.closest<HTMLElement>("[data-viber-delete]");
    if (viberDelBtn?.dataset.viberDelete) {
      const delId = viberDelBtn.dataset.viberDelete;
      void apiJson(`/api/admin/viber/items/${encodeURIComponent(delId)}`, { method: "DELETE" })
        .then(() => {
          showToast("Usunięto wpis z historii Viber");
          return loadViberHub();
        })
        .catch((err) => showToast(err instanceof Error ? err.message : "Błąd usuwania", "error"));
      return;
    }

    const allCatBtn = target.closest<HTMLElement>("[data-all-cat]");
    if (allCatBtn && allCatBtn.dataset.allCat) {
      const cat = allCatBtn.dataset.allCat;
      state.category = cat;
      state.productGroup = "Wszystkie";
      state.currentPage = 1;
      state.visibleCount = state.pageSize === ALL_PAGE_SIZE ? ALL_BATCH_SIZE : state.pageSize;
      document.getElementById("catalogAllMenu")?.classList.add("hidden");
      document.getElementById("btnAllProductsMenu")?.setAttribute("aria-expanded", "false");
      renderCategoryPills();
      renderCatalog();
      syncUrlWithState();
      return;
    }

    const allSizeBtn = target.closest<HTMLElement>("[data-all-size]");
    if (allSizeBtn && allSizeBtn.dataset.allSize) {
      const raw = allSizeBtn.dataset.allSize;
      const psEl = document.getElementById("pageSizeSelect") as HTMLSelectElement | null;
      if (raw === "all") {
        state.pageSize = ALL_PAGE_SIZE;
        state.visibleCount = ALL_BATCH_SIZE;
        if (psEl) psEl.value = "all";
      } else {
        const parsed = parseInt(raw, 10);
        if (VALID_PAGE_SIZES.has(parsed)) {
          state.pageSize = parsed;
          state.visibleCount = parsed;
          if (psEl) psEl.value = String(parsed);
        }
      }
      state.currentPage = 1;
      document.getElementById("catalogAllMenu")?.classList.add("hidden");
      document.getElementById("btnAllProductsMenu")?.setAttribute("aria-expanded", "false");
      renderCategoryPills();
      syncUrlWithState();
      renderCatalog();
      return;
    }

    if (!target.closest("#catalogAllMenuWrap")) {
      document.getElementById("catalogAllMenu")?.classList.add("hidden");
      document.getElementById("btnAllProductsMenu")?.setAttribute("aria-expanded", "false");
    }

    const actionEl = target.closest<HTMLElement>("[data-action]");
    if (!actionEl?.dataset.action) return;

    switch (actionEl.dataset.action) {
      case "toggle-nav-dropdown":
        toggleNavDropdown();
        break;
      case "toggle-all-products-menu": {
        const menu = document.getElementById("catalogAllMenu");
        const toggleBtn = document.getElementById("btnAllProductsMenu");
        if (menu) {
          const willOpen = menu.classList.contains("hidden");
          menu.classList.toggle("hidden", !willOpen);
          toggleBtn?.setAttribute("aria-expanded", String(willOpen));
        }
        break;
      }
      case "load-more":
        state.visibleCount += state.pageSize === ALL_PAGE_SIZE ? ALL_BATCH_SIZE : state.pageSize;
        renderCatalog();
        break;
      case "reset-home":
        resetFilters();
        window.scrollTo({ top: 0, behavior: "smooth" });
        break;
      case "reset-filters":
        resetFilters();
        break;
      case "open-image-search":
        openImageSearchModal();
        break;
      case "close-image-search":
        closeImageSearchModal();
        break;
      case "pick-image-search-file":
        document.getElementById("imageSearchFile")?.click();
        break;
      case "run-image-search":
        void runImageSearch();
        break;
      case "clear-image-search":
        clearImageSearch();
        break;
      case "open-cart":
        openCartDrawer();
        break;
      case "close-cart":
        closeCartDrawer();
        break;
      case "close-quick-view":
        closeQuickView();
        break;
      case "close-hd-lightbox":
        closeHdLightbox();
        break;
      case "hd-zoom-in":
        setHdLightboxZoom(hdLightboxState.scale + 0.5);
        break;
      case "hd-zoom-out":
        setHdLightboxZoom(hdLightboxState.scale - 0.5);
        break;
      case "hd-zoom-reset":
        setHdLightboxZoom(1);
        break;
      case "hd-zoom-native":
        setHdLightboxNativeZoom();
        break;
      case "hd-fullscreen":
        toggleHdLightboxFullscreen();
        break;
      case "hd-prev":
        stepHdLightbox(-1);
        break;
      case "hd-next":
        stepHdLightbox(1);
        break;
      case "qv-add-cart":
        if (state.qvProductId) {
          addToCart(state.qvProductId, state.qvQty);
          closeQuickView();
        }
        break;
      case "apply-promo":
        applyPromo();
        break;
      case "order-whatsapp":
        void sendOrderWhatsApp();
        break;
      case "order-messenger":
        void sendOrderMessenger();
        break;
      case "order-direct":
        void sendOrderDirect();
        break;
      case "copy-order":
        void copyText(buildOrderMessage(), "Skopiowano pełną treść zamówienia do schowka!");
        break;
      case "open-admin-entry":
        openAdminEntry();
        break;
      case "open-admin-panel":
        void openAdminPanel();
        break;
      case "close-admin-login":
        closeAdminLogin();
        break;
      case "close-admin-panel":
        closeAdminPanel();
        break;
      case "logout-admin":
        void logoutAdmin();
        break;
      case "refresh-orders":
        void loadAdminOrders();
        break;
      case "save-fb-config": {
        void (async () => {
          const pageId = (document.getElementById("fbPageId") as HTMLInputElement).value.trim();
          const token = (document.getElementById("fbPageToken") as HTMLInputElement).value.trim();
          try {
            const res = await fetch("/api/admin/facebook/config", {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ pageId, token }),
            });
            if (res.ok) {
              showToast("Đã lưu cấu hình Facebook!");
              void loadFbConfigStatus();
            } else {
              const err = (await res.json().catch(() => ({}))) as { error?: string };
              showToast(err.error || "Lỗi lưu cấu hình Facebook", "error");
            }
          } catch {
            showToast("Lỗi kết nối khi lưu Facebook", "error");
          }
        })();
        break;
      }
      case "save-telegram-config": {
        const botToken = (document.getElementById("telegramBotToken") as HTMLInputElement).value.trim();
        const chatId = (document.getElementById("telegramChatId") as HTMLInputElement).value.trim();
        // Lưu vào D1 qua worker endpoint (nếu có) hoặc chỉ lưu local
        // Hiện tại chỉ lưu vào localStorage làm tạm, worker sẽ đọc từ env secrets
        localStorage.setItem("tg_bot_token", botToken);
        localStorage.setItem("tg_chat_id", chatId);
        showToast("Đã lưu cấu hình Telegram (token sẽ được nạp vào Cloudflare Secrets)");
        break;
      }
      case "refresh-skill-health":
        void loadSkillHealth();
        break;
      case "reset-product-form":
        resetProductForm();
        break;
      case "auto-sku": {
        const catMap: Record<string, string> = {
          Odzież: "ODZ",
          "Piżamy i Bielizna": "PIZ",
          Obuwie: "OBU",
          "Torebki i Plecaki": "TOR",
          Biżuteria: "BIZ",
          Rękawiczki: "REK",
          Skarpety: "SKA",
          Akcesoria: "AKC",
          "Perfumy, Kosmetyki i Zapachy": "PER",
          AGD: "AGD",
          Zabawki: "ZAB",
          Prezenty: "PRZ",
          "Kolekcja Świąteczna": "SW",
          "Palety i Kartony": "PAL",
        };
        const cat = (document.getElementById("prodCategory") as HTMLSelectElement).value;
        const prefix = catMap[cat] || "MIX";
        const rand = Math.floor(100 + Math.random() * 899);
        (document.getElementById("prodSku") as HTMLInputElement).value = `MHW-${prefix}-${rand}`;
        break;
      }
      case "clear-prod-image":
        clearProductImage();
        break;
      case "restore-defaults":
        void restoreDefaultProducts();
        break;
      case "reset-custom-logo":
        void apiJson<{ settings: StoreSettings }>("/api/admin/settings", {
          method: "PUT",
          body: JSON.stringify({ customLogoUrl: "" }),
        })
          .then((res) => {
            state.settings = res.settings;
            const input = document.getElementById("customLogoFile") as HTMLInputElement | null;
            if (input) input.value = "";
            renderBrandLogos();
            void renderViberCanvasPreview();
            showToast("Przywrócono domyślne logo wektorowe Mix Hurt Wolka");
          })
          .catch((err) => showToast(err instanceof Error ? err.message : "Błąd zapisu", "error"));
        break;
      case "viber-import-draft":
        void submitViberImport(true);
        break;
      case "viber-clear-import":
        clearViberImport();
        break;
      case "refresh-viber":
        void loadViberHub();
        break;
      case "copy-viber-ingest":
        void copyText(
          state.viberEndpoints.ingestUrl || "",
          "Skopiowano URL Viber Bridge Ingest!",
        );
        break;
      case "copy-viber-token":
        void copyText(state.viberConfig.bridgeToken || "", "Skopiowano Token Viber Bridge!");
        break;
      case "copy-viber-webhook":
        void copyText(
          state.viberEndpoints.webhookUrl || "",
          "Skopiowano Webhook URL Bota Viber!",
        );
        break;
      case "regen-viber-token":
        void apiJson<{ config: ViberConfig }>("/api/admin/viber/config", {
          method: "PUT",
          body: JSON.stringify({ regenerateBridgeToken: true }),
        })
          .then((res) => {
            state.viberConfig = res.config;
            syncViberConfigUI();
            showToast("Wygenerowano nowy Token Viber Bridge!");
          })
          .catch((err) => showToast(err instanceof Error ? err.message : "Błąd generowania tokena", "error"));
        break;
      case "download-viber-bridge":
        downloadViberBridgeScript();
        break;
      case "save-viber-bot-token": {
        const tokenVal =
          (document.getElementById("viberBotTokenInput") as HTMLInputElement | null)?.value.trim() ||
          "";
        if (!tokenVal) {
          showToast("Wpisz token X-Viber-Auth-Token bota lub kanału.", "error");
          break;
        }
        void apiJson<{ config: ViberConfig }>("/api/admin/viber/config", {
          method: "PUT",
          body: JSON.stringify({ viberBotToken: tokenVal }),
        })
          .then((res) => {
            state.viberConfig = res.config;
            const inp = document.getElementById("viberBotTokenInput") as HTMLInputElement | null;
            if (inp) inp.value = "";
            syncViberConfigUI();
            showToast("Zapisano Viber Bot Token!");
          })
          .catch((err) => showToast(err instanceof Error ? err.message : "Błąd zapisu tokena", "error"));
        break;
      }
      case "activate-viber-webhook": {
        const tokenVal =
          (document.getElementById("viberBotTokenInput") as HTMLInputElement | null)?.value.trim() ||
          "";
        void apiJson<{ ok: boolean; webhookUrl: string; config: ViberConfig }>(
          "/api/admin/viber/set-webhook",
          {
            method: "POST",
            body: JSON.stringify(tokenVal ? { viberBotToken: tokenVal } : {}),
          },
        )
          .then((res) => {
            state.viberConfig = res.config;
            const inp = document.getElementById("viberBotTokenInput") as HTMLInputElement | null;
            if (inp) inp.value = "";
            syncViberConfigUI();
            showToast(`Aktywowano Webhook w Viber: ${res.webhookUrl}`);
          })
          .catch((err) =>
            showToast(err instanceof Error ? err.message : "Nie udało się ustawić webhooka Viber", "error"),
          );
        break;
      }
      case "scroll-search-results":
        closeSearchDropdown();
        document.getElementById("katalog")?.scrollIntoView({ behavior: "smooth" });
        break;
      case "copy-view-link":
        void copyText(buildShareUrl(), "Skopiowano bezpośredni link do tego działu!");
        break;
      case "copy-product-link":
        if (state.qvProductId) {
          void copyText(
            buildShareUrl({ productId: state.qvProductId }),
            "Skopiowano bezpośredni link do produktu!",
          );
        }
        break;
    }
  });

  // Live clickable search dropdown
  const renderSearchDropdown = () => {
    const q = state.search.trim();
    const ddDesktop = document.getElementById("searchDropdownDesktop");
    const ddMobile = document.getElementById("searchDropdownMobile");
    if (q.length < 2) {
      ddDesktop?.classList.add("hidden");
      ddMobile?.classList.add("hidden");
      return;
    }
    const matches = getFilteredProducts();
    const top = matches.slice(0, 8);
    const html =
      top.length === 0
        ? `<div class="p-4 text-center text-xs text-slate-500">${escapeHtml(t("search_empty"))} „${escapeHtml(q)}”</div>`
        : top
            .map((p) => {
              const imgSrc = safeImageSrc(p.imageUrl);
              const hasPrice = Number.isFinite(p.packPrice) && p.packPrice > 0;
              const priceHtml = hasPrice
                ? `<strong class="text-navy-900">${formatDisplayPLN(p.packPrice)}</strong>`
                : `<strong class="text-amberbrand-600">${escapeHtml(t("price_on_request"))}</strong>`;
              return `
                <button type="button" data-search-pick="${escapeHtml(p.id)}" class="w-full flex items-center gap-3 px-3.5 py-2.5 hover:bg-surface transition text-left border-b border-line/60 last:border-b-0 cursor-pointer">
                  <div class="w-14 h-14 rounded-xl overflow-hidden shrink-0 bg-white p-0.5 border border-line flex items-center justify-center">
                    <img src="${escapeHtml(imgSrc)}" data-raw-src="${escapeHtml(safeRawImageSrc(p.imageUrl))}" alt="${escapeHtml(getDisplayProductName(p))}" data-fallback-label="${escapeHtml(getDisplayProductName(p))}" decoding="async" class="js-search-img hd-product-img w-full h-full object-contain">
                  </div>
                  <div class="min-w-0 flex-1">
                    <p class="text-xs font-bold text-navy-900 truncate">${escapeHtml(getDisplayProductName(p))}</p>
                    <p class="text-[11px] text-slate-500 truncate">${
                      state.isAdmin ? `<span class="font-mono text-slate-400">${escapeHtml(p.sku)}</span> • ` : ""
                    }${escapeHtml(translateCategory(p.category))} • 📦 ${getEffectivePackSize(p)} ${escapeHtml(t("unit_szt"))}/${escapeHtml(t("pack_short"))} • ${priceHtml}</p>
                  </div>
                </button>
              `;
            })
            .join("") +
          `<button type="button" data-action="scroll-search-results" class="w-full py-2.5 px-4 bg-navy-900 hover:bg-navy-800 text-white text-xs font-bold text-center transition cursor-pointer">${escapeHtml(t("search_show_all"))} (${matches.length}) ↓</button>`;

    if (ddDesktop) {
      ddDesktop.innerHTML = html;
      ddDesktop.classList.remove("hidden");
      ddDesktop.querySelectorAll<HTMLImageElement>("img.js-search-img").forEach((img) => {
        wireImageFallback(img, img.dataset.fallbackLabel || "Mix Hurt Wolka");
      });
    }
    if (ddMobile) {
      ddMobile.innerHTML = html;
      ddMobile.classList.remove("hidden");
      ddMobile.querySelectorAll<HTMLImageElement>("img.js-search-img").forEach((img) => {
        wireImageFallback(img, img.dataset.fallbackLabel || "Mix Hurt Wolka");
      });
    }
  };

  // Input listeners
  const handleSearch = (val: string) => {
    state.search = val;
    state.currentPage = 1;
    state.visibleCount = state.pageSize;
    const sd = document.getElementById("searchDesktop") as HTMLInputElement | null;
    const sm = document.getElementById("searchMobile") as HTMLInputElement | null;
    if (sd && sd.value !== val) sd.value = val;
    if (sm && sm.value !== val) sm.value = val;
    renderCategoryPills();
    renderCatalog();
    renderSearchDropdown();
  };

  for (const searchId of ["searchDesktop", "searchMobile"]) {
    const el = document.getElementById(searchId) as HTMLInputElement | null;
    el?.addEventListener("input", (e) => {
      handleSearch((e.target as HTMLInputElement).value);
    });
    el?.addEventListener("focus", () => {
      if (state.search.trim().length >= 2) renderSearchDropdown();
    });
    el?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        closeSearchDropdown();
        document.getElementById("katalog")?.scrollIntoView({ behavior: "smooth" });
      } else if (e.key === "Escape") {
        closeSearchDropdown();
      }
    });
  }

  document.addEventListener("keydown", (e) => {
    const lbOpen = !document.getElementById("hdLightboxModal")?.classList.contains("hidden");
    if (lbOpen) {
      if (e.key === "Escape") {
        closeHdLightbox();
        return;
      }
      const activeTag = (document.activeElement as HTMLElement | null)?.tagName || "";
      if (activeTag !== "INPUT" && activeTag !== "TEXTAREA") {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          stepHdLightbox(-1);
          return;
        }
        if (e.key === "ArrowRight") {
          e.preventDefault();
          stepHdLightbox(1);
          return;
        }
        if (e.key === "+" || e.key === "=") {
          e.preventDefault();
          setHdLightboxZoom(hdLightboxState.scale + 0.5);
          return;
        }
        if (e.key === "-" || e.key === "_") {
          e.preventDefault();
          setHdLightboxZoom(hdLightboxState.scale - 0.5);
          return;
        }
        if (e.key === "0") {
          e.preventDefault();
          setHdLightboxZoom(1);
          return;
        }
        if (e.key === "1") {
          e.preventDefault();
          setHdLightboxNativeZoom();
          return;
        }
        if (e.key === "f" || e.key === "F") {
          e.preventDefault();
          toggleHdLightboxFullscreen();
          return;
        }
      }
      return;
    }
    if (e.key !== "Escape") return;
    toggleNavDropdown(false);
    closeSearchDropdown();
    if (!document.getElementById("quickViewModal")?.classList.contains("hidden")) {
      closeQuickView();
    }
    if (!document.getElementById("imageSearchModal")?.classList.contains("hidden")) {
      closeImageSearchModal();
    }
    if (!document.getElementById("cartDrawerOverlay")?.classList.contains("hidden")) {
      closeCartDrawer();
    }
    if (!document.getElementById("adminLoginModal")?.classList.contains("hidden")) {
      closeAdminLogin();
    }
    if (!document.getElementById("adminPanelModal")?.classList.contains("hidden")) {
      closeAdminPanel();
    }
  });
  document.getElementById("categoryAccordion")?.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const btn = target.closest<HTMLElement>("[data-toggle-cat]");
    if (btn) {
      const catId = btn.dataset.toggleCat;
      if (catId) {
        state.expandedCategory = state.expandedCategory === catId ? "" : catId;
        renderCategoryAccordion();
        selectCategory(catId);
      }
    }
  });
  document.getElementById("productGroupSelect")?.addEventListener("change", (e) => {
    selectProductGroup((e.target as HTMLSelectElement).value, false);
  });

  const navigateToCatalogPage = (page: number) => {
    const totalItems = getFilteredProducts().length;
    const totalPages = Math.max(1, Math.ceil(totalItems / (state.pageSize || DEFAULT_PAGE_SIZE)));
    const clamped = Math.max(1, Math.min(totalPages, Math.floor(page)));
    state.currentPage = clamped;
    state.visibleCount = state.pageSize;
    const newUrl = buildShareUrl({ page: clamped });
    window.history.pushState({}, "", newUrl);
    renderCatalog();
    document.getElementById("katalog")?.scrollIntoView({ behavior: "smooth" });
  };

  document.getElementById("paginationWrap")?.addEventListener("click", (e) => {
    const link = (e.target as HTMLElement).closest<HTMLElement>("a[data-page]");
    if (link) {
      e.preventDefault();
      const page = parseInt(link.dataset.page || "0", 10);
      if (page && page >= 1) {
        navigateToCatalogPage(page);
      }
    }
  });
  document.getElementById("paginationWrap")?.addEventListener("submit", (e) => {
    const form = (e.target as HTMLElement)?.closest("#paginationJumpForm");
    if (!form) return;
    e.preventDefault();
    const input = form.querySelector<HTMLInputElement>("#paginationJumpInput");
    const parsed = parseInt(input?.value || "", 10);
    if (Number.isFinite(parsed) && parsed >= 1) {
      navigateToCatalogPage(parsed);
    }
  });
  document.getElementById("pageSizeSelect")?.addEventListener("change", (e) => {
    const raw = (e.target as HTMLSelectElement).value;
    if (raw === "all") {
      state.pageSize = ALL_PAGE_SIZE;
      state.currentPage = 1;
      state.visibleCount = ALL_BATCH_SIZE;
      renderCategoryPills();
      syncUrlWithState();
      renderCatalog();
      return;
    }
    const next = parseInt(raw, 10);
    if (VALID_PAGE_SIZES.has(next)) {
      state.pageSize = next;
      state.currentPage = 1;
      state.visibleCount = next;
      renderCategoryPills();
      syncUrlWithState();
      renderCatalog();
    }
  });
  document.getElementById("sortSelect")?.addEventListener("change", (e) => {
    state.sort = (e.target as HTMLSelectElement).value;
    state.currentPage = 1;
    state.visibleCount = state.pageSize;
    syncUrlWithState();
    renderCatalog();
  });
  document.getElementById("adminManageSearch")?.addEventListener("input", () => {
    renderAdminProductList();
  });
  document.getElementById("prodPackPrice")?.addEventListener("input", updateLiveUnitCalc);
  document.getElementById("prodPackSize")?.addEventListener("input", updateLiveUnitCalc);
  document.getElementById("prodImageUrl")?.addEventListener("input", (e) => {
    const val = (e.target as HTMLInputElement).value.trim();
    state.pendingImageUrl = safeImageSrc(val);
    const prev = document.getElementById("prodImagePreview");
    if (prev) {
      prev.innerHTML = state.pendingImageUrl
        ? `<img src="${escapeHtml(state.pendingImageUrl)}" data-hd-zoom-url="${escapeHtml(state.pendingImageUrl)}" data-hd-zoom-title="Podgląd zdjęcia produktu" title="Kliknij, aby otworzyć w Full HD" class="hd-product-img w-full h-full object-contain bg-white cursor-zoom-in">`
        : "Podgląd zdjęcia";
    }
  });

  document.getElementById("prodImageFile")?.addEventListener("change", (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    void compressAndUploadImage(file, 1920, "image/webp")
      .then((url) => {
        state.pendingImageUrl = url;
        (document.getElementById("prodImageUrl") as HTMLInputElement).value = url;
        const prev = document.getElementById("prodImagePreview");
        if (prev) {
          prev.innerHTML = `<img src="${escapeHtml(url)}" data-hd-zoom-url="${escapeHtml(url)}" data-hd-zoom-title="Przesłane zdjęcie Full HD" title="Kliknij, aby otworzyć w Full HD" class="hd-product-img w-full h-full object-contain bg-white cursor-zoom-in">`;
        }
        showToast("Przesłano zdjęcie produktu Full HD (do 1920 px)!");
      })
      .catch((err) => showToast(err instanceof Error ? err.message : "Błąd wysyłania zdjęcia", "error"));
  });

  document.getElementById("customLogoFile")?.addEventListener("change", (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    void compressAndUploadImage(file, 1024, "image/png")
      .then((url) =>
        apiJson<{ settings: StoreSettings }>("/api/admin/settings", {
          method: "PUT",
          body: JSON.stringify({ customLogoUrl: url }),
        }),
      )
      .then((res) => {
        state.settings = res.settings;
        renderBrandLogos();
        void renderViberCanvasPreview();
        showToast("Zaktualizowano logo sklepu Full HD!");
      })
      .catch((err) => showToast(err instanceof Error ? err.message : "Błąd aktualizacji logo", "error"));
  });

  // Viber import image upload + live watermark re-render + Ctrl+V clipboard paste
  document.getElementById("viberImpFile")?.addEventListener("change", (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    void fileToResizedDataUrl(file, 1920)
      .then((dataUrl) => {
        state.viberRawDataUrl = dataUrl;
        return renderViberCanvasPreview();
      })
      .catch((err) => showToast(err instanceof Error ? err.message : "Błąd odczytu zdjęcia", "error"));
  });

  for (const id of ["viberImpApplyLogo", "viberCfgLogoPos", "viberCfgLogoScale", "viberCfgLogoOpacity"]) {
    document.getElementById(id)?.addEventListener("change", () => {
      void renderViberCanvasPreview();
    });
    document.getElementById(id)?.addEventListener("input", () => {
      void renderViberCanvasPreview();
    });
  }

  // AI image search file input + drag-and-drop
  document.getElementById("imageSearchFile")?.addEventListener("change", (e) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    void handleImageSearchFile(file);
    input.value = "";
  });

  const dropzone = document.getElementById("imageSearchDropzone");
  if (dropzone) {
    dropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropzone.classList.add("border-amberbrand-500", "bg-amberbrand-50/60");
    });
    dropzone.addEventListener("dragleave", () => {
      dropzone.classList.remove("border-amberbrand-500", "bg-amberbrand-50/60");
    });
    dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropzone.classList.remove("border-amberbrand-500", "bg-amberbrand-50/60");
      const file = e.dataTransfer?.files?.[0];
      if (file && file.type.startsWith("image/")) {
        void handleImageSearchFile(file);
      }
    });
  }

  document.addEventListener("paste", (e) => {
    const imgSearchModal = document.getElementById("imageSearchModal");
    const isImageSearchOpen = Boolean(imgSearchModal && !imgSearchModal.classList.contains("hidden"));
    const tabViber = document.getElementById("adminTabViber");
    const isViberOpen = Boolean(tabViber && !tabViber.classList.contains("hidden"));
    if (!isImageSearchOpen && !isViberOpen) return;

    const items = e.clipboardData?.items;
    if (!items) return;
    for (const clipItem of Array.from(items)) {
      if (clipItem.type.startsWith("image/")) {
        const blob = clipItem.getAsFile();
        if (blob) {
          e.preventDefault();
          if (isImageSearchOpen) {
            void handleImageSearchFile(blob);
          } else {
            void fileToResizedDataUrl(blob, 1920)
              .then((dataUrl) => {
                state.viberRawDataUrl = dataUrl;
                showToast("Wklejono zdjęcie Full HD ze schowka — nałożono podgląd logo!");
                return renderViberCanvasPreview();
              })
              .catch((err) =>
                showToast(err instanceof Error ? err.message : "Błąd wklejania zdjęcia", "error"),
              );
          }
          break;
        }
      }
    }
  });

  document.getElementById("adminOrdersList")?.addEventListener("change", (e) => {
    const select = e.target as HTMLSelectElement;
    const orderId = select?.dataset?.orderStatus;
    if (!orderId) return;
    void apiJson(`/api/admin/orders/${encodeURIComponent(orderId)}`, {
      method: "PATCH",
      body: JSON.stringify({ status: select.value }),
    })
      .then(() => {
        const order = state.orders.find((o) => o.id === orderId);
        if (order) order.status = select.value;
        renderAdminOrders();
        showToast(`Zmieniono status zamówienia na: ${select.value}`);
      })
      .catch((err) => showToast(err instanceof Error ? err.message : "Błąd zmiany statusu", "error"));
  });

  document.getElementById("adminLoginForm")?.addEventListener("submit", (e) => {
    void handleAdminLogin(e as SubmitEvent);
  });
  document.getElementById("adminProductForm")?.addEventListener("submit", (e) => {
    void saveAdminProduct(e as SubmitEvent);
  });
  document.getElementById("adminSettingsForm")?.addEventListener("submit", (e) => {
    void saveAdminSettings(e as SubmitEvent);
  });
  document.getElementById("viberImportForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    void submitViberImport(false);
  });
  document.getElementById("viberConfigForm")?.addEventListener("submit", (e) => {
    void saveViberConfig(e as SubmitEvent);
  });

  // Admin panel open / logout buttons
  document.getElementById("adminStatusPill")?.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-action]");
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === "open-admin-panel") {
      void openAdminEntry();
    } else if (action === "logout-admin") {
      void logoutAdmin();
    }
  });
  document.querySelectorAll<HTMLElement>("[data-action='open-admin-panel']").forEach((el) => {
    el.addEventListener("click", () => void openAdminEntry());
  });
  document.querySelectorAll<HTMLElement>("[data-action='logout-admin']").forEach((el) => {
    el.addEventListener("click", () => void logoutAdmin());
  });

  // FB Post tab: reload bestseller list
  document.getElementById("refresh-fbpost")?.addEventListener("click", () => {
    renderBestsellerFbTab();
  });

  // FB Post tab: recompute hot-hit scores for today
  document.getElementById("update-hothit")?.addEventListener("click", async () => {
    const btn = document.getElementById("update-hothit");
    const originalText = btn?.textContent || "";
    if (btn) btn.textContent = "Đang cập nhật...";
    try {
      const res = await fetch("/api/admin/hothit/update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (res.ok) {
        const data = await res.json();
        showToast(`Đã cập nhật Hot Hit: ${data.computed || 0} sản phẩm`);
        renderBestsellerFbTab();
      } else {
        showToast("Không cập nhật được Hot Hit", "error");
      }
    } catch {
      showToast("Lỗi kết nối khi cập nhật Hot Hit", "error");
    } finally {
      if (btn) btn.textContent = originalText;
    }
  });
  bindHdLightboxInteractions();

  document.querySelectorAll<HTMLImageElement>("img.js-hero-img").forEach((img) => {
    const label = img.dataset.fallbackLabel || "Mix Hurt Wolka";
    img.addEventListener("error", () => applyImageFallback(img, label), { once: true });
  });
}


  // Browser back/forward support for pagination & pageSize
  window.addEventListener("popstate", () => {
    const params = new URLSearchParams(window.location.search);
    const pageParam = params.get("page")?.trim() || "";
    const parsed = parseInt(pageParam, 10);
    state.currentPage = Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;

    const rawPerPage = params.get("perPage")?.trim() || "";
    const psEl = document.getElementById("pageSizeSelect") as HTMLSelectElement | null;
    if (rawPerPage === "all") {
      state.pageSize = ALL_PAGE_SIZE;
      state.visibleCount = ALL_BATCH_SIZE;
      if (psEl) psEl.value = "all";
    } else {
      const perPageParam = parseInt(rawPerPage, 10);
      if (VALID_PAGE_SIZES.has(perPageParam)) {
        state.pageSize = perPageParam;
        if (psEl) psEl.value = String(perPageParam);
      }
      state.visibleCount = state.pageSize;
    }
    renderCategoryPills();
    renderCatalog();
  });

async function fetchStaticExtraProducts(): Promise<Product[]> {
  for (const url of ["/pimg/extra-products.json?v=dedup1", "/pimg/extra-products.json"]) {
    try {
      const r = await fetch(url);
      if (!r.ok) continue;
      const data = (await r.json()) as unknown;
      if (Array.isArray(data) && data.length > 0) {
        return data as Product[];
      }
    } catch {
      // Retry next candidate URL
    }
  }
  return [];
}

async function init() {
  loadCartStorage();
  renderBrandLogos();
  bindEvents();

  const [bootstrapRes, pimgManifest, extraProducts] = await Promise.all([
    apiJson<{
      products: Product[];
      hiddenIds?: string[];
      hiddenSkus?: string[];
      settings: StoreSettings;
      authenticated: boolean;
      degraded?: boolean;
    }>("/api/bootstrap").catch((err) => {
      console.error("Bootstrap error:", err);
      return null;
    }),
    fetch("/pimg/manifest.json?v=hd4")
      .then((r): Promise<Record<string, string>> => (r.ok ? r.json() : Promise.resolve({})))
      .catch((): Record<string, string> => ({})),
    fetchStaticExtraProducts(),
  ]);

  pimgManifestMap = pimgManifest || {};
  staticExtraProducts = extraProducts || [];
  const isAdmin = Boolean(bootstrapRes?.authenticated);

  state.products = mergeCatalogWithExtras(
    bootstrapRes?.products || [],
    bootstrapRes?.hiddenIds || [],
    bootstrapRes?.hiddenSkus || [],
    isAdmin,
  );

  if (bootstrapRes) {
    state.settings = { ...state.settings, ...(bootstrapRes.settings || {}) };
    state.isAdmin = Boolean(bootstrapRes.authenticated);
  } else if (state.products.length === 0) {
    showToast("Nie udało się połączyć z bazą produktów.", "error");
  }

  const params = new URLSearchParams(window.location.search);
  const urlCat = params.get("kategoria")?.trim() || "";
  const urlGroup = params.get("grupa")?.trim() || "";
  const urlSearch = params.get("szukaj")?.trim() || "";
  const urlProduct = params.get("produkt")?.trim() || "";
  const urlPage = params.get("page")?.trim() || "";
  const rawUrlPerPage = params.get("perPage")?.trim() || "";
  if (rawUrlPerPage === "all") {
    state.pageSize = ALL_PAGE_SIZE;
    state.visibleCount = ALL_BATCH_SIZE;
    const psEl = document.getElementById("pageSizeSelect") as HTMLSelectElement | null;
    if (psEl) psEl.value = "all";
  } else {
    const urlPerPage = parseInt(rawUrlPerPage, 10);
    if (VALID_PAGE_SIZES.has(urlPerPage)) {
      state.pageSize = urlPerPage;
      state.visibleCount = urlPerPage;
      const psEl = document.getElementById("pageSizeSelect") as HTMLSelectElement | null;
      if (psEl) psEl.value = String(urlPerPage);
    }
  }
  const parsedPage = parseInt(urlPage, 10);
  state.currentPage = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;

  if (urlCat && CATEGORY_LIST.some((c) => c.id === urlCat)) {
    state.category = urlCat;
  }
  if (urlGroup) {
    state.productGroup = urlGroup;
  }
  if (urlSearch) {
    state.search = urlSearch;
    const sd = document.getElementById("searchDesktop") as HTMLInputElement | null;
    const sm = document.getElementById("searchMobile") as HTMLInputElement | null;
    if (sd) sd.value = urlSearch;
    if (sm) sm.value = urlSearch;
  }

  syncCardQty();
  syncStaticI18nAndTaxLabels();
  renderBrandLogos();
  renderCategoryPills();
  renderCatalog();
  updateCartBadges();
  updateContactLinks();
  updateAdminUI();

  if (urlProduct) {
    openQuickView(urlProduct);
  } else if (urlCat || urlGroup || urlSearch) {
    document.getElementById("katalog")?.scrollIntoView({ behavior: "smooth" });
  }
}

function refreshLocalizedAndTaxViews() {
  syncStaticI18nAndTaxLabels();
  renderCategoryPills();
  renderBestseller();
  renderCatalog();
  updateCartBadges();
  const cartOverlay = document.getElementById("cartDrawerOverlay");
  if (cartOverlay && !cartOverlay.classList.contains("hidden")) {
    renderCartDrawer();
  }
  const qvModal = document.getElementById("quickViewModal");
  if (qvModal && !qvModal.classList.contains("hidden") && state.qvProductId) {
    openQuickView(state.qvProductId);
  }
}

window.addEventListener("mhw:taxchange", () => {
  refreshLocalizedAndTaxViews();
});

window.addEventListener("mhw:langchange", () => {
  refreshLocalizedAndTaxViews();
});

document.addEventListener("DOMContentLoaded", () => {
  void init();
});
