-- Migration 0009: Xóa / làm rỗng giá trị token thô lưu trong D1.
-- LUOT TRUOC CHAY: SAO LUU D1 ra thu muc .backups/ (xem scripts/backup-old-d1.cmd).
-- Sau khi Worker da duoc cap nhat de doc FB_PAGE_TOKEN / VIBER_BOT_TOKEN / BRIDGE_TOKEN
-- tu Worker Secrets (env.*), chay migration nay de xoa van ban thong thu tu D1.
-- NOTE: D1/SQLite khong ho tro ALTER TABLE DROP COLUMN tren cac ban cu. Nen ta DAT LAI
-- gia tri cot ve chuoi placeholder (rong / '__REPLACE_WITH_WRANGLER_SECRET_...__') thay
-- vi xoa cot, de trang bi loi neu mot trong cac bang nay chua duoc tao tren remote.

-- 1) api_config (migration 0005) - cot fb_page_token
-- Chay neu bang ton tai.
UPDATE api_config
SET fb_page_token = '__REPLACE_WITH_WRANGLER_SECRET_FB_PAGE_TOKEN__',
    updated_at = strftime('%s','now') * 1000
WHERE id = 1;

-- 2) admin_fb_config (tao bo boi ensureFbConfigTable trong Worker; them CREATE IF NOT EXISTS de migration sach tren DB moi)
CREATE TABLE IF NOT EXISTS admin_fb_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  page_id TEXT NOT NULL DEFAULT '1487853314410075',
  page_name TEXT NOT NULL DEFAULT '',
  page_token TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);

UPDATE admin_fb_config
SET page_token = '__REPLACE_WITH_WRANGLER_SECRET_FB_PAGE_TOKEN__',
    updated_at = strftime('%s','now') * 1000
WHERE id = 1;

-- 3) viber_settings (migration 0003) - cot viber_bot_token, bridge_token
UPDATE viber_settings
SET viber_bot_token = '__REPLACE_WITH_WRANGLER_SECRET_VIBER_BOT_TOKEN__',
    bridge_token = '__REPLACE_WITH_WRANGLER_SECRET_BRIDGE_TOKEN__',
    updated_at = strftime('%s','now') * 1000
WHERE id = 1;

-- Ghi nho: sau khi chay migration nay, admin phai cap nhat 3 Worker Secret:
--   npx wrangler secret put FB_PAGE_TOKEN
--   npx wrangler secret put VIBER_BOT_TOKEN
--   npx wrangler secret put BRIDGE_TOKEN
-- (xem scripts/migrate-secrets.cmd)
