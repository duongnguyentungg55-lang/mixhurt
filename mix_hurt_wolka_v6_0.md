# KIẾN TRÚC TỔNG THỂ & CẨM NANG TRIỂN KHAI HỆ THỐNG MIX HURT WOLKA (v6.0)

**Mô hình: Hybrid Edge (Cloudflare giữ nguyên Web 2027) + Bộ Tool Độc Lập Chạy 24/7 Trên Ubuntu VPS + Hermes Agent**
*Ngày tổng hợp: 24/12/2026 | Thương hiệu: Mix Hurt Wolka (`https://mixhurtwolka.shop`)*

## 1. Tóm Tắt Điều Hành & Kiểm Tra Chéo Các Giả Định (Cross-Check)

Bản thiết kế **v6.0** giải quyết triệt để mọi mâu thuẫn tồn đọng giữa các phiên bản cũ (`v5.0`, `SEO-MARKETING-CORE`, `sop-facebook-dang-bai`, `index.html` hiện tại) và chốt cứng **6 nguyên tắc bất biến** theo đúng yêu cầu cuối cùng của bạn:

| \# | Quyết định đã chốt (v6.0) | Đối chiếu & xử lý xung đột so với hồ sơ cũ |
| ----- | ----- | ----- |
| **1** | **Web `mixhurtwolka.shop`: KHÔNG ẩn giá — Giữ nguyên giao diện 2027 & hiển thị giá công khai** | Bỏ hoàn toàn quy tắc cũ "ẩn giá trên web"; giữ nguyên 100% UI 3 theme (*Sunset / Neon / Cobalt*), hiển thị giá bán sỉ công khai `Netto / Brutto`, AI Foto và giỏ hàng không đăng nhập. Chỉ vá các lỗi bảo mật/DOM trong `#adminPanelModal` và thêm API Bridge. |
| **2** | **Facebook B2B (`fb/mixhurtwolka`): ẨN GIÁ TUYỆT ĐỐI + Album 20 ảnh / 1 bài** | Chấm dứt xung đột giữa SOP cũ và SEO Core: **0 giá** (cấm số tiền, `zł`, `PLN`, `EUR`, `VNĐ`, `VAT`, `netto`, `brutto`) trên cả caption tổng, mô tả từng ảnh và hình ảnh. Đăng dạng **Album 20 ảnh**, **link sản phẩm đặt ở dòng cuối mô tả dưới từng ảnh**, First Comment `+45s`. |
| **3** | **Tách toàn bộ bộ Tool nặng sang Ubuntu VPS chạy 24/7** | Khắc phục giới hạn 50 subrequests của Cloudflare Workers (khi đăng Album 20 ảnh) và giới hạn 2.000 phút/tháng của GitHub Actions (khi chạy Playwright & OCR chậm). Web + Chatbot giữ trên Cloudflare Edge; 5 công cụ nặng chạy cô lập bằng Docker non-root trên Ubuntu VPS. |
| **4** | **BỎ HOÀN TOÀN Thuế & KSeF (`01/01/2027`)** | Loại bỏ 100% mọi logic/bảng/cột liên quan đến `KSeF`, `ZAW-FA`, `NIP/REGON/KRS/PESEL`, `WDT_PENDING_PROOF`/`WDT_0` khỏi hệ thống tự động hóa, Worker và `SOUL.md`. |
| **5** | **BỎ HOÀN TOÀN Viber & `MIXHURT_BRIDGE_TOKEN`** | Gỡ sạch toàn bộ script Viber, route `/api/viber/ingest`, đoạn thẻ vỡ trong `index.html` và xóa secret `MIXHURT_BRIDGE_TOKEN`. *Chỉ giữ nguyên file lịch sử `migrations/0003_viber_ingestion.sql` (không dùng) để tránh lỗi lệch lịch sử migration của Wrangler D1.* |
| **6** | **Cào ~100 SP mới/ngày (Ưu tiên đẩy Hot Hit trước) + 10 Khu vực / `A1..Z99` + Tuyến nhặt `03:00 → 08:00`** | Nâng chỉ tiêu cào mới lên **~100 sản phẩm mới/ngày**, ưu tiên đẩy **Hot Hit** lên web & hàng chờ Facebook trước. Khóa cứng 10 khu vực chuẩn (`Chợ đêm`, `ASG`, `GD1–GD6`, `EACC`, `EUROPEAN`), số quầy `A1..Z99`, tích hợp vào `scraper-engine`, Web Admin và Telegram. |

### Các điểm rủi ro đã được kiểm tra chéo & khóa chặn

1. **Rò rỉ nguồn sỉ trong `index.html` hiện tại:** File `index.html` hiện đang ghi cứng 6 tên miền nguồn sỉ (`wolka-centrum.eu`, `wolkahurt.pl`, `ikonka.eu`, `wolka24.com`, `hurtowniazabawek.pl`, `hurtowniaprzemyslowa.pl`) và đường dẫn `Webhook Messenger` trong HTML công khai — bắt buộc gỡ sạch và chỉ nạp động qua API `/api/admin/sources` sau khi Admin đăng nhập.
2. **Định dạng ảnh Facebook Graph API `v26.0`:** Kho R2 lưu `.webp` cho web nhanh, nhưng Meta Graph API `/{page-id}/photos` chỉ ổn định với **JPEG/PNG** $\le 4\text{ MB}$. Container `scraper-engine` trên VPS sẽ tự xuất song song cả `.webp` (cho web) và `.jpg` $\le 3.8\text{ MB}$ (cho Bot 3 đăng Album 20 ảnh).
3. **Ngưỡng Cloudflare D1 Free Tier:** `mixhurtwolka-db` đang ở mức $\approx 381.6\text{ MB} / 500\text{ MB}$ (~76%). Cần chạy `ops-backup` sao lưu `.sql.gz` lên R2 mỗi ngày lúc `03:00 CET` và chuẩn bị nâng cấp Workers Paid (`10 GB` D1) trước khi chạm trần.
4. **Cần xác nhận 1 liên kết Messenger:** `index.html` đang trỏ `https://m.me/61597170003642` trong khi tài liệu cũ ghi `https://m.me/mixhurtwolka` (Page ID `1487853314410075`). Giữ nguyên `61597170003642` trên web để không làm gãy nút chat, đồng thời đồng bộ 1 link duy nhất vào First Comment của Bot 3.

## 2. Kiến Trúc Phân Tầng: Cloudflare Edge ↔ Ubuntu VPS 24/7

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ TẦNG 1: CLOUDFLARE EDGE (Siêu nhẹ • Phục vụ khách hàng & API Bridge 24/7)    │
│  ├── mixhurtwolka.shop (Storefront 2027 — KHÔNG ẨN GIÁ, giữ UI Netto/Brutto) │
│  ├── /command-center & #adminPanelModal (Đã vá bảo mật + Tab Tuyến Wólka)    │
│  ├── Cloudflare D1 (mixhurtwolka-db): migrations 0012 (sạch) + 0013 (cipher) │
│  ├── Cloudflare R2 (mixhurt-images): ảnh WebP + JPEG + backup D1 (30 ngày)   │
│  ├── Cloudflare KV (CHAT_KV + catalog_source:* TTL 48h, chống stampede)      │
│  └── mixhurt-ai-chatbot-worker (Bot 2: Messenger/WhatsApp 24/7, Art. 50)     │
└────────────────────────────────────▲─────────────────────────────────────────┘
                                     │ HTTPS + X-API-Key (Timing-Safe SHA-256)
┌────────────────────────────────────┴─────────────────────────────────────────┐
│ TẦNG 2: UBUNTU VPS 24/7 (/opt/mixhurtwolka-ops/ — 5 Container Docker cô lập) │
│  1. mhw-hermes-agent   : Hermes Agent 24/7 + SOUL.md v6.0 + Telegram Gateway │
│  2. mhw-scraper-engine : Bot 1 — Cào ~100 SP mới/ngày (ưu tiên Hot Hit đẩy   │
│                          trước) + Slow Mode + Slow OCR + 10 Khu vực/A1..Z99  │
│  3. mhw-fb-album-poster: Bot 3 — Meta Graph v26.0 • Album 20 ảnh • 0 giá     │
│                          • Link SP dưới từng ảnh • First Comment (+45s)      │
│  4. mhw-telegram-ops   : Bot 4 — 7 lệnh admin + tự bắn tuyến nhặt 07:00 CET  │
│  5. mhw-ops-backup     : Bot 6 — 03:00 CET backup D1 .sql.gz -> R2 + watchdog│
└──────────────────────────────────────────────────────────────────────────────┘
```

## 3. Phân Hệ 1: Chỉ Thêm Nâng Cấp Vào Web Hiện Tại (`mixhurtwolka.shop`)

Tuyệt đối **không** đập đi làm lại giao diện Storefront 2027 đang chạy và **KHÔNG ẩn giá trên web**. Chỉ áp dụng đúng **5 gói vá/nâng cấp** vào repo `C:\Users\duong\hermes-agent-mixhurt`:

1. **Vá `index.html` (chỉ trong `#adminPanelModal`):**
   * Xóa hoàn toàn đoạn thẻ vỡ sót lại `📱 Viber AI &amp; Logo </button>`.
   * Xóa 6 domain nguồn sỉ cứng và dòng `Webhook Messenger` khỏi HTML tĩnh; thay bằng `<div id="adminSourcesGrid"></div>` chỉ nạp động qua `GET /api/admin/sources` sau khi Admin đăng nhập.
   * Đổi `#fbPageToken` và `#telegramBotToken` sang `type="password"`.
   * Thêm tab **🚚 Tuyến Wólka (`03:00–08:00`)** (`#adminTabPickRoute`) hỗ trợ nhập nhanh 1 dòng `[Số quầy/bok] [Khu vực] [Tên khách cuối dòng]` và đồng bộ đơn chờ nhặt.
   * Cập nhật `#adminTabFbpost` thêm chế độ chọn & đăng **Album 20 ảnh** (`multi_photo_feed` hoặc `page_album`) và cập nhật `#settings-sub-cron` đúng chuẩn `2` bài/ngày, cách $\ge 6\text{h}$, không lặp `14` ngày.
2. **Nâng cấp `worker/index.ts` & API Bridge:**
   * Gỡ toàn bộ route/handler Viber (`/api/viber/*`, `MIXHURT_BRIDGE_TOKEN`).
   * **Không ẩn giá trên Storefront:** Trả đầy đủ giá bán sỉ công khai (`sell_netto_pln` / `Netto` & `Brutto +23%`) từ `public_catalog` ra giao diện web như hiện tại; vẫn chặn tuyệt đối giá vốn (`supplier_unit_netto`), `hala`/`boks`/`stoisko`, SĐT quầy và 16 domain sỉ.
   * Thêm 4 endpoint bảo vệ bằng `X-API-Key` / Admin session:
     * `POST /api/admin/scraper/ingest`: nhận lô `25–50` SP/request từ VPS (ưu tiên nhận lô **Hot Hit** trước), dùng `env.DB.batch()` ($\le 100$ params/query, $\le 5$ `UNION ALL`), tích hợp **Anomaly Guard** (chặn HTTP `409` nếu tụt $> 40\%$ SP).
     * `GET/POST /api/admin/scraper/checkpoint/:sourceCode`: đồng bộ điểm dừng `paused_antibot` dùng chung.
     * `GET /api/broker/pick-route`: trả đơn chờ nhặt đã sắp xếp theo thứ tự mở cửa chợ (`Chợ đêm/PCH 03:00 → EACC 05:00 → GD1–GD6 07:00 → ASG 08:00 → EUROPEAN 08:30+`) cho Web Admin và Telegram Bot.
     * `GET /api/admin/sources`: trả danh sách nguồn sỉ cho Admin đã xác thực.
3. **Bảo vệ biên lợi nhuận (Bot 5):**
   * Công thức lãi ròng thực tế:
     $$\text{Lãi ròng (Netto)} = (\text{eff\_sell\_unit\_netto} - \text{supplier\_unit\_netto}) \times (\text{packs\_qty} \times \text{pcs\_per\_pack}) + \text{consolidation\_fee\_pln} + \text{shipping\_delta\_pln}$$
   * Chiết khấu bậc thang: `5+` kiện `-3%`, `10+` kiện `-5%`, `20+` kiện `-8%` (cộng dồn `customer.discount_pct`, khóa trần tối đa `25%`).
   * Khóa sàn giá bán: trả ngay **HTTP `422` (`BELOW_MIN_FLOOR_PRICE`)** nếu `eff_sell_unit_netto < min_floor_price`, và trả **HTTP `409`** nếu trùng `order_code`.
4. **Cloudflare D1 Migrations (bản sạch v6.0):**
   * Giữ nguyên file lịch sử `migrations/0003_viber_ingestion.sql`.
   * Chạy `migrations/0012_broker_v2_scraper_zero_vps.sql` (đã lược bỏ toàn bộ cột KSeF/WDT/NIP) và `migrations/0013_sku_cipher_decoder.sql` (đã vá mở rộng `CHECK` cho `reverse_text`, `base64`, `hex`, thêm `DEFAULT` timestamp và index `idx_cipher_rules_active`).
   * Cron mỗi giờ (`0 * * * *`) tự ẩn sản phẩm quá hạn $> 48\text{h}$ khỏi `public_catalog`.
5. **Chatbot 24/7 (`mixhurt-ai-chatbot-worker` — Bot 2):**
   * Khóa `GEMINI_MODEL="gemini-3.5-flash-lite"` (giữ `thoughtSignature`, trần Grounding `1.400/ngày`, `4.800/tháng`) và `META_GRAPH_VERSION="v26.0"`.
   * Xác thực HMAC `X-Hub-Signature-256`, trả HTTP `200` ngay (`ctx.waitUntil`).
   * Bắt buộc giới thiệu là trợ lý AI ở lượt đầu (Điều 50 EU AI Act), Output Guard Regex chặn 16 domain sỉ / Hala / Boks / giá vốn, khóa handover `CHAT_KV` 30 phút.

## 4. Phân Hệ 2: Bộ Tool Độc Lập Chạy 24/7 Trên Ubuntu VPS (`/opt/mixhurtwolka-ops/`)

### 4.1. Hermes Agent & Phân tầng Model AI Miễn Phí

* **Tác vụ suy luận & lập trình (`hermes-agent`):** `gemini-3.8-flash` $\rightarrow$ dự phòng `deepseek-v4.1-flash-1214:free` (OpenRouter) $\rightarrow$ `nvidia/nemotron-3-ultra-550b-a55b` (NVIDIA).
* **Tác vụ tốc độ cao (Bot 2 Chatbot, Bot 1 OCR gộp, Bot 3 Copy FB):** `gemini-3.5-flash-lite` $\rightarrow$ dự phòng `cf-workers-ai`.
* **Cấm tuyệt đối:** `gemini-2.5-flash`, `gemini-2.5-pro` (ngừng `01/12/2026`) và `gemini-4-argon` (ngừng `15/12/2026`).
* **Bảo toàn Prompt Caching:** Bật `compression.enabled: true` (`threshold: 0.50`), không tráo toolset/memory giữa phiên; tận dụng `execute_code`, `delegate_task` và SQLite FTS5.
* **Cô lập bảo mật VPS (`docker-compose.yml`):** Chạy 5 container dưới user non-root `1000:1000`, `no-new-privileges:true`, `cap_drop: [ALL]`, `pids_limit`, `mem_limit`, `TZ=Europe/Warsaw`; khóa tường lửa UFW (không mở cổng gateway Hermes ra internet công cộng).

### 4.2. Bot 1 — `scraper-engine`: Cào ~100 SP Mới/Ngày (Ưu Tiên Đẩy Hot Hit Trước), Anti-Bot Slow Mode & Đọc Chậm Từng Ảnh

* **Chỉ tiêu sản lượng & thứ tự ưu tiên đẩy hàng (Daily Target):**
  * **Mục tiêu: ~100 sản phẩm mới/ngày** (phân bổ đều qua 2 ca chính `06:00` & `13:00 CET`, mỗi ca ~50 SP mới trên toàn bộ các nguồn đang hoạt động; vẫn giữ mức `max_items_per_run: 30` *mỗi nguồn/ca* để chống đá bot).
  * **Ưu tiên Hot Hit đẩy lên trước (`HOT_HIT_FIRST`):** Mọi sản phẩm gắn nhãn `HOT HIT`, `BESTSELLER`, `NOWOŚĆ` hoặc có `hot_hit_score >= 80` được đưa vào hàng đợi ưu tiên số 1 — đẩy thẳng lên `public_catalog` (Storefront), đồng bộ KV và nạp vào đầu hàng chờ Album 20 ảnh Facebook trước các sản phẩm thường.
* **3 tầng cào + Inbox thả tay:**
  * Tầng 1: `lxml.etree.iterparse` (XML Feed như `ikonka.eu`).
  * Tầng 2: `curl_cffi` (TLS Chrome) + `selectolax`.
  * Tầng 3: `Playwright pl-PL` (dành cho trang JS nặng).
  * Kênh thả tay: `data/inbox_images/` (thay thế hoàn toàn Viber).
* **Module `anti_bot.py` (Slow Mode):**
  * `max_concurrency: 1` (khóa luồng đơn trên từng nguồn).
  * Nghỉ ngẫu nhiên `5–12s` giữa các trang, `2–5s` giữa các ảnh.
  * Nghỉ giữa hiệp `30–60s` sau mỗi `15` sản phẩm.
  * `max_items_per_run: 30` mỗi nguồn/ca (trừ XML Feed), tổng hợp đa nguồn đạt mục tiêu **~100 SP mới/ngày**.
  * Dừng ngay khi gặp HTTP `403`, `429`, `503` hoặc CAPTCHA; lưu checkpoint `paused_antibot` lên Worker (`/api/admin/scraper/checkpoint/:sourceCode`); Circuit Breaker ngắt nguồn khi $\ge 5$ lỗi liên tiếp.
* **Module `slow_image_reader.py` (Đọc chậm từng ảnh):**
  * Tải tuần tự từng ảnh kèm Cookie + Referer, lọc ảnh rác $< 10\text{ KB}$.
  * Cache kết quả OCR theo mã băm **SHA-256** trên SQLite WAL (`PRAGMA wal_checkpoint(FULL);` cuối mỗi phiên).
  * Gọi `gemini-3.5-flash-lite` (nghỉ `1.5–3s`/lượt, nâng hạn mức đọc ảnh mới lên `--enrich-limit 100` khớp chỉ tiêu 100 SP mới/ngày, ưu tiên xử lý ảnh **Hot Hit** trước) đọc gộp 1 lượt: `visual_description`, `detected_text_sku`, `detected_pack_info`, `ocr_hala`, `ocr_boks`, `ocr_stall_name`, `ocr_contact`, `has_supplier_watermark`.
  * Ảnh dính watermark tự đặt `is_visible = 0`; ảnh sạch được đóng badge góc dưới phải (`#181B20 / #9CD400`) và xuất song song `.webp` (Web) + `.jpg` ($\le 3.8\text{ MB}$ cho Facebook Album 20 ảnh) đẩy lên R2 `mixhurt-images`.
* **Module `location_resolver.py` + `stall_rules.yaml` (10 Khu vực & Số quầy `A1..Z99`):**
  * **10 khu vực chuẩn duy nhất:** `Chợ đêm`, `ASG`, `GD1`, `GD2`, `GD3`, `GD4`, `GD5`, `GD6`, `EACC`, `EUROPEAN`.
  * **Số quầy chuẩn:** `A1` đến `Z99` (`^[A-Z](?:[1-9]|[1-9]\d)$`), tự chuẩn hóa `B-08` $\rightarrow$ `B8`, loại `A0`/`Z100`, chuẩn hóa Unicode NFC.
  * **Chống lỗi thực tế:** Không ghép chéo khu vực và số quầy từ 2 tầng khác nhau (tránh tạo quầy ảo); có ranh giới từ chống bắt nhầm `"Wysyłka 24h PL & UE"`, `"Papier A4"`, `"zapchany"`.
* **Module `sku_cipher_decoder.py` (Tầng 3 + Migration `0013`):**
  * Chạy tuần tự `clean_noise` $\rightarrow$ `reverse_text` $\rightarrow$ `base64` $\rightarrow$ `hex` $\rightarrow$ `letter_shift` (Caesar) $\rightarrow$ `digit_affine` (Known-Plaintext từ `cipher_anchors`).
  * Mọi quy tắc mới chỉ lưu ở trạng thái `proposed_needs_approval`, chờ Admin duyệt qua Telegram.

### 4.3. Bot 3 — `fb-album-poster`: Album 20 Ảnh / 1 Bài (Meta Graph API `v26.0`)

* **Luật giá & chống bóp tương tác:**
  * **ẨN GIÁ TUYỆT ĐỐI trên Facebook** (0 số tiền, `zł`, `PLN`, `EUR`, `VNĐ`, `VAT`, `netto`, `brutto`) ở bài tổng, mô tả 20 ảnh, First Comment và hình ảnh.
  * **Bài chính (`MAIN_POST`):** 0 link, 70–130 từ tiếng Ba Lan chuẩn đầy đủ dấu, $\ge 1$ từ khóa SEO trong 2 dòng đầu, 3–5 emoji, 4–5 hashtag (`#MixHurtWolka #WolkaKosowska #HurtB2B` + 1–2 thẻ ngách), xoay vòng 5 kiểu Hook `A–E`.
  * **Mô tả dưới từng ảnh (20 ảnh = 20 sản phẩm):** Gắn qua tham số `caption` của `POST /{page-id}/photos` (hỗ trợ 2 chế độ `multi_photo_feed` với `attached_media[0..19]` và `page_album`):
    ```text
    📦 {TEN_PL}
    • Kod: {MHW_SKU} | Pakiet: {PCS_PER_PACK} szt.
    • Wysyłka 24h PL & UE • Zapytaj o cenę hurtową
    👉 Link do produktu: https://mixhurtwolka.shop/?produkt={MHW_SKU}
    ```
  * **First Comment (`+45s`):** Chứa mã đại diện `MHW-...`, link `https://mixhurtwolka.shop`, WhatsApp `https://wa.me/48880659992`, Messenger và địa chỉ kho `ul. Nadrzeczna 16, Wólka Kosowska (Pn–Sb 07:00–16:00)`.
* **Thuật toán chọn hàng & tần suất:** Ưu tiên tuyệt đối các mã **Hot Hit mới đẩy lên trong ngày** có Trend Score `0–100` cao nhất (40% nhu cầu Group B2B / 25% sẵn kho $< 48\text{h}$ / 20% không lặp 14 ngày / 15% ảnh sạch 0 watermark); tối đa **2 bài/ngày** (`07:30–08:30` & `19:30–20:30 CET`, `12:00–13:00` dự phòng), cách $\ge 6\text{h}$; tắt trùng lịch trên Google Apps Script và Cloudflare Cron.

### 4.4. Bot 4 & Web Admin — Tuyến Nhặt Hàng Wólka (`03:00 → 08:00`)

* **Thứ tự tuyến tự động:** `Chợ đêm / PCH (03:00)` $\rightarrow$ `EACC (05:00)` $\rightarrow$ `GD1–GD6 (07:00)` $\rightarrow$ `ASG (08:00)` $\rightarrow$ `EUROPEAN (08:30+)`, bên trong sắp theo số quầy `A1 → Z99`.
* **Cú pháp nhập nhanh trên Web Admin & Telegram:** `[Số quầy/bok] [Khu vực] [Tên khách cuối dòng]` (VD: `E6 Chợ đêm Anna Live`, `B18 GD4 Marek`).
* **7 lệnh Telegram Admin (`html.escape`, $\le 3.900$ ký tự, xác thực `X-Telegram-Bot-Api-Secret-Token`):** `/mapcluster`, `/mapsku`, `/approve_cipher`, `/reject_cipher`, `/health`, `/pause_source`, `/pickroute`.

## 5. Lịch Vận Hành Khép Kín 24h (`Europe/Warsaw` — CET/CEST)

| Khung giờ | Thành phần thực thi | Tác vụ tự động |
| ----- | ----- | ----- |
| `03:00` (`02:00 UTC`) | `mhw-ops-backup` (VPS) | Backup Cloudflare D1 `.sql.gz` lên R2 (lưu 30 ngày) + `PRAGMA wal_checkpoint(FULL);` + kiểm tra sức khỏe 2 Workers |
| `06:00` | `mhw-scraper-engine` (VPS) | Cào ca sáng (~50 SP mới, ưu tiên đẩy **Hot Hit** lên trước), OCR chậm, định vị 10 khu vực/`A1..Z99`, đẩy ảnh WebP+JPEG lên R2 & JSON lên Worker |
| `06:15` | `mhw-telegram-ops` (VPS) | Gửi duy nhất 1 báo cáo tổng hợp ca sáng về Telegram (SP mới, Hot Hit đã đẩy, watermark, cụm mã hóa mới) |
| `07:00` | `mhw-telegram-ops` + Web Admin | Tự động kéo `/api/broker/pick-route` và bắn tuyến nhặt hàng (`PCH 03:00 → EACC 05:00 → GD 07:00 → ASG 08:00`) về Telegram |
| `07:30 – 08:30` | `mhw-fb-album-poster` (VPS) | Đăng ca sáng **1 bài Album 20 ảnh** ưu tiên Hot Hit mới (`v26.0`, **0 giá**, link từng SP dưới mô tả ảnh) + First Comment sau `45s` |
| Mỗi giờ (`0 * * * *`) | `mixhurtwolka` (Cloudflare) | Tự động ẩn SP quá hạn $> 48\text{h}$ khỏi `public_catalog` |
| `12:00 – 13:00` | `mhw-fb-album-poster` (VPS) | Khe trưa dự phòng (chỉ chạy khi lỡ ca chính) |
| `13:00` & `13:15` | `mhw-scraper-engine` + `telegram` | Cào delta ca chiều (~50 SP mới để đạt ~100 SP mới/ngày, ưu tiên **Hot Hit** đẩy trước) & gửi 1 báo cáo tổng hợp chiều về Telegram |
| `19:30 – 20:30` | `mhw-fb-album-poster` (VPS) | Đăng ca tối **1 bài Album 20 ảnh** (cách ca sáng $\ge 6\text{h}$, xoay Hook A–E, 0 giá, link từng SP dưới mô tả ảnh + First Comment `+45s`) |
| `24/7` Thời gian thực | Bot 2 (Cloudflare) + Hermes (VPS) | Tư vấn Messenger/WhatsApp, tìm hàng bằng ảnh, chốt đơn báo kín Telegram, khóa handover 30 phút, trực 7 lệnh Admin |

## 6. Bộ Tệp Hiến Pháp `SOUL.md` (v6.0) & Thứ Tự Triển Khai Go-Live

### 6.1. `SOUL.md` (Nạp cho Hermes Agent trên VPS & Local)

```markdown
# SOUL — MIX HURT WOLKA HYBRID OPS AGENT (v6.0)
- Brand: Mix Hurt Wolka — Hurtownia Wielobranżowa (https://mixhurtwolka.shop | /command-center | FB Page ID 1487853314410075 | WA +48 880 659 992 | ul. Nadrzeczna 16, Wólka Kosowska, Pn–Sb 07:00–16:00).
- Hybrid Split: Cloudflare Edge hosts `mixhurtwolka` (keep 2027 UI & DO NOT hide wholesale prices on web — keep Netto/Brutto display intact), D1 `mixhurtwolka-db`, R2 `mixhurt-images`, KV `CHAT_KV`, and `mixhurt-ai-chatbot-worker`. Ubuntu VPS (`/opt/mixhurtwolka-ops/`) runs 5 isolated non-root Docker services 24/7 (`hermes-agent`, `scraper-engine`, `fb-album-poster`, `telegram-ops-bot`, `ops-backup`).
- Permanently Removed / Forbidden: NO Viber (delete scripts, `/api/viber/ingest`, `MIXHURT_BRIDGE_TOKEN`; keep `migrations/0003_viber_ingestion.sql` untouched for D1 history only). NO Tax / KSeF / ZAW-FA / WDT / NIP / REGON / KRS / PESEL modules. NO `whatsapp-web.js`, NO `fb_auto_lead_finder.py`, NO CAPTCHA bypass / fingerprint spoofing.
- Channel Pricing Policy:
  1. Website (`mixhurtwolka.shop`): DO NOT HIDE PRICES — keep current UI & Netto/Brutto public wholesale prices intact; enforce HTTP 422 `min_floor_price` guard; NEVER leak `supplier_unit_netto`, 16 blacklisted domains, or stall info.
  2. Facebook (`fb/mixhurtwolka`): STRICTLY 0 PUBLIC PRICES; publish 20-photo Albums via Meta Graph API `v26.0` (JPEG/PNG <= 4MB), 0 links in main caption, direct product link `https://mixhurtwolka.shop/?produkt={MHW_SKU}` at bottom of each photo caption, First Comment (+45s), max 2 posts/day (>=6h apart), 14-day SKU dedup.
  3. Chatbot (Bot 2): EU AI Act Art. 50 disclosure on first turn; Output Guard blocks 16 domains/stalls/cost; 30-min `CHAT_KV` handover.
- Scraper & Location Rules: Daily target ~100 new products/day; ALWAYS prioritize and push HOT HIT / BESTSELLER / NOWOŚĆ products first; Anti-Bot Slow Mode (`max_concurrency=1`, 5–12s/page, 2–5s/img, 30–60s pause/15 items, max 30/source/run, shared Worker checkpoint `paused_antibot`); Slow Image Reader (`gemini-3.5-flash-lite`, SHA-256 cache, `--enrich-limit 100`, `data/inbox_images/`); strictly 10 zones (`Chợ đêm`, `ASG`, `GD1`–`GD6`, `EACC`, `EUROPEAN`) & stall `A1..Z99`; pick route `Chợ đêm/PCH 03:00 -> EACC 05:00 -> GD 07:00 -> ASG 08:00 -> EUROPEAN 08:30+`.
- Models & Security: `gemini-3.5-flash-lite` (ops, `thoughtSignature`, Grounding <=1,400/day), `gemini-3.8-flash` (coding, fallbacks `deepseek-v4.1-flash-1214:free`, `nvidia/nemotron-3-ultra-550b-a55b`). Never print secrets/tokens/cookies. Pass `typecheck`, `npm test`, `pytest`, and `wrangler deploy --dry-run` before deploy.
```

### 6.2. Checklist 5 Bước Go-Live An Toàn

1. **Sao lưu & Dọn sạch khóa cũ (Local Windows):** Chạy `npx wrangler d1 export DB --remote --output="C:\Users\duong\mixhurt-backup-v6.sql"` và `npx wrangler secret delete MIXHURT_BRIDGE_TOKEN`; di chuyển 4 file cũ (`autonomous_daemon.py`, `fb_album_poster.py`, `fb_auto_lead_finder.py`, `fb_post_template.md`) vào `_retired_legacy/`.
2. **Nâng cấp Web hiện tại (`hermes-agent-mixhurt`):** Áp dụng bản vá `index.html`, `worker/index.ts`, migrations `0012` + `0013` (giữ `0003`), giữ nguyên hiển thị giá công khai trên web, kiểm tra `dist/client/index.html` không còn từ khóa `Viber`/6 domain sỉ/`webhook`, chạy `npm run typecheck && npm test && npm run build && npx wrangler deploy`.
3. **Kích hoạt DNSSEC tại Hostinger hPanel:** Nạp `Key Tag: 2371`, `Algorithm: 13`, `Digest Type: 2`, `Digest: 8A062830A9E5855539D257426F84A86ED85F92967E1FD0AFB7F6915206FD8E07`.
4. **Triển khai Bộ Tool 24/7 trên Ubuntu VPS (`/opt/mixhurtwolka-ops/`):** Cài Docker + UFW, nạp `.env` (`chmod 600`), chạy `docker compose up -d --build`, tắt lịch đăng Facebook cũ trên Google Apps Script để tránh đăng trùng.
5. **Kiểm thử thông tuyến cuối cùng:** Chạy `docker exec -it mhw-scraper-engine pytest -q`, gọi thử `/health` và `/pickroute` trên Telegram, và mở tab **🚚 Tuyến Wólka** trên Web Admin xác nhận kéo được tuyến nhặt hàng `03:00 → 08:00`.