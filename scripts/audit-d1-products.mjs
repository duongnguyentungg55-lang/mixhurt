#!/usr/bin/env node
// scripts/audit-d1-products.mjs
// Kiem tra & bao chi tiet san pham trong D1 production so voi extra-products.json.
// CHI DOC (read-only), KHONG xoa du lieu cu.
// Run: node scripts/audit-d1-products.mjs [db-name]
// Yeu cau: wrangler da login de doc D1 --remote (neu khong, chi bao cao tu extra-products.json).

import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";

const DB_NAME = process.argv[2] || "mixhurtwolka-db";
const JSON_PATH = path.resolve("public/pimg/extra-products.json");

function wrangler(cmd) {
  return execFileSync(
    "npx",
    ["wrangler", "d1", "execute", DB_NAME, "--remote", "--json", "--command", cmd],
    {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 50 * 1024 * 1024,
      timeout: 180000,
    },
  );
}

function normSku(s) {
  return String(s ?? "").trim().toUpperCase();
}

async function main() {
  console.log("========================================");
  console.log("  AUDIT D1 PRODUCTS — " + DB_NAME);
  console.log("  " + new Date().toISOString());
  console.log("========================================");
  console.log("");

  // ---------- 1. Doc extra-products.json (local) ----------
  console.log("[1] Doc extra-products.json (local)...");
  let extra = [];
  try {
    extra = JSON.parse(fs.readFileSync(JSON_PATH, "utf-8"));
    console.log(`   Tong so san pham trong extra-products.json: ${extra.length}`);
  } catch (err) {
    console.error("   LOI doc extra-products.json:", err.message);
    process.exit(1);
  }

  const extraBySku = new Map();
  let extraMissingSku = 0;
  for (const p of extra) {
    const sku = normSku(p.sku);
    if (!sku) { extraMissingSku++; continue; }
    extraBySku.set(sku, p);
  }
  console.log(`   Co SKU hop le: ${extraBySku.size} | Thieu SKU: ${extraMissingSku}`);

  // ---------- 2. Doc D1 remote ----------
  console.log("");
  console.log("[2] Doc D1 production (--remote)...");
  let d1Rows = [];
  let d1Error = null;
  try {
    const out = wrangler(
      "SELECT id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at, is_published FROM products ORDER BY sku;",
    );
    const parsed = JSON.parse(out);
    d1Rows = (Array.isArray(parsed) ? parsed[0]?.results : parsed?.results) || [];
    console.log(`   Tong so san pham trong D1 remote: ${d1Rows.length}`);
  } catch (err) {
    d1Error = err.message;
    console.warn(`   KHONG DOC DUOC D1 remote: ${d1Error}`);
    console.warn("   (Can wrangler login hoac CLOUDFLARE_API_TOKEN. Tiep tuc bao cao chi tu extra-products.json.)");
  }

  if (d1Rows.length) {
    const bySku = new Map();
    let unpublished = 0;
    let missingIsPublished = 0;
    let nullSku = 0;
    const dupSkus = new Map();

    for (const r of d1Rows) {
      const sku = normSku(r.sku);
      if (!sku) { nullSku++; continue; }
      if (bySku.has(sku)) {
        const prev = bySku.get(sku);
        dupSkus.set(sku, [prev.id, r.id]);
      } else {
        bySku.set(sku, r);
      }
      if (r.is_published === 0 || r.is_published === null) unpublished++;
      if (r.is_published === null) missingIsPublished++;
    }

    console.log(`   Co SKU hop le: ${bySku.size} | Null SKU: ${nullSku} | Trung SKU: ${dupSkus.size}`);
    console.log(`   is_published = 0 hoac NULL: ${unpublished} (khong hien thi tren web neu = 0)`);
    console.log(`   is_published = NULL: ${missingIsPublished} (can backfill)`);

    if (dupSkus.size) {
      console.log("");
      console.log("   CANH BAO: Trung SKU (co the loi UNIQUE khi import):");
      let i = 0;
      for (const [sku, ids] of dupSkus.entries()) {
        if (i++ >= 10) break;
        console.log(`     ${sku}: ${ids.join(", ")}`);
      }
      if (dupSkus.size > 10) console.log(`     ... con ${dupSkus.size - 10} SKU khac`);
    }

    // ---------- 3. So sanh D1 vs extra-products.json ----------
    console.log("");
    console.log("[3] Doi soach D1 remote vs extra-products.json (theo SKU)...");

    const d1Skus = new Set(bySku.keys());
    const extraSkus = new Set(extraBySku.keys());

    const inD1NotInExtra = [...d1Skus].filter((s) => !extraSkus.has(s));
    const inExtraNotInD1 = [...extraSkus].filter((s) => !d1Skus.has(s));
    const inBoth = [...d1Skus].filter((s) => extraSkus.has(s));

    console.log(`   Co trong ca D1 va extra-products.json: ${inBoth.length}`);
    console.log(`   Co trong D1 nhung khong co trong extra-products.json: ${inD1NotInExtra.length}`);
    console.log(`   Co trong extra-products.json nhung THIEU trong D1: ${inExtraNotInD1.length}`);

    // San pham co anh nhung thieu trong D1
    const missingWithImage = inExtraNotInD1.filter((sku) => {
      const p = extraBySku.get(sku);
      return p && p.imageUrl && p.imageUrl.trim().length > 0;
    });
    console.log(`   Trong so do, ${missingWithImage.length} san pham co imageUrl nhung chua co trong D1`);

    // Xuat danh sach SKU thieu vao file
    const missingFile = path.resolve("scripts/backups", `missing-products-${DB_NAME}-${new Date().toISOString().slice(0,10)}.json`);
    fs.mkdirSync(path.dirname(missingFile), { recursive: true });
    const missingDetail = inExtraNotInD1.map((sku) => {
      const p = extraBySku.get(sku);
      return {
        sku: p?.sku,
        id: p?.id,
        name: p?.name,
        category: p?.category,
        image_url: p?.imageUrl || "",
        pack_size: p?.packSize || 1,
        pack_price: p?.packPrice || 0,
      };
    });
    fs.writeFileSync(missingFile, JSON.stringify({ count: missingDetail.length, products: missingDetail }, null, 2), { encoding: "utf-8" });
    console.log(`   Da xuat danh sach san pham thieu: ${missingFile}`);

    // San pham trong D1 nhung is_published=0 (an)
    const hiddenButInExtra = inBoth.filter((sku) => {
      const r = bySku.get(sku);
      return r && (r.is_published === 0 || r.is_published === null);
    });
    console.log("");
    console.log(`   San pham co trong D1 nhung an (is_published=0/NULL) va cung co trong extra-products.json: ${hiddenButInExtra.length}`);

    // San pham moi nhat trong D1
    const sortedByDate = [...d1Rows].sort((a, b) => Number(b.created_at || 0) - Number(a.created_at || 0));
    console.log("");
    console.log("   5 san pham tao moi nhat trong D1:");
    for (const r of sortedByDate.slice(0, 5)) {
      console.log(`     ${r.created_at} | ${r.sku} | ${r.name} | is_published=${r.is_published}`);
    }
  } else {
    console.log("");
    console.log("[3] Bo qua doi soach (khong doc duoc D1 remote).");
  }

  console.log("");
  console.log("========================================");
  console.log("  KET LUAN & KIEN NGHY");
  console.log("========================================");
  console.log("- Neu so luong D1 it hon extra-products.json nhieu => can import bo sung.");
  console.log("- Neu is_published = 0 nhieu => web khong hien thi (query WHERE is_published = 1).");
  console.log("- Chay: node scripts/sync-d1-products-safe.mjs de bo sung san pham thieu (khong xoa du lieu cu).");
  console.log("- Chay: node scripts/backup-d1-remote.mjs truoc khi nao thao tac ghi D1 production.");
}

main();
