// Deduplicate products in extra-products.json by SKU (keep first occurrence)
import { readFile, writeFile } from "node:fs/promises";

const FILE = "public/pimg/extra-products.json";

async function main() {
  const products = JSON.parse(await readFile(FILE, "utf8"));
  const before = products.length;

  const seenSku = new Set();
  const deduped = [];
  const removed = [];

  for (const p of products) {
    if (seenSku.has(p.sku)) {
      removed.push(p);
      continue;
    }
    seenSku.add(p.sku);
    deduped.push(p);
  }

  // Re-index sort_order starting from 1
  deduped.forEach((p, i) => { p.sortOrder = i + 1; });

  await writeFile(FILE, JSON.stringify(deduped));

  console.log(`Before: ${before} products`);
  console.log(`After:  ${deduped.length} products`);
  console.log(`Removed: ${removed.length} duplicate SKU products`);
  for (const r of removed) {
    console.log(`  - ${r.id} | ${r.sku} | ${r.name.slice(0, 80)}`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
