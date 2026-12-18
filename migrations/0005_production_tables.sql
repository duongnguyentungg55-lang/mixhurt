-- Migration 0005: Production tables for 24/7 auto-sync & auto-post (Cloudflare D1)
-- Single source of truth: D1 replaces local catalog JSON as the canonical product store.

-- ============================================================================
-- 1. product_images: multiple HD WebP images per product (≥35 ảnh/sản phẩm, ≥2 verified mới đăng FB được)
-- ============================================================================
CREATE TABLE IF NOT EXISTS product_images (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  image_url TEXT NOT NULL,
  image_type TEXT NOT NULL DEFAULT 'detail',        -- 'overview' | 'detail' | 'packaging'
  width INTEGER,
  height INTEGER,
  verified INTEGER NOT NULL DEFAULT 0,              -- 1 = đã xác minh ảnh HD WebP hợp lệ
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (product_id) REFERENCES products(id)
);

CREATE INDEX IF NOT EXISTS idx_product_images_product ON product_images(product_id, sort_order ASC);
CREATE INDEX IF NOT EXISTS idx_product_images_verified ON product_images(product_id, verified);

-- ============================================================================
-- 2. sync_queue: sản phẩm mới quét từ wolka-centrum.eu chờ admin duyệt vào D1 products
-- ============================================================================
CREATE TABLE IF NOT EXISTS sync_queue (
  id TEXT PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL,
  name_pl TEXT NOT NULL,
  pack_size INTEGER NOT NULL CHECK (pack_size >= 1),
  badge TEXT NOT NULL DEFAULT '',
  stock TEXT NOT NULL DEFAULT 'Dostępny',
  image_url TEXT NOT NULL DEFAULT '',               -- ảnh chính (overview)
  image_urls_json TEXT NOT NULL DEFAULT '[]',       -- JSON array các ảnh HD WebP
  description TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'wolka-centrum.eu',
  status TEXT NOT NULL DEFAULT 'pending',           -- pending | approved | rejected
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sync_queue_status ON sync_queue(status);
CREATE INDEX IF NOT EXISTS idx_sync_queue_sku ON sync_queue(sku);

-- ============================================================================
-- 3. post_history: bản chính trên D1 (mirror post-history.json), dùng để khóa trùng SKU/danh mục 5 ngày
-- ============================================================================
CREATE TABLE IF NOT EXISTS post_history (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,                               -- YYYY-MM-DD (Warsaw local time)
  sku TEXT,
  name_pl TEXT NOT NULL,
  category TEXT NOT NULL,
  pack_size TEXT,
  badge TEXT,
  hook_type TEXT,                                   -- A | B | C | D | E
  hook_text TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT',             -- DRAFT | READY_MANUAL | PUBLISHED | FAILED
  fb_post_id TEXT,
  fb_post_url TEXT,
  posted_at INTEGER,
  image_file TEXT,
  caption_pl TEXT,
  first_comment_pl TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_post_history_date ON post_history(date);
CREATE INDEX IF NOT EXISTS idx_post_history_sku ON post_history(sku);
CREATE INDEX IF NOT EXISTS idx_post_history_status ON post_history(status);

-- ============================================================================
-- 4. daily_proposals: bản chính trên D1 (mirror daily-proposals.json), tab Bestseller Hot Hit đọc từ đây
-- ============================================================================
CREATE TABLE IF NOT EXISTS daily_proposals (
  id TEXT PRIMARY KEY,
  sku TEXT NOT NULL,
  name_pl TEXT NOT NULL,
  category TEXT NOT NULL,
  pack_size TEXT,
  badge TEXT NOT NULL,
  trend_score INTEGER NOT NULL,
  hook_type TEXT NOT NULL,
  hook_pl TEXT NOT NULL,
  caption_pl TEXT NOT NULL,
  first_comment_pl TEXT NOT NULL,
  images_json TEXT NOT NULL DEFAULT '[]',
  suggested_slot_cet TEXT NOT NULL,
  seo_score INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'PROPOSED',          -- PROPOSED | APPROVED | PUBLISHED | REJECTED
  fb_post_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_daily_proposals_status ON daily_proposals(status);
CREATE INDEX IF NOT EXISTS idx_daily_proposals_sku ON daily_proposals(sku);

-- ============================================================================
-- 5. api_config: FB Page Access Token + cấu hình API (lưu trong D1, không để trong .env)
-- admin_fb_config đã tồn tại từ trước; api_config là bảng chung cho các API key khác
-- ============================================================================
CREATE TABLE IF NOT EXISTS api_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  fb_page_id TEXT NOT NULL DEFAULT '1487853314410075',
  fb_page_token TEXT NOT NULL DEFAULT '',
  fb_page_name TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO api_config (id, fb_page_id, fb_page_name, updated_at)
VALUES (1, '1487853314410075', '', 0);
