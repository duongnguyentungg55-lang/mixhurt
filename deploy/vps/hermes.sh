#!/usr/bin/env bash
#
# deploy/vps/hermes.sh — Cài Hermes Agent + kỹ năng Cloudflare + dịch vụ systemd trên VPS Ubuntu/Debian.
# Chạy với quyền root/sudo:
#   curl -fsSL <link> | sudo HERMES_SETUP=1 bash
# Hoặc:
#   sudo bash deploy/vps/hermes.sh
set -euo pipefail

LOG_FILE="/var/log/hermes-setup.log"
HERMES_USER="hermes"
HERMES_HOME="/home/${HERMES_USER}"
HERMES_SERVICE="/etc/systemd/system/hermes-agent.service"
CLOUDFLARE_SKILLS_REPO="https://github.com/cloudflare/skills"

log() {
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*" | tee -a "${LOG_FILE}"
}

fail() {
  log "LỖI: $*"
  exit 1
}

# --- Yêu cầu chạy với sudo/root ---
if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
  fail "Script phải chạy với quyền sudo/root (ví dụ: sudo bash $0)"
fi

log "=== BẮT ĐẦU CÀI HERMES AGENT TRÊN VPS ==="

# --- 1. Cập nhật hệ thống và cài đặt các gói cần thiết ---
log "Bước 1: Cập nhật hệ thống và cài đặt dependencies..."
apt-get update -y || fail "apt-get update thất bại"
apt-get install -y curl ca-certificates gnupg git npm nodejs || fail "Cài dependencies thất bại"

# --- 2. Tạo user hermes (chạy dịch vụ không dùng root) ---
log "Bước 2: Tạo user hermes..."
if ! id -u "${HERMES_USER}" >/dev/null 2>&1; then
  useradd --system --create-home --shell /bin/bash "${HERMES_USER}" || fail "Tạo user hermes thất bại"
else
  log "User hermes đã tồn tại, bỏ qua."
fi

# --- 3. Cài Hermes Agent toàn cục ---
log "Bước 3: Cài Hermes Agent (npm)..."
if command -v hermes >/dev/null 2>&1; then
  log "Hermes Agent đã cài, bỏ qua."
else
  npm install -g @hermes-agent/hermes-cli 2>/dev/null || npm install -g hermes-agent || fail "Cài Hermes Agent qua npm thất bại"
fi

HERMES_BIN="$(command -v hermes || echo /usr/bin/hermes)"
log "Hermes Agent binary: ${HERMES_BIN}"

# --- 4. Cài Cloudflare Skills ---
log "Bước 4: Cài Cloudflare Skills..."
if [[ -d "${HERMES_HOME}/.hermes/skills/cloudflare" ]]; then
  log "Cloudflare Skills đã tồn tại, bỏ qua."
else
  mkdir -p "${HERMES_HOME}/.hermes/skills"
  cd "${HERMES_HOME}/.hermes/skills"
  git clone --depth 1 "${CLOUDFLARE_SKILLS_REPO}" cloudflare || fail "Clone Cloudflare Skills thất bại"
  chown -R "${HERMES_USER}:${HERMES_USER}" "${HERMES_HOME}/.hermes"
fi

# --- 5. Cấu hình MCP Cloudflare (nếu có công cụ manage_connections) ---
log "Bước 5: Đăng ký Cloudflare MCP server (mcp.cloudflare.com)..."
HERMES_MCP_DIR="${HERMES_HOME}/.hermes/mcp"
mkdir -p "${HERMES_MCP_DIR}"
cat > "${HERMES_MCP_DIR}/cloudflare.json" <<EOF
{
  "mcpServers": {
    "cloudflare": {
      "command": "npx",
      "args": ["-y", "@cloudflare/mcp-server-cloudflare"],
      "env": {}
    }
  }
}
EOF
chown "${HERMES_USER}:${HERMES_USER}" "${HERMES_MCP_DIR}/cloudflare.json"
chmod 600 "${HERMES_MCP_DIR}/cloudflare.json"
log "Đã ghi cấu hình MCP tại ${HERMES_MCP_DIR}/cloudflare.json"

# --- 6. Tạo file cấu hình Hermes ---
log "Bước 6: Tạo cấu hình Hermes Agent..."
mkdir -p "${HERMES_HOME}/.hermes/config"
cat > "${HERMES_HOME}/.hermes/config/config.yaml" <<EOF
# Hermes Agent config for VPS mixhurt-pl
profile: default
skills_dir: ${HERMES_HOME}/.hermes/skills
mcp_config: ${HERMES_MCP_DIR}/cloudflare.json
log_level: info
auto_push: false
EOF
chown "${HERMES_USER}:${HERMES_USER}" "${HERMES_HOME}/.hermes/config/config.yaml"

# --- 7. Tạo systemd service ---
log "Bước 7: Tạo dịch vụ systemd hermes-agent..."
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
Environment=HOME=${HERMES_USER_HOME}
Environment=HERMES_CONFIG=${HERMES_HOME}/.hermes/config/config.yaml
ExecStart=${HERMES_BIN} --config ${HERMES_HOME}/.hermes/config/config.yaml
Restart=always
RestartSec=5
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
EOF

# Sửa biến môi trường HOME trong service file (tránh placeholder)
sed -i "s#Environment=HOME=\${HERMES_USER_HOME}#Environment=HOME=${HERMES_HOME}#" "${HERMES_SERVICE}"

systemctl daemon-reload || fail "systemctl daemon-reload thất bại"
systemctl enable hermes-agent || fail "systemctl enable hermes-agent thất bại"
systemctl start hermes-agent || fail "systemctl start hermes-agent thất bại"

# --- 8. Kiểm tra trạng thái dịch vụ ---
log "Bước 8: Kiểm tra trạng thái hermes-agent..."
sleep 3
if systemctl is-active --quiet hermes-agent; then
  log "Dịch vụ hermes-agent đang chạy (active)."
else
  log "CẢNH BÁO: hermes-agent chưa active. Xem log: journalctl -u hermes-agent -n 50"
fi

log "=== HOÀN TẤT CÀI HERMES AGENT ==="
log "Kiểm tra dịch vụ: sudo systemctl status hermes-agent"
log "Xem log: sudo journalctl -u hermes-agent -f"
log "Cấu hình: ${HERMES_HOME}/.hermes/config/config.yaml"
log "MCP Cloudflare: ${HERMES_MCP_DIR}/cloudflare.json"
