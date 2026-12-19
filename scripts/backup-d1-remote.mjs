#!/usr/bin/env node
// scripts/backup-d1-remote.mjs
// Export toan bo du lieu tu D1 production (--remote) ra file .sql de sao luu truoc moi thao tac ghi.
// Chi DOC (read-only), KHONG ghi vao D1.
// Yeu cau: da wrangler login (co CLOUDFLARE_API_TOKEN hoac da dang nhap qua wrangler).
// Run: node scripts/backup-d1-remote.mjs [db-name]
//
// Xuat:
//   - scripts/backups/d1-remote-<db>-<timestamp>.sql  (toan bo cau truc + du lieu cac bang)
//   - scripts/backups/d1-remote-<db>-<timestamp>.count.json  (thong ke so dong moi bang)

import fs from "fs";
import path from "path";
import { execSync } from "child_process";

const DB_NAME = process.argv[2] || "mixhurtwolka-db";
const BACKUP_DIR = path.resolve("scripts/backups");
const TABLES = [
  "products",
  "store_settings",
  "orders",
  "media_assets",
  "admin_sessions",
  "admin_login_attempts",
  "hothit_tracking",
  "messenger_bot_state",
];

function nowStamp() {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

function wrangler(cmd) {
  return execSync(`npx wrangler d1 execute ${DB_NAME} --remote --command="${cmd}"`, {
    stdio: ["pipe", "pipe", "pipe"],
    timeout: 300000,
  }).stdout.toString();
}

function main() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });

  const stamp = nowStamp();
  const sqlFile = path.join(BACKUP_DIR, `d1-remote-${DB_NAME}-${stamp}.sql`);
  const countFile = path.join(BACKUP_DIR, `d1-remote-${DB_NAME}-${stamp}.count.json`);

  console.log(`=== Backup D1 remote: ${DB_NAME} ===`);
  console.log(`Thoi gian: ${new Date().toISOString()}`);
  console.log(`Thu muc backup: ${BACKUP_DIR}`);
  console.log("");

  // 1. Lay cau truc cac bang (schema)
  console.log("[1] Xuat cau truc bang (schema)...");
  let schemaSql = "";
  try {
    // D1 tra ve schema bang PRAGMA table_info va sqlite_master
    const out = wrangler(
      "SELECT type, name, sql FROM sqlite_master WHERE type IN ('table','index') ORDER BY type, name;",
    );
    const parsed = JSON.parse(out);
    const rows = parsed.results || [];
    schemaSql = rows.map((r) => r.sql).filter(Boolean).join(";\n\n") + ";\n";
  } catch (err) {
    console.error("Loi xuat schema:", err.message);
    process.exit(1);
  }

  // 2. Lay du lieu tung bang
  console.log("[2] Xuat du lieu tung bang...");
  const counts = {};
  let dataSql = "";
  for (const table of TABLES) {
    try {
      const out = wrangler(
        `SELECT * FROM ${table} ORDER BY 1;`,
      );
      const parsed = JSON.parse(out);
      const rows = parsed.results || [];
      counts[table] = rows.length;
      console.log(`  ${table}: ${rows.length} hang`);

      // Chuyen thanh INSERT statements (idempotent: INSERT OR IGNORE)
      for (const row of rows) {
        const cols = Object.keys(row);
        const vals = cols.map((c) => {
          const v = row[c];
          if (v === null) return "NULL";
          if (typeof v === "string") return "'" + String(v).replace(/'/g, "''") + "'";
          if (typeof v === "boolean") return v ? "1" : "0";
          return String(v);
        });
        dataSql += `INSERT OR IGNORE INTO ${table} (${cols.join(", ")}) VALUES (${vals.join(", ")});\n`;
      }
    } catch (err) {
      console.warn(`  Bo qua bang ${table} (khong ton tai hoac loi): ${err.message}`);
      counts[table] = null;
    }
  }

  // 3. Ghi file backup
  const totalRows = Object.values(counts).filter((n) => typeof n === "number").reduce((a, b) => a + b, 0);
  const header = `-- Backup D1 remote: ${DB_NAME}\n-- Ngay: ${new Date().toISOString()}\n-- Tong so hang: ${totalRows}\n-- Tat ca cau lenh INSERT OR IGNORE (khong ghi de du lieu cu)\n\n`;
  const fullSql =
    header +
    "-- ==== SCHEMA ====\n" +
    schemaSql +
    "\n-- ==== DATA ====\n" +
    dataSql;

  fs.writeFileSync(sqlFile, fullSql, { encoding: "utf-8" });
  fs.writeFileSync(countFile, JSON.stringify({ db: DB_NAME, at: new Date().toISOString(), counts, totalRows }, null, 2), { encoding: "utf-8" });

  console.log("");
  console.log(`=== HOAN TAT ===`);
  console.log(`File SQL: ${sqlFile}`);
  console.log(`File thong ke: ${countFile}`);
  console.log(`Tong so hang: ${totalRows}`);
  console.log("");
  console.log("SU DUNG: Neu can phuc hoi, chay file SQL tren D1 local hoac remote (cac lenh INSERT OR IGNORE khong bi trung lap).");
}

main();
