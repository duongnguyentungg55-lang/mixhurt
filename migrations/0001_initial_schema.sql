-- Initial D1 schema for Mix Hurt Wolka wholesale storefront

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL,
  name TEXT NOT NULL,
  pack_size INTEGER NOT NULL CHECK (pack_size >= 1),
  pack_price REAL NOT NULL CHECK (pack_price > 0),
  variant TEXT NOT NULL DEFAULT '',
  badge TEXT NOT NULL DEFAULT '',
  stock TEXT NOT NULL DEFAULT 'Dostępny',
  image_url TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_products_category_order
  ON products (category, sort_order ASC, created_at DESC);

CREATE TABLE IF NOT EXISTS store_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  store_name TEXT NOT NULL DEFAULT 'Mix Hurt Wolka',
  whatsapp TEXT NOT NULL DEFAULT '48500123456',
  messenger_id TEXT NOT NULL DEFAULT '61597170003642',
  custom_logo_url TEXT NOT NULL DEFAULT '',
  announcement_text TEXT NOT NULL DEFAULT 'Wysyłka 24h PL & UE • DPD / InPost / COD • Wólka Kosowska • Kartony i Palety',
  promo_codes_json TEXT NOT NULL DEFAULT '{"HURT5":5,"SWIETA":10}',
  admin_password_hash TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  order_code TEXT NOT NULL UNIQUE,
  channel TEXT NOT NULL DEFAULT 'whatsapp',
  status TEXT NOT NULL DEFAULT 'Nowe',
  customer_name TEXT NOT NULL DEFAULT '',
  customer_phone TEXT NOT NULL DEFAULT '',
  customer_city TEXT NOT NULL DEFAULT '',
  delivery_method TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  promo_code TEXT,
  total_cartons INTEGER NOT NULL,
  total_pieces INTEGER NOT NULL,
  subtotal_pln REAL NOT NULL,
  volume_discount_pln REAL NOT NULL DEFAULT 0,
  promo_discount_pln REAL NOT NULL DEFAULT 0,
  total_pln REAL NOT NULL,
  items_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_orders_created_at
  ON orders (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_status_created
  ON orders (status, created_at DESC);

CREATE TABLE IF NOT EXISTS media_assets (
  id TEXT PRIMARY KEY,
  content_type TEXT NOT NULL,
  data_base64 TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires
  ON admin_sessions (expires_at);

CREATE TABLE IF NOT EXISTS admin_login_attempts (
  ip_key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL,
  blocked_until INTEGER NOT NULL DEFAULT 0
);
