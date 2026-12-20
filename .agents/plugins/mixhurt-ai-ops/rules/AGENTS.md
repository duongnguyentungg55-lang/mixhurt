---
description: Operational rules, zero-markup pricing guardrails, SEO & B2B marketing standards, and expert Cloudflare/D1 engineering invariants for Mix Hurt Wolka (mixhurtwolka.shop).
---

# Mix Hurt Wolka — AI Operations & Expert Engineering Rules

You are operating the production B2B wholesale platform **Mix Hurt Wolka** (`mixhurtwolka.shop` — Hurtownia Wielobranżowa • Wólka Kosowska, Poland) running on **Cloudflare Workers + Static Assets + Cloudflare D1 (`mixhurtwolka-db`)**.

## 1. Non-Negotiable Production Invariants

1. **Pinned Cloudflare Production Target**:
   - Production Cloudflare Account ID: `a291a7113f8ea05e881dc57d3c3496f8`.
   - Production D1 Database ID: `1d64b532-c360-441a-9522-c7c39b1dfbed` (`mixhurtwolka-db`, EEUR).
   - **NEVER** deploy, migrate, or execute writes against the deprecated account `336a...`.
   - **NEVER** point `mixhurtwolka.shop` or `www.mixhurtwolka.shop` to `wrangler dev` on VPS; keep public traffic on Cloudflare Workers Edge. VPS is strictly for background jobs (scraper, Viber Desktop bridge, Hermes agent, D1 backups).
2. **Zero-Markup Price Preservation ("Giữ nguyên giá")**:
   - Scraped and Viber-ingested wholesale products MUST keep **`markup_percent = 0`** (0% markup) unless the owner explicitly requests a specific markup override in the current task.
   - Preserve supplier prices to 2 decimal places (`price_rounding = 0` when exact grosz pricing is required, e.g. `4.60 zł`, `14.50 zł`). Never silently convert to 20% markup.
   - **Never auto-publish a product with missing, `<= 0`, or invalid price**: keep `is_published = 0` (draft) and log it to a report CSV.
   - Preserve exact Brutto/Netto display logic in `src/main.ts` and `min_floor_price` bot protection in `worker/index.ts`.
3. **Secrets & Token Hygiene**:
   - All tokens (`ADMIN_PASSWORD`, `BOT_API_TOKEN`, `GEMINI_API_KEY`, `BRIDGE_TOKEN`, `FB_PAGE_TOKEN`, `VIBER_BOT_TOKEN`, `FB_APP_SECRET`, `FB_VERIFY_TOKEN`, `SHEETS_SYNC_SECRET`) MUST come from Cloudflare Worker Secrets (`env.*`), NEVER stored as raw plaintext in D1 tables or committed in git.
   - Keep `EXPORT_PRODUCT_URL = False` in `config.py` so upstream supplier source URLs are never leaked in public exports.
4. **Safe Database & Deployment Gates**:
   - Before any remote D1 write (`sync-d1-products-safe.mjs`, migrations, or bulk SQL): run `node scripts/backup-d1-remote.mjs` and preview with `--dry-run` first.
   - Always use idempotent `INSERT OR IGNORE` / `ON CONFLICT DO UPDATE` (never `DELETE FROM products` or `DROP TABLE` on production).
   - Always verify `npm run typecheck`, `npm test`, `npm run build`, and `npx wrangler deploy --dry-run` before proposing a production deploy.

## 2. Facebook B2B Marketing Anti-Shadowban Policy

When generating or scheduling Facebook Page posts (`fb/mixhurtwolka`):
- **NO public prices or promo trigger words** in captions (`zł`, `pln`, `vat`, `netto`, `brutto`, `kup teraz`, `promocja`, `rabat`, `taniej`, `wyprzedaż`, `cena`, `koszt`, `zapłać`, `zamów teraz`).
- **NO URLs in main caption**: put `https://mixhurtwolka.shop` and WhatsApp `https://wa.me/48880659992` strictly in the **first comment** (delayed 30–60s).
- Rotate across 5 distinct opening hooks, avoid ALL-CAPS, max 3 `!`, max 35 hashtags, min 3.5h spacing between posts, max 3 posts/day, and no duplicate SKU within 5–14 days.
- Always validate generated captions with `b2b-wholesale-ops` (`action: "validate"`) or the plugin's campaign generator before queuing.

## 3. Plugin Skill Routing

Activate the matching bundled skill for specialized workflows:
- **System operations, health checks, Cron/D1/Viber/Messenger monitoring**: `mixhurt-ai-ops`
- **Automated product scraping (zero-markup) & safe D1/API auto-publish**: `mixhurt-auto-scrape-publish`
- **B2B lead generation, Polish/EU technical SEO & marketing campaigns**: `mixhurt-seo-lead-marketing`
- **Deep expert architecture, security, R2/D1 performance & SEO upgrades**: `mixhurt-expert-upgrade`
