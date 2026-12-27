# mixhurt-mcp (Giai đoạn 1 — READ-ONLY, stdio)

MCP server Python (stdlib only, không dependency) để Hermes đọc dữ liệu mixhurtwolka.shop
**qua Worker API đã có guard timing-safe** — không đụng D1 trực tiếp, không VPS.

## Chạy

```bash
python mcp/server.py        # stdio JSON-RPC 2.0
```

Env:
- `MIXHURT_MCP_READ_KEY` (ưu tiên, scope read-only) hoặc `MIXHURT_API_KEY` — gửi qua header `X-API-Key`.
- `MIXHURT_MCP_BASE_URL` — mặc định `https://mixhurtwolka.shop`.

## Endpoint Worker thực tế đang nối (allowlist tuyệt đối trong `server.py`)

| Path | Guard phía Worker | Tool dùng |
| --- | --- | --- |
| `GET /api/health` | public | smoke |
| `GET /api/products` | public (giá sỉ công khai) | `mhw_product_lookup`, `mhw_catalog_stats` |
| `GET /api/admin/autopilot/status` | X-API-Key (`isAuthorizedScraperOrAdmin`) | `mhw_fb_queue` |
| `GET /api/internal/autopilot/status` | X-API-Key / Bearer BOT | `mhw_catalog_stats`, `mhw_fb_queue` (cấu hình **động**) |
| `GET /api/admin/alerts` | chỉ `BOT_API_TOKEN` hoặc phiên admin | `mhw_alerts` |
| `GET /api/admin/scraper/checkpoint/:code` | X-API-Key | dự phòng |

## Route guard session → tool trả `{"status":"unavailable","reason": ...}`

- `/api/admin/orders` (mhw_orders), `/api/admin/audit-log`, `/api/admin/fb/queue`,
  `/api/admin/queue/summary`, `/api/admin/tools/settings`, `/api/admin/ops/status`
  — đều `isAuthenticatedAdmin`/`requireAdmin` (cookie session), X-API-Key bị 401.
- Pipeline che PII + tổng hợp của `mhw_orders` vẫn sẵn sàng nếu sau này route mở read-key.

## Bảo mật

- Chỉ `GET`; path phải khớp regex allowlist; **không follow redirect** (`_NoRedirectHandler`).
- Timeout 10s; cap body 12 MB.
- Lớp 2 bị strip trước khi trả model: `supplier*`, `source_url`, `source_origin`,
  `hala`, `boks`, `booth`, `stoisko`, `stall*`, `internal_note` +
  16 domain NCC (mirror `PROPOSAL_BLOCKED_DOMAINS`) scrubbed thành `[supplier-redacted]`.
- PII trong đơn hàng (SĐT/email/địa chỉ/tên/NIP...) luôn che `***`.
- KHÔNG hardcode KPI (+300/+50) hay lịch FB — chỉ echo cấu động từ
  `/api/internal/autopilot/status`.
- Log stderr, không bao giờ in key.

## Test

```bash
python mcp/test_server.py     # 23 test, mock HTTP, không chạm mạng
```