// worker/seoPlatform.ts — Edge-SSR Programmatic SEO, Hreflang Hubs,
// Dynamic Sitemap Index (5k/file + R2 image tags), IndexNow API, AI Search (llms.txt),
// Google Merchant Free Listings Feed, and Art. 305 PWP SEO Safety Filter.
//
// CORE INVARIANT: 100% KEEP ORIGINAL PRICE across all SSR HTML, JSON-LD, Feeds, and llms.txt.
// - Zero auto-discounts.
// - Zero auto-markups or platform fee adjustments.
// - Exact pack_price netto and brutto (+23% VAT = round2(pack_price * 1.23)).

import { Hono, type MiddlewareHandler } from "hono";
import { round2 } from "./ecosystem2027";
import { clampPageSize, decodeKeysetCursor, encodeKeysetCursor } from "./lib/d1-guard";

export const SITE_URL = "https://mixhurtwolka.shop";
export const VAT_RATE = 1.23;
export const SITEMAP_PAGE_SIZE = 5000;
export const DEFAULT_INDEXNOW_KEY = "8f4c2e91b7a64d30a512c8e90f7b3a41";

export const NAP = {
  name: "Mix Hurt Wolka — Hurtownia Wielobranżowa",
  shortName: "Mix Hurt Wolka",
  street: "ul. Nadrzeczna 16",
  postalCode: "05-552",
  city: "Wólka Kosowska",
  country: "Polska",
  countryCode: "PL",
  fullAddress: "ul. Nadrzeczna 16, 05-552 Wólka Kosowska, Polska",
  phone: "+48 880 659 992",
  phoneDigits: "48880659992",
  website: SITE_URL,
  whatsappUrl: "https://wa.me/48880659992",
  primaryGbpCategory: "Hurtownia (Wholesaler)",
  secondaryGbpCategories: [
    "Hurtownia sprzętu AGD",
    "Hurtownia zabawek",
    "Hurtownia odzieży",
    "Dostawca towarów",
  ],
} as const;

export const INDEXNOW_ENDPOINTS = [
  "https://api.indexnow.org/indexnow",
  "https://www.bing.com/indexnow",
  "https://yandex.com/indexnow",
  "https://search.seznam.cz/indexnow",
] as const;

export interface SeoCategoryDef {
  slug: string;
  aliases?: string[];
  d1Category: string;
  labelPl: string;
  googleCategory: string;
  descriptionPl: string;
  keywordsPl: string[];
  complianceBadge?: string;
}

export const SEO_CATEGORIES: SeoCategoryDef[] = [
  {
    slug: "agd",
    d1Category: "AGD",
    labelPl: "Małe AGD",
    googleCategory: "Home & Garden > Kitchen & Dining > Kitchen Appliances",
    descriptionPl:
      "Hurtownia małego AGD Wólka Kosowska: czajniki, blendery, miksery, sprzęt kuchenny i domowy w oryginalnych pakietach hurtowych. Dokumentacja CE/GPSR/RoHS, faktura VAT 23% i wysyłka 24h DPD/InPost.",
    keywordsPl: ["hurtownia małego AGD Wólka Kosowska", "AGD hurt online Polska", "sprzęt kuchenny hurtownia"],
    complianceBadge: "CE / GPSR / RoHS",
  },
  {
    slug: "zabawki",
    d1Category: "Zabawki",
    labelPl: "Zabawki",
    googleCategory: "Toys & Games",
    descriptionPl:
      "Hurtownia zabawek Wólka Kosowska EN 71: zabawki edukacyjne, antystresowe, prezenty i zestawy sezonowe na pakiety i pełne kartony. Certyfikacja CE/EN 71 i szybka wysyłka 24h po Polsce i UE.",
    keywordsPl: ["hurtownia zabawek Wólka Kosowska EN 71", "zabawki hurt online", "kartony zabawek Wólka"],
    complianceBadge: "CE / EN 71 / GPSR",
  },
  {
    slug: "odziez",
    d1Category: "Odzież",
    labelPl: "Odzież",
    googleCategory: "Apparel & Accessories > Clothing",
    descriptionPl:
      "Hurtownia odzieży Wólka Kosowska: kurtki, bluzy, dresy, sukienki i kolekcje damskie, męskie oraz dziecięce na pełne pakiety rozmiarowe i kartony bezpośrednio z importu.",
    keywordsPl: ["hurtownia odzieży Wólka Kosowska", "odzież hurt online Polska", "pakiety odzieżowe Wólka"],
  },
  {
    slug: "torebki",
    aliases: ["torebki-i-plecaki"],
    d1Category: "Torebki i Plecaki",
    labelPl: "Torebki i Plecaki",
    googleCategory: "Apparel & Accessories > Handbags, Wallets & Cases",
    descriptionPl:
      "Hurtownia torebek Wólka Kosowska: torebki damskie, listonoszki, shoppery, portfele i plecaki na pakiety hurtowe. Stałe dostawy z centrum przy ul. Nadrzecznej 16.",
    keywordsPl: ["hurtownia torebek Wólka Kosowska", "plecaki i portfele hurt", "galanteria hurtownia Polska"],
  },
  {
    slug: "obuwie",
    d1Category: "Obuwie",
    labelPl: "Obuwie",
    googleCategory: "Apparel & Accessories > Shoes",
    descriptionPl:
      "Hurtownia obuwia Wólka Kosowska: buty damskie, męskie, dziecięce, kapcie i obuwie sezonowe sprzedawane na pełne kartony i rozmiarówki w oryginalnych cenach hurtowych.",
    keywordsPl: ["hurtownia obuwia Wólka Kosowska", "buty hurt kartony", "obuwie sezonowe hurtownia"],
  },
  {
    slug: "pizamy",
    aliases: ["pizamy-i-bielizna"],
    d1Category: "Piżamy i Bielizna",
    labelPl: "Piżamy i Bielizna",
    googleCategory: "Apparel & Accessories > Clothing > Sleepwear & Loungewear",
    descriptionPl:
      "Hurtownia piżam i bielizny Wólka Kosowska: komplety bawełniane, piżamy damskie, męskie i dziecięce oraz bielizna dzienna na pakiety hurtowe z wysyłką 24h.",
    keywordsPl: ["hurtownia piżam Wólka Kosowska", "bielizna hurt online", "piżamy pakiety hurt"],
  },
  {
    slug: "skarpety",
    d1Category: "Skarpety",
    labelPl: "Skarpety",
    googleCategory: "Apparel & Accessories > Clothing > Underwear & Socks > Socks",
    descriptionPl:
      "Hurtownia skarpet Wólka Kosowska: skarpety damskie, męskie, stopki i modele termiczne sprzedawane na wielopaki hurtowe prosto z magazynu w Wólce Kosowskiej.",
    keywordsPl: ["hurtownia skarpet Wólka Kosowska", "skarpety hurt pakiety", "stopki hurtownia Polska"],
  },
  {
    slug: "akcesoria",
    d1Category: "Akcesoria",
    labelPl: "Akcesoria",
    googleCategory: "Apparel & Accessories > Clothing Accessories",
    descriptionPl:
      "Hurtownia akcesoriów Wólka Kosowska: czapki, szale, paski, okulary i dodatki sezonowe gotowe do szybkiej odsprzedaży w sklepach stacjonarnych i online.",
    keywordsPl: ["hurtownia akcesoriów Wólka Kosowska", "dodatki i czapki hurt", "akcesoria sezonowe hurtownia"],
  },
  {
    slug: "rekawiczki",
    d1Category: "Rękawiczki",
    labelPl: "Rękawiczki",
    googleCategory: "Apparel & Accessories > Clothing Accessories > Gloves & Mittens",
    descriptionPl:
      "Hurtownia rękawiczek Wólka Kosowska: rękawiczki zimowe, dotykowe, polarowe i dziecięce na pakiety hurtowe z natychmiastową wysyłką kurierską.",
    keywordsPl: ["hurtownia rękawiczek Wólka Kosowska", "rękawiczki zimowe hurt", "rękawiczki dotykowe hurtownia"],
  },
  {
    slug: "bizuteria",
    d1Category: "Biżuteria",
    labelPl: "Biżuteria",
    googleCategory: "Apparel & Accessories > Jewelry",
    descriptionPl:
      "Hurtownia biżuterii Wólka Kosowska: bransoletki, naszyjniki, kolczyki i zestawy upominkowe sprzedawane w oryginalnych cenach hurtowych netto/brutto.",
    keywordsPl: ["hurtownia biżuterii Wólka Kosowska", "biżuteria sztuczna hurt", "zestawy biżuterii hurtownia"],
  },
  {
    slug: "perfumy-kosmetyki",
    aliases: ["perfumy", "kosmetyki"],
    d1Category: "Perfumy, Kosmetyki i Zapachy",
    labelPl: "Perfumy, Kosmetyki i Zapachy",
    googleCategory: "Health & Beauty > Personal Care",
    descriptionPl:
      "Hurtownia kosmetyków i zapachów Wólka Kosowska: dyfuzory, mgiełki, akcesoria kosmetyczne i zestawy prezentowe w oryginalnych opakowaniach hurtowych.",
    keywordsPl: ["hurtownia kosmetyków Wólka Kosowska", "zapachy do domu hurt", "kosmetyki hurt Polska"],
  },
  {
    slug: "kolekcja-swiateczna",
    d1Category: "Kolekcja Świąteczna",
    labelPl: "Kolekcja Świąteczna",
    googleCategory: "Home & Garden > Decor > Seasonal & Holiday Decorations",
    descriptionPl:
      "Hurtownia dekoracji i kolekcji świątecznej Wólka Kosowska: ozdoby, lampki, tekstylia i artykuły sezonowe gotowe na szczyt sprzedaży.",
    keywordsPl: ["hurtownia ozdób świątecznych Wólka", "kolekcja świąteczna hurt", "dekoracje sezonowe hurtownia"],
  },
  {
    slug: "prezenty",
    d1Category: "Prezenty",
    labelPl: "Prezenty",
    googleCategory: "Arts & Entertainment > Party & Celebration > Gift Giving",
    descriptionPl:
      "Hurtownia prezentów i zestawów upominkowych Wólka Kosowska: gotowe komplety sezonowe i upominki dla sklepów detalicznych oraz sprzedaży live.",
    keywordsPl: ["hurtownia prezentów Wólka Kosowska", "zestawy prezentowe hurt", "upominki hurtownia Polska"],
  },
  {
    slug: "palety",
    aliases: ["palety-i-kartony"],
    d1Category: "Palety i Kartony",
    labelPl: "Palety Mix i Kartony",
    googleCategory: "Business & Industrial",
    descriptionPl:
      "Pakiety i palety mix hurtownia Polska: konsolidacja palet i pełnych kartonów z Wólki Kosowskiej (ul. Nadrzeczna 16), wysyłka 24h PL/UE z opcją ubezpieczenia Cargo.",
    keywordsPl: ["pakiety i palety mix hurtownia Polska", "palety mix Wólka Kosowska", "konsolidacja paczek Wólka Kosowska"],
  },
];

export function findCategoryBySlug(slug: string): SeoCategoryDef | undefined {
  const s = (slug || "").trim().toLowerCase();
  return SEO_CATEGORIES.find((c) => c.slug === s || c.aliases?.includes(s));
}

export function findCategoryByD1Name(name: string): SeoCategoryDef | undefined {
  const n = (name || "").trim().toLowerCase();
  return SEO_CATEGORIES.find((c) => c.d1Category.toLowerCase() === n);
}

export interface CrossBorderHubDef {
  lang: "pl" | "de" | "cs" | "uk" | "vi";
  hreflang: string;
  path: string;
  title: string;
  metaDescription: string;
  h1: string;
  intro: string;
  keywords: string[];
  faq: Array<{ q: string; a: string }>;
  ctaLabel: string;
}

export const CROSS_BORDER_HUBS: CrossBorderHubDef[] = [
  {
    lang: "pl",
    hreflang: "pl",
    path: "/pl/hurtownia-wolka-kosowska",
    title: "Hurtownia Wólka Kosowska Online — Mix Hurt Wolka (ul. Nadrzeczna 16)",
    metaDescription:
      "Mix Hurt Wolka to internetowa hurtownia wielobranżowa w Wólce Kosowskiej (ul. Nadrzeczna 16). Małe AGD (CE/GPSR), zabawki (EN 71), torebki, odzież, obuwie i palety mix. Wysyłka 24h DPD/InPost/COD.",
    h1: "Hurtownia Wólka Kosowska Online — Mix Hurt Wolka",
    intro:
      "Mix Hurt Wolka to internetowa hurtownia wielobranżowa w Wólce Kosowskiej (ul. Nadrzeczna 16). Oferujemy bezpośredni import i sprzedaż hurtową na pakiety, pełne kartony oraz palety mix: małe AGD (CE/GPSR), zabawki (EN 71), torebki, odzież, obuwie oraz kolekcje sezonowe. Szybka wycena ze zdjęcia AI Foto, faktura VAT 23% i wysyłka w 24h kurierem DPD, InPost oraz za pobraniem (COD) w całej Polsce i UE.",
    keywords: [
      "hurtownia Wólka Kosowska online",
      "hurtownia wielobranżowa Wólka Kosowska",
      "zakupy hurtowe Wólka Kosowska bez wychodzenia z domu",
      "konsolidacja paczek Wólka Kosowska",
      "hurtownia małego AGD Wólka Kosowska",
      "hurtownia zabawek Wólka Kosowska EN 71",
      "hurtownia torebek Wólka Kosowska",
      "pakiety i palety mix hurtownia Polska",
    ],
    faq: [
      {
        q: "Czy ceny w Mix Hurt Wolka są oryginalnymi cenami hurtowymi?",
        a: "Tak. Zachowujemy 100% oryginalnych cen hurtowych netto/brutto (+23% VAT) bez automatycznych narzutów i bez ukrytych rabatów.",
      },
      {
        q: "Jak szybko realizowana jest wysyłka z Wólki Kosowskiej?",
        a: "Zamówienia potwierdzone wysyłamy w 24 godziny kurierem DPD, InPost oraz za pobraniem (COD) w całej Polsce i UE.",
      },
    ],
    ctaLabel: "Przejdź do pełnego katalogu hurtowego",
  },
  {
    lang: "de",
    hreflang: "de",
    path: "/de/grosshandel-polen-wolka-kosowska",
    title: "Großhandel Polen Wólka Kosowska — Mix Hurt Wolka B2B",
    metaDescription:
      "Mix Hurt Wolka — B2B Großhandel aus Wólka Kosowska (Polen). Direktimport von Kleingeräten (CE/GPSR), Spielwaren (EN 71), Taschen, Bekleidung und Mix-Paletten. Schneller 24h EU-Versand.",
    h1: "B2B Großhandel Polen — Wólka Kosowska (Mix Hurt Wolka)",
    intro:
      "Mix Hurt Wolka — B2B Großhandel aus Wólka Kosowska (Polen). Direktimport von Kleingeräten (CE/GPSR), Spielwaren (EN 71), Taschen, Bekleidung und Mix-Paletten. Schneller 24h EU-Versand mit Cargo-Versicherung und KI-Foto-Preisanfrage auf mixhurtwolka.shop.",
    keywords: [
      "Großhandel Wólka Kosowska Polen",
      "Polnischer Großhandel online bestellen",
      "B2B Großhandel Kleingeräte CE GPSR",
      "Spielwaren Großhandel EN 71 Polen",
    ],
    faq: [
      {
        q: "Liefern Sie aus Wólka Kosowska nach Deutschland und Österreich?",
        a: "Ja, 24h EU-Versand per DPD/InPost/Spedition mit optionaler Cargo-Open-Cover-Versicherung über dem CMR-Limit (45,95 PLN/kg).",
      },
      {
        q: "Wie funktionieren die B2B-Preise?",
        a: "100% Original-Großhandelspreise netto/brutto (+23% VAT) direkt aus dem Lager in ul. Nadrzeczna 16, ohne automatische Aufschläge.",
      },
    ],
    ctaLabel: "Zum B2B-Katalog (mixhurtwolka.shop)",
  },
  {
    lang: "cs",
    hreflang: "cs",
    path: "/cs/velkoobchod-polsko-wolka-kosowska",
    title: "Velkoobchod Polsko Wólka Kosowska — Mix Hurt Wolka B2B",
    metaDescription:
      "Velkoobchod Wólka Kosowska Polsko — malé AGD (CE/GPSR), hračky (EN 71), kabelky, oblečení, obuv a mix palety. Expedice do 24h po EU.",
    h1: "Velkoobchod Polsko — Wólka Kosowska (Mix Hurt Wolka)",
    intro:
      "Velkoobchod Wólka Kosowska Polsko (AGD, hračky, oblečení, mix palety, expedice do 24h po EU). Přímý dovoz, originální velkoobchodní ceny netto/brutto bez přirážek, faktura VAT 23% a rychlé poptávky přes AI Foto nebo WhatsApp +48 880 659 992.",
    keywords: [
      "velkoobchod Wólka Kosowska Polsko",
      "polský velkoobchod online",
      "mix palety Polsko velkoobchod",
      "velkoobchod hraček EN 71 Polsko",
    ],
    faq: [
      {
        q: "Posíláte balíky a palety do České republiky?",
        a: "Ano, zajišťujeme expedici do 24 hodin přes kurýrní dopravce do celé ČR i EU včetně volitelného pojištění Cargo.",
      },
    ],
    ctaLabel: "Otevřít velkoobchodní katalog",
  },
  {
    lang: "uk",
    hreflang: "uk",
    path: "/uk/opt-vulka-kosovska",
    title: "Опт Вулька Косовська (Польща) — Mix Hurt Wolka B2B",
    metaDescription:
      "Оптовий склад Вулька Косовська (Польща) — дрібна побутова техніка, іграшки EN 71, сумки, одяг та послуги викупу і консолідації товарів з доставкою 24 год.",
    h1: "Оптовий склад Вулька Косовська (Польща) — Mix Hurt Wolka",
    intro:
      "Оптовий склад Вулька Косовська (Польща) — дрібна побутова техніка (CE/GPSR), іграшки (EN 71), сумки, одяг, взуття та послуги викупу і консолідації товарів з доставкою 24 год. 100% оригінальні оптові ціни з павільйонів, окремі прозорі комісії за викуп/пакування.",
    keywords: [
      "опт Вулька Косовська з доставкою",
      "оптовий склад Вулька Косовська Польща",
      "консолідація посилок Вулька Косовська",
      "викуп товарів Вулька Косовська",
    ],
    faq: [
      {
        q: "Як працює викуп та консолідація замовлень у Вульці Косовській?",
        a: "Зберігаємо оригінальні ціни накладних з павільйону без націнки та окремо вказуємо сервісний збір за викуп і пакування.",
      },
    ],
    ctaLabel: "Відкрити оптовий каталог",
  },
  {
    lang: "vi",
    hreflang: "vi",
    path: "/vi/cho-si-wolka-kosowska-gom-hang",
    title: "Chợ Sỉ Wólka Kosowska Ba Lan & Gom Hàng Hộ — Mix Hurt Wolka",
    metaDescription:
      "Tổng kho sỉ Wólka Kosowska (ul. Nadrzeczna 16): gom hàng sỉ hộ, đối soát hóa đơn OCR, AGD (CE/GPSR), đồ chơi (EN 71), túi ví, quần áo, giày dép. Giữ nguyên giá gốc sạp.",
    h1: "Chợ Sỉ Wólka Kosowska Ba Lan & Dịch Vụ Gom Hàng Hộ (M1)",
    intro:
      "Gom hàng sỉ Wólka Kosowska Ba Lan trực tiếp từ tổng kho ul. Nadrzeczna 16. Giữ nguyên 100% đơn giá gốc hóa đơn sạp (không markup ẩn), tách riêng phí dịch vụ gom hàng và đóng kiện. Hỗ trợ báo giá nhanh qua WhatsApp +48 880 659 992, bảo hiểm Cargo khi vượt trần CMR 45,95 PLN/kg và giao nhanh 24h toàn Ba Lan & EU.",
    keywords: [
      "gom hàng sỉ Wólka Kosowska Ba Lan",
      "chợ sỉ Wólka Kosowska online",
      "tổng kho sỉ Ba Lan",
      "konsolidacja paczek Wólka Kosowska",
    ],
    faq: [
      {
        q: "Nguyên tắc giá gốc hoạt động như thế nào?",
        a: "Mọi đơn giá sạp, pakiet/karton và hóa đơn OCR đều giữ nguyên 100% giá gốc (netto/brutto +23% VAT). Phí gom hàng/đóng kiện được tách dòng riêng.",
      },
    ],
    ctaLabel: "Xem toàn bộ danh mục sỉ (mixhurtwolka.shop)",
  },
];

// ============================================================================
// 1. Art. 305 PWP SEO Safety Filter & Slug Helpers
// ============================================================================

const ART305_SEO_BANNED_RE =
  /\b(?:dupe|1\s*:\s*1|replika|replica|podróbka|podrobka|fake|mirror\s*quality|aaa\+|aa\+|a\+\+|premium\s*fake|klon|inspired\s*by|mystery\s*box|louis\s*vuitton|gucci|chanel|dior|prada|hermes|hermès|balenciaga|burberry|fendi|versace|nike|adidas|puma|jordan|yeezy|monogram|disney|mickey|minnie|pokemon|pokémon|pikachu|sanrio|hello\s*kitty|kuromi|lego|marvel|spider-?man|barbie|harry\s*potter|naruto|paw\s*patrol|psi\s*patrol)\b/i;

export function isSeoSafeText(text: string): boolean {
  return !ART305_SEO_BANNED_RE.test(text || "");
}

export function extractSeoFlaggedTerm(text: string): string | null {
  const m = (text || "").match(ART305_SEO_BANNED_RE);
  return m ? m[0] : null;
}

const PL_CHAR_MAP: Record<string, string> = {
  ą: "a",
  ć: "c",
  ę: "e",
  ł: "l",
  ń: "n",
  ó: "o",
  ś: "s",
  ź: "z",
  ż: "z",
  ä: "a",
  ö: "o",
  ü: "u",
  ß: "ss",
  č: "c",
  ě: "e",
  ř: "r",
  š: "s",
  ů: "u",
  ž: "z",
  đ: "d",
};

export function sanitizeSeoSlug(input: string): string {
  const lowered = String(input || "")
    .toLowerCase()
    .replace(/[ąćęłńóśźżäöüßčěřšůžđ]/g, (ch) => PL_CHAR_MAP[ch] || ch)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  return lowered
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72) || "produkt";
}

export function buildCanonicalProductPath(name: string, sku: string): string {
  const cleanName = sanitizeSeoSlug(name);
  const cleanSku = String(sku || "")
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, "")
    .toUpperCase();
  return `/produkt/${cleanName}-${cleanSku}`;
}

export function buildCanonicalProductUrl(name: string, sku: string): string {
  return `${SITE_URL}${buildCanonicalProductPath(name, sku)}`;
}

export function extractSkuCandidateFromParam(param: string): string {
  const raw = decodeURIComponent(param || "").trim();
  const hwMatch = raw.match(/(?:^|-)((?:[A-Za-z]{2,5}[-_][A-Za-z0-9]{3,16})|[A-Za-z0-9]{4,20})$/);
  if (hwMatch) return hwMatch[1];
  const parts = raw.split("-");
  return parts[parts.length - 1] || raw;
}

export function toAbsoluteImageUrl(imageUrl?: string | null): string {
  const raw = String(imageUrl || "").trim();
  if (!raw) return `${SITE_URL}/og-image.png`;
  if (/^https?:\/\//i.test(raw)) return raw;
  return `${SITE_URL}${raw.startsWith("/") ? "" : "/"}${raw}`;
}

export function calcBruttoPln(nettoPln: number): number {
  return round2(Math.max(0, Number(nettoPln) || 0) * VAT_RATE);
}

function escHtml(s: unknown): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escXml(s: unknown): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function safeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

function availabilitySchema(stock: string): { schema: string; merchant: string; labelPl: string } {
  const s = (stock || "").toLowerCase();
  if (/wyprzed|brak|niedost/.test(s)) {
    return { schema: "https://schema.org/OutOfStock", merchant: "out_of_stock", labelPl: "Wyprzedany" };
  }
  if (/ostatni|limited/.test(s)) {
    return { schema: "https://schema.org/LimitedAvailability", merchant: "limited_availability", labelPl: "Ostatnie sztuki" };
  }
  return { schema: "https://schema.org/InStock", merchant: "in_stock", labelPl: "Dostępny" };
}

function formatLastmod(ts?: number | null): string {
  if (!ts || !Number.isFinite(ts) || ts <= 0) return new Date().toISOString().slice(0, 10);
  return new Date(ts).toISOString().slice(0, 10);
}

// ============================================================================
// 2. Shared Edge-SSR HTML Shell (Zero inline JS — 100% CSP safe)
// ============================================================================

function renderHreflangLinks(): string {
  const links = CROSS_BORDER_HUBS.map(
    (h) => `  <link rel="alternate" hreflang="${escHtml(h.hreflang)}" href="${SITE_URL}${escHtml(h.path)}" />`,
  );
  links.push(`  <link rel="alternate" hreflang="x-default" href="${SITE_URL}/pl/hurtownia-wolka-kosowska" />`);
  return links.join("\n");
}

function renderSsrPage(opts: {
  lang?: string;
  title: string;
  description: string;
  canonicalUrl: string;
  ogImage?: string;
  robots?: string;
  extraHead?: string;
  jsonLd: unknown[];
  bodyHtml: string;
}): string {
  const ldTags = opts.jsonLd
    .map((obj) => `<script type="application/ld+json">${safeJsonLd(obj)}</script>`)
    .join("\n  ");
  const navLinks = SEO_CATEGORIES.slice(0, 8)
    .map((cat) => `<a href="/hurtownia/${escHtml(cat.slug)}">${escHtml(cat.labelPl)}</a>`)
    .join("");
  const hubLinks = CROSS_BORDER_HUBS.map(
    (h) => `<a href="${escHtml(h.path)}">${h.lang.toUpperCase()}</a>`,
  ).join("");

  return `<!DOCTYPE html>
<html lang="${escHtml(opts.lang || "pl")}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escHtml(opts.title)}</title>
  <meta name="description" content="${escHtml(opts.description)}" />
  <meta name="robots" content="${escHtml(opts.robots || "index, follow, max-image-preview:large")}" />
  <link rel="canonical" href="${escHtml(opts.canonicalUrl)}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="${escHtml(NAP.shortName)}" />
  <meta property="og:title" content="${escHtml(opts.title)}" />
  <meta property="og:description" content="${escHtml(opts.description)}" />
  <meta property="og:url" content="${escHtml(opts.canonicalUrl)}" />
  <meta property="og:image" content="${escHtml(opts.ogImage || `${SITE_URL}/og-image.png`)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escHtml(opts.title)}" />
  <meta name="twitter:description" content="${escHtml(opts.description)}" />
${opts.extraHead || ""}
  ${ldTags}
  <style>
    :root{color-scheme:dark light;--bg:#0b1120;--card:#111a2e;--border:#24324f;--text:#f1f5f9;--muted:#94a3b8;--accent:#f59e0b;--accent2:#38bdf8}
    *{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:var(--bg);color:var(--text);line-height:1.55}
    a{color:var(--accent2);text-decoration:none}a:hover{text-decoration:underline}
    .wrap{max-width:1200px;margin:0 auto;padding:16px}
    header{background:#0f172a;border-bottom:1px solid var(--border);position:sticky;top:0;z-index:10}
    .topbar{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between}
    .brand{font-weight:900;font-size:1.1rem;color:#fff}.brand span{color:var(--accent)}
    nav.cats{display:flex;flex-wrap:wrap;gap:10px;font-size:.85rem}
    nav.hubs{display:flex;gap:8px;font-size:.8rem;font-weight:700}
    h1{font-size:clamp(1.5rem,3vw,2.2rem);margin:10px 0 8px;color:#fff}
    .lead{color:var(--muted);max-width:860px;margin:0 0 18px}
    .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:14px}
    .card{background:var(--card);border:1px solid var(--border);border-radius:14px;padding:12px;display:flex;flex-direction:column;gap:8px}
    .thumb{width:100%;aspect-ratio:1/1;object-fit:contain;background:#fff;border-radius:10px;padding:6px}
    .price{font-weight:800;color:var(--accent);font-size:1rem}
    .meta{font-size:.8rem;color:var(--muted)}
    .badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:.75rem;font-weight:700;background:#1e293b;color:#a3e635;border:1px solid #365314}
    .btn{display:inline-block;padding:10px 16px;border-radius:10px;font-weight:800;font-size:.9rem;background:var(--accent);color:#0b1120;border:none}
    .btn-alt{background:#1e293b;color:#fff;border:1px solid var(--border)}
    .detail{display:grid;grid-template-columns:minmax(260px,420px) 1fr;gap:24px;background:var(--card);border:1px solid var(--border);border-radius:18px;padding:20px}
    @media(max-width:760px){.detail{grid-template-columns:1fr}}
    .pager{display:flex;flex-wrap:wrap;gap:8px;margin-top:20px;align-items:center}
    .box{background:var(--card);border:1px solid var(--border);border-radius:14px;padding:16px;margin-top:16px}
    footer{border-top:1px solid var(--border);margin-top:32px;padding:20px 0;color:var(--muted);font-size:.85rem}
  </style>
</head>
<body>
  <header>
    <div class="wrap topbar">
      <a class="brand" href="/">MIX <span>HURT</span> WOLKA</a>
      <nav class="cats">${navLinks}</nav>
      <nav class="hubs">${hubLinks}</nav>
    </div>
  </header>
  <main class="wrap">
    ${opts.bodyHtml}
  </main>
  <footer>
    <div class="wrap">
      <strong>${escHtml(NAP.name)}</strong> • ${escHtml(NAP.fullAddress)} • Tel/WhatsApp: <a href="${escHtml(NAP.whatsappUrl)}">${escHtml(NAP.phone)}</a> • <a href="/sitemap.xml">Sitemap</a> • <a href="/llms.txt">llms.txt</a> • <a href="/feeds/google-merchant.xml">Google Merchant Feed</a>
    </div>
  </footer>
</body>
</html>`;
}

// ============================================================================
// 3. XML Sitemap Index, Shards, Google Merchant RSS 2.0 & llms.txt Builders
// ============================================================================

export function buildSitemapIndexXml(productCount: number, lastmod = new Date().toISOString().slice(0, 10)): string {
  const chunks = Math.max(1, Math.ceil(Math.max(0, productCount) / SITEMAP_PAGE_SIZE));
  const entries = [
    `  <sitemap><loc>${SITE_URL}/sitemaps/static-hubs.xml</loc><lastmod>${lastmod}</lastmod></sitemap>`,
    `  <sitemap><loc>${SITE_URL}/sitemaps/categories.xml</loc><lastmod>${lastmod}</lastmod></sitemap>`,
  ];
  for (let i = 1; i <= chunks; i++) {
    entries.push(`  <sitemap><loc>${SITE_URL}/sitemaps/products-${i}.xml</loc><lastmod>${lastmod}</lastmod></sitemap>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join("\n")}\n</sitemapindex>\n`;
}

export function buildStaticHubsSitemapXml(lastmod = new Date().toISOString().slice(0, 10)): string {
  const urls = [
    `  <url><loc>${SITE_URL}/</loc><lastmod>${lastmod}</lastmod><changefreq>daily</changefreq><priority>1.0</priority></url>`,
    ...CROSS_BORDER_HUBS.map(
      (h) => `  <url><loc>${SITE_URL}${escXml(h.path)}</loc><lastmod>${lastmod}</lastmod><changefreq>weekly</changefreq><priority>0.9</priority></url>`,
    ),
    `  <url><loc>${SITE_URL}/llms.txt</loc><lastmod>${lastmod}</lastmod><changefreq>daily</changefreq><priority>0.5</priority></url>`,
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}

export function buildCategoriesSitemapXml(lastmod = new Date().toISOString().slice(0, 10)): string {
  const urls = SEO_CATEGORIES.map(
    (cat) => `  <url><loc>${SITE_URL}/hurtownia/${escXml(cat.slug)}</loc><lastmod>${lastmod}</lastmod><changefreq>daily</changefreq><priority>0.85</priority></url>`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}

export interface SeoProductRow {
  id: string;
  sku: string;
  category: string;
  name: string;
  pack_size: number;
  pack_price: number;
  stock: string;
  image_url: string;
  description: string;
  updated_at?: number;
  created_at?: number;
}

export function buildProductsSitemapXml(rows: SeoProductRow[]): string {
  const urls: string[] = [];
  for (const r of rows) {
    if (!r.sku || !r.name) continue;
    if (!isSeoSafeText(`${r.name} ${r.sku}`)) continue;
    const loc = buildCanonicalProductUrl(r.name, r.sku);
    const lastmod = formatLastmod(r.updated_at || r.created_at);
    const imgLoc = toAbsoluteImageUrl(r.image_url);
    urls.push(
      `  <url>\n    <loc>${escXml(loc)}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.7</priority>\n    <image:image><image:loc>${escXml(imgLoc)}</image:loc><image:title>${escXml(r.name.slice(0, 120))}</image:title></image:image>\n  </url>`,
    );
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${urls.join("\n")}\n</urlset>\n`;
}

export function buildGoogleMerchantFeedXml(rows: SeoProductRow[]): string {
  const items: string[] = [];
  for (const r of rows) {
    if (!r.sku || !r.name || Number(r.pack_price) <= 0) continue;
    if (!isSeoSafeText(`${r.name} ${r.description || ""} ${r.sku}`)) continue;
    const brutto = calcBruttoPln(Number(r.pack_price));
    const packSize = Math.max(1, Math.floor(Number(r.pack_size) || 1));
    const cat = findCategoryByD1Name(r.category);
    const avail = availabilitySchema(r.stock);
    const link = buildCanonicalProductUrl(r.name, r.sku);
    const img = toAbsoluteImageUrl(r.image_url);
    const desc = (r.description || `${r.name} — pakiet ${packSize} szt. Hurtownia Mix Hurt Wolka, ul. Nadrzeczna 16, Wólka Kosowska.`).slice(0, 4500);
    items.push(
      `    <item>\n` +
        `      <g:id>${escXml(r.sku)}</g:id>\n` +
        `      <g:title>${escXml(r.name.slice(0, 150))}</g:title>\n` +
        `      <g:description>${escXml(desc)}</g:description>\n` +
        `      <g:link>${escXml(link)}</g:link>\n` +
        `      <g:image_link>${escXml(img)}</g:image_link>\n` +
        `      <g:availability>${avail.merchant}</g:availability>\n` +
        `      <g:price>${brutto.toFixed(2)} PLN</g:price>\n` +
        `      <g:unit_pricing_measure>${packSize} ct</g:unit_pricing_measure>\n` +
        `      <g:unit_pricing_base_measure>1 ct</g:unit_pricing_base_measure>\n` +
        `      <g:brand>${escXml(NAP.shortName)}</g:brand>\n` +
        `      <g:condition>new</g:condition>\n` +
        `      <g:identifier_exists>no</g:identifier_exists>\n` +
        `      <g:google_product_category>${escXml(cat?.googleCategory || "Business & Industrial")}</g:google_product_category>\n` +
        `    </item>`,
    );
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">\n  <channel>\n    <title>${escXml(NAP.name)}</title>\n    <link>${SITE_URL}</link>\n    <description>${escXml(CROSS_BORDER_HUBS[0].intro)}</description>\n${items.join("\n")}\n  </channel>\n</rss>\n`;
}

export function buildLlmsTxt(
  categoryCounts: Record<string, number>,
  topProducts: SeoProductRow[],
  full = false,
): string {
  const safeTop = topProducts.filter((p) => isSeoSafeText(`${p.name} ${p.sku}`)).slice(0, full ? 80 : 20);
  const lines: string[] = [
    `# ${NAP.name}`,
    `> ${CROSS_BORDER_HUBS[0].intro}`,
    ``,
    `## NAP (Name - Address - Phone)`,
    `- Name: ${NAP.name}`,
    `- Address: ${NAP.fullAddress}`,
    `- Phone / WhatsApp: ${NAP.phone}`,
    `- Website: ${SITE_URL}`,
    `- Primary Category: ${NAP.primaryGbpCategory}`,
    `- Secondary Categories: ${NAP.secondaryGbpCategories.join(", ")}`,
    ``,
    `## Pricing Policy (Immutable)`,
    `- 100% original wholesale prices (no auto-markup, no auto-discounts, exact netto and brutto +23% VAT).`,
    `- M1 sourcing/consolidation service fees (5% GMV or 80 PLN + 3% + 60 PLN packing) are itemized separately from original stall invoice prices.`,
    ``,
    `## Cross-Border Hubs (Hreflang)`,
    ...CROSS_BORDER_HUBS.map((h) => `- [${h.lang.toUpperCase()}] ${h.h1}: ${SITE_URL}${h.path}`),
    ``,
    `## Wholesale Categories (14)`,
    ...SEO_CATEGORIES.map((c) => {
      const cnt = categoryCounts[c.d1Category] ?? 0;
      return `- [${c.labelPl} (${cnt} SKU)](${SITE_URL}/hurtownia/${c.slug}): ${c.descriptionPl}`;
    }),
    ``,
    `## Key Feeds & Sitemaps`,
    `- Sitemap Index: ${SITE_URL}/sitemap.xml`,
    `- Google Merchant Free Listings (brutto PLN): ${SITE_URL}/feeds/google-merchant.xml`,
    `- Sellasist XML Feed (original netto): ${SITE_URL}/feeds/sellasist.xml`,
    `- Merkandi XML Feed: ${SITE_URL}/feeds/merkandi.xml`,
    ``,
    `## Top Wholesale SKUs`,
    ...safeTop.map((p) => {
      const netto = round2(Number(p.pack_price) || 0).toFixed(2);
      const brutto = calcBruttoPln(Number(p.pack_price) || 0).toFixed(2);
      return `- [${p.name} (${p.sku})](${buildCanonicalProductUrl(p.name, p.sku)}) — ${netto} PLN netto / ${brutto} PLN brutto (${Math.max(1, p.pack_size || 1)} szt./pakiet)`;
    }),
  ];

  if (full) {
    lines.push(
      ``,
      `## Multilingual Descriptions`,
      ...CROSS_BORDER_HUBS.map((h) => `### ${h.lang.toUpperCase()} — ${h.h1}\n${h.intro}`),
      ``,
      `## High-Intent Wholesale Keywords`,
      ...CROSS_BORDER_HUBS.flatMap((h) => h.keywords.map((k) => `- ${k}`)),
    );
  }

  return `${lines.join("\n")}\n`;
}

export function buildRobotsTxt(): string {
  return [
    "User-agent: *",
    "Allow: /",
    "Disallow: /api/",
    "Disallow: /command-center",
    "Disallow: /command-center/",
    "Disallow: /command-center.html",
    "",
    "User-agent: GPTBot",
    "Allow: /",
    "",
    "User-agent: OAI-SearchBot",
    "Allow: /",
    "",
    "User-agent: PerplexityBot",
    "Allow: /",
    "",
    "User-agent: ClaudeBot",
    "Allow: /",
    "",
    "User-agent: Google-Extended",
    "Allow: /",
    "",
    "User-agent: Bingbot",
    "Allow: /",
    "",
    `Sitemap: ${SITE_URL}/sitemap.xml`,
    "",
  ].join("\n");
}

// ============================================================================
// 4. IndexNow State & Dispatcher (Bing, Yandex, Seznam, api.indexnow.org)
// ============================================================================

export interface SeoEnv extends Env {
  INDEXNOW_KEY?: string;
}

export async function getActiveIndexNowKey(env: SeoEnv): Promise<string> {
  const fromEnv = (env.INDEXNOW_KEY || "").trim();
  if (/^[a-f0-9]{16,64}$/i.test(fromEnv)) return fromEnv;
  try {
    const row = await env.DB.prepare(
      "SELECT indexnow_key FROM seo_indexnow_state WHERE id = 'default'",
    ).first<{ indexnow_key: string }>();
    if (row?.indexnow_key && /^[a-f0-9]{16,64}$/i.test(row.indexnow_key)) return row.indexnow_key;
  } catch {
    // Table not migrated yet
  }
  return DEFAULT_INDEXNOW_KEY;
}

export async function pingIndexNow(
  env: SeoEnv,
  urls: string[],
  triggerSource: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{
  ok: boolean;
  key: string;
  urlCount: number;
  results: Array<{ endpoint: string; status: number | null; ok: boolean; error: string }>;
}> {
  const key = await getActiveIndexNowKey(env);
  const cleanUrls = Array.from(
    new Set(
      urls
        .map((u) => String(u || "").trim())
        .filter((u) => u.startsWith(SITE_URL) || u.startsWith("/"))
        .map((u) => (u.startsWith("/") ? `${SITE_URL}${u}` : u)),
    ),
  ).slice(0, 10000);

  if (!cleanUrls.length) {
    return { ok: false, key, urlCount: 0, results: [] };
  }

  const body = JSON.stringify({
    host: "mixhurtwolka.shop",
    key,
    keyLocation: `${SITE_URL}/${key}.txt`,
    urlList: cleanUrls,
  });

  const results = await Promise.all(
    INDEXNOW_ENDPOINTS.map(async (endpoint) => {
      try {
        const res = await fetchImpl(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json; charset=utf-8" },
          body,
        });
        const ok = res.status >= 200 && res.status < 300;
        return { endpoint, status: res.status, ok, error: ok ? "" : `HTTP_${res.status}` };
      } catch (err) {
        return {
          endpoint,
          status: null,
          ok: false,
          error: err instanceof Error ? err.message.slice(0, 120) : "network_error",
        };
      }
    }),
  );

  const anyOk = results.some((r) => r.ok);
  const firstStatus = results.find((r) => r.status !== null)?.status ?? null;
  const now = Date.now();
  const id = `inx_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

  try {
    await env.DB.prepare(
      `INSERT INTO seo_indexnow_logs
       (id, key_hint, url_count, endpoints_json, sample_urls_json, http_status, ok, trigger_source, error, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        id,
        `${key.slice(0, 6)}…${key.slice(-4)}`,
        cleanUrls.length,
        JSON.stringify(results),
        JSON.stringify(cleanUrls.slice(0, 10)),
        firstStatus,
        anyOk ? 1 : 0,
        triggerSource.slice(0, 40),
        results.filter((r) => !r.ok).map((r) => `${r.endpoint}:${r.error}`).join("; ").slice(0, 300),
        now,
      )
      .run();

    await env.DB.prepare(
      `INSERT INTO seo_indexnow_state (id, indexnow_key, last_ping_at, last_status, last_url_count, total_urls_pinged, updated_at)
       VALUES ('default', ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         last_ping_at = excluded.last_ping_at,
         last_status = excluded.last_status,
         last_url_count = excluded.last_url_count,
         total_urls_pinged = seo_indexnow_state.total_urls_pinged + excluded.last_url_count,
         updated_at = excluded.updated_at`,
    )
      .bind(key, now, anyOk ? `ok (${firstStatus})` : `error (${firstStatus ?? "net"})`, cleanUrls.length, cleanUrls.length, now)
      .run();
  } catch {
    // Non-fatal if migration hasn't run in isolated test
  }

  return { ok: anyOk, key, urlCount: cleanUrls.length, results };
}

export async function collectLatestSeoUrls(db: D1Database, limit = 100): Promise<string[]> {
  const base = [
    `${SITE_URL}/`,
    ...CROSS_BORDER_HUBS.map((h) => `${SITE_URL}${h.path}`),
    ...SEO_CATEGORIES.map((c) => `${SITE_URL}/hurtownia/${c.slug}`),
  ];
  try {
    const res = await db
      .prepare(
        `SELECT sku, name FROM products
         WHERE is_published = 1 AND pack_price > 0
         ORDER BY created_at DESC, updated_at DESC LIMIT ?`,
      )
      .bind(Math.min(500, Math.max(1, limit)))
      .all<{ sku: string; name: string }>();
    for (const r of res.results || []) {
      if (isSeoSafeText(`${r.name} ${r.sku}`)) {
        base.push(buildCanonicalProductUrl(r.name, r.sku));
      }
    }
  } catch {
    // Return base hubs on DB hiccup
  }
  return base;
}

// ============================================================================
// 5. Hono Router Registration (Edge-SSR, Sitemaps, Feeds, llms.txt, IndexNow)
// ============================================================================

export function registerSeoPlatformRoutes<T extends { Bindings: SeoEnv }>(
  app: Hono<T>,
  authGuard: MiddlewareHandler<T>,
  adminOrScraperGuard: MiddlewareHandler<T>,
): void {
  const xmlHeaders = {
    "Content-Type": "application/xml; charset=utf-8",
    "Cache-Control": "public, max-age=1800, s-maxage=3600, stale-while-revalidate=3600",
    "X-Content-Type-Options": "nosniff",
  };
  const htmlHeaders = {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "public, max-age=600, s-maxage=600, stale-while-revalidate=300",
    "X-Content-Type-Options": "nosniff",
  };

  // --- robots.txt ---
  app.get("/robots.txt", () =>
    new Response(buildRobotsTxt(), {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "public, max-age=3600, s-maxage=86400",
      },
    }),
  );

  // --- llms.txt & llms-full.txt (AI Search / GEO) ---
  const serveLlms = async (db: D1Database, full: boolean) => {
    const [catRes, topRes] = await Promise.all([
      db.prepare(
        "SELECT category, COUNT(*) AS cnt FROM products WHERE is_published = 1 GROUP BY category",
      ).all<{ category: string; cnt: number }>(),
      db.prepare(
        `SELECT id, sku, category, name, pack_size, pack_price, stock, image_url, description, updated_at
         FROM products WHERE is_published = 1 AND pack_price > 0
         ORDER BY created_at DESC, updated_at DESC LIMIT ?`,
      )
        .bind(full ? 120 : 40)
        .all<SeoProductRow>(),
    ]);
    const counts: Record<string, number> = {};
    for (const r of catRes.results || []) counts[r.category] = Number(r.cnt || 0);
    return new Response(buildLlmsTxt(counts, topRes.results || [], full), {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "public, max-age=1800, s-maxage=7200",
        "X-Content-Type-Options": "nosniff",
      },
    });
  };
  app.get("/llms.txt", (c) => serveLlms(c.env.DB, false));
  app.get("/llms-full.txt", (c) => serveLlms(c.env.DB, true));

  // --- Dynamic Sitemap Index (replaces legacy index in /sitemap.xml) ---
  app.get("/sitemap.xml", async (c) => {
    let total = 0;
    try {
      const row = await c.env.DB.prepare(
        "SELECT COUNT(*) AS cnt FROM products WHERE is_published = 1",
      ).first<{ cnt: number }>();
      total = Number(row?.cnt || 0);
    } catch {
      total = 0;
    }
    return new Response(buildSitemapIndexXml(total), { status: 200, headers: xmlHeaders });
  });

  app.get("/sitemaps/static-hubs.xml", () =>
    new Response(buildStaticHubsSitemapXml(), { status: 200, headers: xmlHeaders }),
  );
  app.get("/sitemaps/categories.xml", () =>
    new Response(buildCategoriesSitemapXml(), { status: 200, headers: xmlHeaders }),
  );
  app.get("/sitemaps/:part{products-\\d+\\.xml}", async (c) => {
    const part = c.req.param("part") || "";
    const m = /^products-(\d+)\.xml$/.exec(part);
    if (!m) return c.text("Not Found", 404);
    const page = Number.parseInt(m[1], 10);
    if (!Number.isFinite(page) || page < 1) return c.text("Not Found", 404);

    const countRow = await c.env.DB.prepare(
      "SELECT COUNT(*) AS cnt FROM products WHERE is_published = 1",
    ).first<{ cnt: number }>();
    const total = Number(countRow?.cnt || 0);
    const maxPages = Math.max(1, Math.ceil(total / SITEMAP_PAGE_SIZE));
    if (page > maxPages) return c.text("Not Found", 404);

    // Keyset cursor seek via covering index idx_products_pub_created_id_desc (omits heavy `description` column)
    let sitemapRows: SeoProductRow[] = [];
    if (page === 1) {
      const rows = await c.env.DB.prepare(
        `SELECT id, sku, category, name, pack_size, pack_price, stock, image_url, updated_at, created_at
         FROM products
         WHERE is_published = 1
         ORDER BY created_at DESC, id DESC
         LIMIT ?`,
      )
        .bind(SITEMAP_PAGE_SIZE)
        .all<SeoProductRow>();
      sitemapRows = rows.results || [];
    } else {
      const anchorOffset = (page - 1) * SITEMAP_PAGE_SIZE - 1;
      const anchor = await c.env.DB.prepare(
        `SELECT created_at, id
         FROM products
         WHERE is_published = 1
         ORDER BY created_at DESC, id DESC
         LIMIT 1 OFFSET ?`,
      )
        .bind(anchorOffset)
        .first<{ created_at: number; id: string }>();
      if (anchor) {
        const rows = await c.env.DB.prepare(
          `SELECT id, sku, category, name, pack_size, pack_price, stock, image_url, updated_at, created_at
           FROM products
           WHERE is_published = 1
             AND (created_at < ? OR (created_at = ? AND id < ?))
           ORDER BY created_at DESC, id DESC
           LIMIT ?`,
        )
          .bind(anchor.created_at, anchor.created_at, anchor.id, SITEMAP_PAGE_SIZE)
          .all<SeoProductRow>();
        sitemapRows = rows.results || [];
      }
    }

    return new Response(buildProductsSitemapXml(sitemapRows), { status: 200, headers: xmlHeaders });
  });

  // --- Google Merchant Free Listings RSS 2.0 Feed (100% original brutto PLN) ---
  app.get("/feeds/google-merchant.xml", async (c) => {
    const rows = await c.env.DB.prepare(
      `SELECT id, sku, category, name, pack_size, pack_price, stock, image_url, description, updated_at
       FROM products
       WHERE is_published = 1 AND pack_price > 0
       ORDER BY created_at DESC, id DESC
       LIMIT 2500`,
    ).all<SeoProductRow>();
    return new Response(buildGoogleMerchantFeedXml(rows.results || []), { status: 200, headers: xmlHeaders });
  });

  // --- 14 Edge-SSR Category Pages: /hurtownia/:slug ---
  app.get("/hurtownia/:slug", async (c) => {
    const cat = findCategoryBySlug(c.req.param("slug"));
    if (!cat) return c.text("Kategoria nie znaleziona", 404);
    const page = Math.max(1, Number.parseInt(c.req.query("strona") || "1", 10) || 1);
    const perPage = clampPageSize(c.req.query("limit"), 24, 48);
    const cursor = decodeKeysetCursor(c.req.query("cursor"));
    const offset = (page - 1) * perPage;

    let countRow = await c.env.DB.prepare(
      "SELECT COUNT(*) AS cnt FROM products WHERE is_published = 1 AND category = ?",
    )
      .bind(cat.d1Category)
      .first<{ cnt: number }>();
    let useKeywordFallback = false;
    let total = Number(countRow?.cnt || 0);
    if (total === 0 && cat.slug === "palety") {
      useKeywordFallback = true;
      try {
        countRow = await c.env.DB.prepare(
          `SELECT COUNT(*) AS cnt
           FROM products p
           INNER JOIN products_fts f ON f.rowid = p.rowid
           WHERE p.is_published = 1 AND products_fts MATCH 'palet* OR karton*'`,
        ).first<{ cnt: number }>();
      } catch {
        countRow = await c.env.DB.prepare(
          "SELECT COUNT(*) AS cnt FROM products WHERE is_published = 1 AND (LOWER(name) LIKE '%palet%' OR LOWER(name) LIKE '%karton%')",
        ).first<{ cnt: number }>();
      }
      total = Number(countRow?.cnt || 0);
    }

    const totalPages = Math.max(1, Math.ceil(total / perPage));
    let fetchedItems: SeoProductRow[] = [];

    if (useKeywordFallback) {
      try {
        const ftsRes = cursor
          ? await c.env.DB.prepare(
              `SELECT p.id, p.sku, p.category, p.name, p.pack_size, p.pack_price, p.stock, p.image_url, p.updated_at, p.created_at
               FROM products p
               INNER JOIN products_fts f ON f.rowid = p.rowid
               WHERE p.is_published = 1
                 AND products_fts MATCH 'palet* OR karton*'
                 AND (p.created_at < ? OR (p.created_at = ? AND p.id < ?))
               ORDER BY p.created_at DESC, p.id DESC
               LIMIT ?`,
            )
              .bind(cursor.createdAt, cursor.createdAt, cursor.id, perPage)
              .all<SeoProductRow>()
          : await c.env.DB.prepare(
              `SELECT p.id, p.sku, p.category, p.name, p.pack_size, p.pack_price, p.stock, p.image_url, p.updated_at, p.created_at
               FROM products p
               INNER JOIN products_fts f ON f.rowid = p.rowid
               WHERE p.is_published = 1
                 AND products_fts MATCH 'palet* OR karton*'
               ORDER BY p.created_at DESC, p.id DESC
               LIMIT ?`,
            )
              .bind(perPage)
              .all<SeoProductRow>();
        fetchedItems = ftsRes.results || [];
      } catch {
        const fallbackRes = await c.env.DB.prepare(
          `SELECT id, sku, category, name, pack_size, pack_price, stock, image_url, updated_at, created_at
           FROM products
           WHERE is_published = 1 AND (LOWER(name) LIKE '%palet%' OR LOWER(name) LIKE '%karton%')
           ORDER BY created_at DESC, id DESC
           LIMIT ?`,
        )
          .bind(perPage)
          .all<SeoProductRow>();
        fetchedItems = fallbackRes.results || [];
      }
    } else if (cursor) {
      const res = await c.env.DB.prepare(
        `SELECT id, sku, category, name, pack_size, pack_price, stock, image_url, updated_at, created_at
         FROM products
         WHERE is_published = 1
           AND category = ?
           AND (created_at < ? OR (created_at = ? AND id < ?))
         ORDER BY created_at DESC, id DESC
         LIMIT ?`,
      )
        .bind(cat.d1Category, cursor.createdAt, cursor.createdAt, cursor.id, perPage)
        .all<SeoProductRow>();
      fetchedItems = res.results || [];
    } else if (page === 1) {
      const res = await c.env.DB.prepare(
        `SELECT id, sku, category, name, pack_size, pack_price, stock, image_url, updated_at, created_at
         FROM products
         WHERE is_published = 1 AND category = ?
         ORDER BY created_at DESC, id DESC
         LIMIT ?`,
      )
        .bind(cat.d1Category, perPage)
        .all<SeoProductRow>();
      fetchedItems = res.results || [];
    } else {
      // Covering index seek on idx_products_pub_cat_created_id_desc before fetching full columns
      const anchor = await c.env.DB.prepare(
        `SELECT created_at, id
         FROM products
         WHERE is_published = 1 AND category = ?
         ORDER BY created_at DESC, id DESC
         LIMIT 1 OFFSET ?`,
      )
        .bind(cat.d1Category, offset - 1)
        .first<{ created_at: number; id: string }>();
      if (anchor) {
        const res = await c.env.DB.prepare(
          `SELECT id, sku, category, name, pack_size, pack_price, stock, image_url, updated_at, created_at
           FROM products
           WHERE is_published = 1
             AND category = ?
             AND (created_at < ? OR (created_at = ? AND id < ?))
           ORDER BY created_at DESC, id DESC
           LIMIT ?`,
        )
          .bind(cat.d1Category, anchor.created_at, anchor.created_at, anchor.id, perPage)
          .all<SeoProductRow>();
        fetchedItems = res.results || [];
      }
    }

    const lastRow = fetchedItems[fetchedItems.length - 1];
    const nextCursor =
      lastRow && typeof lastRow.created_at === "number"
        ? encodeKeysetCursor({ createdAt: lastRow.created_at, id: lastRow.id })
        : null;
    const safeItems = fetchedItems.filter((r) => isSeoSafeText(`${r.name} ${r.sku}`));
    const canonicalUrl =
      page > 1 ? `${SITE_URL}/hurtownia/${cat.slug}?strona=${page}` : `${SITE_URL}/hurtownia/${cat.slug}`;
    const prevLink = page > 1 ? `  <link rel="prev" href="${SITE_URL}/hurtownia/${cat.slug}${page === 2 ? "" : `?strona=${page - 1}`}" />\n` : "";
    const nextLink =
      page < totalPages
        ? `  <link rel="next" href="${SITE_URL}/hurtownia/${cat.slug}?strona=${page + 1}${nextCursor ? `&amp;cursor=${encodeURIComponent(nextCursor)}` : ""}" />\n`
        : "";

    const jsonLd = [
      {
        "@context": "https://schema.org",
        "@type": "CollectionPage",
        name: `${cat.labelPl} — Hurtownia Wólka Kosowska | Mix Hurt Wolka`,
        url: canonicalUrl,
        description: cat.descriptionPl,
        mainEntity: {
          "@type": "ItemList",
          numberOfItems: total,
          itemListElement: safeItems.map((p, idx) => ({
            "@type": "ListItem",
            position: offset + idx + 1,
            url: buildCanonicalProductUrl(p.name, p.sku),
            name: p.name,
          })),
        },
      },
      {
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Strona główna", item: `${SITE_URL}/` },
          { "@type": "ListItem", position: 2, name: cat.labelPl, item: `${SITE_URL}/hurtownia/${cat.slug}` },
        ],
      },
    ];

    const cards = safeItems
      .map((p) => {
        const netto = round2(Number(p.pack_price) || 0);
        const brutto = calcBruttoPln(netto);
        const prodPath = buildCanonicalProductPath(p.name, p.sku);
        return `<article class="card">
          <a href="${escHtml(prodPath)}"><img class="thumb" loading="lazy" src="${escHtml(toAbsoluteImageUrl(p.image_url))}" alt="${escHtml(p.name)}" /></a>
          <a href="${escHtml(prodPath)}"><strong>${escHtml(p.name)}</strong></a>
          <div class="meta">SKU: ${escHtml(p.sku)} • ${Math.max(1, p.pack_size || 1)} szt./pakiet</div>
          <div class="price">${netto.toFixed(2)} PLN netto <span class="meta">(${brutto.toFixed(2)} PLN brutto)</span></div>
          <div class="meta">${escHtml(availabilitySchema(p.stock).labelPl)}</div>
        </article>`;
      })
      .join("\n");

    const catPills = SEO_CATEGORIES.map(
      (x) => `<a class="btn ${x.slug === cat.slug ? "" : "btn-alt"}" href="/hurtownia/${escHtml(x.slug)}">${escHtml(x.labelPl)}</a>`,
    ).join(" ");

    const bodyHtml = `
      <div class="meta"><a href="/">Mix Hurt Wolka</a> › <span>${escHtml(cat.labelPl)}</span></div>
      <h1>Hurtownia ${escHtml(cat.labelPl)} — Wólka Kosowska (${total} SKU)</h1>
      <p class="lead">${escHtml(cat.descriptionPl)}</p>
      ${cat.complianceBadge ? `<p><span class="badge">${escHtml(cat.complianceBadge)}</span></p>` : ""}
      <p><a class="btn" href="/?kategoria=${encodeURIComponent(cat.d1Category)}">Otwórz w interaktywnym katalogu SPA</a> <a class="btn btn-alt" href="${escHtml(NAP.whatsappUrl)}">WhatsApp ${escHtml(NAP.phone)}</a></p>
      <div class="grid">${cards || `<div class="box">Brak opublikowanych pozycji w tej podstronie. Skontaktuj się na WhatsApp ${escHtml(NAP.phone)} po bieżącą ofertę paletową.</div>`}</div>
      <div class="pager">
        ${page > 1 ? `<a class="btn btn-alt" href="/hurtownia/${escHtml(cat.slug)}${page === 2 ? "" : `?strona=${page - 1}`}">← Poprzednia</a>` : ""}
        <span class="meta">Strona ${page} / ${totalPages} (${total} produktów)</span>
        ${page < totalPages ? `<a class="btn btn-alt" href="/hurtownia/${escHtml(cat.slug)}?strona=${page + 1}">Następna →</a>` : ""}
      </div>
      <section class="box"><h2>Wszystkie 14 branż hurtowni Wólka Kosowska</h2><div style="display:flex;flex-wrap:wrap;gap:8px">${catPills}</div></section>`;

    return new Response(
      renderSsrPage({
        lang: "pl",
        title: `${cat.labelPl} (hurt) — Hurtownia Wólka Kosowska | Mix Hurt Wolka`,
        description: cat.descriptionPl,
        canonicalUrl,
        extraHead: `${prevLink}${nextLink}`,
        jsonLd,
        bodyHtml,
      }),
      { status: 200, headers: htmlHeaders },
    );
  });

  // --- Edge-SSR Product Pages: /produkt/:slugSku (100% original netto + brutto +23% VAT) ---
  app.get("/produkt/:slugSku", async (c) => {
    const param = c.req.param("slugSku") || "";
    const candidate = extractSkuCandidateFromParam(param);
    const row = await c.env.DB.prepare(
      `SELECT id, sku, category, name, pack_size, pack_price, stock, image_url, description, updated_at
       FROM products
       WHERE is_published = 1 AND (UPPER(TRIM(sku)) = UPPER(TRIM(?)) OR id = ?)
       LIMIT 1`,
    )
      .bind(candidate, candidate)
      .first<SeoProductRow>();

    if (!row) return c.text("Produkt nie znaleziony", 404);

    const safe = isSeoSafeText(`${row.name} ${row.description || ""} ${row.sku}`);
    const canonicalUrl = buildCanonicalProductUrl(row.name, row.sku);
    const netto = round2(Number(row.pack_price) || 0);
    const brutto = calcBruttoPln(netto);
    const packSize = Math.max(1, Math.floor(Number(row.pack_size) || 1));
    const avail = availabilitySchema(row.stock);
    const imgUrl = toAbsoluteImageUrl(row.image_url);
    const cat = findCategoryByD1Name(row.category);

    let gpsrRow: Record<string, unknown> | null = null;
    try {
      gpsrRow = await c.env.DB.prepare(
        `SELECT manufacturer_name, manufacturer_address, eu_responsible_person, ce_marked, en71_certified, rohs_certified, safety_warnings_pl
         FROM product_compliance_gpsr WHERE UPPER(sku) = UPPER(?)`,
      )
        .bind(row.sku)
        .first<Record<string, unknown>>();
    } catch {
      gpsrRow = null;
    }

    const relatedRes = await c.env.DB.prepare(
      `SELECT id, sku, category, name, pack_size, pack_price, stock, image_url, description
       FROM products
       WHERE is_published = 1 AND category = ? AND id != ?
       ORDER BY created_at DESC, updated_at DESC LIMIT 8`,
    )
      .bind(row.category, row.id)
      .all<SeoProductRow>();
    const related = (relatedRes.results || []).filter((r) => isSeoSafeText(`${r.name} ${r.sku}`));

    const desc =
      (row.description || "").trim() ||
      `${row.name} (${row.sku}) — oryginalna cena hurtowa ${netto.toFixed(2)} PLN netto / ${brutto.toFixed(2)} PLN brutto (+23% VAT) za pakiet ${packSize} szt. Wysyłka 24h z Wólki Kosowskiej.`;

    const jsonLd = [
      {
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Strona główna", item: `${SITE_URL}/` },
          ...(cat
            ? [{ "@type": "ListItem", position: 2, name: cat.labelPl, item: `${SITE_URL}/hurtownia/${cat.slug}` }]
            : []),
          { "@type": "ListItem", position: cat ? 3 : 2, name: row.name, item: canonicalUrl },
        ],
      },
      {
        "@context": "https://schema.org",
        "@type": "Product",
        name: row.name,
        sku: row.sku,
        category: row.category,
        image: [imgUrl],
        description: desc,
        brand: { "@type": "Brand", name: NAP.shortName },
        offers: {
          "@type": "Offer",
          url: canonicalUrl,
          priceCurrency: "PLN",
          price: netto.toFixed(2),
          availability: avail.schema,
          itemCondition: "https://schema.org/NewCondition",
          seller: { "@type": "Organization", name: NAP.name },
          priceSpecification: [
            {
              "@type": "UnitPriceSpecification",
              price: netto.toFixed(2),
              priceCurrency: "PLN",
              valueAddedTaxIncluded: false,
              unitText: `pakiet (${packSize} szt.)`,
            },
            {
              "@type": "UnitPriceSpecification",
              price: brutto.toFixed(2),
              priceCurrency: "PLN",
              valueAddedTaxIncluded: true,
              unitText: `pakiet (${packSize} szt.)`,
            },
          ],
        },
      },
    ];

    const gpsrHtml = gpsrRow
      ? `<div class="box"><h2>Informacja bezpieczeństwa GPSR / CE / EN 71 / RoHS</h2>
          <p><strong>Producent:</strong> ${escHtml(gpsrRow.manufacturer_name || "—")} (${escHtml(gpsrRow.manufacturer_address || "—")})</p>
          <p><strong>Osoba odpowiedzialna UE:</strong> ${escHtml(gpsrRow.eu_responsible_person || "—")}</p>
          <p><strong>Oznaczenia:</strong> ${[gpsrRow.ce_marked ? "CE" : "", gpsrRow.en71_certified ? "EN 71" : "", gpsrRow.rohs_certified ? "RoHS" : ""].filter(Boolean).join(" • ") || "GPSR"}</p>
          <p>${escHtml(gpsrRow.safety_warnings_pl || "")}</p></div>`
      : "";

    const bodyHtml = `
      <div class="meta"><a href="/">Mix Hurt Wolka</a> ${cat ? `› <a href="/hurtownia/${escHtml(cat.slug)}">${escHtml(cat.labelPl)}</a>` : ""} › <span>${escHtml(row.sku)}</span></div>
      <div class="detail" style="margin-top:12px">
        <img class="thumb" src="${escHtml(imgUrl)}" alt="${escHtml(row.name)}" />
        <div>
          <span class="badge">${escHtml(avail.labelPl)}</span>
          <h1>${escHtml(row.name)}</h1>
          <p class="meta">SKU: <strong>${escHtml(row.sku)}</strong> • Kategoria: ${cat ? `<a href="/hurtownia/${escHtml(cat.slug)}">${escHtml(cat.labelPl)}</a>` : escHtml(row.category)} • Opakowanie: <strong>${packSize} szt./pakiet</strong></p>
          <div class="box">
            <div class="price" style="font-size:1.5rem">${netto.toFixed(2)} PLN netto</div>
            <div class="meta" style="font-size:1rem">${brutto.toFixed(2)} PLN brutto (VAT 23%) — 100% oryginalna cena hurtowa za pakiet (${packSize} szt.)</div>
          </div>
          <p style="margin-top:14px">${escHtml(desc)}</p>
          <div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:16px">
            <a class="btn" href="/?produkt=${encodeURIComponent(row.id)}">Dodaj do koszyka hurtowego (SPA)</a>
            <a class="btn btn-alt" href="${escHtml(NAP.whatsappUrl)}?text=${encodeURIComponent(`Zapytanie hurtowe SKU ${row.sku}: ${row.name}`)}">WhatsApp ${escHtml(NAP.phone)}</a>
          </div>
          ${gpsrHtml}
        </div>
      </div>
      ${
        related.length
          ? `<section style="margin-top:26px"><h2>Podobne produkty z kategorii ${escHtml(row.category)}</h2><div class="grid">${related
              .map(
                (p) => `<article class="card"><a href="${escHtml(buildCanonicalProductPath(p.name, p.sku))}"><img class="thumb" loading="lazy" src="${escHtml(toAbsoluteImageUrl(p.image_url))}" alt="${escHtml(p.name)}" /></a><a href="${escHtml(buildCanonicalProductPath(p.name, p.sku))}"><strong>${escHtml(p.name)}</strong></a><div class="price">${round2(Number(p.pack_price)).toFixed(2)} PLN netto</div></article>`,
              )
              .join("")}</div></section>`
          : ""
      }`;

    return new Response(
      renderSsrPage({
        lang: "pl",
        title: `${row.name} (${row.sku}) — Cena hurtowa | Mix Hurt Wolka`,
        description: desc.slice(0, 160),
        canonicalUrl,
        ogImage: imgUrl,
        robots: safe ? "index, follow, max-image-preview:large" : "noindex, nofollow",
        jsonLd,
        bodyHtml,
      }),
      { status: 200, headers: htmlHeaders },
    );
  });

  // --- 5 Cross-Border Hreflang Hub Pages ---
  for (const hub of CROSS_BORDER_HUBS) {
    app.get(hub.path, async (c) => {
      const catCountsRes = await c.env.DB.prepare(
        "SELECT category, COUNT(*) AS cnt FROM products WHERE is_published = 1 GROUP BY category",
      ).all<{ category: string; cnt: number }>();
      const counts: Record<string, number> = {};
      for (const r of catCountsRes.results || []) counts[r.category] = Number(r.cnt || 0);

      const jsonLd = [
        {
          "@context": "https://schema.org",
          "@type": "WholesaleStore",
          name: NAP.name,
          url: `${SITE_URL}${hub.path}`,
          telephone: NAP.phone,
          image: `${SITE_URL}/og-image.png`,
          address: {
            "@type": "PostalAddress",
            streetAddress: NAP.street,
            postalCode: NAP.postalCode,
            addressLocality: NAP.city,
            addressCountry: NAP.countryCode,
          },
          openingHoursSpecification: [
            {
              "@type": "OpeningHoursSpecification",
              dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
              opens: "07:00",
              closes: "16:00",
            },
          ],
          areaServed: ["PL", "DE", "CZ", "UA"],
          sameAs: [NAP.whatsappUrl, SITE_URL],
          description: hub.metaDescription,
        },
        {
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: hub.faq.map((f) => ({
            "@type": "Question",
            name: f.q,
            acceptedAnswer: { "@type": "Answer", text: f.a },
          })),
        },
        {
          "@context": "https://schema.org",
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: NAP.shortName, item: `${SITE_URL}/` },
            { "@type": "ListItem", position: 2, name: hub.h1, item: `${SITE_URL}${hub.path}` },
          ],
        },
      ];

      const catGrid = SEO_CATEGORIES.map(
        (cat) =>
          `<a class="card" href="/hurtownia/${escHtml(cat.slug)}"><strong>${escHtml(cat.labelPl)}</strong><span class="meta">${counts[cat.d1Category] ?? 0} SKU ${cat.complianceBadge ? `• ${escHtml(cat.complianceBadge)}` : ""}</span></a>`,
      ).join("");

      const bodyHtml = `
        <span class="badge">${escHtml(hub.lang.toUpperCase())} • B2B Hreflang Hub</span>
        <h1>${escHtml(hub.h1)}</h1>
        <p class="lead">${escHtml(hub.intro)}</p>
        <p><a class="btn" href="/">${escHtml(hub.ctaLabel)}</a> <a class="btn btn-alt" href="${escHtml(NAP.whatsappUrl)}">WhatsApp ${escHtml(NAP.phone)}</a></p>
        <section class="box">
          <h2>NAP — ${escHtml(NAP.name)}</h2>
          <p><strong>Adres:</strong> ${escHtml(NAP.fullAddress)} | <strong>Tel/WhatsApp:</strong> ${escHtml(NAP.phone)} | <strong>Website:</strong> ${SITE_URL}</p>
        </section>
        <section style="margin-top:20px"><h2>14 kategorii hurtowych</h2><div class="grid">${catGrid}</div></section>
        <section class="box"><h2>FAQ</h2>${hub.faq.map((f) => `<p><strong>${escHtml(f.q)}</strong><br/>${escHtml(f.a)}</p>`).join("")}</section>
        <section class="box"><h2>Keywords</h2><p class="meta">${hub.keywords.map(escHtml).join(" • ")}</p></section>`;

      return new Response(
        renderSsrPage({
          lang: hub.lang,
          title: hub.title,
          description: hub.metaDescription,
          canonicalUrl: `${SITE_URL}${hub.path}`,
          extraHead: `${renderHreflangLinks()}\n`,
          jsonLd,
          bodyHtml,
        }),
        { status: 200, headers: htmlHeaders },
      );
    });
  }

  // --- IndexNow API & Status ---
  app.use("/api/seo/indexnow", adminOrScraperGuard);
  app.post("/api/seo/indexnow", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      urls?: string[];
      triggerSource?: string;
    };
    const urls = Array.isArray(body.urls) && body.urls.length > 0
      ? body.urls
      : await collectLatestSeoUrls(c.env.DB, 100);
    const res = await pingIndexNow(c.env, urls, body.triggerSource || "manual");
    return c.json(res, res.ok ? 200 : 502);
  });

  app.use("/api/seo/status", authGuard);
  app.get("/api/seo/status", async (c) => {
    const key = await getActiveIndexNowKey(c.env);
    const [prodCountRow, catRes, stateRow, logsRes] = await Promise.all([
      c.env.DB.prepare("SELECT COUNT(*) AS cnt FROM products WHERE is_published = 1").first<{ cnt: number }>(),
      c.env.DB.prepare("SELECT category, COUNT(*) AS cnt FROM products WHERE is_published = 1 GROUP BY category").all<{ category: string; cnt: number }>(),
      c.env.DB.prepare(
        "SELECT id, indexnow_key, last_ping_at, last_status, last_url_count, total_urls_pinged, updated_at FROM seo_indexnow_state WHERE id = 'default' LIMIT 1",
      ).first<Record<string, unknown>>().catch(() => null),
      c.env.DB.prepare(
        "SELECT id, key_hint, url_count, endpoints_json, sample_urls_json, http_status, ok, trigger_source, error, created_at FROM seo_indexnow_logs ORDER BY created_at DESC LIMIT 20",
      ).all<Record<string, unknown>>().catch(() => ({ results: [] })),
    ]);

    const publishedProducts = Number(prodCountRow?.cnt || 0);
    const sitemapChunks = Math.max(1, Math.ceil(publishedProducts / SITEMAP_PAGE_SIZE));
    const totalAllocatedUrls = 1 + CROSS_BORDER_HUBS.length + SEO_CATEGORIES.length + publishedProducts + 1;

    // Quick sample check for Art. 305 PWP flagged SKUs
    const sampleRows = await c.env.DB.prepare(
      "SELECT sku, name FROM products WHERE is_published = 1 LIMIT 2000",
    ).all<{ sku: string; name: string }>();
    const flaggedInSample = (sampleRows.results || []).filter((r) => !isSeoSafeText(`${r.name} ${r.sku}`)).length;

    return c.json({
      ok: true,
      pricePolicy: "keep_original_netto_and_brutto",
      totals: {
        publishedProducts,
        categoriesCount: SEO_CATEGORIES.length,
        hreflangHubsCount: CROSS_BORDER_HUBS.length,
        sitemapChunks,
        totalAllocatedUrls,
        flaggedArt305InSample: flaggedInSample,
        sampleScanned: (sampleRows.results || []).length,
      },
      categories: SEO_CATEGORIES.map((cat) => ({
        slug: cat.slug,
        d1Category: cat.d1Category,
        url: `${SITE_URL}/hurtownia/${cat.slug}`,
        count: Number((catRes.results || []).find((x) => x.category === cat.d1Category)?.cnt || 0),
      })),
      indexnow: {
        key,
        keyFileUrl: `${SITE_URL}/${key}.txt`,
        endpoints: INDEXNOW_ENDPOINTS,
        state: stateRow,
        logs: logsRes.results || [],
      },
      quickLinks: [
        { label: "Sitemap Index", url: `${SITE_URL}/sitemap.xml` },
        { label: "Static Hubs Sitemap", url: `${SITE_URL}/sitemaps/static-hubs.xml` },
        { label: "Categories Sitemap", url: `${SITE_URL}/sitemaps/categories.xml` },
        { label: "Products Sitemap #1", url: `${SITE_URL}/sitemaps/products-1.xml` },
        { label: "Google Merchant XML", url: `${SITE_URL}/feeds/google-merchant.xml` },
        { label: "Sellasist XML", url: `${SITE_URL}/feeds/sellasist.xml` },
        { label: "Merkandi XML", url: `${SITE_URL}/feeds/merkandi.xml` },
        { label: "llms.txt", url: `${SITE_URL}/llms.txt` },
        { label: "llms-full.txt", url: `${SITE_URL}/llms-full.txt` },
        { label: "robots.txt", url: `${SITE_URL}/robots.txt` },
        { label: "IndexNow Key File", url: `${SITE_URL}/${key}.txt` },
      ],
    });
  });

  // --- IndexNow verification file: /[INDEXNOW_KEY].txt ---
  app.get("/:keyTxt{[a-fA-F0-9]{16,64}\\.txt}", async (c) => {
    const file = (c.req.param("keyTxt") || "").replace(/\.txt$/i, "");
    const active = await getActiveIndexNowKey(c.env);
    if (file.toLowerCase() !== active.toLowerCase()) {
      return c.text("Not Found", 404);
    }
    return new Response(active, {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
      },
    });
  });
}
