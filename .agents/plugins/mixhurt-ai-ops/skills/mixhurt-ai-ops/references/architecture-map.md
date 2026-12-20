# Mix Hurt Wolka — System Architecture Map

## 1. Production Infrastructure

- **Domain**: `https://mixhurtwolka.shop` & `https://www.mixhurtwolka.shop`
- **Cloudflare Account ID (Pinned)**: `a291a7113f8ea05e881dc57d3c3496f8` (NEVER use old `336a...`)
- **Cloudflare Worker**: `mixhurtwolka` (`worker/index.ts`, Smart Placement, Logs + Traces enabled)
- **Cloudflare D1**: `mixhurtwolka-db` (`1d64b532-c360-441a-9522-c7c39b1dfbed`, EEUR)
- **Bindings**: `DB` (D1), `ASSETS` (Static Vite bundle), `AI` (Workers AI), `IMAGES` (Cloudflare Images)
- **VPS Role (`deploy/vps/`)**: Background worker ONLY (scraper, Viber Desktop bridge, Hermes agent, D1 backups). Never route main storefront domain through `wrangler dev`.

## 2. Core Worker Route Groups (`worker/index.ts`)

| Group | Endpoints | Notes |
| :--- | :--- | :--- |
| **Storefront & SEO** | `GET /`, `GET /sitemap.xml`, `GET /sitemaps/core.xml`, `GET /sitemaps/products-:n.xml`, `GET /api/health`, `GET /api/bootstrap`, `GET /api/products`, `GET /api/media/:id`, `POST /api/search/image` | Full ~15,268 merged catalog (D1 + static `extra-products.json`). Dynamic `HTMLRewriter` SEO + `Product`/`Offer`/`BreadcrumbList`/`CollectionPage` JSON-LD for `/?produkt=` and `/?kategoria=`. `/api/bootstrap` uses 30m Edge Cache + 10m isolate memo. |
| **Orders** | `POST /api/orders`, `GET /api/admin/orders`, `PATCH /api/admin/orders/:id` | Authoritative server-side `-5%`/`-10%` volume discounts & `HURT5`/`SWIETA` promo codes. |
| **Admin Auth & Catalog** | `POST /api/admin/login`, `GET /api/admin/me`, `POST/PUT/DELETE /api/admin/products`, `PATCH /api/admin/products/:id/price`, `POST /api/admin/products/:id/publish`, `POST /api/admin/products/bulk-publish` | PBKDF2-SHA256 (100k iterations), `HttpOnly` cookie, IP brute-force throttling. |
| **Viber Ingestion** | `POST /api/viber/webhook`, `POST /api/viber/ingest`, `GET/PUT /api/admin/viber/config`, `POST /api/admin/viber/items/:id/publish` | Reads `BRIDGE_TOKEN` & `VIBER_BOT_TOKEN` from `env.*`. Zero-markup default (`markup_percent = 0`). |
| **Hot Hit & FB Autopost** | `POST /api/hothit/interaction`, `GET /api/admin/hothit/ranking`, `POST /api/admin/hot-hit/scan-multi-source`, `POST /api/admin/hot-hit/queue-bulk`, `POST /api/admin/facebook/publish`, `POST /api/admin/fb/auto-post` | Uses `src/skills/skillManager.js` (`b2b-wholesale-ops` & `competitor-news-monitor`). |
| **Messenger & Internal Bots** | `GET/POST /api/messenger/webhook`, `GET /api/internal/bot/price`, `POST /api/internal/bot/check-cart`, `POST /api/internal/bot/order-log`, `GET/POST /api/internal/sheets/products` | Single D1-backed Messenger webhook. Enforces `min_floor_price`. |
| **Command Center** | `GET /command-center`, `/command-center.html` | Protected with `X-Robots-Tag: noindex, nofollow` and `Cache-Control: private, no-store`. |

## 3. Cron Triggers (`wrangler.jsonc`)

- `0 4,5 * * *` (05:00/06:00 Warsaw DST-safe window for `competitor-news-monitor` 06:00 Warsaw lock)
- `30 5,6 * * *` (Morning `publishScheduledPosts` window)
- `30 17,18 * * *` (Evening `publishScheduledPosts` window)

## 4. Valid Store Categories (`worker/viber-ai.ts`)

1. `Odzież`
2. `Piżamy i Bielizna`
3. `Obuwie`
4. `Torebki i Plecaki`
5. `Biżuteria`
6. `Rękawiczki`
7. `Skarpety`
8. `Akcesoria`
9. `Perfumy, Kosmetyki i Zapachy`
10. `AGD`
11. `Zabawki`
12. `Prezenty`
13. `Kolekcja Świąteczna`
14. `Palety i Kartony`
