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
import { execFileSync } from "child_process";

const DB_NAME = process.argv[2] || "mixhurtwolka-db";
const BACKUP_DIR = path.resolve("scripts/backups");

function nowStamp() {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

function main() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = nowStamp();
  const sqlFile = path.join(BACKUP_DIR, `d1-remote-${DB_NAME}-${stamp}.sql`);
  const metaFile = path.join(BACKUP_DIR, `d1-remote-${DB_NAME}-${stamp}.meta.json`);

  console.log(`=== Backup D1 remote (wrangler d1 export): ${DB_NAME} ===`);
  console.log(`Thoi gian: ${new Date().toISOString()}`);
  console.log(`File xuat: ${sqlFile}`);

  execFileSync(
    "npx",
    ["wrangler", "d1", "export", DB_NAME, "--remote", "--output", sqlFile],
    { stdio: "inherit", timeout: 300000 },
  );

  const stat = fs.statSync(sqlFile);
  fs.writeFileSync(
    metaFile,
    JSON.stringify({ db: DB_NAME, at: new Date().toISOString(), file: sqlFile, bytes: stat.size }, null, 2),
    "utf-8",
  );

  console.log(`=== HOAN TAT (${(stat.size / (1024 * 1024)).toFixed(2)} MB) ===`);
}

main();
