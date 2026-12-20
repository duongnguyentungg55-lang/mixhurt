---
name: mixhurt-expert-upgrade
description: >-
  Expert-level architecture audit, security hardening, Cloudflare Workers/D1/R2
  optimization, technical SEO engineering, and prioritized upgrade execution
  for Mix Hurt Wolka (mixhurtwolka.shop). Use when performing deep system
  reviews, planning P0/P1/P2 upgrades, modularizing worker/index.ts, migrating
  D1 media to R2, upgrading sitemaps/JSON-LD, or hardening security and CI.
---

# Expert System Upgrade & Hardening (`mixhurt-expert-upgrade`)

This skill equips the agent with a Principal Cloudflare + B2B E-Commerce Architect workflow for inspecting, prioritizing, and executing production-safe system upgrades on `mixhurtwolka.shop`.

## Step 1: Run Automated Deep-Dive Expert Audit

Run the bundled auditor from the repository root to produce a live, codebase-backed **P0 / P1 / P2** upgrade report across Security, Cloudflare Workers/D1/R2, Pricing/Catalog Integrity, Technical SEO, and Marketing Copy:

```bash
node .agents/plugins/mixhurt-ai-ops/skills/mixhurt-expert-upgrade/scripts/expert-system-audit.mjs
```

Export as a shareable Markdown report:

```bash
node .agents/plugins/mixhurt-ai-ops/skills/mixhurt-expert-upgrade/scripts/expert-system-audit.mjs \
  --markdown reports/expert-upgrade-audit.md
```

Audit all local product images (`public/pimg/`) for true Full HD (`>=1080px`) / HD (`>=800px`) resolution and export SD/Thumbnail SKUs for re-scraping:

```bash
node .agents/plugins/mixhurt-ai-ops/skills/mixhurt-expert-upgrade/scripts/audit-product-images-hd.mjs \
  --csv reports/low-res-images.csv
```

## Step 2: Prioritized Upgrade Execution Protocol

Execute upgrades strictly in priority order, one isolated PR/commit per wave, with full verification gates:

1. **Wave P0 — Security, Data Safety & Zero-Markup Guarantees**:
   - Ensure `FB_PAGE_TOKEN`, `VIBER_BOT_TOKEN`, `BRIDGE_TOKEN`, `ADMIN_PASSWORD`, `BOT_API_TOKEN`, `GEMINI_API_KEY` are declared in `wrangler.jsonc` `secrets.required` and set via `wrangler secret put`.
   - Backup D1 (`scripts/backup-d1-remote.mjs`) before running pending cleanup migrations (`0009_remove_raw_tokens.sql`, `0010_drop_dup_sku_index.sql`).
   - Change `viber_settings` default `price_rounding` from `1` to `0` if exact 2-decimal grosz prices must never be rounded up/down.
2. **Wave P1 — High-Impact SEO, Performance & Media Scaling**:
   - **Sitemap Index**: Replace the `2,000`-item cap in `worker/index.ts` (`/sitemap.xml`) with a Sitemap Index serving paginated sitemaps (`/sitemap-products-1.xml`, etc.) + `<lastmod>` so all 10,000+ SKUs are indexed by Google.
   - **Product + Offer + BreadcrumbList JSON-LD**: Extend `injectSeoMetadata()` in `worker/index.ts` to inject dynamic structured data on `/?produkt=...` and `/?kategoria=...` for Google Rich Results.
   - **R2 Media Binding**: Add `r2_buckets` (`MEDIA_BUCKET` -> `mixhurt-images`) to `wrangler.jsonc`, migrate base64 `media_assets` out of D1 via `scripts/migrate-media-to-r2.js` to cut D1 row reads and payload latency.
   - **Fix Polish Marketing Copy Typos**: Clean up `"lód hurtowy"` -> `"lot hurtowy"`, `"dettagicznych"` -> `"detalicznych"`, `"#SprzedażWoli"` -> `"#WólkaKosowskaHurt"` in `src/skills/skillManager.js`.
3. **Wave P2 — Maintainability, Modularization & Observability**:
   - **Modularize `worker/index.ts`** (currently >6,000 lines) into focused Hono sub-routers: `worker/routes/catalog.ts`, `worker/routes/orders.ts`, `worker/routes/admin.ts`, `worker/routes/viber.ts`, `worker/routes/hothit-fb.ts`, `worker/routes/messenger.ts`, `worker/routes/seo.ts`.
   - **Catalog Pack-Size Cleanup**: Reconcile `packSize=1` vs multi-pack title items (`(40 par w paczce)`) with `scripts/ai-fix-pack-size.mjs` so unit/pack pricing is 100% transparent for B2B buyers.
   - **Automated E2E Smoke & Regression Tests**: Expand Vitest suites (`test/`) to test zero-markup ingestion, dynamic Product JSON-LD injection, sitemap pagination, and FB anti-shadowban validation.

## Step 3: Mandatory Verification Gate (Every Upgrade Wave)

Before merging or deploying ANY upgrade wave:

```bash
npm run typecheck
npm test
npm run build
npx wrangler deploy --dry-run
```

## References

- Detailed architecture blueprint, R2/Sitemap/JSON-LD code patterns & migration checklists: [upgrade-roadmap.md](./references/upgrade-roadmap.md)
