#!/usr/bin/env node
/**
 * Mix Hurt Wolka — Scrape-to-Catalog Normalizer (Strict 0% Markup / Giữ Nguyên Giá)
 * Converts scraper.py CSV output into deduplicated, validated, SEO-enriched JSON + idempotent D1 SQL.
 * Pure Node.js (zero external deps).
 *
 * Usage:
 *   node .agents/plugins/mixhurt-ai-ops/skills/mixhurt-auto-scrape-publish/scripts/scrape-and-normalize.mjs \
 *     --input output/products_20261211_174430.csv [--out-dir output/normalized] [--publish] [--dry-run]
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const VALID_CATEGORIES = [
  "Odzież",
  "Piżamy i Bielizna",
  "Obuwie",
  "Torebki i Plecaki",
  "Biżuteria",
  "Rękawiczki",
  "Skarpety",
  "Akcesoria",
  "Perfumy, Kosmetyki i Zapachy",
  "AGD",
  "Zabawki",
  "Prezenty",
  "Kolekcja Świąteczna",
  "Palety i Kartony",
];

function getArg(flag, fallback = null) {
  const idx = process.argv.indexOf(flag);
  if (idx === -1 || idx + 1 >= process.argv.length) return fallback;
  return process.argv[idx + 1];
}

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

function parseCsvLine(line) {
  const fields = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  fields.push(cur);
  return fields;
}

function parseCsvFile(filePath) {
  const raw = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]).map((h) => h.trim());
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const vals = parseCsvLine(lines[i]);
    const row = {};
    headers.forEach((h, idx) => {
      row[h] = (vals[idx] ?? "").trim();
    });
    rows.push(row);
  }
  return rows;
}

function normalizeCategory(rawCat, title) {
  const clean = String(rawCat || "").trim();
  const exact = VALID_CATEGORIES.find((c) => c.toLowerCase() === clean.toLowerCase());
  if (exact) return exact;
  const text = `${clean} ${title}`.toLowerCase();
  if (/palet|karton mix|mix karton|stock lot/i.test(text)) return "Palety i Kartony";
  if (/świąt|choink|mikołaj|boże|adwent/i.test(text)) return "Kolekcja Świąteczna";
  if (/perfum|kosmetyk|zapach|krem|szampon/i.test(text)) return "Perfumy, Kosmetyki i Zapachy";
  if (/biżuteri|naszyjnik|bransolet|kolczyk/i.test(text)) return "Biżuteria";
  if (/torebk|plecak|walizk|listonoszk/i.test(text)) return "Torebki i Plecaki";
  if (/rękawiczk|mitenk/i.test(text)) return "Rękawiczki";
  if (/skarpet|stopk|rajstop|podkolanówk/i.test(text)) return "Skarpety";
  if (/piżam|bielizn|biustonosz|majtk|bokserk/i.test(text)) return "Piżamy i Bielizna";
  if (/obuw|buty|klapk|kapc|trampk|sneakers/i.test(text)) return "Obuwie";
  if (/zabawk|klocki|lalka|plusz|puzzle/i.test(text)) return "Zabawki";
  if (/prezent|upominek|świec|kubek/i.test(text)) return "Prezenty";
  if (/agd|suszark|odkurzacz|mikser|blender|kuchen/i.test(text)) return "AGD";
  if (/odzież|bluza|kurtka|spodnie|sukienk|koszul/i.test(text)) return "Odzież";
  return "Akcesoria";
}

function extractPackSize(packagingInfo, title) {
  const combined = `${packagingInfo || ""} ${title || ""}`;
  const m =
    /Paczka\s+(\d+)\s*(?:szt|par)/i.exec(combined) ||
    /(\d+)\s*(?:szt|par|P\b)/i.exec(combined);
  if (!m) return 1;
  const n = parseInt(m[1], 10);
  return Number.isFinite(n) && n > 0 && n <= 10000 ? n : 1;
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function sqlEscape(s) {
  return String(s ?? "").replace(/'/g, "''");
}

function makeStableId(sku) {
  const hash = crypto.createHash("sha1").update(sku).digest("hex").slice(0, 10);
  const slug = sku.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 20);
  return `scr_${slug || "item"}_${hash}`;
}

function findLatestCsv(root) {
  const outDir = path.join(root, "output");
  if (!fs.existsSync(outDir)) return null;
  const files = fs
    .readdirSync(outDir)
    .filter((f) => f.endsWith(".csv"))
    .sort()
    .reverse();
  return files.length ? path.join(outDir, files[0]) : null;
}

function main() {
  const root = findRepoRoot(process.cwd());
  const dryRun = process.argv.includes("--dry-run");
  const publish = process.argv.includes("--publish");
  const inputArg = getArg("--input");
  const inputPath = inputArg ? path.resolve(root, inputArg) : findLatestCsv(root);
  const outDir = path.resolve(root, getArg("--out-dir", "output/normalized"));

  if (!inputPath || !fs.existsSync(inputPath)) {
    console.error("ERROR: No input CSV found. Pass --input <path-to-csv>.");
    process.exit(1);
  }

  // Load existing SKUs from public/pimg/extra-products.json for deduplication
  const existingSkus = new Set();
  const extraPath = path.join(root, "public", "pimg", "extra-products.json");
  if (fs.existsSync(extraPath)) {
    try {
      const extra = JSON.parse(fs.readFileSync(extraPath, "utf8"));
      for (const p of extra) {
        const s = String(p?.sku || "").trim().toUpperCase();
        if (s) existingSkus.add(s);
      }
    } catch {
      // non-fatal
    }
  }

  const rows = parseCsvFile(inputPath);
  const seenBatchSkus = new Set();
  const normalized = [];
  const quarantined = [];
  const duplicates = [];
  const priceMismatchWarnings = [];
  const now = Date.now();

  for (const r of rows) {
    const rawSku = String(r.sku || "").trim();
    const normSku = rawSku.toUpperCase();
    const title = String(r.title || "").trim();
    const packaging = String(r.packaging_info || "").trim();
    const packSize = extractPackSize(packaging, title);

    const rawPackPrice = Number(String(r.pack_price_pln || "").replace(",", "."));
    const rawUnitPrice = Number(String(r.unit_price_pln || "").replace(",", "."));

    // STRICT ZERO-MARKUP ("giữ nguyên giá"): never add markup, compute pack price only if missing from unit*qty
    let packPrice = Number.isFinite(rawPackPrice) && rawPackPrice > 0 ? round2(rawPackPrice) : 0;
    if (packPrice <= 0 && Number.isFinite(rawUnitPrice) && rawUnitPrice > 0) {
      packPrice = round2(rawUnitPrice * packSize);
    }

    // Check internal consistency between pack_price_pln and unit_price_pln * packSize
    if (packPrice > 0 && Number.isFinite(rawUnitPrice) && rawUnitPrice > 0 && packSize > 1) {
      const expected = round2(rawUnitPrice * packSize);
      if (Math.abs(packPrice - expected) > 0.05) {
        priceMismatchWarnings.push({
          sku: rawSku,
          packPrice,
          unitPrice: rawUnitPrice,
          packSize,
          expected,
        });
      }
    }

    if (!normSku || !title || packPrice <= 0) {
      quarantined.push({
        sku: rawSku,
        title,
        pack_price_pln: r.pack_price_pln || "",
        unit_price_pln: r.unit_price_pln || "",
        reason: !normSku ? "missing_sku" : !title ? "missing_title" : "invalid_or_zero_price",
      });
      continue;
    }

    if (seenBatchSkus.has(normSku) || existingSkus.has(normSku)) {
      duplicates.push({
        sku: rawSku,
        source: seenBatchSkus.has(normSku) ? "batch_duplicate" : "already_in_catalog",
      });
      continue;
    }
    seenBatchSkus.add(normSku);

    const category = normalizeCategory(r.category, title);
    const unitHint =
      Number.isFinite(rawUnitPrice) && rawUnitPrice > 0
        ? ` (${rawUnitPrice.toFixed(2)} zł/szt.)`
        : "";
    const seoDesc = `${title} — hurtownia Wólka Kosowska (Mix Hurt Wolka). ${packaging || `Pakiet ${packSize} szt.`}${unitHint}. Bezpośredni import, wysyłka 24h PL i UE.`;

    normalized.push({
      id: makeStableId(normSku),
      sku: rawSku,
      category,
      name: title,
      packSize,
      packPrice, // ZERO MARKUP — exact source price preserved
      sourcePackPrice: packPrice,
      sourceUnitPrice: Number.isFinite(rawUnitPrice) && rawUnitPrice > 0 ? round2(rawUnitPrice) : null,
      markupPercent: 0,
      variant: packaging || `Pakiet ${packSize} szt.`,
      badge: "NOWOŚĆ",
      stock: "Dostępny",
      imageUrl: "",
      desc: seoDesc,
      sortOrder: normalized.length + 1,
      createdAt: now,
      updatedAt: now,
      isPublished: publish && packPrice > 0 ? 1 : 0,
    });
  }

  console.log("============================================================");
  console.log("  MIX HURT — ZERO-MARKUP SCRAPE NORMALIZER (0% MARKUP)");
  console.log(`  Input CSV : ${path.relative(root, inputPath)}`);
  console.log(`  Mode      : ${dryRun ? "DRY-RUN" : "WRITE"} | Auto-publish: ${publish}`);
  console.log("============================================================");
  console.log(`Total CSV rows          : ${rows.length}`);
  console.log(`Ready (valid, 0% markup): ${normalized.length}`);
  console.log(`Skipped (duplicate SKU) : ${duplicates.length}`);
  console.log(`Quarantined (bad/0 zł)  : ${quarantined.length}`);
  console.log(`Price-math warnings     : ${priceMismatchWarnings.length}`);

  if (normalized.length > 0) {
    const s = normalized[0];
    console.log(
      `Sample item             : SKU=${s.sku} | ${s.name} | ${s.packSize} szt. | ${s.packPrice.toFixed(2)} zł (markup=${s.markupPercent}%)`,
    );
  }

  if (dryRun) {
    console.log("DRY-RUN complete. No files written.");
    return;
  }

  fs.mkdirSync(outDir, { recursive: true });
  const jsonOut = path.join(outDir, "normalized-products.json");
  const sqlOut = path.join(outDir, "insert-products.sql");
  const quarantineOut = path.join(outDir, "quarantine-invalid-price.csv");

  fs.writeFileSync(jsonOut, JSON.stringify(normalized, null, 2), "utf8");

  const sqlLines = [
    "-- Auto-generated by mixhurt-auto-scrape-publish (STRICT 0% MARKUP / GIU NGUYEN GIA)",
    `-- Generated at: ${new Date().toISOString()}`,
    `-- Source CSV: ${path.basename(inputPath)} | Valid rows: ${normalized.length}`,
    ...normalized.map(
      (p) =>
        `INSERT OR IGNORE INTO products (id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at, is_published) VALUES ('${sqlEscape(p.id)}', '${sqlEscape(p.sku)}', '${sqlEscape(p.category)}', '${sqlEscape(p.name)}', ${p.packSize}, ${p.packPrice}, '${sqlEscape(p.variant)}', '${sqlEscape(p.badge)}', '${sqlEscape(p.stock)}', '${sqlEscape(p.imageUrl)}', '${sqlEscape(p.desc)}', ${p.sortOrder}, ${p.createdAt}, ${p.updatedAt}, ${p.isPublished});`,
    ),
  ];
  fs.writeFileSync(sqlOut, sqlLines.join("\n") + "\n", "utf8");

  const qLines = [
    "sku,title,pack_price_pln,unit_price_pln,reason",
    ...quarantined.map(
      (q) =>
        `"${q.sku.replace(/"/g, '""')}","${q.title.replace(/"/g, '""')}","${q.pack_price_pln}","${q.unit_price_pln}","${q.reason}"`,
    ),
  ];
  fs.writeFileSync(quarantineOut, qLines.join("\n") + "\n", "utf8");

  console.log(`Written JSON       : ${path.relative(root, jsonOut)}`);
  console.log(`Written SQL        : ${path.relative(root, sqlOut)}`);
  console.log(`Written Quarantine : ${path.relative(root, quarantineOut)}`);
}

main();
