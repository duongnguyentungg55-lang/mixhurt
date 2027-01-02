-- Migration 0024: D1 Anti-Bloat, R2 Media Sync, Composite Cursor Indexes & FTS5 Search
-- Backward-compatible: preserves 100% of existing rows, prices, descriptions, and foreign keys.

PRAGMA defer_foreign_keys = true;

-- ============================================================================
-- 1. R2 object key columns with CHECK constraints blocking Data URI / Base64
-- ============================================================================
ALTER TABLE products
  ADD COLUMN thumbnail_key TEXT
  CHECK (
    thumbnail_key IS NULL
    OR (LOWER(thumbnail_key) NOT LIKE 'data:%' AND LOWER(thumbnail_key) NOT LIKE '%;base64,%')
  );

ALTER TABLE product_images
  ADD COLUMN object_key TEXT
  CHECK (
    object_key IS NULL
    OR (LOWER(object_key) NOT LIKE 'data:%' AND LOWER(object_key) NOT LIKE '%;base64,%')
  );

-- Enforce the same Data URI / Base64 prohibition on legacy image_url columns without rebuilding tables
CREATE TRIGGER IF NOT EXISTS trg_products_block_base64_insert
BEFORE INSERT ON products
WHEN LOWER(COALESCE(NEW.image_url, '')) LIKE 'data:%'
  OR LOWER(COALESCE(NEW.image_url, '')) LIKE '%;base64,%'
BEGIN
  SELECT RAISE(ABORT, 'CHECK constraint failed: products.image_url cannot contain base64 or data URI');
END;

CREATE TRIGGER IF NOT EXISTS trg_products_block_base64_update
BEFORE UPDATE OF image_url ON products
WHEN LOWER(COALESCE(NEW.image_url, '')) LIKE 'data:%'
  OR LOWER(COALESCE(NEW.image_url, '')) LIKE '%;base64,%'
BEGIN
  SELECT RAISE(ABORT, 'CHECK constraint failed: products.image_url cannot contain base64 or data URI');
END;

CREATE TRIGGER IF NOT EXISTS trg_product_images_block_base64_insert
BEFORE INSERT ON product_images
WHEN LOWER(COALESCE(NEW.image_url, '')) LIKE 'data:%'
  OR LOWER(COALESCE(NEW.image_url, '')) LIKE '%;base64,%'
BEGIN
  SELECT RAISE(ABORT, 'CHECK constraint failed: product_images.image_url cannot contain base64 or data URI');
END;

CREATE TRIGGER IF NOT EXISTS trg_product_images_block_base64_update
BEFORE UPDATE OF image_url ON product_images
WHEN LOWER(COALESCE(NEW.image_url, '')) LIKE 'data:%'
  OR LOWER(COALESCE(NEW.image_url, '')) LIKE '%;base64,%'
BEGIN
  SELECT RAISE(ABORT, 'CHECK constraint failed: product_images.image_url cannot contain base64 or data URI');
END;

-- ============================================================================
-- 2. R2 orphan media cleanup queue (Cron retry with exponential backoff)
-- ============================================================================
CREATE TABLE IF NOT EXISTS media_cleanup_queue (
  id TEXT PRIMARY KEY,
  object_key TEXT NOT NULL UNIQUE
    CHECK (LOWER(object_key) NOT LIKE 'data:%' AND LOWER(object_key) NOT LIKE '%;base64,%'),
  reason TEXT NOT NULL DEFAULT 'orphan_cleanup',
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error TEXT,
  next_retry_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_media_cleanup_queue_next_retry
  ON media_cleanup_queue (next_retry_at ASC, id ASC);

-- ============================================================================
-- 3. Composite Indexes matching WHERE (equality) + ORDER BY (cursor)
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_products_created_id_desc
  ON products (created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_products_pub_created_id_desc
  ON products (is_published, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_products_pub_cat_created_id_desc
  ON products (is_published, category, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_products_sort_sku_asc
  ON products (sort_order ASC, sku ASC);

CREATE INDEX IF NOT EXISTS idx_product_images_prod_sort_id
  ON product_images (product_id, sort_order ASC, id ASC);

CREATE INDEX IF NOT EXISTS idx_orders_created_id_desc
  ON orders (created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_orders_status_created_id_desc
  ON orders (status, created_at DESC, id DESC);

-- Anti-bloat cleanup indexes (fast LIMIT 500 rowid deletes)
CREATE INDEX IF NOT EXISTS idx_admin_login_attempts_cleanup
  ON admin_login_attempts (blocked_until, window_start);

CREATE INDEX IF NOT EXISTS idx_push_outbox_status_created
  ON push_outbox (status, created_at);

CREATE INDEX IF NOT EXISTS idx_cron_runs_started_at
  ON cron_runs (started_at);

CREATE INDEX IF NOT EXISTS idx_sync_queue_status_updated
  ON sync_queue (status, updated_at);

CREATE INDEX IF NOT EXISTS idx_daily_proposals_status_updated
  ON daily_proposals (status, updated_at);

CREATE INDEX IF NOT EXISTS idx_fb_delayed_comments_status_created
  ON fb_delayed_comments (status, created_at);

-- ============================================================================
-- 4. SQLite FTS5 Full-Text Search index for products (eliminates LIKE '%kw%')
-- ============================================================================
CREATE VIRTUAL TABLE IF NOT EXISTS products_fts USING fts5(
  sku,
  name,
  category,
  variant,
  description,
  content='products',
  content_rowid='rowid',
  tokenize='unicode61 remove_diacritics 2'
);

CREATE TRIGGER IF NOT EXISTS trg_products_fts_ai
AFTER INSERT ON products
BEGIN
  INSERT INTO products_fts(rowid, sku, name, category, variant, description)
  VALUES (NEW.rowid, NEW.sku, NEW.name, NEW.category, NEW.variant, NEW.description);
END;

CREATE TRIGGER IF NOT EXISTS trg_products_fts_ad
AFTER DELETE ON products
BEGIN
  INSERT INTO products_fts(products_fts, rowid, sku, name, category, variant, description)
  VALUES ('delete', OLD.rowid, OLD.sku, OLD.name, OLD.category, OLD.variant, OLD.description);
END;

CREATE TRIGGER IF NOT EXISTS trg_products_fts_au
AFTER UPDATE OF sku, name, category, variant, description ON products
BEGIN
  INSERT INTO products_fts(products_fts, rowid, sku, name, category, variant, description)
  VALUES ('delete', OLD.rowid, OLD.sku, OLD.name, OLD.category, OLD.variant, OLD.description);
  INSERT INTO products_fts(rowid, sku, name, category, variant, description)
  VALUES (NEW.rowid, NEW.sku, NEW.name, NEW.category, NEW.variant, NEW.description);
END;

-- Backfill existing products into FTS5 index
INSERT INTO products_fts(products_fts) VALUES ('rebuild');
