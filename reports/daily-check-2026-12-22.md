# Báo cáo kiểm tra hệ thống MIXHURTWOLKA.SHOP — 22/12/2026 (CET)

- Phạm vi: Chỉ đọc + chạy kiểm tra an toàn (KHÔNG chạy migration phá hủy, KHÔNG xóa đơn hàng cũ, KHÔNG deploy live, KHÔNG đổi số điện thoại).
- Nguồn số liệu: `git`, `gh` CLI, `wrangler d1 list` / `SELECT` read-only trên D1 production (`1d64b532-c360-441a-9522-c7c39b1dfbed`), `curl.exe` / HTTP check live `https://mixhurtwolka.shop`, đọc trực tiếp mã nguồn.

---

## 1. Bảng trạng thái ngày 22/12/2026

| Hạng mục | Trạng thái | Số liệu thực tế / Lý do cụ thể |
| --- | --- | --- |
| Git repo & visibility | OK | `duongnguyentungg55-lang/mixhurt`, nhánh `main`, commit mới nhất `9336742` (`2026-12-22T12:46:17Z`), **PUBLIC** (GitHub Actions miễn phí không giới hạn phút). Có 1 file modified chưa commit: `scripts/multi-source-scraper.mjs`. |
| GitHub Actions CI | OK | 15 lần chạy gần nhất của workflow `CI` đều `success` (~1 phút/lần). |
| GitHub Actions Cron (`ops.yml`) | LỖI / CHƯA ĐỦ | `ops.yml` (`cron: "0 2 * * *"`) chỉ chạy **1 lần duy nhất** ngày `2026-12-20T07:29:45Z` (36s), **KHÔNG chạy ngày 21/12 & 22/12**. Thiếu secret `CLOUDFLARE_API_TOKEN`, `GEMINI_API_KEY`, `FB_PAGE_TOKEN`, `ADMIN_PASSWORD`, `BOT_API_TOKEN`, `BRIDGE_TOKEN` (chỉ có `NVIDIA_API_KEY` + var `CLOUDFLARE_ACCOUNT_ID`). `ops.yml` gọi `scripts/backup-d1-remote.mjs` nhưng file này **không tồn tại** trong `scripts/`. Chưa có job chạy Tool 3 hay dọn retention 60 ngày. |
| Hermes Actions workflow (`hermes-agent.yml`) | LỖI | 3/3 lần chạy thủ công gần nhất ngày 20/12/2026 đều `failure`. |
| Tool 3 Scraper — số lượng thật hôm nay | LỖI | `scripts/multi-source-scraper.mjs` hiện là **CODE MOCK** (`Math.random()`, không fetch web thật, không dedup thật, không ghi D1) và vẫn **khóa trần cũ `maxTotal = 500`/nguồn**. Số thật hôm nay: **0/300 SP MỚI (`Nowość`)**, **0/50 SP HOT (`Bestseller`)**. |
| `scripts/playwright-stealth-scraper.mjs` | CHƯA ĐỦ | Chỉ lấy 10 element đầu trên trang chủ `wukonghurtownia.pl` và lần chạy trước trả `0 raw items` (selector `.product-item, .item, article` không khớp DOM thật), không phân trang, không nhận diện `quầy/bok/hala`, không upsert D1. |
| Kết nối tới các kho sỉ nguồn | OK | Test HTTP thực tế: `wukonghurtownia.pl` → 200 (0.63s), `wolka24.com` → 200 (1.17s), `ikonka.eu` → 301 (0.41s), `wolka-centrum.eu` → 200 (0.51s), `hurtowniawolka.com` → 200 (1.60s). |
| Worker `scheduled()` cron (`worker/index.ts:4702`) | LỖI / CHƯA ĐỦ | Đang chạy cron trong Worker (`0 4,5 * * *`, `30 5,6 * * *`, `30 17,18 * * *`), tải toàn bộ SKU `SELECT sku FROM products` + regex HTML `wolka-centrum.eu/nowosci.html` — `sync_queue` = **0**, `post_history` = **0**, `daily_proposals` = **0** (chưa nạp được dữ liệu). |
| Nhận diện mã `quầy / bok / hala` | CHƯA CÓ | Tìm trong `worker/`, `src/`, `migrations/`, `scripts/` không có cột hoặc parser nào cho `bok / hala / hall_code / booth / stoisko`. |
| D1 dung lượng & base64 ảnh (Free Tier) | LỖI (NGHIÊM TRỌNG) | `mixhurtwolka-db` thực tế = **375,447,552 bytes (~358.05 MB / 500 MB — đã dùng 71.6% trần Free!)**. Bảng `media_assets` có **4,371 dòng chứa 350.00 MB base64 (262.50 MB raw)**. File backup cục bộ `d1_backup_20261219_0101.sql` cũng nặng **361.00 MB** (`media_assets`: 356.35 MB). Dự phóng nếu giữ cách lưu ảnh này sẽ vượt 500 MB rất sớm. |
| D1 số dòng & ảnh sản phẩm | OK / CHƯA ĐỦ | `products` = **2,681 dòng** (2,678 trỏ `/api/media/...`, 3 trỏ `/pimg/...`, 0 trỏ `http%`, 0 `data:%`, 0 quá 60 ngày). `extra-products.json` tĩnh = **9,137 SP** (100% `/pimg/...`). `orders` = 0, `viber_ingest_items` = 1,667, `hot_hit_cache` = 2,215, `fb_post_queue` = 9, `product_images` = 0. |
| D1 migrations & schema | CHƯA ĐỦ | Remote D1 mới apply **8 migrations** (tới `0008_bot_pricing_fields.sql`). Các file `0009`..`0012` chưa apply trên remote (nên `idx_products_sku` trùng vẫn còn). `orders` đã có `idx_orders_created_at` và `idx_orders_status_created`. **CHƯA CÓ** bảng `scrape_runs`, `marketing_packs`, `leads` và **CHƯA CÓ** cột `retention/expires_at/is_archived`, `hot_score/is_daily_hot` trên bảng `products`. |
| Kiểm tra vòng đời 60 ngày (dry-run) | OK (tạm thời) | `SELECT COUNT(*) FROM products WHERE created_at < now - 60d` = **0 SP quá hạn**. Tuy nhiên chưa có script/cron archive 60 ngày tự động. |
| Mẫu ảnh live web (15 URL `/api/media/...`) | OK | **15/15 ảnh trả HTTP 200** (`image/webp`, `Cache-Control: public, max-age=31536000, immutable`, `CF-Cache-Status: HIT`, kích thước mẫu ~153 KB). Tuy nhiên nguồn gốc ảnh đang ăn thẳng vào 350 MB D1 `media_assets` (nguy cơ chạm trần Free Tier). |
| Web live `/` & `/api/health` | OK | `/` → 200 (807 ms, 171,542 B, `CF-Cache-Status: HIT`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, có CSP). `/api/health` → 200 (410 ms). |
| Web live `/sitemap.xml` | OK | 200 (654 ms, 781 B, `Cache-Control: public, max-age=600, s-maxage=3600, stale-while-revalidate=3600`). |
| `/nowosci-dnia` & `/bestsellery` | CHƯA CÓ | Cả 2 đều trả **SPA fallback giống hệt `/` (171,542 B)**, chưa có route/SSR/danh mục riêng cho 2 trang này. |
| `/api/admin/orders?days=1,7,30` | CHƯA ĐỦ | Live trả **401 Unauthorized** (202/194/196 ms, `no-store`) khi không có phiên admin — bảo mật OK. Trong code local `worker/index.ts:1817-1820`: mặc định đang là `limit=1000`, `days=0` (chưa đặt mặc định `7 ngày`), và frontend `src/main.ts:3186` & `public/command-center.html:3662` gọi `/api/admin/orders` không kèm `?days=7`. Chưa deploy bản sửa mới nhất lên live. |
| Ẩn giá công khai & VAT 23% | LỖI (NGHIÊM TRỌNG) | Live `/api/products?limit=2` vẫn trả công khai `packPrice` (`239.94`, `359.94`). `index.html` (dòng 40, 59, 184-188, 249, 287, 302, 795-796), `src/i18n.ts`, `src/main.ts` và `public/command-center.html:3034` vẫn hiển thị **giá Netto/Brutto & `VAT 23%`**. Chưa chuyển sang chế độ chỉ hiển thị CTA hỏi giá WhatsApp/Messenger. |
| Thương hiệu MIXHURTWOLKA & `lindaa23` | CHƯA ĐỦ | **0 kết quả `lindaa23`** cả trong repo lẫn live HTML. Màu `#9CD400` mới chỉ dùng ở `public/command-center.html` (chưa có `#181B20` & `#9CD400` trên storefront `index.html`/`src/styles.css`). |
| Đối chiếu số điện thoại | OK (đã thống nhất 880) | `+48 880 659 992` / `48880659992`: có mặt ở `index.html` (6), `public/command-center.html` (16), `worker/index.ts` (14), `src/main.ts` (8), `src/skills/skillManager.js` (3), `test/api.test.ts` (1), D1 `store_settings.whatsapp` (`48880659992`), live HTML (`True`). `+48 576 154 079`: **0 kết quả** trong repo và live HTML. |
| CRM / Leads RODO & Follow-up Queue | CHƯA CÓ | Chưa có bảng `leads`, chưa có form `Odbierz katalog hurtowy / Zamów próbki` (RODO), chưa có Follow-up Queue 1 click `wa.me` / Messenger. |
| Daily Marketing Kit / Feed / UTM / Analytics | CHƯA CÓ / CẦN CẤU HÌNH NGOÀI | Chưa có bảng `marketing_packs`, chưa có Product Feed CSV/XML, chưa có tracking `utm_*`, chưa có hook `gtag`/`fbq` trên `index.html`. `worker/index.ts:5557` và `scripts/multi-source-scraper.mjs:17` có hook `TELEGRAM_BOT_TOKEN` nhưng chưa cấu hình secret. |

---

## 2. Danh sách điểm CHƯA HOẠT ĐỘNG cần sửa ngay (theo thứ tự ưu tiên)

1. **[P0 — Nghiêm trọng] D1 `media_assets` lưu 350 MB ảnh base64 (71.6% trần Free 500 MB)**
   - File/bảng: D1 `media_assets` (4,371 dòng = 350.00 MB base64), `worker/index.ts:1350` (`/api/media/:id`), `worker/index.ts:2394` (`/api/admin/media`).
   - Nguyên nhân: Ảnh upload/viber lưu thẳng base64 trong D1 thay vì URL nguồn hoặc R2 WebP 80–150 KB. Sẽ vỡ hạn mức D1 Free 500 MB khi tăng số lượng sản phẩm.

2. **[P0 — Nghiêm trọng] Giá công khai (`packPrice`) và `VAT 23%` vẫn lộ trên storefront & mẫu FB**
   - File/dòng/endpoint: `GET /api/products` (`worker/index.ts:1192`), `index.html:40,59,184-188,249,287,302,795-796`, `src/i18n.ts`, `src/main.ts:481-530,1318-1321,1423,2878-2881`, `public/command-center.html:3034`.
   - Nguyên nhân: Giao diện cũ vẫn giữ chế độ Netto/Brutto `+23% VAT` và API `/api/products` trả thẳng `packPrice`; `command-center.html:3034` tạo caption FB kèm giá + `+23% VAT`.

3. **[P0 — Nghiêm trọng] Tool 3 Scraper đang là MOCK và khóa trần `500 SP/nguồn`**
   - File/dòng: `scripts/multi-source-scraper.mjs` (đang sinh dữ liệu giả bằng `Math.random()`, `maxTotal = 500`), `scripts/playwright-stealth-scraper.mjs` (selector generic trả `0` SP trên `wukonghurtownia.pl`).
   - Nguyên nhân: Chưa viết parser thật cho từng kho sỉ (`wukonghurtownia.pl`, `wolka24.com`, `ikonka.eu`, `wolka-centrum.eu`), chưa có delta/incremental upsert, chưa nhận diện `quầy / bok / hala`.

4. **[P1 — Cao] GitHub Actions `ops.yml` không chạy đều, thiếu secrets & thiếu file backup**
   - File: `.github/workflows/ops.yml:149` (gọi `scripts/backup-d1-remote.mjs` không tồn tại), `gh secret list` thiếu `CLOUDFLARE_API_TOKEN`, `GEMINI_API_KEY`, `FB_PAGE_TOKEN`, `ADMIN_PASSWORD`, `BOT_API_TOKEN`, `BRIDGE_TOKEN`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`.
   - Nguyên nhân: `ops.yml` chỉ chạy 1 lần ngày 20/12, chưa có workflow riêng chạy Tool 3 + dọn retention 60 ngày.

5. **[P1 — Cao] D1 remote chậm 4 migrations (`0009`..`0012`) & thiếu schema mục tiêu**
   - Remote D1 dừng ở `0008_bot_pricing_fields.sql`. Thiếu bảng `scrape_runs`, `marketing_packs`, `leads` và cột `expires_at/is_archived`, `hot_score/is_daily_hot`, `hall_code/booth/stoisko`. (Lưu ý: migration `0009` đụng token cũ — chỉ apply sau khi xác nhận đủ Worker Secrets.)

6. **[P2 — Trung bình] `/api/admin/orders` chưa đặt mặc định `7 ngày` và chưa có trang riêng `/nowosci-dnia`, `/bestsellery`**
   - File/dòng: `worker/index.ts:1817-1820` (mặc định `limit=1000`, `days=0`), `src/main.ts:3186`, `public/command-center.html:3662`. `/nowosci-dnia` và `/bestsellery` hiện chỉ trả SPA fallback `index.html`.

7. **[P2 — Trung bình] Thiếu CRM/RODO, Follow-up Queue, Marketing Kit, Feed CSV/XML, UTM/GA4/Pixel**
   - Chưa có module lưu lead chuẩn RODO (`Odbierz katalog hurtowy / Zamów próbki`), hàng đợi follow-up 1 click `wa.me`, Daily Marketing Kit tự động, và hook GA4/Meta Pixel (chờ ID thật).

8. **[P3 — Thấp] Storefront chưa đồng bộ màu thương hiệu `#181B20` / `#9CD400`**
   - File: `index.html`, `src/styles.css` (hiện đang dùng 3 theme Sunset/Neon/Cobalt).

---

## 3. Dự toán dùng Free Tier hiện tại vs mục tiêu

| Tài nguyên | Hiện tại (đo thật) | Hạn mức Free Tier | Đánh giá rủi ro |
| --- | --- | --- | --- |
| D1 Storage | **358.05 MB** (do `media_assets` = 350 MB base64) | 500 MB | 🔴 **CAO (71.6%)** — Phải dừng lưu base64 vào D1 |
| D1 Text nếu tách ảnh | ~2.7 MB / 2,681 SP → dự phóng **~21–30 MB / 21,000 SP** | 500 MB | 🟢 Thấp (~5% trần) |
| GitHub Actions Minutes | Repo **PUBLIC** | Không giới hạn | 🟢 Không rủi ro |
| Workers / Cron | Đang dùng `scheduled()` trong Worker + `extra-products.json` tĩnh | 100k req/ngày, CPU ngắn | 🟡 Trung bình (nên chuyển scrape sang GH Actions) |
| Image Storage | 350 MB trong D1 + 9,137 ảnh tĩnh `/pimg/` trong repo | R2 Free 10 GB (nếu gắn) | 🟡 Nên chuyển sang URL nguồn + nén WebP khi cần |
