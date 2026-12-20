#!/usr/bin/env node
/**
 * Mix Hurt Wolka — Zero-Markup ("Giữ Nguyên Giá") Verifier
 * Audits codebase defaults, scraper config, scraped CSVs, and catalog JSON
 * to ensure 0% hidden markup and zero-price publication guards hold.
 */
import fs from "node:fs";
import path from "node:path";

function findRepoRoot(startDir) {
  let dir = startDir;
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(dir, "wrangler.jsonc"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

function main() {
  const root = findRepoRoot(process.cwd());
  const findings = [];
  const add = (status, check, detail) => findings.push({ status, check, detail });

  // 1. worker/viber-pipeline.ts markup_percent & rounding check
  const pipePath = path.join(root, "worker", "viber-pipeline.ts");
  if (fs.existsSync(pipePath)) {
    const src = fs.readFileSync(pipePath, "utf8");
    const legacy20 = /markup_percent[^\n]*\?\?\s*20/.test(src);
    add(
      legacy20 ? "FAIL" : "PASS",
      "viber-pipeline.ts markup default",
      legacy20 ? "Legacy 20% markup default detected!" : "No legacy 20% markup fallback found",
    );

    // Check price_rounding default in initial INSERT (rounding=1 shifts decimals like 4.60 -> 5.00)
    const insertRounding1 =
      /VALUES\s*\(\s*1\s*,\s*1\s*,\s*1\s*,\s*''\s*,\s*1\s*,\s*0\s*,\s*1\s*,/.test(src);
    add(
      insertRounding1 ? "WARN" : "PASS",
      "viber-pipeline.ts price_rounding default",
      insertRounding1
        ? "Default viber_settings row inserts price_rounding=1 (rounds 4.60 zł -> 5 zł). Set price_rounding=0 for exact grosz preservation."
        : "Exact 2-decimal price_rounding=0 preserved",
    );
  }

  // 2. config.py supplier URL privacy & selector presence
  const cfgPath = path.join(root, "config.py");
  if (fs.existsSync(cfgPath)) {
    const src = fs.readFileSync(cfgPath, "utf8");
    const hideUrl = /EXPORT_PRODUCT_URL\s*=\s*False/.test(src);
    add(
      hideUrl ? "PASS" : "FAIL",
      "config.py supplier URL privacy",
      hideUrl ? "EXPORT_PRODUCT_URL = False (supplier links hidden)" : "EXPORT_PRODUCT_URL is not False!",
    );
  }

  // 3. scraper.py check: verify no hidden markup multiplier
  const scraperPath = path.join(root, "scraper.py");
  if (fs.existsSync(scraperPath)) {
    const src = fs.readFileSync(scraperPath, "utf8");
    const hasExactFormula = /pack\s*=\s*round\(unit\s*\*\s*qty,\s*2\)/.test(src);
    add(
      hasExactFormula ? "PASS" : "WARN",
      "scraper.py price formula",
      hasExactFormula
        ? "Exact zero-markup formula verified: pack = round(unit * qty, 2)"
        : "Could not confirm exact pack = round(unit * qty, 2) formula in scraper.py",
    );
  }

  // 4. Verify scraped CSV files in output/
  const outDir = path.join(root, "output");
  if (fs.existsSync(outDir)) {
    const csvs = fs.readdirSync(outDir).filter((f) => f.endsWith(".csv"));
    for (const f of csvs) {
      const lines = fs
        .readFileSync(path.join(outDir, f), "utf8")
        .replace(/^\uFEFF/, "")
        .split(/\r?\n/)
        .filter((l) => l.trim());
      if (lines.length < 2) continue;
      let zeroOrMissing = 0;
      let exactMatches = 0;
      let driftCount = 0;
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(",");
        const packInfo = cols[4] || "";
        const packPrice = Number(cols[5]);
        const unitPrice = Number(cols[6]);
        if (!(packPrice > 0)) {
          zeroOrMissing++;
          continue;
        }
        const m = /Paczka\s+(\d+)/i.exec(packInfo);
        if (m && unitPrice > 0) {
          const expected = Math.round(unitPrice * parseInt(m[1], 10) * 100) / 100;
          if (Math.abs(packPrice - expected) <= 0.02) exactMatches++;
          else driftCount++;
        }
      }
      add(
        zeroOrMissing === 0 && driftCount === 0 ? "PASS" : "WARN",
        `Scraped CSV (${f})`,
        `Rows=${lines.length - 1}, ExactZeroMarkup=${exactMatches}, PriceDrift=${driftCount}, ZeroOrMissing=${zeroOrMissing}`,
      );
    }
  }

  // 5. Verify extra-products.json for <=0 prices and packSize=1 vs "(N par/szt w paczce)" anomalies
  const extraPath = path.join(root, "public", "pimg", "extra-products.json");
  if (fs.existsSync(extraPath)) {
    const extra = JSON.parse(fs.readFileSync(extraPath, "utf8"));
    let badPrice = 0;
    let packSizeMismatch = 0;
    for (const p of extra) {
      if (!(Number(p?.packPrice) > 0)) badPrice++;
      if (Number(p?.packSize) === 1 && /\(\s*\d{2,}\s*(par|szt)/i.test(String(p?.name || ""))) {
        packSizeMismatch++;
      }
    }
    add(
      badPrice === 0 ? "PASS" : "FAIL",
      "Catalog zero-price guard (extra-products.json)",
      badPrice === 0
        ? `All ${extra.length} items have packPrice > 0`
        : `${badPrice} items have invalid or <= 0 packPrice!`,
    );
    add(
      packSizeMismatch === 0 ? "PASS" : "WARN",
      "Catalog packSize vs title consistency",
      packSizeMismatch === 0
        ? "No packSize=1 vs multi-pack title mismatches"
        : `${packSizeMismatch} items have packSize=1 while title mentions >=10 pcs/pairs (review with scripts/ai-fix-pack-size.mjs)`,
    );
  }

  console.log("============================================================");
  console.log("  MIX HURT — ZERO-MARKUP & PRICE INTEGRITY VERIFICATION");
  console.log("============================================================");
  for (const f of findings) {
    console.log(`[${f.status}]`.padEnd(7) + ` ${f.check}: ${f.detail}`);
  }
  const failCount = findings.filter((f) => f.status === "FAIL").length;
  const warnCount = findings.filter((f) => f.status === "WARN").length;
  console.log("------------------------------------------------------------");
  console.log(`Result: ${findings.length - failCount - warnCount} PASS | ${warnCount} WARN | ${failCount} FAIL`);
  if (failCount > 0) process.exitCode = 1;
}

main();
