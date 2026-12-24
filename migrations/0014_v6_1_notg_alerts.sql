-- Migration 0014: v6.1 Zero-VPS / No-Telegram — Admin Alerts, Audit & public_catalog (D1)
-- Local only: `npm run db:migrate:local`. Never run --remote without explicit approval.

-- 1. admin_alerts: D1 alert outbox replacing Telegram notifications.
--    dedup_key UNIQUE prevents spam; occurrence_count aggregates repeats.
CREATE TABLE IF NOT EXISTS admin_alerts (
  id TEXT PRIMARY KEY,
  dedup_key TEXT NOT NULL UNIQUE,
  severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warn', 'critical')),
  event_type TEXT NOT NULL,
  title TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  occurrence_count INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'ack', 'resolved')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  resolved_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_admin_alerts_status_created
  ON admin_alerts(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_alerts_event
  ON admin_alerts(event_type, created_at DESC);

-- 2. admin_audit_log: full schema. Production does not have the 0013 table
--    (verified: only admin_fb_config/admin_login_attempts/admin_sessions exist),
--    so CREATE TABLE IF NOT EXISTS is used instead of ALTER TABLE.
CREATE TABLE IF NOT EXISTS admin_audit_log (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  details_json TEXT,
  performed_by TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  actor TEXT NOT NULL DEFAULT 'admin',
  target_type TEXT,
  target_id TEXT,
  detail_json TEXT
);

-- 3. fb_delayed_comments: transactional outbox for the +45s First Comment (v26.0).
--    Created with retry columns if absent; if 0012 already created it, this is a no-op.
CREATE TABLE IF NOT EXISTS fb_delayed_comments (
  id TEXT PRIMARY KEY,
  fb_post_id TEXT NOT NULL,
  comment_text TEXT NOT NULL,
  scheduled_at INTEGER NOT NULL,
  status TEXT DEFAULT 'pending',
  posted_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);

CREATE INDEX IF NOT EXISTS idx_fb_delayed_comments_status
  ON fb_delayed_comments(status, scheduled_at);

-- 4. public_catalog: read-only SAFE view for any external/storefront consumer.
--    Exposes only customer-facing fields — no supplier_unit_netto, min_floor_price,
--    stall/booth/hala, raw_encoded_tokens, decoded_candidates_json, or cipher rules.
CREATE VIEW IF NOT EXISTS public_catalog AS
SELECT
  p.id,
  p.sku,
  p.category,
  p.name,
  p.pack_size,
  p.pack_price,
  p.variant,
  p.badge,
  p.stock,
  p.image_url,
  p.description,
  p.sort_order,
  p.is_published,
  p.created_at,
  p.updated_at
FROM products p
WHERE p.is_published = 1;