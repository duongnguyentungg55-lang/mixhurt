#!/usr/bin/env bash
#
# deploy/vps/seed-local-d1.sh — Nạp dữ liệu từ file backup SQL vào D1 LOCAL (--local).
# Chỉ dùng trên VPS sau khi cài install.sh (state D1 local ở /var/lib/mixhurt).
# KHÔNG gọi --remote, KHÔNG ghi D1 production, KHÔNG tự chạy ghi đè nếu file chưa được xác nhận.
#
#   sudo bash deploy/vps/seed-local-d1.sh /opt/mixhurt d1_backup_20261219_0101.sql
set -euo pipefail

REPO_DIR="${1:?Thiếu tham số 1: thư mục repo mixhurt (ví dụ: /opt/mixhurt)}"
BACKUP_FILE="${2:?Thiếu tham số 2: đường dẫn file backup SQL (ví dụ: d1_backup_20261219_0101.sql)}"

WRANGLER="${REPO_DIR}/node_modules/.bin/wrangler"
LOG_FILE="/var/log/mixhurt-seed-d1.log"

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*" | tee -a "${LOG_FILE}"; }
fail() { echo "[LỖI] $*" | tee -a "${LOG_FILE}"; exit 1; }

[[ "${EUID:-$(id -u)}" -eq 0 ]] || fail "Phải chạy với sudo/root."
[[ -x "${WRANGLER}" ]] || fail "Không tìm thấy wrangler tại ${WRANGLER} (chạy npm ci/build trước)."

# Nếu BACKUP_FILE không phải đường dẫn tuyệt đối, giả sử nằm trong REPO_DIR
if [[ "${BACKUP_FILE}" != /* ]]; then
  BACKUP_FILE="${REPO_DIR}/${BACKUP_FILE}"
fi

[[ -f "${BACKUP_FILE}" ]] || fail "Không tìm thấy file backup: ${BACKUP_FILE}"

BACKUP_SIZE=$(stat -c '%s' "${BACKUP_FILE}" 2>/dev/null || echo 0)
log "=== BẮT ĐẦU NẠP D1 LOCAL TỪ ${BACKUP_FILE} (${BACKUP_SIZE} bytes) ==="

# Xác nhận file là SQL backup (chứa CREATE TABLE)
if ! grep -qi 'CREATE TABLE' "${BACKUP_FILE}"; then
  fail "File ${BACKUP_FILE} không chứa câu lệnh CREATE TABLE — có thể không phải bản backup SQL hợp lệ."
fi

# Không tự động xóa/drop. Yêu cầu người dùng xác nhận bằng biến SKIP_CONFIRM=1 nếu muốn tiến hành.
if [[ "${SKIP_CONFIRM:-0}" != "1" ]]; then
  echo ""
  echo "CẢNH BÁO: Lệnh này sẽ nạp dữ liệu vào D1 LOCAL (--local) tại ${REPO_DIR}/.wrangler."
  echo "          KHÔNG ảnh hưởng D1 production. Đảm bảo bạn đã đọc và hiểu rủi ro."
  echo "          Để bỏ qua xác nhận, chạy với: SKIP_CONFIRM=1 sudo bash $0 <repo> <backup-file>"
  echo ""
  read -r -p "Nhập 'COPY' để tiếp tục: " confirm
  [[ "${confirm}" == "COPY" ]] || fail "Người dùng hủy bỏ."
fi

# Trỏ state wrangler về /var/lib/mixhurt (giống install.sh bước 8)
STATE_DIR="/var/lib/mixhurt"
ln -sfn "${STATE_DIR}/.wrangler" "${REPO_DIR}/.wrangler"
chown -R mixhurt:mixhurt "${STATE_DIR}" 2>/dev/null || true
chown -R mixhurt:mixhurt "${REPO_DIR}/.wrangler" 2>/dev/null || true

# Áp dụng migration local trước (đảm bảo cấu trúc bảng đã có)
log "[1/2] Áp dụng migration D1 local..."
"${WRANGLER}" d1 migrations apply DB --local || log "CẢNH BÁO: migration D1 local chưa áp dụng được (có thể DB đã có sẵn)."

# Nạp dữ liệu từ file backup vào D1 local
log "[2/2] Nạp dữ liệu từ ${BACKUP_FILE} vào D1 local..."
"${WRANGLER}" d1 execute DB --local --file="${BACKUP_FILE}" || fail "Nạp dữ liệu D1 local thất bại."

log "=== HOÀN TẤT NẠP D1 LOCAL ==="
log "Kiểm tra: ${WRANGLER} d1 execute DB --local --command=\"SELECT COUNT(*) FROM products;\""
