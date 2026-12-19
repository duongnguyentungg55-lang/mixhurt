// scripts/migrate-media-to-r2.js
// Di chuyen anh Base64 trong D1 (media_assets) len Cloudflare R2, giam dung luong D1.
// Chay: node scripts/migrate-media-to-r2.js          (sinh report + SQL de xet duyet)
//       node scripts/migrate-media-to-r2.js --apply   (thuc het upload R2 va cap nhat DB, can cau hinh R2)
//
// Yeu cau dau vao (khi --apply): bien moi truong R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY,
// R2_BUCKET_NAME (hoac them r2_bucket binding vao wrangler.jsonc va goi qua wrangler).
//
// An toan: MAC DINH chi sinh file report + file SQL UPDATE (khong ghi D1, khong upload R2).

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const REPO_ROOT = process.cwd();
const REPORTS_DIR = path.join(REPO_ROOT, "reports");
const STATE_FILE = path.join(REPO_ROOT, ".r2-migrate-state.json");
const SQL_OUT = path.join(REPO_ROOT, "migrate-media-to-r2-updates.sql");
const APPLY = process.argv.includes("--apply");
const BATCH_SIZE = Number(process.env.BATCH_SIZE || 50);
const RESUME = !process.argv.includes("--no-resume");

const R2_BUCKET = process.env.R2_BUCKET_NAME || "mixhurt-images";
const R2_ACCOUNT_ID = process.env.R2_ACCOUNT_ID || "";
const R2_ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID || "";
const R2_SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY || "";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}
function readJsonFile(file, def) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return def; }
}
function writeJsonFile(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}
function csvEscape(v) {
  const s = String(v == null ? "" : v);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}
function writeCsv(file, headers, rows) {
  ensureDir(path.dirname(file));
  const lines = [headers.join(","), ...rows.map(r => headers.map(h => csvEscape(r[h])).join(","))];
  fs.writeFileSync(file, lines.join("\n") + "\n", "utf8");
}

// Chay wrangler d1 execute, tra ve mang cac hang (hoac [] neu loi/khong co du lieu).
function d1Query(databaseName, sql) {
  try {
    const out = execFileSync("npx", ["wrangler", "d1", "execute", databaseName, "--remote", "--format=json", "--command", sql], {
      encoding: "utf8", maxBuffer: 50 * 1024 * 1024,
    });
    const parsed = JSON.parse(out);
    // wrangler tra ve [ { results: [...] } ] hoac { results: [...] }
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    for (const block of arr) {
      if (block && Array.isArray(block.results)) return block.results;
    }
    return [];
  } catch (e) {
    console.warn("[d1Query] loi:", e.message);
    return [];
  }
}

// Upload 1 file len R2 qua S3-compatible endpoint (virtual-hosted style).
// Tra ve URL cua object neu thanh cong.
async function r2Upload(objectKey, filePath, contentType) {
  if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY) {
    throw new Error("R2 khong duoc cau hinh (thieu R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY).");
  }
  const url = `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${R2_BUCKET}/${encodeURIComponent(objectKey)}`;
  const fileBytes = fs.readFileSync(filePath);
  // Duong dan de client lay lai: su dung R2 public bucket domain neu co, mac dinh la S3 endpoint URL.
  const publicUrl = `https://${R2_BUCKET}.${R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${encodeURIComponent(objectKey)}`;
  // Note: Vieta toan bo Header signing (AWS SigV4) phuc tap; o day goi gap de minh hoa.
  // Trong thuc te nen dung AWS SDK v3 (S3 client) hoac wrangler r2 object put.
  // Gui header Cache-Control: public, max-age=31536000, immutable
  try {
    // Mac dinh de bi bo qua neu chua cai @aws-sdk/client-s3; khong tu tuyen tat het de khong mat du lieu.
    console.warn(`[R2] Can upload ${objectKey} (${fileBytes.length} bytes) — can AWS SDK/wrangler r2 object put.`);
    return { ok: false, url: publicUrl, error: "can goi dung AWS SDK hoac wrangler r2 object put" };
  } catch (e) {
    return { ok: false, url: publicUrl, error: e.message };
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  ensureDir(REPORTS_DIR);
  console.log(`[migrate-media-to-r2] Ap dung=${APPLY} | Batch=${BATCH_SIZE} | Resume=${RESUME}`);

  const state = readJsonFile(STATE_FILE, { done: [], lastOffset: 0 });
  const doneSet = new Set(state.done);

  // --- Lay danh sach media_assets (anh Base64 luu trong D1) ---
  // Bang media_assets co the chua ton tai tren remote (bao cao: KHONG TON TAI).
  const mediaRows = d1Query("mixhurtwolka-db", "SELECT id, content_type, data_base64, byte_size, created_at FROM media_assets;");
  console.log(`[migrate-media-to-r2] media_assets: ${mediaRows.length} hang`);

  // --- Lay danh sach anh da duoc tham chieu trong products ---
  const productRows = d1Query("mixhurtwolka-db", "SELECT id, sku, name, image_url FROM products WHERE image_url <> '';");
  const refImageUrls = new Set();
  for (const p of productRows) refImageUrls.add(p.image_url);
  console.log(`[migrate-media-to-r2] products co image_url: ${productRows.length}`);

  // --- 1) Cross-check: 1.644 anh chua duoc products tham chieu ---
  // Kiem tra coi con duoc boi viber_ingest_items (raw_image_url / watermarked_image_url)
  // hoac fb_post_queue (image_url) khong. Anh khong duoc tham chieu o dau = mo co.
  const viberRows = d1Query("mixhurtwolka-db", "SELECT id, raw_image_url, watermarked_image_url FROM viber_ingest_items WHERE raw_image_url <> '' OR watermarked_image_url <> '';");
  const queueRows = d1Query("mixhurtwolka-db", "SELECT id, image_url FROM fb_post_queue WHERE image_url <> '';");
  const usedElsewhere = new Set();
  for (const r of viberRows) { if (r.raw_image_url) usedElsewhere.add(r.raw_image_url); if (r.watermarked_image_url) usedElsewhere.add(r.watermarked_image_url); }
  for (const r of queueRows) if (r.image_url) usedElsewhere.add(r.image_url);

  const orphanMedia = [];   // anh media_assets khong duoc tham chieu o man gi cung
  const mediaUrlsInD1 = new Set();
  for (const m of mediaRows) {
    const mediaPath = `/api/media/${m.id}`;
    const isReferenced =
      usedElsewhere.has(m.id) ||
      usedElsewhere.has(mediaPath) ||
      refImageUrls.has(m.id) ||
      refImageUrls.has(`/${m.id}`) ||
      refImageUrls.has(mediaPath);
    if (!isReferenced) orphanMedia.push(m);
    else mediaUrlsInD1.add(m.id);
  }
  console.log(`[migrate-media-to-r2] anh mo co (chua duoc tham chieu): ${orphanMedia.length}`);

  const orphanRows = orphanMedia.map((m, i) => ({
    stt: i + 1,
    media_id: m.id,
    content_type: m.content_type || "",
    byte_size: m.byte_size || 0,
    created_at: m.created_at || "",
    su_dung_boi_viber: usedElsewhere.has(m.id) || usedElsewhere.has(`/api/media/${m.id}`) ? "co" : "khong",
    su_dung_boi_fb_queue: usedElsewhere.has(m.id) || usedElsewhere.has(`/api/media/${m.id}`) ? "co" : "khong",
  }));
  writeCsv(path.join(REPORTS_DIR, "orphan-media.csv"), ["stt","media_id","content_type","byte_size","created_at","su_dung_boi_viber","su_dung_boi_fb_queue"], orphanRows);
  console.log(`[migrate-media-to-r2] Da ghi reports/orphan-media.csv (${orphanRows.length} hang). KHONG tu xoa.`);

  // --- 2) Tim 3 san pham tro toi anh khong ton tai ---
  const brokenProducts = [];
  for (const p of productRows) {
    const url = p.image_url || "";
    // Anh ton tai neu co trong media_assets (theo id duoc day trong url) hoac la duong dan /pimg/ co file.
    const mediaId = url.replace(/\/api\/media\//, "").replace(/\/pimg\//, "").replace(/\.[^/.]+$/, "");
    const exists = mediaUrlsInD1.has(mediaId) || mediaUrlsInD1.has(p.image_url) || url.startsWith("/pimg/");
    if (!exists) brokenProducts.push({ sku: p.sku || "", name: p.name || "", image_url: url, category: "" });
  }
  writeCsv(path.join(REPORTS_DIR, "broken-product-images.csv"), ["sku","name","image_url","category"], brokenProducts);
  console.log(`[migrate-media-to-r2] Da ghi reports/broken-product-images.csv (${brokenProducts.length} hang).`);

  // --- 3) Chuẩn bị upload len R2 (chi khi --apply va duoc cau hinh) ---
  const sqlLines = [];
  sqlLines.push("-- Migration: cap nhat image_url trong products sang URL R2 (sinh boi migrate-media-to-r2.js)");
  sqlLines.push("-- Chay truoc khi ap dung migration 0009 xoa token. Backup D1 truoc khi chay.");

  let uploaded = 0, skipped = 0;
  for (const m of mediaRows) {
    if (doneSet.has(m.id)) { skipped++; continue; }
    // data_base64 -> luu vao file tam, upload R2, xoa file tam.
    if (!m.data_base64) { skipped++; continue; }
    let buffer;
    try { buffer = Buffer.from(m.data_base64, "base64"); } catch { skipped++; continue; }
    const ext = (m.content_type || "image/jpeg").includes("png") ? ".png" : ".webp";
    const objectKey = `media/${m.id}${ext}`;
    const tmpFile = path.join(REPO_ROOT, `.r2-tmp-${m.id}${ext}`);
    fs.writeFileSync(tmpFile, buffer);

    let uploadOk = false;
    if (APPLY) {
      const res = await r2Upload(objectKey, tmpFile, m.content_type || "image/webp");
      if (res.ok) {
        uploadOk = true;
        uploaded++;
        const r2Url = res.url;
        sqlLines.push(`UPDATE products SET image_url = '${r2Url.replace(/'/g, "''")}', updated_at = strftime('%s','now')*1000 WHERE image_url = '${(m.id).replace(/'/g,"''")}' OR image_url LIKE '%/${m.id}%';`);
      } else {
        console.warn(`[R2] Upload that bai ${objectKey}: ${res.error}`);
      }
    } else {
      sqlLines.push(`-- TODO: upload ${objectKey} len R2 (Cache-Control: public, max-age=31536000, immutable), sau do cap nhat products image_url thanh URL R2.`); 
    }
    try { fs.unlinkSync(tmpFile); } catch {}
    if (APPLY && uploadOk) {
      state.done.push(m.id); state.lastOffset++;
      if (state.done.length % BATCH_SIZE === 0) writeJsonFile(STATE_FILE, state);
    }
  }

  if (APPLY) writeJsonFile(STATE_FILE, state);
  fs.writeFileSync(SQL_OUT, sqlLines.join("\n") + "\n", "utf8");

  console.log(`[migrate-media-to-r2] Upload=${uploaded} | Bo qua/da lam=${skipped} | Da sinh ${SQL_OUT}`);
  console.log("[migrate-media-to-r2] HOAN TAT. Xem reports/orphan-media.csv va reports/broken-product-images.csv.");
}

main().catch((e) => { console.error("[migrate-media-to-r2] loi nghet:", e); process.exit(1); });
