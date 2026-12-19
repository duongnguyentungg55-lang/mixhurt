#!/usr/bin/env bash
#
# deploy/vps/verify.sh — Kiểm tra nhanh hệ thống sau khi cài install.sh (chỉ đọc, không ghi).
# Chạy bằng root/sudo:
#   sudo bash deploy/vps/verify.sh
set -uo pipefail

LOG_FILE="/var/log/mixhurt-verify.log"
PASS=0
FAIL=0
TOTAL=0

# --- Helper: in dòng PASS/FAIL ---
check() {
  local name="$1" status="$2" detail="${3:-}"
  TOTAL=$((TOTAL + 1))
  if [[ "${status}" == "PASS" ]]; then
    PASS=$((PASS + 1))
    printf 'PASS | %-40s | %s\n' "${name}" "${detail}"
  else
    FAIL=$((FAIL + 1))
    printf 'FAIL | %-40s | %s\n' "${name}" "${detail}"
  fi
}

echo "============================================================"
echo "  VERIFY MIXHURTWOLKA VPS — $(date '+%Y-%m-%d %H:%M:%S')"
echo "============================================================"
echo ""

###############################################################################
# 1. Trạng thái dịch vụ systemd
###############################################################################
for svc in mixhurt-web hermes-agent cloudflared; do
  if systemctl is-active --quiet "${svc}" 2>/dev/null; then
    check "${svc active}" "PASS" "systemctl is-active = active"
  else
    check "${svc active}" "FAIL" "systemctl is-active != active (xem: systemctl status ${svc})"
  fi
done

###############################################################################
# 2. Swap đã bật
###############################################################################
if grep -qF '/swapfile' < <(swapon --show --noheadings 2>/dev/null); then
  SWAP_SIZE=$(swapon --show --noheadings --bytes /swapfile 2>/dev/null | awk '{print $3}' || echo 0)
  check "Swap /swapfile" "PASS" "đã bật (${SWAP_SIZE} bytes)"
else
  check "Swap /swapfile" "FAIL" "chưa bật / chưa có /swapfile trong swapon"
fi

###############################################################################
# 3. Ổ cứng còn trống trên 15%
###############################################################################
ROOT_AVAIL_PCT=$(df -h / | awk 'NR==2 {gsub("%","",$5); print $5}' 2>/dev/null || echo 100)
if [[ "${ROOT_AVAIL_PCT}" =~ ^[0-9]+$ ]] && [[ "${ROOT_AVAIL_PCT}" -lt 85 ]]; then
  check "Ổ / trống >15%" "PASS" "sử dụng ${ROOT_AVAIL_PCT}% (còn trống $((100 - ROOT_AVAIL_PCT))%)"
else
  check "Ổ / trống >15%" "FAIL" "sử dụng ${ROOT_AVAIL_PCT}% (dưới 15% trống hoặc không đọc được)"
fi

###############################################################################
# 4. UFW đang active và cho phép SSH
###############################################################################
if grep -q 'Status: active' < <(ufw status 2>/dev/null); then
  check "UFW active" "PASS" "ufw status = active"
else
  check "UFW active" "FAIL" "ufw chưa active"
fi
SSH_PORT=$(grep -E '^\s*Port\s+' /etc/ssh/sshd_config 2>/dev/null | awk '{print $2}' | head -1)
SSH_PORT="${SSH_PORT:-22}"
if grep -qE "${SSH_PORT}/tcp|OpenSSH|${SSH_PORT}\s" < <(ufw status 2>/dev/null); then
  check "UFW cho phép cổng SSH ${SSH_PORT}" "PASS" "cổng ${SSH_PORT} hoặc OpenSSH có trong ufw"
else
  check "UFW cho phép cổng SSH ${SSH_PORT}" "FAIL" "không thấy quy tắc ALLOW cho cổng ${SSH_PORT}"
fi

###############################################################################
# 5. Cổng local của mixhurt-web trả về HTTP 200
###############################################################################
APP_PORT=8787
if command -v curl >/dev/null 2>&1; then
  HTTP_CODE=$(curl -fsS -o /dev/null -w '%{http_code}' "http://127.0.0.1:${APP_PORT}/" 2>/dev/null || echo "000")
  if [[ "${HTTP_CODE}" == "200" ]]; then
    check "curl http://127.0.0.1:${APP_PORT}/" "PASS" "HTTP ${HTTP_CODE}"
  else
    check "curl http://127.0.0.1:${APP_PORT}/" "FAIL" "HTTP ${HTTP_CODE} (ứng dụng chưa sẵn sàng)"
  fi
else
  check "curl http://127.0.0.1:${APP_PORT}/" "FAIL" "curl chưa cài"
fi

###############################################################################
# 6. Biến bắt buộc trong /etc/mixhurt/mixhurt.env đã điền thực (không trống)
###############################################################################
MIXHURT_ENV="/etc/mixhurt/mixhurt.env"
# 4 biến bắt buộc (khớp secrets.required trong wrangler.jsonc, commit e418c62)
MIXHURT_REQUIRED=(ADMIN_PASSWORD BOT_API_TOKEN GEMINI_API_KEY BRIDGE_TOKEN)
# 2 biến tùy chọn: chỉ cảnh báo nếu trống, không làm verify.sh.exit lỗi
MIXHURT_OPTIONAL=(FB_PAGE_TOKEN VIBER_BOT_TOKEN)
MIXHURT_OK=1
MIXHURT_DETAIL=""
MIXHURT_WARN=""
if [[ -f "${MIXHURT_ENV}" ]]; then
  for v in "${MIXHURT_REQUIRED[@]}"; do
    val=$(grep -E "^${v}=" "${MIXHURT_ENV}" 2>/dev/null | cut -d= -f2- | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
    if [[ -z "${val}" ]]; then
      MIXHURT_OK=0
      MIXHURT_DETAIL+="${v}=trống; "
    fi
  done
  for v in "${MIXHURT_OPTIONAL[@]}"; do
    val=$(grep -E "^${v}=" "${MIXHURT_ENV}" 2>/dev/null | cut -d= -f2- | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
    if [[ -z "${val}" ]]; then
      MIXHURT_WARN+="${v}=trống; "
    fi
  done
  if [[ "${MIXHURT_OK}" -eq 1 ]]; then
    check "/etc/mixhurt/mixhurt.env (bắt buộc)" "PASS" "tất cả ${#MIXHURT_REQUIRED[@]} biến bắt buộc có giá trị"
  else
    check "/etc/mixhurt/mixhurt.env (bắt buộc)" "FAIL" "chưa điền: ${MIXHURT_DETAIL}"
  fi
  if [[ -n "${MIXHURT_WARN}" ]]; then
    printf 'WARN | %-40s | %s\n' "/etc/mixhurt/mixhurt.env (tùy chọn)" "chưa điền: ${MIXHURT_WARN}"
  fi
else
  check "/etc/mixhurt/mixhurt.env (bắt buộc)" "FAIL" "file không tồn tại"
fi

###############################################################################
# 7. Biến bắt buộc trong /etc/hermes/hermes.env đã điền thực (không trống)
###############################################################################
HERMES_ENV="/etc/hermes/hermes.env"
HERMES_VARS=(HERMES_MODEL_PROVIDER_API_KEY CLOUDFLARE_API_TOKEN TELEGRAM_BOT_TOKEN DISCORD_BOT_TOKEN SLACK_BOT_TOKEN)
HERMES_OK=1
HERMES_DETAIL=""
if [[ -f "${HERMES_ENV}" ]]; then
  for v in "${HERMES_VARS[@]}"; do
    val=$(grep -E "^${v}=" "${HERMES_ENV}" 2>/dev/null | cut -d= -f2- | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
    if [[ -z "${val}" ]]; then
      HERMES_OK=0
      HERMES_DETAIL+="${v}=trống; "
    fi
  done
  if [[ "${HERMES_OK}" -eq 1 ]]; then
    check "/etc/hermes/hermes.env đã điền" "PASS" "tất cả ${#HERMES_VARS[@]} biến có giá trị"
  else
    check "/etc/hermes/hermes.env đã điền" "FAIL" "chưa điền: ${HERMES_DETAIL}"
  fi
else
  check "/etc/hermes/hermes.env đã điền" "FAIL" "file không tồn tại"
fi

###############################################################################
# Tổng kết
###############################################################################
echo ""
echo "============================================================"
echo "  TỔNG KẾT: ${TOTAL} kiểm tra | PASS: ${PASS} | FAIL: ${FAIL}"
echo "============================================================"
if [[ "${FAIL}" -eq 0 ]]; then
  echo "KẾT QUẢ: TẤT CẢ ĐỀU PASS — hệ thống sẵn sàng vận hành."
  exit 0
else
  echo "KẾT QUẢ: CÓ ${FAIL} KIỂM TRA THẤT BẠI — xem chi tiết ở trên và ${LOG_FILE}."
  exit 1
fi
