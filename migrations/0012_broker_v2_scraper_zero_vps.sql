-- Migration 0012: Broker V2 Scraper Engine & Zero-VPS Infrastructure (D1)
-- v6.0 Clean Edition: Decoupled from KSeF/Tax/Accounting/NIP.

-- 1. suppliers: tracked wholesale sources
CREATE TABLE IF NOT EXISTS suppliers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  domain TEXT NOT NULL UNIQUE,
  contact_phone TEXT,
  stall_name TEXT, -- quầy/bok
  hala TEXT,
  booth TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 2. supplier_offers: internal offers before publishing to public_catalog
CREATE TABLE IF NOT EXISTS supplier_offers (
  id TEXT PRIMARY KEY,
  supplier_id TEXT NOT NULL,
  supplier_sku TEXT NOT NULL,
  source_url TEXT NOT NULL,
  category TEXT NOT NULL,
  name_pl TEXT NOT NULL,
  pack_size INTEGER NOT NULL,
  pack_price REAL NOT NULL,
  image_urls_json TEXT NOT NULL DEFAULT '[]',
  description TEXT,
  stock_status TEXT DEFAULT 'Dostępny',
  is_archived INTEGER DEFAULT 0,
  scraped_at INTEGER NOT NULL,
  FOREIGN KEY (supplier_id) REFERENCES suppliers(id)
);

CREATE INDEX IF NOT EXISTS idx_supplier_offers_sku ON supplier_offers(supplier_sku);
CREATE INDEX IF NOT EXISTS idx_supplier_offers_supplier ON supplier_offers(supplier_id);

-- 3. public_catalog: governance columns on products table
ALTER TABLE products ADD COLUMN is_archived INTEGER DEFAULT 0;
ALTER TABLE products ADD COLUMN expires_at INTEGER;
ALTER TABLE products ADD COLUMN hot_score INTEGER DEFAULT 0;
ALTER TABLE products ADD COLUMN is_daily_hot INTEGER DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_products_retention ON products(expires_at, is_archived);
CREATE INDEX IF NOT EXISTS idx_products_hothit ON products(is_daily_hot, hot_score DESC);

-- 4. scraper_runs: audit log for bot activity
CREATE TABLE IF NOT EXISTS scraper_runs (
  id TEXT PRIMARY KEY,
  source_domain TEXT NOT NULL,
  status TEXT NOT NULL, -- 'started', 'completed', 'failed'
  items_scraped INTEGER DEFAULT 0,
  items_new INTEGER DEFAULT 0,
  error_message TEXT,
  started_at INTEGER NOT NULL,
  completed_at INTEGER
);

-- 5. scraper_checkpoints: delta sync markers
CREATE TABLE IF NOT EXISTS scraper_checkpoints (
  domain TEXT PRIMARY KEY,
  last_sku TEXT,
  last_page INTEGER DEFAULT 1,
  paused_antibot INTEGER DEFAULT 0,
  updated_at INTEGER NOT NULL
);

-- 6. leads: B2B CRM (RODO/GDPR compliant)
CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  company_name TEXT,
  city TEXT,
  interest_category TEXT,
  rodo_accepted INTEGER NOT NULL, -- 1 = yes
  status TEXT DEFAULT 'new', -- 'new', 'contacted', 'qualified', 'junk'
  created_at INTEGER NOT NULL
);

-- 7. marketing_packs: Daily Marketing Kit entries
CREATE TABLE IF NOT EXISTS marketing_packs (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL, -- YYYY-MM-DD
  title TEXT NOT NULL,
  description TEXT,
  image_urls_json TEXT NOT NULL, -- high res selection
  items_json TEXT NOT NULL, -- SKU list
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_marketing_packs_date ON marketing_packs(date);

-- 8. fb_delayed_comments: Two-phase Facebook posting (+45s comment)
CREATE TABLE IF NOT EXISTS fb_delayed_comments (
  id TEXT PRIMARY KEY,
  fb_post_id TEXT NOT NULL,
  comment_text TEXT NOT NULL,
  scheduled_at INTEGER NOT NULL,
  status TEXT DEFAULT 'pending', -- 'pending', 'posted', 'failed'
  posted_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS idx_fb_delayed_comments_sched ON fb_delayed_comments(status, scheduled_at);

-- 9. price_stock_history: 30-day volatility tracking
CREATE TABLE IF NOT EXISTS price_stock_history (
  id TEXT PRIMARY KEY,
  product_id TEXT,
  supplier_offer_id TEXT,
  old_price REAL,
  new_price REAL,
  old_stock TEXT,
  new_stock TEXT,
  recorded_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS idx_price_stock_recorded ON price_stock_history(recorded_at);
