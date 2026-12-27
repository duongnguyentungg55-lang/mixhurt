#!/usr/bin/env python3
"""
mixhurt-mcp — MCP server (stdio, JSON-RPC 2.0) CHO ĐỌC cho mixhurtwolka.shop.

Nguyên tắc (Giai đoạn 1 — read-only):
  - Chỉ GET tới allowlist path cụ thể trên https://mixhurtwolka.shop (không follow redirect).
  - Timeout 10s, cap body 12 MB.
  - Ưu tiên MIXHURT_MCP_READ_KEY, fallback MIXHURT_API_KEY (gửi qua header X-API-Key).
  - Mọi log lỗi -> stderr, KHÔNG in key/secret ra stdout/stderr.
  - KHÔNG try/except: pass — mọi except đều log stderr và trả kết quả rõ ràng.
  - Tool nào backend chưa có route khả dụng -> {"status":"unavailable","reason": "..."}.
  - KHÔNG hardcode KPI (+300/+50) hay lịch FB — chỉ echo cấu hình động từ API.
  - Lọc lớp 2 (supplier_unit_netto, source_url, hala/boks/stoisko, 16 domain NCC)
    và che PII (SĐT/email/địa chỉ) trước khi trả JSON về model.

KHÔNG đụng D1 trực tiếp: mọi truy cập đi qua Worker API đã có guard timing-safe.
"""
from __future__ import annotations

import json
import os
import re
import sys
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable, Optional

PROTOCOL_VERSION = "2024-11-05"
SERVER_INFO = {"name": "mixhurt-mcp", "version": "1.0.0"}

# ---------------------------------------------------------------------------
# Cấu hình & bảo mật vận chuyển
# ---------------------------------------------------------------------------

BASE_URL = (os.environ.get("MIXHURT_MCP_BASE_URL") or "https://mixhurtwolka.shop").rstrip("/")
ALLOWED_HOST = urllib.parse.urlparse(BASE_URL).hostname or "mixhurtwolka.shop"
TIMEOUT_S = 10
MAX_BODY_BYTES = 12 * 1024 * 1024

# Env key: ưu tiên scope read-only, fallback key tổng.
KEY_ENV_VARS = ("MIXHURT_MCP_READ_KEY", "MIXHURT_API_KEY")


def read_api_key() -> Optional[str]:
    """Đọc key từ env; không log giá trị."""
    for var in KEY_ENV_VARS:
        val = (os.environ.get(var) or "").strip()
        if val:
            return val
    return None


def _log(message: str) -> None:
    """Log một dòng vào stderr. Không bao giờ nhận secret làm tham số."""
    try:
        sys.stderr.write("mixhurt-mcp: %s\n" % message)
        sys.stderr.flush()
    except Exception as exc:  # pragma: no cover - stderr hỏng hiếm khi xảy ra
        sys.stderr.write("mixhurt-mcp: log-failed %r\n" % (exc,))


# Allowlist PATH (phần path-only, không gồm query — query tự xây bằng urlencode).
# Mọi route ngoài danh sách -> BlockedPathError. Đây là ranh giới tuyệt đối.
_ALLOWED_PATH_RE = [
    re.compile(r"^/api/health$"),
    re.compile(r"^/api/products$"),
    re.compile(r"^/api/bootstrap$"),
    re.compile(r"^/api/admin/autopilot/status$"),
    re.compile(r"^/api/internal/autopilot/status$"),
    re.compile(r"^/api/admin/alerts$"),
    re.compile(r"^/api/admin/orders$"),
    re.compile(r"^/api/admin/scraper/checkpoint/[a-z0-9-]{1,40}$"),
]


class BlockedPathError(Exception):
    """Path/method nằm ngoài allowlist — chặn trước khi ra mạng."""


def ensure_allowed_path(path: str) -> None:
    parsed = urllib.parse.urlsplit(path)
    if parsed.scheme or parsed.netloc or parsed.fragment:
        raise BlockedPathError("path tuyệt đối/scheme không cho phép: chỉ chấp nhận path tương đối")
    if parsed.path not in ("/", ""):
        for pat in _ALLOWED_PATH_RE:
            if pat.match(parsed.path):
                return
    raise BlockedPathError("path ngoài allowlist: %s" % parsed.path)


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Tắt hoàn toàn việc theo redirect — tránh bị kéo sang host lạ."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: D401
        host = urllib.parse.urlsplit(newurl).hostname or "?"
        _log("redirect bị chặn (HTTP %s) sang host %s" % (code, host))
        return None  # None => urllib raise HTTPError, không bao giờ follow


_opener = urllib.request.build_opener(_NoRedirectHandler)


def _build_request(path: str) -> urllib.request.Request:
    """Xây GET request cho path đã qua allowlist. Trả Request để test kiểm tra."""
    ensure_allowed_path(path)
    url = BASE_URL + path
    if urllib.parse.urlsplit(url).hostname != ALLOWED_HOST:
        raise BlockedPathError("host đích không khớp BASE_URL")
    req = urllib.request.Request(url, method="GET")
    req.add_header("User-Agent", "mixhurt-mcp/1.0 (read-only)")
    key = read_api_key()
    if key:
        req.add_header("X-API-Key", key)
    return req


def _fetch(path: str) -> tuple[int, Any]:
    """GET một path allowlist. Trả (status, body-json-hoặc-None). Không giữ secret."""
    req = _build_request(path)
    _log("GET %s" % urllib.parse.urlsplit(req.full_url).path)
    try:
        with _opener.open(req, timeout=TIMEOUT_S) as resp:
            raw = resp.read(MAX_BODY_BYTES + 1)
            if len(raw) > MAX_BODY_BYTES:
                _log("body vượt cap %d bytes, bỏ phần thừa" % MAX_BODY_BYTES)
                raw = raw[:MAX_BODY_BYTES]
            return resp.status, _parse_json(raw)
    except urllib.error.HTTPError as e:
        body = None
        try:
            body = _parse_json(e.read(MAX_BODY_BYTES))
        except Exception as exc:
            _log("đọc body lỗi HTTP %s thất bại: %r" % (e.code, exc))
        return e.code, body
    except urllib.error.URLError as e:
        _log("lỗi mạng: %r" % (e,))
        raise
    except TimeoutError:
        _log("timeout sau %ss" % TIMEOUT_S)
        raise


def _parse_json(raw: bytes) -> Any:
    if not raw:
        return None
    try:
        return json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return None


def _unavail(reason: str) -> dict:
    return {"status": "unavailable", "reason": reason}


# ---------------------------------------------------------------------------
# Lọc lớp 2 & che PII (chạy TRƯỚC khi trả JSON về model)
# ---------------------------------------------------------------------------

# 16 domain NCC blacklist (mirror PROPOSAL_BLOCKED_DOMAINS trong worker/index.ts).
SUPPLIER_DOMAINS = [
    "ikonka.eu",
    "hurtowniawolka.com",
    "wolka-centrum.eu",
    "wolka24.com",
    "wolkahurt.pl",
    "wolkahurtownia.pl",
    "wukonghurtownia.pl",
    "ehurtwolka.pl",
    "centrumhurt.pl",
    "gdonline.pl",
    "e24wolka.eu",
    "asg3hurt.com",
    "hurtowniazabawek.pl",
    "hurtowniaprzemyslowa.pl",
    "wolkacentrum.eu",
    "media.wukonghurtownia.pl",
]

# Trường lớp 2: không bao giờ trả về model (kể cả nếu backend lỡ tay lộ).
STRIPPED_FIELD_RE = [
    re.compile(r"supplier", re.IGNORECASE),
    re.compile(r"^source_url$", re.IGNORECASE),
    re.compile(r"^source_origin$", re.IGNORECASE),
    re.compile(r"^source_domain$", re.IGNORECASE),
    re.compile(r"^(hala|boks|booth|stoisko|stall|stall_name|stall_code)$", re.IGNORECASE),
    re.compile(r"^internal_note$", re.IGNORECASE),
]

_DOMAIN_SUB_RE = re.compile(
    "(" + "|".join(re.escape(d) for d in SUPPLIER_DOMAINS) + ")",
    re.IGNORECASE,
)


def _fold_pl(text: str) -> str:
    return "".join(
        ch for ch in unicodedata.normalize("NFKD", text) if not unicodedata.combining(ch)
    ).lower()


def _scrub_strings(value: str) -> str:
    return _DOMAIN_SUB_RE.sub("[supplier-redacted]", value)


def sanitize_layer2(obj: Any) -> Any:
    """Loại trường lớp 2 + thay mọi domain NCC trong chuỗi bằng placeholder."""
    if isinstance(obj, dict):
        out: dict = {}
        for k, v in obj.items():
            if any(p.search(str(k)) for p in STRIPPED_FIELD_RE):
                continue  # bỏ cả key lẫn value
            out[k] = sanitize_layer2(v)
        return out
    if isinstance(obj, list):
        return [sanitize_layer2(x) for x in obj]
    if isinstance(obj, str):
        return _scrub_strings(obj)
    return obj


# PII cần che trong dữ liệu đơn hàng (mặc định che hết, kể cả khi mode=list).
PII_FIELD_RE = re.compile(
    r"(phone|tel|telefon|email|mail|address|adres|city|miasto|postcode|"
    r"zip|kod|street|ulica|first_?name|last_?name|imie|nazwisko|customer_?name|"
    r"nip|regon|pesel|buyer)",
    re.IGNORECASE,
)
MASK = "***"


def _mask_scalar(value: Any) -> Any:
    text = str(value)
    if re.search(r"[@\+]", text) or re.search(r"\d{5,}", text):
        return MASK
    return MASK if text.strip() else text


def mask_pii(obj: Any) -> Any:
    if isinstance(obj, dict):
        out = {}
        for k, v in obj.items():
            if PII_FIELD_RE.search(str(k)):
                out[str(k)] = MASK if not isinstance(v, (dict, list)) else MASK
            else:
                out[k] = mask_pii(v)
        return out
    if isinstance(obj, list):
        return [mask_pii(x) for x in obj]
    return obj


# ---------------------------------------------------------------------------
# Các tool Giai đoạn 1 (read-only)
# ---------------------------------------------------------------------------

MAX_PRODUCT_LOOKUP = 20


def tool_product_lookup(query: str, limit: int = 10) -> dict:
    """Tra sản phẩm theo SKU/từ khóa qua public /api/products (đã lọc lớp 2)."""
    q = (query or "").strip()
    if not q:
        return {"status": "error", "reason": "query trống"}
    n = max(1, min(MAX_PRODUCT_LOOKUP, int(limit or 10)))
    path = "/api/products?%s" % urllib.parse.urlencode({"q": q, "limit": n, "page": 1})
    status, data = _fetch(path)
    if status != 200:
        return _unavail(
            "GET /api/products trả HTTP %d — không lấy được sản phẩm từ catalog công khai" % status
        )
    products = data.get("products", []) if isinstance(data, dict) else []
    clean = [sanitize_layer2(p) for p in products]
    return {
        "status": "ok",
        "matched": len(clean),
        "total_matching": data.get("total") if isinstance(data, dict) else None,
        "products": clean,
    }


_CATALOG_PAGE_LIMIT = 2000
_CATALOG_MAX_PAGES = 10  # cap 20.000 dòng — catalog ~11.900 hiện tại, dư dư dả


def _is_published_flag(p: dict) -> int:
    """Worker public shape dùng camelCase (isPublished), admin shape dùng snake (is_published)."""
    for key in ("is_published", "isPublished"):
        if key in p:
            return 1 if p.get(key) in (1, True, "1") else 0
    return -1  # không có cờ → không đếm


def _badge_class(p: dict) -> str:
    badge = _fold_pl(str(p.get("badge") or ""))
    if "nowo" in badge:
        return "nowosc"
    if "hot" in badge or "hit" in badge or bool(p.get("is_daily_hot")):
        return "hot_hit"
    if "bestseller" in badge or "bestseller" in _fold_pl(str(p.get("name") or "")):
        return "bestseller"
    return "none"


def tool_catalog_stats() -> dict:
    """Đếm catalog (NOWOŚĆ/HOT HIT/BESTSELLER) từ /api/products công khai.
    KHÔNG hardcode KPI — chỉ đính kèm cấu hình động từ /api/internal/autopilot/status."""
    total = None
    counts = {"nowosc": 0, "hot_hit": 0, "bestseller": 0, "none": 0}
    published = unpublished = 0
    fetched = 0
    truncated = False
    for page in range(1, _CATALOG_MAX_PAGES + 1):
        path = "/api/products?%s" % urllib.parse.urlencode(
            {"source": "d1", "limit": _CATALOG_PAGE_LIMIT, "page": page}
        )
        status, data = _fetch(path)
        if status != 200:
            return _unavail(
                "GET /api/products (page %d) trả HTTP %d — không tính được thống kê" % (page, status)
            )
        products = data.get("products", []) if isinstance(data, dict) else []
        if not isinstance(products, list):
            return _unavail("shape /api/products không như dự kiến (products không phải list)")
        for p in products:
            if not isinstance(p, dict):
                continue
            counts[_badge_class(p)] = counts.get(_badge_class(p), 0) + 1
            flag = _is_published_flag(p)
            if flag == 1:
                published += 1
            elif flag == 0:
                unpublished += 1
        fetched += len(products)
        if isinstance(data, dict) and isinstance(data.get("total"), int):
            total = data["total"]
        if not products:
            break
        if (total is not None and fetched >= total) or len(products) < _CATALOG_PAGE_LIMIT:
            truncated = False
            break
        truncated = True
    else:
        truncated = True

    # Cấu hình động (KHÔNG hardcode): đọc ngưỡng thật từ Worker settings.
    _, dyn = _fetch("/api/internal/autopilot/status")
    dyn_cfg = {}
    if isinstance(dyn, dict):
        for k in (
            "fb_auto_post_enabled",
            "max_posts_per_day",
            "min_gap_hours",
            "dedup_sku_days",
            "graph_version",
            "scraper_enabled",
        ):
            if k in dyn:
                dyn_cfg[k] = dyn[k]

    return {
        "status": "ok",
        "catalog": {
            "total_reported": total,
            "fetched": fetched,
            "truncated": truncated,
            "published": published,
            "unpublished": unpublished,
            "badges": counts,
        },
        "dynamic_config": dyn_cfg or _unavail(
            "GET /api/internal/autopilot/status không trả cấu hình — bỏ qua, không dùng default cứng"
        ),
    }


def tool_orders(days: int = 7, limit: int = 50, mode: str = "list") -> dict:
    """Đọc đơn hàng qua GET /api/admin/orders (LIMIT mặc định 50, tối đa 200).
    Hiện tại route guard = phiên admin (cookie) — X-API-Key bị 401 -> unavailable.
    Nếu sau này route mở cho read-key: pipeline che PII + tổng hợp ở dưới sẵn sàng."""
    days = max(1, min(31, int(days or 7)))
    limit = max(1, min(200, int(limit or 50)))
    mode = mode if mode in ("list", "summary") else "list"
    path = "/api/admin/orders?%s" % urllib.parse.urlencode({"days": days, "limit": limit})
    status, data = _fetch(path)
    if status in (401, 403):
        return _unavail(
            "GET /api/admin/orders yêu cầu phiên admin (cookie session); X-API-Key read-only "
            "không được route này chấp nhận (HTTP %d)" % status
        )
    if status != 200:
        return _unavail("GET /api/admin/orders trả HTTP %d" % status)
    rows = data.get("orders") if isinstance(data, dict) else None
    if rows is None and isinstance(data, list):
        rows = data
    if not isinstance(rows, list):
        return _unavail("shape /api/admin/orders không như dự kiến (không có list đơn)")
    rows = [mask_pii(sanitize_layer2(r)) for r in rows]
    if mode == "summary":
        by_status: dict = {}
        revenue_total = 0.0
        for r in rows:
            st = str(r.get("status") or "unknown")
            by_status[st] = by_status.get(st, 0) + 1
            for k in ("total_pln", "total", "total_brutto", "total_netto"):
                if isinstance(r.get(k), (int, float)):
                    revenue_total += float(r[k])
                    break
        return {
            "status": "ok",
            "mode": "summary",
            "count": len(rows),
            "by_status": by_status,
            "revenue_sum_known_fields": round(revenue_total, 2),
            "note": "PII & lớp 2 đã che",
        }
    return {"status": "ok", "mode": "list", "count": len(rows), "orders": rows}


def tool_alerts(status_filter: str = "open", limit: int = 50) -> dict:
    """Đọc admin_alerts qua GET /api/admin/alerts (server cap LIMIT<=50)."""
    status_filter = status_filter if status_filter in ("open", "ack", "resolved", "all") else "open"
    limit = max(1, min(50, int(limit or 50)))
    path = "/api/admin/alerts?%s" % urllib.parse.urlencode(
        {"status": status_filter, "limit": limit}
    )
    code, data = _fetch(path)
    if code in (401, 403):
        return _unavail(
            "GET /api/admin/alerts chỉ chấp nhận BOT_API_TOKEN hoặc phiên admin (HTTP %d) — "
            "key hiện tại không thuộc scope đó" % code
        )
    if code != 200:
        return _unavail("GET /api/admin/alerts trả HTTP %d" % code)
    alerts = data.get("alerts") if isinstance(data, dict) else data
    if not isinstance(alerts, list):
        alerts = data.get("entries") if isinstance(data, dict) else None
    if not isinstance(alerts, list):
        return _unavail("shape /api/admin/alerts không như dự kiến")
    return {
        "status": "ok",
        "count": len(alerts),
        "alerts": [sanitize_layer2(a) for a in alerts],
        "audit_log": _unavail(
            "GET /api/admin/audit-log yêu cầu phiên admin (cookie) — X-API-Key bị 401"
        ),
    }


def tool_fb_queue() -> dict:
    """Trạng thái hàng đợi đăng FB: chỉ cấu hình động + đếm pending từ các route
    chấp nhận read-key. Chi tiết hàng đợi (fb_post_queue) guard session -> unavailable.
    KHÔNG hardcode lịch 07:30/14:00/20:30 — chỉ echo cấu hình Worker trả về."""
    _, status_data = _fetch("/api/admin/autopilot/status")
    _, settings = _fetch("/api/internal/autopilot/status")

    if not isinstance(status_data, dict) or status_data.get("ok") is not True:
        return _unavail(
            "GET /api/admin/autopilot/status không trả dữ liệu (HTTP guard hoặc lỗi) — "
            "không có nguồn thay thế cho trạng thái FB"
        )

    counts = status_data.get("counts") or {}
    fb_cfg = status_data.get("fb") or {}
    dyn_cfg = {}
    if isinstance(settings, dict):
        for k in ("fb_auto_post_enabled", "max_posts_per_day", "min_gap_hours",
                  "dedup_sku_days", "graph_version", "scraper_enabled"):
            if k in settings:
                dyn_cfg[k] = settings[k]

    return {
        "status": "ok",
        "fb_page": sanitize_layer2(fb_cfg),
        "pending": {
            "fb_delayed_comments_pending": counts.get("pending_comments"),
        },
        "dynamic_config": dyn_cfg or _unavail(
            "GET /api/internal/autopilot/status không trả cấu hình — không dùng default cứng"
        ),
        "queue_detail": _unavail(
            "GET /api/admin/fb/queue và /api/admin/queue/summary yêu cầu phiên admin (cookie) — "
            "X-API-Key read-only bị 401; chỉ có đếm pending từ autopilot/status"
        ),
    }


# ---------------------------------------------------------------------------
# Lớp MCP (JSON-RPC 2.0 qua stdio)
# ---------------------------------------------------------------------------

TOOLS = [
    {
        "name": "mhw_product_lookup",
        "description": "Tra sản phẩm theo SKU/từ khóa (giá sỉ netto/brutto, tồn kho). "
        "Read-only, đã lọc trường lớp 2 & domain NCC.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "SKU hoặc từ khóa tên"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 20, "default": 10},
            },
            "required": ["query"],
        },
    },
    {
        "name": "mhw_catalog_stats",
        "description": "Thống kê catalog: tổng, published/unpublished, phân loại badge "
        "(NOWOŚĆ/HOT HIT/BESTSELLER) + cấu hình FB động từ Worker settings (không KPI cứng).",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "mhw_orders",
        "description": "Đọc đơn hàng (mặc định 7 ngày, LIMIT 50, tối đa 200). PII luôn che. "
        "Hiện route guard session -> thường trả {status: unavailable} với read-key.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "days": {"type": "integer", "minimum": 1, "maximum": 31, "default": 7},
                "limit": {"type": "integer", "minimum": 1, "maximum": 200, "default": 50},
                "mode": {"type": "string", "enum": ["list", "summary"], "default": "list"},
            },
        },
    },
    {
        "name": "mhw_alerts",
        "description": "Đọc cảnh báo nội bộ (admin_alerts, LIMIT <= 50). Read-only.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "status": {"type": "string", "enum": ["open", "ack", "resolved", "all"],
                           "default": "open"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 50, "default": 50},
            },
        },
    },
    {
        "name": "mhw_fb_queue",
        "description": "Cấu hình đăng FB động + đếm pending comments trễ. "
        "Chi tiết queue guard session -> phần queue_detail trả unavailable.",
        "inputSchema": {"type": "object", "properties": {}},
    },
]

TOOL_HANDLERS: dict[str, Callable[[dict], dict]] = {
    "mhw_product_lookup": lambda a: tool_product_lookup(
        str(a.get("query") or ""), int(a.get("limit") or 10)
    ),
    "mhw_catalog_stats": lambda a: tool_catalog_stats(),
    "mhw_orders": lambda a: tool_orders(
        int(a.get("days") or 7), int(a.get("limit") or 50), str(a.get("mode") or "list")
    ),
    "mhw_alerts": lambda a: tool_alerts(
        str(a.get("status") or "open"), int(a.get("limit") or 50)
    ),
    "mhw_fb_queue": lambda a: tool_fb_queue(),
}


def _tool_result(payload: dict, is_error: bool = False) -> dict:
    return {
        "content": [{"type": "text", "text": json.dumps(payload, ensure_ascii=False)}],
        "isError": is_error,
    }


def handle_message(msg: dict) -> Optional[dict]:
    method = msg.get("method")
    msg_id = msg.get("id")
    is_request = "id" in msg and msg_id is not None

    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": msg_id,
            "result": {
                "protocolVersion": msg.get("params", {}).get("protocolVersion")
                or PROTOCOL_VERSION,
                "capabilities": {"tools": {}},
                "serverInfo": SERVER_INFO,
            },
        }
    if method == "ping":
        return {"jsonrpc": "2.0", "id": msg_id, "result": {}}
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": msg_id, "result": {"tools": TOOLS}}
    if method == "tools/call":
        params = msg.get("params") or {}
        name = params.get("name")
        args = params.get("arguments") or {}
        handler = TOOL_HANDLERS.get(str(name))
        if handler is None:
            return {
                "jsonrpc": "2.0",
                "id": msg_id,
                "result": _tool_result(
                    {"status": "unavailable", "reason": "không có tool tên %r" % (name,)},
                    is_error=True,
                ),
            }
        try:
            payload = handler(args if isinstance(args, dict) else {})
        except BlockedPathError as e:
            payload = {"status": "unavailable", "reason": "path bị chặn: %s" % e}
        except Exception as exc:
            _log("tool %s lỗi: %r" % (name, exc))
            payload = {"status": "error", "reason": repr(exc)}
        return {"jsonrpc": "2.0", "id": msg_id, "result": _tool_result(payload)}
    # notifications (initialized/cancelled...) và method lạ: không phản hồi request lạ.
    if method and method.startswith("notifications/"):
        return None
    if is_request:
        return {
            "jsonrpc": "2.0",
            "id": msg_id,
            "error": {"code": -32601, "message": "method not found: %r" % (method,)},
        }
    return None


def serve(stdin: Any, stdout: Any) -> None:
    _log("khởi động stdio, base=%s host=%s" % (BASE_URL, ALLOWED_HOST))
    if not read_api_key():
        _log("chưa có MIXHURT_MCP_READ_KEY/MIXHURT_API_KEY — route admin sẽ trả unavailable")
    for line in stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except json.JSONDecodeError as e:
            _log("JSON không hợp lệ: %r" % (e,))
            continue
        if not isinstance(msg, dict):
            _log("message không phải object")
            continue
        try:
            resp = handle_message(msg)
        except Exception as exc:
            _log("handle_message lỗi: %r" % (exc,))
            resp = None
        if resp is not None:
            stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
            stdout.flush()


if __name__ == "__main__":
    serve(sys.stdin, sys.stdout)