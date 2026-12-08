-- Viber group ingestion settings and message/product pipeline state

CREATE TABLE IF NOT EXISTS viber_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 1,
  groups_only INTEGER NOT NULL DEFAULT 1,
  allowed_groups TEXT NOT NULL DEFAULT '',
  auto_publish INTEGER NOT NULL DEFAULT 1,
  markup_percent REAL NOT NULL DEFAULT 20,
  price_rounding INTEGER NOT NULL DEFAULT 1,
  default_category TEXT NOT NULL DEFAULT 'Odzież',
  default_pack_size INTEGER NOT NULL DEFAULT 6,
  auto_logo INTEGER NOT NULL DEFAULT 1,
  logo_position TEXT NOT NULL DEFAULT 'bottom-right',
  logo_opacity REAL NOT NULL DEFAULT 0.9,
  logo_scale REAL NOT NULL DEFAULT 0.24,
  viber_bot_token TEXT NOT NULL DEFAULT '',
  bridge_token TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS viber_ingest_items (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL DEFAULT 'bridge',
  chat_type TEXT NOT NULL DEFAULT 'group',
  chat_id TEXT NOT NULL DEFAULT '',
  chat_name TEXT NOT NULL DEFAULT '',
  sender_name TEXT NOT NULL DEFAULT '',
  external_msg_id TEXT NOT NULL DEFAULT '',
  raw_text TEXT NOT NULL DEFAULT '',
  ocr_text TEXT NOT NULL DEFAULT '',
  raw_image_url TEXT NOT NULL DEFAULT '',
  watermarked_image_url TEXT NOT NULL DEFAULT '',
  ai_json TEXT NOT NULL DEFAULT '{}',
  supplier_price REAL,
  final_price REAL,
  markup_percent REAL NOT NULL DEFAULT 20,
  status TEXT NOT NULL DEFAULT 'draft',
  status_reason TEXT NOT NULL DEFAULT '',
  product_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_viber_ingest_created
  ON viber_ingest_items (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_viber_ingest_status
  ON viber_ingest_items (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_viber_ingest_ext_msg
  ON viber_ingest_items (external_msg_id);
