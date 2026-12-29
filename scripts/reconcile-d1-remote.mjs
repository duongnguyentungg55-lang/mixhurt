#!/usr/bin/env node
/**
 * Idempotent D1 Schema Reconciler for Mix Hurt Wolka (migrations 0012–0016).
 *
 * SQLite / Cloudflare D1 does not support `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`.
 * When `0012_broker_v2_scraper_zero_vps.sql` or `0013_sku_cipher_decoder.sql` are
 * partially applied or run against an existing DB, `wrangler d1 migrations apply`
 * fails with `duplicate column name`.
 *
 * This script:
 *  1. Reads applied migrations from `d1_migrations` and actual columns from
 *     `PRAGMA table_info('products')`, `PRAGMA table_info('supplier_offers')`,
 *     `PRAGMA table_info('fb_delayed_comments')`, and `PRAGMA table_info('admin_audit_log')`.
 *  2. If 0012 or 0013 is not recorded in `d1_migrations`, executes its
 *     CREATE TABLE IF NOT EXISTS statements, adds only MISSING columns via
 *     ALTER TABLE ... ADD COLUMN, executes CREATE INDEX IF NOT EXISTS statements,
 *     and records the migration in `d1_migrations`.
 *  3. Runs `wrangler d1 migrations apply DB --local|--remote --config wrangler.jsonc --force`
 *     to apply 0014, 0015, 0016 cleanly.
 *  4. Reconciles optional drift on `fb_delayed_comments` (adds `attempts` / `last_error`
 *     if 0012 created the table before 0014's CREATE TABLE IF NOT EXISTS no-op).
 *  5. Verifies all core tables/views exist: public_catalog, admin_alerts,
 *     fb_delayed_comments, tool_settings, cron_runs.
 *
 * Usage:
 *   node scripts/reconcile-d1-remote.mjs --local
 *   node scripts/reconcile-d1-remote.mjs --remote
 *   node scripts/reconcile-d1-remote.mjs --local --dry-run
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");
const MIGRATIONS_DIR = path.join(REPO_ROOT, "migrations");

export const RECONCILED_MIGRATIONS = [
  "0012_broker_v2_scraper_zero_vps.sql",
  "0013_sku_cipher_decoder.sql",
];

export const MIGRATION_0012_PRODUCT_COLUMNS = [
  { name: "is_archived", sql: "ALTER TABLE products ADD COLUMN is_archived INTEGER DEFAULT 0;" },
  { name: "expires_at", sql: "ALTER TABLE products ADD COLUMN expires_at INTEGER;" },
  { name: "hot_score", sql: "ALTER TABLE products ADD COLUMN hot_score INTEGER DEFAULT 0;" },
  { name: "is_daily_hot", sql: "ALTER TABLE products ADD COLUMN is_daily_hot INTEGER DEFAULT 0;" },
];

export const MIGRATION_0013_CIPHER_COLUMNS = [
  { table: "products", name: "cluster_key", sql: "ALTER TABLE products ADD COLUMN cluster_key TEXT;" },
  { table: "products", name: "raw_encoded_tokens", sql: "ALTER TABLE products ADD COLUMN raw_encoded_tokens TEXT;" },
  { table: "products", name: "decoded_candidates_json", sql: "ALTER TABLE products ADD COLUMN decoded_candidates_json TEXT;" },
  { table: "products", name: "cipher_method", sql: "ALTER TABLE products ADD COLUMN cipher_method TEXT;" },
  { table: "supplier_offers", name: "cluster_key", sql: "ALTER TABLE supplier_offers ADD COLUMN cluster_key TEXT;" },
  { table: "supplier_offers", name: "raw_encoded_tokens", sql: "ALTER TABLE supplier_offers ADD COLUMN raw_encoded_tokens TEXT;" },
  { table: "supplier_offers", name: "decoded_candidates_json", sql: "ALTER TABLE supplier_offers ADD COLUMN decoded_candidates_json TEXT;" },
  { table: "supplier_offers", name: "cipher_method", sql: "ALTER TABLE supplier_offers ADD COLUMN cipher_method TEXT;" },
];

export const FB_DELAYED_COMMENTS_DRIFT_COLUMNS = [
  { table: "fb_delayed_comments", name: "attempts", sql: "ALTER TABLE fb_delayed_comments ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;" },
  { table: "fb_delayed_comments", name: "last_error", sql: "ALTER TABLE fb_delayed_comments ADD COLUMN last_error TEXT;" },
];

export const DOMAIN_CIPHER_RULES_DRIFT_COLUMNS = [
  { table: "domain_cipher_rules", name: "id", sql: "ALTER TABLE domain_cipher_rules ADD COLUMN id TEXT;" },
  { table: "domain_cipher_rules", name: "status", sql: "ALTER TABLE domain_cipher_rules ADD COLUMN status TEXT DEFAULT 'proposed_needs_approval';" },
  { table: "domain_cipher_rules", name: "is_active", sql: "ALTER TABLE domain_cipher_rules ADD COLUMN is_active INTEGER DEFAULT 1;" },
  { table: "domain_cipher_rules", name: "created_at", sql: "ALTER TABLE domain_cipher_rules ADD COLUMN created_at INTEGER DEFAULT 0;" },
];

export const REQUIRED_CORE_OBJECTS = [
  "public_catalog",
  "admin_alerts",
  "fb_delayed_comments",
  "tool_settings",
  "cron_runs",
  "system_heartbeat",
  "ios_devices",
  "push_outbox",
  "ios_pick_items",
  "ios_idempotency_keys",
];

/**
 * Splits a SQL script into individual statements while ignoring `--` line comments,
 * `/* ... *\/` block comments, and semicolons inside single-quoted string literals.
 */
export function splitSqlStatements(sql) {
  const statements = [];
  let current = "";
  let inSingleQuote = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (!inSingleQuote && ch === "-" && next === "-") {
      inLineComment = true;
      i += 1;
      continue;
    }
    if (!inSingleQuote && ch === "/" && next === "*") {
      inBlockComment = true;
      i += 1;
      continue;
    }
    if (ch === "'") {
      current += ch;
      if (inSingleQuote && next === "'") {
        current += next;
        i += 1;
      } else {
        inSingleQuote = !inSingleQuote;
      }
      continue;
    }
    if (!inSingleQuote && ch === ";") {
      const trimmed = current.trim();
      if (trimmed) statements.push(`${trimmed};`);
      current = "";
      continue;
    }
    current += ch;
  }

  const tail = current.trim();
  if (tail) statements.push(`${tail};`);
  return statements;
}

/**
 * Extracts normalized lower-case column names from `PRAGMA table_info(...)` rows.
 */
export function extractColumnNames(pragmaRows) {
  const cols = new Set();
  for (const row of pragmaRows || []) {
    if (row && typeof row.name === "string" && row.name.trim()) {
      cols.add(row.name.trim().toLowerCase());
    }
  }
  return cols;
}

/**
 * Returns only column definitions whose `name` is not already present in `existingCols`.
 */
export function diffMissingColumns(existingCols, expectedDefs) {
  const existing = existingCols instanceof Set ? existingCols : new Set(existingCols);
  return expectedDefs.filter((def) => !existing.has(def.name.toLowerCase()));
}

/**
 * Extracts applied migration file names from `d1_migrations` rows.
 */
export function extractAppliedMigrations(rows) {
  const applied = new Set();
  for (const row of rows || []) {
    if (row && typeof row.name === "string" && row.name.trim()) {
      applied.add(row.name.trim());
    }
  }
  return applied;
}

/**
 * Partitions a migration's SQL statements into:
 *  - createTables: CREATE TABLE IF NOT EXISTS ...
 *  - alterColumns: [{ table, name, sql }]
 *  - createIndexes: CREATE INDEX IF NOT EXISTS ...
 *  - others: any remaining statements
 */
export function partitionMigrationStatements(sql) {
  const statements = splitSqlStatements(sql);
  const createTables = [];
  const alterColumns = [];
  const createIndexes = [];
  const others = [];

  const alterRe = /^ALTER\s+TABLE\s+["'`]?([A-Za-z0-9_]+)["'`]?\s+ADD\s+(?:COLUMN\s+)?["'`]?([A-Za-z0-9_]+)["'`]?\b/i;

  for (const stmt of statements) {
    if (/^CREATE\s+(?:TEMP\s+|TEMPORARY\s+)?TABLE\b/i.test(stmt)) {
      createTables.push(stmt);
    } else if (/^CREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(stmt)) {
      createIndexes.push(stmt);
    } else {
      const m = alterRe.exec(stmt);
      if (m) {
        alterColumns.push({
          table: m[1].toLowerCase(),
          name: m[2].toLowerCase(),
          sql: stmt,
        });
      } else {
        others.push(stmt);
      }
    }
  }

  return { createTables, alterColumns, createIndexes, others };
}

/**
 * Computes the exact idempotent SQL execution plan for migrations 0012 and 0013
 * without touching D1. Safe to unit-test directly in Node.
 */
export function buildReconcilePlan({
  appliedMigrations,
  tableColumns,
  migrationSqlByName,
}) {
  const applied = appliedMigrations instanceof Set ? appliedMigrations : new Set(appliedMigrations);
  const colsByTable = new Map();
  for (const [table, cols] of Object.entries(tableColumns || {})) {
    colsByTable.set(table.toLowerCase(), cols instanceof Set ? new Set(cols) : new Set(cols || []));
  }

  const actions = [];
  const skippedColumns = [];

  for (const name of RECONCILED_MIGRATIONS) {
    if (applied.has(name)) {
      actions.push({ type: "skip_migration", migration: name, reason: "already_applied" });
      continue;
    }
    const rawSql = migrationSqlByName?.[name];
    if (!rawSql) {
      throw new Error(`Missing migration SQL content for ${name}`);
    }
    const parts = partitionMigrationStatements(rawSql);

    // 1. Always run CREATE TABLE IF NOT EXISTS first so target tables exist (e.g. supplier_offers).
    for (const stmt of parts.createTables) {
      actions.push({ type: "sql", migration: name, phase: "create_table", sql: stmt });
    }

    // 2. Check existing columns per table and only emit ALTER TABLE ADD COLUMN for missing ones.
    for (const col of parts.alterColumns) {
      const known = colsByTable.get(col.table) || new Set();
      if (known.has(col.name)) {
        skippedColumns.push({ migration: name, table: col.table, column: col.name });
      } else {
        actions.push({
          type: "sql",
          migration: name,
          phase: "add_column",
          table: col.table,
          column: col.name,
          sql: col.sql,
        });
        known.add(col.name);
        colsByTable.set(col.table, known);
      }
    }

    // 3. Create indexes AFTER columns are guaranteed to exist.
    for (const stmt of parts.createIndexes) {
      actions.push({ type: "sql", migration: name, phase: "create_index", sql: stmt });
    }

    for (const stmt of parts.others) {
      actions.push({ type: "sql", migration: name, phase: "other", sql: stmt });
    }

    actions.push({
      type: "record_migration",
      migration: name,
      sql: `INSERT OR IGNORE INTO d1_migrations (name) VALUES ('${name.replace(/'/g, "''")}');`,
    });
  }

  return { actions, skippedColumns };
}

/**
 * Computes drift-fix ALTER TABLE statements for tables that might have been created
 * by an earlier migration (e.g. fb_delayed_comments in 0012 before 0014 added attempts/last_error).
 */
export function buildPostMigrationColumnFixes(tableColumns) {
  const fixes = [];
  const existingFb = tableColumns?.fb_delayed_comments
    ? new Set([...tableColumns.fb_delayed_comments].map((c) => c.toLowerCase()))
    : new Set();
  if (existingFb.size > 0) {
    for (const col of diffMissingColumns(existingFb, FB_DELAYED_COMMENTS_DRIFT_COLUMNS)) {
      fixes.push(col);
    }
  }
  const existingCipher = tableColumns?.domain_cipher_rules
    ? new Set([...tableColumns.domain_cipher_rules].map((c) => c.toLowerCase()))
    : new Set();
  if (existingCipher.size > 0) {
    for (const col of diffMissingColumns(existingCipher, DOMAIN_CIPHER_RULES_DRIFT_COLUMNS)) {
      fixes.push(col);
    }
  }
  return fixes;
}

/**
 * Parses `wrangler d1 execute --json` stdout into the first result set's rows array.
 */
export function parseWranglerJsonOutput(stdout) {
  const trimmed = String(stdout || "").trim();
  if (!trimmed) return [];
  const parsed = JSON.parse(trimmed);
  if (Array.isArray(parsed)) {
    const first = parsed[0];
    if (first && Array.isArray(first.results)) return first.results;
    return [];
  }
  if (parsed && Array.isArray(parsed.results)) return parsed.results;
  return [];
}

function runWrangler(args, { capture = true } = {}) {
  const fullArgs = ["wrangler", ...args];
  return execFileSync("npx", fullArgs, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
    env: process.env,
  });
}

function executeSql(modeFlag, sql) {
  const stdout = runWrangler([
    "d1",
    "execute",
    "DB",
    modeFlag,
    "--config",
    "wrangler.jsonc",
    "--json",
    "--command",
    sql,
  ]);
  return parseWranglerJsonOutput(stdout);
}

function getTableColumns(modeFlag, tableName) {
  try {
    const rows = executeSql(modeFlag, `PRAGMA table_info('${tableName}');`);
    return extractColumnNames(rows);
  } catch {
    return new Set();
  }
}

function main() {
  const argv = process.argv.slice(2);
  const isRemote = argv.includes("--remote");
  const isLocal = argv.includes("--local");
  const dryRun = argv.includes("--dry-run");

  if (isRemote && isLocal) {
    console.error("Specify only one of --local or --remote.");
    process.exit(1);
  }
  const modeFlag = isRemote ? "--remote" : "--local";
  console.log(`[reconcile-d1] mode=${modeFlag}${dryRun ? " (dry-run)" : ""}`);

  // Ensure d1_migrations exists so reads never fail on a brand-new database.
  if (!dryRun) {
    executeSql(
      modeFlag,
      `CREATE TABLE IF NOT EXISTS d1_migrations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT UNIQUE,
        applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
      );`,
    );
  }

  let appliedRows = [];
  try {
    appliedRows = executeSql(modeFlag, "SELECT name FROM d1_migrations ORDER BY id;");
  } catch {
    appliedRows = [];
  }
  const appliedMigrations = extractAppliedMigrations(appliedRows);

  const tableColumns = {
    products: getTableColumns(modeFlag, "products"),
    supplier_offers: getTableColumns(modeFlag, "supplier_offers"),
  };

  // Bootstrap 0001..0011 if this is a completely fresh local database (no products table yet).
  if (tableColumns.products.size === 0 && !dryRun) {
    console.log("[reconcile-d1] Fresh database detected (products table missing). Applying base migrations 0001–0011...");
    runWrangler(
      ["d1", "migrations", "apply", "DB", modeFlag, "--config", "wrangler.jsonc", "--force"],
      { capture: false },
    );
    return verifyCoreObjects(modeFlag);
  }

  const migrationSqlByName = {};
  for (const name of RECONCILED_MIGRATIONS) {
    const filePath = path.join(MIGRATIONS_DIR, name);
    migrationSqlByName[name] = fs.readFileSync(filePath, "utf8");
  }

  const plan = buildReconcilePlan({
    appliedMigrations,
    tableColumns,
    migrationSqlByName,
  });

  if (plan.skippedColumns.length > 0) {
    console.log(
      `[reconcile-d1] Skipping ${plan.skippedColumns.length} existing column(s): ${plan.skippedColumns
        .map((c) => `${c.table}.${c.column}`)
        .join(", ")}`,
    );
  }

  for (const action of plan.actions) {
    if (action.type === "skip_migration") {
      console.log(`[reconcile-d1] Skip ${action.migration} (${action.reason})`);
      continue;
    }
    if (dryRun) {
      console.log(`[reconcile-d1][dry-run] ${action.migration} [${action.phase || action.type}]: ${action.sql.replace(/\s+/g, " ").slice(0, 120)}`);
      continue;
    }
    console.log(`[reconcile-d1] Executing ${action.migration} [${action.phase || action.type}]${action.column ? ` (${action.table}.${action.column})` : ""}`);
    executeSql(modeFlag, action.sql);
  }

  // Repair legacy domain_cipher_rules drift before 0017 tries to index (status, created_at).
  const cipherCols = getTableColumns(modeFlag, "domain_cipher_rules");
  const preFixes = buildPostMigrationColumnFixes({ domain_cipher_rules: cipherCols });
  for (const fix of preFixes) {
    if (dryRun) {
      console.log(`[reconcile-d1][dry-run] Pre-migration drift fix: ${fix.sql}`);
    } else {
      console.log(`[reconcile-d1] Adding missing column ${fix.table}.${fix.name}`);
      executeSql(modeFlag, fix.sql);
    }
  }

  // Apply 0014–0018 via standard wrangler migration runner.
  if (dryRun) {
    console.log(`[reconcile-d1][dry-run] Would run: npx wrangler d1 migrations apply DB ${modeFlag} --config wrangler.jsonc --force`);
  } else {
    console.log("[reconcile-d1] Running wrangler d1 migrations apply for remaining migrations (0014–0018)...");
    runWrangler(
      ["d1", "migrations", "apply", "DB", modeFlag, "--config", "wrangler.jsonc", "--force"],
      { capture: false },
    );
  }

  // Fix any column drift on fb_delayed_comments (0012 created it without attempts/last_error).
  const fbCols = getTableColumns(modeFlag, "fb_delayed_comments");
  const fbFixes = buildPostMigrationColumnFixes({ fb_delayed_comments: fbCols });
  for (const fix of fbFixes) {
    if (dryRun) {
      console.log(`[reconcile-d1][dry-run] Drift fix: ${fix.sql}`);
    } else {
      console.log(`[reconcile-d1] Adding missing column fb_delayed_comments.${fix.name}`);
      executeSql(modeFlag, fix.sql);
    }
  }

  if (!dryRun) {
    verifyCoreObjects(modeFlag);
  }
}

function verifyCoreObjects(modeFlag) {
  const placeholders = REQUIRED_CORE_OBJECTS.map((n) => `'${n}'`).join(",");
  const rows = executeSql(
    modeFlag,
    `SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name IN (${placeholders}) ORDER BY name;`,
  );
  const found = new Set(rows.map((r) => String(r.name || "").toLowerCase()));
  const missing = REQUIRED_CORE_OBJECTS.filter((n) => !found.has(n));
  if (missing.length > 0) {
    console.error(`[reconcile-d1] ERROR: Missing core D1 objects: ${missing.join(", ")}`);
    process.exit(1);
  }
  console.log(`[reconcile-d1] OK — Verified core objects: ${REQUIRED_CORE_OBJECTS.join(", ")}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  try {
    main();
  } catch (err) {
    console.error("[reconcile-d1] FAILED:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
