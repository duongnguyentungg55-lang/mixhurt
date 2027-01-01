CREATE INDEX IF NOT EXISTS idx_products_published_created_updated
  ON products (is_published, created_at DESC, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_products_published_category_created
  ON products (is_published, category, created_at DESC, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_products_published_updated
  ON products (is_published, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_products_is_archived
  ON products (is_archived);

CREATE INDEX IF NOT EXISTS idx_products_sort_created
  ON products (sort_order ASC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_m1_stalls_open_hours
  ON m1_whitelist_stalls (open_hours ASC, stall_code ASC);

CREATE INDEX IF NOT EXISTS idx_m1_deposit_updated
  ON m1_deposit_ledger (updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_m2_multipack_created
  ON m2_multipack_skus (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_m2_reference_presets_sort
  ON m2_reference_presets (sort_order ASC);

CREATE INDEX IF NOT EXISTS idx_sync_queue_status_created
  ON sync_queue (status, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_daily_proposals_status_score_created
  ON daily_proposals (status, trend_score DESC, created_at ASC);
