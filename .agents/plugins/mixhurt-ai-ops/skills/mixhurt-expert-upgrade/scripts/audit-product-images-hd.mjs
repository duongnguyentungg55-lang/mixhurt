#!/usr/bin/env node
/**
 * Mix Hurt Wolka — Full HD Product Image Resolution & Display Pipeline Auditor
 * Zero-dependency binary header parser (WebP VP8/VP8L/VP8X, JPEG SOF, PNG IHDR)
 *
 * Usage:
 *   node .agents/plugins/mixhurt-ai-ops/skills/mixhurt-expert-upgrade/scripts/audit-product-images-hd.mjs
 *   node .agents/plugins/mixhurt-ai-ops/skills/mixhurt-expert-upgrade/scripts/audit-product-images-hd.mjs --csv reports/low-res-images.csv
 *   node .agents/plugins/mixhurt-ai-ops/skills/mixhurt-expert-upgrade/scripts/audit-product-images-hd.mjs --min-dim 1080 --csv reports/sub-fhd-images.csv
 */

import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const PIMG_DIR = path.join(ROOT, "public", "pimg");
const EXTRA_PATH = path.join(ROOT, "public", "pimg", "extra-products.json");
const MANIFEST_PATH = path.join(ROOT, "public", "pimg", "manifest.json");

function parseArgs(argv) {
  const args = {
    csv: "",
    json: "",
    minDim: 800, // default: export SD (<800px) & Thumbnail (<400px) for re-scraping
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--csv" && argv[i + 1]) {
      args.csv = argv[++i];
    } else if (a === "--json" && argv[i + 1]) {
      args.json = argv[++i];
    } else if (a === "--min-dim" && argv[i + 1]) {
      const v = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(v) && v > 0) args.minDim = v;
    }
  }
  return args;
}

function readImageDimensions(filePath) {
  const fd = fs.openSync(filePath, "r");
  try {
    const stat = fs.fstatSync(fd);
    const sizeBytes = stat.size;
    if (sizeBytes < 16) return { width: 0, height: 0, format: "invalid", sizeBytes };

    const headLen = Math.min(sizeBytes, 65536);
    const buf = Buffer.alloc(headLen);
    fs.readSync(fd, buf, 0, headLen, 0);

    // PNG: 89 50 4E 47 0D 0A 1A 0A, IHDR width@16, height@20
    if (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      headLen >= 24
    ) {
      return {
        width: buf.readUInt32BE(16),
        height: buf.readUInt32BE(20),
        format: "png",
        sizeBytes,
      };
    }

    // WebP: RIFF....WEBP
    if (
      buf.toString("ascii", 0, 4) === "RIFF" &&
      buf.toString("ascii", 8, 12) === "WEBP" &&
      headLen >= 30
    ) {
      const chunk = buf.toString("ascii", 12, 16);
      if (chunk === "VP8X") {
        const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
        const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
        return { width: w, height: h, format: "webp", sizeBytes };
      }
      if (chunk === "VP8 ") {
        // Lossy VP8 bitstream: sync code 0x9D 0x01 0x2A at offset 23
        if (buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
          const w = buf.readUInt16LE(26) & 0x3fff;
          const h = buf.readUInt16LE(28) & 0x3fff;
          return { width: w, height: h, format: "webp", sizeBytes };
        }
      }
      if (chunk === "VP8L" && buf[20] === 0x2f) {
        const b0 = buf[21];
        const b1 = buf[22];
        const b2 = buf[23];
        const b3 = buf[24];
        const w = 1 + (((b1 & 0x3f) << 8) | b0);
        const h = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
        return { width: w, height: h, format: "webp", sizeBytes };
      }
    }

    // JPEG: FF D8
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let fullBuf = buf;
      let offset = 2;
      while (offset + 4 < fullBuf.length) {
        if (fullBuf[offset] !== 0xff) {
          offset++;
          continue;
        }
        while (offset < fullBuf.length && fullBuf[offset] === 0xff) offset++;
        if (offset >= fullBuf.length) break;
        const marker = fullBuf[offset++];
        if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
        if (marker >= 0xd0 && marker <= 0xd8) continue;
        if (offset + 2 > fullBuf.length) break;
        const segLen = fullBuf.readUInt16BE(offset);
        if (
          (marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) ||
          (marker >= 0xcd && marker <= 0xcf)
        ) {
          if (offset + 7 <= fullBuf.length) {
            const h = fullBuf.readUInt16BE(offset + 3);
            const w = fullBuf.readUInt16BE(offset + 5);
            return { width: w, height: h, format: "jpeg", sizeBytes };
          }
          break;
        }
        offset += segLen;
        if (offset >= fullBuf.length && fullBuf.length < sizeBytes && sizeBytes <= 2 * 1024 * 1024) {
          fullBuf = fs.readFileSync(filePath);
        }
      }
    }

    return { width: 0, height: 0, format: "unknown", sizeBytes };
  } finally {
    fs.closeSync(fd);
  }
}

function classifyTier(w, h) {
  const maxDim = Math.max(w || 0, h || 0);
  if (maxDim <= 0) return "broken";
  if (maxDim >= 1080) return "full_hd";
  if (maxDim >= 800) return "hd";
  if (maxDim >= 400) return "sd";
  return "thumbnail";
}

function detectPrefix(filename) {
  if (filename.startsWith("hw_")) return "hw_";
  if (filename.startsWith("wc_")) return "wc_";
  if (filename.startsWith("m_")) return "m_";
  return "hash_other";
}

function csvEscape(value) {
  const str = String(value ?? "");
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function main() {
  const args = parseArgs(process.argv);

  if (!fs.existsSync(PIMG_DIR)) {
    console.error(`Directory not found: ${PIMG_DIR}`);
    process.exit(1);
  }

  // Build reverse lookup: /pimg/<file> -> catalog product metadata
  const imageToProducts = new Map();
  const addRef = (imgPath, meta) => {
    if (!imgPath) return;
    const clean = imgPath.split("?")[0];
    if (!imageToProducts.has(clean)) imageToProducts.set(clean, []);
    imageToProducts.get(clean).push(meta);
  };

  if (fs.existsSync(EXTRA_PATH)) {
    try {
      const extras = JSON.parse(fs.readFileSync(EXTRA_PATH, "utf8"));
      if (Array.isArray(extras)) {
        for (const p of extras) {
          addRef(p.imageUrl, {
            id: p.id || "",
            sku: p.sku || "",
            name: p.name || "",
            category: p.category || "",
            source: "extra-products.json",
          });
        }
      }
    } catch (err) {
      console.warn(`Warning: Could not parse extra-products.json: ${err.message}`);
    }
  }

  if (fs.existsSync(MANIFEST_PATH)) {
    try {
      const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
      for (const [id, imgUrl] of Object.entries(manifest)) {
        addRef(String(imgUrl), {
          id,
          sku: id,
          name: "",
          category: "",
          source: "d1-manifest",
        });
      }
    } catch (err) {
      console.warn(`Warning: Could not parse manifest.json: ${err.message}`);
    }
  }

  const files = fs
    .readdirSync(PIMG_DIR)
    .filter((f) => /\.(webp|jpe?g|png)$/i.test(f))
    .sort();

  const buckets = {
    full_hd: 0,
    hd: 0,
    sd: 0,
    thumbnail: 0,
    broken: 0,
  };
  const byPrefix = {};
  const byFormat = {};
  const lowResRows = [];
  let totalBytes = 0;

  for (const filename of files) {
    const fullPath = path.join(PIMG_DIR, filename);
    const info = readImageDimensions(fullPath);
    const tier = classifyTier(info.width, info.height);
    const prefix = detectPrefix(filename);
    const maxDim = Math.max(info.width, info.height);

    buckets[tier]++;
    totalBytes += info.sizeBytes;
    byFormat[info.format] = (byFormat[info.format] || 0) + 1;
    if (!byPrefix[prefix]) {
      byPrefix[prefix] = { total: 0, full_hd: 0, hd: 0, sd: 0, thumbnail: 0, broken: 0 };
    }
    byPrefix[prefix].total++;
    byPrefix[prefix][tier]++;

    if (maxDim < args.minDim) {
      const webPath = `/pimg/${filename}`;
      const refs = imageToProducts.get(webPath) || [
        { id: "", sku: "", name: "", category: "", source: "unreferenced" },
      ];
      for (const ref of refs) {
        lowResRows.push({
          tier,
          max_dim_px: maxDim,
          width_px: info.width,
          height_px: info.height,
          format: info.format,
          size_kb: Math.round((info.sizeBytes / 1024) * 10) / 10,
          prefix,
          image_path: webPath,
          product_id: ref.id,
          sku: ref.sku,
          category: ref.category,
          name: ref.name,
          catalog_source: ref.source,
        });
      }
    }
  }

  lowResRows.sort((a, b) => a.max_dim_px - b.max_dim_px || a.image_path.localeCompare(b.image_path));

  const total = files.length || 1;
  const pct = (n) => `${((n / total) * 100).toFixed(1)}%`;

  console.log("=== Mix Hurt Wolka — Full HD Product Image Audit ===");
  console.log(`Scanned files : ${files.length} (${(totalBytes / (1024 * 1024)).toFixed(1)} MB)`);
  console.log(`Formats       : ${JSON.stringify(byFormat)}`);
  console.log("");
  console.log("Resolution Tiers:");
  console.log(`  FULL HD (>=1080px) : ${String(buckets.full_hd).padStart(6)} (${pct(buckets.full_hd)})`);
  console.log(`  HD (800-1079px)    : ${String(buckets.hd).padStart(6)} (${pct(buckets.hd)})`);
  console.log(`  SD (400-799px)     : ${String(buckets.sd).padStart(6)} (${pct(buckets.sd)})`);
  console.log(`  Thumbnail (<400px) : ${String(buckets.thumbnail).padStart(6)} (${pct(buckets.thumbnail)})`);
  console.log(`  Broken / unreadable: ${String(buckets.broken).padStart(6)} (${pct(buckets.broken)})`);
  console.log("");
  console.log("Breakdown by Source Prefix:");
  for (const [pref, stats] of Object.entries(byPrefix).sort((a, b) => b[1].total - a[1].total)) {
    console.log(
      `  ${pref.padEnd(12)} total=${String(stats.total).padStart(5)} | FHD=${String(stats.full_hd).padStart(5)} | HD=${String(stats.hd).padStart(4)} | SD=${String(stats.sd).padStart(4)} | Thumb=${String(stats.thumbnail).padStart(2)} | Broken=${stats.broken}`,
    );
  }
  console.log("");
  console.log(
    `Low-res entries (< ${args.minDim}px) queued for HD re-scrape/replacement: ${lowResRows.length}`,
  );

  if (args.csv) {
    const outPath = path.resolve(ROOT, args.csv);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const headers = [
      "tier",
      "max_dim_px",
      "width_px",
      "height_px",
      "format",
      "size_kb",
      "prefix",
      "image_path",
      "product_id",
      "sku",
      "category",
      "name",
      "catalog_source",
    ];
    const lines = [headers.join(",")];
    for (const row of lowResRows) {
      lines.push(headers.map((h) => csvEscape(row[h])).join(","));
    }
    fs.writeFileSync(outPath, `${lines.join("\n")}\n`, "utf8");
    console.log(`Exported CSV report: ${args.csv} (${lowResRows.length} rows)`);
  }

  if (args.json) {
    const outPath = path.resolve(ROOT, args.json);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(
      outPath,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          totalFiles: files.length,
          totalSizeMb: Math.round((totalBytes / (1024 * 1024)) * 10) / 10,
          minDimThresholdPx: args.minDim,
          formats: byFormat,
          tiers: buckets,
          byPrefix,
          lowResCount: lowResRows.length,
          lowResItems: lowResRows,
        },
        null,
        2,
      ) + "\n",
      "utf8",
    );
    console.log(`Exported JSON report: ${args.json}`);
  }

  if (buckets.broken > 0) {
    process.exitCode = 2;
  }
}

main();
