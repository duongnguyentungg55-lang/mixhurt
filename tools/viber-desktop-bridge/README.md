# Mix Hurt Wolka — Viber Desktop Group Bridge

Vì Rakuten Viber **không hỗ trợ thêm bot/API vào Group Chat cá nhân thông thường** (và `viber.db` trên Viber Desktop bản mới được mã hóa), công cụ nhỏ này chạy ngay trên máy tính Windows/macOS đang mở Viber Desktop để đẩy tin nhắn & ảnh **chỉ từ các nhóm Viber** lên `https://mixhurtwolka.shop`.

## Cách dùng nhanh (không cần cài thư viện ngoài, chỉ cần Python 3)

1. Đăng nhập **Panel Admina** tại `https://mixhurtwolka.shop` → chọn tab **`Viber AI & Logo`**.
2. Bấm **`Pobierz skrypt Bridge (.py)`** để tải bản script đã điền sẵn `API URL` và `Bridge Token` của shop bạn (hoặc copy `Bridge Token` rồi chạy file `viber_bridge.py` ở thư mục này).
3. Chạy trên Windows / macOS:

```bash
python3 viber_bridge.py --token "MHW_VBR_TOKEN_CUA_BAN" --group-name "Nguồn Sỉ Wólka"
```

4. Mở **Viber Desktop** → vào **nhóm nguồn hàng**:
   - **Cách A:** Lưu ảnh từ nhóm Viber vào thư mục `ViberDownloads` (kèm copy nội dung tin nhắn nếu có).
   - **Cách B:** Copy (`Ctrl+C` / `Cmd+C`) tin nhắn mô tả giá/size + Copy ảnh trong nhóm Viber.
5. Bridge tự ghép tin + ảnh → Worker Cloudflare AI đọc chữ trên ảnh & tin nhắn → tự cộng % lợi nhuận → tự đóng logo `MIX HURT WOLKA` → tự đăng lên trang chủ!
