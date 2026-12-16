# DAILY_HOTHIT_WORKFLOW — Quy trình cập nhật sản phẩm Hot Hit / Bestseller hàng ngày

Mục tiêu: Xếp hạng và đề xuất sản phẩm "Hot Hit hôm nay" trên tab **Bestseller & FB Post** của Admin Panel mixhurtwolka.shop, dựa trên dữ liệu tương tác thực tế từ khách hàng và admin, đồng tránh đăng trùng bài lên Facebook Page.

---

## 1. Nguồn lấy sản phẩm Hot Hit

| Nguồn | Mô tả | Cách lấy |
|-------|-------|----------|
| **Tương tác trên mixhurtwolka.shop** | Lượt xem chi tiết sản phẩm, bấm thêm vào giỏ/hỏi giá WhatsApp, chọn đăng FB Post | Tự động ghi nhận qua API `POST /api/hothit/interaction` khi khách/admin tương tác trên web |
| **Link xu hướng từ người dùng** | Admin cung cấp link sản phẩm đang hot từ nhóm Viber, heslo, TikTok, FB | Thêm thủ công qua tab Bestseller & FB Post hoặc API `POST /api/admin/hothit/sources` |
| **Nguồn dự phòng: wolka-centrum.eu** | Nếu trên web chưa có sản phẩm hot, lấy từ wolka-centrum.eu (hurtownia Wólka Kosowska) | Admin duyệt web wolka-centrum.eu, chọn sản phẩm tương tự, thêm vào web qua admin panel (thêm sản phẩm mới với badge BESTSELLER/HIT SEZONU) |

---

## 2. Cấu trúc dữ liệu log

### Bảng `product_interactions` (D1)
| Cột | Kiểu | Mô tả |
|-----|------|-------|
| id | TEXT PK | ID duy nhất logs |
| product_id | TEXT | ID sản phẩm (FK → products.id) |
| action | TEXT | `view` \| `add_to_cart` \| `fb_post_prepare` \| `new_product_source` |
| source | TEXT | Nguồn: `shop`, `viber`, `admin_link`, `wolka_centrum` |
| meta_json | TEXT | JSON extra context (referrer, user agent, cartons, v.v.) |
| created_at | INTEGER | Timestamp ms |

### Bảng `product_hot_hit_daily` (D1)
| Cột | Kiểu | Mô tả |
|-----|------|-------|
| product_id | TEXT | ID sản phẩm |
| date_key | TEXT | YYYY-MM-DD (giờ Warsaw) |
| posted_to_fb | INTEGER | 0 = Chưa đăng, 1 = Đã đăng bài hôm nay |
| score_24h | REAL | Điểm tích lũy 24h gần nhất |
| score_7d | REAL | Điểm tích lũy 7 ngày gần nhất |
| rank_position | INTEGER | Vị trí xếp hạng (1 = hot nhất) |
| updated_at | INTEGER | Cập nhật lần cuối |

### Bảng `hothit_source_links` (D1)
| Cột | Kiểu | Mô tả |
|-----|------|-------|
| id | TEXT PK | ID duy nhất |
| title | TEXT | Tên sản phẩm/link |
| url | TEXT | Link tham khảo |
| source_type | TEXT | `manual` \| `wolka_centrum` \| `shop_interaction` |
| notes | TEXT | Ghi chú |
| created_at / updated_at | INTEGER | Timestamp |

---

## 3. Công thức tính điểm Hot Hit

Mỗi tương tác được trọng số như sau:

| Hành động (action) | Trọng số | Mô tả |
|--------------------|----------|-------|
| `view` | 1 | Xem chi tiết sản phẩm (quick view) |
| `add_to_cart` | 5 | Thêm vào giỏ / hỏi giá WhatsApp |
| `fb_post_prepare` | 10 | Chuẩn bị đăng FB Post |
| `new_product_source` | 3 | Thêm sản phẩm mới từ nguồn ngoài |

**Công thức điểm:**
- `score_24h` = Tổng trọng số tương tác trong 24h qua
- `score_7d` = Tổng trọng số tương tác trong 7 ngày qua
- Xếp hạng: Sắp xếp theo `score_7d` giảm dần, sau đó `score_24h`, sau đó thời gian tương tác gần nhất

Cập nhật điểm: Chạy `POST /api/admin/hothit/update` (qua nút "Cập nhật Hot Hit hôm nay" trong Admin Panel) mỗi ngày hoặc khi cần.

---

## 4. Trạng thái đăng bài

| Trạng thái | Ý nghĩa |
|------------|---------|
| `posted_to_fb = 0` | Chưa đăng bài hôm nay — có thể chọn đăng |
| `posted_to_fb = 1` | Đã đăng bài hôm nay — tránh đăng trùng |

Khi admin bấm **"Oznacz jako opublikowane"** (Đánh dấu đã đăng), hệ thống sẽ set `posted_to_fb = 1` cho ngày hiện tại, sản phẩm sẽ hiển thị mờ (opacity-70) và nút "Chuẩn bị đăng FB" bị vô hiệu hoá.

---

## 5. Các bước cập nhật hàng ngày

### Bước 1: Kiểm tra tương tác mới
Mở Admin Panel → Tab **📢 Bestseller & FB Post**. Hệ thống tự động tải danh sách sản phẩm BESTSELLER/HIT SEZONU đã được xếp hạng theo điểm Hot Hit.

### Bước 2: Cập nhật điểm Hot Hit
Bấm nút **"↻ Cập nhật Hot Hit hôm nay"** để tính toán lại điểm số dựa trên tương tác 24h/7d gần nhất. Danh sách sẽ được sắp xếp lại.

### Bước 3: Chuẩn bị đăng FB
Chọn sản phẩm chưa đăng (`posted_to_fb = 0`), bấm **"Chuẩn bị đăng FB"** để sao chép nội dung bài đăng (tên, giá, kích thước, link WhatsApp, hashtag).

### Bước 4: Đăng lên Facebook Page
Dán nội dung đã sao chép vào Facebook Page `fb/mixhurtwolka`, kèm ảnh sản phẩm từ web.

### Bước 5: Đánh dấu đã đăng
Quay lại Admin Panel, bấm **"Oznacz jako opublikowane"** (Đánh dấu đã đăng) cho sản phẩm đó. Sản phẩm sẽ không được hiển thị là "chưa đăng" trong ngày hôm nay.

---

## 6. API endpoints liên quan

| Endpoint | Phương thức | Mô tả | Auth |
|----------|-------------|-------|------|
| `POST /api/hothit/interaction` | POST | Ghi nhận tương tác khách hàng (view, add_to_cart, fb_post_prepare, new_product_source) | Không yêu cầu |
| `GET /api/admin/hothit/ranking?date=YYYY-MM-DD` | GET | Lấy danh sách sản phẩm Hot Hit xếp hạng theo ngày | Admin |
| `POST /api/admin/hothit/mark-posted` | POST | Đánh dấu sản phẩm đã đăng bài hôm nay | Admin |
| `POST /api/admin/hothit/update` | POST | Tính toán lại điểm Hot Hit (24h/7d) cho ngày hôm nay | Admin |
| `GET /api/admin/hothit/sources` | GET | Lấy danh sách link nguồn hot thủ công | Admin |
| `POST /api/admin/hothit/sources` | POST | Thêm link nguồn hot mới | Admin |

---

## 7. Ví dụ curl

```bash
# Cập nhật điểm Hot Hit hôm nay (cần đăng nhập admin, có cookie session)
curl -X POST https://mixhurtwolka.shop/api/admin/hothit/update \
  -H "Content-Type: application/json" \
  -b "mhw_admin_session=<token>"

# Lấy danh sách Hot Hit hôm nay
curl -X GET "https://mixhurtwolka.shop/api/admin/hothit/ranking?date=2026-12-16" \
  -b "mhw_admin_session=<token>"

# Đánh dấu sản phẩm đã đăng
curl -X POST https://mixhurtwolka.shop/api/admin/hothit/mark-posted \
  -H "Content-Type: application/json" \
  -b "mhw_admin_session=<token>" \
  -d '{"product_id": "p1", "posted": true}'
```

---

## 8. Lưu ý vận hành

- Chỉ chạy `POST /api/admin/hothit/update` **một lần mỗi ngày** (hoặc khi có tương tác mới lớn) để tránh quá tải D1.
- Nếu không có tương tác nào trong ngày, danh sách sẽ hiển thị sản phẩm có badge BESTSELLER/HIT SEZONU với điểm 0.
- Nguồn dự phòng `wolka-centrum.eu` chỉ được sử dụng khi web chưa có sản phẩm đủ để đăng FB.
- Không xóa dữ liệu `product_interactions` cũ — giữ lại ít nhất 30 ngày để tính điểm 7 ngày chính xác.
