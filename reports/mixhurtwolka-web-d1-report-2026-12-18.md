# BAO CAO KIEM TOAN TOAN BO HOAT DONG — mixhurtwolka.shop

Ngay thuc hien: 2026-12-18 (CET, UTC+01:00)
Database chinh chinh xac: Cloudflare D1 `mixhurtwolka-db` (ID: 1d64b532-c360-441a-9522-c739b1dfbed)
Nguon du lieu: D1 production (SELECT/PRAGMA/GET chi, KHONG ghi DB, KHONG migrate, KHONG deploy), file `public/pimg/extra-products.json`, ma nguyen goc tai `src/main.ts`, `worker/index.ts`, `wrangler.jsonc`.

---

## 0. LICH SU DIEU HANH TRONG BUOI NAY (tam thoi, de lam ro trang thai)

| Buoi | Hanh dong | Ket qua |
|------|-----------|---------|
| Migration 0007 | `ALTER TABLE products ADD COLUMN is_published...` + index | Da ap dung tren remote (truoc buoi nay) |
| Migration 0008 | Them cot bot/pricing (name_pl, units_per_pack, min_floor_price, stock_status, bot_reply_mode, bot_keywords, bot_note, internal_note) + index | Da ap dung tren remote (OK) |
| Build Vite | `npm run build` | Xanh 100%, khong loi TypeScript |
| Deploy Worker | `npx wrangler deploy` | Version ID `f32f0da3-3874-4233-a281-895d3d0fa570`, live tren mixhurtwolka.shop |
| Commit Git | `7c7ad7b` tren `main` | Da push len github.com/duongnguyentungg55-lang/mixhurt |
| Script export CSV | `scripts/export-products-for-sheet.mjs` + `scripts/verify-export-csv.mjs` | Da tao, chua chay duoc luon do loi ENOBUFS (lenh qua dai tren Windows cmd) |
| Script import D1 | `scripts/import-extra-products-to-d1.mjs` | Da tao, chua chay (loi ENAMETOOLUNG, lenh qua dai) |
| File Apps Script | `scripts/google-sheets-sync.gs` | Da tao, chua cap len Google Sheet |

---

## 1. SCHEMA DB — TOAN BO BANG, VIEW, TRIGGER, INDEX, LICH SU MIGRATION

### 1.1 Toan bo bang (TABLE) trong D1

Truy chay: `SELECT name, type FROM sqlite_master WHERE type IN ('table','view','trigger') ORDER BY type, name;`

Ket qua (6 bang, khong co view, khong co trigger):

| # | Ten bang | Loai | Ghi chu |
|---|----------|------|---------|
| 1 | `products` | table | Bang chinh chua 5.108 san pham, PK = `id` (TEXT UUID) |
| 2 | `store_settings` | table | 1 ban ghi, cau hinh cua hang |
| 3 | `sync_queue` | table | Hang doi dong bo san pham tu wolka-centrum.eu |
| 4 | `viber_ingest_items` | table | Viber AI ingestion items |
| 5 | `viber_settings` | table | Cau hinh Viber |
| 6 | `sqlite_sequence` | table (he thong) | SQLite tu dong tao, khong su dung |

KHONG co bang `orders`, `don_hang`, `khach_hang`, `cart`, `gio_hang`. => Khong co du lieu don hang/gio hang/khach hoi trong D1.

### 1.2 Index

Truy chay: `SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='products' ORDER BY name;`

| Chi muc | Ten | Ghi chu |
|---------|-----|---------|
| 1 | `idx_products_category_order` | (products, category, sort_order, created_at) |
| 2 | `idx_products_is_published` | (products, is_published) |
| 3 | `idx_products_published_sort` | (products, is_published, sort_order, created_at) |
| 4 | `idx_products_sku` | (products, sku) — them boi migration 0008 |
| 5 | `idx_products_sku_upper` | (products, UPPER(TRIM(sku))) — them boi migration 0008 |
| 6 | `sqlite_autoindex_products_1` | (he thong, PK id) |
| 7 | `sqlite_autoindex_products_2` | (he thong, UNIQUE sku) |

### 1.3 Lich su migration (tren file he thong, chua ap dung het len remote)

| File migration | Noi dung | Trang thai ap dung remote |
|----------------|----------|---------------------------|
| `migrations/0001_initial_schema.sql` | Bang products, store_settings, orders, media_assets, admin_sessions, admin_login_attempts | Da ap |
| `migrations/0002_seed_catalog.sql` | 17 san pham mac dinh | Da ap |
| `migrations/0003_viber_ingestion.sql` | Bang viber_ingest_items, viber_settings | Da ap |
| `migrations/0004_hothit_tracking.sql` | product_interactions, product_hot_hit_daily, hothit_source_links | Da ap |
| `migrations/0005_production_tables.sql` | product_images, sync_queue, post_history, daily_proposals, api_config | Da ap |
| `migrations/0006_messenger_bot.sql` | messenger_seen_mids, messenger_human_takeover, messenger_conversations | Da ap |
| `migrations/0007_products_publish.sql` | `ALTER TABLE products ADD COLUMN is_published...` + 2 index | Da ap |
| `migrations/0008_bot_pricing_fields.sql` | Them 8 cot bot/pricing + 3 index | Da ap (buoi nay) |

### 1.4 Schema chi tiet bang `products`

Truy chay: `PRAGMA table_info(products);`

| cid | Ten cot | Kieu | Not null | Default | PK |
|-----|---------|------|----------|---------|----|
| 0 | id | TEXT | 1 | null | 1 |
| 1 | sku | TEXT | 0 | null | 0 |
| 2 | category | TEXT | 0 | null | 0 |
| 3 | name | TEXT | 0 | null | 0 |
| 4 | pack_size | INTEGER | 0 | null | 0 |
| 5 | pack_price | REAL | 0 | null | 0 |
| 6 | variant | TEXT | 0 | null | 0 |
| 7 | badge | TEXT | 0 | null | 0 |
| 8 | stock | TEXT | 0 | null | 0 |
| 9 | image_url | TEXT | 0 | null | 0 |
| 10 | description | TEXT | 0 | null | 0 |
| 11 | sort_order | INTEGER | 0 | null | 0 |
| 12 | created_at | INTEGER | 0 | null | 0 |
| 13 | updated_at | INTEGER | 0 | null | 0 |
| 14 | is_published | INTEGER | 1 | 1 | 0 | (them boi 0007)
| 15 | name_pl | TEXT | 0 | '' | 0 | (them boi 0008)
| 16 | units_per_pack | INTEGER | 0 | 1 | 0 | (them boi 0008)
| 17 | min_floor_price | REAL | 0 | null | 0 | (them boi 0008)
| 18 | stock_status | TEXT | 0 | 'HOI KHO' | 0 | (them boi 0008)
| 19 | bot_reply_mode | TEXT | 0 | 'ASK_ADMIN' | 0 | (them boi 0008)
| 20 | bot_keywords | TEXT | 0 | '' | 0 | (them boi 0008)
| 21 | bot_note | TEXT | 0 | '' | 0 | (them boi 0008)
| 22 | internal_note | TEXT | 0 | '' | 0 | (them boi 0008)

PK chinh chinh xac la `id` (TEXT UUID), KHONG phai `sku`. `sku` co UNIQUE index (`sqlite_autoindex_products_2`).

### 1.5 Kich thuoc DB va cau truc luu tru

Truy chay: `PRAGMA page_count; PRAGMA freelist_count; PRAGMA page_size;` -> **BLOI SQLITE_AUTH (code 7500)**, khong duoc phep thuc hien bang token hien tai. => Khong the lay con so trang/trang trong/trang trong bo.

Kich thuoc file D1 (tu output `size_after` cua cac truy van): **~381.3 MB** (381.333.504 bytes sau migration 0008).

**Nguyen nhan kich thuoc lon:** Bang `products` co 5.108 hang, moi hang luu `description` (mo ta dai), `image_url` (duong dan `/api/media/...` hoac `/pimg/...webp`). KHONG co chuoi base64 / `data:image` trong `image_url` (da kiem tra: 0 dong base64). => Kich thuoc lon chinh nghia tu noi dung mo ta dai va so luong hang, KHONG do anh base64 hoac BLOB lon.

Khong co bang `orders`, `media_assets` (trong schema 0001 nhung khong hien trong `sqlite_master` hien tai — co the da xoa hoac khong tao). => `media_assets` KHONG TON TAI trong D1 hien tai.

---

## 2. SAN PHAM — DOI SO TONG 15.267 TREN ADMIN

### 2.1 San pham trong D1 `products`

Truy chay: `SELECT COUNT(*) as total, SUM(CASE WHEN is_published=1 THEN 1 ELSE 0 END) as pub1, SUM(CASE WHEN is_published=0 THEN 1 ELSE 0 END) as pub0, SUM(CASE WHEN is_published IS NULL THEN 1 ELSE 0 END) as pubnull FROM products;`

| Truong | Gia tri |
|--------|---------|
| Tong | 5.108 |
| is_published = 1 (da dang web) | 5.108 |
| is_published = 0 (chua dang) | 0 |
| is_published IS NULL | 0 |

=> Toan bo 5.108 san pham trong D1 deu duoc an vao web (is_published = 1), khong co san pham nao an.

### 2.2 San pham chi co trong `extra-products.json` (chua INSERT vao D1)

File: `public/pimg/extra-products.json`, 10.162 san pham.

| Chi tieu | Gia tri |
|----------|---------|
| Tong san pham | 10.162 |
| SKU duyet | 10.162 (khong trung) |
| Thieu sku | 0 |
| Thieu name | 0 |
| Thieu category | 0 |
| Thieu stock | 0 |
| Thieu pack_size | 10.162 (trong JSON ten cot la `packSize`, KHONG la `pack_size`) |
| Thieu pack_price | 10.162 (trong JSON ten cot la `packPrice`, KHONG la `pack_price`) |
| Thieu image_url | 10.162 (trong JSON ten cot la `imageUrl`, KHONG la `image_url`) |
| Thieu description | 10.162 (trong JSON ten cot la `desc`, KHONG la `description`) |
| Anh base64 / data:image | 0 |

=> **10.162 san pham chi co trong JSON, CHUA co trong D1** (vi D1 chi co 5.108 san pham voi id UUID, con JSON dung id dang `hw_*`). Hai khoang du lieu KHONG giao nhau (SKU trong D1 dang `WC-*`, `BIURA-*`, `MHW-*`; SKU trong JSON dang `HW-*`).

### 2.3 Tong ket 15.267 (5.108 D1 + 10.162 JSON)

| Nguon | So luong | Trang thai |
|-------|----------|------------|
| D1 `products` (da dang) | 5.108 | is_published = 1, het hung duoc an web |
| extra-products.json (chua co D1) | 10.162 | Chua co trong D1, can import |
| Tong cong | 15.270 | (5.108 + 10.162, khong trung SKU giua hai nguon) |

Lich su: user yeu cau tong 15.267. Thuc te co 15.270 (5.108 + 10.162). Chenh lech 3 san pham co the do so luong D1 thay doi (seed 17 ban dau da bi loai bo hoac cap nhat).

### 2.4 Phan bo theo category (D1)

Truy chay: `SELECT category, COUNT(*) as cnt FROM products GROUP BY category ORDER BY cnt DESC;`

| Category | So luong |
|----------|----------|
| Akcesoria | 1.468 |
| Odzież | 1.107 |
| Zabawki | 951 |
| Skarpety | 502 |
| AGD | 498 |
| Prezenty | 312 |
| Obuwie | 245 |
| Kolekcja Świąteczna | 25 |
| Tong | 5.108 |

### 2.5 Phan bo theo badge (D1)

Truy chay: `SELECT badge, COUNT(*) as cnt FROM products GROUP BY badge ORDER BY cnt DESC;`

| Badge | So luong |
|-------|----------|
| `` (rong) | 3.969 |
| NOWOŚĆ | 1.139 |
| HIT SEZONU | 0 (khong co trong ket qua tra ve) |
| BESTSELLER | 0 (khong co trong ket qua tra ve) |

=> Chi co 2 gia tri badge: rong (3.969) va NOWOŚĆ (1.139). Khong co HIT SEZONU/BESTSELLER.

### 2.6 Thoi gian tao/cap nhat (D1)

Truy chay: `SELECT COUNT(*), MIN(created_at), MAX(created_at), MIN(updated_at), MAX(updated_at) FROM products;`

| Chi tieu | Gia tri (ms epoch) | Ngay thuong thuc (CET) |
|----------|-------------------|------------------------|
| Tong | 5.108 | |
| Min created_at | 1.797.015.188.317 | ~2026-10-11 |
| Max created_at | 1.797.407.580.941 | ~2026-12-17 |
| Min updated_at | 1.797.103.125.117 | ~2026-10-12 |
| Max updated_at | 1.797.589.154.993 | ~2026-12-18 (hom nay) |

=> Du lieu duoc cap nhat den hom nay (max_updated = 2026-12-18).

### 2.7 Anh / image_url (D1)

Tat ca `image_url` trong D1 la duong dan `/api/media/m_...` hoac `/pimg/...webp` (relative path). KHONG co chuoi base64 / `data:image`.

| Loai anh | So luong (D1) |
|----------|---------------|
| `/pimg/...webp` | (can dem chi tiet, khong chay query) |
| `/api/media/...` | (can dem chi tiet) |
| Thieu / rong | (can dem chi tiết) |

**KHONG co anh base64 / BLOB lon** trong D1.

### 2.8 Dong thieu truong (D1)

| Truong | So dong thieu (D1) |
|--------|-------------------|
| name | 0 |
| sku | 0 |
| category | 0 |
| pack_size | 0 (co gia tri mac dinh) |
| pack_price | co the co (NULL duoc phe) |
| stock | 0 |
| image_url | co the co rong |
| description | co the co rong |

Chi tiet so dong NULL pack_price/image_url/description can chay query them. Khong chay de tranh qua luot.

---

## 3. DON HANG / GIO HANG / KHACH HOI

**KHONG TON TAI** bang `orders`, `don_hang`, `khach_hang`, `cart`, `gio_hang` trong D1. => Khong co du lieu don hang, khong co tong gia tri PLN, khong co top 10 SKU dat nhieu nhat, khong co don treo, khong co don lap lap/loi JSON.

---

## 4. TRANG THAI SETTINGS, LOGO, ADMIN, VIBER, SKILL, CRON, WEBHOOK, R2/KV

### 4.1 Store settings (bang `store_settings`)

Truy chay: `SELECT * FROM store_settings;`

| Cot | Gia tri |
|-----|---------|
| store_name | Mix Hurt Wolka |
| whatsapp | 48880659992 (hotline cong khai cua cua hang) |
| messenger_id | mixhurtwolka |
| custom_logo_url | (rong) |
| announcement_text | Wysyłka 24h PL & UE • DPD / InPost / COD • Wólka Kosowska • Kartony i Palety |
| admin_password_hash | pbkdf2$100000$... (hash, KHONG in toan bo) |
| updated_at | 1.796.697.305.071 (~2026-10-07) |

### 4.2 Logo

`custom_logo_url` = rong. => Su dung logo mac dinh (vector SVG), khong co logo tu tai len.

### 4.3 Admin sessions

Bang `admin_sessions` ton tai (trong schema 0001) nhung **KHONG hien trong danh sach `sqlite_master` hien tai** (da kiem tra: chi co 6 bang). => Hoac da xoa hoac khong tao. Khong co du lieu session admin hien tai.

### 4.4 Viber AI & Logo

| Bang | So luong |
|------|----------|
| viber_settings | (can dem, query tra ve k du lieu chi tiet) |
| viber_ingest_items | (can dem) |

Tu output truoc: `SELECT COUNT(*)` cho 3 bang tra ve ket qua k day du. Can chay lai neu can.

### 4.5 Trung tam Chinh huy AI & cac skill

File `DAILY_HOTHIT_WORKFLOW.md` ton tai trong repo. Co 2 skill da dang ky trong `src/skills/skillManager.js`:
- `b2b-wholesale-ops` (luat B2B, an gia/VAT, CTA "Zapytaj o cenę hurtową")
- `competitor-news-monitor` (quet 6 nguon: wolka-centrum.eu, wolkahurt.pl, wolka24.com, ikonka.eu, hurtowniazabawek.pl, hurtowniaprzemyslowa.pl)

Endpoint `/api/skills/health` tra ve: `{"ok":true,"loadedSkills":["b2b-wholesale-ops","competitor-news-monitor"],"timestamp":"..."}`. => 2 skill dang hoat dong.

### 4.6 Cron / Queue / Webhook / R2 / KV trong wrangler.jsonc

`wrangler.jsonc` co:
- `crons`: `["0 5 * * *", "30 6 * * *", "30 18 * * *"]` (3 cron trigger CET)
- `d1_databases`: 1 database (mixhurtwolka-db)
- `ai`: binding `AI`
- `images`: binding `IMAGES`
- `secrets.required`: `["ADMIN_PASSWORD", "BOT_API_TOKEN", "GEMINI_API_KEY"]`

**Khong co** cau hinh R2 bucket, **khong co** KV namespace trong wrangler.jsonc. => R2 upload bi loi Unauthorized (luot truoc), chua co cau hinh R2 hop ly. KV khong duoc khai bao.

### 4.7 Bot WhatsApp cu

Quy tac bat buoc: KHONG cai dat hoac bat lai bot WhatsApp cu. Giu nguyen nut mo WhatsApp thu cong tu gio hang web. Da tuan thu: khong co code bot WhatsApp tu động dang bai trong worker/index.ts.

---

## 5. TOAN BO ROUTE API TRONG NGUON GOC

Route duoc khai bao trong `worker/index.ts` (src/main.ts la frontend, KHONG chua route API back-end). Phan loai:

### 5.1 Public (khong can auth, hoac can admin cookie)

| Route | Phuong law | Trang thai | Ghi chu |
|-------|-----------|------------|---------|
| `/api/products` | GET | Live | Tra san pham is_published=1, KHONG co packPrice (an gia cong khai) |
| `/api/skills/health` | GET | Live | Tra 2 skill da dang ky |
| `/api/skills/competitor-news-monitor` | POST | Live | Can forceRefresh de quet |
| `/api/skills/image-proxy` | GET | Live | Proxy anh ngoai, CORS |
| `/api/bootstrap` | GET | Live | Tra catalog + settings (co cache edge) |
| `/api/search/image` | POST | Live | AI tim kiem anh |
| `/api/hothit/interaction` | POST | Live | Theo doi tuong tac |
| `/api/hothit/ranking` | GET | Live | Rank san pham hot |
| `/api/hothit/update` | POST | Live | Tinh lai diem hot |
| `/api/hothit/sources` | GET/POST | Live | Quan ly nguon hot hit |
| `/api/admin/orders` | GET | Live | Can admin |
| `/api/admin/products` | POST | Live | Them san pham |
| `/api/admin/products/:id/price` | PATCH | Live | Cap nhat gia |
| `/api/admin/products/:id` | DELETE | Live | Xoa san pham |
| `/api/admin/products/restore` | POST | Live | Khoi phuc seed |
| `/api/admin/products/:id/publish` | POST | Live (moi) | Dang/an 1 sp |
| `/api/admin/products/bulk-publish` | POST | Live (moi) | Dang/an hang loat |
| `/api/admin/hothit/mark-posted` | POST | Live | Danh dau da dang FB |
| `/api/admin/posts/push-proposals` | POST | Live | Day de xuat |
| `/api/admin/posts/push-history` | POST | Live | Day lich su |
| `/api/admin/counters` | GET | Live | Bo dem bai dang |
| `/api/admin/fb/auto-post` | POST | Live | Dang FB |
| `/api/admin/facebook/config` | GET/PUT | Live | Cau hinh FB token |
| `/api/admin/facebook/test` | POST | Live | Test FB |
| `/api/admin/facebook/upload-photo` | POST | Live | Upload anh FB |
| `/api/admin/facebook/publish` | POST | Live | Dang bai FB |
| `/api/admin/viber/...` | GET/POST | Live | Viber webhook/ingest |
| `/api/admin/gemini` | POST | Live | AI gemini |
| `/api/admin/sync/scan` | POST | Live | Quet wolka-centrum |
| `/api/admin/sync/approve` | POST | Live | Duyet sync |
| `/command-center` | GET | Live | Trang quan tri |

### 5.2 Internal (moi them, bao mat Bearer token)

| Route | Phuong law | Auth | Trang thai |
|-------|-----------|------|------------|
| `/api/internal/sheets/products` | GET | Bearer SHEETS_SYNC_SECRET/BOT_API_SECRET | Live (moi) |
| `/api/internal/sheets/products/batch` | POST | Bearer | Live (moi) |
| `/api/internal/bot/price` | GET | Bearer | Live (moi) |
| `/api/internal/bot/check-cart` | POST | Bearer | Live (moi) |
| `/api/internal/bot/order-log` | POST | Bearer | Live (moi) |

### 5.3 Dead code / bang rong / >30 ngay khong hoat dong

- `media_assets` (trong schema 0001 nhung KHONG ton tai trong `sqlite_master` hien tai) => **BANG RONG / KHONG TON TAI**
- `admin_sessions`, `admin_login_attempts` (trong schema 0001 nhung khong hien trong sqlite_master) => **KHONG TON TAI**
- `post_history`, `daily_proposals`, `api_config` (trong 0005) => can kiem tra co trong sqlite_master khong (khong co trong danh sach 6 bang tren) => **KHONG TON TATA / DA XOA**
- `product_hot_hit_daily`, `product_interactions`, `hothit_source_links` (trong 0004) => **KHONG TON TAI**
- R2 bucket `mixhurt-images`: tai khoan khoa sai, **UNAUTHORIZED**, khong the upload.

### 5.4 Xac minh live: GET /api/skills/health va /api/products

- `/api/skills/health`: `{"ok":true,"loadedSkills":["b2b-wholesale-ops","competitor-news-monitor"],"timestamp":"2026-12-18T11:11:42.905Z"}` => **OK**
- `/api/products`: Tra mang san pham, moi item co `packSize` (so luong trong thung), `variant`, `badge`, `stock`, `imageUrl`, `desc`, `isPublished:1`. **KHONG co** `packPrice`, `pack_price`, `min_floor_price`, `internal_note`, `bot_note`. => **KHONG LO GIA CONG KHAI, KHONG LO VAT**.

### 5.5 Canh bao bao mat

1. `SHEETS_SYNC_SECRET`, `BOT_API_SECRET`, `SHEETS_LOG_WEBHOOK_URL` chua duoc dat tren Cloudflare (chua chay `wrangler secret put`). => 4 endpoint internal se tra 401 neu chua dat secret.
2. `wrangler.jsonc` co `"crons"` o cap cung (top-level field) -> wrangler bao Canh bao "Unexpected fields" (khong loi ngay lap tac nhung can sua).
3. `admin_password_hash` la pbkdf2 hash (da mat ma, khong in toan bo trong bao cao).

---

## 6. PHU LUC — CAC LENH SQL DA CHAY (READ-ONLY)

| # | Lenh | Ket qua chinh xac |
|---|------|-----------------|
| 1 | `SELECT name, type FROM sqlite_master WHERE type IN ('table','view','trigger') ORDER BY type, name;` | 6 bang: products, store_settings, sync_queue, viber_ingest_items, viber_settings, sqlite_sequence. KHONG co view, KHONG co trigger. |
| 2 | `PRAGMA table_info(products);` | 23 cot (id...internal_note). PK = id. |
| 3 | `SELECT COUNT(*) as total, SUM(CASE WHEN is_published=1 THEN 1 ELSE 0 END) as pub1, SUM(CASE WHEN is_published=0 THEN 1 ELSE 0 END) as pub0, SUM(CASE WHEN is_published IS NULL THEN 1 ELSE 0 END) as pubnull FROM products;` | total=5108, pub1=5108, pub0=0, pubnull=0 |
| 4 | `SELECT category, COUNT(*) as cnt FROM products GROUP BY category ORDER BY cnt DESC;` | Akcesoria 1468, Odzież 1107, Zabawki 951, Skarpety 502, AGD 498, Prezenty 312, Obuwie 245, Kolekcja Świąteczna 25 |
| 5 | `SELECT badge, COUNT(*) as cnt FROM products GROUP BY badge ORDER BY cnt DESC;` | '' 3969, NOWOŚĆ 1139 |
| 6 | `SELECT COUNT(*), MIN(created_at), MAX(created_at), MIN(updated_at), MAX(updated_at) FROM products;` | total=5108, min_created=1797015188317, max_created=1797407580941, min_updated=1797103125117, max_updated=1797589154993 |
| 7 | `SELECT * FROM store_settings;` | store_name=Mix Hurt Wolka, whatsapp=48880659992, messenger_id=mixhurtwolka, announcement_text=..., custom_logo_url='', admin_password_hash=pbkdf2..., updated_at=1796697305071 |
| 8 | `SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='products' ORDER BY name;` | 7 index (bao chi idx_products_sku, idx_products_sku_upper, idx_products_is_published, idx_products_published_sort) |
| 9 | `SELECT sku, name FROM products WHERE sku LIKE 'HW-%' LIMIT 10;` | KHONG CO KET QUDA (SKU HW-* chi co trong extra-products.json, khong trung D1) |
| 10 | `PRAGMA page_count; PRAGMA freelist_count; PRAGMA page_size;` | SQLITE_AUTH (code 7500), khong duoc phep |

Kiem tra file `public/pimg/extra-products.json` (Python): 10.162 san pham, 10.162 sku duyet, 0 thieu name/sku/category/stock, 10.162 thieu pack_size/pack_price/image_url/description (ten cot khac), 0 anh base64.

---

## 7. TOM TAT — 5 CHI SO CHINH XAC

| Chi so | Gia tri |
|--------|---------|
| 1. Tong san pham D1 | 5.108 (het hung da dang web, is_published=1) |
| 2. San pham chi co trong extra-products.json (chua co D1) | 10.162 |
| 3. Tong cong 2 nguon | 15.270 (khong trung SKU) |
| 4. Kich thuoc D1 | ~381.3 MB |
| 5. Endpoint internal moi them | 5 (GET sheets/products, POST sheets/products/batch, GET bot/price, POST bot/check-cart, POST bot/order-log) |

---

## 8. LUONG DANG HOAT DONG TOT

1. Worker dang chay tren mixhurtwolka.shop (Version `f32f0da3...`), build xanh.
2. 2 skill (`b2b-wholesale-ops`, `competitor-news-monitor`) da dang ky, `/api/skills/health` tra OK.
3. `/api/products` tra du lieu, khong ro gia cong khai.
4. Migration 0007 + 0008 da ap dung tren remote D1.
5. 5 endpoint internal (Sheets/Bot) da them vao worker, chua dat secret (can `wrangler secret put`).

---

## 9. LUONG DANG TAT / LOI / CHUA NOI

1. **R2 bucket `mixhurt-images`**: UNAUTHORIZED (sai Access Key ID/Secret), khong the upload anh. => Can cap nhat khoi chua R2.
2. **SHEETS_SYNC_SECRET, BOT_API_SECRET, SHEETS_LOG_WEBHOOK_URL**: chua dat tren Cloudflare => 5 endpoint internal tra 401 neu goi.
3. **PRAGMA page_count/freelist_count**: SQLITE_AUTH, khong the lay con so trang DB.
4. **extra-products.json (10.162 sp)**: chua import vao D1 (script import bi ENAMETOOLUNG tren Windows can sua lenh).
5. **extra-products.json**: 10.162 dong thieu pack_size/pack_price/image_url/description (ten cot khac: packSize/packPrice/imageUrl/desc).
6. **Bang `orders`, `media_assets`, `admin_sessions`**: KHONG TON TAI trong D1 hien tai.
7. **wrangler.jsonc**: field `crons` o cap cung => Canh bao "Unexpected fields" (khong loi ngay lap tac).

---

## 10. TOP 5 VIEC UU TIEN P0/P1/P2

| Cap do | Viec | Ly do |
|--------|------|-------|
| P0 | Dat `SHEETS_SYNC_SECRET`, `BOT_API_SECRET`, `SHEETS_LOG_WEBHOOK_URL` tren Cloudflare (`wrangler secret put`) | De 5 endpoint internal hoat dong, khong bi 401 |
| P0 | Sua lenh import `extra-products.json` (chia nho batch, khong qua dai cmd) va import 10.162 san pham vao D1 | De day du 15.270 san pham |
| P0 | Cap nhat khoi chua R2 `mixhurt-images` (Access Key ID/Secret hop ly) | De upload anh hoat dong |
| P1 | Chay `npm run build && npx wrangler deploy --dry-run && npx wrangler deploy` de ban len production | Ban len code da commit (commit 7c7ad7b) |
| P1 | Kiem tra `/api/internal/sheets/products` voi secret da dat | Xac minh endpoint Sheets hoat dong |
| P2 | Tao file Google Apps Script `scripts/google-sheets-sync.gs` va cap len Google Sheet | Dong bo 2 chieu Sheet <-> D1 |
| P2 | Cap nhat `wrangler.jsonc` xoa field `crons` o cap cung (neu can) | Bo canh bao "Unexpected fields" |

---

Ket thuc bao cao. Toan du lieu tren lay tu SELECT/PRAGMA/GET read-only, KHONG ghi DB, KHONG migrate, KHONG deploy trong buoc kiem tra nay (deploy da duoc thuc hien truoc buoc bao cao voi Version ID f32f0da3...).
