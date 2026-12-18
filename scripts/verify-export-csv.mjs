#!/usr/bin/env node
// scripts/verify-export-csv.mjs
// Kiem tra file CSV xuat tu scripts/export-products-for-sheet.mjs
// Run: node scripts/verify-export-csv.mjs [file.csv]

import fs from "fs";
import path from "path";

const FILE = process.argv[2] || path.resolve("exports/mixhurtwolka-master-products.csv");

if (!fs.existsSync(FILE)) {
  console.error("Khong tim thay file:", FILE);
  process.exit(1);
}

const raw = fs.readFileSync(FILE, "utf-8");
// Bo BOM neu co
const text = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);

const headerLine = lines[0];
const headers = headerLine.split(",").map((h) => h.replace(/^"|"$/g, ""));

console.log("File:", FILE);
console.log("So cot tieu de:", headers.length);
console.log("So dong du lieu (khong gom tieu de):", lines.length - 1);

// Kiem tra du 33 cot A:AG
const EXPECTED = [
  "sku_upper", "id", "sku", "name", "name_pl", "category", "source_origin",
  "pack_size", "units_per_pack", "pack_price", "unit_price_auto",
  "min_floor_price", "currency", "variant", "badge", "description",
  "stock", "stock_status", "is_published", "sort_order", "image_url",
  "full_image_url", "created_at", "updated_at", "bot_reply_mode",
  "bot_keywords", "bot_note", "bot_check_status", "sync_action",
  "sync_status", "last_synced_at", "sync_error", "internal_note",
];

let missing = EXPECTED.filter((h) => !headers.includes(h));
let extra = headers.filter((h) => !EXPECTED.includes(h));
if (missing.length) {
  console.error("THIEU cot:", missing.join(", "));
} else {
  console.log("Du 33 cot A:AG (khong thieu, khong thua)");
}
if (extra.length) {
  console.error("Cot THUA:", extra.join(", "));
}

// Kiem tra khong trung sku_upper
const skuUppers = new Set();
let dupSkus = 0;
for (let i = 1; i < lines.length; i++) {
  const cols = parseCSVLine(lines[i]);
  const skuUpper = cols[0] || "";
  if (skuUppers.has(skuUpper)) {
    dupSkus++;
  } else {
    skuUppers.add(skuUpper);
  }
}
if (dupSkus > 0) {
  console.error(`CO ${dupSkus} sku_upper TRUNG`);
} else {
  console.log("Khong co sku_upper trung lap");
}

// Kiem tra khong chua base64 / data:image
let base64Count = 0;
let vatCount = 0;
for (let i = 1; i < lines.length; i++) {
  const lineUpper = lines[i].toUpperCase();
  if (lineUpper.includes("DATA:IMAGE") || lineUpper.includes("BASE64")) {
    base64Count++;
  }
  if (lineUpper.includes("VAT")) {
    vatCount++;
  }
}
if (base64Count > 0) {
  console.error(`CO ${base64Count} dong chua anh base64 / data:image`);
} else {
  console.log("Khong co anh base64 / data-image");
}
if (vatCount > 0) {
  console.error(`CO ${vatCount} dong chua chu "VAT"`);
} else {
  console.log("Khong co chu VAT");
}

// Thong ke
let pubCount = 0;
let unpCount = 0;
const catStats = {};
const sourceStats = {};
for (let i = 1; i < lines.length; i++) {
  const cols = parseCSVLine(lines[i]);
  const isPub = cols[18] || ""; // is_published (chi muc 18)
  const cat = cols[5] || "Khac"; // category (chi muc 5)
  const src = cols[6] || "Khong xac dinh"; // source_origin (chi muc 6)
  if (isPub === "1") pubCount++; else unpCount++;
  catStats[cat] = (catStats[cat] || 0) + 1;
  sourceStats[src] = (sourceStats[src] || 0) + 1;
}

console.log("\n--- Thong ke ---");
console.log("Da dang (is_published=1):", pubCount);
console.log("Chua dang (is_published=0):", unpCount);
console.log("\nTheo category:");
for (const [c, n] of Object.entries(catStats).sort((a, b) => b[1] - a[1])) {
  console.log(`  ${c}: ${n}`);
}
console.log("\nTheo source_origin:");
for (const [s, n] of Object.entries(sourceStats)) {
  console.log(`  ${s}: ${n}`);
}

function parseCSVLine(line) {
  const cols = [];
  let i = 0;
  let cur = "";
  let inQuotes = false;
  while (i < line.length) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          cur += '"';
          i += 2;
        } else {
          inQuotes = false;
          i++;
        }
      } else {
        cur += ch;
        i++;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
        i++;
      } else if (ch === ",") {
        cols.push(cur);
        cur = "";
        i++;
      } else {
        cur += ch;
        i++;
      }
    }
  }
  cols.push(cur);
  return cols.map((c) => c.replace(/^"|"$/g, ""));
}
