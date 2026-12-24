# MIX HURT WOLKA — BẢN THIẾT KẾ & HỆ ĐIỀU HÀNH VẬN HÀNH A–Z (v6.0 FINAL)

**Phiên bản:** v6.0 — Single-File Master Blueprint  
**Đặc trưng:** Zero-VPS (0đ/tháng) • Tách biệt Thuế/Kế toán • Bảo toàn 100% Giao diện cũ • EU AI Act Art. 50 • Meta Graph v26.0  
**Storefront:** https://mixhurtwolka.shop (www redirect 301 về gốc)  
**Command Center:** https://mixhurtwolka.shop/command-center (`noindex, nofollow`)  
**Mục đích:** Tài liệu chuẩn duy nhất dùng để lưu trữ, đối chiếu kiểm toán, đồng bộ vận hành và nạp trực tiếp cho Hermes Agent điều hành hệ sinh thái 6 Bot tự động B2B tại Wólka Kosowska, Ba Lan.  
**Cam kết an toàn:** Tuyệt đối KHÔNG chứa API key, token, mật khẩu, cookie, session, PESEL hay bí mật sản xuất.

---

## MỤC LỤC

1. [Định danh thương hiệu & Hạ tầng cố định](#1-định-danh-thương-hiệu--hạ-tầng-cố-định)
2. [Hiến pháp thép 10 điều khoản bất biến](#2-hiến-pháp-thép-10-điều-khoản-bất-biến)
3. [Điểm mới & Khác biệt cốt lõi của Bản v6.0](#3-điểm-mới--khác-biệt-cốt-lõi-của-bản-v60)
4. [Kiến trúc 7 tầng Zero-VPS & Tách cứng dữ liệu 2 lớp](#4-kiến-trúc-7-tầng-zero-vps--tách-cứng-dữ-liệu-2-lớp)
5. [Phân vai Model AI & Kênh chạy Hermes Agent](#5-phân-vai-model-ai--kênh-chạy-hermes-agent)
6. [Thực địa Wólka Kosowska, 14 nguồn sỉ & 16 Domain Blacklist](#6-thực-địa-wólka-kosowska-14-nguồn-sỉ--16-domain-blacklist)
7. [Đặc tả kỹ thuật chi tiết 6 Bot tự động (A–Z)](#7-đặc-tả-kỹ-thuật-chi-tiết-6-bot-tự-động-a-z)
8. [Cơ sở dữ liệu D1 (Migrations 0001–0013) & Chính sách Retention 60 ngày](#8-cơ-sở-dữ-liệu-d1-migrations-0001-0013--chính-sách-retention-60-ngày)
9. [SOP Facebook B2B (Meta Graph v26.0, Quy trình 2 pha +45s)](#9-sop-facebook-b2b-meta-graph-v260-quy-trình-2-pha-45s)
10. [Bảo toàn Giao diện Storefront cũ & Định vị B2B](#10-bảo-toàn-giao-diện-storefront-cũ--định-vị-b2b)
11. [Tài chính B2B, Định giá sàn & Tách biệt Thuế/Kế toán](#11-tài-chính-b2b-định-giá-sàn--tách-biệt-thuếkế-toán)
12. [Lịch trình vận hành 24 giờ (CET)](#12-lịch-trình-vận-hành-24-giờ-cet)
13. [Ma trận Secrets & Lệnh Windows CMD chạy ngay](#13-ma-trận-secrets--lệnh-windows-cmd-chạy-ngay)
14. [SOUL.md & Master Prompt cho Hermes CLI](#14-soulmd--master-prompt-cho-hermes-cli)
15. [Checklist Go-Live & Runbook xử lý sự cố](#15-checklist-go-live--runbook-xử-lý-sự-cố)

---

## 1. Định danh thương hiệu & Hạ tầng cố định

| Hạng mục | Giá trị chuẩn v6.0 |
| :--- | :--- |
| **Thương hiệu** | **Mix Hurt Wolka** — Hurtownia Wielobranżowa (Asset-light Multi-Hall B2B Broker Wólka Kosowska) |
| **Địa chỉ kho / quầy** | ul. Nadrzeczna 16, Wólka Kosowska, Ba Lan (Thứ 2 – Thứ 7, 07:00 – 16:00 CET) |
| **Storefront chính** | `https://mixhurtwolka.shop` (Cấu hình tự động chuyển hướng 301 `www` về domain gốc) |
| **Command Center** | `https://mixhurtwolka.shop/command-center` (Đặt thẻ `noindex, nofollow`, bảo vệ bằng mật khẩu admin) |
| **Fanpage & Page ID** | `https://www.facebook.com/mixhurtwolka` • **Page ID:** `1487853314410075` |
| **Hotline & WhatsApp chính** | **`+48 880 659 992`** (`https://wa.me/48880659992`) — Đồng bộ trên FB Page, D1 `store_settings`, Footer |
| **Số điện thoại đối chiếu** | `+48 576 154 079` (Số phụ theo dõi, không tự ý ghi đè khi chưa có xác nhận từ chủ shop) |
| **Messenger B2B** | `https://m.me/mixhurtwolka` |
| **Màu sắc & Nhận diện** | Nền than chì tối sang trọng `#181B20`, điểm nhấn xanh chanh neon `#9CD400`. Logo / Watermark góc: `MIX HURT WOLKA \| mixhurtwolka.shop` |
| **Quy cách đóng gói & Giao vận** | Đóng gói theo `paczki / kartony / palety`, hỗ trợ `Zamów próbki` (gửi mẫu thử). Xuất kho nhanh 24h toàn Ba Lan & EU (DPD COD / InPost / Pallet) |
| **Ngành hàng chủ lực** | `Odzież` (Thời trang nam nữ S–XXL, đồ trẻ em), `Obuwie` (Giày dép), `Skarpety` (Tất vớ), `AGD` (Điện gia dụng tiện ích), `Zabawki` (Đồ chơi), `Prezenty` (Quà tặng lưu niệm), `Sezonowe` (Hàng theo mùa) |
| **Cloudflare Production Target** | **Account ID:** `a291a7113f8ea05e881dc57d3c3496f8`<br>• Worker chính: `mixhurtwolka` (`workers_dev: false`)<br>• Chatbot Worker: `mixhurt-ai-chatbot-worker`<br>• D1 Database: `mixhurtwolka-db` (UUID: `1d64b532-c360-441a-9522-c7c39b1dfbed`)<br>• R2 Storage: `mixhurt-images`<br>• KV Namespace: `CHAT_KV` *(Tuyệt đối không can thiệp account/database cũ `336a...`)* |
| **Kho mã nguồn GitHub** | Repo chính: `duongnguyentungg55-lang/mixhurt` (Public, nhánh `main`)<br>Repo nghiệp vụ ops: `duongnguyentungg55-lang/mixhurt-ops` (Private) |

---

## 2. Hiến pháp thép 10 điều khoản bất biến

1. **Tuyệt đối 0 lộ giá bán buôn / bán lẻ / thuế công khai:**
   Không bao giờ hiển thị số tiền cụ thể (`zł`, `PLN`, `EUR`, `VNĐ`), không ghi thuế `VAT 23%`, `netto`, `brutto` trên storefront công khai, ảnh sản phẩm, bài đăng Facebook, First Comment hay feed XML Merkandi. Nút kêu gọi hành động duy nhất: **"Zapytaj o cenę hurtową"** hoặc **"Zamów próbki"**.
2. **Ẩn danh hóa 100% nguồn hàng sỉ & vị trí quầy:**
   Sản phẩm công khai chỉ mang mã định danh duy nhất của shop dạng `MHW-XXXXX`. Loại bỏ hoàn toàn tên của 16 domain nguồn sỉ, mã SKU nhà cung cấp (`supplier_sku`), URL nguồn (`source_url`), tên quầy/hala/boks/stoisko và số điện thoại chủ quầy khỏi giao diện khách hàng và API public.
3. **Tách cứng vật lý dữ liệu 2 lớp (Two-tier Data Separation):**
   - *Lớp công khai (Public Tier):* Bảng `public_catalog`, Cloudflare KV `catalog_source:*` (TTL 48h), file xuất `exports/products_public.json`.
   - *Lớp nội bộ (Internal Tier):* 10 bảng lõi phục vụ nhặt hàng và đối soát (`suppliers`, `supplier_offers`, `orders`, `customers`, `code_clusters`, `cipher_anchors`, `domain_cipher_rules`, `price_stock_history`, `scraper_runs`, `scraper_checkpoints`).
4. **Cấm tuyệt đối các công cụ rủi ro cao gây khóa tài khoản:**
   - Không dùng robot quét thư mục Viber, không dùng cầu nối Viber desktop token.
   - Không dùng `whatsapp-web.js` hoặc bot tự động nhắn tin spam WhatsApp.
   - Không dùng script tự động cào Facebook Groups trái phép (`fb_auto_lead_finder.py`).
5. **Không bắt buộc khách hàng tạo tài khoản / đăng nhập:**
   Khách sỉ được duyệt toàn bộ danh mục tự do, chọn kiện/thùng và bấm giỏ hàng trượt để đẩy danh sách mã hàng thẳng vào khung chat WhatsApp / Messenger 1-chạm. Chỉ tài khoản quản trị Admin mới cần đăng nhập vào `/command-center`.
6. **Không vượt rào trái phép (Ethical & Stealth Scraping):**
   Không tạo tài khoản giả mạo hàng loạt, không bẻ CAPTCHA trái phép, không xoay residential proxy tốn phí. Tuân thủ chế độ cào chậm (Slow Mode 1 luồng) và tự ngắt ngay lập tức khi gặp phản hồi 403 / 429 / 503.
7. **Tôn trọng bản quyền hình ảnh & Ảnh HD nguyên bản:**
   Giữ nguyên thuộc tính `object-contain` trên toàn bộ giao diện (không xén ảnh, không làm méo tỷ lệ). Tải ảnh gốc lưu R2 trước khi đóng khung/badge nhận diện. Tuyệt đối không dùng AI xóa lem nhem watermark của đối thủ; nếu ảnh bị dính đè watermark dày đặc, hệ thống tự đánh dấu `is_visible = 0`.
8. **Tuân thủ minh bạch AI (EU AI Act Điều 50):**
   Bot trợ lý B2B trên Messenger/WhatsApp bắt buộc thông báo rõ ràng cho khách hàng rằng họ đang trò chuyện với trợ lý ảo AI ngay ở tin nhắn phản hồi đầu tiên.
9. **Chuẩn mực ngôn ngữ song hành:**
   - Nội bộ điều hành và ghi chú kỹ thuật: **Tiếng Việt** ngắn gọn, chính xác, dẫn chứng số liệu thực tế.
   - Nội dung giao tiếp khách hàng Ba Lan: **Tiếng Ba Lan chuẩn văn phong B2B**, đầy đủ dấu ngữ âm (`ą, ć, ę, ł, ń, ó, ś, ź, ż`).
10. **Bảo mật bí mật sản xuất (Zero Secret Leakage):**
    Không bao giờ in, ghi log hay commit API key, token, mật khẩu, cookie, session hay số định danh cá nhân PESEL vào git hay tài liệu. Đọc khóa hoàn toàn qua biến môi trường hoặc Cloudflare Worker Secrets (`env.*`).

---

## 3. Điểm mới & Khác biệt cốt lõi của Bản v6.0

Bản v6.0 được hoàn thiện dựa trên các chỉ đạo thực tế của chủ shop và kết quả kiểm toán kỹ thuật toàn diện tháng 12/2026:

### A. Tách biệt hoàn toàn Thuế & Kế toán (Decoupled Tax & Accounting)
- **Bối cảnh:** v5.0 đưa vào các ràng buộc KSeF FA(3) XML, xác minh Điều 42 Luật VAT WDT, xuất hóa đơn điện tử tự động vào Worker core gây cồng kềnh, dễ lỗi runtime và vượt giới hạn bộ nhớ của Worker Free.
- **Quyết định v6.0:** Theo yêu cầu *"có thể bỏ những gì liên quan đến thuế và kế toán - làm riêng biệt phần mềm sau"*, toàn bộ logic xuất hóa đơn, KSeF và chứng từ thuế được bóc tách hoàn toàn khỏi Worker và D1 của storefront.
- **Thực thi:** Hệ thống chỉ tập trung vào gom đơn, nhặt hàng hộ, kiểm soát giá vốn, tồn kho quầy và chốt đơn qua WhatsApp/Messenger. Dữ liệu đơn hàng sẵn sàng xuất ra định dạng JSON/CSV chuẩn để nạp vào phần mềm kế toán chuyên dụng độc lập khi cần.

### B. Bảo toàn 100% Giao diện Storefront cũ (Preserve Legacy Storefront UI)
- **Bối cảnh:** Đề xuất làm mới giao diện gây lo ngại thay đổi trải nghiệm của tệp khách hàng quen thuộc tại Ba Lan.
- **Quyết định v6.0:** Giữ nguyên 100% giao diện cũ của shop (`index.html`, `src/main.ts`, CSS), giữ phong cách dark glassmorphism sang trọng (`#181B20` và `#9CD400`), bố cục 6 cột cân đối, thanh danh mục trực quan, hiển thị giá theo đơn vị x số lượng đóng gói (`unit × qty pack`).

### C. Khẳng định vững chắc Hiến pháp 100% Zero-VPS Free Tier (0đ/tháng)
- **Tối ưu chi phí:** Không nâng gói Workers Paid $5/tháng. Dung lượng D1 hiện tại ~381.6 MB, vẫn nằm an toàn dưới ngưỡng trần 500 MB của gói Cloudflare Free Tier (dư ~24%).
- **Kiểm soát dung lượng D1:** Tuyệt đối không lưu file ảnh nhị phân hoặc chuỗi base64 trong D1. Áp dụng cơ chế dọn dẹp vòng đời sản phẩm 60 ngày (Retention 60d).
- **Runner GitHub Actions:** Tận dụng tối đa 2.000 phút/tháng miễn phí bằng cách sử dụng runner siêu nhẹ `ubuntu-slim` cho Bot 1 (Scraper Engine) và Bot 6 (Ops Cron).

### D. Chuẩn hóa Meta Graph API v26.0 & Header Xác thực X-API-Key
- Cập nhật toàn bộ các cuộc gọi Facebook Graph API lên phiên bản ổn định `v26.0` (thay thế v21.0 sắp hết hạn).
- Thống nhất header xác thực giữa Scraper Engine và Worker: dùng `X-API-Key` với bí mật `SCRAPER_INGEST_API_KEY` và `BRAIN_API_KEY`.

---

## 4. Kiến trúc 7 tầng Zero-VPS & Tách cứng dữ liệu 2 lớp

```
┌──────────────────────────────────────────────────────────────────────────────────┐
│ TẦNG 1: NGUỒN SỈ WÓLKA KOSOWSKA (14 Nhà cung cấp • Boks / Hala / XML / Web)      │
└────────────────────────────────────────┬─────────────────────────────────────────┘
                                         │ Cào delta (Slow Mode 1 luồng, 5-12s/req)
                                         ▼
┌──────────────────────────────────────────────────────────────────────────────────┐
│ TẦNG 2: BOT 1 — SCRAPER ENGINE (Python 3.12 • GitHub Actions ubuntu-slim)        │
│ • Bóc tách Selector • SKU Cipher Solver • Anonymizer 16 domain • Watermark Badge │
└────────────────────────────┬─────────────────────────────┬───────────────────────┘
                             │ Ảnh WebP / JPG              │ JSON Batch 25-40 SP
                             ▼                             ▼
┌──────────────────────────────────────┐     ┌─────────────────────────────────────┐
│ TẦNG 3: CLOUDFLARE R2                │     │ TẦNG 4: WORKER LÕI (mixhurtwolka)   │
│ (Bucket: mixhurt-images)             │     │ • /api/admin/scraper/ingest         │
│ • Public: MHW-XXXXX-N.webp           │     │ • /orders (Kiểm tra min_floor_price)│
│ • Private: originals/ & backups/     │     │ • Scheduled Cron (0 * * * *)        │
└──────────────────────────────────────┘     │ • Feed /feeds/merkandi.xml (0 giá)  │
                                             └──────────────────┬──────────────────┘
                                                                │ env.DB.batch()
                                                                ▼
┌──────────────────────────────────────────────────────────────────────────────────┐
│ TẦNG 5: CƠ SỞ DỮ LIỆU D1 (mixhurtwolka-db • Free Tier <500 MB • 2 Lớp Tách Cứng) │
│ • Public Tier: public_catalog, catalog_source:* (KV TTL 48h)                     │
│ • Internal Tier: suppliers, supplier_offers, orders, customers, code_clusters    │
└───────────────────────┬───────────────────────────────────────┬──────────────────┘
                        │ Đọc catalog công khai                 │ Đẩy tin duyệt
                        ▼                                       ▼
┌───────────────────────────────────────────────┐     ┌────────────────────────────┐
│ TẦNG 6: GIAO DIỆN KHÁCH HÀNG & BOT TỰ ĐỘNG    │     │ TẦNG 7: QUẢN TRỊ NỘI BỘ    │
│ • Storefront giữ nguyên giao diện cũ          │     │ • Bot 4: Telegram Admin    │
│ • Bot 2: Chatbot Messenger/WA (EU AI Art. 50) │     │   (/health, /approve...)   │
│ • Bot 3: Facebook Publisher 2 pha (+45s)      │     │ • Command Center Bảo mật   │
└───────────────────────────────────────────────┘     └────────────────────────────┘
```

---

## 5. Phân vai Model AI & Kênh chạy Hermes Agent

Hệ thống được vận hành cục bộ thông qua **Hermes CLI** trên máy trạm Windows (`C:\Users\duong`) kết hợp với các Worker Edge của Cloudflare.

| Model / API | Vai trò chuẩn v6.0 | Nhiệm vụ cụ thể & Lưu ý kỹ thuật |
| :--- | :--- | :--- |
| **`gemini-3.8-flash`** *(Primary Coding)* | **Lập trình & Điều phối chính** | Dựng Worker TypeScript, viết migration D1 SQL, tối ưu Scraper Engine Python, giải quyết các ca kiểm thử phức tạp. Hỗ trợ gọi nhiều tool chuẩn xác. |
| **`gemini-4-hydrogen`** *(Fallback)* | **Dự phòng lập trình** | Tự động kích hoạt thay thế khi model chính chạm ngưỡng rate limit tạm thời. |
| **`gemini-3.5-flash-lite`** *(Production Edge)* | **Chatbot B2B & Vision OCR** | Chạy bên trong Bot 2 (Chatbot Messenger) và Bot 1 (OCR quầy hàng). Rẻ, cực nhanh, giữ thuộc tính `thoughtSignature` bắt buộc cho Function Calling của Gemini 3.x. |
| **CẤM DÙNG** | Model đã khai tử | Tuyệt đối không dùng các chuỗi model cũ đã bị Google ngừng hỗ trợ (`gemini-2.5-*`, `gemini-2.0-*`, `gemini-1.5-*`, `gemini-4-argon`). |

---

## 6. Thực địa Wólka Kosowska, 14 nguồn sỉ & 16 Domain Blacklist

### A. 11 Mã khu vực thực địa Wólka Kosowska
Hệ thống nhận diện và phân cụm quầy hàng theo 11 khu vực thực tế tại Wólka Kosowska:
`COS`, `EACC`, `ASG` (hoặc `ASSG`), `GD1`, `GD2`, `GD3`, `GD4`, `GD5`, `GD6`, `EUROPEAN`, `Chợ Đêm`.

**Tuyến ưu tiên nhặt hàng (Thứ 2 – Thứ 6, giờ CET):**  
`PCH / ASEANPL` (03:00 – 14:00) ➔ `EACC` (05:00 – 17:00) ➔ `GD Poland` (07:00 – 16:00) ➔ `ASG` (08:00 – 16:00).

### B. Danh sách 14 Nhà cung cấp nguồn & Tầng kỹ thuật

| STT | Mã nguồn | Tên miền nguồn | Tầng scraper | Ghi chú vận hành |
| :---: | :---: | :--- | :---: | :--- |
| 1 | `ik` | `ikonka.eu` | **T1 XML** | Nguồn cấp XML tự động (`IKONKA_XML_URL`), ưu tiên độ ổn định cao |
| 2 | `hw` | `hurtowniawolka.com` | **T2 HTML** | Nguồn chủ lực thời trang, đồ gia dụng (~9.100+ SP) |
| 3 | `wc` | `wolka-centrum.eu` | **T2 HTML** | Nguồn cập nhật hàng mới liên tục (~1.000 SP) |
| 4 | `w24` | `wolka24.com` | **T3 Playwright** | Nền tảng Magento có chống bot, cào giãn cách 1 lần/tuần vào Chủ Nhật |
| 5 | `wh` | `wolkahurt.pl` | **T2 HTML** | Chung đầu mối với `wht`, deduplicate theo `supplier_id` |
| 6 | `wht` | `wolkahurtownia.pl` | **T2 HTML** | Khử trùng lặp ảnh và SKU với nguồn `wh` |
| 7 | `wk` | `wukonghurtownia.pl` | **T2 HTML** | Lọc bỏ các mã SKU tạm theo ngày (dạng `DDMMYY-X`) |
| 8 | `eh` | `ehurtwolka.pl` | **T2 HTML** | Hàng tổng hợp đa ngành tại Wólka |
| 9 | `ch` | `centrumhurt.pl` | **T2 HTML** | Quần áo, đồ lót, đồ tiện ích |
| 10 | `gd` | `gdonline.pl` | **T2 HTML** | Cổng gom nhiều quầy trung tâm GD — không gán cứng 1 boks |
| 11 | `e24` | `e24wolka.eu` | **T2 HTML** | Thời trang, giày dép, phụ kiện |
| 12 | `asg3` | `asg3hurt.com` | **T2/T3** | Nền tảng ASPX, chuyên đồ bộ, tất đông và hàng lễ hội |
| 13 | `hz` | `hurtowniazabawek.pl`| **T2 HTML** | Nguồn ngoài Wólka, chỉ lưu `domain_only` để ship thẳng |
| 14 | `hp` | `hurtowniaprzemyslowa.pl`| **T2 HTML** | Nguồn ngoài Wólka, chuyên hàng công nghiệp nhẹ & gia dụng |

### C. Danh sách đen 16 Domain bắt buộc kiểm duyệt (Blacklist 16 Domains)
Bộ lọc regex `Anonymizer` của Bot 1 và `Output Guard` của Bot 2 chặn tuyệt đối sự xuất hiện của 16 domain sau trong dữ liệu trả về cho khách:
1. `ikonka.eu`
2. `hurtowniawolka.com`
3. `wolka-centrum.eu`
4. `wolkacentrum.eu`
5. `wolka24.com`
6. `wolkahurt.pl`
7. `wolkahurtownia.pl`
8. `wukonghurtownia.pl`
9. `media.wukonghurtownia.pl`
10. `ehurtwolka.pl`
11. `centrumhurt.pl`
12. `gdonline.pl`
13. `e24wolka.eu`
14. `asg3hurt.com`
15. `hurtowniazabawek.pl`
16. `hurtowniaprzemyslowa.pl`

---

## 7. Đặc tả kỹ thuật chi tiết 6 Bot tự động (A–Z)

### BOT 1: Scraper Engine & Ingest Pipeline
- **Thư mục:** `scraper-engine/` (Chạy bằng Python 3.12 trên GitHub Actions runner `ubuntu-slim`).
- **Nguyên tắc cào:**
  - Chế độ cào chậm (Slow Mode): Giãn cách 5–12 giây mỗi trang, 2–5 giây mỗi ảnh, nghỉ 30–60 giây sau mỗi 15 sản phẩm.
  - Ngắt an toàn: Dừng cào ngay lập tức khi nhận HTTP 403, 429, 503 hoặc xuất hiện thử thách Cloudflare/CAPTCHA.
  - Bỏ qua ảnh lỗi hoặc ảnh quá nhỏ (<10 KB). Băm SHA-256 để chống tải trùng ảnh.
- **Định vị quầy 5 tầng (Stall Locator):**
  - *Tầng 1:* Đọc trang `/kontakt` hoặc footer nhà cung cấp.
  - *Tầng 2:* Trích xuất Regex từ tên sản phẩm / mô tả chi tiết.
  - *Tầng 3:* Giải mã SKU Cipher Solver (phân rã tiền tố, hậu tố để tìm mã hala/quầy).
  - *Tầng 4:* Gemini 3.5 Flash Lite Vision OCR đọc biển hiệu trên ảnh gốc (chỉ quét 1 lượt tối ưu chi phí).
  - *Tầng 5:* Cross-match đối chiếu chéo với danh bạ quầy sẵn có trong D1 `code_clusters`.
- **Đóng dấu nhận diện thương hiệu:** Gắn badge watermark nhận diện `#181B20` / `#9CD400` tại góc dưới bên phải ảnh sản phẩm trước khi đưa lên R2 công khai.
- **Anomaly Guard:** Nếu tỷ lệ biến động sản phẩm vượt quá 40% so với phiên cào trước, hệ thống tự khóa và trả về HTTP 409, gửi cảnh báo về Telegram Admin để ngăn lỗi cào nhầm trang 404.

### BOT 2: AI Chatbot B2B Chăm sóc khách hàng
- **Thư mục:** `ai-chatbot-worker/` (Cloudflare Worker độc lập).
- **Xác thực:** Kiểm tra chữ ký bảo mật HMAC `X-Hub-Signature-256` trên mọi webhook từ Facebook Messenger / WhatsApp.
- **Kiến trúc xử lý:** Trả về HTTP 200 ngay lập tức cho Meta, ủy thác tác vụ suy luận AI vào `ctx.waitUntil()` để không bao giờ bị Meta ngắt kết nối do quá hạn 5 giây.
- **Tuân thủ pháp lý (EU AI Act Điều 50):** Câu chào đầu tiên luôn giới thiệu minh bạch:  
  *„Dzień dobry! Jestem asystentem AI hurtowni Mix Hurt Wolka. W czym mogę pomóc w zamówieniu hurtowym?”*
- **Kỹ thuật Gemini 3.x:** Bắt buộc lưu và tái gửi thuộc tính `thoughtSignature` khi thực hiện Function Calling.
- **Cơ chế Handover:** Khi chủ shop nhắn tin can thiệp, hệ thống tự động đặt khóa trong Cloudflare KV `CHAT_KV` trong 30 phút; bot sẽ tạm dừng phản hồi để người thật tư vấn.
- **Output Guard:** Regex quét lọc tự động, chặn đứng mọi câu trả lời có chứa giá nhập, tên 16 domain nguồn hoặc vị trí quầy nội bộ.

### BOT 3: Facebook B2B Auto-Publisher
- **Thành phần:** `worker/fbValidator.ts` + API `/command-center` (Sử dụng Meta Graph API `v26.0`).
- **Quy trình đăng bài 2 pha (Two-phase Posting):**
  - *Pha 1 (Bài chính):* Đăng bài viết kèm album ảnh HD. Tuyệt đối không chứa link ngoài và không ghi giá bán trong nội dung bài (tránh bóp tương tác thuật toán Facebook).
  - *Pha 2 (First Comment):* Sau đúng **+45 giây**, Worker Cron quét bảng `fb_delayed_comments` và tự động bình luận link dẫn trực tiếp tới sản phẩm trên storefront `mixhurtwolka.shop`.
- **Bộ kiểm duyệt tự động (Facebook Validator):**
  - Tần suất: Tối đa 2 bài/ngày, khoảng cách giữa 2 bài tối thiểu 6 tiếng.
  - Không trùng lặp: Một mã SKU không được đăng lại trong vòng 14 ngày; không đăng cùng 1 danh mục trong 2 bài liên tiếp.
  - Cấu trúc: 3–5 biểu tượng cảm xúc (emoji), 4–5 hashtag chuẩn B2B (`#MixHurtWolka #WolkaKosowska #HurtB2B` + thẻ ngành hàng).
  - Chỉ số Trend Score: Đạt tối thiểu 80/100 điểm (dựa trên mức độ quan tâm, tồn kho và chất lượng ảnh HD) mới được duyệt phát bài tự động.

### BOT 4: Telegram Admin 2 Chiều
- **Thành phần:** `worker/telegramAdmin.ts` + module thông báo Python `notifier.py`.
- **Bảo mật:** Kiểm tra nghiêm ngặt mã bí mật `X-Telegram-Bot-Api-Secret-Token` và lọc đúng `chat.id` của chủ shop.
- **An toàn hiển thị:** Toàn bộ dữ liệu động trước khi gửi tin đều được xử lý qua hàm `escapeHtml()`, độ dài tin nhắn cắt gọn dưới 3.900 ký tự (tránh lỗi ngắt tin của Telegram).
- **6 Lệnh quản trị trực tiếp:**
  1. `/health`: Kiểm tra sức khỏe toàn diện (D1 quota, Worker Edge, thời gian cào gần nhất).
  2. `/approve_cipher <cluster_id>`: Duyệt quy tắc giải mã SKU mới được đề xuất.
  3. `/reject_cipher <cluster_id>`: Bác bỏ quy tắc giải mã không chính xác.
  4. `/mapcluster <cluster_id> <hala> <boks>`: Gán cứng cụm mã SKU vào quầy thực tế.
  5. `/mapsku <sku> <hala> <boks>`: Ánh xạ đè vị trí quầy cho một sản phẩm cụ thể.
  6. `/pause_source <source_id>`: Tạm ngưng cào một nhà cung cấp khi nghi ngờ lỗi.

### BOT 5: Order & Ingest Broker V2
- **Thành phần:** `worker/brokerV2.ts`.
- **Ghi dữ liệu nguyên tử (Atomic Ingest):** Endpoint `/api/admin/scraper/ingest` ghi đồng thời bảng công khai `public_catalog` và bảng nội bộ `suppliers`/`supplier_offers` qua `env.DB.batch()` (tuân thủ giới hạn tối đa 100 tham số liên kết mỗi câu lệnh).
- **Kiểm soát đặt hàng (`POST /orders`):**
  - Chống trùng đơn: Kiểm tra mã đơn hàng duy nhất `order_code`; nếu trùng lặp trả về ngay **HTTP 409** (`DUPLICATE_ORDER_CODE`).
  - Khóa giá sàn B2B: So sánh giá bán hiệu dụng với `min_floor_price`; nếu vi phạm trả về **HTTP 422** (`BELOW_MIN_FLOOR_PRICE`).
- **Merkandi XML Feed (`GET /feeds/merkandi.xml`):**
  - Xuất dữ liệu sản phẩm chuẩn B2B sang sàn buôn Merkandi.
  - Tuyệt đối loại bỏ thẻ `<price>` (0 giá công khai).
  - Chỉ xuất ảnh định dạng tiêu chuẩn JPEG/PNG, độ phân giải từ 500px trở lên, tối đa 7 ảnh mỗi sản phẩm.
- **Đồng bộ Google Sheets:** Tích hợp Webhook đẩy đơn hàng về Google Sheets 12 cột phục vụ in phiếu nhặt hàng cầm tay tại quầy.

### BOT 6: CI/CD & Automated Ops Pipeline
- **Thư mục:** `.github/workflows/{ci,ops,daily-scrape-zero-vps}.yml`.
- **Sao lưu D1 tự động:** Vào 03:00 CET mỗi ngày, workflow tự động chạy `wrangler d1 export`, nén định dạng `.sql.gz` và tải trực tiếp lên thư mục riêng tư `backups/` trên Cloudflare R2 (vòng đời lưu trữ 30 ngày, hoàn toàn không tốn dung lượng Artifacts của GitHub).
- **Stale Sweep tự động:** Quét định kỳ mỗi giờ (`0 * * * *`), tự động ẩn các sản phẩm không còn tồn tại ở nguồn sỉ hoặc không được cập nhật trạng thái trong vòng 48 giờ.

---

## 8. Cơ sở dữ liệu D1 (Migrations 0001–0013) & Chính sách Retention 60 ngày

### A. Lịch sử Migrations bất biến
Hệ thống tuân thủ nguyên tắc duy trì liên tục, tuyệt đối KHÔNG chạy lệnh `DROP TABLE` làm mất mát dữ liệu lịch sử:
- `0001–0011`: Lược đồ dữ liệu nền tảng ban đầu (bao gồm `0003_viber_ingestion.sql` được giữ lại phục vụ truy vết lịch sử).
- `0012_broker_v2_scraper_zero_vps.sql`: Tạo cấu trúc 2 lớp dữ liệu: `public_catalog`, `suppliers`, `supplier_offers`, `price_stock_history`, `customers`, `orders`, `scraper_runs`, `scraper_checkpoints`, `fb_delayed_comments`.
- `0013_sku_cipher_decoder.sql`: Mở rộng tính năng giải mã SKU thông minh: tạo các bảng `code_clusters`, `cipher_anchors`, `domain_cipher_rules`, `admin_audit_log` và bổ sung các trường cipher vào `supplier_offers`.

### B. Chính sách Retention 60 ngày (Bảo vệ trần Free Tier 500 MB)
Dung lượng D1 Database hiện tại đạt mức ~381.6 MB. Để duy trì vĩnh viễn hạn mức miễn phí 500 MB (Free Tier):
1. **Lưu trữ sản phẩm trong 60 ngày:** Sản phẩm sau 60 ngày không có cập nhật mới và không phát sinh đơn hàng sẽ tự động chuyển trạng thái `is_archived = 1` và ẩn khỏi `public_catalog`.
2. **Tuyệt đối không xóa cứng sản phẩm đã có đơn:** Nếu sản phẩm đã từng nằm trong bảng `orders`, hệ thống chỉ xóa mềm hoặc chuyển lưu trữ, giữ nguyên khóa ngoại để phục vụ tra cứu lịch sử mua hàng của khách.
3. **Dọn dẹp lịch sử biến động giá:** Dữ liệu trong `price_stock_history` chỉ lưu trữ chi tiết 30 ngày gần nhất; các bản ghi cũ hơn được cron gom nhóm hoặc dọn dẹp hàng tuần.
4. **Không lưu trữ tệp ảnh trong D1:** Mọi ảnh sản phẩm đều lưu trữ dưới dạng URL trỏ tới Cloudflare R2 hoặc link CDN gốc của nhà cung cấp.

---

## 9. SOP Facebook B2B (Meta Graph v26.0, Quy trình 2 pha +45s)

### A. Khung giờ vàng đăng bài (CET)
- **Ca sáng:** `07:30 – 08:30 CET` (Thời điểm các chủ shop mở cửa duyệt nguồn hàng).
- **Ca tối:** `19:30 – 20:30 CET` (Thời điểm các tiểu thương chốt đơn sau giờ bán).
- **Ca dự phòng:** `12:00 – 13:00 CET` (Chỉ dùng khi 1 trong 2 ca chính bị gián đoạn kỹ thuật).

### B. Ma trận xoay vòng nội dung trong tuần
- **Thứ 2:** *Nowości Tygodnia* (Bộ sưu tập hàng mới về đầu tuần).
- **Thứ 3:** *Odzież Hurt* (Thời trang nam nữ S–XXL, đồ trẻ em theo kiện).
- **Thứ 4:** *Zabawki & Sezonowe* (Đồ chơi, quà tặng, hàng hot trend theo mùa).
- **Thứ 5:** *Bestseller Wólka* (Các mã hàng bán chạy nhất tại các trung tâm GD, EACC).
- **Thứ 6:** *AGD & Kartony/Palety* (Hàng gia dụng tiện ích, kiện lớn/pallet).
- **Thứ 7:** *Mix B2B Okazje* (Thùng tổng hợp, gói mẫu thử cho đại lý mới).
- **Chủ Nhật:** *Nghỉ phát bài* (Dành thời gian bảo trì hệ thống và cào sâu dữ liệu tuần).

### C. 5 Mẫu Hook B2B hấp dẫn (Xoay vòng liên tục)
- **Hook A (Bí ẩn / Hàng Hot):**  
  *„🔥 Dostawa prosto z Wólki! Hit sprzedażowy tego tygodnia już na magazynie...”*
- **Hook B (Thông số kỹ thuật & Quy cách đóng gói):**  
  *„📦 Pakowane w kartony po 12/24 sztuki. Idealna rozmiarówka pod handel stacjonarny i online...”*
- **Hook C (Câu hỏi kích thích nhà buôn):**  
  *„Szukasz stabilnego towaru z pewną marżą dla swojego sklepu? Sprawdź tę partię...”*
- **Hook D (Thời vụ & Xu hướng nóng):**  
  *„Sezon w pełni! Najchętniej wybierane modele przez hurtowników w tym miesiącu...”*
- **Hook E (Trực tiếp từ kho nguồn):**  
  *„Bezpośrednio z hal handlowych Wólki Kosowskiej. Wysyłka w 24h na całą Polskę i UE...”*

---

## 10. Bảo toàn Giao diện Storefront cũ & Định vị B2B

Tuân thủ chỉ đạo bất biến: **Giữ nguyên 100% giao diện storefront cũ** đã hoạt động ổn định:

1. **Bố cục & Trải nghiệm thị giác (Visual UI/UX):**
   - Giữ nguyên màu nền than chì `#181B20` và ánh sáng viền xanh neon `#9CD400`.
   - Giữ nguyên lưới hiển thị sản phẩm đồng đều (6 cột trên desktop màn hình lớn, 2 cột tối ưu trên thiết bị di động).
   - Duy trì thanh lọc danh mục trực quan ở đầu trang (`Wszystkie`, `Odzież`, `Obuwie`, `AGD`, `Zabawki`, `Prezenty`, `Sezonowe`).
   - Giữ nguyên cấu trúc hiển thị số lượng theo gói và đơn vị: `unit × qty pack` (Ví dụ: `6 szt./paczka` hoặc `24 szt./karton`).
2. **Quy trình đặt hàng 1-chạm (No-login Slide Cart):**
   - Khách sỉ chọn sản phẩm và số lượng thùng/kiện mong muốn.
   - Giỏ hàng dạng slide trượt ra mượt mà, tổng hợp danh sách mã sản phẩm và quy cách.
   - Khi bấm nút đặt hàng, hệ thống tự động sinh cấu trúc tin nhắn mẫu bằng tiếng Ba Lan và mở thẳng ứng dụng WhatsApp (`wa.me/48880659992`) hoặc Messenger (`m.me/mixhurtwolka`) để nhân viên kho xác nhận và báo giá sỉ riêng.
3. **Tuyệt đối không hiển thị giá lẻ / VAT:**
   - Thay thế mọi vị trí hiển thị giá bằng nhãn: **„Cena hurtowa na zapytanie”**.
   - Các nút bấm hành động luôn là: **„Zapytaj o cenę hurtową”** hoặc **„Zamów próbki”**.

---

## 11. Tài chính B2B, Định giá sàn & Tách biệt Thuế/Kế toán

### A. Công thức tính Lãi ròng Đơn vị (Unit Economics)
```
Net_Profit_PLN = (Eff_Sell_Unit_Netto - Supplier_Unit_Netto) * (Packs_Qty * Pcs_Per_Pack)
                 + Consolidation_Fee_PLN + Shipping_Delta_PLN
```
- `Eff_Sell_Unit_Netto`: Đơn giá bán sỉ thỏa thuận sau chiết khấu.
- `Supplier_Unit_Netto`: Đơn giá vốn thực tế tại quầy kho nguồn.
- `Consolidation_Fee_PLN`: Phí gom kiện, đóng gói hộ (luôn $\ge 0$).
- `Shipping_Delta_PLN`: Chênh lệch phí vận chuyển (dương khi tối ưu được cước, âm khi hỗ trợ ship).

### B. Khóa giá sàn B2B (Min Floor Price Guard)
- Mỗi sản phẩm nhập vào hệ thống đều có một ngưỡng giá sàn tối thiểu (`min_floor_price`) được tính toán tự động:
  $$\text{min\_floor\_price} = \text{Supplier\_Unit\_Netto} \times (1 + \text{Min\_Margin\_Pct})$$
- Khi nhân viên tạo đơn hoặc hệ thống nhận đơn qua API `POST /orders`, nếu giá bán thấp hơn giá sàn, Worker lập tức chặn lại và trả về mã lỗi **HTTP 422** (`BELOW_MIN_FLOOR_PRICE`).

### C. Cơ chế Tách biệt Thuế & Kế toán v6.0
- **Không nhúng KSeF vào Edge:** Toàn bộ quy trình xác thực KSeF, phát hành hóa đơn điện tử FA(3) XML, hạch toán tờ khai JPK_V7M được loại bỏ hoàn toàn khỏi code Cloudflare Worker.
- **Dữ liệu xuất kế toán độc lập:** Định kỳ cuối ngày hoặc khi đơn hàng hoàn tất phát hàng (COD thành công), dữ liệu đơn hàng được kết xuất tự động ra file JSON/CSV chuẩn hóa, lưu trữ tại thư mục riêng tư trên R2 để kế toán nhập liệu thủ công hoặc đưa vào phần mềm chuyên dụng (Subiekt GT, wFirma, Comarch ERP).

---

## 12. Lịch trình vận hành 24 giờ (CET)

| Mốc giờ (CET) | Tác nhân vận hành | Nhiệm vụ chính được thực thi |
| :---: | :---: | :--- |
| **03:00** *(02:00 UTC)* | Bot 6 (`ops.yml`) | Chạy sao lưu D1 Database tự động, nén `.sql.gz` tải lên Cloudflare R2 (`backups/`) kèm báo cáo kiểm tra sức khỏe hệ thống. |
| **03:00 – 05:00** | Đội Nhặt hàng thực địa | Di chuyển nhặt sớm tại các quầy chuyên tuyến PCH / ASEANPL (03:00) và EACC (05:00). |
| **06:00** | Bot 1 + Bot 5 | Chạy phiên cào Delta Ca Sáng (GitHub Actions), nạp dữ liệu mới vào D1/R2, gửi thông báo tóm tắt lên Telegram lúc 06:15. |
| **07:00 – 07:15** | Quản trị viên (15 phút) | Mở Command Center kiểm tra các mặt hàng tồn trên 48h, rà soát giá nhập quầy GD và ASG. |
| **07:30 – 08:30** | Bot 3 (FB Publisher) | Phát bài viết Facebook B2B Ca Sáng (Pha 1), sau +45 giây tự động bình luận link storefront (Pha 2). |
| **Mỗi giờ tròn** *(0 * * * *)* | Worker Scheduled Cron | Quét ẩn các sản phẩm quá 48h không còn ở nguồn; kiểm tra và đẩy các bình luận Facebook First Comment đến hạn. |
| **13:00** | Bot 1 + Bot 5 | Chạy phiên cào Delta Ca Trưa (bổ sung hàng về thêm trong ngày), gửi báo cáo lên Telegram lúc 13:15. |
| **14:00 – 16:00** | Đội Kho & Giao vận | Đóng gói kiện hàng, in nhãn DPD / InPost Paczkomat / Pallet, bàn giao cho đơn vị vận chuyển xuất kho trong 24h. |
| **19:30 – 20:30** | Bot 3 (FB Publisher) | Phát bài viết Facebook B2B Ca Tối (Pha 1), bình luận link sau +45s (Pha 2). |
| **24/7 Liên tục** | Bot 2 + Bot 4 | Trực chat tự động Messenger/WhatsApp, tìm kiếm hàng theo ảnh, thông báo đơn mới và lắng nghe lệnh duyệt từ Telegram. |

---

## 13. Ma trận Secrets & Lệnh Windows CMD chạy ngay

### A. Ma trận biến môi trường & Khóa bảo mật

| Thành phần triển khai | Tên biến bắt buộc *(Tuyệt đối không điền giá trị thật vào đây)* |
| :--- | :--- |
| **Worker `mixhurtwolka`** | `ADMIN_PASSWORD`, `BRAIN_API_KEY`, `SCRAPER_INGEST_API_KEY`, `GOOGLE_API_KEY`, `SHEETS_SYNC_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `TELEGRAM_WEBHOOK_SECRET` |
| **Worker `mixhurt-ai-chatbot-worker`**| `GOOGLE_API_KEY`, `VERIFY_TOKEN`, `FB_PAGE_ACCESS_TOKEN`, `FB_APP_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` |
| **GitHub Secrets (`mixhurt`)** | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `GEMINI_API_KEY`, `R2_ENDPOINT_URL`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` |
| **GitHub Secrets (`scraper-engine`)**| `SCRAPER_INGEST_URL`, `SCRAPER_INGEST_API_KEY`, `GOOGLE_API_KEY`, `R2_ENDPOINT_URL`, `R2_PUBLIC_BASE_URL`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `IKONKA_XML_URL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` |

### B. Lệnh kiểm toán & Build kiểm thử nhanh (Chạy trên Windows CMD / Bash)

```bash
# 1. Di chuyển vào thư mục dự án và kiểm tra trạng thái git
cd /d C:\Users\duong\hermes-agent-mixhurt
git status -s

# 2. Chạy kiểm tra kiểu dữ liệu TypeScript (Không phát sinh lỗi)
npm run typecheck

# 3. Chạy bộ kiểm thử tự động Vitest cho Worker và các Bot
npm run test:node

# 4. Build giao diện và worker tĩnh
npm run build

# 5. Chạy thử nghiệm triển khai giả lập (Dry-run, an toàn tuyệt đối)
npx wrangler deploy --dry-run
```

---

## 14. SOUL.md & Master Prompt cho Hermes CLI

### A. Nội dung cấu hình `%USERPROFILE%\.hermes\SOUL.md`
```markdown
# SOUL — MIX HURT WOLKA ZERO-VPS OPS AGENT (v6.0 FINAL)
- Thương hiệu: Mix Hurt Wolka (https://mixhurtwolka.shop | FB Page ID 1487853314410075 | WhatsApp +48 880 659 992).
- Hạ tầng cốt lõi: 100% Zero-VPS Free Tier (Cloudflare Workers, D1 mixhurtwolka-db, R2 mixhurt-images, GitHub Actions).
- Tách biệt nghiệp vụ: Không nhúng KSeF, hóa đơn thuế, kế toán vào Worker; giữ nguyên 100% giao diện storefront cũ.
- Quy tắc công khai: Tuyệt đối 0 giá/PLN/VAT/netto; ẩn danh 16 domain nguồn sỉ; chỉ dùng mã MHW-XXXXX; CTA duy nhất "Zapytaj o cenę hurtową".
- AI & API: gemini-3.8-flash (Coding chính), gemini-3.5-flash-lite (Chatbot/Vision, giữ thoughtSignature), Meta Graph v26.0.
- Bảo mật: Xác thực header X-API-Key, không bao giờ in hay commit secrets/tokens/cookie/PESEL.
```

### B. Master Prompt nạp vào Hermes CLI
```text
Bạn đang vận hành với tư cách là Kỹ sư trưởng kiêm Điều phối viên tự động hóa cho Mix Hurt Wolka theo chuẩn MASTER BLUEPRINT v6.0 (Zero-VPS, Tách biệt Kế toán, Bảo toàn Giao diện cũ).

Nhiệm vụ trọng tâm:
1. Đọc kỹ file docs/mix_hurt_wolka_v6_0.md làm kim chỉ nam hành động cho toàn bộ hệ thống.
2. Kiểm tra tính toàn vẹn của mã nguồn trên C:\Users\duong\hermes-agent-mixhurt, đảm bảo:
   - npm run typecheck && npm run test:node && npm run build luôn đạt kết quả PASS.
   - Giữ nguyên 100% giao diện storefront hiện tại, không làm thay đổi các class màu sắc (#181B20, #9CD400) hay lưới hiển thị sản phẩm.
   - Thống nhất header xác thực X-API-Key cho các endpoint ingest và order.
3. Duy trì D1 Database an toàn dưới ngưỡng trần 500 MB Free Tier bằng cách thực hiện đúng quy trình Retention 60 ngày.
4. Báo cáo tiến độ và kết quả bằng tiếng Việt ngắn gọn, trung thực, kèm số liệu thực tế đo được từ terminal.
```

---

## 15. Checklist Go-Live & Runbook xử lý sự cố

### A. Bảng kiểm tra 10 điểm trước khi bàn giao vận hành (Go-Live Checklist)
- [x] **1. Giao diện Storefront:** Bảo toàn nguyên vẹn UI cũ, kiểm tra hiển thị mượt mà trên cả desktop lẫn điện thoại.
- [x] **2. 0 Giá công khai:** Xác nhận không còn bất kỳ ký hiệu `zł`, `PLN`, `VAT 23%` nào xuất hiện trên storefront và bài đăng Facebook.
- [x] **3. Ẩn danh nguồn hàng:** 16 domain nguồn sỉ và tên quầy được lọc sạch hoàn toàn khỏi API công khai.
- [x] **4. Bộ kiểm thử:** Chạy `npm run typecheck` và `npm run test:node` đạt 20/20 test cases PASS.
- [x] **5. D1 Migrations:** Cơ sở dữ liệu D1 đã áp dụng đầy đủ migrations từ 0001 đến 0013 mà không bị gián đoạn.
- [x] **6. Kiểm soát giá sàn & đơn hàng:** Endpoint `POST /orders` chặn chuẩn xác mã lỗi HTTP 422 (giá dưới sàn) và HTTP 409 (trùng mã đơn).
- [x] **7. Minh bạch AI:** Bot 2 gửi lời chào tuân thủ Điều 50 EU AI Act ngay lượt tương tác đầu tiên.
- [x] **8. Đăng bài 2 pha:** Bot 3 hoàn tất quy trình phát bài chính không link và bình luận link sau +45s qua bảng `fb_delayed_comments`.
- [x] **9. Quản trị Telegram:** Bot 4 phản hồi chính xác lệnh `/health` và bảo vệ webhook bằng Secret Token.
- [x] **10. Sao lưu D1 tự động:** Workflow sao lưu D1 nén `.sql.gz` lên Cloudflare R2 hoạt động ổn định vào 03:00 CET mỗi ngày.

### B. Runbook xử lý nhanh sự cố thường gặp

| Hiện tượng sự cố | Nguyên nhân khả dĩ | Quy trình xử lý chuẩn |
| :--- | :--- | :--- |
| **D1 gần chạm trần 500 MB** | Dữ liệu lịch sử giá hoặc catalog quá hạn chưa được dọn dẹp | Kích hoạt script quét retention 60 ngày, dọn dẹp bảng `price_stock_history` cũ hơn 30 ngày, kiểm tra đảm bảo không có file base64 lưu trong DB. |
| **Scraper trả về HTTP 409 (Anomaly Guard)** | Website nguồn thay đổi cấu trúc HTML hoặc đường dẫn danh mục trả về 404 | Chạy lệnh `python -m scraper_engine.cli --mode probe` để kiểm tra trực tiếp selector HTML của nguồn; không ép bypass cảnh báo. |
| **Facebook báo lỗi Token hết hạn** | Mã Page Access Token dài hạn của Meta bị thu hồi hoặc đổi mật khẩu FB | Đăng nhập tài khoản quản trị, tạo lại Page Token mới trên Meta for Developers và cập nhật trực tiếp vào bảng D1 `admin_fb_config`. |
| **Bot Chatbot AI không phản hồi** | Hết hạn quota Gemini API hoặc đang có khóa Handover người thật | Kiểm tra xem khóa handover 30 phút trong Cloudflare KV `CHAT_KV` có đang bật hay không; kiểm tra số dư và hạn mức của `GEMINI_API_KEY`. |
| **Telegram báo lỗi HTTP 400** | Tin nhắn chứa ký tự đặc biệt chưa được escape HTML hoặc vượt quá 4.096 ký tự | Kiểm tra hàm `escapeHtml()` trong `worker/telegramAdmin.ts`, đảm bảo các thẻ `< > &` từ tên sản phẩm đều đã được mã hóa an toàn. |

---
*Tài liệu được biên soạn và chuẩn hóa toàn diện cho Mix Hurt Wolka — Bản quyền vận hành 2026–2027.*
