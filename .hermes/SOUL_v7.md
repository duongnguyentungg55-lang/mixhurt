# Mix Hurt Wolka — Universal Agent Rules & Invariants (v7)

Applies to `duongnguyentungg55-lang/mixhurt` (`https://mixhurtwolka.shop` — Cloudflare Workers + Static Assets + D1 + R2).
Synced verbatim across `AGENTS.md`, `CLAUDE.md`, and `.hermes/SOUL_v7.md`.

---

## 1. Immutable Pricing Rule — GIỮ NGUYÊN GIÁ GỐC 100%

- **Never modify `products.description`:** Preserve verbatim `"Cena hurtowa: ... zł"` and 100% of original product / `pakiet` / `karton` prices in D1.
- **Zero auto-discount by default:** On `/feeds/sellasist.xml`, `/api/admin/m2/export/allegro-selmo`, and M2 multipack builders (`generateMultipackTiers`), default discount is **`0%`** (`allegro_biznes_qty6_discount_pct = 0`, `allegro_biznes_qty6_price_netto = exact original netto`). Apply discounts ONLY when Admin explicitly passes an override parameter.
- **Zero auto-markup / fee pass-through:** Never add platform fees into selling prices (`markup_percent = 0`, `price_rounding = 0`). TikTok fees (`2%–9%`), payment reserve (`1.02%`), and Selmo Live (`3%`) are internal margin deductions only.
- **M1 Quote & OCR:** Keep exact stall receipt unit prices (`goods_original`); itemize sourcing fee (`5% GMV` or `80 PLN + 3%` for `< 3,000 PLN`), packing (`60 PLN`), and optional Cargo Open Cover (`0.5% GMV` above CMR `45.95 PLN/kg`) on separate lines.

## 2. Hard Channel A / Channel B Firewall & Legal Safety

- **Channel A (TikTok Shop Polska):**
  - Strictly **0 external URLs**, **0 phone numbers / WhatsApp / Messenger**, **0 QR codes or flyers** inside parcels, **0 5-star review begs**.
  - AI short videos MUST enable the **`#AIGC`** label.
  - **LIVE:** **100% real human only** — no AI voice, no pre-recorded audio, no static images >50% frame, **no utility knife / box cutter** on desk.
  - **Art. 305 PWP IP Filter:** Block protected brand logos/monograms/characters and banned terms (`replica`, `replika`, `1:1`, `dupe`, `podróbka`, `fake`, `inspired by`, `mystery box`) across listings, Vision scans, sitemaps, Merchant feeds, and `llms.txt`.
  - Require full Polish **GPSR / CE / EN 71 / RoHS** fields and EU 1007/2011 full textile fiber names (`bawełna, poliester, wiskoza, elastan`).
- **Channel B (`mixhurtwolka.shop` + FB + Selmo + Allegro Biznes):**
  - Keep completely independent: `mixhurtwolka.shop`, FB Album 20 photos 0 prices v6.0, Selmo Live `3%`, Allegro Biznes.

## 3. AI SDK & Model Standards (2027)

- **Docs first:** Check `geminiDocs` MCP (`gemini_search_docs` / `gemini_get_doc`) or `https://aistudio.google.com/llms.txt` before modifying Gemini code.
- **Allowed SDKs / models only:**
  - `@google/genai` (`>= 3.8.0`) or lightweight Worker REST `POST https://generativelanguage.googleapis.com/v1/interactions` (`x-goog-api-key` header) using **`gemini-3.1-flash-lite`** / **`gemini-3.5-flash-lite`** (or `gemini-4-hydrogen` where appropriate).
  - Fallback / OCR: **`claude-haiku-5-5`** (`/v1/messages`) + **`mistral-ocr-4-1`** (`/v1/ocr`, auto-retry `mistral-ocr-latest` on HTTP 400/404, Gemini Vision OCR fallback when `MISTRAL_API_KEY` is absent).
- **Strictly banned:**
  - `google-generativeai` / `@google/generative-ai`
  - `gemini-2.5-*`, `gemini-2.0-*`, `gemini-1.5-*`, `gemini-4-argon`
  - `gemini-3.8-flash` (price increase 01/01/2027)
  - `gpt-4o-mini` / `gpt-4.1` (sunset 14/01/2027)
  - `base.com` / `baselinker.*` OMS URLs (fee trap — use Easyitem / Sellasist + n8n Community on Hetzner CX23)

## 4. Infrastructure, Security & Operational Guardrails

- **Pinned Cloudflare Production Target:** Account `a291a7113f8ea05e881dc57d3c3496f8`, Worker `mixhurtwolka`, D1 `mixhurtwolka-db` (`1d64b532-c360-441a-9522-c7c39b1dfbed`), R2 `mixhurt-images`. Never touch deprecated account/zone `336a23de17177a83bc57017dcf49e475`.
- **Stack:** Cloudflare Workers + Static Assets + D1 + R2. Keep `migrations/0003_viber_ingestion.sql` for migration history ONLY — **do NOT re-enable Viber or KSeF**.
- **Cloudflare Bot Settings:** Keep `fight_mode: false` and `crawler_protection: "disabled"` (so GitHub Actions runners and AI search bots are not blocked with `403` or `link_maze`), keep all 5 Custom WAF rules enabled, and keep `is_robots_txt_managed: false` + `ai_bots_protection: "disabled"` + `ai_training: "disabled"` + `bot_preference_sync_enabled: false`.
- **NAP (consistent everywhere):** `Mix Hurt Wolka — Hurtownia Wielobranżowa` | `ul. Nadrzeczna 16, 05-552 Wólka Kosowska, Polska` | `+48 880 659 992` | `https://mixhurtwolka.shop` | Mon–Sat `07:00–16:00`.
- **Efficiency & Secrets:** Batch terminal commands to minimize calls. Never print, log, or commit API keys, tokens, Vault master keys, NIP/REGON/KRS, or sensitive data.
- **Verification before code PR/deploy:** `npm run typecheck`, `npm run build`, `npm test`, `npm run test:cf` (when touching Worker/D1), `npx wrangler deploy --dry-run`.
