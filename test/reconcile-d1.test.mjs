import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildPostMigrationColumnFixes,
  buildReconcilePlan,
  diffMissingColumns,
  extractAppliedMigrations,
  extractColumnNames,
  MIGRATION_0012_PRODUCT_COLUMNS,
  MIGRATION_0013_CIPHER_COLUMNS,
  parseWranglerJsonOutput,
  partitionMigrationStatements,
} from "../scripts/reconcile-d1-remote.mjs";

const MIGRATION_0012_SQL = fs.readFileSync(
  path.resolve(process.cwd(), "migrations/0012_broker_v2_scraper_zero_vps.sql"),
  "utf8",
);
const MIGRATION_0013_SQL = fs.readFileSync(
  path.resolve(process.cwd(), "migrations/0013_sku_cipher_decoder.sql"),
  "utf8",
);

describe("reconcile-d1-remote helpers", () => {
  it("extracts lower-cased column names from PRAGMA table_info rows", () => {
    const cols = extractColumnNames([
      { cid: 0, name: "id" },
      { cid: 1, name: "Is_Archived" },
      { cid: 2, name: "HOT_SCORE" },
    ]);
    expect(cols.has("id")).toBe(true);
    expect(cols.has("is_archived")).toBe(true);
    expect(cols.has("hot_score")).toBe(true);
    expect(cols.has("expires_at")).toBe(false);
  });

  it("diffs missing columns for 0012 and 0013 without duplicating existing ones", () => {
    const existing = new Set(["id", "sku", "is_archived", "hot_score"]);
    const missing0012 = diffMissingColumns(existing, MIGRATION_0012_PRODUCT_COLUMNS);
    expect(missing0012.map((c) => c.name)).toEqual(["expires_at", "is_daily_hot"]);

    const existingCipher = new Set(["cluster_key", "cipher_method"]);
    const missing0013 = diffMissingColumns(
      existingCipher,
      MIGRATION_0013_CIPHER_COLUMNS.filter((c) => c.table === "products"),
    );
    expect(missing0013.map((c) => c.name)).toEqual([
      "raw_encoded_tokens",
      "decoded_candidates_json",
    ]);
  });

  it("partitions real 0012 and 0013 SQL into CREATE TABLE, ALTER TABLE ADD COLUMN, and CREATE INDEX", () => {
    const p12 = partitionMigrationStatements(MIGRATION_0012_SQL);
    expect(p12.createTables.length).toBeGreaterThanOrEqual(8);
    expect(p12.alterColumns.map((c) => `${c.table}.${c.name}`)).toEqual([
      "products.is_archived",
      "products.expires_at",
      "products.hot_score",
      "products.is_daily_hot",
    ]);
    expect(p12.createIndexes.length).toBeGreaterThanOrEqual(5);

    const p13 = partitionMigrationStatements(MIGRATION_0013_SQL);
    expect(p13.createTables.length).toBe(4);
    expect(p13.alterColumns.length).toBe(8);
    expect(p13.createIndexes.length).toBe(4);
  });

  it("builds a partial-schema reconcile plan that skips existing columns and orders indexes last", () => {
    const plan = buildReconcilePlan({
      appliedMigrations: new Set(),
      tableColumns: {
        products: new Set(["id", "sku", "is_archived", "is_daily_hot", "cluster_key"]),
        supplier_offers: new Set(["id", "supplier_id", "raw_encoded_tokens"]),
      },
      migrationSqlByName: {
        "0012_broker_v2_scraper_zero_vps.sql": MIGRATION_0012_SQL,
        "0013_sku_cipher_decoder.sql": MIGRATION_0013_SQL,
      },
    });

    expect(plan.skippedColumns).toEqual([
      { migration: "0012_broker_v2_scraper_zero_vps.sql", table: "products", column: "is_archived" },
      { migration: "0012_broker_v2_scraper_zero_vps.sql", table: "products", column: "is_daily_hot" },
      { migration: "0013_sku_cipher_decoder.sql", table: "products", column: "cluster_key" },
      { migration: "0013_sku_cipher_decoder.sql", table: "supplier_offers", column: "raw_encoded_tokens" },
    ]);

    const added0012 = plan.actions
      .filter((a) => a.migration.startsWith("0012") && a.phase === "add_column")
      .map((a) => `${a.table}.${a.column}`);
    expect(added0012).toEqual(["products.expires_at", "products.hot_score"]);

    const added0013 = plan.actions
      .filter((a) => a.migration.startsWith("0013") && a.phase === "add_column")
      .map((a) => `${a.table}.${a.column}`);
    expect(added0013).toEqual([
      "products.raw_encoded_tokens",
      "products.decoded_candidates_json",
      "products.cipher_method",
      "supplier_offers.cluster_key",
      "supplier_offers.decoded_candidates_json",
      "supplier_offers.cipher_method",
    ]);

    const lastAddIdx = plan.actions.findLastIndex(
      (a) => a.migration.startsWith("0012") && a.phase === "add_column",
    );
    const firstCreateIdx = plan.actions.findIndex(
      (a) => a.migration.startsWith("0012") && a.phase === "create_index",
    );
    expect(firstCreateIdx).toBeGreaterThan(lastAddIdx);

    const recorded = plan.actions
      .filter((a) => a.type === "record_migration")
      .map((a) => a.migration);
    expect(recorded).toEqual([
      "0012_broker_v2_scraper_zero_vps.sql",
      "0013_sku_cipher_decoder.sql",
    ]);
  });

  it("skips migrations already listed in d1_migrations", () => {
    const applied = extractAppliedMigrations([
      { name: "0012_broker_v2_scraper_zero_vps.sql" },
      { name: "0013_sku_cipher_decoder.sql" },
    ]);
    const plan = buildReconcilePlan({
      appliedMigrations: applied,
      tableColumns: { products: new Set(), supplier_offers: new Set() },
      migrationSqlByName: {
        "0012_broker_v2_scraper_zero_vps.sql": MIGRATION_0012_SQL,
        "0013_sku_cipher_decoder.sql": MIGRATION_0013_SQL,
      },
    });
    expect(plan.actions.every((a) => a.type === "skip_migration")).toBe(true);
    expect(plan.skippedColumns).toEqual([]);
  });

  it("detects fb_delayed_comments drift columns when table came from 0012", () => {
    const fixes = buildPostMigrationColumnFixes({
      fb_delayed_comments: new Set(["id", "fb_post_id", "comment_text", "scheduled_at", "status", "posted_at", "created_at"]),
    });
    expect(fixes.map((f) => f.name)).toEqual(["attempts", "last_error"]);

    const noFixes = buildPostMigrationColumnFixes({
      fb_delayed_comments: new Set(["id", "attempts", "last_error"]),
    });
    expect(noFixes).toEqual([]);
  });

  it("parses wrangler d1 execute --json stdout arrays", () => {
    const sample = JSON.stringify([{ results: [{ name: "products" }], success: true }]);
    expect(parseWranglerJsonOutput(sample)).toEqual([{ name: "products" }]);
    expect(parseWranglerJsonOutput("")).toEqual([]);
  });
});
