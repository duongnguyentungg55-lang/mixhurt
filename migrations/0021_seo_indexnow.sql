-- migrations/0021_seo_indexnow.sql
-- SEO & AI Search (GEO) platform state and IndexNow audit logs.
-- Strictly preserves 100% of existing products, pack_price, and descriptions untouched.

CREATE TABLE IF NOT EXISTS seo_indexnow_state (
  id TEXT PRIMARY KEY,
  indexnow_key TEXT NOT NULL,
  last_ping_at INTEGER,
  last_status TEXT NOT NULL DEFAULT 'never',
  last_url_count INTEGER NOT NULL DEFAULT 0,
  total_urls_pinged INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS seo_indexnow_logs (
  id TEXT PRIMARY KEY,
  key_hint TEXT NOT NULL DEFAULT '',
  url_count INTEGER NOT NULL DEFAULT 0,
  endpoints_json TEXT NOT NULL DEFAULT '[]',
  sample_urls_json TEXT NOT NULL DEFAULT '[]',
  http_status INTEGER,
  ok INTEGER NOT NULL DEFAULT 0,
  trigger_source TEXT NOT NULL DEFAULT 'manual',
  error TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_seo_indexnow_logs_created ON seo_indexnow_logs(created_at DESC);

-- Seed a public IndexNow verification key (32 hex chars) idempotently so /[KEY].txt works immediately.
INSERT OR IGNORE INTO seo_indexnow_state (id, indexnow_key, last_ping_at, last_status, last_url_count, total_urls_pinged, updated_at)
VALUES ('default', '8f4c2e91b7a64d30a512c8e90f7b3a41', NULL, 'ready', 0, 0, CAST(strftime('%s','now') AS INTEGER) * 1000);
