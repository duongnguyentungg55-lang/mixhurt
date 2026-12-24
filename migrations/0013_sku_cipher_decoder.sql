-- Migration 0013: SKU Cipher Decoder & Product Clustering (D1)
-- v6.0 Patched Edition: Extended CHECK constraints, timestamps, and audit log.

-- 1. code_clusters: groups identical products from different suppliers
CREATE TABLE IF NOT EXISTS code_clusters (
  cluster_key TEXT PRIMARY KEY, -- standardized slug or hash
  canonical_sku TEXT NOT NULL,
  category TEXT,
  metadata_json TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- 2. cipher_anchors: reference data for decoding
CREATE TABLE IF NOT EXISTS cipher_anchors (
  id TEXT PRIMARY KEY,
  anchor_type TEXT NOT NULL, -- 'color', 'size', 'brand'
  raw_token TEXT NOT NULL,
  decoded_value TEXT NOT NULL,
  language TEXT DEFAULT 'pl',
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- 3. domain_cipher_rules: regex and logic per domain
CREATE TABLE IF NOT EXISTS domain_cipher_rules (
  id TEXT PRIMARY KEY,
  domain TEXT NOT NULL,
  pattern_json TEXT NOT NULL, -- { "regex": "...", "map": {...} }
  cipher_method TEXT DEFAULT 'regex_map' CHECK (cipher_method IN ('regex_map', 'reverse_text', 'base64', 'hex', 'letter_shift', 'digit_affine')),
  status TEXT DEFAULT 'proposed_needs_approval',
  is_active INTEGER DEFAULT 1,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS idx_cipher_rules_active ON domain_cipher_rules(domain, is_active);

-- 4. admin_audit_log: audit logging for administrative actions
CREATE TABLE IF NOT EXISTS admin_audit_log (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  details_json TEXT,
  performed_by TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_action ON admin_audit_log(action, created_at DESC);

-- 5. Extend products and supplier_offers with cipher fields
ALTER TABLE products ADD COLUMN cluster_key TEXT;
ALTER TABLE products ADD COLUMN raw_encoded_tokens TEXT;
ALTER TABLE products ADD COLUMN decoded_candidates_json TEXT;
ALTER TABLE products ADD COLUMN cipher_method TEXT;

ALTER TABLE supplier_offers ADD COLUMN cluster_key TEXT;
ALTER TABLE supplier_offers ADD COLUMN raw_encoded_tokens TEXT;
ALTER TABLE supplier_offers ADD COLUMN decoded_candidates_json TEXT;
ALTER TABLE supplier_offers ADD COLUMN cipher_method TEXT;

CREATE INDEX IF NOT EXISTS idx_products_cluster ON products(cluster_key);
CREATE INDEX IF NOT EXISTS idx_supplier_offers_cluster ON supplier_offers(cluster_key);
