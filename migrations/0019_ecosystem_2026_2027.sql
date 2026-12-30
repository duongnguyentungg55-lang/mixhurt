-- Migration 0019: Mix Hurt Wolka AI Ecosystem 2026-2027
-- Covers:
--   M1: AI Consolidation (WhatsApp Meta Cloud API multi-lang PL/DE/CZ/UA/VI + 10s audio),
--       Mistral OCR 4.1 receipt ledger reconciliation, CMR 45.95 PLN/kg & Cargo insurance,
--       Furgonetka / Apaczka / InPost (>=5 free pickup) shipment batches.
--   M2: TikTok Shop Polska Multipack SKU builder (1c anchor / 4-6c / 12-24c),
--       40/35/25 category mix, pre-tax unit economics (2% promo vs 5%-9% + 1.02% reserve),
--       Paczkomat C lock (<40x37x63 cm, <24 kg, 312.10 PLN InPost penalty guard).
--   3-Layer Legal Firewall & Channel A/B Segregation:
--       Art. 305 PWP counterfeit/logo/dupe scan, Polish GPSR/CE/EN 71/RoHS table,
--       audit trail, and n8n Community (Hetzner CX23) + Easyitem/Sellasist webhook logs.
--
-- Non-destructive & idempotent (safe on repeated runs; never drops or alters existing data).

CREATE TABLE IF NOT EXISTS m1_whatsapp_orders (
  id TEXT PRIMARY KEY,
  wa_message_id TEXT UNIQUE,
  customer_phone TEXT NOT NULL,
  customer_name TEXT DEFAULT '',
  language TEXT NOT NULL DEFAULT 'pl',
  raw_text TEXT DEFAULT '',
  audio_media_id TEXT DEFAULT '',
  transcript TEXT DEFAULT '',
  parsed_items_json TEXT NOT NULL DEFAULT '[]',
  goods_value_pln REAL NOT NULL DEFAULT 0,
  commission_pln REAL NOT NULL DEFAULT 0,
  packing_fee_pln REAL NOT NULL DEFAULT 60,
  total_quote_pln REAL NOT NULL DEFAULT 0,
  weight_kg REAL NOT NULL DEFAULT 0,
  parcel_count INTEGER NOT NULL DEFAULT 1,
  is_international INTEGER NOT NULL DEFAULT 0,
  cmr_cap_pln REAL NOT NULL DEFAULT 0,
  cargo_insurance_required INTEGER NOT NULL DEFAULT 0,
  cargo_insurance_pln REAL NOT NULL DEFAULT 0,
  carrier TEXT NOT NULL DEFAULT 'inpost',
  inpost_free_pickup INTEGER NOT NULL DEFAULT 0,
  quote_reply_text TEXT DEFAULT '',
  ai_model_used TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'quoted',
  batch_id TEXT,
  n8n_synced_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_m1_wa_orders_created_at
  ON m1_whatsapp_orders(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_m1_wa_orders_status
  ON m1_whatsapp_orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_m1_wa_orders_phone
  ON m1_whatsapp_orders(customer_phone);

CREATE TABLE IF NOT EXISTS m1_ocr_receipts (
  id TEXT PRIMARY KEY,
  source_order_id TEXT,
  supplier_code TEXT DEFAULT '',
  image_key TEXT DEFAULT '',
  ocr_model TEXT NOT NULL DEFAULT 'mistral-ocr-4-1',
  raw_markdown TEXT NOT NULL DEFAULT '',
  blocks_json TEXT NOT NULL DEFAULT '[]',
  confidence_avg REAL,
  extracted_total_pln REAL,
  ledger_expected_pln REAL,
  variance_pln REAL,
  reconcile_status TEXT NOT NULL DEFAULT 'pending_review',
  notes TEXT DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_m1_ocr_receipts_created_at
  ON m1_ocr_receipts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_m1_ocr_receipts_status
  ON m1_ocr_receipts(reconcile_status);

CREATE TABLE IF NOT EXISTS m1_shipment_batches (
  id TEXT PRIMARY KEY,
  carrier TEXT NOT NULL,
  parcel_count INTEGER NOT NULL DEFAULT 0,
  free_pickup_eligible INTEGER NOT NULL DEFAULT 0,
  total_weight_kg REAL NOT NULL DEFAULT 0,
  total_goods_pln REAL NOT NULL DEFAULT 0,
  cargo_insurance_pln REAL NOT NULL DEFAULT 0,
  order_ids_json TEXT NOT NULL DEFAULT '[]',
  pickup_requested_at INTEGER,
  external_ref TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_m1_batches_created_at
  ON m1_shipment_batches(created_at DESC);

CREATE TABLE IF NOT EXISTS product_compliance_gpsr (
  sku TEXT PRIMARY KEY,
  product_id TEXT DEFAULT '',
  category_mix TEXT NOT NULL DEFAULT 'agd_small',
  manufacturer_name TEXT NOT NULL DEFAULT '',
  manufacturer_address TEXT NOT NULL DEFAULT '',
  manufacturer_email TEXT NOT NULL DEFAULT '',
  eu_responsible_person TEXT NOT NULL DEFAULT '',
  ce_marked INTEGER NOT NULL DEFAULT 0,
  en71_certified INTEGER NOT NULL DEFAULT 0,
  rohs_certified INTEGER NOT NULL DEFAULT 0,
  safety_warnings_pl TEXT NOT NULL DEFAULT '',
  vision_scan_status TEXT NOT NULL DEFAULT 'pending',
  vision_blocked_reasons_json TEXT NOT NULL DEFAULT '[]',
  channel_a_allowed INTEGER NOT NULL DEFAULT 0,
  channel_b_allowed INTEGER NOT NULL DEFAULT 1,
  aigc_label_required INTEGER NOT NULL DEFAULT 1,
  live_rules_ack INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gpsr_product_id
  ON product_compliance_gpsr(product_id);
CREATE INDEX IF NOT EXISTS idx_gpsr_channel_a
  ON product_compliance_gpsr(channel_a_allowed, vision_scan_status);

CREATE TABLE IF NOT EXISTS m2_multipack_skus (
  id TEXT PRIMARY KEY,
  parent_product_id TEXT DEFAULT '',
  parent_sku TEXT NOT NULL,
  tier TEXT NOT NULL,
  sku TEXT NOT NULL UNIQUE,
  name_pl TEXT NOT NULL DEFAULT '',
  category_mix TEXT NOT NULL,
  units INTEGER NOT NULL,
  cost_per_unit_pln REAL NOT NULL,
  sale_price_netto_pln REAL NOT NULL,
  packaging_cost_pln REAL NOT NULL DEFAULT 0,
  shipping_cost_pln REAL NOT NULL DEFAULT 0,
  platform_fee_pct REAL NOT NULL,
  payment_reserve_pct REAL NOT NULL DEFAULT 1.02,
  is_promo_2pct INTEGER NOT NULL DEFAULT 0,
  net_profit_pln REAL NOT NULL,
  margin_pct REAL NOT NULL,
  length_cm REAL NOT NULL,
  width_cm REAL NOT NULL,
  height_cm REAL NOT NULL,
  weight_kg REAL NOT NULL,
  paczkomat_c_ok INTEGER NOT NULL,
  inpost_penalty_risk_pln REAL NOT NULL DEFAULT 0,
  compliance_status TEXT NOT NULL DEFAULT 'pending',
  channel_target TEXT NOT NULL DEFAULT 'A_tiktok',
  oms_target TEXT NOT NULL DEFAULT 'easyitem',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_m2_multipack_parent
  ON m2_multipack_skus(parent_sku);
CREATE INDEX IF NOT EXISTS idx_m2_multipack_mix
  ON m2_multipack_skus(category_mix, paczkomat_c_ok);

CREATE TABLE IF NOT EXISTS compliance_audit_events (
  id TEXT PRIMARY KEY,
  layer TEXT NOT NULL,
  channel TEXT NOT NULL,
  sku TEXT DEFAULT '',
  action TEXT NOT NULL,
  reasons_json TEXT NOT NULL DEFAULT '[]',
  model_used TEXT DEFAULT '',
  actor TEXT DEFAULT 'system',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_compliance_audit_created_at
  ON compliance_audit_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_compliance_audit_layer
  ON compliance_audit_events(layer, action);

CREATE TABLE IF NOT EXISTS ecosystem_webhooks_log (
  id TEXT PRIMARY KEY,
  target TEXT NOT NULL,
  event_type TEXT NOT NULL,
  endpoint_url TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  http_status INTEGER,
  ok INTEGER NOT NULL DEFAULT 0,
  error TEXT DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ecosystem_webhooks_created_at
  ON ecosystem_webhooks_log(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ecosystem_webhooks_target
  ON ecosystem_webhooks_log(target, ok);
