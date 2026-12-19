#!/usr/bin/env node
// scripts/sync-d1-products-safe.mjs
// Dong bo an toan (idempotent): bo sung san pham thieu tu extra-products.json vao D1 production.
// KHONG xoa du lieu cu. Dung INSERT OR IGNORE / UPSERT de khong bi trung lap.
// Run: node scripts/sync-d1-products-safe.mjs [db-name] [--publish] [--dry-run]
//   --publish   : Dat is_published=1 cho san pham moi chen (de hien thi tren web)
//   --dry-run   : Chi bao cao, khong ghi vao D1
// Yeu cau: da wrangler login (co CLOUDFLARE_API_TOKEN hoac da dang nhap qua wrangler).
// Buoc 0: Chay node scripts/backup-d1-remote.mjs truoc khi chay script nay.

import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";

const DB_NAME = process.argv[2] || "mixhurtwolka-db";
const JSON_PATH = path.resolve("public/pimg/extra-products.json");
const PUBLISH = process.argv.includes("--publish");
const DRY_RUN = process.argv.includes("--dry-run");
const BATCH_SIZE = 200;

function normSku(s) {
  return String(s ?? "").trim().toUpperCase();
}

function sqlEscape(s) {
  return String(s ?? "").replace(/'/g, "''");
}

function wrangler(cmd) {
  return execFileSync(
    "npx",
    ["wrangler", "d1", "execute", DB_NAME, "--remote", "--json", "--command", cmd],
    {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 50 * 1024 * 1024,
      timeout: 300000,
    },
  );
}

function getD1Skus() {
  console.log("[2] Lay danh sach SKU hien co trong D1 remote...");
  const out = wrangler(
    "SELECT sku, is_published FROM products;",
  );
  const parsed = JSON.parse(out);
  const rows = (Array.isArray(parsed) ? parsed[0]?.results : parsed?.results) || [];
  const skus = new Set();
  const unpublished = new Set();
  for (const r of rows) {
    const sku = normSku(r.sku);
    if (sku) {
      skus.add(sku);
      if (r.is_published === 0 || r.is_published === null) unpublished.add(sku);
    }
  }
  console.log(`   Co ${skus.size} SKU trong D1 | ${unpublished.size} SKU chua dang (is_published=0/NULL)`);
  return { skus, unpublished };
}

function readExtra() {
  console.log("[1] Doc extra-products.json (local)...");
  const extra = JSON.parse(fs.readFileSync(JSON_PATH, "utf-8"));
  console.log(`   Tong so san pham trong extra-products.json: ${extra.length}`);
  return extra;
}

function buildInsert(p, isPublished) {
  const id = sqlEscape(String(p.id || ""));
  const sku = sqlEscape(String(p.sku || ""));
  const category = sqlEscape(String(p.category || ""));
  const name = sqlEscape(String(p.name || ""));
  const packSize = Number(p.packSize || 1);
  const rawPrice = Number(p.packPrice || 0);
  const packPrice = rawPrice > 0 ? rawPrice : 0.01;
  const effectivePublished = rawPrice > 0 && isPublished ? 1 : 0;
  const variant = sqlEscape(String(p.variant || ""));
  const badge = sqlEscape(String(p.badge || ""));
  const stock = sqlEscape(String(p.stock || "Dostępny"));
  const imageUrl = sqlEscape(String(p.imageUrl || ""));
  const desc = sqlEscape(String(p.desc || ""));
  const sortOrder = Number(p.sortOrder || 0);
  const createdAt = Number(p.createdAt || Date.now());
  const updatedAt = Number(p.updatedAt || Date.now());
  return `INSERT OR IGNORE INTO products (id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at, is_published) VALUES ('${id}', '${sku}', '${category}', '${name}', ${packSize}, ${packPrice}, '${variant}', '${badge}', '${stock}', '${imageUrl}', '${desc}', ${sortOrder}, ${createdAt}, ${updatedAt}, ${effectivePublished});`;
}

async function main() {
  console.log("========================================");
  console.log("  SYNC D1 PRODUCTS (SAFE / IDEMPOTENT)");
  console.log("  " + new Date().toISOString());
  console.log("  DB: " + DB_NAME);
  console.log("  Publish: " + PUBLISH + " | Dry-run: " + DRY_RUN);
  console.log("========================================");
  console.log("");

  if (DRY_RUN) {
    console.log("CHE DO DRY-RUN: khong ghi du lieu vao D1.");
    console.log("");
  }

  // Buoc 1: Doc extra-products.json
  const extra = readExtra();
  const extraBySku = new Map();
  for (const p of extra) {
    const sku = normSku(p.sku);
    if (sku) extraBySku.set(sku, p);
  }
  console.log(`   Co ${extraBySku.size} san pham co SKU hop le.`);

  // Buoc 2: Lay SKU hien co trong D1
  let d1Skus, d1Unpublished;
  try {
    ({ skus: d1Skus, unpublished: d1Unpublished } = getD1Skus());
  } catch (err) {
    console.error("KHONG THE DOC D1 REMOTE:", err.message);
    console.error("Can wrangler login hoac CLOUDFLARE_API_TOKEN. Thoat.");
    process.exit(1);
  }

  // Buoc 3: Tim san pham thieu
  const missing = [];
  for (const [sku, p] of extraBySku.entries()) {
    if (!d1Skus.has(sku)) missing.push(p);
  }
  console.log("");
  console.log("[3] San pham co trong extra-products.json nhung THIEU trong D1: " + missing.length);

  // San pham co trong D1 nhung chua dang (is_published=0)
  const hiddenInD1 = [...d1Unpublished].filter((sku) => extraBySku.has(sku));
  console.log("   San pham co trong D1 nhung chua dang (is_published=0) va co trong extra-products.json: " + hiddenInD1.length);

  if (missing.length === 0 && hiddenInD1.length === 0) {
    console.log("");
    console.log("KHONG CO SAN PHAM NAO CAN BO SUNG. D1 da dong bo.");
    return;
  }

  // Xuat danh sach missing
  const missingFile = path.resolve("scripts/backups", `sync-missing-${DB_NAME}-${new Date().toISOString().slice(0, 13)}.json`);
  fs.mkdirSync(path.dirname(missingFile), { recursive: true });
  fs.writeFileSync(
    missingFile,
    JSON.stringify({
      db: DB_NAME,
      at: new Date().toISOString(),
      publish: PUBLISH,
      missing_count: missing.length,
      hidden_count: hiddenInD1.length,
      products: missing.map((p) => ({
        sku: p.sku, id: p.id, name: p.name, category: p.category,
        image_url: p.imageUrl, pack_size: p.packSize, pack_price: p.packPrice,
      })),
    }, null, 2),
    { encoding: "utf-8" },
  );
  console.log(`   Da xuat danh sach can bo sung: ${missingFile}`);

  if (DRY_RUN) {
    console.log("");
    console.log("DRY-RUN HOAN TAT (khong ghi D1).");
    console.log("De ghi thuc te, chay lai khong co --dry-run.");
    return;
  }

  // Buoc 4: Bo sung san pham thieu (batch INSERT OR IGNORE)
  console.log("");
  console.log("[4] Chen san pham thieu vao D1 (batch size " + BATCH_SIZE + ")...");
  let inserted = 0;
  let errors = 0;
  const failBatches = [];

  for (let i = 0; i < missing.length; i += BATCH_SIZE) {
    const batch = missing.slice(i, i + BATCH_SIZE);
    const isPublished = PUBLISH ? 1 : 0; // mac du is_published=0 neu khong co --publish
    const statements = batch.map((p) => buildInsert(p, isPublished === 1));
    const sql = statements.join(" ");
    try {
      wrangler(sql);
      inserted += batch.length;
      console.log(`   Batch ${Math.floor(i / BATCH_SIZE) + 1}: ${batch.length} san pham (tong: ${inserted})`);
    } catch (err) {
      errors += batch.length;
      failBatches.push({ batch: Math.floor(i / BATCH_SIZE) + 1, count: batch.length, error: err.message });
      console.error(`   Batch ${Math.floor(i / BATCH_SIZE) + 1} THAT BAI: ${err.message}`);
    }
  }

  // Buoc 5: (Tuy chon) Dat is_published=1 cho san pham da co trong D1 nhung an
  let published = 0;
  if (PUBLISH && hiddenInD1.length > 0) {
    console.log("");
    console.log("[5] Dat is_published=1 cho " + hiddenInD1.length + " san pham da co trong D1 nhung an...");
    for (let i = 0; i < hiddenInD1.length; i += BATCH_SIZE) {
      const batch = hiddenInD1.slice(i, i + BATCH_SIZE);
      const cases = batch.map((sku) => `WHEN '${sqlEscape(sku)}' THEN 1`).join(" ");
      const whens = batch.map((sku) => `'${sqlEscape(sku)}'`).join(",");
      const sql = `UPDATE products SET is_published = CASE sku ${cases} ELSE is_published END, updated_at = ${Date.now()} WHERE sku IN (${whens});`;
      try {
        wrangler(sql);
        published += batch.length;
        console.log(`   Batch ${Math.floor(i / BATCH_SIZE) + 1}: ${batch.length} san pham (tong: ${published})`);
      } catch (err) {
        console.error(`   Batch ${Math.floor(i / BATCH_SIZE) + 1} THAT BAI: ${err.message}`);
      }
    }
  }

  console.log("");
  console.log("========================================");
  console.log("  KET QUAA SYNC");
  console.log("========================================");
  console.log(`   Chen moi: ${inserted} | Loi: ${errors}`);
  if (PUBLISH) console.log(`   Dat is_published=1: ${published}`);
  console.log(`   San pham con an (is_published=0): ${missing.length - inserted} (neu khong co --publish)`);
  console.log("");
  console.log("Luy khuyen: Sau khi xong, chay node scripts/audit-d1-products.mjs de kiem tra lai.");
  if (failBatches.length) {
    console.error("");
    console.error("CANH BAO: Co " + failBatches.length + " batch that bao. Xem chi tiet o tren.");
    process.exit(1);
  }
}

main();
