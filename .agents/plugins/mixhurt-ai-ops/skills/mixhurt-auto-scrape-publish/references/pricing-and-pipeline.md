# Pricing & Auto-Publish Pipeline Reference

## 1. Zero-Markup Formula ("Giữ nguyên giá")

In `worker/viber-ai.ts` (`applyMarkupAndRounding`):

```ts
raw = safeBase * (1 + safeMarkup / 100);
// rounding === 0 -> Math.round(raw * 100) / 100  (EXACT 2 decimals — RECOMMENDED)
// rounding === 1 -> Math.max(1, Math.round(raw))  (rounds 4.60 -> 5.00 — alters decimal prices!)
// rounding === 5 -> Math.max(1, Math.round(raw / 5) * 5)
```

- **Strict Zero-Markup Settings**:
  - `markup_percent = 0`
  - `price_rounding = 0` (when preserving exact grosz prices such as `3.50`, `4.60`, `14.50 zł`)
- **Playwright Scraper (`scraper.py`)**:
  - `unit_price_pln = clean_pln_price(unit_price_el)`
  - `pack_price_pln = round(unit_price_pln * qty, 2)` when supplier page displays per-piece price + minimum pack quantity.
  - Zero markup is added.

## 2. Batch Auto-Publish Endpoints

| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/internal/sheets/products/batch` | `X-Sheets-Secret` (`SHEETS_SYNC_SECRET`) | Upsert batch of normalized products directly into D1 |
| `POST` | `/api/admin/products` | Admin session cookie | Create single product |
| `PATCH` | `/api/admin/products/:id/price` | Admin session cookie | Update product price & `min_floor_price` |
| `POST` | `/api/admin/products/bulk-publish` | Admin session cookie | Publish approved drafts (`is_published = 1`) |
| `POST` | `/api/viber/ingest` | `X-Bridge-Token` (`BRIDGE_TOKEN`) | Ingest image + text from Viber Desktop bridge |

## 3. Quarantine Criteria (Never Auto-Publish)

A scraped/ingested item MUST remain `is_published = 0` (draft) if ANY of the following holds:
- `pack_price` is `NULL`, `NaN`, or `<= 0`
- `sku` is empty or fails uniqueness check
- `name` is empty or `< 4` characters
- `pack_size <= 0`
