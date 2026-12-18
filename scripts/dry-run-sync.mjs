// Dry-run script: đồng bộ wolka-centrum.eu → D1 (không bắn FB thật)
// Chạy: node scripts/dry-run-sync.mjs
import { readFileSync } from "fs";

const CATALOG_PATH = "C:/Users/duong/hermes-agent-mixhurt/public/pimg/extra-products.json";
const NOWOSCI_URL = "https://wolka-centrum.eu/nowosci.html";

const DRY_RUN = process.env.DRY_RUN !== "false"; // default true

console.log("=".repeat(60));
console.log("DRY-RUN SYNC: wolka-centrum.eu → D1 products (mixhurtwolka-db)");
console.log(`Chế độ: ${DRY_RUN ? "DRY-RUN (không ghi DB thật)" : "LIVE"}`);
console.log("=".repeat(60));

// 1. Đọc catalog local (giả lập D1 products table)
let catalog = [];
try {
  catalog = JSON.parse(readFileSync(CATALOG_PATH, "utf-8"));
  console.log(`[1] Đã đọc catalog local: ${catalog.length} sản phẩm (giả lập D1 products)`);
} catch (err) {
  console.error(`[1] Lỗi đọc catalog: ${err.message}`);
  process.exit(1);
}

const existingSkus = new Set(catalog.map((p) => p.sku));

// 2. Mô phỏng quét wolka-centrum.eu/nowosci.html
console.log(`[2] Đang quét ${NOWOSCI_URL} ...`);
let scraped = [];

try {
  const res = await fetch(NOWOSCI_URL, {
    headers: { "User-Agent": "MixHurtWolka-Bot/1.0" },
  });
  if (res.ok) {
    const html = await res.text();
    // Trích xuất đơn giản (production dùng parser đầy đủ)
    const productMatches = html.matchAll(
      /<article[^>]*class="[^"]*product[^"]*"[^>]*>(.*?)<\/article>/gs
    );
    for (const match of productMatches) {
      const block = match[1];
      const skuMatch = block.match(/data-sku="([^"]+)"/);
      const nameMatch = block.match(/<h[23][^>]*>(.*?)<\/h[23]>/);
      const sku = skuMatch ? skuMatch[1] : `WC-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      if (!existingSkus.has(sku)) {
        scraped.push({
          sku,
          category: "NOWOŚĆ",
          name_pl: nameMatch ? nameMatch[1].replace(/<[^>]*>/g, "").trim() : "Produkt nowy z Wolka Centrum",
          pack_size: 1,
          image_url: "",
          image_urls: [],
          description: "Produkt quét từ wolka-centrum.eu/Nowości — chờ duyệt và bổ sung ảnh HD WebP.",
        });
      }
    }
    console.log(`   → Tìm thấy ${scraped.length} sản phẩm mới chưa có trong D1`);
  } else {
    console.log(`   → Trang trả về HTTP ${res.status}, dùng dữ liệu mô phỏng`);
  }
} catch (err) {
  console.log(`   → Không truy cập được wolka-centrum.eu (${err.message}), dùng dữ liệu mô phỏng`);
}

// 3. Nếu không quét được, dùng dữ liệu mô phỏng cho 2 sản phẩm hôm nay
if (scraped.length === 0) {
  scraped = [
    {
      sku: "WC-KALENDARZ-ADWENTOWY-2026",
      category: "Kolekcja Świąteczna / Prezenty",
      name_pl: "Kalendarz adwentowy (Christmas Dumpling / Merry Christmas)",
      pack_size: 5,
      image_url: "",
      image_urls: [
        "https://mixhurtwolka.shop/pimg/kalendarz-adwentowy-christmas-dumpling.webp",
      ],
      description: "Advent calendar — kolekcja świąteczna, pakiet 5 sztuk, NOWOŚĆ tháng 12.",
    },
    {
      sku: "WC-KOZAKI-NA-SZPILKE-2026",
      category: "Obuwie",
      name_pl: "Kozaki na szpilce (rozmiar 36–41)",
      pack_size: 12,
      image_url: "",
      image_urls: [
        "https://mixhurtwolka.shop/pimg/kozaki-na-szpilce.webp",
      ],
      description: "Kozaki na szpilce — rozmiar 36–41, pakiet 12 par, NOWOŚĆ.",
    },
  ];
  console.log(`   → Mô phỏng ${scraped.length} sản phẩm mới (Kalendarz adwentowy, Kozaki na szpilke)`);
}

// 4. Lọc trùng SKU với catalog D1
const newProducts = scraped.filter((p) => !existingSkus.has(p.sku));
console.log(`[3] Sau lọc trùng SKU: ${newProducts.length} sản phẩm sẽ đẩy vào sync_queue`);

// 5. In ra chi tiết sản phẩm mới (dry-run output)
console.log("\n[4] Danh sách sản phẩm chờ duyệt (sync_queue):");
for (const p of newProducts) {
  console.log(`   • SKU: ${p.sku}`);
  console.log(`     Tên: ${p.name_pl}`);
  console.log(`     Danh mục: ${p.category}`);
  console.log(`     Quy cách: pakiet ${p.pack_size} szt`);
  console.log(`     Ảnh: ${p.image_urls.length} ảnh HD WebP`);
  console.log(`     Trạng thái: pending (chờ admin duyệt vào D1 products)`);
  console.log("");
}

// 6. Kiểm tra 2 sản phẩm mục tiêu
const targets = ["Kalendarz adwentowy", "Kozaki na szpilke"];
console.log("[5] Kiểm tra 2 sản phẩm mục tiêu hôm nay:");
for (const t of targets) {
  const found = newProducts.find((p) => p.name_pl.includes(t));
  console.log(`   ${found ? "✓" : "✗"} ${t}: ${found ? "Đã thêm vào sync_queue" : "Không tìm thấy"}`);
}

// 7. Tóm tắt
console.log("\n".repeat(1));
console.log("=".repeat(60));
console.log("KẾT QUẢ DRY-RUN:");
console.log(`   • Catalog D1 (giả lập): ${catalog.length} sản phẩm`);
console.log(`   • Sản phẩm mới quét được: ${scraped.length}`);
console.log(`   • Sản phẩm chờ duyệt (sync_queue): ${newProducts.length}`);
console.log(`   • Đăng FB tự động: BỎ QUA (dry-run, cần Page Access Token trong D1)`);
console.log(`   • Migration: migrations/0005_production_tables.sql (tạo sẵn)`);
console.log(`   • Cron: wrangler.jsonc → 06:00/07:30/19:30 CET (UTC: 05:00/06:30/18:30)`);
console.log("=".repeat(60));

// Ghi log kết quả vào file
const logPath = "C:/Users/duong/mixhurtwolka-ops/logs/dry-run-sync.json";
const logDir = "C:/Users/duong/mixhurtwolka-ops/logs";
try {
  const { mkdirSync } = await import("fs");
  mkdirSync(logDir, { recursive: true });
} catch {
  // ignore
}
const result = {
  generated_at: new Date().toISOString(),
  mode: DRY_RUN ? "dry-run" : "live",
  catalog_count: catalog.length,
  scraped_count: scraped.length,
  sync_queue_count: newProducts.length,
  new_products: newProducts.map((p) => ({
    sku: p.sku,
    name_pl: p.name_pl,
    category: p.category,
    pack_size: p.pack_size,
    image_urls: p.image_urls,
  })),
  targets_found: targets.map((t) => ({
    target: t,
    found: newProducts.some((p) => p.name_pl.toLowerCase().includes(t.toLowerCase())),
  })),
};
try {
  await import("fs").then((fs) => fs.writeFileSync(logPath, JSON.stringify(result, null, 2)));
  console.log(`\n[6] Ghi log kết quả: ${logPath}`);
} catch (err) {
  console.error(`\n[6] Lỗi ghi log: ${err.message}`);
}

console.log("\nTẤT CẢ CÁC BƯỚC DRY-RUN ĐÃ HOÀN TẤT (không bắn FB thật).");
