/**
 * Mix Hurt Wolka — D1 to R2 Media Migration Script
 * Migrates base64 images from D1 'media_assets' table to R2 'mixhurt-images' bucket.
 * Usage: node scripts/migrate-d1-media-to-r2.mjs
 */

import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const BUCKET_NAME = "mixhurt-images";
const DB_NAME = "mixhurtwolka-db";
const CHECKPOINT_FILE = path.resolve(process.cwd(), "reports/migration-checkpoint.json");
const BATCH_SIZE = 50;

async function runMigration() {
  console.log(`[Migration] Starting D1 to R2 migration for bucket: ${BUCKET_NAME}`);

  let checkpoint = { lastId: null, completed: 0, total: 0 };
  if (fs.existsSync(CHECKPOINT_FILE)) {
    checkpoint = JSON.parse(fs.readFileSync(CHECKPOINT_FILE, "utf-8"));
  }

  // Get total count
  const countRes = execSync(`npx wrangler d1 execute ${DB_NAME} --remote --command "SELECT COUNT(*) as cnt FROM media_assets WHERE data_base64 != ''" --format json`).toString();
  const total = JSON.parse(countRes)[0].results[0].cnt;
  checkpoint.total = total;
  console.log(`[Migration] Total items to migrate: ${total}. Progress: ${checkpoint.completed}/${total}`);

  while (checkpoint.completed < total) {
    const query = checkpoint.lastId 
      ? `SELECT id, content_type, data_base64 FROM media_assets WHERE data_base64 != '' AND id > '${checkpoint.lastId}' ORDER BY id ASC LIMIT ${BATCH_SIZE}`
      : `SELECT id, content_type, data_base64 FROM media_assets WHERE data_base64 != '' ORDER BY id ASC LIMIT ${BATCH_SIZE}`;

    const batchRes = execSync(`npx wrangler d1 execute ${DB_NAME} --remote --command "${query}" --format json`).toString();
    const rows = JSON.parse(batchRes)[0].results || [];

    if (rows.length === 0) break;

    for (const row of rows) {
      const { id, content_type, data_base64 } = row;
      const tmpPath = path.resolve(process.cwd(), `reports/tmp_${id}`);
      
      try {
        // Decode base64 to binary file
        const buffer = Buffer.from(data_base_64, "base64");
        fs.writeFileSync(tmpPath, buffer);

        // Upload to R2
        execSync(`npx wrangler r2 object put ${BUCKET_NAME}/${id} --file="${tmpPath}" --content-type="${content_type}"`);
        
        // Mark as migrated in D1 (set base64 to empty string to save space)
        execSync(`npx wrangler d1 execute ${DB_NAME} --remote --command "UPDATE media_assets SET data_base64 = '' WHERE id = '${id}'"`);

        checkpoint.completed++;
        checkpoint.lastId = id;
        console.log(`[Migration] Successfully migrated: ${id} (${checkpoint.completed}/${total})`);
      } catch (err) {
        console.error(`[Migration Error] Failed to migrate ${id}:`, err.message);
      } finally {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      }
    }

    // Save checkpoint after each batch
    fs.writeFileSync(CHECKPOINT_FILE, JSON.stringify(checkpoint, null, 2));
  }

  console.log(`[Migration] Completed. Migrated ${checkpoint.completed} items.`);
}

runMigration().catch(console.error);
