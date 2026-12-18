-- Migration 0010: Xoa chi muc thua idx_products_sku (da co idx_products_sku_upper bao phim UPPER(TRIM(sku))).
-- Luu y: idx_products_sku_upper duoc tao boi migration 0008 va phai TON TAI truoc khi xoa idx_products_sku.
DROP INDEX IF EXISTS idx_products_sku;
