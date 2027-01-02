/**
 * Mix Hurt Wolka — Safe, Resumable D1 to R2 Media Migration Script
 *
 * Migrates base64 images from remote D1 `media_assets` table to R2 `mixhurt-images`
 * using the Cloudflare REST API directly:
 * - Zero shell interpolation / SQL injection (parameterized D1 SQL).
 * - Guaranteed remote target (account a291a7113f8ea05e881dc57d3c3496f8, DB 1d64b532-...).
 * - Verify-before-clear: PUT to R2, HEAD-verify status 200 & exact byte length, THEN clear D1 data_base64.
 * - Graceful stop & checkpoint save on D1 daily quota error (code 7500).
 * - Zero temp files in the repository.
 *
 * Required env vars:
 *   CLOUDFLARE_API_TOKEN   (or CF_PROD_API_TOKEN)
 *   CLOUDFLARE_ACCOUNT_ID  (optional; defaults to pinned production account)
 *
 * Usage:
 *   node scripts/migrate-d1-media-to-r2.mjs [--dry-run] [--batch-size=10] [--max-items=200] [--delay-ms=50]
 */

import fs from "node:fs";
import path from "node:path";

const ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID || "a291a7113f8ea05e881dc57d3c3496f8";
const DEPRECATED_ACCOUNT_ID = "336a23de17177a83bc57017dcf49e475";
const DATABASE_ID = process.env.CLOUDFLARE_D1_DATABASE_ID || "1d64b532-c360-441a-9522-c7c39b1dfbed";
const BUCKET_NAME = process.env.CLOUDFLARE_R2_BUCKET || "mixhurt-images";
const API_TOKEN = process.env.CLOUDFLARE_API_TOKEN || process.env.CF_PROD_API_TOKEN || "";
const CHECKPOINT_FILE = path.resolve(process.cwd(), "reports/migration-checkpoint.json");
const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);

if (ACCOUNT_ID === DEPRECATED_ACCOUNT_ID) {
  console.error("[Migration] Refusing to run against deprecated account ID.");
  process.exit(1);
}
if (!API_TOKEN) {
  console.error("[Migration] Missing CLOUDFLARE_API_TOKEN environment variable.");
  process.exit(1);
}

function parseArg(name, fallback) {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  if (!hit) return fallback;
  const n = Number.parseInt(hit.slice(prefix.length), 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

const DRY_RUN = process.argv.includes("--dry-run");
const WITH_SUMMARY = process.argv.includes("--with-summary") || DRY_RUN;
const BATCH_SIZE = Math.max(1, Math.min(50, parseArg("batch-size", 10)));
const MAX_ITEMS = parseArg("max-items", 0); // 0 = unlimited
const DELAY_MS = parseArg("delay-ms", 50);

const sleep = (ms) => (ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve());

class D1QuotaError extends Error {
  constructor(message) {
    super(message);
    this.name = "D1QuotaError";
  }
}

async function d1Query(sql, params = []) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/d1/database/${DATABASE_ID}/query`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${API_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ sql, params }),
  });
  const data = await res.json();
  if (!data?.success) {
    const msg = JSON.stringify(data?.errors || data || `HTTP ${res.status}`);
    if (/7500|daily row read limit|exceeded D1'?s free tier/i.test(msg)) {
      throw new D1QuotaError(msg);
    }
    throw new Error(`D1 query failed (HTTP ${res.status}): ${msg}`);
  }
  return data.result?.[0]?.results || [];
}

async function r2Put(key, buffer, contentType) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/r2/buckets/${BUCKET_NAME}/objects/${encodeURIComponent(key)}`;
  const res = await fetch(url, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${API_TOKEN}`,
      "Content-Type": contentType,
      "Content-Length": String(buffer.byteLength),
    },
    body: buffer,
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`R2 PUT failed for ${key} (HTTP ${res.status}): ${body.slice(0, 200)}`);
  }
}

async function r2VerifyObject(key, expectedBytes) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/r2/buckets/${BUCKET_NAME}/objects/${encodeURIComponent(key)}`;
  const res = await fetch(url, {
    method: "GET",
    headers: { Authorization: `Bearer ${API_TOKEN}` },
  });
  if (!res.ok) {
    throw new Error(`R2 GET verify failed for ${key} (HTTP ${res.status})`);
  }
  const actualBuf = await res.arrayBuffer();
  if (actualBuf.byteLength !== expectedBytes) {
    throw new Error(`R2 size mismatch for ${key}: expected ${expectedBytes}, got ${actualBuf.byteLength}`);
  }
}

function loadCheckpoint() {
  try {
    if (fs.existsSync(CHECKPOINT_FILE)) {
      return JSON.parse(fs.readFileSync(CHECKPOINT_FILE, "utf-8"));
    }
  } catch {
    // ignore corrupt checkpoint
  }
  return { lastId: "", migrated: 0, skipped: 0, failed: 0, bytesMoved: 0, updatedAt: null };
}

function saveCheckpoint(cp) {
  fs.mkdirSync(path.dirname(CHECKPOINT_FILE), { recursive: true });
  cp.updatedAt = new Date().toISOString();
  fs.writeFileSync(CHECKPOINT_FILE, JSON.stringify(cp, null, 2));
}

async function runMigration() {
  console.log(
    `[Migration] D1 (${DATABASE_ID}) -> R2 (${BUCKET_NAME}) | dryRun=${DRY_RUN} batchSize=${BATCH_SIZE} maxItems=${MAX_ITEMS || "all"}`,
  );

  if (WITH_SUMMARY) {
    const summaryRows = await d1Query(
      "SELECT COUNT(*) AS cnt, COALESCE(SUM(LENGTH(data_base64)), 0) AS total_b64_chars FROM media_assets WHERE data_base64 IS NOT NULL AND data_base64 != ''",
    );
    const remainingCount = Number(summaryRows[0]?.cnt || 0);
    const totalB64Chars = Number(summaryRows[0]?.total_b64_chars || 0);
    const approxMb = ((totalB64Chars * 3) / 4 / 1024 / 1024).toFixed(2);
    console.log(`[Migration] Pending rows in D1 media_assets: ${remainingCount} (~${approxMb} MB binary)`);
    if (DRY_RUN || remainingCount === 0) {
      console.log(DRY_RUN ? "[Migration] Dry-run complete; no writes performed." : "[Migration] Nothing to migrate.");
      return;
    }
  }

  const cp = loadCheckpoint();
  let runProcessed = 0;
  let runMigrated = 0;
  let runBytes = 0;
  let runFailed = 0;

  while (true) {
    if (MAX_ITEMS > 0 && runProcessed >= MAX_ITEMS) break;
    const limit = MAX_ITEMS > 0 ? Math.min(BATCH_SIZE, MAX_ITEMS - runProcessed) : BATCH_SIZE;

    const rows = cp.lastId
      ? await d1Query(
          "SELECT id, content_type, data_base64 FROM media_assets WHERE data_base64 IS NOT NULL AND data_base64 != '' AND id > ? ORDER BY id ASC LIMIT ?",
          [cp.lastId, limit],
        )
      : await d1Query(
          "SELECT id, content_type, data_base64 FROM media_assets WHERE data_base64 IS NOT NULL AND data_base64 != '' ORDER BY id ASC LIMIT ?",
          [limit],
        );

    if (!rows.length) break;

    const verifiedIds = [];
    for (const row of rows) {
      runProcessed++;
      const id = String(row.id || "");
      const contentType = String(row.content_type || "");
      const dataBase64 = String(row.data_base64 || "");
      cp.lastId = id;

      if (!id || !/^[a-zA-Z0-9_-]{4,128}$/.test(id) || !ALLOWED_MIME.has(contentType) || !dataBase64) {
        cp.skipped++;
        console.warn(`[Migration] Skipped invalid row: ${id || "(empty)"} (${contentType})`);
        continue;
      }

      try {
        const buffer = Buffer.from(dataBase64, "base64");
        if (buffer.byteLength === 0) {
          cp.skipped++;
          continue;
        }
        await r2Put(id, buffer, contentType);
        await r2VerifyObject(id, buffer.byteLength);
        verifiedIds.push(id);
        runMigrated++;
        runBytes += buffer.byteLength;
        cp.migrated++;
        cp.bytesMoved += buffer.byteLength;
      } catch (err) {
        runFailed++;
        cp.failed++;
        console.error(`[Migration] Failed ${id}: ${err instanceof Error ? err.message : String(err)}`);
      }
      await sleep(DELAY_MS);
    }

    if (verifiedIds.length > 0) {
      const placeholders = verifiedIds.map(() => "?").join(", ");
      await d1Query(
        `UPDATE media_assets SET data_base64 = '' WHERE id IN (${placeholders})`,
        verifiedIds,
      );
      console.log(
        `[Migration] Cleared ${verifiedIds.length} verified rows in D1 | run=${runMigrated} (${(runBytes / 1024 / 1024).toFixed(2)} MB) | total=${cp.migrated}`,
      );
    }

    saveCheckpoint(cp);
  }

  console.log(
    `[Migration] Done. migrated=${runMigrated}, failed=${runFailed}, moved=${(runBytes / 1024 / 1024).toFixed(2)} MB, lastId=${cp.lastId || "(none)"}`,
  );
  console.log("[Migration] Note: SQLite/D1 reclaims freed pages on subsequent writes or explicit VACUUM.");
}

runMigration().catch((err) => {
  if (err instanceof D1QuotaError) {
    console.warn(`[Migration] Stopped gracefully due to D1 daily quota (code 7500): ${err.message}`);
    process.exit(0);
  }
  console.error("[Migration] Fatal error:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
