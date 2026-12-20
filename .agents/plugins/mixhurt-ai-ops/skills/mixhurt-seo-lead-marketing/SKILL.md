---
name: mixhurt-seo-lead-marketing
description: >-
  B2B wholesale customer acquisition, technical SEO optimization, and
  anti-shadowban Facebook/WhatsApp marketing for Mix Hurt Wolka
  (mixhurtwolka.shop) targeting Poland & EU wholesale buyers. Use when auditing
  storefront SEO, fixing sitemap/JSON-LD/meta tags, researching Polish B2B
  keywords, generating anti-shadowban FB campaigns, or building B2B lead
  prospecting funnels.
---

# B2B Customer Acquisition & Polish/EU SEO Marketing (`mixhurt-seo-lead-marketing`)

This skill helps acquire high-intent wholesale buyers (Polish boutiques, Allegro/Empik/Erli sellers, local discount stores, and EU cross-border resellers in CZ, SK, DE, LT, RO) through **Technical SEO + Anti-Shadowban Social Distribution + Structured B2B Outreach**.

## Step 1: Run Technical & Catalog SEO Audit

Inspect `index.html`, `public/robots.txt`, `worker/index.ts` (`/sitemap.xml` & `HTMLRewriter`), and all 10,000+ catalog entries in `public/pimg/extra-products.json`:

```bash
node .agents/plugins/mixhurt-ai-ops/skills/mixhurt-seo-lead-marketing/scripts/seo-audit.mjs
```

Fix every `[FAIL]` and high-impact `[WARN]` item before launching traffic campaigns (e.g., sitemap pagination beyond 2,000 URLs, `Product` + `Offer` + `BreadcrumbList` JSON-LD on `/?produkt=...`, `hreflang="pl-PL"`, duplicate template descriptions).

## Step 2: Generate Validated B2B SEO & Anti-Shadowban Marketing Campaigns

Generate ready-to-publish Polish B2B Facebook posts (strictly verified against anti-shadowban rules: 0 prices, 0 banned words, 0 links in caption, links/WhatsApp/hashtags in delayed first comment), `Product` JSON-LD snippets, and B2B outreach templates:

```bash
node .agents/plugins/mixhurt-ai-ops/skills/mixhurt-seo-lead-marketing/scripts/generate-b2b-campaign.mjs \
  --category "Skarpety" --limit 3
```

Optional flags:
- `--sku <SKU>` — target a specific product SKU
- `--category "<StoreCategory>"` — target one of the 14 valid store categories
- `--limit <N>` — number of product packs to generate (default `3`)
- `--out <path.json>` — export full campaign bundle as JSON

## Step 3: Multi-Channel B2B Lead Acquisition Workflow

1. **Organic Google Search (High-Intent Polish/EU B2B)**:
   - Target transactional wholesale keywords per category (see [polish-b2b-seo-playbook.md](./references/polish-b2b-seo-playbook.md)): e.g. `hurtownia odzieży Wólka Kosowska`, `skarpety hurt paczki`, `zabawki hurtownia Polska`, `palety mix hurt`.
   - Ensure Google Search Console & Bing Webmaster Tools submit `https://mixhurtwolka.shop/sitemap.xml` (and paginated child sitemaps once upgraded beyond 2,000 products).
   - Maintain Google Business Profile pinned to Wólka Kosowska with weekly warehouse carton photos and direct catalog links.
2. **B2B Wholesale Directories & Marketplaces**:
   - List company profile & top 50 high-margin SKUs on Polish/EU B2B portals: **Merkandi.pl**, **PanoramaFirm.pl**, **Oferteo.pl**, **PKT.pl**, **Hurtownie.pl**, **Europages** (EU buyers).
3. **Facebook Page + B2B Groups (Anti-Shadowban Funnel)**:
   - Publish 2–3 posts/day at Warsaw peak slots (`07:30`, `12:00`, `19:30`), minimum `3.5h` apart, rotating 5 opening hooks.
   - Use soft CTA (`"Napisz HURT w komentarzu lub na Messengerze"`) so Messenger Bot (`/api/messenger/webhook`) captures leads automatically and hands off to WhatsApp `+48 880 659 992`.
4. **WhatsApp B2B Broadcast & Lead Qualification**:
   - Segment buyers by category interest (`Odzież`, `Skarpety`, `Zabawki`, `AGD`, `Palety i Kartony`) and order volume (`-5%` / `-10%` tier + promo codes `HURT5` / `SWIETA`).
   - Log every lead inquiry and repeat-buyer status so `DAILY_HOTHIT_WORKFLOW.md` prioritizes products buyers actually ask for.

## References

- Polish/EU B2B keyword clusters, buyer personas, directory checklist & outreach templates: [polish-b2b-seo-playbook.md](./references/polish-b2b-seo-playbook.md)
