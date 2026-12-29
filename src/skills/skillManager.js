// src/skills/skillManager.js
// Cầu nối duy nhất để nhúng skill vào Worker mixhurtwolka.shop.
// KHÔNG ảnh hưởng giao diện, giỏ hàng, hay trang Admin.
// Mọi lỗi ở skill được cô lập trong try/catch + timeout rõ ràng.

const SKILL_REGISTRY = new Map();

// ---------------------------------------------------------------------------
// Helpers chung
// ---------------------------------------------------------------------------

const WARSAW_TZ = "Europe/Warsaw";
const warsawDateKey = (d = new Date()) =>
  new Date(d.toLocaleString("en-US", { timeZone: WARSAW_TZ })).toISOString().slice(0, 10);

// Fetch với timeout rõ ràng (không bao giờ treo Worker)
async function fetchWithTimeout(url, opts = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: controller.signal });
    return res;
  } finally {
    clearTimeout(timer);
  }
}

// Lấy HTML text từ nguồn, trả về null nếu lỗi/timeout/chặn bot
async function fetchSourceText(url, timeoutMs = 15000) {
  try {
    const res = await fetchWithTimeout(
      url,
      {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
          Accept: "text/html,application/xhtml+xml",
        },
      },
      timeoutMs
    );
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

// Chuẩn hóa nhóm hàng từ tên/tên danh mục nguồn
function categorizeGroup(namePl, categoryHint = "") {
  const text = `${namePl} ${categoryHint}`.toLowerCase();
  const zabawkiKw = [
    "zabawk", "klock", "lalk", "samochodz", "puzzle", "grę", "gry", "miękka",
    "plusz", "huśtawka", "hulajnoga", "rower", "piłka", "klocki", "tnt",
  ];
  const agdKw = [
    "agd", "suszarka", "odkurzacz", "płyta", "kuchen", "lodówk", "pralka",
    "zmywark", "mikser", "blender", "cyfrowy", "telewizor", "radio",
  ];
  const sezonoweKw = [
    "swiątecz", "boże", "adwent", "kalendarz", "prezent", "upominek", "wielkanoc",
    "haloween", "walentyn", "balon", "sztuczna choinka",
  ];
  const odziezKw = [
    "odzież", "ubran", "spodnie", "bluza", "kurtka", "spódnic", "sukienk",
    "koszul", "skarpet", "bielizn", "but", "obuw", "szpilk",
  ];

  if (zabawkiKw.some((k) => text.includes(k))) return "Zabawki";
  if (agdKw.some((k) => text.includes(k))) return "AGD";
  if (sezonoweKw.some((k) => text.includes(k))) return "Sezonowe";
  if (odziezKw.some((k) => text.includes(k))) return "Odzież";
  return "Zabawki"; // mặc định cho nguồn đồ chơi
}

// Trích xuất số pack size từ mô tả
function extractPackSize(text = "") {
  const m = text.match(/(\d+)\s*(szt|sztuki|par|komplet|zestaw)/i);
  return m ? parseInt(m[1], 10) : 5;
}

// Nâng cấp URL ảnh WordPress/WooCommerce nhỏ (-150x150, -300x300...) sang bản gốc Full HD
function upgradeScrapedImageUrl(rawUrl, baseUrl) {
  if (!rawUrl) return "";
  let resolved = String(rawUrl).trim();
  if (!resolved || resolved.startsWith("data:")) return "";
  try {
    resolved = new URL(resolved, baseUrl).href;
  } catch {
    // keep raw if relative resolution fails
  }
  return resolved.replace(
    /-(\d{2,3})x(\d{2,3})(\.(?:jpe?g|png|webp))(?=$|[?#])/i,
    (full, wStr, hStr, ext) => {
      const w = parseInt(wStr, 10);
      const h = parseInt(hStr, 10);
      return w < 600 && h < 600 ? ext : full;
    },
  );
}

// Chọn ứng viên có độ rộng (w) lớn nhất từ thuộc tính srcset / data-srcset
function pickLargestFromSrcset(srcsetValue, baseUrl) {
  if (!srcsetValue) return "";
  let bestUrl = "";
  let bestScore = -1;
  for (const entry of String(srcsetValue).split(",")) {
    const parts = entry.trim().split(/\s+/);
    if (!parts[0]) continue;
    let score = 0;
    if (parts[1]) {
      const wMatch = /^(\d+)w$/i.exec(parts[1]);
      const xMatch = /^([\d.]+)x$/i.exec(parts[1]);
      if (wMatch) score = parseInt(wMatch[1], 10);
      else if (xMatch) score = Math.round(parseFloat(xMatch[1]) * 1000);
    }
    if (score >= bestScore) {
      bestScore = score;
      bestUrl = parts[0];
    }
  }
  return bestUrl ? upgradeScrapedImageUrl(bestUrl, baseUrl) : "";
}

// Trích xuất ảnh độ phân giải cao nhất từ HTML (data-large_image / srcset max / og:image / data-src / img src)
export function extractFirstImage(html, baseUrl) {
  if (!html) return "";
  const fullAttr = html.match(
    /(?:data-large_image|data-full-src|data-zoom-image|data-original)=["']([^"']+)["']/i,
  );
  if (fullAttr && fullAttr[1]) {
    const url = upgradeScrapedImageUrl(fullAttr[1], baseUrl);
    if (url) return url;
  }

  const srcsetMatch = html.match(/(?:data-srcset|srcset)=["']([^"']+)["']/i);
  if (srcsetMatch && srcsetMatch[1]) {
    const url = pickLargestFromSrcset(srcsetMatch[1], baseUrl);
    if (url) return url;
  }

  const og = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
  if (og && og[1]) {
    const url = upgradeScrapedImageUrl(og[1], baseUrl);
    if (url) return url;
  }

  const lazySrc = html.match(/<img[^>]+(?:data-src|data-lazy-src)=["']([^"']+)["']/i);
  if (lazySrc && lazySrc[1]) {
    const url = upgradeScrapedImageUrl(lazySrc[1], baseUrl);
    if (url) return url;
  }

  const img = html.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (img && img[1]) {
    return upgradeScrapedImageUrl(img[1], baseUrl);
  }
  return "";
}

// Điểm xu hướng cơ bản (0-100) dựa trên badge + pack + nguồn
function baseHotHitScore({ badge = "", packSize = 5, source = "" }) {
  let s = 40;
  if (badge === "NOWOŚĆ") s += 25;
  else if (badge === "BESTSELLER") s += 20;
  else if (badge === "HIT SEZONU") s += 15;
  if (packSize >= 10) s += 15;
  else if (packSize >= 5) s += 10;
  if (source.includes("wolka")) s += 10;
  return Math.min(100, Math.max(0, s));
}

// ---------------------------------------------------------------------------
// Đăng ký skill (cốt lõi + tự động nạp từ thư mục skills/)
// ---------------------------------------------------------------------------

export function registerSkill(name, handler) {
  if (SKILL_REGISTRY.has(name)) {
    console.warn(`[Skill Manager] Skill '${name}' đã tồn tại, bỏ qua đăng ký trùng.`);
    return false;
  }
  SKILL_REGISTRY.set(name, handler);
  console.log(`[Skill Manager] Đã đăng ký skill: ${name}`);
  return true;
}

// ============================================================================
// SKILL 1: b2b-wholesale-ops — quy tắc B2B, chống shadowban FB, trước khi đăng
// ============================================================================

// Các cấu trúc mở bài luân phiên (5 hook)
const FB_HOOK_TEMPLATES = [
  (name) => `Nowa dostawa trafia do naszego hurtowego magazynu w Wólce Kosowskiej — ${name} już dostępne w pełnych kartonach dla sklepów i sprzedawców.`,
  (name) => `Klienci hurtowi pytają o ten produkt coraz częściej — ${name} to pozycja, która szybko schodzi z półek w naszym hurtowniowym asortymencie.`,
  (name) => `Sprawdzone źródło hurtowej dostawy dla Twojego sklepu — ${name} w opakowaniach zbiorczych, gotowe do wysyłki na terenie Polski i UE.`,
  (name) => `Rozpakowujemy nowy lot hurtowy — oryginalne opakowania zbiorcze ${name}, idealne dla sklepów detalicznych i dystrybutorów.`,
  (name) => `Aktualizacja asortymentu hurtowego na ten sezon — ${name} dostępny w pakietach hurtowych z dostawą 24h z Wólki Kosowskiej.`,
];

const FB_BANNED_KEYWORDS = [
  "zł", "pln", "vat", "netto", "brutto", "kup teraz", "promocja", "rabat",
  "taniej", "wyprzedaż", "cena", "koszt", "zapłać", "zamów teraz",
];

const FB_HASHTAGS =
  "#WólkaKosowska #MixHurtWolka #HurtowniaZabawek #HurtowniaAGD #Hurtownia #ZabawkiHurt #AGDHurt #SprzedażHurtowa #Dystrybucja #EcommercePL #Wólka #Hurt #SklepDlaSprzedawców #AsortymentHurtowy #Dostawa24h #PolskaHurtownia #B2BPolska #HurtowyImport #ZaopatrzenieSklepów #SprzedażInternetowa #ProduktyDlaSklepów #DlaSprzedawców #HandelHurtowy #MagazynHurtowy #OfertaHurtowa #ProduktyDlaBiznesu #Dystrybutor #Zaopatrzenie #DlaSklepów #HandelDetaliczny #DystrybucjaProduktów #DlaPrzedsiębiorców #AsortymentDlaSklepów #HurtowyAsortyment #WólkaKosowskaHurt";

// Câu hỏi mở + CTA mềm
function fbCta() {
  return `\n\nNapisz HURT w komentarzu lub na Messengerze — wyślemy aktualną ofertę hurtową i zdjęcia z magazynu.`;
}

function validateFbPostSafety(caption, firstComment) {
  const issues = [];
  const fullText = `${caption} ${firstComment}`.toLowerCase();

  // Kiểm tra link trong caption chính
  const linkRegex = /https?:\/\/|www\./i;
  if (linkRegex.test(caption)) {
    issues.push("Lỗi: link trong caption chính (chỉ cho phép trong bình luận đầu tiên).");
  }

  // Kiểm tra từ khóa cấm
  for (const kw of FB_BANNED_KEYWORDS) {
    if (fullText.includes(kw.toLowerCase())) {
      issues.push(`Cấm từ khóa: "${kw}".`);
    }
  }

  // Kiểm tra IN HOA toàn bài
  const alphaChars = caption.replace(/[^a-zA-ZąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/g, "");
  if (alphaChars.length > 20 && alphaChars === alphaChars.toUpperCase()) {
    issues.push("Cảnh báo: viết IN HOA toàn bài.");
  }

  // Kiểm tra quá nhiều dấu !
  const exclamationCount = (caption.match(/!/g) || []).length;
  if (exclamationCount > 3) {
    issues.push(`Quá nhiều dấu "!" (${exclamationCount}).`);
  }

  // Kiểm tra số hashtag
  const hashtagCount = (firstComment.match(/#\w+/g) || []).length;
  if (hashtagCount > 35) {
    issues.push(`Quá nhiều hashtag (${hashtagCount}/35).`);
  }

  const safe = issues.length === 0;
  const score = safe ? 100 : Math.max(0, 100 - issues.length * 15);

  return { safe, score, issues };
}

const JUNK_IMAGE_PATTERNS = [
  /unsplash\.com/i,
  /polish\.png/i,
  /nobckgr/i,
  /placeholder/i,
  /no-image/i,
  /\/logo/i,
  /\/icon/i,
  /\/flag/i,
  /avatar/i,
];

const NAV_STOPWORDS = new Set([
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

function isJunkProductName(value) {
  const name = String(value ?? "").trim();
  if (name.length < 12) return true;
  if (/<[^>]*>/.test(name)) return true;
  if (/&(?:lt|gt|amp|#\d+);/i.test(name)) return true;
  return NAV_STOPWORDS.has(name.toLowerCase());
}

function isJunkImageUrl(value) {
  const raw = String(value ?? "").trim();
  if (!/^https:\/\//i.test(raw)) return true;
  return JUNK_IMAGE_PATTERNS.some((pattern) => pattern.test(raw));
}

function generateFbCaption({ productName, category, source, hookIndex = 0 }) {
  const hook = FB_HOOK_TEMPLATES[hookIndex % FB_HOOK_TEMPLATES.length](productName);
  const categoryLine = category ? `Kategoria: ${category}.` : "";
  return `${hook}\n\n${categoryLine}\n\nDostępne w pełnych opakowaniach hurtowych — wysyłka 24h z Wólki Kosowskiej na terenie Polski i UE.${fbCta()}`;
}

function generateFbFirstComment({ productName, shopUrl = "https://mixhurtwolka.shop" }) {
  return `🔗 Sklep internetowy: ${shopUrl}\n📩 Messenger: https://m.me/61597170003642\n\nZapytaj o hurtową cenę i dostępność "${productName}" w naszym magazynie w Wólce Kosowskiej.\n\n${FB_HASHTAGS}`;
}

// Kiểm tra khoảng cách đợi giữa các bài (3.5 giờ min)
function canPostNow(lastPostedAt, minGapMs = 3.5 * 60 * 60 * 1000) {
  if (!lastPostedAt) return true;
  return Date.now() - lastPostedAt >= minGapMs;
}

// Kiểm tra số bài đăng hôm nay (max 3)
function postsTodayCount(postHistory) {
  const today = warsawDateKey();
  return (postHistory || []).filter((h) => h.date === today && h.status === "PUBLISHED").length;
}

// Check trùng lặp trong chu kỳ 5 ngày
function isPostedIn5Days(sku, postHistory) {
  const fiveDaysAgo = Date.now() - 5 * 24 * 60 * 60 * 1000;
  return (postHistory || []).some(
    (h) => h.sku === sku && h.status === "PUBLISHED" && h.created_at >= fiveDaysAgo
  );
}

registerSkill('b2b-wholesale-ops', async (payload, env, ctx) => {  const { action, caption, firstComment, productName, category, source, hookIndex, sku, lastPostedAt, postHistory } =
    payload || {};

  if (action === "validate") {
    const check = validateFbPostSafety(caption || "", firstComment || "");
    return {
      skill: 'b2b-wholesale-ops',
      action: 'validate',
      safe: check.safe,
      safetyScore: check.score,
      issues: check.issues,
      status: check.safe ? "AN TOÀN" : "CẦN SỬA",
      processedAt: new Date().toISOString(),
    };
  }

  if (action === "generate-caption") {
    const caption = generateFbCaption({ productName, category, source, hookIndex });
    const firstComment = generateFbFirstComment({ productName });
    const check = validateFbPostSafety(caption, firstComment);
    return {
      skill: 'b2b-wholesale-ops',
      action: 'generate-caption',
      caption,
      firstComment,
      safetyScore: check.score,
      issues: check.issues,
      hookIndex: hookIndex % 5,
      processedAt: new Date().toISOString(),
    };
  }

  if (action === "can-post") {
    const todayCount = postsTodayCount(postHistory);
    const duplicate = sku ? isPostedIn5Days(sku, postHistory) : false;
    const gapOk = canPostNow(lastPostedAt);
    return {
      skill: 'b2b-wholesale-ops',
      action: 'can-post',
      allowed: gapOk && todayCount < 3 && !duplicate,
      reasons: {
        gapOk,
        todayCount,
        todayLimit: 3,
        duplicateIn5Days: !!duplicate,
      },
      processedAt: new Date().toISOString(),
    };
  }

  return {
    skill: 'b2b-wholesale-ops',
    status: 'active',
    rules: {
      hidePublicPrice: true,
      hideVat: true,
      noLinksInCaption: true,
      firstCommentDelaySec: [30, 60],
      bannedKeywords: FB_BANNED_KEYWORDS,
      maxHashtags: 35,
      minGapHours: 3.5,
      maxPostsPerDay: 3,
      postSlotsCET: ["06:00", "12:00", "19:30-20:30"],
      hookTemplates: 5,
      fiveDayDuplicateLock: true,
    },
    processedAt: new Date().toISOString(),
    input: payload || null,
  };
});

// ============================================================================
// SKILL 2: competitor-news-monitor — đa nguồn, chống rỗng, Gemini scoring
// ============================================================================

const COMPETITOR_SOURCES = [
  { name: "wolka-centrum.eu", url: "https://wolka-centrum.eu/nowosci.html", group: "Zabawki" },
  { name: "wolkahurt.pl", url: "https://wolkahurt.pl/", group: "Zabawki" },
  { name: "wolka24.com", url: "https://wolka24.com/", group: "AGD" },
  { name: "ikonka.eu", url: "https://ikonka.eu/", group: "AGD" },
  { name: "hurtowniazabawek.pl", url: "https://hurtowniazabawek.pl/", group: "Zabawki" },
  { name: "hurtowniaprzemyslowa.pl", url: "https://hurtowniaprzemyslowa.pl/", group: "AGD" },
];

// Lấy sản phẩm từ catalog hiện có trong D1 (fallback khi nguồn web lỗi)
async function getCatalogFallback(db, limit = 1220) {
  try {
    const rows = await db
      .prepare(
        `SELECT sku, name, category, pack_size, pack_price, badge, stock, image_url, description, updated_at
         FROM products
         WHERE stock = 'Dostępny'
           AND is_published = 1
           AND is_archived = 0
           AND pack_price > 0
           AND image_url != ''
           AND image_url NOT LIKE '%unsplash.com%'
         ORDER BY updated_at DESC
         LIMIT ?`
      )
      .bind(limit)
      .all();
    return (rows.results || []).map((r) => ({
      sku: r.sku,
      name_pl: r.name,
      category_group: categorizeGroup(r.name, r.category),
      category: r.category,
      source: "mixhurtwolka.shop (kho)",
      pack_size: r.pack_size,
      image_url: r.image_url || "",
      badge: r.badge || "",
      stock: r.stock,
      score: baseHotHitScore({ badge: r.badge, packSize: r.pack_size, source: "catalog" }),
      status: "Chưa đăng",
      fetched_at: new Date().toISOString(),
    }));
  } catch {
    return [];
  }
}

// Quét một nguồn web đơn lẻ, trả về danh sách sản phẩm thô
async function scrapeSource(source) {
  const html = await fetchSourceText(source.url, 15000);
  if (!html) {
    console.log(`[competitor-news-monitor] Nguồn ${source.name} chặn bot/timeout — bỏ qua.`);
    return [];
  }

  const products = [];
  // Tìm các thẻ sản phẩm phổ biến trong HTML (article, .product, .item, li với data-sku, etc.)
  const itemRegex =
    /<(?:article|div|li)[\s\S]*?(?:class=["'][^"']*(?:product|item|produkt|towar)[^"']*["'])[\s\S]*?>([\s\S]*?)<\/(?:article|div|li)>/gi;
  let match;
  let count = 0;
  while ((match = itemRegex.exec(html)) && count < 200) {
    const itemHtml = match[0];
    const itemInner = match[1];

    // Tên sản phẩm
    const nameMatch =
      itemHtml.match(/<h[1-6][^>]*>([^<]+)<\/h[1-6]>/) ||
      itemHtml.match(/title=["']([^"']+)["']/) ||
      itemInner.match(/<a[^>]*>([^<]{5,120})<\/a>/);
    const name = nameMatch ? nameMatch[1].trim() : "";

    if (!name || isJunkProductName(name)) continue;

    // Ảnh
    const imageUrl = extractFirstImage(itemHtml, source.url);
    if (!imageUrl || isJunkImageUrl(imageUrl)) continue;

    // Mô tả ngắn / pack size
    const descMatch = itemInner.match(/<p[^>]*>([^<]{0,200})<\/p>/);
    const description = descMatch ? descMatch[1].trim() : "";
    const packSize = extractPackSize(`${name} ${description} ${itemHtml}`);

    // Badge
    let badge = "";
    if (/nowoś/i.test(itemHtml)) badge = "NOWOŚĆ";
    else if (/bestsell/i.test(itemHtml)) badge = "BESTSELLER";
    else if (/hit/i.test(itemHtml)) badge = "HIT SEZONU";

    const group = categorizeGroup(name, `${source.group || ""} ${description}`);
    const sku = `${source.name.replace(/[^a-z0-9]/gi, "-").toUpperCase()}-${Date.now()}-${count}`;

    products.push({
      sku,
      name_pl: name,
      category_group: group,
      category: group,
      source: source.name,
      pack_size: packSize,
      image_url: imageUrl,
      badge,
      stock: "Dostępny",
      score: baseHotHitScore({ badge, packSize, source: source.name }),
      status: "Chưa đăng",
      fetched_at: new Date().toISOString(),
    });
    count++;
  }

  console.log(`[competitor-news-monitor] Nguồn ${source.name}: ${products.length} sản phẩm.`);
  return products;
}

// Gọi Gemini AI để chấm điểm xu hướng cho danh sách sản phẩm
async function geminiScoreProducts(products, env) {
  if (!env.AI || products.length === 0) return products;
  try {
    const sample = products.slice(0, 50);
    const prompt = `Bạn là chuyên gia phân tích xu hướng bán sỉ đồ chơi và gia dụng tại Ba Lan. Dưới đây là danh sách sản phẩm (tên tiếng Ba Lan, nhóm hàng, nguồn). Hãy cho mỗi sản phẩm điểm Hot Hit từ 0-100 dựa trên: mức độ phổ biến mùa này, khả năng bán sỉ B2B, chất lượng tên sản phẩm. Trả về JSON mảng các đối tượng: {sku, score, reason}. Chỉ trả về JSON, không thêm văn bản khác.\n\n${JSON.stringify(sample.map(p => ({ sku: p.sku, name_pl: p.name_pl, category_group: p.category_group, source: p.source })), null, 2)}`;
    const aiRes = await env.AI.run("@cf/meta/llama-3.1-8b-instruct", { prompt });
    if (aiRes && aiRes.response) {
      const parsed = JSON.parse(aiRes.response.replace(/```json|```/g, "").trim());
      const scoreMap = new Map();
      for (const item of parsed) {
        if (item.sku && item.score != null) scoreMap.set(item.sku, Math.min(100, Math.max(0, parseInt(item.score, 10))));
      }
      return products.map((p) => ({
        ...p,
        score: scoreMap.get(p.sku) ?? p.score,
      }));
    }
  } catch (err) {
    console.log("[competitor-news-monitor] Gemini scoring bị bỏ qua:", err.message);
  }
  return products;
}

// Lưu cache vào D1 (bảng hot_hit_cache nếu tồn tại, nếu không thì dùng sync_queue + products)
async function cacheHotHitProducts(db, products) {
  try {
    // Tạo bảng cache nếu chưa có
    await db.prepare(
      `CREATE TABLE IF NOT EXISTS hot_hit_cache (
        id TEXT PRIMARY KEY,
        sku TEXT NOT NULL UNIQUE,
        name_pl TEXT NOT NULL,
        category_group TEXT NOT NULL,
        category TEXT NOT NULL,
        source TEXT NOT NULL,
        pack_size INTEGER NOT NULL DEFAULT 5,
        image_url TEXT NOT NULL DEFAULT '',
        badge TEXT NOT NULL DEFAULT '',
        stock TEXT NOT NULL DEFAULT 'Dostępny',
        score INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'Chưa đăng',
        fetched_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`
    ).run();
    await db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_hot_hit_cache_score ON hot_hit_cache(score DESC)`
    ).run();
    await db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_hot_hit_cache_group ON hot_hit_cache(category_group)`
    ).run();

    const now = new Date().toISOString();
    const insertSql = `
      INSERT INTO hot_hit_cache (id, sku, name_pl, category_group, category, source, pack_size, image_url, badge, stock, score, status, fetched_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(sku) DO UPDATE SET
        name_pl=excluded.name_pl,
        category_group=excluded.category_group,
        category=excluded.category,
        source=excluded.source,
        pack_size=excluded.pack_size,
        image_url=excluded.image_url,
        badge=excluded.badge,
        stock=excluded.stock,
        score=excluded.score,
        status=excluded.status,
        fetched_at=excluded.fetched_at,
        updated_at=excluded.updated_at`;

    const statements = products.map((p) =>
      db.prepare(insertSql).bind(
        `hh_${p.sku}`,
        p.sku,
        p.name_pl,
        p.category_group,
        p.category,
        p.source,
        p.pack_size,
        p.image_url,
        p.badge,
        p.stock,
        p.score,
        p.status,
        p.fetched_at,
        now
      )
    );
    for (let index = 0; index < statements.length; index += 50) {
      await db.batch(statements.slice(index, index + 50));
    }
    return true;
  } catch (err) {
    console.log("[competitor-news-monitor] Lỗi cache D1:", err.message);
    return false;
  }
}

registerSkill('competitor-news-monitor', async (payload, env, ctx) => {
  // Chỉ gate giờ Warsaw khi chạy theo cron; manual được phép chạy mọi lúc.
  const isCron = payload?.trigger === 'cron';
  const nowDate = new Date();
  const warsawNow = new Date(nowDate.toLocaleString("en-US", { timeZone: "Europe/Warsaw" }));
  if (isCron && warsawNow.getHours() !== 6) {
    return {
      skill: 'competitor-news-monitor',
      action: 'scan',
      mode: 'skipped',
      reason: 'not-0600-warsaw',
      processedAt: nowDate.toISOString(),
    };
  }

  const { forceRefresh = false, targetCount = 100, sources = null } = payload || {};
  const db = env.DB;
  const now = nowDate.toISOString();
  const today = warsawDateKey();

  // Nếu không forceRefresh, kiểm tra cache hôm nay (đã chạy trong ngày)
    if (!forceRefresh && db) {
      try {
      const cached = await db
        .prepare(
          `SELECT * FROM hot_hit_cache WHERE fetched_at LIKE ? ORDER BY score DESC LIMIT ?`
        )
        .bind(`${today}%`, targetCount)
        .all();
      if (cached.results && cached.results.length >= targetCount) {
        return {
          skill: 'competitor-news-monitor',
          action: 'scan',
          mode: 'cache-hit',
          date: today,
          total: cached.results.length,
          target: targetCount,
          sources_used: [],
          products: cached.results.map((r) => ({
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
          })),
          cached_at: cached.results[0]?.fetched_at || now,
          processedAt: now,
        };
      }
    } catch {
      // Bảng chưa tồn tại, tiếp tục quét mới
    }
  }

  const sourceList = (sources || COMPETITOR_SOURCES.map((s) => s.name));
  const sourceMap = Object.fromEntries(COMPETITOR_SOURCES.map((s) => [s.name, s]));
  const activeSources = COMPETITOR_SOURCES.filter((s) => sourceList.includes(s.name));

  // Quét tất cả nguồn song hiệu (batching, không quá tải)
  const allProducts = [];
  const workingSources = [];
  const failedSources = [];

  for (const src of activeSources) {
    try {
      const products = await scrapeSource(src);
      if (products.length > 0) {
        allProducts.push(...products);
        workingSources.push(src.name);
      } else {
        failedSources.push(src.name);
      }
    } catch (err) {
      failedSources.push(src.name);
      console.log(`[competitor-news-monitor] Lỗi nguồn ${src.name}: ${err.message}`);
    }
  }

  // Zero-Empty Fallback: nếu không đủ sản phẩm từ web, kết hợp catalog hiện có
  let finalProducts = allProducts;
  if (db && finalProducts.length < targetCount) {
    const needed = targetCount - finalProducts.length;
    const catalogFallback = await getCatalogFallback(db, needed);
    // Loại bỏ trùng SKU
    const existingSkus = new Set(finalProducts.map((p) => p.sku));
    const newCatalog = catalogFallback.filter((p) => !existingSkus.has(p.sku));
    finalProducts = [...finalProducts, ...newCatalog];
  }

  // Chấm điểm bằng Gemini (nếu có AI binding)
  if (env.AI && finalProducts.length > 0) {
    finalProducts = await geminiScoreProducts(finalProducts, env);
  }

  // Sắp xếp theo điểm giảm dần, lấy top targetCount
  finalProducts.sort((a, b) => (b.score || 0) - (a.score || 0));
  finalProducts = finalProducts.slice(0, targetCount);

  // Đảm bảo status
  for (const p of finalProducts) {
    if (!p.status) p.status = "Chưa đăng";
  }

  // Lưu cache vào D1
  let cached = false;
  if (db) {
    cached = await cacheHotHitProducts(db, finalProducts);
  }

  return {
    skill: 'competitor-news-monitor',
    action: 'scan',
    mode: 'live-scan',
    date: today,
    total: finalProducts.length,
    target: targetCount,
    sources_used: workingSources,
    sources_failed: failedSources,
    zero_empty_fallback_used: finalProducts.length > allProducts.length,
    products: finalProducts,
    cached,
    processedAt: now,
  };
});

// ---------------------------------------------------------------------------
// Tự động nạp mọi skill module trong thư mục skills/ (trừ chính file này)
// ---------------------------------------------------------------------------

export async function autoLoadSkills(skillsDirUrl) {
  try {
    const mod = await import(skillsDirUrl + 'index.js');
    if (mod && typeof mod.registerAll === 'function') {
      await mod.registerAll(registerSkill);
    }
  } catch {
    // Không có skills/index.js — bỏ qua, không làm sập Worker
    console.log('[Skill Manager] Không tìm thấy skills/index.js, chỉ dùng skill cốt lõi.');
  }
}

// ---------------------------------------------------------------------------
// Bộ định tuyến an toàn: CHỈ xử lý đường dẫn /api/skills/*
// ---------------------------------------------------------------------------

export async function handleSkillRoute(request, env, ctx) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/skills/')) {
    return null;
  }

  if (url.pathname === '/api/skills/health') {
    return Response.json({
      ok: true,
      loadedSkills: Array.from(SKILL_REGISTRY.keys()),
      timestamp: new Date().toISOString()
    });
  }

  // Image proxy: tránh chặn hotlink / CORS khi hiển thị ảnh từ nguồn sỉ ngoài
  if (url.pathname === '/api/skills/image-proxy') {
    return handleImageProxy(request, env);
  }

  const skillName = url.pathname.replace('/api/skills/', '').replace(/\/+$/, '');
  const handler = SKILL_REGISTRY.get(skillName);

  if (!handler) {
    return Response.json(
      { ok: false, error: `Skill '${skillName}' chưa được đăng ký` },
      { status: 404 }
    );
  }

  try {
    const payload = request.method === 'POST' ? await request.json().catch(() => ({})) : {};
    payload._skill_path = skillName;
    payload._skill_subpath = url.pathname.replace(`/api/skills/${skillName}`, '').replace(/^\/+/, '');
    const result = await handler(payload, env, ctx);
    return Response.json({ ok: true, data: result });
  } catch (err) {
    console.error(`[Skill Error] ${skillName}:`, err);
    return Response.json(
      { ok: false, skill: skillName, fallback: true, message: err?.message || 'Skill execution failed' },
      { status: 200 }
    );
  }
}

// ---------------------------------------------------------------------------
// Chạy tự động theo lịch Cron của Cloudflare
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Xuất hàm handler để worker gọi trực tiếp (tránh tạo request ảo)
// ---------------------------------------------------------------------------

export const b2bWholesaleOpsHandler = SKILL_REGISTRY.get('b2b-wholesale-ops');
export const competitorNewsMonitorHandler = SKILL_REGISTRY.get('competitor-news-monitor');

// Helper: gọi skill handler trực tiếp với try/catch
export async function callSkill(name, payload, env, ctx) {
  const handler = SKILL_REGISTRY.get(name);
  if (!handler) return { ok: false, error: `Skill '${name}' chưa đăng ký` };
  try {
    const result = await handler(payload, env, ctx);
    return { ok: true, data: result };
  } catch (err) {
    console.error(`[Skill Error] ${name}:`, err);
    return { ok: false, error: err?.message || 'Skill execution failed' };
  }
}

export async function runScheduledSkills(event, env, ctx, settings) {
  for (const [name, handler] of SKILL_REGISTRY.entries()) {
    // competitor-news-monitor scrapes 6 sites sequentially and exceeds Free Tier 10ms CPU;
    // scheduled scraping runs on GitHub Actions (daily-scrape-zero-vps.yml). Manual calls still work.
    if (name === 'competitor-news-monitor') {
      continue;
    }
    try {
      await handler(
        { trigger: 'cron', cron: event ? event.cron : 'manual', settings },
        env,
        ctx,
      );
    } catch (err) {
      console.error(`[Cron Skill Error] ${name}:`, err);
    }
  }
}

// ============================================================================
// Image proxy: fetch ảnh từ URL ngoài và trả về với CORS header an toàn
// ============================================================================

const ALLOWED_IMAGE_PROXY_HOSTS = new Set([
  "mixhurtwolka.shop",
  "www.mixhurtwolka.shop",
  "images.unsplash.com",
  ...COMPETITOR_SOURCES.map((s) => {
    try {
      return new URL(s.url).hostname.toLowerCase();
    } catch {
      return "";
    }
  }).filter(Boolean),
]);

function isAllowedProxyHost(hostname, env) {
  const host = String(hostname || "").toLowerCase();
  if (!host || host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".local")) {
    return false;
  }
  if (ALLOWED_IMAGE_PROXY_HOSTS.has(host)) return true;
  for (const allowed of ALLOWED_IMAGE_PROXY_HOSTS) {
    if (host.endsWith(`.${allowed}`)) return true;
  }
  const extra = String(env?.ALLOWED_PROXY_HOSTS || "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return extra.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

async function handleImageProxy(request, env) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return Response.json({ ok: false, error: "Chỉ hỗ trợ GET" }, { status: 405 });
  }
  const url = new URL(request.url);
  const targetUrl = url.searchParams.get("url");
  if (!targetUrl) {
    return Response.json({ ok: false, error: "Thiếu tham số url" }, { status: 400 });
  }

  let parsed;
  try {
    parsed = new URL(targetUrl);
    if (!["http:", "https:"].includes(parsed.protocol)) {
      return Response.json({ ok: false, error: "Chỉ hỗ trợ http/https" }, { status: 400 });
    }
  } catch {
    return Response.json({ ok: false, error: "URL không hợp lệ" }, { status: 400 });
  }

  if (!isAllowedProxyHost(parsed.hostname, env)) {
    return Response.json({ ok: false, error: "Tên miền nguồn ảnh không nằm trong danh sách cho phép" }, { status: 403 });
  }

  try {
    const res = await fetchWithTimeout(parsed.toString(), {
      redirect: "manual",
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        "Referer": "https://mixhurtwolka.shop/",
        "Accept": "image/*,*/*",
      },
    }, 15000);

    if (res.status >= 300 && res.status < 400) {
      return Response.json({ ok: false, error: "Không cho phép redirect từ nguồn ảnh" }, { status: 502 });
    }

    if (!res.ok) {
      return Response.json({ ok: false, error: `Nguồn ảnh trả về ${res.status}` }, { status: 502 });
    }

    const contentType = res.headers.get("content-type") || "image/jpeg";
    if (!contentType.startsWith("image/")) {
      return Response.json({ ok: false, error: "Nội dung không phải ảnh" }, { status: 400 });
    }

    const arrayBuffer = await res.arrayBuffer();
    const maxBytes = 5 * 1024 * 1024; // 5MB
    if (arrayBuffer.byteLength > maxBytes) {
      return Response.json({ ok: false, error: "Ảnh quá lớn" }, { status: 413 });
    }

    return new Response(arrayBuffer, {
      status: 200,
      headers: {
        "content-type": contentType,
        "cache-control": "public, max-age=86400",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (err) {
    return Response.json(
      { ok: false, error: err?.message || "Lỗi proxy ảnh" },
      { status: 502 }
    );
  }
}

export { handleImageProxy };
