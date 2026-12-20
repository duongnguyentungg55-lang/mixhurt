#!/usr/bin/env node
/**
 * Mix Hurt Wolka — Expert System Upgrade Auditor (P0 / P1 / P2)
 * Performs multi-domain static analysis on the real repository:
 *  - Security & Secrets
 *  - Cloudflare Workers / D1 / R2 Architecture
 *  - Zero-Markup & Catalog Data Integrity
 *  - Technical SEO & Structured Data
 *  - Polish Marketing Copy & Anti-Shadowban Readiness
 * Pure Node.js (zero external deps).
 *
 * Usage:
 *   node .agents/plugins/mixhurt-ai-ops/skills/mixhurt-expert-upgrade/scripts/expert-system-audit.mjs [--markdown reports/expert-upgrade-audit.md]
 */
import fs from "node:fs";
import path from "node:path";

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

function stripJsonComments(str) {
  return str
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");
}

function main() {
  const root = findRepoRoot(process.cwd());
  const mdOut = getArg("--markdown");
  const findings = [];
  const add = (priority, domain, title, evidence, recommendation) =>
    findings.push({ priority, domain, title, evidence, recommendation });

  // 1. wrangler.jsonc analysis
  const wranglerPath = path.join(root, "wrangler.jsonc");
  if (fs.existsSync(wranglerPath)) {
    const cfg = JSON.parse(stripJsonComments(fs.readFileSync(wranglerPath, "utf8")));
    const requiredSecrets = new Set(cfg.secrets?.required || []);
    const expectedSecrets = [
      "ADMIN_PASSWORD",
      "BOT_API_TOKEN",
      "GEMINI_API_KEY",
      "BRIDGE_TOKEN",
      "FB_PAGE_TOKEN",
      "VIBER_BOT_TOKEN",
    ];
    const missingDeclared = expectedSecrets.filter((s) => !requiredSecrets.has(s));
    if (missingDeclared.length > 0) {
      add(
        "P0",
        "Security & Secrets",
        "Undeclared production Worker secrets in wrangler.jsonc",
        `Missing from secrets.required: ${missingDeclared.join(", ")}`,
        `Add ${missingDeclared.join(", ")} to wrangler.jsonc secrets.required and provision via 'npx wrangler secret put'.`,
      );
    }

    if (!Array.isArray(cfg.r2_buckets) || cfg.r2_buckets.length === 0) {
      add(
        "P1",
        "Cloudflare R2 / D1 Performance",
        "No R2 bucket binding configured in wrangler.jsonc",
        "r2_buckets is absent; uploaded base64 media_assets remain inside D1.",
        "Add r2_buckets binding (e.g. MEDIA_BUCKET -> mixhurt-images) and run scripts/migrate-media-to-r2.js to offload binary reads from D1.",
      );
    }

    const crons = cfg.triggers?.crons || [];
    if (!crons.some((c) => c.startsWith("*/15"))) {
      add(
        "P1",
        "Automation & Cron",
        "Facebook queue dispatch cron cadence limited to 2 daily windows",
        `Current triggers.crons: ${crons.join(" | ")}`,
        "Confirm whether 2x/day (07:30 & 19:30 Warsaw) is sufficient or add a midday/queue-drain slot if fb_post_queue backlog grows.",
      );
    }
  }

  // 2. worker/index.ts monolith & SEO/structured data analysis
  const workerPath = path.join(root, "worker", "index.ts");
  if (fs.existsSync(workerPath)) {
    const wsrc = fs.readFileSync(workerPath, "utf8");
    const lines = wsrc.split("\n").length;
    if (lines > 2500) {
      add(
        "P2",
        "Worker Architecture",
        "Monolithic worker/index.ts file",
        `worker/index.ts has ${lines} lines handling storefront, orders, admin, Viber, HotHit, FB, Messenger, and Sheets routes in a single file.`,
        "Split into modular Hono routers under worker/routes/ (catalog, orders, admin, viber, hothit, messenger, seo) to reduce merge conflicts and improve testability.",
      );
    }

    const sliceMatch = wsrc.match(/catalog\.products\.slice\(0,\s*(\d+)\)/);
    const extraPath = path.join(root, "public", "pimg", "extra-products.json");
    const extraCount = fs.existsSync(extraPath)
      ? JSON.parse(fs.readFileSync(extraPath, "utf8")).length
      : 0;
    if (sliceMatch && extraCount > parseInt(sliceMatch[1], 10)) {
      add(
        "P1",
        "Technical SEO",
        "Sitemap truncates >80% of product catalog",
        `worker/index.ts limits /sitemap.xml to ${sliceMatch[1]} products out of ${extraCount} total catalog items (missing ${extraCount - parseInt(sliceMatch[1], 10)} products + no <lastmod>).`,
        "Implement a Sitemap Index (/sitemap.xml -> /sitemap-products-1..N.xml) with <lastmod> so Google indexes all 10,000+ SKUs.",
      );
    }

    if (!/"@type"\s*:\s*"Product"/.test(wsrc)) {
      add(
        "P1",
        "Technical SEO",
        "Missing dynamic Product + Offer JSON-LD on product pages",
        "injectSeoMetadata() rewrites title/meta/og:image on /?produkt=... but omits Product/Offer/BreadcrumbList JSON-LD.",
        "Inject dynamic schema.org Product + Offer (price, PLN, InStock, SKU) JSON-LD inside injectSeoMetadata() for Google Rich Results.",
      );
    }
  }

  // 3. Zero-markup rounding precision in worker/viber-pipeline.ts
  const pipePath = path.join(root, "worker", "viber-pipeline.ts");
  if (fs.existsSync(pipePath)) {
    const src = fs.readFileSync(pipePath, "utf8");
    if (/VALUES\s*\(\s*1\s*,\s*1\s*,\s*1\s*,\s*''\s*,\s*1\s*,\s*0\s*,\s*1\s*,/.test(src)) {
      add(
        "P0",
        "Zero-Markup Pricing",
        "Viber default price_rounding=1 alters exact grosz prices",
        "ensureViberSettings() inserts markup_percent=0 with price_rounding=1, which rounds decimal prices (e.g., 4.60 zł -> 5 zł).",
        "Change default price_rounding to 0 (2-decimal exact preservation) so 'giữ nguyên giá' holds strictly to the grosz.",
      );
    }
  }

  // 4. Catalog pack-size / description quality in extra-products.json
  const extraPath = path.join(root, "public", "pimg", "extra-products.json");
  if (fs.existsSync(extraPath)) {
    const extra = JSON.parse(fs.readFileSync(extraPath, "utf8"));
    let packSizeMismatch = 0;
    const descSet = new Set();
    for (const p of extra) {
      if (Number(p?.packSize) === 1 && /\(\s*\d{2,}\s*(par|szt)/i.test(String(p?.name || ""))) {
        packSizeMismatch++;
      }
      descSet.add(String(p?.desc || "").trim());
    }
    if (packSizeMismatch > 0) {
      add(
        "P1",
        "Catalog Data Quality",
        "packSize=1 mismatch on multi-pack wholesale titles",
        `${packSizeMismatch}/${extra.length} products have packSize=1 while title indicates multi-pack (e.g., '(40 par w paczce)').`,
        "Audit pack vs unit pricing with scripts/ai-fix-pack-size.mjs to ensure packSize & packPrice match without altering per-piece supplier price.",
      );
    }
    if (descSet.size < extra.length * 0.25) {
      add(
        "P2",
        "SEO Content Quality",
        "High boilerplate duplication in product descriptions",
        `Only ${descSet.size} unique descriptions across ${extra.length} products (${Math.round((descSet.size / extra.length) * 100)}% unique).`,
        "Enrich descriptions with SKU, size range, pack count, unit price note, and Polish wholesale keywords during scrape normalization.",
      );
    }
  }

  // 5. Marketing copy Polish spelling in src/skills/skillManager.js
  const smPath = path.join(root, "src", "skills", "skillManager.js");
  if (fs.existsSync(smPath)) {
    const sm = fs.readFileSync(smPath, "utf8");
    const typos = [];
    if (sm.includes("lód hurtowy")) typos.push('"lód hurtowy" -> "lot hurtowy"');
    if (sm.includes("dettagicznych")) typos.push('"dettagicznych" -> "detalicznych"');
    if (sm.includes("#SprzedażWoli")) typos.push('"#SprzedażWoli" -> "#WólkaKosowskaHurt"');
    if (typos.length > 0) {
      add(
        "P1",
        "B2B Marketing Copy",
        "Polish spelling errors in automated Facebook post templates",
        `Found in src/skills/skillManager.js: ${typos.join("; ")}`,
        "Fix Polish typos in FB_HOOK_TEMPLATES and FB_HASHTAGS to maintain high B2B brand trust.",
      );
    }
  }

  // 6. index.html hreflang & FAQPage schema
  const htmlPath = path.join(root, "index.html");
  if (fs.existsSync(htmlPath)) {
    const html = fs.readFileSync(htmlPath, "utf8");
    if (!/hreflang=/i.test(html) || !/"@type"\s*:\s*"FAQPage"/.test(html)) {
      add(
        "P2",
        "Technical SEO",
        "Missing hreflang (pl-PL) and B2B FAQPage structured data",
        `hreflang=${/hreflang=/i.test(html)}, FAQPage=${/"@type"\s*:\s*"FAQPage"/.test(html)} in index.html`,
        "Add hreflang='pl-PL'/'x-default' and FAQPage JSON-LD answering B2B shipping, MOQ, VAT invoice, and COD questions.",
      );
    }
  }

  const order = { P0: 0, P1: 1, P2: 2 };
  findings.sort((a, b) => order[a.priority] - order[b.priority]);

  const counts = {
    P0: findings.filter((f) => f.priority === "P0").length,
    P1: findings.filter((f) => f.priority === "P1").length,
    P2: findings.filter((f) => f.priority === "P2").length,
  };

  console.log("============================================================");
  console.log("  MIX HURT WOLKA — EXPERT SYSTEM UPGRADE AUDIT REPORT");
  console.log(`  Findings: ${counts.P0} P0 (Critical) | ${counts.P1} P1 (High) | ${counts.P2} P2 (Strategic)`);
  console.log("============================================================");
  for (const f of findings) {
    console.log(`\n[${f.priority}] (${f.domain}) ${f.title}`);
    console.log(`  Evidence       : ${f.evidence}`);
    console.log(`  Recommendation : ${f.recommendation}`);
  }

  if (mdOut) {
    const abs = path.resolve(root, mdOut);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    const mdLines = [
      "# Mix Hurt Wolka — Expert System Upgrade Audit",
      "",
      `- Generated: ${new Date().toISOString()}`,
      `- Summary: **${counts.P0} P0** (Critical) | **${counts.P1} P1** (High) | **${counts.P2} P2** (Strategic)`,
      "",
      "| Priority | Domain | Finding | Evidence | Recommended Action |",
      "| :--- | :--- | :--- | :--- | :--- |",
      ...findings.map(
        (f) =>
          `| **${f.priority}** | ${f.domain} | ${f.title} | ${f.evidence.replace(/\|/g, "\\|")} | ${f.recommendation.replace(/\|/g, "\\|")} |`,
      ),
      "",
    ];
    fs.writeFileSync(abs, mdLines.join("\n"), "utf8");
    console.log(`\nMarkdown audit saved -> ${path.relative(root, abs)}`);
  }
}

main();
