-- Migration 0018: iOS Warehouse Companion & Direct Apple APNs Outbox (D1)
-- v6.1 Zero-VPS / No-Telegram / Tax-Isolated (0 KSeF/WDT/NIP/REGON/KRS/PESEL).
-- Note: numbered 0018 because 0017_autopilot_control_plane.sql already exists on main.
-- Local only: `npm run db:migrate:local`. Never run --remote without explicit approval.

-- 1. ios_devices: registered iOS warehouse devices (picker / admin) and APNs tokens
CREATE TABLE IF NOT EXISTS ios_devices (
  device_id TEXT PRIMARY KEY,
  device_name TEXT NOT NULL DEFAULT 'iPhone Warehouse',
  role_scope TEXT NOT NULL CHECK (role_scope IN ('picker', 'admin')),
  apns_token TEXT NOT NULL,
  apns_env TEXT NOT NULL DEFAULT 'production' CHECK (apns_env IN ('sandbox', 'production')),
  subscribed_topics TEXT NOT NULL DEFAULT '["NEW_B2B_ORDER","PICK_ROUTE_READY"]',
  is_active INTEGER NOT NULL DEFAULT 1,
  last_seen_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ios_devices_active_role
  ON ios_devices(is_active, role_scope);
CREATE INDEX IF NOT EXISTS idx_ios_devices_token
  ON ios_devices(apns_token);

-- 2. push_outbox: Transactional Outbox for Direct Apple APNs HTTP/2 delivery (Zero-PII)
CREATE TABLE IF NOT EXISTS push_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dedup_key TEXT UNIQUE,
  event_type TEXT NOT NULL,
  target_role TEXT NOT NULL CHECK (target_role IN ('picker', 'admin', 'all')),
  collapse_id TEXT NOT NULL,
  interruption_level TEXT NOT NULL DEFAULT 'active' CHECK (interruption_level IN ('passive', 'active', 'time-sensitive')),
  title_text TEXT NOT NULL,
  body_safe TEXT NOT NULL,
  deep_link TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_retry_at TEXT NOT NULL,
  last_error TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_push_outbox_pending
  ON push_outbox(status, next_retry_at);

-- 3. ios_pick_items: per-line picking progress at Wólka Kosowska stalls (decoupled from orders)
CREATE TABLE IF NOT EXISTS ios_pick_items (
  pick_item_id TEXT PRIMARY KEY,
  order_code TEXT NOT NULL,
  mhw_sku TEXT NOT NULL,
  zone_code TEXT NOT NULL DEFAULT 'GD1',
  stall_code TEXT NOT NULL DEFAULT 'UNKNOWN',
  packs_requested INTEGER NOT NULL DEFAULT 1,
  packs_picked INTEGER NOT NULL DEFAULT 0,
  pcs_per_pack INTEGER NOT NULL DEFAULT 1,
  pick_status TEXT NOT NULL DEFAULT 'pending' CHECK (pick_status IN ('pending', 'picked', 'partial', 'stall_out_of_stock')),
  proof_r2_key TEXT,
  updated_by_role TEXT,
  updated_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ios_pick_items_status_zone
  ON ios_pick_items(pick_status, zone_code, stall_code);
CREATE INDEX IF NOT EXISTS idx_ios_pick_items_order
  ON ios_pick_items(order_code);

-- 4. ios_idempotency_keys: retry-safe deduplication for flaky 4G inside steel halls (Hala GD/ASG/EACC)
CREATE TABLE IF NOT EXISTS ios_idempotency_keys (
  idem_key TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_status INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ios_idem_created
  ON ios_idempotency_keys(created_at);
