-- Migration 0017: Web-driven autopilot control plane + heartbeat + delayed comment outbox
-- Local only: `npm run db:migrate:local`. Never run --remote without explicit confirmation.

-- 1. Freshness marker for the 48h auto-archive rule (invisible to public_catalog
--    because the view below is rebuilt to exclude archived rows).
ALTER TABLE products ADD COLUMN last_synced_at INTEGER;
CREATE INDEX IF NOT EXISTS idx_products_last_synced_active
  ON products(last_synced_at) WHERE is_archived = 0;

-- 2. fb_delayed_comments: explicit due timestamp for the +45s First Comment outbox.
--    Backfill existing rows from scheduled_at so nothing gets stuck.
ALTER TABLE fb_delayed_comments ADD COLUMN publish_after_at INTEGER;
UPDATE fb_delayed_comments SET publish_after_at = scheduled_at WHERE publish_after_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_fb_delayed_comments_due
  ON fb_delayed_comments(status, publish_after_at);

-- 3. Per-source pause/resume for the shop owner (distinct from paused_antibot,
--    which the crawler sets on anti-bot detection).
ALTER TABLE scraper_checkpoints ADD COLUMN paused INTEGER NOT NULL DEFAULT 0;
ALTER TABLE scraper_checkpoints ADD COLUMN pause_reason TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS idx_scraper_checkpoints_paused ON scraper_checkpoints(paused);

-- 4. Master switch for automatic Facebook posting (owned by /command-center).
ALTER TABLE admin_fb_config ADD COLUMN autopilot_enabled INTEGER NOT NULL DEFAULT 1;

-- 5. System heartbeat: one row, written by the hourly cron so the UI can show
--    last-seen, job outcomes and D1 metrics without parsing logs.
CREATE TABLE IF NOT EXISTS system_heartbeat (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  status TEXT NOT NULL DEFAULT 'ok',
  last_seen INTEGER NOT NULL,
  jobs_json TEXT NOT NULL DEFAULT '{}',
  metrics_json TEXT NOT NULL DEFAULT '{}'
);

-- 6. Cipher approval queue: make the pending state easy to query for the UI.
CREATE INDEX IF NOT EXISTS idx_domain_cipher_rules_status
  ON domain_cipher_rules(status, created_at DESC);

-- 7. public_catalog must not expose archived rows (the 48h rule hides products
--    without changing their is_published flag).
DROP VIEW IF EXISTS public_catalog;
CREATE VIEW public_catalog AS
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
WHERE p.is_published = 1 AND p.is_archived = 0;