#!/usr/bin/env bash
#
# deploy/vps/hermes.sh — Cài Hermes Agent + Cloudflare skills + dịch vụ systemd trên VPS Ubuntu/Debian.
# Chạy với quyền root/sudo (được gọi từ install.sh khi ENABLE_HERMES=1).
#   sudo bash deploy/vps/hermes.sh
set -euo pipefail

###############################################################################
# Cấu hình
###############################################################################
LOG_FILE="/var/log/hermes-setup.log"
HERMES_USER="hermes"
HERMES_HOME="/home/${HERMES_USER}"
HERMES_SERVICE="/etc/systemd/system/hermes-agent.service"
HERMES_ENV_FILE="/etc/hermes/hermes.env"
CLOUDFLARE_SKILLS_REPO="https://github.com/cloudflare/skills"

log() {
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*" | tee -a "${LOG_FILE}"
}

fail() {
  echo "[LỖI] $*" | tee -a "${LOG_FILE}"
  exit 1
}

###############################################################################
# Yêu cầu chạy với sudo/root
###############################################################################
[[ "${EUID:-$(id -u)}" -eq 0 ]] || fail "Phải chạy với quyền sudo/root (ví dụ: sudo bash $0)"

log "=== BẮT ĐẦU CÀI HERMES AGENT TRÊN VPS ==="

###############################################################################
# 1. Cập nhật hệ thống + cài dependencies cơ bản
###############################################################################
log "Bước 1: Cập nhật hệ thống và cài dependencies..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl ca-certificates gnupg git

###############################################################################
# 2. Tạo system user hermes (chạy dịch vụ không dùng root)
###############################################################################
log "Bước 2: Tạo user hermes..."
if ! id -u "${HERMES_USER}" >/dev/null 2>&1; then
  useradd --system --create-home --shell /bin/bash "${HERMES_USER}"
  log "Đã tạo user ${HERMES_USER}."
else
  log "User ${HERMES_USER} đã tồn tại, bỏ qua."
fi
install -d -o "${HERMES_USER}" -g "${HERMES_USER}" -m 0755 "${HERMES_HOME}"

###############################################################################
# 3. Cài Hermes Agent qua installer chính thức (Nous Research)
#    https://hermes-agent.nousresearch.com/install.sh
###############################################################################
log "Bước 3: Cài Hermes Agent (installer chính thức)..."
HERMES_BIN="${HERMES_HOME}/.hermes/bin/hermes"
if [[ -x "${HERMES_BIN}" ]] || command -v hermes >/dev/null 2>&1; then
  log "Hermes Agent đã cài, bỏ qua."
else
  log "Chạy installer chính thức dưới user ${HERMES_USER}..."
  sudo -u "${HERMES_USER}" HOME="${HERMES_HOME}" bash -c \
    'curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash'
fi

# Xác định đường dẫn binary sau khi cài
if [[ -x "${HERMES_BIN}" ]]; then
  :
elif command -v hermes >/dev/null 2>&1; then
  HERMES_BIN="$(command -v hermes)"
else
  fail "Không tìm thấy binary hermes sau khi cài."
fi
log "Hermes binary: ${HERMES_BIN}"

###############################################################################
# 4. Cài Cloudflare Skills (~/.hermes/skills/ là thư mục nguồn chân chính)
###############################################################################
log "Bước 4: Cài Cloudflare Skills..."
SKILLS_DIR="${HERMES_HOME}/.hermes/skills"
if [[ -d "${SKILLS_DIR}/cloudflare" ]]; then
  log "Cloudflare Skills đã tồn tại, bỏ qua."
else
  install -d -o "${HERMES_USER}" -g "${HERMES_USER}" -m 0755 "${SKILLS_DIR}"
  sudo -u "${HERMES_USER}" HOME="${HERMES_HOME}" git clone --depth 1 \
    "${CLOUDFLARE_SKILLS_REPO}" "${SKILLS_DIR}/cloudflare"
  log "Đã clone Cloudflare Skills vào ${SKILLS_DIR}/cloudflare."
fi
chown -R "${HERMES_USER}:${HERMES_USER}" "${HERMES_HOME}/.hermes"

###############################################################################
# 5. Cấu hình MCP Cloudflare (remote server, không cần token cục bộ)
###############################################################################
log "Bước 5: Đăng ký Cloudflare MCP server..."
MCP_DIR="${HERMES_HOME}/.hermes/mcp"
install -d -o "${HERMES_USER}" -g "${HERMES_USER}" -m 0755 "${MCP_DIR}"
cat > "${MCP_DIR}/cloudflare.json" <<'EOF'
{
  "mcpServers": {
    "cloudflare-api": {
      "url": "https://mcp.cloudflare.com/mcp"
    }
  }
}
EOF
chown "${HERMES_USER}:${HERMES_USER}" "${MCP_DIR}/cloudflare.json"
chmod 600 "${MCP_DIR}/cloudflare.json"
log "Đã ghi cấu hình MCP tại ${MCP_DIR}/cloudflare.json"

###############################################################################
# 6. File mẫu bí mật /etc/hermes/hermes.env (chmod 600, không in giá trị)
###############################################################################
log "Bước 6: Tạo file mẫu bí mật ${HERMES_ENV_FILE}..."
install -d -o root -g "${HERMES_USER}" -m 0755 /etc/hermes
if [[ ! -f "${HERMES_ENV_FILE}" ]]; then
  cat > "${HERMES_ENV_FILE}" <<'EOF'
# Môi trường bí mật cho Hermes Agent (VPS mixhurt-pl).
# Điền giá trị thực vào từng biến, rồi chạy: sudo systemctl restart hermes-agent
# Các giá trị dưới đây là placeholder — để trống nếu chưa có.

# Khóa API cho nhà cung cấp mô hình (ví dụ: Nous Portal, OpenRouter, ...)
HERMES_MODEL_PROVIDER_API_KEY=

# Token API Cloudflare (cần cho AI / IMAGES bindings và các thao tác qua MCP)
CLOUDFLARE_API_TOKEN=

# Token nhắn tin (tuỳ chọn, cấu hình qua: hermes gateway setup)
TELEGRAM_BOT_TOKEN=
DISCORD_BOT_TOKEN=
SLACK_BOT_TOKEN=
EOF
fi
chown root:"${HERMES_USER}" "${HERMES_ENV_FILE}"
chmod 600 "${HERMES_ENV_FILE}"

###############################################################################
# 7. Tạo file cấu hình Hermes Agent (~/.hermes/config.yaml)
###############################################################################
log "Bước 7: Tạo cấu hình Hermes Agent..."
CONFIG_DIR="${HERMES_HOME}/.hermes/config"
install -d -o "${HERMES_USER}" -g "${HERMES_USER}" -m 0755 "${CONFIG_DIR}"
cat > "${CONFIG_DIR}/config.yaml" <<EOF
# Hermes Agent config for VPS mixhurt-pl
profile: default
skills_dir: ${SKILLS_DIR}
mcp_config: ${MCP_DIR}/cloudflare.json
log_level: info
EOF
chown "${HERMES_USER}:${HERMES_USER}" "${CONFIG_DIR}/config.yaml"

###############################################################################
# 8. Tạo dịch vụ systemd hermes-agent (chạy foreground, systemd監督)
###############################################################################
log "Bước 8: Tạo dịch vụ systemd hermes-agent..."
cat > "${HERMES_SERVICE}" <<EOF
[Unit]
Description=Hermes Agent (VPS mixhurt-pl)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${HERMES_USER}
Group=${HERMES_USER}
WorkingDirectory=${HERMES_HOME}
EnvironmentFile=${HERMES_ENV_FILE}
Environment=HOME=${HERMES_HOME}
Environment=HERMES_HOME=${HERMES_HOME}
ExecStart=${HERMES_BIN} gateway
Restart=always
RestartSec=5
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable hermes-agent
if ! systemctl start hermes-agent; then
  log "CẢNH BÁO: hermes-agent chưa start. Xem log: journalctl -u hermes-agent -n 50"
fi

###############################################################################
# 9. Kiểm tra trạng thái dịch vụ
###############################################################################
log "Bước 9: Kiểm tra trạng thái hermes-agent..."
sleep 3
if systemctl is-active --quiet hermes-agent; then
  log "Dịch vụ hermes-agent đang chạy (active)."
else
  log "CẢNH BÁO: hermes-agent chưa active. Xem log: journalctl -u hermes-agent -n 50"
fi

log "=== HOÀN TẤT CÀI HERMES AGENT ==="
log "Kiểm tra dịch vụ: sudo systemctl status hermes-agent"
log "Xem log: sudo journalctl -u hermes-agent -f"
log "Cấu hình: ${CONFIG_DIR}/config.yaml"
log "MCP Cloudflare: ${MCP_DIR}/cloudflare.json"
log "File bí mật: ${HERMES_ENV_FILE} (chmod 600, điền giá trị thực rồi restart)"
