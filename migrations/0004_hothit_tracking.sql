-- Hot Hit / Bestseller daily tracking schema
-- Tracks user & admin interactions to compute a daily "hot score" per product.
-- Also stores the daily "already posted to FB" flag to avoid duplicate posts.

CREATE TABLE IF NOT EXISTS product_interactions (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  action TEXT NOT NULL,                 -- 'view' | 'add_to_cart' | 'fb_post_prepare' | 'new_product_source'
  source TEXT NOT NULL DEFAULT '',      -- 'shop', 'viber', 'admin_link', 'wolka_centrum', etc.
  meta_json TEXT NOT NULL DEFAULT '{}', -- extra context (e.g. referrer link, user agent snippet)
  created_at INTEGER NOT NULL,
  FOREIGN KEY (product_id) REFERENCES products(id)
);

CREATE INDEX IF NOT EXISTS idx_interactions_product_created
  ON product_interactions (product_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_interactions_action_created
  ON product_interactions (action, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_interactions_created
  ON product_interactions (created_at DESC);

-- Daily hot-hit status per product: whether already posted to FB today, plus computed score snapshot.
CREATE TABLE IF NOT EXISTS product_hot_hit_daily (
  product_id TEXT NOT NULL,
  date_key TEXT NOT NULL,               -- YYYY-MM-DD (Warsaw local time)
  posted_to_fb INTEGER NOT NULL DEFAULT 0,  -- 0 = chưa đăng, 1 = đã đăng bài hôm nay
  score_24h REAL NOT NULL DEFAULT 0,    -- hot score computed over last 24h
  score_7d REAL NOT NULL DEFAULT 0,     -- hot score computed over last 7 days
  rank_position INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (product_id, date_key)
);

CREATE INDEX IF NOT EXISTS idx_hothit_daily_date_score
  ON product_hot_hit_daily (date_key, score_7d DESC, score_24h DESC);

CREATE INDEX IF NOT EXISTS idx_hothit_daily_product
  ON product_hot_hit_daily (product_id, date_key);

-- Manual hot-hit source links supplied by admin (trending links from users, etc.)
CREATE TABLE IF NOT EXISTS hothit_source_links (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  source_type TEXT NOT NULL DEFAULT 'manual', -- 'manual' | 'wolka_centrum' | 'shop_interaction'
  notes TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_hothit_links_created
  ON hothit_source_links (created_at DESC);
