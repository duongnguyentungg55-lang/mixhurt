#!/usr/bin/env node
/**
 * Mix Hurt Wolka — Technical & Catalog SEO Auditor
 * Inspects index.html, public/robots.txt, worker/index.ts, and public/pimg/extra-products.json.
 * Pure Node.js (zero external deps).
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
  const checks = [];
  const add = (status, category, title, detail, fix = "") =>
    checks.push({ status, category, title, detail, fix });

  // 1. index.html SEO tags
  const htmlPath = path.join(root, "index.html");
  if (fs.existsSync(htmlPath)) {
    const html = fs.readFileSync(htmlPath, "utf8");
    const hasLangPl = /<html[^>]+lang=["']pl["']/i.test(html);
    const hasCanonical = /<link[^>]+rel=["']canonical["']/i.test(html);
    const hasOgImage = /property=["']og:image["']/i.test(html);
    const hasWholesaleLd = /"@type"\s*:\s*"WholesaleStore"/.test(html);
    const hasHreflang = /rel=["']alternate["'][^>]+hreflang=/i.test(html);
    const hasFaqLd = /"@type"\s*:\s*"FAQPage"/.test(html);

    add(hasLangPl ? "PASS" : "FAIL", "HTML Meta", "HTML lang=pl", hasLangPl ? "lang=\"pl\" set" : "Missing lang=\"pl\"");
    add(hasCanonical && hasOgImage ? "PASS" : "FAIL", "HTML Meta", "Canonical & OpenGraph", `canonical=${hasCanonical}, og:image=${hasOgImage}`);
    add(hasWholesaleLd ? "PASS" : "WARN", "Structured Data", "WholesaleStore JSON-LD", hasWholesaleLd ? "WholesaleStore JSON-LD present in index.html" : "Missing WholesaleStore JSON-LD");
    add(
      hasHreflang ? "PASS" : "WARN",
      "International SEO",
      "hreflang tags (PL/EU)",
      hasHreflang ? "hreflang tags detected" : "Missing hreflang=\"pl-PL\" and \"x-default\" for Poland/EU geo-targeting",
      "Add <link rel=\"alternate\" hreflang=\"pl-PL\" href=\"https://mixhurtwolka.shop/\"> and x-default.",
    );
    add(
      hasFaqLd ? "PASS" : "WARN",
      "Structured Data",
      "B2B FAQPage JSON-LD",
      hasFaqLd ? "FAQPage schema present" : "Missing FAQPage JSON-LD for B2B wholesale shipping/MOQ/VAT queries",
      "Add FAQPage JSON-LD covering minimum order (1 paczka), 24h DPD/InPost EU shipping, and NIP/VAT invoice.",
    );
  }

  // 2. robots.txt
  const robotsPath = path.join(root, "public", "robots.txt");
  if (fs.existsSync(robotsPath)) {
    const robots = fs.readFileSync(robotsPath, "utf8");
    const hasSitemap = /Sitemap:\s*https:\/\/mixhurtwolka\.shop\/sitemap\.xml/i.test(robots);
    const blocksApi = /Disallow:\s*\/api\//i.test(robots);
    const blocksCC = /Disallow:\s*\/command-center/i.test(robots);
    add(
      hasSitemap && blocksApi && blocksCC ? "PASS" : "WARN",
      "Crawlability",
      "robots.txt rules",
      `sitemap=${hasSitemap}, disallow /api/=${blocksApi}, disallow /command-center=${blocksCC}`,
    );
  } else {
    add("FAIL", "Crawlability", "robots.txt missing", "public/robots.txt does not exist");
  }

  // 3. worker/index.ts dynamic SEO & sitemap analysis
  const workerPath = path.join(root, "worker", "index.ts");
  let catalogTotal = 0;
  const extraPath = path.join(root, "public", "pimg", "extra-products.json");
  let extra = [];
  if (fs.existsSync(extraPath)) {
    extra = JSON.parse(fs.readFileSync(extraPath, "utf8"));
    catalogTotal = extra.length;
  }

  if (fs.existsSync(workerPath)) {
    const wsrc = fs.readFileSync(workerPath, "utf8");
    const sliceMatch = wsrc.match(/catalog\.products\.slice\(0,\s*(\d+)\)/);
    const sitemapCap = sliceMatch ? parseInt(sliceMatch[1], 10) : null;
    if (sitemapCap && catalogTotal > sitemapCap) {
      add(
        "WARN",
        "Sitemap Coverage",
        "Sitemap truncates product catalog",
        `worker/index.ts slices sitemap to ${sitemapCap} products while catalog has ${catalogTotal} items (${catalogTotal - sitemapCap} unindexed in sitemap!)`,
        "Upgrade /sitemap.xml to a Sitemap Index (/sitemap-1.xml, /sitemap-2.xml, ...) with 2,500-5,000 URLs/chunk and <lastmod>.",
      );
    } else {
      add("PASS", "Sitemap Coverage", "Sitemap product limit", `Cap=${sitemapCap || "unlimited"}, Catalog=${catalogTotal}`);
    }

    const hasLastmod = /<lastmod>/.test(wsrc);
    add(
      hasLastmod ? "PASS" : "WARN",
      "Sitemap Coverage",
      "Sitemap <lastmod> timestamps",
      hasLastmod ? "<lastmod> included in sitemap URLs" : "Sitemap URLs omit <lastmod>, slowing Google recrawl of new arrivals",
      "Include <lastmod> from product updated_at in worker/index.ts sitemap generator.",
    );

    const hasProductSchema = /"@type"\s*:\s*"Product"/.test(wsrc);
    add(
      hasProductSchema ? "PASS" : "WARN",
      "Structured Data",
      "Dynamic Product + Offer JSON-LD",
      hasProductSchema
        ? "Dynamic Product JSON-LD injected on /?produkt=..."
        : "HTMLRewriter updates title/meta/og:image on /?produkt=... but does NOT inject Product + Offer + BreadcrumbList JSON-LD",
      "Append Product/Offer JSON-LD inside injectSeoMetadata() for Google Shopping & Rich Results.",
    );
  }

  // 4. Catalog SEO quality (title length, generic descriptions, missing Polish keywords)
  if (extra.length > 0) {
    let shortTitle = 0;
    let longTitle = 0;
    let genericDesc = 0;
    const descFreq = new Map();

    for (const p of extra) {
      const name = String(p?.name || "").trim();
      const desc = String(p?.desc || "").trim();
      if (name.length < 15) shortTitle++;
      if (name.length > 90) longTitle++;
      descFreq.set(desc, (descFreq.get(desc) || 0) + 1);
      if (desc.length < 40) genericDesc++;
    }

    const topDuplicateDescCount = Math.max(0, ...descFreq.values());
    add(
      shortTitle === 0 && longTitle < extra.length * 0.1 ? "PASS" : "WARN",
      "Catalog On-Page SEO",
      "Product title lengths",
      `Total=${extra.length}, TooShort(<15ch)=${shortTitle}, TooLong(>90ch)=${longTitle}`,
      "Aim for 35-70 character Polish titles with category + key attribute + pack size.",
    );
    add(
      topDuplicateDescCount < 100 && genericDesc === 0 ? "PASS" : "WARN",
      "Catalog On-Page SEO",
      "Description uniqueness",
      `Unique descriptions=${descFreq.size}/${extra.length}, Most repeated desc=${topDuplicateDescCount}x, Short(<40ch)=${genericDesc}`,
      "Enrich product descriptions with material, sizes, pack count, SKU, and category-specific Polish wholesale terms.",
    );
  }

  // 5. Anti-shadowban copy check in src/skills/skillManager.js
  const smPath = path.join(root, "src", "skills", "skillManager.js");
  if (fs.existsSync(smPath)) {
    const sm = fs.readFileSync(smPath, "utf8");
    const typos = [];
    if (sm.includes("lód hurtowy")) typos.push('"lód hurtowy" -> "lot hurtowy"');
    if (sm.includes("dettagicznych")) typos.push('"dettagicznych" -> "detalicznych"');
    if (sm.includes("#SprzedażWoli")) typos.push('"#SprzedażWoli" -> "#WólkaKosowskaHurt"');
    add(
      typos.length === 0 ? "PASS" : "WARN",
      "Polish Marketing Copy",
      "FB hook & hashtag Polish spelling",
      typos.length === 0 ? "No Polish spelling issues in FB templates" : `Detected Polish typos in src/skills/skillManager.js: ${typos.join("; ")}`,
      "Correct Polish typos so B2B buyers perceive native Polish professionalism.",
    );
  }

  const pass = checks.filter((c) => c.status === "PASS").length;
  const warn = checks.filter((c) => c.status === "WARN").length;
  const fail = checks.filter((c) => c.status === "FAIL").length;
  const score = Math.round(((pass + warn * 0.5) / Math.max(1, checks.length)) * 100);

  console.log("============================================================");
  console.log(`  MIX HURT WOLKA — TECHNICAL & CATALOG SEO AUDIT (${score}/100)`);
  console.log("============================================================");
  for (const c of checks) {
    console.log(`[${c.status}]`.padEnd(7) + ` [${c.category}] ${c.title}`);
    console.log(`        Detail: ${c.detail}`);
    if (c.fix && c.status !== "PASS") console.log(`        Action: ${c.fix}`);
  }
  console.log("------------------------------------------------------------");
  console.log(`Summary: ${pass} PASS | ${warn} WARN | ${fail} FAIL | SEO Readiness Score: ${score}/100`);

  if (fail > 0) process.exitCode = 1;
}

main();
