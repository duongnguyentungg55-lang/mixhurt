---
name: mixhurt-auto-scrape-publish
description: >-
  Automated wholesale product scraping (strictly preserving original supplier
  price with 0% markup / giữ nguyên giá) and safe automated publishing to Mix
  Hurt Wolka (mixhurtwolka.shop). Use when scraping Polish wholesale suppliers
  via scraper.py, ingesting Viber feeds, normalizing CSV/JSON catalogs,
  verifying zero-markup pricing, deduplicating SKUs, or auto-publishing to D1
  or the Worker API.
---

# Automated Product Scraping (Zero-Markup) & Auto-Publishing

This skill automates the full pipeline from Polish wholesale sources (`scraper.py`, `viber-auto-master.py`, or competitor feeds) into the `mixhurtwolka.shop` catalog while **strictly preserving original supplier prices (`markup_percent = 0`)**.

## Core Pricing & Safety Rules (Non-Negotiable)

1. **Zero-Markup Invariant ("Giữ nguyên giá")**:
   - `final_pack_price = round2(source_pack_price)` — **0% markup**.
   - Never apply legacy `20%` markup or integer rounding that shifts grosz pricing (e.g., `4.60 zł` must remain `4.60 zł`, `14.50 zł` must remain `14.50 zł`).
2. **No Zero-Price Publishing**:
   - Rows with `pack_price <= 0`, `NaN`, or empty price MUST be quarantined (`is_published = 0`) and written to a quarantine report. Never publish `0 zł` products to storefront.
3. **Supplier Privacy**:
   - Keep `EXPORT_PRODUCT_URL = False` in `config.py` so upstream wholesale links are stripped from exported files.
4. **Idempotent Publishing Only**:
   - Deduplicate by normalized uppercase `SKU` against existing `public/pimg/extra-products.json` and D1 `products`.
   - Use `INSERT OR IGNORE` / upsert-by-SKU; never wipe existing products.

## End-to-End Automated Workflow

### Step 1: Audit Zero-Markup Configuration Before Scraping

```bash
node .agents/plugins/mixhurt-ai-ops/skills/mixhurt-auto-scrape-publish/scripts/verify-zero-markup.mjs
```

Confirm all codebase checks pass (no unintended 20% markup defaults, `EXPORT_PRODUCT_URL = False`).

### Step 2: Scrape Wholesale Source (Preserving Original Prices)

- **Web supplier (Playwright)**:
  1. Ensure `TARGET_URL` is configured in `.env` (never committed) and selectors in `config.py` match the supplier DOM.
  2. Run:
     ```bash
     python3 scraper.py
     ```
  3. Output lands in `output/products_YYYYMMDD_HHMMSS.csv` (and `.xlsx`) with exact `pack_price_pln` and `unit_price_pln`.
- **Viber supplier groups**:
  1. Confirm `viber_settings.markup_percent = 0` (and `price_rounding = 0` for exact decimal prices).
  2. Run `scripts/viber-auto-master.py` with `MIXHURT_BRIDGE_TOKEN` in environment.

### Step 3: Normalize, Deduplicate & Validate Scraped Output (Dry-Run First)

Convert the latest scraped CSV into validated, zero-markup, SEO-enriched catalog payloads + idempotent D1 SQL:

```bash
node .agents/plugins/mixhurt-ai-ops/skills/mixhurt-auto-scrape-publish/scripts/scrape-and-normalize.mjs \
  --input output/products_20261211_174430.csv \
  --dry-run
```

Remove `--dry-run` to write output artifacts into `output/normalized/`:
- `normalized-products.json` (ready for `extra-products.json` merge or Worker batch API)
- `insert-products.sql` (idempotent `INSERT OR IGNORE INTO products ...` with `is_published = 1` ONLY for valid `packPrice > 0`)
- `quarantine-invalid-price.csv` (rows blocked from auto-publish)

### Step 4: Safe Automated Publishing to D1 / Storefront

1. **Backup D1 first**:
   ```bash
   node scripts/backup-d1-remote.mjs
   ```
2. **Dry-run D1 sync**:
   ```bash
   node scripts/sync-d1-products-safe.mjs mixhurtwolka-db --publish --dry-run
   ```
3. **Publish**:
   - **Option A (D1 Safe Sync)**: Merge validated items into `public/pimg/extra-products.json` (with verified local/R2 `imageUrl`) and run `node scripts/sync-d1-products-safe.mjs mixhurtwolka-db --publish`.
   - **Option B (Worker Batch API)**: `POST https://mixhurtwolka.shop/api/internal/sheets/products/batch` authenticated with `SHEETS_SYNC_SECRET` (see [pricing-and-pipeline.md](./references/pricing-and-pipeline.md)).
   - **Option C (Admin Bulk Publish)**: `POST https://mixhurtwolka.shop/api/admin/products/bulk-publish` for approved draft IDs.
4. **Verify**:
   - Run `node scripts/audit-d1-products.mjs` to confirm new SKUs exist with `is_published = 1` and exact zero-markup prices.

## References

- Exact price calculation, rounding rules, category mapping & batch API schema: [pricing-and-pipeline.md](./references/pricing-and-pipeline.md)
