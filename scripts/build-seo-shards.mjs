#!/usr/bin/env node
/**
 * Pre-build static SEO shard generator for Mix Hurt Wolka.
 *
 * Splits public/pimg/extra-products.json into 64 compact shards (~50-80 KB each)
 * under public/pimg/seo-shards/<prefix>.json (deterministic FNV-1a bucket 00..3f),
 * plus meta.json (~1 KB category counts) and sitemap-static.xml (served straight
 * by Cloudflare Static Assets at 0 ms Worker CPU).
 *
 * Keeps public/pimg/extra-products.json untouched for CI & Python bot fallback.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SHARD_COUNT = 128;
const BASE_URL = "https://mixhurtwolka.shop";

const BLOCKED_SUPPLIER_DOMAINS = [
  "hurtowniawolka.com",
  "wolka-centrum.eu",
  "wolkacentrum.eu",
  "wolka24.com",
  "wolkahurt.pl",
  "wolkahurtownia.pl",
  "wukonghurtownia.pl",
  "media.wukonghurtownia.pl",
  "ehurtwolka.pl",
  "centrumhurt.pl",
  "gdonline.pl",
  "e24wolka.eu",
  "asg3hurt.com",
  "ikonka.eu",
  "hurtowniazabawek.pl",
  "hurtowniaprzemyslowa.pl",
];

const BLOCKED_PATTERN = BLOCKED_SUPPLIER_DOMAINS.map((d) =>
  d.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
).join("|");
const BLOCKED_URL_RE = new RegExp(
  `(?:https?:\\/\\/)?(?:[a-z0-9-]+\\.)*(?:${BLOCKED_PATTERN})(?:\\/[^\\s,;)\\]]*)?`,
  "gi",
);
const EXTERNAL_HTTP_RE = /https?:\/\/(?!(?:www\.)?mixhurtwolka\.shop\b)[^\s,;\])]+/gi;
const INTERNAL_TOKEN_RE =
  /\b(?:supplier_unit_netto|wholesale_origin|raw_encoded_tokens|decoded_candidates_json|cipher_[a-z0-9_]*|cluster_key)\b/gi;
const BOOTH_HALA_RE = /\b(?:hala|boks|stoisko)\s*[:#-]?\s*[A-Za-z0-9_-]*/gi;
const MULTI_WS_RE = /\s{2,}/g;

function sanitizeText(raw) {
  if (!raw) return "";
  return String(raw)
    .trim()
    .replace(BLOCKED_URL_RE, "")
    .replace(EXTERNAL_HTTP_RE, "")
    .replace(INTERNAL_TOKEN_RE, "")
    .replace(BOOTH_HALA_RE, "")
    .replace(MULTI_WS_RE, " ")
    .trim();
}

function xmlEscape(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function formatLastmod(ts) {
  const now = Date.now();
  const safe =
    typeof ts === "number" && Number.isFinite(ts) && ts > 1_577_836_800_000
      ? Math.min(ts, now)
      : now;
  return new Date(safe).toISOString().slice(0, 10);
}

/** Deterministic FNV-1a 32-bit hash -> 2-char hex bucket ("00".."3f"). Must match worker/index.ts. */
function shardPrefixForKey(rawKey) {
  const key = String(rawKey || "").trim().toUpperCase();
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const bucket = (hash >>> 0) % SHARD_COUNT;
  return bucket.toString(16).padStart(2, "0");
}

function main() {
  const repoRoot = process.cwd();
  const srcPath = join(repoRoot, "public", "pimg", "extra-products.json");
  const outDir = join(repoRoot, "public", "pimg", "seo-shards");

  const raw = JSON.parse(readFileSync(srcPath, "utf8"));
  if (!Array.isArray(raw)) {
    throw new Error("Expected public/pimg/extra-products.json to be a JSON array");
  }

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  /** @type {Array<Record<string, object>>} */
  const buckets = Array.from({ length: SHARD_COUNT }, () => ({}));
  /** @type {Record<string, number>} */
  const categoryCounts = {};
  const seenIds = new Set();
  const sitemapEntries = [];
  const now = Date.now();
  let total = 0;

  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const sku = typeof item.sku === "string" ? item.sku.trim() : "";
    const name = sanitizeText(item.name || "");
    const packPrice = Number(item.packPrice);
    if (!id || !name || !Number.isFinite(packPrice) || packPrice <= 0) continue;
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    const category = sanitizeText(item.category || "Akcesoria") || "Akcesoria";
    const packSizeRaw = Number(item.packSize);
    const packSize = Number.isFinite(packSizeRaw) && packSizeRaw > 0 ? Math.round(packSizeRaw) : 1;
    const createdAt = Number.isFinite(Number(item.createdAt)) && Number(item.createdAt) > 0 ? Number(item.createdAt) : now;
    const updatedAt = Number.isFinite(Number(item.updatedAt)) && Number(item.updatedAt) > 0 ? Number(item.updatedAt) : createdAt;
    const imageUrl = typeof item.imageUrl === "string" ? item.imageUrl.trim() : "";

    const record = {
      id,
      sku,
      category,
      name,
      packSize,
      packPrice: Math.round(packPrice * 100) / 100,
      variant: sanitizeText(item.variant || ""),
      badge: typeof item.badge === "string" ? sanitizeText(item.badge) : "",
      stock: typeof item.stock === "string" && item.stock.trim() ? item.stock.trim() : "Dostępny",
      imageUrl: imageUrl.startsWith("/pimg/") || imageUrl.startsWith("/api/") ? imageUrl : "",
      desc: sanitizeText(item.desc || ""),
      updatedAt,
    };

    const idKey = id.toUpperCase();
    const idBucketIdx = Number.parseInt(shardPrefixForKey(idKey), 16);
    buckets[idBucketIdx][idKey] = record;

    if (sku) {
      const skuKey = sku.toUpperCase();
      const skuBucketIdx = Number.parseInt(shardPrefixForKey(skuKey), 16);
      buckets[skuBucketIdx][skuKey] = record;
    }

    categoryCounts[category] = (categoryCounts[category] || 0) + 1;
    total++;

    sitemapEntries.push(
      `  <url><loc>${xmlEscape(`${BASE_URL}/?produkt=${encodeURIComponent(id)}`)}</loc><lastmod>${formatLastmod(updatedAt)}</lastmod><changefreq>weekly</changefreq><priority>0.6</priority></url>`,
    );
  }

  let maxShardBytes = 0;
  let totalShardBytes = 0;
  for (let i = 0; i < SHARD_COUNT; i++) {
    const prefix = i.toString(16).padStart(2, "0");
    const json = JSON.stringify(buckets[i]);
    const bytes = Buffer.byteLength(json, "utf8");
    maxShardBytes = Math.max(maxShardBytes, bytes);
    totalShardBytes += bytes;
    writeFileSync(join(outDir, `${prefix}.json`), json);
  }

  const meta = {
    total,
    shardCount: SHARD_COUNT,
    categoryCounts,
    generatedAt: new Date(now).toISOString(),
  };
  writeFileSync(join(outDir, "meta.json"), JSON.stringify(meta));

  const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemapEntries.join("\n")}\n</urlset>\n`;
  writeFileSync(join(outDir, "sitemap-static.xml"), sitemapXml);

  console.log(
    `[seo-shards] Built ${SHARD_COUNT} shards for ${total} items (avg ${(totalShardBytes / SHARD_COUNT / 1024).toFixed(1)} KB, max ${(maxShardBytes / 1024).toFixed(1)} KB) + sitemap-static.xml (${(Buffer.byteLength(sitemapXml, "utf8") / 1024).toFixed(1)} KB)`,
  );
}

main();
