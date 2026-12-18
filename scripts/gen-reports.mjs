// scripts/gen-reports.mjs
// Xuat 3 CSV ra sot dot tu D1 (chay can quyen D1 remote):
//   node scripts/gen-reports.mjs
// Can: npx wrangler dang nhap, co quyen D1 mixhurtwolka-db.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const REPO = process.cwd();
const REPORTS = path.join(REPO, "reports");
const DB = "mixhurtwolka-db";
fs.mkdirSync(REPORTS, { recursive: true });

function d1(sql) {
  const out = execFileSync("npx", ["wrangler", "d1", "execute", DB, "--remote", "--format=json", "--command", sql], {
    encoding: "utf8", maxBuffer: 200 * 1024 * 1024,
  });
  const parsed = JSON.parse(out);
  const blocks = Array.isArray(parsed) ? parsed : [parsed];
  for (const b of blocks) if (b && Array.isArray(b.results)) return b.results;
  return [];
}
function csv(headers, rows) {
  const esc = (v) => { const s = String(v == null ? "" : v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [headers.join(","), ...rows.map(r => headers.map(h => esc(r[h])).join(","))].join("\n") + "\n";
}

// --- Price audit: viber_ingest_items theo markup_percent ---
try {
  const rows = d1("SELECT id, source, chat_name, sender_name, raw_text, supplier_price, final_price, markup_percent, status, status_reason FROM viber_ingest_items ORDER BY markup_percent, id;");
  const data = rows.map(r => ({
    sku: "", name: (r.chat_name || "") + " | " + (r.sender_name || ""),
    markup_percent: r.markup_percent ?? 0, supplier_price: r.supplier_price ?? "", final_price: r.final_price ?? "",
    status: r.status ?? "", note: (r.status_reason || "").slice(0, 120),
  }));
  fs.writeFileSync(path.join(REPORTS, "price-audit-2026-12-18.csv"), csv(["sku","name","markup_percent","supplier_price","final_price","status","note"], data), "utf8");
  console.log("price-audit-2026-12-18.csv:", data.length, "hang");
} catch (e) { console.warn("price-audit bo qua:", e.message); }

// --- Viber drafts khong gia ---
try {
  const rows = d1("SELECT id, source, chat_type, chat_name, sender_name, raw_text, ocr_text, supplier_price, final_price, markup_percent, status, status_reason FROM viber_ingest_items WHERE (supplier_price IS NULL OR final_price IS NULL) AND status LIKE 'draft%' ORDER BY id;");
  const data = rows.map(r => ({
    id: r.id, source: r.source ?? "", chat_type: r.chat_type ?? "", chat_name: r.chat_name ?? "",
    sender_name: r.sender_name ?? "", raw_text: (r.raw_text || "").slice(0, 160),
    supplier_price: r.supplier_price ?? "", final_price: r.final_price ?? "", markup_percent: r.markup_percent ?? 0,
    status: r.status ?? "", status_reason: (r.status_reason || "").slice(0, 160),
  }));
  fs.writeFileSync(path.join(REPORTS, "viber-drafts-no-price.csv"), csv(["id","source","chat_type","chat_name","sender_name","raw_text","supplier_price","final_price","markup_percent","status","status_reason"], data), "utf8");
  console.log("viber-drafts-no-price.csv:", data.length, "hang");
} catch (e) { console.warn("viber-drafts bo qua:", e.message); }

// --- Duplicate products (nhom ten) ---
try {
  const rows = d1("SELECT name, COUNT(*) as cnt, GROUP_CONCAT(DISTINCT sku) as skus FROM products WHERE name <> '' GROUP BY name HAVING cnt > 1 ORDER BY cnt DESC, name;");
  const data = rows.map(r => ({ name: r.name ?? "", count: Number(r.cnt ?? 0), skus: (r.skus || "").slice(0, 300) }));
  fs.writeFileSync(path.join(REPORTS, "duplicate-products.csv"), csv(["name","count","skus"], data), "utf8");
  console.log("duplicate-products.csv:", data.length, "nhom");
} catch (e) { console.warn("duplicate-products bo qua:", e.message); }

console.log("Hoan tat. Xem thu muc reports/");
