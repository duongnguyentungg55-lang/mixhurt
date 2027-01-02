/**
 * Synchronized Cloudflare D1 <-> R2 (`MEDIA_BUCKET`) Media Layer.
 *
 * Guarantees:
 *  - Magic-byte + declared-MIME validation (WebP, JPEG, PNG, AVIF) & configurable size cap (default 5MB).
 *  - Zero Base64 / binary writes into D1.
 *  - R2-first upload -> D1 metadata commit -> immediate R2 compensating delete -> `media_cleanup_queue` fallback.
 *  - Synchronized multi-product deletion: collect R2 keys via `queryInListSafe`, delete D1 rows via `safeBatch`,
 *    delete R2 keys in <= 500-key batches, enqueue failed keys to `media_cleanup_queue`.
 *  - Zero-copy streaming from R2 (`object.body`) with ETag / `304 Not Modified`, path-traversal protection,
 *    and seamless support for `/media/*` (local `wrangler dev`) + `PUBLIC_MEDIA_BASE_URL` (production CDN).
 *  - Cron-driven `drainMediaCleanupQueue` with exponential retry backoff.
 */

import {
  D1ValidationError,
  SAFE_MAX_BIND_PARAMS,
  bulkInsertSafe,
  queryInListSafe,
  safeBatch,
  sanitizeD1Value,
  withD1Retry,
  type D1QueryClient,
} from "./d1-guard";

export const DEFAULT_MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MiB
export const MAX_R2_DELETE_CHUNK = 500;
export const DEFAULT_MEDIA_CACHE_CONTROL = "public, max-age=31536000, immutable";
export const MAX_CLEANUP_RETRY_ATTEMPTS = 10;

export type AllowedImageMime = "image/webp" | "image/jpeg" | "image/png" | "image/avif";
export type AllowedImageExt = "webp" | "jpg" | "png" | "avif";

export interface DetectedImageFormat {
  mime: AllowedImageMime;
  ext: AllowedImageExt;
}

export interface R2MediaEnv {
  DB: D1Database;
  MEDIA_BUCKET: R2Bucket;
  PUBLIC_MEDIA_BASE_URL?: string;
}

export class MediaValidationError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(message: string, code: string, status = 400) {
    super(message);
    this.name = "MediaValidationError";
    this.code = code;
    this.status = status;
  }
}

const MIME_ALIASES: Record<string, AllowedImageMime> = {
  "image/webp": "image/webp",
  "image/jpeg": "image/jpeg",
  "image/jpg": "image/jpeg",
  "image/png": "image/png",
  "image/avif": "image/avif",
};

const ALLOWED_SERVE_MIME = new Set<string>([
  "image/webp",
  "image/jpeg",
  "image/png",
  "image/avif",
]);

/**
 * Normalizes a declared MIME string to one of the 4 allowed image types, or null.
 */
export function normalizeDeclaredImageMime(raw?: string | null): AllowedImageMime | null {
  if (!raw) return null;
  const cleaned = raw.split(";")[0]?.trim().toLowerCase() ?? "";
  return MIME_ALIASES[cleaned] ?? null;
}

function asciiAt(bytes: Uint8Array, offset: number, length: number): string {
  if (offset < 0 || offset + length > bytes.length) return "";
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += String.fromCharCode(bytes[offset + i]!);
  }
  return out;
}

/**
 * Inspects real file magic bytes to verify WebP, JPEG, PNG, or AVIF.
 */
export function detectImageFormatFromMagicBytes(bytes: Uint8Array): DetectedImageFormat | null {
  // JPEG: FF D8 FF
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { mime: "image/png", ext: "png" };
  }

  // WebP: "RIFF" <4 bytes> "WEBP"
  if (
    bytes.length >= 12 &&
    asciiAt(bytes, 0, 4) === "RIFF" &&
    asciiAt(bytes, 8, 4) === "WEBP"
  ) {
    return { mime: "image/webp", ext: "webp" };
  }

  // AVIF (ISO BMFF): <4-byte box size> "ftyp" <major brand> <minor version> <compatible brands...>
  if (bytes.length >= 12 && asciiAt(bytes, 4, 4) === "ftyp") {
    const boxSize = Math.min(
      bytes.length,
      ((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>> 0 || bytes.length,
    );
    const majorBrand = asciiAt(bytes, 8, 4);
    if (majorBrand === "avif" || majorBrand === "avis") {
      return { mime: "image/avif", ext: "avif" };
    }
    if (majorBrand === "mif1" || majorBrand === "msf1") {
      const scanLimit = Math.min(boxSize, 64);
      for (let off = 16; off + 4 <= scanLimit; off += 4) {
        const brand = asciiAt(bytes, off, 4);
        if (brand === "avif" || brand === "avis") {
          return { mime: "image/avif", ext: "avif" };
        }
      }
    }
  }

  return null;
}

/**
 * Validates size, declared MIME (when present), and real Magic Bytes.
 */
export function validateImageInput(
  bytes: Uint8Array,
  options: {
    declaredMime?: string | null;
    maxBytes?: number;
    allowedMimes?: ReadonlySet<AllowedImageMime>;
  } = {},
): DetectedImageFormat {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_IMAGE_BYTES;
  if (!bytes || bytes.byteLength === 0) {
    throw new MediaValidationError("Empty image payload.", "EMPTY_IMAGE", 400);
  }
  if (bytes.byteLength > maxBytes) {
    throw new MediaValidationError(
      `Image exceeds maximum allowed size of ${maxBytes} bytes (got ${bytes.byteLength} bytes).`,
      "PAYLOAD_TOO_LARGE",
      413,
    );
  }

  const detected = detectImageFormatFromMagicBytes(bytes);
  if (!detected) {
    throw new MediaValidationError(
      "Unsupported or corrupted image binary. Allowed formats: WebP, JPEG, PNG, AVIF.",
      "UNSUPPORTED_MEDIA_TYPE",
      415,
    );
  }

  if (options.allowedMimes && !options.allowedMimes.has(detected.mime)) {
    throw new MediaValidationError(
      `Image format "${detected.mime}" is not permitted for this endpoint.`,
      "UNSUPPORTED_MEDIA_TYPE",
      415,
    );
  }

  if (options.declaredMime !== undefined && options.declaredMime !== null && options.declaredMime.trim() !== "") {
    const normalizedDeclared = normalizeDeclaredImageMime(options.declaredMime);
    if (!normalizedDeclared) {
      throw new MediaValidationError(
        `Declared MIME "${options.declaredMime}" is not supported.`,
        "UNSUPPORTED_MEDIA_TYPE",
        415,
      );
    }
    if (normalizedDeclared !== detected.mime) {
      throw new MediaValidationError(
        `Declared MIME "${normalizedDeclared}" does not match file magic bytes ("${detected.mime}").`,
        "MIME_MAGIC_MISMATCH",
        415,
      );
    }
  }

  return detected;
}

/**
 * Checks that an R2 object key is safe against path traversal, null bytes, and Data URI injection.
 */
export function isSafeMediaKey(key: string): boolean {
  if (!key || key.length > 256) return false;
  if (key.startsWith("/") || key.endsWith("/")) return false;
  if (key.includes("\\") || key.includes("\0") || key.includes("//")) return false;
  if (/[\u0000-\u001f\u007f]/.test(key)) return false;
  if (/^data:/i.test(key) || /;base64,/i.test(key)) return false;

  const segments = key.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === ".." || seg.includes("..")) return false;
    if (!/^[A-Za-z0-9._-]+$/.test(seg)) return false;
  }
  return true;
}

/**
 * Builds standard structured R2 object key: `products/YYYY/MM/{uuid}.{ext}`.
 */
export function buildProductMediaKey(
  ext: AllowedImageExt,
  options: { prefix?: string; now?: Date; uuid?: string } = {},
): string {
  const now = options.now ?? new Date();
  const yyyy = String(now.getUTCFullYear());
  const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
  const uuid = (options.uuid ?? crypto.randomUUID()).replace(/[^A-Za-z0-9_-]/g, "");
  const prefix = (options.prefix ?? "products").replace(/^\/+|\/+$/g, "");
  const key = `${prefix}/${yyyy}/${mm}/${uuid}.${ext}`;
  if (!isSafeMediaKey(key)) {
    throw new MediaValidationError(`Generated unsafe object key: ${key}`, "INVALID_OBJECT_KEY", 400);
  }
  return key;
}

/**
 * Builds a public URL for an R2 object key, using `PUBLIC_MEDIA_BASE_URL` when set
 * or falling back to `/media/<key>` (or `/api/media/<key>`).
 */
export function buildPublicMediaUrl(
  objectKey: string,
  publicMediaBaseUrl?: string | null,
  routePrefix: "/media" | "/api/media" = "/media",
): string {
  const trimmedKey = objectKey.replace(/^\/+/, "");
  const base = (publicMediaBaseUrl || "").trim().replace(/\/+$/, "");
  if (base && /^https?:\/\//i.test(base)) {
    return `${base}/${trimmedKey}`;
  }
  return `${routePrefix}/${trimmedKey}`;
}

/**
 * Extracts a safe R2 object key from a stored media URL or key.
 * Returns null for static `/pimg/` assets, external third-party URLs, or unsafe keys.
 */
export function extractObjectKeyFromMediaUrl(
  urlOrKey: string | null | undefined,
  publicMediaBaseUrl?: string | null,
): string | null {
  const raw = (urlOrKey || "").trim();
  if (!raw || raw.startsWith("/pimg/") || /^data:/i.test(raw)) return null;

  let candidate = raw;
  const queryIdx = candidate.indexOf("?");
  if (queryIdx !== -1) candidate = candidate.slice(0, queryIdx);
  const hashIdx = candidate.indexOf("#");
  if (hashIdx !== -1) candidate = candidate.slice(0, hashIdx);

  if (candidate.startsWith("/api/media/")) {
    candidate = candidate.slice("/api/media/".length);
  } else if (candidate.startsWith("/media/")) {
    candidate = candidate.slice("/media/".length);
  } else if (/^https?:\/\//i.test(candidate)) {
    const base = (publicMediaBaseUrl || "").trim().replace(/\/+$/, "");
    if (base && candidate.startsWith(`${base}/`)) {
      candidate = candidate.slice(base.length + 1);
    } else {
      try {
        const parsed = new URL(candidate);
        if (parsed.pathname.startsWith("/api/media/")) {
          candidate = parsed.pathname.slice("/api/media/".length);
        } else if (parsed.pathname.startsWith("/media/")) {
          candidate = parsed.pathname.slice("/media/".length);
        } else {
          return null;
        }
      } catch {
        return null;
      }
    }
  } else if (
    !candidate.startsWith("products/") &&
    !candidate.startsWith("r2_") &&
    !candidate.startsWith("warehouse-proofs/") &&
    !candidate.startsWith("media/")
  ) {
    return null;
  }

  try {
    candidate = decodeURIComponent(candidate);
  } catch {
    return null;
  }

  return isSafeMediaKey(candidate) ? candidate : null;
}

/**
 * Enqueues orphaned R2 object keys into `media_cleanup_queue` for asynchronous Cron reclamation.
 */
export async function enqueueMediaCleanup(
  db: D1QueryClient,
  objectKeys: readonly string[],
  reason: string,
  nowMs = Date.now(),
): Promise<number> {
  const uniqueKeys = Array.from(new Set(objectKeys.filter((k) => isSafeMediaKey(k))));
  if (uniqueKeys.length === 0) return 0;

  const safeReason = String(reason || "orphan_cleanup").slice(0, 240);
  const rows = uniqueKeys.map((key) => [
    `mcq_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
    key,
    safeReason,
    0,
    null,
    nowMs,
    nowMs,
    nowMs,
  ]);

  try {
    const res = await bulkInsertSafe(db, {
      table: "media_cleanup_queue",
      columns: [
        "id",
        "object_key",
        "reason",
        "attempts",
        "last_error",
        "next_retry_at",
        "created_at",
        "updated_at",
      ],
      rows,
      onConflictSql:
        "ON CONFLICT(object_key) DO UPDATE SET reason = excluded.reason, next_retry_at = MIN(media_cleanup_queue.next_retry_at, excluded.next_retry_at), updated_at = excluded.updated_at",
    });
    return res.totalRows;
  } catch (err) {
    console.error(
      JSON.stringify({
        event: "media_cleanup_enqueue_failed",
        count: uniqueKeys.length,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    return 0;
  }
}

export interface UploadMediaOptions {
  bytes: Uint8Array;
  declaredMime?: string | null;
  maxBytes?: number;
  allowedMimes?: ReadonlySet<AllowedImageMime>;
  objectKey?: string;
  keyPrefix?: string;
  routePrefix?: "/media" | "/api/media";
  cacheControl?: string;
  customMetadata?: Record<string, string>;
  /**
   * Optional D1 persistence step executed AFTER `MEDIA_BUCKET.put` succeeds.
   * May either return `D1PreparedStatement[]` (executed atomically via `safeBatch`)
   * or perform custom async D1 writes. Any thrown error triggers automatic R2 rollback.
   */
  persistToD1?: (uploaded: {
    objectKey: string;
    mime: AllowedImageMime;
    ext: AllowedImageExt;
    byteSize: number;
    url: string;
  }) => Promise<D1PreparedStatement[] | void> | D1PreparedStatement[];
}

export interface UploadMediaResult {
  objectKey: string;
  url: string;
  contentType: AllowedImageMime;
  ext: AllowedImageExt;
  byteSize: number;
  storage: "r2";
}

/**
 * Consistent R2-first upload -> D1 commit -> compensating R2 delete (+ cleanup queue fallback).
 */
export async function uploadMediaAndPersist(
  env: R2MediaEnv,
  options: UploadMediaOptions,
): Promise<UploadMediaResult> {
  if (!env.MEDIA_BUCKET) {
    throw new MediaValidationError("R2 MEDIA_BUCKET binding is unavailable.", "R2_BUCKET_UNAVAILABLE", 503);
  }

  const detected = validateImageInput(options.bytes, {
    declaredMime: options.declaredMime,
    maxBytes: options.maxBytes,
    allowedMimes: options.allowedMimes,
  });

  const objectKey = options.objectKey
    ? options.objectKey.trim()
    : buildProductMediaKey(detected.ext, { prefix: options.keyPrefix });

  if (!isSafeMediaKey(objectKey)) {
    throw new MediaValidationError("Invalid R2 object key.", "INVALID_OBJECT_KEY", 400);
  }

  const now = Date.now();
  const cacheControl = options.cacheControl ?? DEFAULT_MEDIA_CACHE_CONTROL;

  // Step 1: Upload to R2 first
  await env.MEDIA_BUCKET.put(objectKey, options.bytes, {
    httpMetadata: {
      contentType: detected.mime,
      cacheControl,
    },
    customMetadata: {
      byteSize: String(options.bytes.byteLength),
      createdAt: String(now),
      ...(options.customMetadata ?? {}),
    },
  });

  const url = buildPublicMediaUrl(
    objectKey,
    env.PUBLIC_MEDIA_BASE_URL,
    options.routePrefix ?? "/media",
  );

  // Step 2: Persist metadata in D1 (if requested); compensate on failure
  if (options.persistToD1) {
    try {
      const maybeStmts = await options.persistToD1({
        objectKey,
        mime: detected.mime,
        ext: detected.ext,
        byteSize: options.bytes.byteLength,
        url,
      });
      if (Array.isArray(maybeStmts) && maybeStmts.length > 0) {
        await safeBatch(env.DB, maybeStmts);
      }
    } catch (d1Error) {
      // Compensating delete in R2 to avoid orphan object
      try {
        await env.MEDIA_BUCKET.delete(objectKey);
      } catch (r2DeleteError) {
        const msg = r2DeleteError instanceof Error ? r2DeleteError.message : String(r2DeleteError);
        await enqueueMediaCleanup(env.DB, [objectKey], `compensate_d1_write_failed: ${msg}`);
      }
      throw d1Error;
    }
  }

  return {
    objectKey,
    url,
    contentType: detected.mime,
    ext: detected.ext,
    byteSize: options.bytes.byteLength,
    storage: "r2",
  };
}

export interface UploadProductMediaOptions {
  productId: string;
  bytes: Uint8Array;
  declaredMime?: string | null;
  imageType?: "overview" | "detail" | "packaging";
  sortOrder?: number;
  width?: number | null;
  height?: number | null;
  setAsThumbnail?: boolean;
  maxBytes?: number;
  routePrefix?: "/media" | "/api/media";
}

/**
 * Uploads a product image to R2 (`products/YYYY/MM/{uuid}.{ext}`) and atomically records
 * `product_images` (+ optional `products.thumbnail_key` & `products.image_url`) in D1.
 */
export async function uploadProductMedia(
  env: R2MediaEnv,
  options: UploadProductMediaOptions,
): Promise<UploadMediaResult & { imageId: string }> {
  const productId = sanitizeD1Value(options.productId.trim(), { fieldName: "productId" });
  if (!productId || typeof productId !== "string") {
    throw new D1ValidationError("productId is required", "INVALID_PRODUCT_ID");
  }

  const imageId = `pimg_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const imageType = options.imageType ?? "detail";
  const sortOrder = Math.max(0, Math.floor(options.sortOrder ?? 0));
  const width = options.width != null ? Math.max(1, Math.floor(options.width)) : null;
  const height = options.height != null ? Math.max(1, Math.floor(options.height)) : null;
  const now = Date.now();

  const uploaded = await uploadMediaAndPersist(env, {
    bytes: options.bytes,
    declaredMime: options.declaredMime,
    maxBytes: options.maxBytes,
    routePrefix: options.routePrefix ?? "/media",
    customMetadata: {
      productId,
      imageType,
    },
    persistToD1: ({ objectKey, url }) => {
      const safeKey = sanitizeD1Value(objectKey, { fieldName: "object_key" });
      const safeUrl = sanitizeD1Value(url, { fieldName: "image_url" });
      const stmts: D1PreparedStatement[] = [
        env.DB.prepare(
          `INSERT INTO product_images
             (id, product_id, image_url, object_key, image_type, width, height, verified, sort_order, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        ).bind(imageId, productId, safeUrl, safeKey, imageType, width, height, sortOrder, now),
      ];

      if (options.setAsThumbnail) {
        stmts.push(
          env.DB.prepare(
            `UPDATE products
                SET thumbnail_key = ?, image_url = ?, updated_at = ?
              WHERE id = ?`,
          ).bind(safeKey, safeUrl, now, productId),
        );
      }
      return stmts;
    },
  });

  return { ...uploaded, imageId };
}

/**
 * Deletes R2 object keys in bounded chunks of <= 500 keys per call.
 * Any chunk that fails is pushed into `media_cleanup_queue` for Cron retry.
 */
export async function deleteR2KeysSafely(
  env: Pick<R2MediaEnv, "DB" | "MEDIA_BUCKET">,
  keys: readonly string[],
  reason = "sync_delete",
): Promise<{ deletedKeys: number; queuedKeys: number }> {
  const uniqueKeys = Array.from(new Set(keys.filter((k) => isSafeMediaKey(k))));
  if (uniqueKeys.length === 0) {
    return { deletedKeys: 0, queuedKeys: 0 };
  }

  if (!env.MEDIA_BUCKET) {
    const queued = await enqueueMediaCleanup(env.DB, uniqueKeys, `${reason}: bucket_unavailable`);
    return { deletedKeys: 0, queuedKeys: queued };
  }

  let deletedKeys = 0;
  let queuedKeys = 0;

  for (let i = 0; i < uniqueKeys.length; i += MAX_R2_DELETE_CHUNK) {
    const chunk = uniqueKeys.slice(i, i + MAX_R2_DELETE_CHUNK);
    try {
      await env.MEDIA_BUCKET.delete(chunk);
      deletedKeys += chunk.length;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      queuedKeys += await enqueueMediaCleanup(env.DB, chunk, `${reason}: ${msg}`);
    }
  }

  return { deletedKeys, queuedKeys };
}

export interface DeleteProductsMediaResult {
  deletedProducts: number;
  deletedKeys: number;
  queuedKeys: number;
}

/**
 * Synchronized deletion of one or more products across D1 and R2:
 *  1. Collects all related `object_key`s from `products` (`image_url`, `thumbnail_key`)
 *     and `product_images` (`image_url`, `object_key`) using `queryInListSafe`.
 *  2. Deletes D1 records (`product_interactions`, `product_images`, `products`) via `safeBatch`.
 *  3. Deletes R2 objects in chunks of <= 500 keys, queueing any transient R2 failures.
 */
export async function deleteProductsAndMedia(
  env: R2MediaEnv,
  productIds: readonly string[],
): Promise<DeleteProductsMediaResult> {
  const cleanIds = Array.from(
    new Set(
      productIds
        .map((id) => (typeof id === "string" ? id.trim() : ""))
        .filter((id) => id.length > 0),
    ),
  );
  if (cleanIds.length === 0) {
    return { deletedProducts: 0, deletedKeys: 0, queuedKeys: 0 };
  }

  // 1. Collect R2 keys from products and product_images via queryInListSafe
  const r2Keys = new Set<string>();
  const addKey = (val: string | null | undefined): void => {
    const extracted = extractObjectKeyFromMediaUrl(val, env.PUBLIC_MEDIA_BASE_URL);
    if (extracted) r2Keys.add(extracted);
  };

  let prodRows: Array<{ id: string; image_url?: string | null; thumbnail_key?: string | null }> = [];
  try {
    prodRows = await queryInListSafe<{
      id: string;
      image_url: string | null;
      thumbnail_key: string | null;
    }>(env.DB, {
      buildSql: (ph) => `SELECT id, image_url, thumbnail_key FROM products WHERE id IN (${ph})`,
      inValues: cleanIds,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/no such column/i.test(msg)) {
      prodRows = await queryInListSafe<{ id: string; image_url: string | null }>(env.DB, {
        buildSql: (ph) => `SELECT id, image_url FROM products WHERE id IN (${ph})`,
        inValues: cleanIds,
      });
    } else {
      throw err;
    }
  }
  for (const row of prodRows) {
    addKey(row.image_url);
    addKey(row.thumbnail_key);
  }

  try {
    const imgRows = await queryInListSafe<{
      image_url: string | null;
      object_key: string | null;
    }>(env.DB, {
      buildSql: (ph) =>
        `SELECT image_url, object_key FROM product_images WHERE product_id IN (${ph})`,
      inValues: cleanIds,
    });
    for (const row of imgRows) {
      addKey(row.object_key);
      addKey(row.image_url);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/no such column/i.test(msg)) {
      try {
        const legacyImgRows = await queryInListSafe<{ image_url: string | null }>(env.DB, {
          buildSql: (ph) => `SELECT image_url FROM product_images WHERE product_id IN (${ph})`,
          inValues: cleanIds,
        });
        for (const row of legacyImgRows) addKey(row.image_url);
      } catch {
        // product_images optional on legacy DBs
      }
    }
  }

  // 2. Delete D1 rows in safe chunks (<= SAFE_MAX_BIND_PARAMS bind vars per statement)
  const existingIds = prodRows.map((r) => r.id);
  const targetIds = existingIds.length > 0 ? existingIds : cleanIds;
  const deleteStmts: D1PreparedStatement[] = [];
  for (let i = 0; i < targetIds.length; i += SAFE_MAX_BIND_PARAMS) {
    const chunk = targetIds.slice(i, i + SAFE_MAX_BIND_PARAMS);
    const ph = chunk.map(() => "?").join(", ");
    deleteStmts.push(
      env.DB.prepare(`DELETE FROM product_interactions WHERE product_id IN (${ph})`).bind(...chunk),
    );
    deleteStmts.push(
      env.DB.prepare(`DELETE FROM product_images WHERE product_id IN (${ph})`).bind(...chunk),
    );
    deleteStmts.push(
      env.DB.prepare(`DELETE FROM products WHERE id IN (${ph})`).bind(...chunk),
    );
  }

  let deletedProducts = 0;
  try {
    const results = await safeBatch(env.DB, deleteStmts);
    let anyProductChanges = false;
    for (let idx = 2; idx < results.length; idx += 3) {
      if (Number(results[idx]?.meta?.changes ?? 0) > 0) anyProductChanges = true;
    }
    // Use verified existingIds.length so FTS5 AFTER DELETE trigger shadow-table updates never inflate the count
    deletedProducts = existingIds.length > 0 && anyProductChanges ? existingIds.length : 0;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/no such table/i.test(msg)) {
      // Fallback for test/minimal DBs without optional child tables
      const prodOnlyStmts: D1PreparedStatement[] = [];
      for (let i = 0; i < targetIds.length; i += SAFE_MAX_BIND_PARAMS) {
        const chunk = targetIds.slice(i, i + SAFE_MAX_BIND_PARAMS);
        const ph = chunk.map(() => "?").join(", ");
        prodOnlyStmts.push(
          env.DB.prepare(`DELETE FROM products WHERE id IN (${ph})`).bind(...chunk),
        );
      }
      const results = await safeBatch(env.DB, prodOnlyStmts);
      const anyChanges = results.some((r) => Number(r.meta?.changes ?? 0) > 0);
      deletedProducts = existingIds.length > 0 && anyChanges ? existingIds.length : 0;
    } else {
      throw err;
    }
  }

  // 3. Delete collected R2 keys in <= 500 chunks with queue fallback
  const r2Result = await deleteR2KeysSafely(env, Array.from(r2Keys), "product_delete");

  return {
    deletedProducts,
    deletedKeys: r2Result.deletedKeys,
    queuedKeys: r2Result.queuedKeys,
  };
}

export interface ServeMediaOptions {
  cacheControl?: string;
  request?: Request;
  /**
   * Optional legacy fallback reader for pre-R2 D1 `media_assets` IDs (`m_*`).
   * Used read-only during migration window; never writes to D1.
   */
  legacyD1Fallback?: (
    key: string,
  ) => Promise<{ bytes: Uint8Array; contentType: string } | null>;
}

function normalizeEtag(etag: string): string {
  const trimmed = etag.trim();
  if (!trimmed) return "";
  return trimmed.startsWith('"') || trimmed.startsWith('W/"') ? trimmed : `"${trimmed}"`;
}

function etagMatchesHeader(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch || !etag) return false;
  const target = normalizeEtag(etag).replace(/^W\//, "");
  for (const rawPart of ifNoneMatch.split(",")) {
    const candidate = rawPart.trim();
    if (candidate === "*") return true;
    if (candidate.replace(/^W\//, "") === target) return true;
  }
  return false;
}

/**
 * Streams an R2 object directly (`object.body`, zero buffering into Worker RAM),
 * enforces path-traversal checks, supports ETag / `304 Not Modified`, and works
 * seamlessly on both local `wrangler dev` (`/media/*`) and production.
 */
export async function serveMediaFromBucket(
  env: Pick<R2MediaEnv, "MEDIA_BUCKET" | "PUBLIC_MEDIA_BASE_URL">,
  rawKey: string,
  options: ServeMediaOptions = {},
): Promise<Response> {
  let decodedKey: string;
  try {
    decodedKey = decodeURIComponent(rawKey).replace(/^\/+/, "");
  } catch {
    return new Response(JSON.stringify({ error: "Invalid media key encoding." }), {
      status: 400,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }

  if (!isSafeMediaKey(decodedKey)) {
    return new Response(JSON.stringify({ error: "Nieprawidłowy identyfikator pliku." }), {
      status: 400,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }

  const cacheControl = options.cacheControl ?? DEFAULT_MEDIA_CACHE_CONTROL;
  const ifNoneMatch = options.request?.headers.get("If-None-Match") ?? null;

  if (env.MEDIA_BUCKET) {
    const obj = await env.MEDIA_BUCKET.get(
      decodedKey,
      options.request ? { onlyIf: options.request.headers } : undefined,
    );

    if (obj) {
      const contentType = obj.httpMetadata?.contentType || "";
      if (!ALLOWED_SERVE_MIME.has(contentType)) {
        return new Response(JSON.stringify({ error: "Nieobsługiwany typ pliku." }), {
          status: 415,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      }

      const etag = normalizeEtag(obj.httpEtag || obj.etag || "");
      const headers = new Headers();
      obj.writeHttpMetadata(headers);
      headers.set("Content-Type", contentType);
      headers.set("Cache-Control", cacheControl);
      headers.set("X-Content-Type-Options", "nosniff");
      headers.set("Referrer-Policy", "no-referrer");
      headers.set("Content-Security-Policy", "default-src 'none'");
      if (etag) headers.set("ETag", etag);

      // R2 returns an R2Object (without `body`) when `onlyIf` conditional check yields 304
      const hasBody = "body" in obj && obj.body !== null && obj.body !== undefined;
      if (!hasBody || etagMatchesHeader(ifNoneMatch, etag)) {
        return new Response(null, { status: 304, headers });
      }

      if (typeof obj.size === "number" && obj.size >= 0) {
        headers.set("Content-Length", String(obj.size));
      }

      return new Response((obj as R2ObjectBody).body, {
        status: 200,
        headers,
      });
    }
  }

  // Optional read-only fallback for unmigrated legacy `m_*` rows
  if (options.legacyD1Fallback && !decodedKey.includes("/")) {
    const legacy = await options.legacyD1Fallback(decodedKey);
    if (legacy && ALLOWED_SERVE_MIME.has(legacy.contentType)) {
      const legacyEtag = `"legacy-${decodedKey}"`;
      const headers = new Headers({
        "Content-Type": legacy.contentType,
        "Content-Length": String(legacy.bytes.byteLength),
        "Cache-Control": cacheControl,
        ETag: legacyEtag,
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": "default-src 'none'",
      });
      if (etagMatchesHeader(ifNoneMatch, legacyEtag)) {
        return new Response(null, { status: 304, headers });
      }
      return new Response(legacy.bytes, { status: 200, headers });
    }
  }

  return new Response(JSON.stringify({ error: "Nie znaleziono pliku." }), {
    status: 404,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

export interface DrainMediaCleanupReport {
  scanned: number;
  deletedFromR2: number;
  rescheduled: number;
  deadLettered: number;
}

interface MediaCleanupQueueRow {
  id: string;
  object_key: string;
  attempts: number;
}

/**
 * Cron worker function: drains due rows from `media_cleanup_queue` in small batches,
 * deletes orphaned objects from R2 `MEDIA_BUCKET`, and applies exponential retry backoff on errors.
 */
export async function drainMediaCleanupQueue(
  env: Pick<R2MediaEnv, "DB" | "MEDIA_BUCKET">,
  options: { batchSize?: number; nowMs?: number } = {},
): Promise<DrainMediaCleanupReport> {
  if (!env.MEDIA_BUCKET) {
    return { scanned: 0, deletedFromR2: 0, rescheduled: 0, deadLettered: 0 };
  }

  const now = options.nowMs ?? Date.now();
  const limit = Math.max(1, Math.min(MAX_R2_DELETE_CHUNK, Math.floor(options.batchSize ?? 100)));

  let dueRows: MediaCleanupQueueRow[] = [];
  try {
    const res = await withD1Retry(() =>
      env.DB.prepare(
        `SELECT id, object_key, attempts
           FROM media_cleanup_queue
          WHERE next_retry_at <= ?
          ORDER BY next_retry_at ASC, id ASC
          LIMIT ?`,
      )
        .bind(now, limit)
        .all<MediaCleanupQueueRow>(),
    );
    dueRows = res.results ?? [];
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/no such table/i.test(msg)) {
      return { scanned: 0, deletedFromR2: 0, rescheduled: 0, deadLettered: 0 };
    }
    throw err;
  }

  if (dueRows.length === 0) {
    return { scanned: 0, deletedFromR2: 0, rescheduled: 0, deadLettered: 0 };
  }

  const validRows = dueRows.filter((r) => isSafeMediaKey(r.object_key));
  const invalidIds = dueRows.filter((r) => !isSafeMediaKey(r.object_key)).map((r) => r.id);

  let deletedFromR2 = 0;
  let rescheduled = 0;
  let deadLettered = 0;
  const idsToRemove: string[] = [...invalidIds];
  const retryUpdates: D1PreparedStatement[] = [];

  // Process in chunks of <= 100 (well under R2's 1000-key delete cap)
  const chunkSize = 100;
  for (let i = 0; i < validRows.length; i += chunkSize) {
    const chunk = validRows.slice(i, i + chunkSize);
    const keys = chunk.map((r) => r.object_key);
    try {
      await env.MEDIA_BUCKET.delete(keys);
      deletedFromR2 += chunk.length;
      for (const row of chunk) idsToRemove.push(row.id);
    } catch (err) {
      const errMsg = (err instanceof Error ? err.message : String(err)).slice(0, 240);
      for (const row of chunk) {
        const nextAttempts = Number(row.attempts ?? 0) + 1;
        if (nextAttempts >= MAX_CLEANUP_RETRY_ATTEMPTS) {
          // Drop permanently unrecoverable entry after max attempts so queue never stalls
          idsToRemove.push(row.id);
          deadLettered += 1;
        } else {
          // Exponential backoff: 5m, 15m, 45m, 2h, ... capped at 24h
          const backoffMs = Math.min(24 * 3_600_000, 5 * 60_000 * 3 ** (nextAttempts - 1));
          retryUpdates.push(
            env.DB.prepare(
              `UPDATE media_cleanup_queue
                  SET attempts = ?, last_error = ?, next_retry_at = ?, updated_at = ?
                WHERE id = ?`,
            ).bind(nextAttempts, errMsg, now + backoffMs, now, row.id),
          );
          rescheduled += 1;
        }
      }
    }
  }

  const cleanupStmts: D1PreparedStatement[] = [...retryUpdates];
  for (let i = 0; i < idsToRemove.length; i += SAFE_MAX_BIND_PARAMS) {
    const idChunk = idsToRemove.slice(i, i + SAFE_MAX_BIND_PARAMS);
    const ph = idChunk.map(() => "?").join(", ");
    cleanupStmts.push(
      env.DB.prepare(`DELETE FROM media_cleanup_queue WHERE id IN (${ph})`).bind(...idChunk),
    );
  }

  if (cleanupStmts.length > 0) {
    await safeBatch(env.DB, cleanupStmts);
  }

  return {
    scanned: dueRows.length,
    deletedFromR2,
    rescheduled,
    deadLettered,
  };
}
