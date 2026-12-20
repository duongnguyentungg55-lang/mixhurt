# Mix Hurt Wolka — Expert System Upgrade Roadmap

## Wave P0: Security, Secrets & Exact Zero-Markup Pricing

1. **Declare & Provision All Worker Secrets**:
   - Add `FB_PAGE_TOKEN` and `VIBER_BOT_TOKEN` to `wrangler.jsonc` -> `secrets.required`.
   - Provision via `npx wrangler secret put <KEY>` on pinned account `a291a7113f8ea05e881dc57d3c3496f8`.
   - Backup D1 (`node scripts/backup-d1-remote.mjs`), then apply `migrations/0009_remove_raw_tokens.sql` and `migrations/0010_drop_dup_sku_index.sql`.
2. **Exact Zero-Markup Precision**:
   - In `worker/viber-pipeline.ts` (`ensureViberSettings`), set default `markup_percent = 0` AND `price_rounding = 0` so decimal supplier prices (`4.60 zł`, `14.50 zł`) are preserved accurately without integer rounding distortion.

## Wave P1: High-Impact SEO, Media Offload & Copy Quality

1. **Paginated Sitemap Index (`worker/index.ts`)**:
   - Serve `/sitemap.xml` as a `<sitemapindex>` referencing:
     - `/sitemaps/core.xml` (homepage + all 14 categories)
     - `/sitemaps/products-1.xml` .. `/sitemaps/products-N.xml` (2,500 SKUs per chunk, covering all ~15,268 D1 + static products with `<lastmod>`).
   - Edge-cache each chunk (`s-maxage=3600, stale-while-revalidate=3600`).
2. **Dynamic `Product` + `Offer` + `BreadcrumbList` JSON-LD (`worker/index.ts`)**:
   - Inside `injectSeoMetadata()`, inject a `<script type="application/ld+json">` into `<head>` when `/?produkt=...` matches an active product, including `sku`, `name`, `image`, `offers.price`, `offers.priceCurrency: "PLN"`, and `availability`.
3. **Cloudflare R2 Media Offload (`wrangler.jsonc` + `scripts/migrate-media-to-r2.js`)**:
   - Add `r2_buckets` binding (`MEDIA_BUCKET` -> `mixhurt-images`).
   - Run `node scripts/migrate-media-to-r2.js` (dry-run report first) then `--apply` to move base64 blobs out of D1 `media_assets` to immutable-cached R2 objects (`Cache-Control: public, max-age=31536000, immutable`).
4. **Fix Polish Copy in `src/skills/skillManager.js`**:
   - `"lód hurtowy"` -> `"lot hurtowy"`
   - `"dettagicznych"` -> `"detalicznych"`
   - `"#SprzedażWoli"` -> `"#WólkaKosowskaHurt"`

## Wave P2: Architectural Scale & Maintainability

1. **Modularize `worker/index.ts` (6,100+ lines)**:
   - Extract domain routers into `worker/routes/`:
     - `seo.ts` (`/sitemap*.xml`, `HTMLRewriter` dynamic meta & JSON-LD)
     - `catalog.ts` (`/api/bootstrap`, `/api/products`, `/api/media/:id`, `/api/search/image`)
     - `orders.ts` (`/api/orders`, `/api/admin/orders*`)
     - `viber.ts` (`/api/viber/*`, `/api/admin/viber/*`)
     - `marketing.ts` (`/api/hothit/*`, `/api/admin/hot-hit/*`, `/api/admin/facebook/*`)
     - `messenger.ts` (`/api/messenger/webhook`, `/api/internal/bot/*`)
     - `sheets.ts` (`/api/internal/sheets/*`)
2. **Catalog Pack-Size & SEO Description Enrichment**:
   - Audit `packSize=1` items whose Polish title specifies multi-pack counts (`(40 par w paczce)`) using `scripts/ai-fix-pack-size.mjs`.
   - Enrich repetitive descriptions with SKU, pack size, size range, and category wholesale terms.
3. **CI/CD & Regression Coverage**:
   - Add Vitest unit tests verifying:
     - Zero-markup preservation (`markup_percent = 0`, `price_rounding = 0`)
     - Product JSON-LD and paginated sitemap generation
     - Anti-shadowban FB post validator (zero banned keywords, zero caption URLs).
