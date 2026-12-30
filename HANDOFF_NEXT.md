# HANDOFF_NEXT — Mix Hurt Wolka (`mixhurtwolka.shop`)

- **Pre-handoff `HEAD`:** `082660c` (`main`, synced with `origin/main`)
- **Latest live Worker version:** `79d0d133-3fda-414d-839e-862bf12dbc58` (account `a291a7113f8ea05e881dc57d3c3496f8`, D1 `1d64b532-c360-441a-9522-c7c39b1dfbed`)
- **Latest D1 migrations applied live:**
  - `0019_ecosystem_2026_2027.sql` (7 tables: M1 orders/OCR/batches, GPSR, M2 multipacks, audit events, webhook logs)
  - `0020_ecosystem_expert_upgrade.sql` (4 tables: `ecosystem_vault_secrets`, 50 `m1_whitelist_stalls`, `m1_deposit_ledger`, 6 `m2_reference_presets`)
  - `0021_seo_indexnow.sql` (2 tables: `seo_indexnow_state`, `seo_indexnow_logs`, public key `8f4c2e91b7a64d30a512c8e90f7b3a41`)
- **CI/CD status:** `CI` (`52842430795`) & `Production Autopilot Deploy` (`52842430843`) both **GREEN** on `082660c` after disabling Cloudflare `bot_fight_mode` and `crawler_protection` (`link_maze`). All 5 Custom WAF rules remain enabled.

## Live Endpoints
- **M1 / M2 / Vault (Admin-protected):**
  - `/api/admin/ecosystem/{health,vault,test-connections,n8n-workflow}`
  - `/api/admin/m1/{orders,quote,ocr,batches,stalls,deposits,flywheel}`
  - `/api/admin/m2/{overview,presets,unit-comparison,gpsr-slip,multipack,multipack/calculate,compliance/scan,compliance/gpsr/:sku,compliance/events,oms/sync,export/allegro-selmo}`
- **Public Webhooks & Compliance:** `/api/webhooks/whatsapp`, `/api/compliance/gpsr/:sku`, `/api/health`
- **Feeds (keep-original-price invariant):** `/feeds/sellasist.xml` (`discount=0%`), `/feeds/google-merchant.xml` (exact brutto PLN + Art. 305 filter), `/feeds/merkandi.xml`
- **SEO & AI Search (GEO):** `/robots.txt` (clean, AI bots allowed), `/sitemap.xml`, `/sitemaps/{static-hubs,categories,products-1..3}.xml`, `/llms.txt`, `/llms-full.txt`, `/8f4c2e91b7a64d30a512c8e90f7b3a41.txt`, `/api/seo/{status,indexnow}`
- **UI:** `index.html` (`#adminTabSettings` → Zero-CLI AES-256-GCM Vault) & `/command-center` (tabs `M1 Gom Hàng AI & OCR`, `M2 TikTok & Tuân Thủ`, `SEO & IndexNow`)

## Secrets Status
- **Already set on Cloudflare Worker (11 secrets, never print values):** `ADMIN_PASSWORD`, `BOT_API_TOKEN`, `FB_PAGE_TOKEN`, `GEMINI_API_KEY`, `IOS_ADMIN_API_KEY`, `N8N_WEBHOOK_SECRET`, `OMS_WEBHOOK_SECRET`, `SCRAPER_INGEST_API_KEY`, `SESSION_SECRET`, `VAULT_MASTER_KEY`, `WHATSAPP_VERIFY_TOKEN`.
- **Pending third-party keys (enter via Admin Vault UI):** `MISTRAL_API_KEY`, `ANTHROPIC_API_KEY`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_PHONE_NUMBER_ID`, `N8N_WEBHOOK_URL`, `FURGONETKA_API_KEY`, `EASYITEM_API_KEY`, `EASYITEM_WEBHOOK_URL`, `SELLASIST_API_KEY`, `SELLASIST_WEBHOOK_URL`.

## Priority Queue
1. **Task 1 (SEO Edge-SSR — ALREADY LIVE at `e82bd98` / `082660c`, verify/complete only if needed):**
   - `/hurtownia/:slug` (14 categories), `/produkt/:slug-:sku`, 5 `hreflang` hubs (`PL/DE/CS/UK/VI`), Sitemap Index + IndexNow (06:00 & 13:00 CET), `/llms.txt` & `/llms-full.txt`, `/feeds/google-merchant.xml`, tab `SEO & IndexNow` in `/command-center`, `WholesaleStore` `openingHoursSpecification` (Mon–Sat `07:00–16:00`) and `og-image.png`.
   - Manual owner step remaining: create/verify Google Business Profile at `ul. Nadrzeczna 16, 05-552 Wólka Kosowska` with 10 real warehouse photos, then add Maps URL to `hasMap`/`sameAs`.
2. **Task 2 (TikTok Studio & Pixel Kênh B — PENDING):**
   - Implement `/api/admin/m2/export/tiktok-csv` (Channel A safe, original netto/brutto, 0 external links/phones/QR, Art. 305 PWP filtered).
   - Implement `/api/admin/m2/tiktok-script` (Polish short-video scripts with `#AIGC` reminder + human-only LIVE checklist).
   - Add optional `TIKTOK_PIXEL_ID` config strictly for **Channel B** (`mixhurtwolka.shop`, never inside Channel A parcels/listings).

## Other Open Notes
- D1 `mixhurtwolka-db` is ~380.5 MB / 500 MB (~76% full; `media_assets` base64 rows dominate) — fix `scripts/migrate-d1-media-to-r2.mjs` (`--remote`, SQL escaping, R2 verify-before-clear) before running migration.
- Reconcile `messenger_id` (`mixhurtwolka` in D1 vs `61597170003642` in HTML/workflow defaults).
- Do NOT re-run `FB Autopilot` outside scheduled hours without explicit intent; `wc`/`wh` upstream 403s in `Daily Scrape Zero-VPS` are non-fatal (`continue-on-error: true`).
