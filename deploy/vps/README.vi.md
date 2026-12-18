# Cài Mixhurtwolka trên VPS (Ubuntu 22.04 / 24.04)

Chạy dưới quyền root/sudo trên VPS mới:

```bash
curl -fsSL https://raw.githubusercontent.com/duongnguyentungg55-lang/mixhurt/vps-deploy/deploy/vps/install.sh \
  | sudo CF_TUNNEL_TOKEN='<TOKEN_TUNNEL_CUA_BAN>' bash
```

Tuỳ chọn: chỉ định nhánh/cổng và có bật Hermes hay không:

```bash
sudo CF_TUNNEL_TOKEN='<TOKEN>' \
  REPO_URL=https://github.com/duongnguyentungg55-lang/mixhurt.git \
  BRANCH=vps-deploy APP_PORT=8787 ENABLE_HERMES=1 \
  bash deploy/vps/install.sh
```

## 1. Điền thông tin bí mật

Script tạo mẫu `/etc/mixhurt/mixhurt.env` (chmod 640). Mở file và điền giá trị thực:

```bash
sudo vi /etc/mixhurt/mixhurt.env
# ADMIN_PASSWORD=...
# BOT_API_TOKEN=...
# GEMINI_API_KEY=...
# FB_PAGE_TOKEN=...
# VIBER_BOT_TOKEN=...
# BRIDGE_TOKEN=...
```

Sau đó khởi động lại dịch vụ:

```bash
sudo systemctl restart mixhurt-web
```

## 2. Kiểm tra

```bash
sudo systemctl status mixhurt-web --no-pager
sudo systemctl status cloudflared --no-pager
curl -fsS http://127.0.0.1:8787/
```

## 3. Trỏ tên miền (bắt buộc làm trên Dashboard)

⚠️ **CẢNH BÁO DNS:** `mixhurtwolka.shop` và `www.mixhurtwolka.shop` hiện là **Custom Domains** của Worker trực tiếp (site trả về HTTP 200 hôm nay). Việc trỏ chúng sang Cloudflare Tunnel yêu cầu:

1. Vào **Workers & Pages → mixhurtwolka → Settings → Domains**, **xóa** hai Custom Domain này.
2. Vào **Zero Trust → Networks → Tunnels → VPS mixhurt-pl → Public Hostname**, thêm:
   - `mixhurtwolka.shop` → `http://localhost:8787`
   - `www.mixhurtwolka.shop` → `http://localhost:8787`

👉 **Khuyên dùng thử trước** bằng một subdomain như `vps.mixhurtwolka.shop` trước khi chuyển tên miền chính.

API token hiện tại **không có quyền Tunnel/DNS**, nên bước trên phải thực hiện thủ công trên Cloudflare Dashboard.

## 4. Tunnel

Mã tunnel: `4179ad99-a3d5-45ac-b8de-e3c695aac42a` (tên "VPS mixhurt-pl"). Token được truyền qua `CF_TUNNEL_TOKEN`. Sau khi cài, tunnel sẽ hiện `HEALTHY` và replica tăng từ 0 lên 1 trên Dashboard.

## 5. Lưu ý kỹ thuật

- Ứng dụng chạy bằng `wrangler dev` (workerd) trên cổng 127.0.0.1:8787, trạng thái D1 cục bộ lưu dưới `/var/lib/mixhurt`.
- D1 cục bộ là bản sao riêng, **khác** với D1 production. Nếu muốn nhập dữ liệu production, dùng `wrangler d1 export --remote` (cần token có quyền) rồi áp dụng cục bộ.
- Binding `AI` và `IMAGES` cần `CLOUDFLARE_API_TOKEN` / binding từ xa để hoạt động đầy đủ; cục bộ chỉ mô phỏng phần Worker.
- Không có `scraper.py`/`requirements.txt` trong repo → không cài dịch vụ Python nền (chỉ cài `python3-venv build-essential` nếu cần).
