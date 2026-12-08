import { Hono } from "hono";
import type { Context } from "hono";
import {
  constantTimeEquals,
  generateOrderCode,
  generateSecureToken,
  hashPassword,
  sanitizeImageUrl,
  sha256Hex,
  verifyPasswordHash,
} from "./security";

type AppContext = Context<{ Bindings: Env }>;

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
const MAX_MEDIA_BYTES = 512 * 1024;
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

function serializeProduct(row: ProductRow) {
  return {
    id: row.id,
    sku: row.sku,
    category: row.category,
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
  };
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
    whatsapp: row?.whatsapp || "48500123456",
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
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttps) flags.push("Secure");
  return flags.join("; ");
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
  const tokenHash = await sha256Hex(rawToken);
  const now = Date.now();
  const row = await c.env.DB.prepare(
    "SELECT token_hash, expires_at FROM admin_sessions WHERE token_hash = ?",
  )
    .bind(tokenHash)
    .first<{ token_hash: string; expires_at: number }>();

  if (!row || Number(row.expires_at) <= now) {
    if (row) {
      c.executionCtx.waitUntil(
        c.env.DB.prepare("DELETE FROM admin_sessions WHERE token_hash = ?").bind(tokenHash).run(),
      );
    }
    return false;
  }
  return true;
}

async function requireAdmin(c: AppContext): Promise<Response | null> {
  const ok = await isAuthenticatedAdmin(c);
  if (!ok) {
    return c.json({ error: "Brak autoryzacji administratora." }, 401);
  }
  return null;
}

const app = new Hono<{ Bindings: Env }>();

// Structured observability logging & API security headers
app.use("/api/*", async (c, next) => {
  const start = Date.now();
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  if (!c.req.path.startsWith("/api/media/")) {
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

// Bootstrap endpoint for storefront initial load
app.get("/api/bootstrap", async (c) => {
  const [productsRes, settingsRow, authenticated] = await Promise.all([
    c.env.DB.prepare(
      "SELECT id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at FROM products ORDER BY sort_order ASC, created_at DESC",
    ).all<ProductRow>(),
    getSettingsRow(c.env.DB),
    isAuthenticatedAdmin(c),
  ]);

  return c.json({
    products: (productsRes.results ?? []).map(serializeProduct),
    settings: serializePublicSettings(settingsRow),
    authenticated,
  });
});

app.get("/api/products", async (c) => {
  const res = await c.env.DB.prepare(
    "SELECT id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at FROM products ORDER BY sort_order ASC, created_at DESC",
  ).all<ProductRow>();

  return c.json({
    products: (res.results ?? []).map(serializeProduct),
  });
});

// Serve uploaded images / logos stored in D1
app.get("/api/media/:id", async (c) => {
  const id = c.req.param("id");
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(id)) {
    return c.json({ error: "Nieprawidłowy identyfikator pliku." }, 400);
  }
  const row = await c.env.DB.prepare(
    "SELECT id, content_type, data_base64, byte_size FROM media_assets WHERE id = ?",
  )
    .bind(id)
    .first<MediaRow>();

  if (!row || !ALLOWED_MEDIA_TYPES.has(row.content_type)) {
    return c.json({ error: "Nie znaleziono pliku." }, 404);
  }

  const binStr = atob(row.data_base64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }

  return new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": row.content_type,
      "Content-Length": String(bytes.byteLength),
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
});

// Submit wholesale order (authoritative server-side price & discount calculation)
app.post("/api/orders", async (c) => {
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

  const productIds = Array.from(itemMap.keys());
  const placeholders = productIds.map(() => "?").join(", ");
  const productsRes = await c.env.DB.prepare(
    `SELECT id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at FROM products WHERE id IN (${placeholders})`,
  )
    .bind(...productIds)
    .all<ProductRow>();

  const productById = new Map<string, ProductRow>();
  for (const row of productsRes.results ?? []) {
    productById.set(row.id, row);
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

  await c.env.DB.prepare(
    `INSERT INTO orders (
      id, order_code, channel, status, customer_name, customer_phone, customer_city,
      delivery_method, notes, promo_code, total_cartons, total_pieces,
      subtotal_pln, volume_discount_pln, promo_discount_pln, total_pln, items_json,
      created_at, updated_at
    ) VALUES (?, ?, ?, 'Nowe', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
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
    )
    .run();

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

  const attemptRow = await c.env.DB.prepare(
    "SELECT ip_key, attempts, window_start, blocked_until FROM admin_login_attempts WHERE ip_key = ?",
  )
    .bind(ipKey)
    .first<{
      ip_key: string;
      attempts: number;
      window_start: number;
      blocked_until: number;
    }>();

  if (attemptRow && Number(attemptRow.blocked_until) > now) {
    return c.json(
      { error: "Zbyt wiele nieudanych prób logowania. Spróbuj ponownie za kilka minut." },
      429,
    );
  }

  const expectedUsername = (c.env.ADMIN_USERNAME || "admin").trim();
  const settingsRow = await getSettingsRow(c.env.DB);
  const storedHash = settingsRow?.admin_password_hash ?? null;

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
    const inWindow = attemptRow && now - Number(attemptRow.window_start) < LOGIN_WINDOW_MS;
    const nextAttempts = inWindow ? Number(attemptRow.attempts) + 1 : 1;
    const windowStart = inWindow ? Number(attemptRow.window_start) : now;
    const blockedUntil = nextAttempts >= MAX_LOGIN_ATTEMPTS ? now + LOGIN_WINDOW_MS : 0;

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

    return c.json({ error: "Nieprawidłowy login lub hasło." }, 401);
  }

  const rawToken = generateSecureToken(32);
  const tokenHash = await sha256Hex(rawToken);
  const expiresAt = now + SESSION_TTL_MS;

  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM admin_login_attempts WHERE ip_key = ?").bind(ipKey),
    c.env.DB.prepare(
      "INSERT INTO admin_sessions (token_hash, expires_at, created_at) VALUES (?, ?, ?)",
    ).bind(tokenHash, expiresAt, now),
  ]);

  c.executionCtx.waitUntil(
    c.env.DB.prepare("DELETE FROM admin_sessions WHERE expires_at <= ?").bind(now).run(),
  );

  c.header("Set-Cookie", buildSessionCookie(c.req.raw, rawToken, SESSION_TTL_MS / 1000));
  return c.json({ authenticated: true });
});

app.post("/api/admin/logout", async (c) => {
  const rawToken = parseCookie(c.req.header("Cookie") ?? null, SESSION_COOKIE_NAME);
  if (rawToken) {
    const tokenHash = await sha256Hex(rawToken);
    await c.env.DB.prepare("DELETE FROM admin_sessions WHERE token_hash = ?")
      .bind(tokenHash)
      .run();
  }
  c.header("Set-Cookie", buildSessionCookie(c.req.raw, "", 0));
  return c.json({ authenticated: false });
});

// Admin orders management
app.get("/api/admin/orders", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  const res = await c.env.DB.prepare(
    `SELECT id, order_code, channel, status, customer_name, customer_phone, customer_city,
            delivery_method, notes, promo_code, total_cartons, total_pieces,
            subtotal_pln, volume_discount_pln, promo_discount_pln, total_pln, items_json,
            created_at, updated_at
     FROM orders ORDER BY created_at DESC LIMIT 200`,
  ).all<OrderRow>();

  const orders = (res.results ?? []).map((row) => {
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

  return c.json({ orders });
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

  const created = await c.env.DB.prepare(
    "SELECT id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at FROM products WHERE id = ?",
  )
    .bind(id)
    .first<ProductRow>();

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

  const updated = await c.env.DB.prepare(
    "SELECT id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at FROM products WHERE id = ?",
  )
    .bind(id)
    .first<ProductRow>();

  return c.json({ product: updated ? serializeProduct(updated) : null });
});

app.delete("/api/admin/products/:id", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  const id = c.req.param("id");
  const res = await c.env.DB.prepare("DELETE FROM products WHERE id = ?").bind(id).run();
  if ((res.meta.changes ?? 0) === 0) {
    return c.json({ error: "Nie znaleziono produktu." }, 404);
  }
  return c.json({ ok: true, id });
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

  await c.env.DB.batch(statements);
  const res = await c.env.DB.prepare(
    "SELECT id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at FROM products ORDER BY sort_order ASC, created_at DESC",
  ).all<ProductRow>();

  return c.json({ products: (res.results ?? []).map(serializeProduct) });
});

// Admin image/logo upload stored in D1
app.post("/api/admin/media", async (c) => {
  const denied = await requireAdmin(c);
  if (denied) return denied;

  let body: { dataUrl?: unknown };
  try {
    body = (await c.req.json()) as { dataUrl?: unknown };
  } catch {
    return c.json({ error: "Nieprawidłowy JSON." }, 400);
  }

  const dataUrl = typeof body.dataUrl === "string" ? body.dataUrl.trim() : "";
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) {
    return c.json({ error: "Obsługiwane formaty zdjęć to JPEG, PNG lub WebP." }, 400);
  }

  const contentType = match[1];
  const base64Data = match[2];
  const approxBytes = Math.floor((base64Data.length * 3) / 4);
  if (approxBytes === 0 || approxBytes > MAX_MEDIA_BYTES) {
    return c.json({ error: "Maksymalny rozmiar obrazu to 512 KB." }, 400);
  }

  const id = `m_${generateSecureToken(12)}`;
  await c.env.DB.prepare(
    "INSERT INTO media_assets (id, content_type, data_base64, byte_size, created_at) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(id, contentType, base64Data, approxBytes, Date.now())
    .run();

  return c.json({ id, url: `/api/media/${id}` }, 201);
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
      : current?.whatsapp || "48500123456";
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

// Fallback for non-API routes -> delegate to Static Assets (SPA handling)
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default app;
