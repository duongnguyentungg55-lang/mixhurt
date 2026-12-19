#!/usr/bin/env bash
#
# deploy/vps/install.sh — Cài toàn bộ stack mixhurtwolka trên VPS Ubuntu/Debian (chạy bằng root/sudo).
#
#   curl -fsSL <raw URL> | sudo CF_TUNNEL_TOKEN='<token>' bash
#   Hoặc: sudo CF_TUNNEL_TOKEN='<token>' REPO_URL=... BRANCH=vps-deploy APP_PORT=8787 ENABLE_HERMES=1 bash install.sh
#
set -euo pipefail

###############################################################################
# Cấu hình mặc định (có thể override qua biến môi trường)
###############################################################################
CF_TUNNEL_TOKEN="${CF_TUNNEL_TOKEN:?CF_TUNNEL_TOKEN là bắt buộc (ví dụ: sudo CF_TUNNEL_TOKEN='...' bash $0)}"
REPO_URL="${REPO_URL:-https://github.com/duongnguyentungg55-lang/mixhurt.git}"
BRANCH="${BRANCH:-vps-deploy}"
APP_PORT="${APP_PORT:-8787}"
ENABLE_HERMES="${ENABLE_HERMES:-1}"

APP_DIR="/opt/mixhurt"
STATE_DIR="/var/lib/mixhurt"
ENV_DIR="/etc/mixhurt"
ENV_FILE="${ENV_DIR}/mixhurt.env"
TUNNEL_ID="4179ad99-a3d5-45ac-b8de-e3c695aac42a"
LOG_FILE="/var/log/mixhurt-vps-install.log"

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*" | tee -a "${LOG_FILE}"; }
fail() { echo "[LỖI] $*" | tee -a "${LOG_FILE}"; exit 1; }

[[ "${EUID:-$(id -u)}" -eq 0 ]] || fail "Phải chạy với sudo/root."
command -v curl >/dev/null || fail "curl chưa cài trên hệ thống."

exec > >(tee -a "${LOG_FILE}") 2>&1

log "=== BẮT ĐẦU CÀI MIXHURTWOLKA VPS (branch ${BRANCH}) ==="

###############################################################################
# 1. Cập nhật hệ thống + gói cơ bản
###############################################################################
log "[1/10] Cập nhật hệ thống và cài gói cơ bản..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get upgrade -y
# Đồng bộ múi giờ theo Warszawa (Poland) — tránh sai lệch giờ SSL, cronjob và xác thực token API.
timedatectl set-timezone Europe/Warsaw || log "CẢNH BÁO: timedatectl không thiết lập được múi giờ (tiếp tục cài đặt)."
apt-get install -y git curl ufw fail2ban unattended-upgrades python3-venv build-essential ca-certificates gnupg

###############################################################################
# 1.5. Swap 2GB (idempotent) + vm.swappiness=10
###############################################################################
log "[1.5/10] Kiểm tra/tạo Swap 2GB..."
if ! grep -qF '/swapfile' < <(swapon --show --noheadings 2>/dev/null); then
  if [[ ! -f /swapfile ]]; then
    fallocate -l 2G /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none
    chmod 600 /swapfile
    mkswap /swapfile >/dev/null
  fi
  swapon /swapfile
  grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  log "Đã tạo và gắn /swapfile 2GB."
else
  log "Swap /swapfile đã tồn tại, bỏ qua."
fi
grep -q '^vm.swappiness' /etc/sysctl.conf 2>/dev/null \
  && sed -i 's/^vm.swappiness.*/vm.swappiness=10/' /etc/sysctl.conf \
  || echo 'vm.swappiness=10' >> /etc/sysctl.conf
sysctl vm.swappiness=10 >/dev/null 2>&1 || true

###############################################################################
# 1.6. Giữ log journald (SystemMaxUse=200M, MaxRetentionSec=14day)
###############################################################################
log "[1.6/10] Giới hạn dung lượng log journald..."
install -d -m 0755 /etc/systemd/journald.conf.d
cat > /etc/systemd/journald.conf.d/limit.conf <<'EOF'
[Journal]
SystemMaxUse=200M
MaxRetentionSec=14day
EOF
systemctl restart systemd-journald 2>/dev/null || log "CẢNH BÁO: không restart được systemd-journald (tiếp tục cài đặt)."

###############################################################################
# 2. Node.js 22 qua NodeSource
###############################################################################
log "[2/10] Cài Node.js 22 (NodeSource)..."
if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | cut -d. -f1 | tr -d 'v')" -lt 22 ]]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
log "Node: $(node -v) | npm: $(npm -v)"

###############################################################################
# 3. Tạo system user mixhurt
###############################################################################
log "[3/10] Tạo system user mixhurt..."
id -u mixhurt >/dev/null 2>&1 || useradd --system --create-home --shell /usr/sbin/nologin mixhurt
install -d -o mixhurt -g mixhurt -m 2775 "${APP_DIR}"
install -d -o mixhurt -g mixhurt -m 0755 "${STATE_DIR}" "${ENV_DIR}"

###############################################################################
# 4. Tường lửa UFW (mở SSH thực tế TRƯỚC khi chặn incoming)
###############################################################################
log "[4/10] Cấu hình UFW..."
# Phát hiện cổng SSH thực tế từ /etc/ssh/sshd_config (mặc định 22 nếu không tìm thấy)
SSH_PORT=$(grep -E '^\s*Port\s+' /etc/ssh/sshd_config 2>/dev/null | awk '{print $2}' | head -1)
SSH_PORT="${SSH_PORT:-22}"
ufw allow "${SSH_PORT}/tcp" || true
ufw allow OpenSSH || true
ufw default deny incoming
ufw default allow outgoing
ufw --force enable
ufw status | tee -a "${LOG_FILE}"

###############################################################################
# 5. Clone/pull repo
###############################################################################
log "[5/10] Clone repository về ${APP_DIR}..."
if [[ -d "${APP_DIR}/.git" ]]; then
  cd "${APP_DIR}"
  git fetch origin
  git checkout -B "${BRANCH}" "origin/${BRANCH}" 2>/dev/null || git checkout -B "${BRANCH}"
  git pull origin "${BRANCH}" || true
else
  git clone --depth 1 --filter=blob:none --branch "${BRANCH}" "${REPO_URL}" "${APP_DIR}"
  cd "${APP_DIR}"
  git checkout -B "${BRANCH}" "origin/${BRANCH}" 2>/dev/null || true
fi
log "Repo tại $(git rev-parse --short HEAD) branch ${BRANCH}"

###############################################################################
# 6. Môi trường bí mật /etc/mixhurt/mixhurt.env (mẫu, chmod 640)
###############################################################################
log "[6/10] Tạo file mẫu bí mật ${ENV_FILE}..."
if [[ ! -f "${ENV_FILE}" ]]; then
  cat > "${ENV_FILE}" <<EOF
# Môi trường bí mật cho Worker mixhurtwolka (chạy cục bộ trên VPS).
# Điền giá trị thực vào từng biến, rồi chạy: sudo systemctl restart mixhurt-web
# Các giá trị dưới đây là placeholder — để trống nếu chưa có.
ADMIN_PASSWORD=
BOT_API_TOKEN=
GEMINI_API_KEY=
FB_PAGE_TOKEN=
VIBER_BOT_TOKEN=
BRIDGE_TOKEN=
EOF
fi
chown root:mixhurt "${ENV_FILE}"
chmod 640 "${ENV_FILE}"

# Sinh .dev.vars cho wrangler dev từ env file (bỏ comment và dòng trống)
DEV_VARS="${APP_DIR}/.dev.vars"
grep -v '^\s*#' "${ENV_FILE}" | grep -v '^\s*$' > "${DEV_VARS}" || true
chown mixhurt:mixhurt "${DEV_VARS}"
chmod 600 "${DEV_VARS}"

###############################################################################
# 7. Cài dependencies + build
###############################################################################
log "[7/10] Cài npm dependencies và build..."
cd "${APP_DIR}"
npm ci
npm run build   # node scripts/check-inline-js.mjs && vite build
log "Build hoàn tất."

###############################################################################
# 8. Áp dụng migration D1 cục bộ (local state dưới /var/lib/mixhurt)
###############################################################################
log "[8/10] Áp dụng migration D1 cục bộ..."
# Trỏ state wrangler về /var/lib/mixhurt để giữ dữ liệu sau khi cài lại
ln -sfn "${STATE_DIR}/.wrangler" "${APP_DIR}/.wrangler"
chown -R mixhurt:mixhurt "${STATE_DIR}" 2>/dev/null || true
chown -R mixhurt:mixhurt "${APP_DIR}/.wrangler" 2>/dev/null || true
WRANGLER_BIN="${APP_DIR}/node_modules/.bin/wrangler"
"${WRANGLER_BIN}" d1 migrations apply DB --local || log "CẢNH BÁO: migration D1 local chưa áp dụng được (có thể DB đã có sẵn)."

###############################################################################
# 9. Cài cloudflared từ kho APT chính thức + dịch vụ tunnel
###############################################################################
log "[9/10] Cài cloudflared từ kho APT Cloudflare..."
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://pkg.cloudflare.com/cloudflare-public-v2.gpg | tee /etc/apt/keyrings/cloudflare-public-v2.gpg > /dev/null
echo "deb [signed-by=/etc/apt/keyrings/cloudflare-public-v2.gpg] https://pkg.cloudflare.com/cloudflared any main" | tee /etc/apt/sources.list.d/cloudflared.list
apt-get update -y
apt-get install -y cloudflared
cloudflared --version
cloudflared service install "${CF_TUNNEL_TOKEN}"
systemctl enable --now cloudflared
log "Cloudflare Tunnel 'VPS mixhurt-pl' (ID ${TUNNEL_ID}) đã cài."

###############################################################################
# 10. Systemd units + hermes (tùy chọn)
###############################################################################
log "[10/10] Cài systemd units..."

WRANGLER_BIN_ABS="${APP_DIR}/node_modules/.bin/wrangler"

# Sinh file systemd từ template commit trong repo
sed -e "s#{{APP_DIR}}#${APP_DIR}#g" \
    -e "s#{{WRANGLER_BIN}}#${WRANGLER_BIN_ABS}#g" \
    -e "s#{{APP_PORT}}#${APP_PORT}#g" \
    -e "s#{{ENV_FILE}}#${ENV_FILE}#g" \
    -e "s#{{STATE_DIR}}#${STATE_DIR}#g" \
    "${APP_DIR}/deploy/vps/systemd/mixhurt-web.service" \
    > /etc/systemd/system/mixhurt-web.service

systemctl daemon-reload
systemctl enable --now mixhurt-web

if [[ "${ENABLE_HERMES}" == "1" ]]; then
  if [[ -f "${APP_DIR}/deploy/vps/hermes.sh" ]]; then
    log "Gọi deploy/vps/hermes.sh (cài Hermes Agent + Cloudflare skills)..."
    bash "${APP_DIR}/deploy/vps/hermes.sh" || log "CẢNH BÁO: hermes.sh thoát mã khác 0 (xem /var/log/hermes-setup.log)."
  else
    log "CẢNH BÁO: không tìm thấy ${APP_DIR}/deploy/vps/hermes.sh, bỏ qua Hermes."
  fi
fi

###############################################################################
# Kết quả cuối
###############################################################################
log "=== KIỂM TRA TRẠNG THÁI DỊCH VỤ ==="
systemctl status mixhurt-web --no-pager || true
systemctl status cloudflared --no-pager || true
if [[ "${ENABLE_HERMES}" == "1" ]]; then systemctl status hermes-agent --no-pager || true; fi

log "=== KIỂM TRA CỔNG ỨNG DỤNG ${APP_PORT} ==="
sleep 5
if curl -fsS "http://127.0.0.1:${APP_PORT}/" >/dev/null 2>&1; then
  echo ""
else
  log "CẢNH BÁO: curl http://127.0.0.1:${APP_PORT}/ chưa phản hồi (ứng dụng chưa sẵn sàng)."
fi

log "=== HOÀN TẤT ==="
log "File bí mật: ${ENV_FILE} (chmod 640, điền giá trị thực rồi restart mixhurt-web)"
log "DNS: mixhurtwolka.shop và www hiện là Custom Domains của Worker (trả về 200 hôm nay)."
log "Trước khi trỏ sang tunnel, xóa Custom Domains ở Workers & Pages → mixhurtwolka → Settings → Domains,"
log "rồi thêm Public Hostname ở Zero Trust → Networks → Tunnels → VPS mixhurt-pl → Public Hostname"
log "(mixhurtwolka.shop và www → http://localhost:${APP_PORT}). Khuyên dùng thử vps.mixhurtwolka.shop trước."
log "Lưu API token chưa có quyền Tunnel/DNS → bước DNS phải làm trên dashboard."
