/**
 * Core Cloudflare D1 anti-overflow & safety guard module.
 *
 * Protects Workers + D1 against:
 *  - SQLite / D1 ~100 bound variable ceiling (`SAFE_MAX_BIND_PARAMS = 90`)
 *  - Oversized `db.batch()` payloads (`SAFE_BATCH_STATEMENTS = 50`)
 *  - Unbounded pagination (`clampPageSize` 1..100 + keyset cursor helpers)
 *  - Binary / Base64 / oversized text writes into D1 (`sanitizeD1Value`)
 *  - Transient D1 / SQLite lock / network errors (`withD1Retry`)
 *  - Unbounded table bloat (`cleanupExpiredData` in <= 500-row chunks)
 */

export const SAFE_MAX_BIND_PARAMS = 90;
export const SAFE_BATCH_STATEMENTS = 50;
export const MAX_PAGE_SIZE = 100;
export const DEFAULT_PAGE_SIZE = 24;
export const MAX_TEXT_BYTES = 65_536;
export const CLEANUP_BATCH_LIMIT = 500;

export type D1BindPrimitive = string | number | null;

export type D1QueryClient = Pick<D1Database, "prepare" | "batch">;

export class D1ValidationError extends Error {
  readonly code: string;

  constructor(message: string, code = "D1_VALIDATION_ERROR") {
    super(message);
    this.name = "D1ValidationError";
    this.code = code;
  }
}

const SQL_IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const DATA_URI_BASE64_RE = /data:[a-z0-9.+-]*(?:\/[a-z0-9.+-]+)?(?:;[a-z0-9.=+-]+)*;base64,/i;
const RAW_BASE64_CANDIDATE_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const textEncoder = new TextEncoder();

function assertSafeIdentifier(name: string, label: string): void {
  if (!SQL_IDENTIFIER_RE.test(name)) {
    throw new D1ValidationError(`Invalid SQL ${label}: "${name}"`, "INVALID_SQL_IDENTIFIER");
  }
}

/**
 * Detects embedded Data URI base64 strings or long raw base64 binary blobs.
 */
export function isSuspectedBase64Payload(value: string): boolean {
  if (!value) return false;
  if (DATA_URI_BASE64_RE.test(value)) return true;

  // Quick length gate before scanning whitespace
  if (value.length < 1024) return false;
  const compact = value.replace(/[\r\n\t ]+/g, "");
  if (compact.length < 1024) return false;
  if (compact.length % 4 !== 0) return false;
  if (!RAW_BASE64_CANDIDATE_RE.test(compact)) return false;

  // Must look like actual encoded binary (contains at least two base64 character classes)
  let classes = 0;
  if (/[A-Z]/.test(compact)) classes += 1;
  if (/[a-z]/.test(compact)) classes += 1;
  if (/[0-9]/.test(compact)) classes += 1;
  if (/[+/]/.test(compact)) classes += 1;
  return classes >= 3;
}

export interface SanitizeD1Options {
  maxTextBytes?: number;
  fieldName?: string;
}

/**
 * Validates and normalizes a single bind parameter before it reaches D1.
 * Blocks binary buffers, streams, raw objects, Data URI / Base64 media blobs,
 * non-finite numbers, and text payloads larger than `MAX_TEXT_BYTES`.
 */
export function sanitizeD1Value(
  value: unknown,
  options: SanitizeD1Options = {},
): D1BindPrimitive {
  const field = options.fieldName ? ` for "${options.fieldName}"` : "";
  const maxBytes = options.maxTextBytes ?? MAX_TEXT_BYTES;

  if (value === undefined || value === null) {
    return null;
  }

  if (typeof value === "boolean") {
    return value ? 1 : 0;
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new D1ValidationError(`Non-finite number rejected${field}`, "INVALID_NUMBER");
    }
    return value;
  }

  if (typeof value === "bigint") {
    const num = Number(value);
    if (!Number.isSafeInteger(num)) {
      throw new D1ValidationError(`Unsafe bigint rejected${field}`, "INVALID_BIGINT");
    }
    return num;
  }

  if (typeof value === "string") {
    if (isSuspectedBase64Payload(value)) {
      throw new D1ValidationError(
        `Base64/Data URI media payload is forbidden in D1${field}; store media in R2 MEDIA_BUCKET instead`,
        "BASE64_FORBIDDEN_IN_D1",
      );
    }
    const byteLen = textEncoder.encode(value).byteLength;
    if (byteLen > maxBytes) {
      throw new D1ValidationError(
        `Text payload exceeds ${maxBytes} bytes (${byteLen} bytes)${field}`,
        "TEXT_PAYLOAD_TOO_LARGE",
      );
    }
    return value;
  }

  if (
    value instanceof ArrayBuffer ||
    ArrayBuffer.isView(value) ||
    (typeof Blob !== "undefined" && value instanceof Blob) ||
    (typeof ReadableStream !== "undefined" && value instanceof ReadableStream)
  ) {
    throw new D1ValidationError(
      `Binary/stream payload is forbidden in D1${field}; store objects in R2 MEDIA_BUCKET instead`,
      "BINARY_FORBIDDEN_IN_D1",
    );
  }

  throw new D1ValidationError(
    `Unsupported raw ${typeof value} bind value rejected${field}`,
    "UNSUPPORTED_BIND_TYPE",
  );
}

export function sanitizeD1Params(
  values: readonly unknown[],
  options: SanitizeD1Options = {},
): D1BindPrimitive[] {
  return values.map((v, idx) =>
    sanitizeD1Value(v, {
      ...options,
      fieldName: options.fieldName ? `${options.fieldName}[${idx}]` : `param[${idx}]`,
    }),
  );
}

const NON_RETRYABLE_PATTERNS = [
  /SQLITE_CONSTRAINT/i,
  /UNIQUE constraint failed/i,
  /FOREIGN KEY constraint failed/i,
  /CHECK constraint failed/i,
  /NOT NULL constraint failed/i,
  /syntax error/i,
  /no such table/i,
  /no such column/i,
  /no such trigger/i,
  /too many SQL variables/i,
  /datatype mismatch/i,
  /has no column named/i,
];

const TRANSIENT_D1_PATTERNS = [
  /D1_ERROR/i,
  /SQLITE_BUSY/i,
  /SQLITE_LOCKED/i,
  /SQLITE_IOERR/i,
  /database is locked/i,
  /database table is locked/i,
  /overloaded/i,
  /temporarily unavailable/i,
  /timed?\s*out/i,
  /network connection lost/i,
  /internal error/i,
  /too many requests/i,
  /service unavailable/i,
  /connection reset/i,
  /ECONNRESET/i,
  /ETIMEDOUT/i,
  /503\b/,
  /504\b/,
];

export function isTransientD1Error(err: unknown): boolean {
  if (err instanceof D1ValidationError) return false;
  const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err ?? "");
  if (!msg) return false;
  for (const nonRetryable of NON_RETRYABLE_PATTERNS) {
    if (nonRetryable.test(msg)) return false;
  }
  for (const transient of TRANSIENT_D1_PATTERNS) {
    if (transient.test(msg)) return true;
  }
  return false;
}

export interface D1RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Executes a D1 operation with exponential backoff + jitter (max 3 attempts by default)
 * ONLY for transient errors (D1_ERROR, SQLITE_BUSY, overload, network/timeout).
 * Immediately rethrows SQL syntax errors, validation errors, and constraint violations.
 */
export async function withD1Retry<T>(
  operation: () => Promise<T>,
  options: D1RetryOptions = {},
): Promise<T> {
  const maxAttempts = Math.max(1, Math.min(5, Math.floor(options.maxAttempts ?? 3)));
  const baseDelayMs = Math.max(1, options.baseDelayMs ?? 60);
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? 1200);

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      if (attempt >= maxAttempts || !isTransientD1Error(err)) {
        throw err;
      }
      const expDelay = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
      const jitter = Math.floor(Math.random() * Math.max(1, Math.floor(expDelay * 0.5)));
      await sleep(Math.floor(expDelay * 0.5) + jitter);
    }
  }
  throw lastError;
}

/**
 * Returns a D1DatabaseSession via `db.withSession(...)` when available in the runtime,
 * falling back cleanly to `db` in mocks or older runtimes.
 */
export function getD1Session(
  db: D1Database,
  constraintOrBookmark?: D1SessionBookmark | D1SessionConstraint,
): D1QueryClient {
  const candidate = db as D1Database & {
    withSession?: (
      constraintOrBookmark?: D1SessionBookmark | D1SessionConstraint,
    ) => D1DatabaseSession;
  };
  if (typeof candidate.withSession === "function") {
    try {
      return candidate.withSession(constraintOrBookmark);
    } catch {
      return db;
    }
  }
  return db;
}

/**
 * Splits a list of D1PreparedStatements into chunks of at most `chunkSize` (default 50)
 * and runs each chunk with `withD1Retry`.
 */
export async function safeBatch<T = Record<string, unknown>>(
  db: D1QueryClient,
  statements: readonly D1PreparedStatement[],
  chunkSize = SAFE_BATCH_STATEMENTS,
): Promise<D1Result<T>[]> {
  if (statements.length === 0) return [];
  const safeChunk = Math.max(1, Math.min(SAFE_BATCH_STATEMENTS, Math.floor(chunkSize)));
  const allResults: D1Result<T>[] = [];
  for (let i = 0; i < statements.length; i += safeChunk) {
    const chunk = statements.slice(i, i + safeChunk);
    const batchResults = await withD1Retry(() => db.batch<T>(chunk));
    allResults.push(...batchResults);
  }
  return allResults;
}

export interface BulkInsertSafeOptions {
  table: string;
  columns: readonly string[];
  rows: ReadonlyArray<ReadonlyArray<unknown>>;
  onConflictSql?: string;
  chunkStatements?: number;
  maxTextBytes?: number;
}

export interface BulkInsertSafeResult {
  statementsExecuted: number;
  totalRows: number;
  changes: number;
}

/**
 * Performs idempotent bulk inserts without exceeding D1's bind variable limit (`SAFE_MAX_BIND_PARAMS = 90`)
 * or batch statement cap (`SAFE_BATCH_STATEMENTS = 50`).
 */
export async function bulkInsertSafe(
  db: D1QueryClient,
  options: BulkInsertSafeOptions,
): Promise<BulkInsertSafeResult> {
  const { table, columns, rows, onConflictSql = "", chunkStatements = SAFE_BATCH_STATEMENTS } = options;
  assertSafeIdentifier(table, "table");
  if (columns.length === 0) {
    throw new D1ValidationError("bulkInsertSafe requires at least one column", "EMPTY_COLUMNS");
  }
  for (const col of columns) {
    assertSafeIdentifier(col, "column");
  }
  if (rows.length === 0) {
    return { statementsExecuted: 0, totalRows: 0, changes: 0 };
  }

  const colCount = columns.length;
  if (colCount > SAFE_MAX_BIND_PARAMS) {
    throw new D1ValidationError(
      `Column count (${colCount}) exceeds SAFE_MAX_BIND_PARAMS (${SAFE_MAX_BIND_PARAMS})`,
      "TOO_MANY_COLUMNS",
    );
  }

  const rowsPerStatement = Math.max(1, Math.floor(SAFE_MAX_BIND_PARAMS / colCount));
  const rowPlaceholder = `(${columns.map(() => "?").join(", ")})`;
  const colListSql = columns.join(", ");
  const conflictClause = onConflictSql.trim() ? ` ${onConflictSql.trim()}` : "";

  const statements: D1PreparedStatement[] = [];
  for (let i = 0; i < rows.length; i += rowsPerStatement) {
    const slice = rows.slice(i, i + rowsPerStatement);
    const params: D1BindPrimitive[] = [];
    for (let r = 0; r < slice.length; r += 1) {
      const row = slice[r]!;
      if (row.length !== colCount) {
        throw new D1ValidationError(
          `Row ${i + r} has ${row.length} values, expected ${colCount}`,
          "ROW_COLUMN_MISMATCH",
        );
      }
      for (let c = 0; c < colCount; c += 1) {
        params.push(
          sanitizeD1Value(row[c], {
            fieldName: `${table}.${columns[c]}`,
            maxTextBytes: options.maxTextBytes,
          }),
        );
      }
    }
    const valuesSql = slice.map(() => rowPlaceholder).join(", ");
    const sql = `INSERT INTO ${table} (${colListSql}) VALUES ${valuesSql}${conflictClause}`;
    statements.push(db.prepare(sql).bind(...params));
  }

  const results = await safeBatch(db, statements, chunkStatements);
  let changes = 0;
  for (const res of results) {
    changes += Number(res.meta?.changes ?? 0);
  }

  return {
    statementsExecuted: statements.length,
    totalRows: rows.length,
    changes,
  };
}

export interface QueryInListSafeOptions {
  buildSql: (placeholders: string) => string;
  fixedParams?: readonly unknown[];
  inValues: readonly unknown[];
  fixedParamsPosition?: "before" | "after";
}

/**
 * Runs a `WHERE col IN (?, ?, ...)` query safely across arbitrarily large input lists.
 * Automatically reserves space for `fixedParams`, deduplicates `inValues`, sanitizes all bind values,
 * retries transient D1 errors, and merges results.
 */
export async function queryInListSafe<T = Record<string, unknown>>(
  db: D1QueryClient,
  options: QueryInListSafeOptions,
): Promise<T[]> {
  const fixedRaw = options.fixedParams ?? [];
  const fixedParams = sanitizeD1Params(fixedRaw, { fieldName: "fixedParams" });
  const maxInPerQuery = SAFE_MAX_BIND_PARAMS - fixedParams.length;
  if (maxInPerQuery < 1) {
    throw new D1ValidationError(
      `fixedParams length (${fixedParams.length}) leaves no room for IN list under SAFE_MAX_BIND_PARAMS (${SAFE_MAX_BIND_PARAMS})`,
      "TOO_MANY_FIXED_PARAMS",
    );
  }

  const deduped: D1BindPrimitive[] = [];
  const seen = new Set<string>();
  for (const raw of options.inValues) {
    const val = sanitizeD1Value(raw, { fieldName: "inValues" });
    if (val === null) continue;
    const key = `${typeof val}:${String(val)}`;
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(val);
    }
  }

  if (deduped.length === 0) return [];

  const pos = options.fixedParamsPosition ?? "before";
  const merged: T[] = [];

  for (let i = 0; i < deduped.length; i += maxInPerQuery) {
    const chunk = deduped.slice(i, i + maxInPerQuery);
    const placeholders = chunk.map(() => "?").join(", ");
    const sql = options.buildSql(placeholders);
    const bindParams = pos === "after" ? [...chunk, ...fixedParams] : [...fixedParams, ...chunk];
    const res = await withD1Retry(() => db.prepare(sql).bind(...bindParams).all<T>());
    if (res.results && res.results.length > 0) {
      merged.push(...res.results);
    }
  }

  return merged;
}

/**
 * Clamps pagination page size strictly to `1..MAX_PAGE_SIZE` (1..100).
 */
export function clampPageSize(
  limit?: number | string | null,
  defaultSize = DEFAULT_PAGE_SIZE,
  maxSize = MAX_PAGE_SIZE,
): number {
  const safeMax = Math.max(1, Math.min(MAX_PAGE_SIZE, Math.floor(maxSize)));
  const safeDefault = Math.max(1, Math.min(safeMax, Math.floor(defaultSize)));
  if (limit === undefined || limit === null || limit === "") {
    return safeDefault;
  }
  const parsed = typeof limit === "number" ? Math.trunc(limit) : Number.parseInt(String(limit), 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return safeDefault;
  }
  return Math.min(safeMax, parsed);
}

export interface KeysetCursor {
  createdAt: number;
  id: string;
}

function toBase64Url(input: string): string {
  const bytes = textEncoder.encode(input);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]!);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(input: string): string {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((input.length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Encodes a `(created_at, id)` keyset pagination cursor into a compact base64url token.
 */
export function encodeKeysetCursor(cursor: KeysetCursor): string {
  return toBase64Url(JSON.stringify({ c: cursor.createdAt, i: cursor.id }));
}

/**
 * Decodes a `(created_at, id)` keyset cursor token; returns null on invalid input.
 */
export function decodeKeysetCursor(raw: string | null | undefined): KeysetCursor | null {
  const trimmed = (raw || "").trim();
  if (!trimmed || trimmed.length > 512) return null;
  try {
    const parsed = JSON.parse(fromBase64Url(trimmed)) as { c?: unknown; i?: unknown };
    if (
      typeof parsed.c === "number" &&
      Number.isFinite(parsed.c) &&
      typeof parsed.i === "string" &&
      parsed.i.length > 0 &&
      parsed.i.length <= 160
    ) {
      return { createdAt: parsed.c, id: parsed.i };
    }
  } catch {
    // ignore malformed cursor
  }
  return null;
}

export interface CleanupJobSpec {
  table: string;
  whereSql: string;
  params: readonly unknown[];
  maxPasses?: number;
}

export interface CleanupExpiredOptions {
  nowMs?: number;
  auditRetentionDays?: number;
  logRetentionDays?: number;
  queueRetentionDays?: number;
  interactionRetentionDays?: number;
  maxPassesPerTable?: number;
  includeIosPrune?: boolean;
  extraJobs?: readonly CleanupJobSpec[];
}

export interface CleanupExpiredReport {
  totalDeleted: number;
  byTable: Record<string, number>;
  skippedTables: string[];
}

/**
 * Deletes expired sessions, login throttles, webhook logs, audit logs, outbox/queue history,
 * and temporary records in small `LIMIT 500` rowid batches to keep D1 compact without lock spikes.
 */
export async function cleanupExpiredData(
  db: D1QueryClient,
  options: CleanupExpiredOptions = {},
): Promise<CleanupExpiredReport> {
  const now = options.nowMs ?? Date.now();
  const auditDays = Math.max(7, options.auditRetentionDays ?? 90);
  const logDays = Math.max(7, options.logRetentionDays ?? 30);
  const queueDays = Math.max(7, options.queueRetentionDays ?? 30);
  const interactionDays = Math.max(14, options.interactionRetentionDays ?? 60);
  const defaultMaxPasses = Math.max(1, Math.min(20, options.maxPassesPerTable ?? 3));

  const cutoffLogsMs = now - logDays * 86_400_000;
  const cutoffQueueMs = now - queueDays * 86_400_000;
  const cutoffAuditSec = Math.floor((now - auditDays * 86_400_000) / 1000);
  const cutoffAuditMs = now - auditDays * 86_400_000;
  const cutoffInteractionsMs = now - interactionDays * 86_400_000;
  const cutoffLoginAttemptsMs = now - 24 * 3_600_000;
  const cutoffIdemIso = new Date(now - 7 * 86_400_000).toISOString();
  const cutoffOutboxIso = new Date(now - 14 * 86_400_000).toISOString();

  const jobs: CleanupJobSpec[] = [
    // Ephemeral auth sessions & login rate-limit windows
    { table: "admin_sessions", whereSql: "expires_at < ?", params: [now] },
    {
      table: "admin_login_attempts",
      whereSql: "blocked_until < ? AND window_start < ?",
      params: [now, cutoffLoginAttemptsMs],
    },
    // Core maintenance & autopilot queues
    {
      table: "hot_hit_cache",
      whereSql: "fetched_at < datetime('now','-14 days') AND status != 'Đã đăng'",
      params: [],
    },
    { table: "admin_audit_log", whereSql: "created_at < ?", params: [cutoffAuditSec] },
    {
      table: "sync_queue",
      whereSql: "status IN ('POSTED','FAILED','REJECTED','DONE','ERROR') AND updated_at < ?",
      params: [cutoffQueueMs],
    },
    {
      table: "daily_proposals",
      whereSql: "status IN ('POSTED','FAILED','REJECTED','DONE','ERROR') AND updated_at < ?",
      params: [cutoffQueueMs],
    },
    {
      table: "fb_post_queue",
      whereSql: "status IN ('POSTED','FAILED','REJECTED','DONE','ERROR') AND updated_at < ?",
      params: [cutoffQueueMs],
    },
    {
      table: "fb_delayed_comments",
      whereSql: "status IN ('POSTED','FAILED','DONE','ERROR') AND created_at < ?",
      params: [cutoffQueueMs],
    },
    { table: "cron_runs", whereSql: "started_at < ?", params: [cutoffLogsMs] },
    // Webhook, SEO, compliance, telemetry, and push logs
    { table: "ecosystem_webhooks_log", whereSql: "created_at < ?", params: [cutoffLogsMs] },
    { table: "seo_indexnow_logs", whereSql: "created_at < ?", params: [cutoffLogsMs] },
    { table: "compliance_audit_events", whereSql: "created_at < ?", params: [cutoffAuditMs] },
    { table: "product_interactions", whereSql: "created_at < ?", params: [cutoffInteractionsMs] },
    { table: "price_stock_history", whereSql: "recorded_at < ?", params: [cutoffAuditMs] },
    ...(options.includeIosPrune
      ? [
          { table: "ios_idempotency_keys", whereSql: "created_at < ?", params: [cutoffIdemIso] },
          {
            table: "push_outbox",
            whereSql: "status IN ('sent','failed') AND created_at < ?",
            params: [cutoffOutboxIso],
          },
        ]
      : []),
    ...(options.extraJobs ?? []),
  ];

  const byTable: Record<string, number> = {};
  const skippedTables: string[] = [];
  let totalDeleted = 0;

  for (const job of jobs) {
    assertSafeIdentifier(job.table, "table");
    const safeParams = sanitizeD1Params(job.params, { fieldName: job.table });
    const passes = Math.max(1, Math.min(20, job.maxPasses ?? defaultMaxPasses));
    const sql = `DELETE FROM ${job.table} WHERE rowid IN (SELECT rowid FROM ${job.table} WHERE ${job.whereSql} LIMIT ${CLEANUP_BATCH_LIMIT})`;

    try {
      let tableDeleted = 0;
      for (let pass = 0; pass < passes; pass += 1) {
        const res = await withD1Retry(() => db.prepare(sql).bind(...safeParams).run());
        const changes = Number(res.meta?.changes ?? 0);
        tableDeleted += changes;
        if (changes < CLEANUP_BATCH_LIMIT) break;
      }
      if (tableDeleted > 0) {
        byTable[job.table] = (byTable[job.table] ?? 0) + tableDeleted;
        totalDeleted += tableDeleted;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/no such table|no such column/i.test(msg)) {
        skippedTables.push(job.table);
      } else {
        skippedTables.push(job.table);
        console.warn(`[D1Cleanup] ${job.table} skipped: ${msg}`);
      }
    }
  }

  return { totalDeleted, byTable, skippedTables };
}
