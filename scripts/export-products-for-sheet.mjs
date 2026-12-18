#!/usr/bin/env node
// scripts/export-products-for-sheet.mjs
// Xuat toan bo san pham tu D1 production + extra-products.json ra CSV cho Google Sheet
// Chi doc (read-only), KHONG ghi vao D1.
// Run: node scripts/export-products-for-sheet.mjs [--blank-formulas]

import fs from "fs";
import path from "path";
import { execSync } from "child_process";

const BLANK_FORMULAS = process.argv.includes("--blank-formulas");

const JSON_PATH = path.resolve("public/pimg/extra-products.json");
const OUT_DIR = path.resolve("exports");
const OUT_FILE = path.resolve(OUT_DIR, "mixhurtwolka-master-products.csv");

function sqlEscape(s) {
  return String(s ?? "").replace(/'/g, "''");
}

function csvField(s) {
  const v = String(s ?? "");
  if (v.includes(",") || v.includes('"') || v.includes("\n") || v.includes("\r")) {
    return '"' + v.replace(/"/g, '""') + '"';
  }
  return v;
}

// ---------- 1. Doc D1 production (read-only) ----------
console.log("Dang doc D1 production (read-only)...");
let d1Rows = [];
try {
  const out = execSync(
    "npx wrangler d1 execute mixhurtwolka-db --remote --command=\"SELECT id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at FROM products ORDER BY sku;\"",
    { stdio: ["pipe", "pipe", "pipe"], timeout: 180000 }
  ).stdout.toString();
  const parsed = JSON.parse(out);
  d1Rows = parsed.results || [];
  console.log(`  D1: ${d1Rows.length} san pham`);
} catch (err) {
  console.error("  LOI doc D1:", err.message);
  process.exit(1);
}

// ---------- 2. Doc extra-products.json ----------
console.log("Dang doc extra-products.json...");
let extraRows = [];
try {
  extraRows = JSON.parse(fs.readFileSync(JSON_PATH, "utf-8"));
  console.log(`  extra-products.json: ${extraRows.length} san pham`);
} catch (err) {
  console.error("  LOI doc extra-products.json:", err.message);
  process.exit(1);
}

// ---------- 3. Hop nhat & khoi tru theo UPPER(TRIM(sku)) ----------
const bySku = new Map();

function normalizeSku(s) {
  return String(s ?? "").trim().toUpperCase();
}

function normStock(s) {
  const v = String(s ?? "").trim().toLowerCase();
  if (v === "wyprzedany" || v === "wyprzedany" || v === "wyprzedany") return "HẾT HÀNG";
  if (v === "ostatnie sztuki" || v === "ostatnie sztuki") return "SẮP HẾT";
  if (v === "dostępny") return "CÒN HÀNG";
  return "HỎI KHO";
}

function normStockStatus(stock, stockStatus) {
  if (stockStatus && stockStatus.trim()) return stockStatus.trim();
  return normStock(stock);
}

function addRow(row, sourceOrigin) {
  const skuUpper = normalizeSku(row.sku);
  if (!skuUpper) return;
  const existing = bySku.get(skuUpper);
  if (existing) {
    // Uu ban ban ghi trong D1 neu trung SKU
    if (sourceOrigin === "D1_DB" && existing.source_origin !== "D1_DB") {
      bySku.set(skuUpper, { ...row, source_origin: "D1_DB" });
    }
    return;
  }
  bySku.set(skuUpper, { ...row, source_origin });
}

d1Rows.forEach((r) => addRow(r, "D1_DB"));
extraRows.forEach((r) => addRow(r, "EXTRA_JSON"));

const merged = Array.from(bySku.values());
console.log(`  Sau khi hop nhat: ${merged.length} san pham (khong trung SKU)`);

// ---------- 4. Xuat CSV UTF-8 co BOM ----------
fs.mkdirSync(OUT_DIR, { recursive: true });

const BOM = "\uFEFF";
const headers = [
  "sku_upper", "id", "sku", "name", "name_pl", "category", "source_origin",
  "pack_size", "units_per_pack", "pack_price", "unit_price_auto",
  "min_floor_price", "currency", "variant", "badge", "description",
  "stock", "stock_status", "is_published", "sort_order", "image_url",
  "full_image_url", "created_at", "updated_at", "bot_reply_mode",
  "bot_keywords", "bot_note", "bot_check_status", "sync_action",
  "sync_status", "last_synced_at", "sync_error", "internal_note",
];

const lines = [];
lines.push(BOM + headers.join(","));

const nowISO = new Date().toISOString();

for (const p of merged) {
  const skuUpper = normalizeSku(p.sku);
  const id = p.id || "";
  const sku = p.sku || "";
  const name = p.name || "";
  const name_pl = ""; // chua co cot trong D1/JSON
  const category = p.category || "";
  const source_origin = p.source_origin || "";
  const pack_size = Number(p.pack_size || 0) || 0;
  const pack_price = Number(p.pack_price || 0);
  const units_per_pack = pack_size > 0 ? pack_size : 1; // heuristic tu pack_size
  const unit_price_auto = pack_size > 0 && pack_price > 0
    ? Math.round((pack_price / pack_size) * 100) / 100
    : "";
  const min_floor_price = ""; // chua co cot trong D1
  const currency = "PLN";
  const variant = p.variant || "";
  const badge = p.badge || "";
  const description = p.description || "";
  const stock = p.stock || "";
  const stock_status = normStockStatus(stock, "");
  const is_published = Number(p.is_published || 1) === 1 ? 1 : 0;
  const sort_order = Number(p.sort_order || 0) || 0;
  const image_url = p.image_url || "";
  const hasBase64 = /data:image/i.test(image_url) || /base64/i.test(image_url);
  const full_image_url = BLANK_FORMULAS
    ? ""
    : (image_url && !hasBase64
      ? image_url.startsWith("http")
        ? image_url
        : `https://mixhurtwolka.shop${image_url.startsWith("/") ? "" : "/"}${image_url}`
      : "");
  const created_at = p.created_at || "";
  const updated_at = p.updated_at || "";
  const bot_reply_mode = "ASK_ADMIN";
  const bot_keywords = "";
  const bot_note = "";
  const bot_check_status = ""; // BLANK_FORMULAS hoac chua tinh
  const sync_action = "KEEP";
  const sync_status = source_origin === "D1_DB" ? "DA DONG BO" : "CHO PUSH TU D1";
  const last_synced_at = nowISO;
  const sync_error = "";
  const internal_note = hasBase64 ? "CANH BAO: anh chua base64, da bo trong CSV" : "";

  if (hasBase64) {
    console.warn(`  CANH BAO: ${skuUpper} anh chua base64, da bo trong full_image_url`);
  }

  lines.push(csvField(skuUpper) + "," +
    csvField(id) + "," +
    csvField(sku) + "," +
    csvField(name) + "," +
    csvField(name_pl) + "," +
    csvField(category) + "," +
    csvField(source_origin) + "," +
    csvField(pack_size) + "," +
    csvField(units_per_pack) + "," +
    csvField(pack_price) + "," +
    csvField(unit_price_auto) + "," +
    csvField(min_floor_price) + "," +
    csvField(currency) + "," +
    csvField(variant) + "," +
    csvField(badge) + "," +
    csvField(description) + "," +
    csvField(stock) + "," +
    csvField(stock_status) + "," +
    csvField(is_published) + "," +
    csvField(sort_order) + "," +
    csvField(image_url) + "," +
    csvField(full_image_url) + "," +
    csvField(created_at) + "," +
    csvField(updated_at) + "," +
    csvField(bot_reply_mode) + "," +
    csvField(bot_keywords) + "," +
    csvField(bot_note) + "," +
    csvField(bot_check_status) + "," +
    csvField(sync_action) + "," +
    csvField(sync_status) + "," +
    csvField(last_synced_at) + "," +
    csvField(sync_error) + "," +
    csvField(internal_note));
}

fs.writeFileSync(OUT_FILE, lines.join("\n"), { encoding: "utf-8" });
console.log(`\nDa xuat: ${OUT_FILE}`);
console.log(`Tong so dong (tru tieu de): ${lines.length - 1}`);

// Thong ke theo category
const catStats = {};
for (const p of merged) {
  const c = p.category || "Khac";
  catStats[c] = (catStats[c] || 0) + 1;
}
console.log("\nThong ke theo category:");
for (const [c, n] of Object.entries(catStats).sort((a, b) => b[1] - a[1])) {
  console.log(`  ${c}: ${n}`);
}

// Thong ke theo is_published
const pubCount = merged.filter((p) => Number(p.is_published || 1) === 1).length;
console.log(`\nDa dang (is_published=1): ${pubCount}`);
console.log(`Chua dang (is_published=0): ${merged.length - pubCount}`);
