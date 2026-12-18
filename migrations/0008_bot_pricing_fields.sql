-- Migration 0008: Them cac cot mo rong cho Bot chot don & sua gia B2B
-- Chi ALTER TABLE ADD COLUMN voi gia tri mac dinh an ton, KHONG xoa du lieu cu.

-- Cột tên tiếng Ba Lan (de hien thi tren Sheet, KHONG hien tren giao dien khach hang)
ALTER TABLE products ADD COLUMN name_pl TEXT DEFAULT '';

-- So luong don vi trong mot thung/paket (tach tu pack_size neu co the)
ALTER TABLE products ADD COLUMN units_per_pack INTEGER DEFAULT 1;

-- Gia san B2B (PLN), KHONG bao ket hien tren giao dien khach hang
ALTER TABLE products ADD COLUMN min_floor_price REAL DEFAULT NULL;

-- Trang thai kho: CÒN HÀNG / SẮP HẾT / HẾT HÀNG / HỎI KHO
ALTER TABLE products ADD COLUMN stock_status TEXT DEFAULT 'HỎI KHO';

-- Che do tra loi cua Bot: AUTO_QUOTE / ASK_ADMIN / HOLD / OUT_OF_STOCK
ALTER TABLE products ADD COLUMN bot_reply_mode TEXT DEFAULT 'ASK_ADMIN';

-- Tu khoa de Bot nhan dang san pham khi khach nhan tin
ALTER TABLE products ADD COLUMN bot_keywords TEXT DEFAULT '';

-- Ghi chu cua Bot (duoc tra ve khi ASK_ADMIN, KHONG chua gia/VAT)
ALTER TABLE products ADD COLUMN bot_note TEXT DEFAULT '';

-- Ghi chu noi bo (chi admin xem, KHONG tra ve khach hang)
ALTER TABLE products ADD COLUMN internal_note TEXT DEFAULT '';

-- Index de tra gia Bot nhanh theo sku
CREATE INDEX IF NOT EXISTS idx_products_sku_upper ON products(UPPER(TRIM(sku)));
CREATE INDEX IF NOT EXISTS idx_products_bot_reply ON products(bot_reply_mode);
CREATE INDEX IF NOT EXISTS idx_products_stock_status ON products(stock_status);
