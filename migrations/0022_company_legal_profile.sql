-- migrations/0022_company_legal_profile.sql
-- Admin-only legal entity registry profile stored in D1 (never committed with real NIP/REGON/KRS values in git).
-- Public storefront NAP (ul. Nadrzeczna 16, 05-552 Wólka Kosowska) and product prices remain completely unchanged.

CREATE TABLE IF NOT EXISTS company_legal_profile (
  id TEXT PRIMARY KEY,
  legal_name TEXT NOT NULL DEFAULT '',
  krs TEXT NOT NULL DEFAULT '',
  nip TEXT NOT NULL DEFAULT '',
  regon TEXT NOT NULL DEFAULT '',
  registered_address TEXT NOT NULL DEFAULT '',
  legal_form TEXT NOT NULL DEFAULT '',
  registration_date TEXT NOT NULL DEFAULT '',
  org_size TEXT NOT NULL DEFAULT '',
  share_capital TEXT NOT NULL DEFAULT '',
  vat_status TEXT NOT NULL DEFAULT 'unknown',
  vat_refusal_date TEXT NOT NULL DEFAULT '',
  vat_refusal_basis TEXT NOT NULL DEFAULT '',
  vat_refusal_note TEXT NOT NULL DEFAULT '',
  source_doc TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL DEFAULT 'admin',
  updated_at INTEGER NOT NULL
);
