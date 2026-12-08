# Mix Hurt Wolka — Wholesale Storefront (`mixhurtwolka`)

Production wholesale B2B e-commerce storefront for **Mix Hurt Wolka — Hurtownia Wielobranżowa • Wólka Kosowska**, running on **Cloudflare Workers + Static Assets + Cloudflare D1**.

## Architecture

- **Frontend (`index.html`, `src/main.ts`, `src/styles.css`)**: Vite + TypeScript + Tailwind CSS v4 (compiled CSS/JS, zero runtime CDN scripts, strict CSP).
- **Backend (`worker/index.ts`, `worker/security.ts`)**: Hono API on Cloudflare Workers handling `/api/*`:
  - `GET /api/health` — D1 health check
  - `GET /api/bootstrap` — Catalog + public store settings + admin session check
  - `GET /api/products` — Product catalog
  - `GET /api/media/:id` — Immutable-cached uploaded product images and logos stored in D1
  - `POST /api/orders` — Authoritative server-side volume (`-5%` / `-10%`) and promo (`HURT5` / `SWIETA`) calculation, order code generation (`MHW-YYYYMMDD-XXXXXX`), and D1 persistence
  - `POST /api/admin/login`, `POST /api/admin/logout`, `GET /api/admin/me` — Constant-time / PBKDF2-SHA256 authentication with `HttpOnly` session cookies and IP brute-force throttling
  - `GET /api/admin/orders`, `PATCH /api/admin/orders/:id` — Order tracking & status management
  - `POST/PUT/DELETE /api/admin/products`, `POST /api/admin/products/restore`, `POST /api/admin/media`, `PUT /api/admin/settings`
- **Database (`migrations/`)**: Cloudflare D1 (`mixhurtwolka-db`, `EEUR`) storing products, orders, store settings, uploaded media, and admin sessions.
- **Security & Observability (`public/_headers`, `wrangler.jsonc`)**: Security headers (`CSP`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`), Workers Logs + Traces enabled, Smart Placement enabled.

## Local Development

```bash
npm install
cp .dev.vars.example .dev.vars   # Set ADMIN_PASSWORD for local dev
npm run db:migrate:local         # Apply D1 migrations locally
npm run typegen                  # Regenerate worker-configuration.d.ts after config changes
npm run build                    # Build Vite + Tailwind CSS into dist/client
npm run dev                      # Start local Cloudflare Worker + D1 via wrangler dev
```

## Verification

```bash
npm run typecheck
npm test
npx wrangler deploy --dry-run
```

## Production Deployment & Custom Domain

- **Production Secret**: Set `ADMIN_PASSWORD` via `npx wrangler secret put ADMIN_PASSWORD` (or Cloudflare Dashboard -> Workers -> `mixhurtwolka` -> Settings -> Variables and Secrets).
- **Remote D1 Migrations**: `npx wrangler d1 migrations apply DB --remote`
- **Deploy**: `npm run deploy`
- **Attach Custom Domain**: Once your new domain's nameservers point to Cloudflare and the zone is `Active`, go to **Workers & Pages -> `mixhurtwolka` -> Settings -> Domains & Routes -> Add -> Custom Domain** and add `yourdomain.com` and `www.yourdomain.com`.
