#!/usr/bin/env node
/**
 * Mix Hurt Wolka — AI System Operations Health Check
 * Pure Node.js (zero external deps). Safe read-only diagnostic.
 * Usage:
 *   node .agents/plugins/mixhurt-ai-ops/skills/mixhurt-ai-ops/scripts/system-health-check.mjs [--live] [--json]
 */
import fs from "node:fs";
import path from "node:path";

const LIVE = process.argv.includes("--live");
const AS_JSON = process.argv.includes("--json");

const EXPECTED_ACCOUNT_ID = "a291a7113f8ea05e881dc57d3c3496f8";
const EXPECTED_DB_ID = "1d64b532-c360-441a-9522-c7c39b1dfbed";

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

async function probeLive(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  const start = Date.now();
  try {
    const res = await fetch(url, { signal: controller.signal });
    const ms = Date.now() - start;
    const text = await res.text();
    return { url, ok: res.ok, status: res.status, ms, bytes: text.length };
  } catch (err) {
    return { url, ok: false, status: 0, ms: Date.now() - start, error: err?.message || String(err) };
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const root = findRepoRoot(process.cwd());
  const checks = [];
  const addCheck = (area, status, detail) => checks.push({ area, status, detail });

  // 1. Wrangler production pinning & bindings
  const wranglerPath = path.join(root, "wrangler.jsonc");
  if (!fs.existsSync(wranglerPath)) {
    addCheck("wrangler.jsonc", "FAIL", "wrangler.jsonc not found");
  } else {
    const raw = fs.readFileSync(wranglerPath, "utf8");
    const cfg = JSON.parse(stripJsonComments(raw));
    const accountOk = cfg.account_id === EXPECTED_ACCOUNT_ID;
    const db = (cfg.d1_databases || [])[0] || {};
    const dbOk = db.database_id === EXPECTED_DB_ID;
    const hasR2 = Array.isArray(cfg.r2_buckets) && cfg.r2_buckets.length > 0;
    const crons = cfg.triggers?.crons || [];
    const requiredSecrets = cfg.secrets?.required || [];

    addCheck(
      "Cloudflare Account Pin",
      accountOk ? "PASS" : "FAIL",
      accountOk ? `Pinned to ${cfg.account_id}` : `Expected ${EXPECTED_ACCOUNT_ID}, got ${cfg.account_id}`,
    );
    addCheck(
      "D1 Database Pin",
      dbOk ? "PASS" : "FAIL",
      dbOk ? `Pinned to ${db.database_name} (${db.database_id})` : `Unexpected DB ID: ${db.database_id}`,
    );
    addCheck(
      "R2 Bucket Binding",
      hasR2 ? "PASS" : "WARN",
      hasR2
        ? `${cfg.r2_buckets.length} R2 bucket(s) configured`
        : "No r2_buckets binding in wrangler.jsonc (blocks D1 base64 media_assets migration to R2)",
    );
    addCheck(
      "Cron Triggers",
      crons.length > 0 ? "PASS" : "WARN",
      crons.length > 0 ? `${crons.length} cron(s): ${crons.join(", ")}` : "No cron triggers configured",
    );
    addCheck(
      "Required Worker Secrets",
      requiredSecrets.includes("FB_PAGE_TOKEN") ? "PASS" : "WARN",
      `Declared required secrets (${requiredSecrets.length}): ${requiredSecrets.join(", ")}`,
    );
  }

  // 2. Local Catalog Integrity (extra-products.json + manifest.json)
  const extraPath = path.join(root, "public", "pimg", "extra-products.json");
  if (fs.existsSync(extraPath)) {
    const extra = JSON.parse(fs.readFileSync(extraPath, "utf8"));
    let invalidPrice = 0;
    let missingImage = 0;
    let missingSku = 0;
    const seenSkus = new Set();
    let dupSkus = 0;
    const categories = new Map();

    for (const p of extra) {
      if (!(Number(p?.packPrice) > 0)) invalidPrice++;
      if (!p?.imageUrl) missingImage++;
      const sku = String(p?.sku || "").trim().toUpperCase();
      if (!sku) missingSku++;
      else if (seenSkus.has(sku)) dupSkus++;
      else seenSkus.add(sku);
      const cat = p?.category || "UNKNOWN";
      categories.set(cat, (categories.get(cat) || 0) + 1);
    }

    const ok = invalidPrice === 0 && missingImage === 0 && missingSku === 0;
    addCheck(
      "Local Catalog (extra-products.json)",
      ok ? (dupSkus > 0 ? "WARN" : "PASS") : "FAIL",
      `Total=${extra.length}, Categories=${categories.size}, BadPrice=${invalidPrice}, MissingImg=${missingImage}, MissingSKU=${missingSku}, DupSKU=${dupSkus}`,
    );
  } else {
    addCheck("Local Catalog (extra-products.json)", "FAIL", "File missing");
  }

  // 3. Migrations count & latest
  const migDir = path.join(root, "migrations");
  if (fs.existsSync(migDir)) {
    const migs = fs.readdirSync(migDir).filter((f) => f.endsWith(".sql")).sort();
    addCheck(
      "D1 Migrations",
      migs.length >= 10 ? "PASS" : "WARN",
      `${migs.length} SQL migrations (latest: ${migs[migs.length - 1] || "none"})`,
    );
  }

  // 4. Zero-markup code invariant quick check
  const viberPipePath = path.join(root, "worker", "viber-pipeline.ts");
  if (fs.existsSync(viberPipePath)) {
    const src = fs.readFileSync(viberPipePath, "utf8");
    const hasLegacy20 = /markup_percent[^\n]*\?\?\s*20/.test(src);
    addCheck(
      "Viber Zero-Markup Default",
      hasLegacy20 ? "FAIL" : "PASS",
      hasLegacy20
        ? "Found legacy '?? 20' markup default in worker/viber-pipeline.ts!"
        : "Zero-markup default preserved in worker/viber-pipeline.ts",
    );
  }

  // 5. Security headers & robots.txt
  const headersPath = path.join(root, "public", "_headers");
  const robotsPath = path.join(root, "public", "robots.txt");
  addCheck(
    "Security Headers & Robots",
    fs.existsSync(headersPath) && fs.existsSync(robotsPath) ? "PASS" : "WARN",
    `public/_headers=${fs.existsSync(headersPath)}, public/robots.txt=${fs.existsSync(robotsPath)}`,
  );

  // 6. Optional live endpoints check
  const liveResults = [];
  if (LIVE) {
    for (const url of [
      "https://mixhurtwolka.shop/api/health",
      "https://mixhurtwolka.shop/api/skills/health",
      "https://mixhurtwolka.shop/sitemap.xml",
      "https://mixhurtwolka.shop/robots.txt",
    ]) {
      const r = await probeLive(url);
      liveResults.push(r);
      addCheck(
        `Live Probe: ${new URL(url).pathname}`,
        r.ok ? "PASS" : "FAIL",
        r.ok ? `HTTP ${r.status} (${r.ms}ms, ${r.bytes} bytes)` : `FAILED: ${r.error || `HTTP ${r.status}`}`,
      );
    }
  }

  const summary = {
    checkedAt: new Date().toISOString(),
    repoRoot: root,
    pass: checks.filter((c) => c.status === "PASS").length,
    warn: checks.filter((c) => c.status === "WARN").length,
    fail: checks.filter((c) => c.status === "FAIL").length,
    checks,
    liveResults,
  };

  if (AS_JSON) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log("============================================================");
    console.log("  MIX HURT WOLKA — AI SYSTEM OPERATIONS HEALTH REPORT");
    console.log(`  Checked: ${summary.checkedAt}`);
    console.log("============================================================");
    for (const c of checks) {
      const badge = c.status === "PASS" ? "[PASS]" : c.status === "WARN" ? "[WARN]" : "[FAIL]";
      console.log(`${badge.padEnd(7)} ${c.area}: ${c.detail}`);
    }
    console.log("------------------------------------------------------------");
    console.log(`Summary: ${summary.pass} PASS | ${summary.warn} WARN | ${summary.fail} FAIL`);
  }

  if (summary.fail > 0) process.exitCode = 1;
}

main();
