# HANDOFF_NEXT — Mix Hurt Wolka (`mixhurtwolka.shop`)

- **All engineering tasks complete & live on `main` (`a291a7113f8ea05e881dc57d3c3496f8` / D1 `1d64b532-c360-441a-9522-c7c39b1dfbed`).**
- **D1 migrations applied live (`0019`–`0022`, `56` tables total):**
  - `0019_ecosystem_2026_2027.sql` (M1 orders/OCR/batches, GPSR, M2 multipacks, audit events, webhook logs)
  - `0020_ecosystem_expert_upgrade.sql` (`ecosystem_vault_secrets`, 50 `m1_whitelist_stalls`, `m1_deposit_ledger`, 6 `m2_reference_presets`)
  - `0021_seo_indexnow.sql` (`seo_indexnow_state`, `seo_indexnow_logs`, public key `8f4c2e91b7a64d30a512c8e90f7b3a41`)
  - `0022_company_legal_profile.sql` (schema-only; private Admin row seeded directly into D1 without committing NIP/REGON/KRS to Git)
- **CI/CD & Crons:** `CI` & `Production Autopilot Deploy` GREEN on `main`. Hourly/daily crons verified live (`maintenance:2026-12-31`, `indexnow:2026-12-31:6` — 240 URLs pinged, `scan:2026-12-31`, `autopilot_hourly`). `bot_fight_mode` and `crawler_protection` (`link_maze`) disabled; all 5 Custom WAF rules enabled; `robots.txt` clean.

## Live Endpoints
- **M1 / M2 / Vault / TikTok (Admin-protected):**
  - `/api/admin/ecosystem/{health,vault,test-connections,n8n-workflow,company-profile}`
  - `/api/admin/m1/{orders,quote,ocr,batches,stalls,deposits,flywheel}`
  - `/api/admin/m2/{overview,presets,unit-comparison,gpsr-slip,multipack,multipack/calculate,compliance/scan,compliance/gpsr/:sku,compliance/events,oms/sync,export/allegro-selmo,export/tiktok-csv,tiktok-script}`
- **Public:** `/api/health`, `/api/webhooks/whatsapp`, `/api/compliance/gpsr/:sku`, `/api/config/tiktok-pixel` (Channel B only)
- **Feeds (100% keep-original-price):** `/feeds/sellasist.xml` (`discount=0%`), `/feeds/google-merchant.xml` (exact brutto PLN + Art. 305 filter), `/feeds/merkandi.xml`
- **SEO & AI Search (GEO):** `/robots.txt`, `/sitemap.xml`, `/sitemaps/{static-hubs,categories,products-1..3}.xml`, `/llms.txt`, `/llms-full.txt`, `/8f4c2e91b7a64d30a512c8e90f7b3a41.txt`, `/api/seo/{status,indexnow}`, 14 `/hurtownia/:slug`, `/produkt/:slug-:sku`, 5 `hreflang` hubs (`PL/DE/CS/UK/VI`)

## Secrets Status
- **Cloudflare Worker secrets set (11):** `ADMIN_PASSWORD`, `BOT_API_TOKEN`, `FB_PAGE_TOKEN`, `GEMINI_API_KEY`, `IOS_ADMIN_API_KEY`, `N8N_WEBHOOK_SECRET`, `OMS_WEBHOOK_SECRET`, `SCRAPER_INGEST_API_KEY`, `SESSION_SECRET`, `VAULT_MASTER_KEY`, `WHATSAPP_VERIFY_TOKEN`.
- **GitHub Actions secrets set (10):** `CLOUDFLARE_API_TOKEN`, `FB_PAGE_ID`, `FB_PAGE_TOKEN`, `GEMINI_API_KEY`, `NVIDIA_API_KEY`, `R2_ACCESS_KEY_ID`, `R2_ENDPOINT_URL`, `R2_SECRET_ACCESS_KEY`, `SCRAPER_INGEST_API_KEY`, `SCRAPER_INGEST_URL`.
- **Optional owner-only third-party keys (enter via Admin Vault UI — zero CLI):** `MISTRAL_API_KEY`, `ANTHROPIC_API_KEY`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_PHONE_NUMBER_ID`, `N8N_WEBHOOK_URL`, `FURGONETKA_API_KEY`, `EASYITEM_API_KEY`, `EASYITEM_WEBHOOK_URL`, `SELLASIST_API_KEY`, `SELLASIST_WEBHOOK_URL`, `TIKTOK_PIXEL_ID` (Channel B only).

## Owner Manual Follow-Ups
1. Paste third-party keys above in `Panel Admina → Cài đặt → Kết nối AI, WhatsApp & OMS` as accounts are provisioned, then click **Test kết nối AI / OCR / Webhook**.
2. Create/verify **Google Business Profile** at `ul. Nadrzeczna 16, 05-552 Wólka Kosowska` (Mon–Sat `07:00–16:00`, `+48 880 659 992`) with 10 real warehouse photos.
3. Verify latest VAT status (`BRAK` from 2019 in `company_legal_profile`) & address mismatch (`Nadrzeczna 3E` vs public `16`) before registering TikTok Shop Polska / Allegro Biznes under that entity.
4. Plan D1 → R2 media migration (`mixhurtwolka-db` is ~380.5 MB / 500 MB) after fixing `scripts/migrate-d1-media-to-r2.mjs` (`--remote`, SQL escaping, R2 verify-before-clear).
5. Reconcile `messenger_id` (`mixhurtwolka` in D1 vs `61597170003642` in HTML/workflow defaults).
