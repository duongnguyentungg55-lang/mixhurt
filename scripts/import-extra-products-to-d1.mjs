#!/usr/bin/env node
// Import extra-products.json products into D1 products table (is_published=0 by default)
// Run: node scripts/import-extra-products-to-d1.mjs

import fs from "fs";
import { execSync } from "child_process";

const JSON_PATH = "public/pimg/extra-products.json";
const BATCH_SIZE = 500;

const data = JSON.parse(fs.readFileSync(JSON_PATH, "utf-8"));
console.log(`Total products in extra-products.json: ${data.length}`);

let inserted = 0;
let skipped = 0;
let errors = 0;

for (let i = 0; i < data.length; i += BATCH_SIZE) {
  const batch = data.slice(i, i + BATCH_SIZE);
  const statements = batch.map((p) => {
    const id = String(p.id || "").replace(/'/g, "''");
    const sku = String(p.sku || "").replace(/'/g, "''");
    const category = String(p.category || "").replace(/'/g, "''");
    const name = String(p.name || "").replace(/'/g, "''");
    const packSize = Number(p.pack_size || 1);
    const packPrice = Number(p.pack_price || 0);
    const variant = String(p.variant || "").replace(/'/g, "''");
    const badge = String(p.badge || "").replace(/'/g, "''");
    const stock = String(p.stock || "Dostępny").replace(/'/g, "''");
    const imageUrl = String(p.image_url || "").replace(/'/g, "''");
    const desc = String(p.description || "").replace(/'/g, "''");
    const sortOrder = Number(p.sort_order || 0);
    const createdAt = Number(p.created_at || Date.now());
    const updatedAt = Number(p.updated_at || Date.now());

    return `INSERT OR IGNORE INTO products (id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at, is_published) VALUES ('${id}', '${sku}', '${category}', '${name}', ${packSize}, ${packPrice}, '${variant}', '${badge}', '${stock}', '${imageUrl}', '${desc}', ${sortOrder}, ${createdAt}, ${updatedAt}, 0);`;
  });

  const sql = statements.join(" ");
  try {
    execSync(`npx wrangler d1 execute mixhurtwolka-db --remote --command="${sql}"`, {
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 120000,
    });
    inserted += batch.length;
    console.log(`Batch ${Math.floor(i / BATCH_SIZE) + 1}: inserted ${batch.length} products (total: ${inserted})`);
  } catch (err) {
    errors += batch.length;
    console.error(`Batch ${Math.floor(i / BATCH_SIZE) + 1} FAILED:`, err.message);
  }
}

console.log(`\nDone: inserted=${inserted}, skipped=${skipped}, errors=${errors}`);
