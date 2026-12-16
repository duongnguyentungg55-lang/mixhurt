#!/usr/bin/env node
// Uses Gemini vision to read each product photo and estimate how many retail pieces are in ONE
// selling box/pack, then corrects packSize / variant / name in public/pimg/extra-products.json.
//
//   GEMINI_API_KEY=... node scripts/ai-fix-pack-size.mjs                 # dry run, packSize >= 24
//   GEMINI_API_KEY=... node scripts/ai-fix-pack-size.mjs --min 13        # wider candidate set
//   GEMINI_API_KEY=... node scripts/ai-fix-pack-size.mjs --skus HW-237204,HW-890944
//   GEMINI_API_KEY=... node scripts/ai-fix-pack-size.mjs --apply         # write high-confidence fixes
//
// Prices are NOT changed: packPrice is treated as the price of one selling pack.
import { readFile, writeFile } from "node:fs/promises";

const arg = (n, d) => {
  const i = process.argv.indexOf(`--${n}`);
  return i < 0 ? d : (process.argv[i + 1]?.startsWith("--") || i + 1 >= process.argv.length ? true : process.argv[i + 1]);
};
const KEY = process.env.GEMINI_API_KEY;
const MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const BASE = process.env.GEMINI_BASE || "https://generativelanguage.googleapis.com/v1beta";
const FILE = "public/pimg/extra-products.json";
const MIN = Number(arg("min", 24));
const MIN_CONF = Number(arg("min-confidence", 0.8));
const SKUS = (arg("skus", "") || "").split(",").map((s) => s.trim()).filter(Boolean);
const LIMIT = Number(arg("limit", Infinity));
const APPLY = process.argv.includes("--apply");
if (!KEY) {
  console.error("Set GEMINI_API_KEY");
  process.exit(1);
}

const PROMPT = `You are checking a wholesale product photo. Decide how many individual retail pieces are in ONE selling box / display box / inner pack shown (not a master carton of many boxes).
Rules: 1) text printed on the box such as "12 PCS" or "6 szt." wins; 2) otherwise count the individually wrapped pieces visible in the box/tray; 3) if the photo shows a single item or a kit, answer 1; 4) if you cannot tell, use null.
Return JSON: {"pieces": integer|null, "confidence": number 0-1, "evidence": short string}`;

async function ask(imageB64, mime) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(`${BASE}/models/${MODEL}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": KEY },
      body: JSON.stringify({
        contents: [{ parts: [{ text: PROMPT }, { inline_data: { mime_type: mime, data: imageB64 } }] }],
        generationConfig: { temperature: 0, responseMimeType: "application/json" },
      }),
    });
    if (res.status === 429 || res.status >= 500) { await new Promise((r) => setTimeout(r, 1500 * (attempt + 1))); continue; }
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const json = await res.json();
    const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
    return JSON.parse(text.replace(/```json|```/g, "").trim());
  }
  throw new Error("rate limited");
}

const products = JSON.parse(await readFile(FILE, "utf8"));
let todo = products.filter((p) => (SKUS.length ? SKUS.includes(p.sku) : p.packSize >= MIN));
todo = todo.slice(0, LIMIT);
console.log(`Candidates: ${todo.length} (model ${MODEL}, ${APPLY ? "APPLY" : "dry run"})`);

const report = [];
let idx = 0;
async function worker() {
  while (idx < todo.length) {
    const p = todo[idx++];
    try {
      const file = p.imageUrl.replace(/^\//, "public/");
      const mime = file.endsWith(".webp") ? "image/webp" : file.endsWith(".png") ? "image/png" : "image/jpeg";
      const r = await ask((await readFile(file)).toString("base64"), mime);
      report.push({ sku: p.sku, name: p.name, oldPackSize: p.packSize, pieces: r.pieces, confidence: r.confidence, evidence: r.evidence });
    } catch (e) {
      report.push({ sku: p.sku, name: p.name, oldPackSize: p.packSize, error: String(e.message || e) });
    }
  }
}
await Promise.all([worker(), worker(), worker()]);

const bySku = new Map(products.map((p) => [p.sku, p]));
let changed = 0;
for (const r of report) {
  const ok = Number.isInteger(r.pieces) && r.pieces >= 1 && r.pieces < r.oldPackSize && r.confidence >= MIN_CONF;
  r.willChange = ok;
  if (ok && APPLY) {
    const p = bySku.get(r.sku);
    p.packSize = r.pieces;
    p.variant = p.variant.replace(/Pakiet \d+ szt\./, `Pakiet ${r.pieces} szt.`);
    p.name = p.name.replace(/(paczka )\d+( szt)/i, `$1${r.pieces}$2`);
    changed++;
  }
}
await writeFile("ai-pack-size-report.json", JSON.stringify(report, null, 2));
if (APPLY) await writeFile(FILE, JSON.stringify(products));
console.table(report.map((r) => ({ sku: r.sku, old: r.oldPackSize, ai: r.pieces ?? "-", conf: r.confidence ?? "-", change: r.willChange ? "YES" : "no", note: (r.error || r.evidence || "").slice(0, 60) })));
console.log(APPLY ? `Updated ${changed} products. Bump ?v= in src/main.ts and redeploy.` : "Dry run only. Review ai-pack-size-report.json, then re-run with --apply.");
