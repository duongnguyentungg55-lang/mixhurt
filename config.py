"""Cấu hình cho scraper giá sản phẩm bán buôn Ba Lan."""

# TODO: thay bằng URL danh mục thực tế của trang bán buôn
import os

# URL gốc được ẩn: đặt trong file .env (không commit) hoặc biến môi trường TARGET_URL
if os.path.exists(".env"):
    for _l in open(".env", encoding="utf-8"):
        if "=" in _l and not _l.startswith("#"):
            _k, _v = _l.strip().split("=", 1)
            os.environ.setdefault(_k, _v)
TARGET_URL = os.environ.get("TARGET_URL", "")

# Ẩn cột product_url (link gốc) khi xuất file
EXPORT_PRODUCT_URL = False

# Khoảng nghỉ ngẫu nhiên (giây) giữa các hành động
DELAY_RANGE = (1.5, 4.0)

# Retry khi lỗi mạng
MAX_RETRIES = 3
RETRY_BACKOFF = 5  # giây, nhân theo số lần thử

# Trình duyệt
HEADLESS = True
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
)
VIEWPORT = {"width": 1920, "height": 1080}
LOCALE = "pl-PL"
TIMEZONE = "Europe/Warsaw"
NAV_TIMEOUT_MS = 45000

# Phân trang: "pagination" (nút Next) hoặc "scroll" (infinite scroll)
PAGINATION_MODE = "pagination"
MAX_PAGES = 200
MAX_PRODUCTS = 500  # dừng khi đủ số sản phẩm (None = cào hết)
MAX_SCROLLS = 100

# Thư mục / tên file xuất
OUTPUT_DIR = "output"
OUTPUT_BASENAME = "products"

# Danh mục mặc định nếu không đọc được từ trang
DEFAULT_CATEGORY = "Skarpety"
# Tiền tố SKU dự phòng khi trang không có SKU: MHW-YYYY-MM-DD
SKU_FALLBACK_PREFIX = "MHW"

# CSS selectors - chỉnh theo trang thực tế
SELECTORS = {
    "product_card": "li.product-item",
    "sku": "",  # SKU nằm trong tên: "... Kod: Z11C182" -> tách bằng regex
    "category": "",  # dùng DEFAULT_CATEGORY
    "title": ".product-item-name a.product-item-link",
    "packaging_info": "",  # tự dựng từ qty tối thiểu + size trong tên
    "pack_price": "",  # trang chỉ hiện giá lẻ; giá gói = giá lẻ * qty
    "unit_price": ".price-box .price",
    "qty": "input.qty",  # số lượng tối thiểu / gói (szt.)
    "product_link": "a.product-item-link",
    "next_page": "li.pages-item-next a.next",
}
