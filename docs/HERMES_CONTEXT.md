# MIXHURTWOLKA.SHOP — Persistent Operating Context (HERMES_CONTEXT)

> Tài liệu bối cảnh cố định dùng cho mọi phiên làm việc của Hermes và coding agents trên repo `duongnguyentungg55-lang/mixhurt`.
> **Quy tắc bảo mật**: Tuyệt đối KHÔNG ghi mật khẩu, API key, token, SSH key, cookie hay dữ liệu cá nhân khách hàng vào file này.

---

## 1. Dự án, Repo & Mô hình kinh doanh

- **Website / Thương hiệu**: `MIXHURTWOLKA.SHOP` (Mix Hurt Wolka, fanpage `fb/mixhurtwolka`, Page ID `1487853314410075`).
- **Repository**: `duongnguyentungg55-lang/mixhurt` (nhánh deploy `origin/main`, visibility: `PUBLIC`).
- **Repo ops riêng**: `duongnguyentungg55-lang/mixhurt-ops` (private — quy trình AI ops, plugin, báo cáo).
- **Cloudflare Production (pin cố định)**: Account `a291a7113f8ea05e881dc57d3c3496f8`, Worker `mixhurtwolka`, D1 `mixhurtwolka-db` (`1d64b532-c360-441a-9522-c7c39b1dfbed`). KHÔNG chạm vào tài khoản/DB cũ `336a...`.
- **Mô hình kinh doanh**: Trung gian cung ứng & nhặt hàng sỉ B2B tại Wólka Kosowska (Ba Lan), giao sỉ theo `paczki / kartony / palety`, gửi hàng 24h toàn Ba Lan & EU (DPD, InPost, COD/pobranie).
- **Ngành hàng**: `odzież` (quần áo), `obuwie` (giày dép), `zabawki` (đồ chơi), `AGD` (điện gia dụng), `artykuły dekoracyjne / sezonowe` (đồ trang trí & theo mùa).

---

## 2. Quy tắc giao diện, thương hiệu & giá B2B bắt buộc

- **Nội bộ**: Giữ `markup_percent = 0` (giá gốc không markup, làm tròn grosz chính xác 2 chữ số thập phân, `price_rounding = 0`).
- **Giao diện công khai**:
  - KHÔNG phơi giá bán lẻ/công khai và KHÔNG hiển thị thông báo `VAT 23%`.
  - Thay bằng nút CTA hỏi giá sỉ qua WhatsApp/Messenger (`Zapytaj o cenę hurtową`, `Zamów próbki`).
  - Cho phép đặt giỏ hàng không cần tạo tài khoản.
- **Mã vị trí kho sỉ nguồn**: Bắt buộc hỗ trợ nhận diện & lưu mã `quầy / bok / hala` của kho sỉ nguồn (phục vụ đặt và nhặt hàng hộ cho khách).
- **Nhận diện thương hiệu**: `MIXHURTWOLKA` (màu chủ đạo `#181B20` và `#9CD400`).
- **Cấm tuyệt đối**:
  - Không để sót thông tin `lindaa23`.
  - Không quét ảnh từ thư mục Viber.
  - Không dùng bot WhatsApp tự đăng/tự nhắn spam.
- **Số điện thoại liên hệ (cần đối chiếu nhất quán, KHÔNG tự ý ghi đè khi chưa xác nhận)**:
  - `+48 880 659 992` (thông tin hồ sơ FB, hiện đang dùng trong repo & D1 `store_settings.whatsapp`).
  - `+48 576 154 079` (từng dùng cho link WhatsApp cũ trên web — giữ theo dõi đối chiếu, chưa tự ý đổi).

---

## 3. Mục tiêu vận hành chuẩn

- **Tool 3 Scraper Engine**:
  - Mỗi ngày bổ sung mục tiêu **300 sản phẩm MỚI (`Nowość`)** + **50 sản phẩm HOT NHẤT (`Bestseller / Hot / Hit`)** tổng hợp & khử trùng lặp từ các kho sỉ nguồn.
  - Bỏ trần cứng cũ `500 SP/nguồn`. Không tự nhân bản hay bịa hàng cũ để đủ KPI 300/50.
- **Vòng đời lưu trữ (Retention)**:
  - Giữ sản phẩm **60 ngày** (~18,000–21,000 SP text).
  - Quá hạn thì archive/expire an toàn; **KHÔNG xóa cứng** sản phẩm đã nằm trong đơn hàng.
- **Đơn hàng Admin**:
  - Endpoint `/api/admin/orders` hỗ trợ tối đa `5,000` đơn và lọc theo tham số `days`.
  - Giao diện admin mặc định lọc mốc ngắn (ví dụ `7 ngày`) và có `INDEX` trên `orders(created_at)`.
- **CRM, Tìm khách & Quảng cáo hợp pháp (chuẩn RODO/GDPR)**:
  - Form lead `Odbierz katalog hurtowy / Zamów próbki` lưu D1 (có đồng ý RODO).
  - Hàng đợi follow-up 1 click mở khung nhắn WhatsApp (`wa.me`) / Messenger tiếng Ba Lan (không bot spam).
  - Daily Marketing Kit cho `fb/mixhurtwolka` (không ghi giá/VAT 23% trong caption).
  - SEO / sitemap động không lộ giá công khai.
  - Tracking UTM + hook GA4 / Search Console / Meta Pixel (chỉ bật khi có ID thật).
  - Tùy chọn báo cáo ngắn hàng ngày qua Telegram Bot (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`).

---

## 4. Ràng buộc hạ tầng bắt buộc — 100% Free Tier (0đ/tháng)

- **Kiến trúc Zero-VPS**: Cloudflare Workers/Pages Free + D1 Database Free + GitHub Actions Cron Free.
- **Cấm bật dịch vụ trả phí**: Không VPS, không Workers Paid, không paid queue/API bên thứ ba (không WhatsApp Business API trả phí, không SMS/email gateway trả phí).
- **Ảnh & D1 Storage**:
  - KHÔNG lưu file ảnh / base64 trong D1 (tránh chạm trần 500 MB của D1 Free).
  - Ưu tiên URL ảnh trực tiếp từ nguồn (kèm fallback khi lỗi/chặn hotlink).
  - Chỉ dùng Cloudflare R2 nếu nguồn thực sự chặn hotlink — nếu dùng phải nén WebP ~80–150 KB/ảnh, giới hạn 1–2 ảnh/SP và tự dọn ảnh SP quá 60 ngày.
- **Hiệu năng & hạn mức**:
  - Delta/incremental upsert khi cào (bỏ qua SP không đổi, batch nhỏ), không ghi đè toàn bộ danh mục.
  - Cache trang chủ, catalog phân trang, `/nowosci-dnia`, `/bestsellery`, `/sitemap.xml` để giảm lượt đọc D1.
  - Gom tác vụ nặng (scraping, dedup, Daily Marketing Kit, dọn retention 60 ngày) vào GitHub Actions Cron, không chạy trong Worker request.

---

## 5. Môi trường làm việc ưu tiên

- Ưu tiên thao tác nhanh gọn chạy được trên **Windows CMD (`cmd.exe` / `curl.exe`)**.
- Báo cáo thẳng, trung thực bằng **tiếng Việt**, dẫn số liệu thật đã kiểm tra, không làm đẹp số liệu.
- Không tự ý chạy migration phá hủy dữ liệu, không xóa đơn hàng cũ, không chạy `wrangler deploy` live khi chưa được duyệt.
