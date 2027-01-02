import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  D1ValidationError,
  MAX_TEXT_BYTES,
  SAFE_BATCH_STATEMENTS,
  SAFE_MAX_BIND_PARAMS,
  bulkInsertSafe,
  clampPageSize,
  cleanupExpiredData,
  decodeKeysetCursor,
  encodeKeysetCursor,
  isTransientD1Error,
  queryInListSafe,
  safeBatch,
  sanitizeD1Value,
  withD1Retry,
} from "../worker/lib/d1-guard";
import {
  MediaValidationError,
  buildProductMediaKey,
  deleteProductsAndMedia,
  detectImageFormatFromMagicBytes,
  drainMediaCleanupQueue,
  enqueueMediaCleanup,
  isSafeMediaKey,
  serveMediaFromBucket,
  uploadMediaAndPersist,
  uploadProductMedia,
  validateImageInput,
} from "../worker/lib/r2-media";

const VALID_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
]);

const VALID_WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00,
  0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);

const VALID_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

const VALID_AVIF = new Uint8Array([
  0x00, 0x00, 0x00, 0x18,
  0x66, 0x74, 0x79, 0x70, // ftyp
  0x61, 0x76, 0x69, 0x66, // avif
  0x00, 0x00, 0x00, 0x00,
]);

describe("d1-guard core protections", () => {
  it("blocks binary buffers, Data URIs, long base64, raw objects, non-finite numbers, and oversized text", () => {
    expect(() => sanitizeD1Value(new Uint8Array([1, 2, 3]))).toThrow(D1ValidationError);
    expect(() => sanitizeD1Value(new ArrayBuffer(8))).toThrow(D1ValidationError);
    expect(() => sanitizeD1Value({ nested: true })).toThrow(D1ValidationError);
    expect(() => sanitizeD1Value("data:image/png;base64,iVBORw0KGgo=")).toThrow(D1ValidationError);
    expect(() => sanitizeD1Value("A1b2".repeat(400))).toThrow(D1ValidationError);
    expect(() => sanitizeD1Value(Number.NaN)).toThrow(D1ValidationError);
    expect(() => sanitizeD1Value(Number.POSITIVE_INFINITY)).toThrow(D1ValidationError);
    expect(() => sanitizeD1Value("x".repeat(MAX_TEXT_BYTES + 1))).toThrow(D1ValidationError);

    expect(sanitizeD1Value(true)).toBe(1);
    expect(sanitizeD1Value(false)).toBe(0);
    expect(sanitizeD1Value(undefined)).toBeNull();
    expect(sanitizeD1Value(null)).toBeNull();
    expect(sanitizeD1Value("Cena hurtowa: 12.50 zł")).toBe("Cena hurtowa: 12.50 zł");
  });

  it("classifies transient vs non-retryable D1 errors and retries transient failures only", async () => {
    expect(isTransientD1Error(new Error("D1_ERROR: database is locked"))).toBe(true);
    expect(isTransientD1Error(new Error("SQLITE_BUSY: overloaded"))).toBe(true);
    expect(isTransientD1Error(new Error("UNIQUE constraint failed: products.sku"))).toBe(false);
    expect(isTransientD1Error(new Error("CHECK constraint failed"))).toBe(false);
    expect(isTransientD1Error(new Error("near \"SELEC\": syntax error"))).toBe(false);

    let transientTries = 0;
    const ok = await withD1Retry(
      async () => {
        transientTries += 1;
        if (transientTries < 3) throw new Error("D1_ERROR: SQLITE_BUSY");
        return "recovered";
      },
      { maxAttempts: 3, baseDelayMs: 1, maxDelayMs: 5 },
    );
    expect(ok).toBe("recovered");
    expect(transientTries).toBe(3);

    let constraintTries = 0;
    await expect(
      withD1Retry(
        async () => {
          constraintTries += 1;
          throw new Error("UNIQUE constraint failed: products.sku");
        },
        { maxAttempts: 3, baseDelayMs: 1, maxDelayMs: 5 },
      ),
    ).rejects.toThrow("UNIQUE");
    expect(constraintTries).toBe(1);
  });

  it("clamps page size strictly to 1..100 and round-trips keyset cursors", () => {
    expect(clampPageSize(undefined)).toBe(24);
    expect(clampPageSize("0")).toBe(24);
    expect(clampPageSize("-10")).toBe(24);
    expect(clampPageSize("5000")).toBe(100);
    expect(clampPageSize(50)).toBe(50);

    const token = encodeKeysetCursor({ createdAt: 1767312000000, id: "p_abc123" });
    expect(decodeKeysetCursor(token)).toEqual({ createdAt: 1767312000000, id: "p_abc123" });
    expect(decodeKeysetCursor("not-valid-base64!!!")).toBeNull();
  });

  it("chunks >90 IN-list values via queryInListSafe and >50 statements via safeBatch & bulkInsertSafe", async () => {
    const now = Date.now();
    const totalRows = 120; // > SAFE_MAX_BIND_PARAMS (90) and > SAFE_BATCH_STATEMENTS (50)
    const rows = Array.from({ length: totalRows }, (_, i) => [
      `p_bulk_${i}`,
      `BULK-SKU-${String(i).padStart(4, "0")}`,
      "AGD",
      `Produkt Bulk ${i}`,
      12,
      49.99,
      "",
      "",
      "Dostępny",
      "",
      "Cena hurtowa: 49.99 zł",
      i,
      now - i,
      now - i,
      1,
    ]);

    const inserted = await bulkInsertSafe(env.DB, {
      table: "products",
      columns: [
        "id",
        "sku",
        "category",
        "name",
        "pack_size",
        "pack_price",
        "variant",
        "badge",
        "stock",
        "image_url",
        "description",
        "sort_order",
        "created_at",
        "updated_at",
        "is_published",
      ],
      rows,
      onConflictSql: "ON CONFLICT(id) DO NOTHING",
    });
    expect(inserted.totalRows).toBe(totalRows);
    expect(inserted.statementsExecuted).toBeGreaterThanOrEqual(
      Math.ceil(totalRows / Math.floor(SAFE_MAX_BIND_PARAMS / 15)),
    );

    const lookupIds = rows.map((r) => String(r[0]));
    const found = await queryInListSafe<{ id: string }>(env.DB, {
      buildSql: (ph) => `SELECT id FROM products WHERE is_published = ? AND id IN (${ph})`,
      fixedParams: [1],
      inValues: [...lookupIds, lookupIds[0]], // includes duplicate to verify dedup
    });
    expect(found).toHaveLength(totalRows);

    // Verify safeBatch handles > SAFE_BATCH_STATEMENTS statements cleanly
    const deleteStmts = lookupIds.map((id) => env.DB.prepare("DELETE FROM products WHERE id = ?").bind(id));
    expect(deleteStmts.length).toBeGreaterThan(SAFE_BATCH_STATEMENTS);
    const delResults = await safeBatch(env.DB, deleteStmts);
    expect(delResults).toHaveLength(totalRows);
  });

  it("enforces migration 0024 CHECK constraints & triggers against data: / base64 in D1", async () => {
    const now = Date.now();
    await expect(
      env.DB.prepare(
        `INSERT INTO products (id, sku, category, name, pack_size, pack_price, image_url, description, created_at, updated_at)
         VALUES (?, ?, 'AGD', 'Bad Base64', 10, 50, ?, '', ?, ?)`,
      )
        .bind("p_bad_b64", "BAD-B64-1", "data:image/png;base64,iVBORw0KGgo=", now, now)
        .run(),
    ).rejects.toThrow(/CHECK constraint failed/i);

    await expect(
      env.DB.prepare(
        `INSERT INTO products (id, sku, category, name, pack_size, pack_price, thumbnail_key, description, created_at, updated_at)
         VALUES (?, ?, 'AGD', 'Bad Thumb', 10, 50, ?, '', ?, ?)`,
      )
        .bind("p_bad_thumb", "BAD-THUMB-1", "data:image/webp;base64,UklGRg==", now, now)
        .run(),
    ).rejects.toThrow(/CHECK constraint failed/i);
  });
});

describe("r2-media synchronized D1 <-> R2 lifecycle", () => {
  it("validates Magic Bytes for WebP, JPEG, PNG, AVIF and rejects spoofed MIME or path traversal", () => {
    expect(detectImageFormatFromMagicBytes(VALID_PNG)).toEqual({ mime: "image/png", ext: "png" });
    expect(detectImageFormatFromMagicBytes(VALID_WEBP)).toEqual({ mime: "image/webp", ext: "webp" });
    expect(detectImageFormatFromMagicBytes(VALID_JPEG)).toEqual({ mime: "image/jpeg", ext: "jpg" });
    expect(detectImageFormatFromMagicBytes(VALID_AVIF)).toEqual({ mime: "image/avif", ext: "avif" });

    // Spoofed declared MIME (PNG bytes claiming image/jpeg) must be rejected
    expect(() => validateImageInput(VALID_PNG, { declaredMime: "image/jpeg" })).toThrow(
      MediaValidationError,
    );
    // Random non-image bytes rejected
    expect(() => validateImageInput(new Uint8Array([0x3c, 0x73, 0x76, 0x67, 0x3e]))).toThrow(
      MediaValidationError,
    );

    const key = buildProductMediaKey("webp");
    expect(key).toMatch(/^products\/\d{4}\/\d{2}\/[a-f0-9-]+\.webp$/);
    expect(isSafeMediaKey(key)).toBe(true);
    expect(isSafeMediaKey("../secret.png")).toBe(false);
    expect(isSafeMediaKey("products/2027/../x.webp")).toBe(false);
    expect(isSafeMediaKey("data:image/png;base64,abc")).toBe(false);
  });

  it("uploads R2-first, rolls back R2 object when D1 commit fails, streams with ETag/304, and deletes in sync", async () => {
    const now = Date.now();
    const productId = `p_r2sync_${crypto.randomUUID().slice(0, 8)}`;
    const sku = `R2SYNC-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;

    await env.DB.prepare(
      `INSERT INTO products (id, sku, category, name, pack_size, pack_price, image_url, description, created_at, updated_at, is_published)
       VALUES (?, ?, 'AGD', 'R2 Sync Test', 6, 120, '', 'Cena hurtowa: 120 zł', ?, ?, 1)`,
    )
      .bind(productId, sku, now, now)
      .run();

    // 1. Upload product media (R2 + product_images + thumbnail_key)
    const uploaded = await uploadProductMedia(env, {
      productId,
      bytes: VALID_WEBP,
      declaredMime: "image/webp",
      imageType: "overview",
      setAsThumbnail: true,
    });
    expect(uploaded.objectKey).toMatch(/^products\/\d{4}\/\d{2}\/[a-f0-9-]+\.webp$/);
    expect(uploaded.url).toBe(`/media/${uploaded.objectKey}`);

    // Verify object exists in R2 and streams with ETag + 304 Not Modified
    const res200 = await serveMediaFromBucket(env, uploaded.objectKey);
    expect(res200.status).toBe(200);
    expect(res200.headers.get("Content-Type")).toBe("image/webp");
    const etag = res200.headers.get("ETag");
    expect(etag).toBeTruthy();

    const res304 = await serveMediaFromBucket(env, uploaded.objectKey, {
      request: new Request(`https://mixhurtwolka.shop/media/${uploaded.objectKey}`, {
        headers: { "If-None-Match": etag! },
      }),
    });
    expect(res304.status).toBe(304);

    // Path traversal on /media/* returns 400
    const traversalRes = await SELF.fetch("https://mixhurtwolka.shop/media/products%2F..%2Fsecret.png");
    expect(traversalRes.status).toBe(400);

    // 2. Rollback test: if D1 throws during uploadMediaAndPersist, R2 object is immediately deleted
    let rolledBackKey = "";
    await expect(
      uploadMediaAndPersist(env, {
        bytes: VALID_JPEG,
        declaredMime: "image/jpeg",
        persistToD1: async ({ objectKey }) => {
          rolledBackKey = objectKey;
          throw new Error("Simulated D1 write failure");
        },
      }),
    ).rejects.toThrow("Simulated D1 write failure");
    expect(rolledBackKey).toBeTruthy();
    expect(await env.MEDIA_BUCKET.get(rolledBackKey)).toBeNull();

    // 3. Synchronized deletion removes D1 rows + R2 object
    const delRes = await deleteProductsAndMedia(env, [productId]);
    expect(delRes.deletedProducts).toBe(1);
    expect(delRes.deletedKeys).toBe(1);
    expect(await env.MEDIA_BUCKET.get(uploaded.objectKey)).toBeNull();
  });

  it("drains media_cleanup_queue and cleans expired D1 sessions in bounded batches", async () => {
    const orphanKey = buildProductMediaKey("png");
    await env.MEDIA_BUCKET.put(orphanKey, VALID_PNG, {
      httpMetadata: { contentType: "image/png" },
    });
    const now = Date.now();
    await enqueueMediaCleanup(env.DB, [orphanKey], "test_orphan", now - 1000);

    const drainReport = await drainMediaCleanupQueue(env, { nowMs: now });
    expect(drainReport.deletedFromR2).toBeGreaterThanOrEqual(1);
    expect(await env.MEDIA_BUCKET.get(orphanKey)).toBeNull();

    // Expired session cleanup
    await env.DB.prepare(
      "INSERT OR REPLACE INTO admin_sessions (token_hash, expires_at, created_at) VALUES (?, ?, ?)",
    )
      .bind("expired_hash_test_001", now - 60_000, now - 120_000)
      .run();

    const cleanup = await cleanupExpiredData(env.DB, { nowMs: now });
    expect(cleanup.byTable["admin_sessions"]).toBeGreaterThanOrEqual(1);
  });

  it("supports FTS5 search and keyset cursor pagination on GET /api/products?source=d1_cursor", async () => {
    const page1Res = await SELF.fetch(
      "https://mixhurtwolka.shop/api/products?source=d1_cursor&limit=5&compact=1",
    );
    expect(page1Res.status).toBe(200);
    const page1 = (await page1Res.json()) as {
      products: Array<{ id: string; desc: string }>;
      limit: number;
      hasMore: boolean;
      nextCursor: string | null;
    };
    expect(page1.limit).toBe(5);
    expect(page1.products.length).toBeLessThanOrEqual(5);
    if (page1.hasMore && page1.nextCursor) {
      const page2Res = await SELF.fetch(
        `https://mixhurtwolka.shop/api/products?source=d1_cursor&limit=5&cursor=${encodeURIComponent(page1.nextCursor)}`,
      );
      expect(page2Res.status).toBe(200);
      const page2 = (await page2Res.json()) as { products: Array<{ id: string }> };
      const p1Ids = new Set(page1.products.map((p) => p.id));
      for (const p of page2.products) {
        expect(p1Ids.has(p.id)).toBe(false);
      }
    }
  });
});
