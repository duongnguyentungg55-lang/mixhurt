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
APP_DIR="${APP_DIR:-/opt/mixhurt}"
HERMES_USER="hermes"
HERMES_OS_HOME="/home/${HERMES_USER}"
HERMES_HOME="${HERMES_OS_HOME}/.hermes"
HERMES_SERVICE="/etc/systemd/system/hermes-agent.service"
HERMES_ENV_FILE="/etc/hermes/hermes.env"
CLOUDFLARE_SKILLS_REPO="https://github.com/cloudflare/skills"
CLOUDFLARE_ACCOUNT_ID_DEFAULT="a291a7113f8ea05e881dc57d3c3496f8"
# Chế độ không tốn token:
#   free-cloud (mặc định): OpenRouter :free -> openrouter/free -> NVIDIA NIM -> Gemini free tier
#   ollama: chạy local 100% offline không cần API key (khuyến nghị RAM >= 16GB hoặc có GPU)
HERMES_MODE="${HERMES_MODE:-free-cloud}"
INSTALL_OLLAMA="${INSTALL_OLLAMA:-0}"
OLLAMA_MODEL="${OLLAMA_MODEL:-qwen3:8b}"
FORCE_HERMES_CONFIG="${FORCE_HERMES_CONFIG:-0}"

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

case "${HERMES_MODE}" in
  free-cloud|ollama) ;;
  *) fail "HERMES_MODE không hợp lệ: ${HERMES_MODE} (chỉ chấp nhận: free-cloud | ollama)" ;;
esac

log "=== BẮT ĐẦU CÀI HERMES AGENT TRÊN VPS (mode=${HERMES_MODE}) ==="

###############################################################################
# 1. Cập nhật hệ thống + cài dependencies cơ bản
###############################################################################
log "Bước 1: Cập nhật hệ thống và cài dependencies..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl ca-certificates gnupg git

###############################################################################
# 2. Tạo system user hermes + cấp quyền nhóm mixhurt để sửa repo cục bộ
###############################################################################
log "Bước 2: Tạo user hermes và cấu hình quyền..."
if ! id -u "${HERMES_USER}" >/dev/null 2>&1; then
  useradd --system --create-home --shell /bin/bash "${HERMES_USER}"
  log "Đã tạo user ${HERMES_USER}."
else
  log "User ${HERMES_USER} đã tồn tại, bỏ qua."
fi
install -d -o "${HERMES_USER}" -g "${HERMES_USER}" -m 0755 "${HERMES_OS_HOME}" "${HERMES_HOME}"
if getent group mixhurt >/dev/null 2>&1; then
  usermod -aG mixhurt "${HERMES_USER}"
  log "Đã thêm user ${HERMES_USER} vào nhóm mixhurt để truy cập ${APP_DIR}."
fi
sudo -u "${HERMES_USER}" HOME="${HERMES_OS_HOME}" git config --global --add safe.directory "${APP_DIR}" || true

###############################################################################
# 3. Cài Hermes Agent qua installer chính thức (Nous Research)
#    https://hermes-agent.nousresearch.com/install.sh
###############################################################################
log "Bước 3: Cài Hermes Agent (installer chính thức)..."
HERMES_BIN=""
for candidate in "${HERMES_OS_HOME}/.local/bin/hermes" "${HERMES_HOME}/bin/hermes"; do
  if [[ -x "${candidate}" ]]; then
    HERMES_BIN="${candidate}"
    break
  fi
done
if [[ -z "${HERMES_BIN}" ]] && command -v hermes >/dev/null 2>&1; then
  HERMES_BIN="$(command -v hermes)"
fi

if [[ -n "${HERMES_BIN}" ]]; then
  log "Hermes Agent đã cài (${HERMES_BIN}), bỏ qua."
else
  log "Chạy installer chính thức dưới user ${HERMES_USER}..."
  sudo -u "${HERMES_USER}" HOME="${HERMES_OS_HOME}" HERMES_HOME="${HERMES_HOME}" bash -c \
    'curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash'
  for candidate in "${HERMES_OS_HOME}/.local/bin/hermes" "${HERMES_HOME}/bin/hermes"; do
    if [[ -x "${candidate}" ]]; then
      HERMES_BIN="${candidate}"
      break
    fi
  done
  if [[ -z "${HERMES_BIN}" ]] && command -v hermes >/dev/null 2>&1; then
    HERMES_BIN="$(command -v hermes)"
  fi
fi

[[ -n "${HERMES_BIN}" ]] || fail "Không tìm thấy binary hermes sau khi cài."
log "Hermes binary: ${HERMES_BIN}"

###############################################################################
# 3b. (Tuỳ chọn) Cài Ollama local với context 65536 cho chế độ offline 0đ
###############################################################################
if [[ "${INSTALL_OLLAMA}" == "1" ]]; then
  log "Bước 3b: Cài đặt Ollama local (context length 65536)..."
  TOTAL_MEM_MB=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo 2>/dev/null || echo 0)
  if [[ "${TOTAL_MEM_MB}" -lt 16000 ]]; then
    log "CẢNH BÁO: VPS chỉ có ${TOTAL_MEM_MB}MB RAM. Ollama với context 64k sẽ chạy rất chậm hoặc OOM; khuyên dùng HERMES_MODE=free-cloud."
  fi
  if ! command -v ollama >/dev/null 2>&1; then
    curl -fsSL https://ollama.com/install.sh | sh
  fi
  install -d -m 0755 /etc/systemd/system/ollama.service.d
  cat > /etc/systemd/system/ollama.service.d/context.conf <<'EOF'
[Service]
Environment="OLLAMA_HOST=127.0.0.1:11434"
Environment="OLLAMA_CONTEXT_LENGTH=65536"
EOF
  systemctl daemon-reload
  systemctl enable --now ollama
  ollama pull "${OLLAMA_MODEL}" || log "CẢNH BÁO: Không pull được model ${OLLAMA_MODEL}. Thử lại: ollama pull ${OLLAMA_MODEL}"
fi

###############################################################################
# 4. Cài Cloudflare Skills ($HERMES_HOME/skills/ là thư mục nguồn chân chính)
###############################################################################
log "Bước 4: Cài Cloudflare Skills..."
SKILLS_DIR="${HERMES_HOME}/skills"
if [[ -d "${SKILLS_DIR}/cloudflare" ]]; then
  log "Cloudflare Skills đã tồn tại, bỏ qua."
else
  install -d -o "${HERMES_USER}" -g "${HERMES_USER}" -m 0755 "${SKILLS_DIR}"
  sudo -u "${HERMES_USER}" HOME="${HERMES_OS_HOME}" git clone --depth 1 \
    "${CLOUDFLARE_SKILLS_REPO}" "${SKILLS_DIR}/cloudflare"
  log "Đã clone Cloudflare Skills vào ${SKILLS_DIR}/cloudflare."
fi
chown -R "${HERMES_USER}:${HERMES_USER}" "${HERMES_HOME}"

###############################################################################
# 5. Lưu mẫu cấu hình MCP Cloudflare (chỉ tham khảo — VPS headless nên dùng wrangler CLI)
###############################################################################
log "Bước 5: Ghi mẫu MCP Cloudflare..."
MCP_DIR="${HERMES_HOME}/mcp"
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
log "LƯU Ý: mcp.cloudflare.com yêu cầu browser OAuth (không chạy headless trên VPS). Dùng wrangler CLI với CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID."

###############################################################################
# 6. File mẫu bí mật /etc/hermes/hermes.env (chmod 640, không ghi đè file đã có)
###############################################################################
log "Bước 6: Tạo file mẫu bí mật ${HERMES_ENV_FILE}..."
install -d -o root -g "${HERMES_USER}" -m 0755 /etc/hermes
if [[ ! -f "${HERMES_ENV_FILE}" ]]; then
  cat > "${HERMES_ENV_FILE}" <<EOF
# Môi trường bí mật cho Hermes Agent (VPS mixhurt-pl — cấu hình KHÔNG TỐN TOKEN).
# Điền ít nhất 1 khóa miễn phí bên dưới (không cần nếu dùng HERMES_MODE=ollama),
# rồi chạy: sudo systemctl restart hermes-agent

# 1) OpenRouter Free Tier (0 USD, không cần thẻ — https://openrouter.ai/keys)
#    Giới hạn miễn phí: 20 req/phút, 50 req/ngày (1.000 req/ngày nếu tài khoản từng nạp >= 10 USD).
OPENROUTER_API_KEY=

# 2) NVIDIA Build / NIM (khóa miễn phí — https://build.nvidia.com/settings/api-keys)
NVIDIA_API_KEY=

# 3) Google AI Studio Gemini API Free Tier (tuỳ chọn — có thể dùng chung khóa miễn phí riêng)
GEMINI_API_KEY=

# Cloudflare (dùng API token GIỚI HẠN QUYỀN — không dùng token toàn quyền)
CLOUDFLARE_ACCOUNT_ID=${CLOUDFLARE_ACCOUNT_ID_DEFAULT}
CLOUDFLARE_API_TOKEN=

# Token nhắn tin (tuỳ chọn, không bắt buộc — cấu hình qua: hermes gateway setup)
TELEGRAM_BOT_TOKEN=
DISCORD_BOT_TOKEN=
SLACK_BOT_TOKEN=
EOF
else
  log "${HERMES_ENV_FILE} đã tồn tại, giữ nguyên để không ghi đè bí mật."
fi
chown root:"${HERMES_USER}" "${HERMES_ENV_FILE}"
chmod 640 "${HERMES_ENV_FILE}"

###############################################################################
# 7. Tạo file cấu hình Hermes Agent (~/.hermes/config.yaml — đường dẫn chuẩn)
###############################################################################
log "Bước 7: Tạo cấu hình Hermes Agent tại ${HERMES_HOME}/config.yaml..."
CONFIG_FILE="${HERMES_HOME}/config.yaml"
if [[ -f "${CONFIG_FILE}" && "${FORCE_HERMES_CONFIG}" != "1" ]]; then
  log "${CONFIG_FILE} đã tồn tại, giữ nguyên (đặt FORCE_HERMES_CONFIG=1 nếu muốn ghi đè)."
else
  if [[ -f "${CONFIG_FILE}" ]]; then
    cp "${CONFIG_FILE}" "${CONFIG_FILE}.bak.$(date +%s)"
  fi
  if [[ "${HERMES_MODE}" == "ollama" ]]; then
    cat > "${CONFIG_FILE}" <<EOF
# Hermes Agent config — chế độ 100% LOCAL (Ollama, 0đ token, không giới hạn request/ngày)
# Yêu cầu Ollama chạy với OLLAMA_CONTEXT_LENGTH=65536 (không chỉnh được qua API).
providers:
  ollama:
    api: http://127.0.0.1:11434/v1

model:
  provider: custom:ollama
  default: ${OLLAMA_MODEL}

# Fallback dự phòng miễn phí trên cloud (tự kích hoạt nếu Ollama tắt hoặc lỗi; chỉ dùng khi đã điền key)
fallback_providers:
  - provider: gemini
    model: gemini-3.8-flash
  - provider: openrouter
    model: deepseek/deepseek-v4.1-flash-1214:free
  - provider: openrouter
    model: nvidia/nemotron-3-ultra-550b-a55b:free
  - provider: openrouter
    model: qwen/qwen3.8-27b:free
  - provider: openrouter
    model: openrouter/free
  - provider: nvidia
    model: nvidia/nemotron-3-ultra-550b-a55b

# Khi đã chọn model.provider, chế độ 'auto' chỉ đi theo main -> fallback_providers -> bỏ qua (cảnh báo),
# không bao giờ tự động gọi nhà cung cấp trả phí khác.
auxiliary:
  vision: { provider: "auto" }
  compression: { provider: "auto" }
  mcp: { provider: "auto" }
  approval: { provider: "auto" }
  title_generation: { provider: "auto" }
  review: { provider: "auto" }
  triage_specifier: { provider: "auto" }

terminal:
  cwd: ${APP_DIR}

log_level: info
EOF
  else
    cat > "${CONFIG_FILE}" <<EOF
# Hermes Agent config — chế độ FREE CLOUD (0đ token, phù hợp VPS RAM thấp)
# QUAN TRỌNG: Model OpenRouter BẮT BUỘC giữ hậu tố ':free' (hoặc 'openrouter/free') để không bị tính phí.
model:
  provider: gemini
  default: gemini-3.8-flash

# Chuỗi fallback CHỈ GỒM nhà cung cấp miễn phí (tự bỏ qua entry chưa điền key).
fallback_providers:
  - provider: openrouter
    model: deepseek/deepseek-v4.1-flash-1214:free
  - provider: openrouter
    model: nvidia/nemotron-3-ultra-550b-a55b:free
  - provider: openrouter
    model: qwen/qwen3.8-27b:free
  - provider: openrouter
    model: openrouter/free
  - provider: nvidia
    model: nvidia/nemotron-3-ultra-550b-a55b
  # Tuỳ chọn: Cloudflare Workers AI (miễn phí 10.000 neurons/ngày — DÙNG CHUNG quota với Worker production;
  # chỉ bật nếu tài khoản ở gói Workers Free hoặc chấp nhận quota chung):
  # - provider: custom
  #   model: "@cf/zai-org/glm-5.3"
  #   base_url: "https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID_DEFAULT}/ai/v1"
  #   key_env: CLOUDFLARE_API_TOKEN
  # Tuỳ chọn: Ollama local (nếu đã cài Ollama với OLLAMA_CONTEXT_LENGTH=65536):
  # - provider: custom
  #   model: ${OLLAMA_MODEL}
  #   base_url: http://127.0.0.1:11434/v1

# Khi đã chọn model.provider, chế độ 'auto' chỉ đi theo main -> fallback_providers -> bỏ qua (cảnh báo),
# không bao giờ tự động gọi nhà cung cấp trả phí khác.
auxiliary:
  vision: { provider: "auto" }
  compression: { provider: "auto" }
  mcp: { provider: "auto" }
  approval: { provider: "auto" }
  title_generation: { provider: "auto" }
  review: { provider: "auto" }
  triage_specifier: { provider: "auto" }

terminal:
  cwd: ${APP_DIR}

log_level: info
EOF
  fi
  chown "${HERMES_USER}:${HERMES_USER}" "${CONFIG_FILE}"
  chmod 600 "${CONFIG_FILE}"
fi

if [[ -f "${HERMES_HOME}/config/config.yaml" ]]; then
  log "LƯU Ý: Phát hiện file cấu hình cũ không đúng chỗ tại ${HERMES_HOME}/config/config.yaml (Hermes đọc ${CONFIG_FILE})."
fi

###############################################################################
# 8. Tạo dịch vụ systemd hermes-agent (HOME=/home/hermes, HERMES_HOME=/home/hermes/.hermes)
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
WorkingDirectory=${APP_DIR}
EnvironmentFile=${HERMES_ENV_FILE}
Environment=HOME=${HERMES_OS_HOME}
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
if ! systemctl restart hermes-agent; then
  log "CẢNH BÁO: hermes-agent chưa start. Xem log: journalctl -u hermes-agent -n 50"
fi

###############################################################################
# 9. Kiểm tra trạng thái dịch vụ và chuỗi fallback
###############################################################################
log "Bước 9: Kiểm tra trạng thái hermes-agent..."
sleep 3
if systemctl is-active --quiet hermes-agent; then
  log "Dịch vụ hermes-agent đang chạy (active)."
else
  log "CẢNH BÁO: hermes-agent chưa active. Xem log: journalctl -u hermes-agent -n 50"
fi
sudo -u "${HERMES_USER}" HOME="${HERMES_OS_HOME}" HERMES_HOME="${HERMES_HOME}" \
  bash -c 'set -a; [ -f "$1" ] && source "$1"; set +a; "$2" fallback check' _ "${HERMES_ENV_FILE}" "${HERMES_BIN}" \
  || log "LƯU Ý: Một số fallback chưa sẵn sàng (bình thường nếu chưa điền key miễn phí vào ${HERMES_ENV_FILE})."

log "=== HOÀN TẤT CÀI HERMES AGENT (mode=${HERMES_MODE}) ==="
log "Kiểm tra dịch vụ: sudo systemctl status hermes-agent"
log "Xem log: sudo journalctl -u hermes-agent -f"
log "Cấu hình chuẩn: ${CONFIG_FILE}"
log "File bí mật: ${HERMES_ENV_FILE} (chmod 640, điền ít nhất 1 key miễn phí rồi restart)"
log "Lưu ý: KHÔNG sử dụng token toàn quyền Cloudflare cho Hermes; hãy tạo API token giới hạn đúng Worker/D1."
