#!/usr/bin/env bash
#
# deploy/vps/check-d1-sync.sh — Kiểm tra & đồng bộ dữ liệu D1 + ảnh (CHỈ ĐỌC, không xóa dữ liệu cũ).
# Chạy từ thư mục gốc repo mixhurt (hoặc chỉ định DIR làm tham số).
#   sudo bash deploy/vps/check-d1-sync.sh /opt/mixhurt
#
# Xuất báo cáo số lượng TRƯỚC khi thực hiện bất kỳ thao tác ghi nào.
set -uo pipefail

REPO_DIR="${1:-/opt/mixhurt}"
WRANGLER="${REPO_DIR}/node_modules/.bin/wrangler"
REPORT_DIR="${REPO_DIR}/reports"
REPORT_FILE="${REPORT_DIR}/d1-sync-report-$(date '+%Y-%m-%d-%H%M%S').txt"

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*"; }

if [[ ! -x "${WRANGLER}" ]]; then
  echo "LỖI: không tìm thấy wrangler tại ${WRANGLER} (chạy sau npm ci/build)."
  exit 1
fi

if [[ ! -d "${REPO_DIR}" ]]; then
  echo "LỖI: thư mục repo ${REPO_DIR} không tồn tại."
  exit 1
fi

cd "${REPO_DIR}" || exit 1

install -d -m 0755 "${REPORT_DIR}"

{
  echo "================================================================"
  echo "  BÁO CÁO KIỂM TRA D1 + ẢNH — $(date '+%Y-%m-%d %H:%M:%S')"
  echo "  Repo: ${REPO_DIR}"
  echo "================================================================"
  echo ""

  echo "------------------------------------------------------------"
  echo " 1. Danh sách database D1 (wrangler d1 list)"
  echo "------------------------------------------------------------"
  "${WRANGLER}" d1 list 2>&1 || echo "(không liệt kê được database D1)"
  echo ""

  echo "------------------------------------------------------------"
  echo " 2. Đếm sản phẩm trên D1 --remote (bảng products)"
  echo "------------------------------------------------------------"
  PRODUCT_COUNT=$("${WRANGLER}" d1 execute DB --remote --command="SELECT COUNT(*) AS total_products FROM products;" 2>/dev/null \
    | grep -Eo '[0-9]+' | head -1 || echo "Không đọc được")
  echo "Tổng sản phẩm trên D1 (remote): ${PRODUCT_COUNT}"
  echo ""

  echo "------------------------------------------------------------"
  echo " 3. Đếm ảnh trong kho local (public/pimg + dist/client)"
  echo "------------------------------------------------------------"
  PIMG_COUNT=0
  DIST_COUNT=0
  if [[ -d "${REPO_DIR}/public/pimg" ]]; then
    PIMG_COUNT=$(find "${REPO_DIR}/public/pimg" -type f 2>/dev/null | wc -l || echo 0)
  fi
  if [[ -d "${REPO_DIR}/dist/client" ]]; then
    DIST_COUNT=$(find "${REPO_DIR}/dist/client" -type f 2>/dev/null | wc -l || echo 0)
  fi
  echo "Ảnh trong public/pimg: ${PIMG_COUNT}"
  echo "Tập tin trong dist/client: ${DIST_COUNT}"
  echo ""

  echo "------------------------------------------------------------"
  echo " 4. So sánh & tìm sản phẩm/ảnh thiếu"
  echo "------------------------------------------------------------"
  echo "Sản phẩm D1 (remote): ${PRODUCT_COUNT}"
  echo "Ảnh local (public/pimg): ${PIMG_COUNT}"
  if [[ "${PRODUCT_COUNT}" =~ ^[0-9]+$ ]] && [[ "${PIMG_COUNT}" =~ ^[0-9]+$ ]]; then
    if [[ "${PRODUCT_COUNT}" -gt "${PIMG_COUNT}" ]]; then
      MISSING=$((PRODUCT_COUNT - PIMG_COUNT))
      echo "CẢNH BÁO: có khoảng ${MISSING} sản phẩm trên D1 chưa có ảnh tương ứng trong public/pimg."
    elif [[ "${PIMG_COUNT}" -gt 0 ]] && [[ "${PRODUCT_COUNT}" -gt 0 ]]; then
      RATIO=$(awk "BEGIN {printf \"%.2f\", ${PIMG_COUNT}/${PRODUCT_COUNT}}")
      echo "Tỷ lệ ảnh/sản phẩm: ${RATIO} (${PIMG_COUNT} ảnh / ${PRODUCT_COUNT} sản phẩm)."
    fi
  else
    echo "(Không thể so sánh do thiếu số liệu.)"
  fi
  echo ""

  echo "------------------------------------------------------------"
  echo " 5. R2 / ảnh bên ngoài (bucket mixhurt-images)"
  echo "------------------------------------------------------------"
  echo "Lưu ý: R2 upload trước đây bị 'Unauthorized' (chưa có Access Key ID/Secret chính xác)."
  echo "       Bước này cần xác thực mới trước khi so sánh số lượng ảnh R2."
  echo "       Báo cáo này KHÔNG thực hiện xóa dữ liệu nào trên R2."
  echo ""

  echo "------------------------------------------------------------"
  echo " 6. Kết luận & hành động đề xuất (không ghi dữ liệu)"
  echo "------------------------------------------------------------"
  echo "- Báo cáo này xuất tại: ${REPORT_FILE}"
  echo "- Không có thao tác xóa dữ liệu nào được thực hiện."
  echo "- Nếu cần nhập thêm ảnh/R2: cung cấp Access Key ID/Secret Access Key cho bucket 'mixhurt-images'."
  echo "- Nếu cần đồng bộ D1 local <-> remote: dùng wrangler d1 export --remote (cần token có quyền)."
  echo ""
  echo "================================================================"
  echo "  HẾT BÁO CÁO"
  echo "================================================================"

} | tee "${REPORT_FILE}"

log "Báo cáo đã lưu: ${REPORT_FILE}"
