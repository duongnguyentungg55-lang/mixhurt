import { describe, expect, it, vi } from "vitest";
import {
  CROSS_BORDER_HUBS,
  SEO_CATEGORIES,
  buildCanonicalProductPath,
  buildCategoriesSitemapXml,
  buildGoogleMerchantFeedXml,
  buildLlmsTxt,
  buildProductsSitemapXml,
  buildRobotsTxt,
  buildSitemapIndexXml,
  buildStaticHubsSitemapXml,
  calcBruttoPln,
  extractSkuCandidateFromParam,
  isSeoSafeText,
  sanitizeSeoSlug,
} from "../worker/seoPlatform";

describe("Mix Hurt Wolka SEO & AI Search (GEO) Platform", () => {
  it("defines all 14 industry categories and 5 cross-border hreflang hubs", () => {
    expect(SEO_CATEGORIES.length).toBe(14);
    expect(CROSS_BORDER_HUBS.map((h) => h.lang)).toEqual(["pl", "de", "cs", "uk", "vi"]);
    expect(SEO_CATEGORIES.some((c) => c.slug === "agd")).toBe(true);
    expect(SEO_CATEGORIES.some((c) => c.slug === "palety")).toBe(true);
  });

  it("preserves 100% original netto/brutto (+23% VAT) prices and blocks Art. 305 PWP terms in feeds/sitemaps", () => {
    expect(calcBruttoPln(100)).toBe(123);
    expect(calcBruttoPln(21.1)).toBe(25.95);

    expect(isSeoSafeText("Czajnik elektryczny LED 1.8L")).toBe(true);
    expect(isSeoSafeText("Torebka 1:1 replica Louis Vuitton")).toBe(false);
    expect(isSeoSafeText("Bluza dupe Nike")).toBe(false);

    const rows = [
      {
        id: "p1",
        sku: "HW-8375571",
        category: "AGD",
        name: "Czajnik elektryczny LED",
        pack_size: 6,
        pack_price: 21.1,
        stock: "Dostępny",
        image_url: "/api/media/r2_abc123",
        description: "Cena hurtowa: 21.10 zł.",
        updated_at: 1767120000000,
      },
      {
        id: "p2",
        sku: "BAD-1",
        category: "Torebki i Plecaki",
        name: "Torebka Gucci 1:1 replica",
        pack_size: 4,
        pack_price: 50,
        stock: "Dostępny",
        image_url: "/api/media/r2_bad",
        description: "replica",
        updated_at: 1767120000000,
      },
    ];

    const merchant = buildGoogleMerchantFeedXml(rows);
    expect(merchant).toContain("<g:id>HW-8375571</g:id>");
    expect(merchant).toContain("<g:price>25.95 PLN</g:price>");
    expect(merchant).toContain("<g:unit_pricing_measure>6 ct</g:unit_pricing_measure>");
    expect(merchant).toContain("<g:availability>in_stock</g:availability>");
    expect(merchant).toContain("<g:image_link>https://mixhurtwolka.shop/api/media/r2_abc123</g:image_link>");
    expect(merchant).toContain("<g:brand>Mix Hurt Wolka</g:brand>");
    expect(merchant).not.toContain("BAD-1");
    expect(merchant).not.toContain("replica");

    const prodSm = buildProductsSitemapXml(rows);
    expect(prodSm).toContain("/produkt/czajnik-elektryczny-led-HW-8375571");
    expect(prodSm).toContain("<image:loc>https://mixhurtwolka.shop/api/media/r2_abc123</image:loc>");
    expect(prodSm).not.toContain("BAD-1");

    const llms = buildLlmsTxt({ AGD: 632 }, rows, true);
    expect(llms).toContain("ul. Nadrzeczna 16, 05-552 Wólka Kosowska, Polska");
    expect(llms).toContain("+48 880 659 992");
    expect(llms).toContain("21.10 PLN netto / 25.95 PLN brutto");
    expect(llms).not.toContain("BAD-1");
  });

  it("builds valid Sitemap Index chunks (5000/file), robots.txt, and Polish slugs", () => {
    expect(sanitizeSeoSlug("Piżamy i Rękawiczki Świąteczne!")).toBe("pizamy-i-rekawiczki-swiateczne");
    expect(buildCanonicalProductPath("Zabawki antystresowe", "HW-8375571")).toBe(
      "/produkt/zabawki-antystresowe-HW-8375571",
    );
    expect(extractSkuCandidateFromParam("zabawki-antystresowe-HW-8375571")).toBe("HW-8375571");

    const idx = buildSitemapIndexXml(12000, "2026-12-30");
    expect(idx).toContain("/sitemaps/static-hubs.xml");
    expect(idx).toContain("/sitemaps/categories.xml");
    expect(idx).toContain("/sitemaps/products-1.xml");
    expect(idx).toContain("/sitemaps/products-3.xml");
    expect(idx).not.toContain("/sitemaps/products-4.xml");

    expect(buildStaticHubsSitemapXml()).toContain("/de/grosshandel-polen-wolka-kosowska");
    expect(buildCategoriesSitemapXml()).toContain("/hurtownia/zabawki");
    expect(buildRobotsTxt()).toContain("GPTBot");
    expect(buildRobotsTxt()).toContain("Sitemap: https://mixhurtwolka.shop/sitemap.xml");
    expect(vi.isMockFunction(vi.fn())).toBe(true);
  });

  it("caches related products per category without `id != ?` and returns 503 on D1 code 7500", async () => {
    const { Hono } = await import("hono");
    const { registerSeoPlatformRoutes } = await import("../worker/seoPlatform");

    const queries: string[] = [];
    const mockDb = {
      prepare(sql: string) {
        queries.push(sql);
        return {
          bind(..._args: unknown[]) {
            return {
              async first() {
                if (sql.includes("product_compliance_gpsr")) return null;
                return {
                  id: String(_args[0]).includes("SKU-2") ? "p2" : "p1",
                  sku: String(_args[0]).includes("SKU-2") ? "SKU-2" : "SKU-1",
                  category: "AGD",
                  name: "Czajnik LED",
                  pack_size: 6,
                  pack_price: 21.1,
                  stock: "Dostępny",
                  image_url: "/api/media/r2_ok",
                  description: "Cena hurtowa: 21.10 zł.",
                  updated_at: 1767120000000,
                };
              },
              async all() {
                return {
                  results: [
                    {
                      id: "p1",
                      sku: "SKU-1",
                      category: "AGD",
                      name: "Czajnik LED",
                      pack_size: 6,
                      pack_price: 21.1,
                      stock: "Dostępny",
                      image_url: "/api/media/r2_1",
                      description: "",
                      updated_at: 1767120000000,
                    },
                    {
                      id: "p2",
                      sku: "SKU-2",
                      category: "AGD",
                      name: "Toster Classic",
                      pack_size: 4,
                      pack_price: 35.0,
                      stock: "Dostępny",
                      image_url: "/api/media/r2_2",
                      description: "",
                      updated_at: 1767120000000,
                    },
                  ],
                };
              },
            };
          },
          async first() {
            return { cnt: 100 };
          },
          async all() {
            return { results: [] };
          },
        };
      },
    } as unknown as D1Database;

    const app = new Hono<{ Bindings: import("../worker/seoPlatform").SeoEnv }>();
    registerSeoPlatformRoutes(
      app,
      async (_c, next) => next(),
      async (_c, next) => next(),
    );

    const mockEnv = { DB: mockDb } as unknown as import("../worker/seoPlatform").SeoEnv;
    const r1 = await app.request("https://mixhurtwolka.shop/produkt/czajnik-led-SKU-1", {}, mockEnv);
    expect(r1.status).toBe(200);
    const html1 = await r1.text();
    expect(html1).toContain("Toster Classic");
    expect(r1.headers.get("Cache-Control")).toContain("s-maxage=3600");

    const r2 = await app.request("https://mixhurtwolka.shop/produkt/toster-classic-SKU-2", {}, mockEnv);
    expect(r2.status).toBe(200);
    const html2 = await r2.text();
    expect(html2).toContain("Czajnik LED");

    const relatedQueries = queries.filter((q) => q.includes("ORDER BY created_at DESC, updated_at DESC LIMIT 9"));
    expect(relatedQueries.length).toBe(1);
    expect(queries.some((q) => q.includes("id != ?"))).toBe(false);

    const quotaDb = {
      prepare() {
        return {
          bind() {
            return {
              async first() {
                throw new Error(
                  "D1_ERROR: Your account has exceeded D1's free tier daily row read limit. [code: 7500]",
                );
              },
              async all() {
                throw new Error(
                  "D1_ERROR: Your account has exceeded D1's free tier daily row read limit. [code: 7500]",
                );
              },
            };
          },
          async first() {
            throw new Error("D1_ERROR: code: 7500");
          },
          async all() {
            throw new Error("D1_ERROR: code: 7500");
          },
        };
      },
    } as unknown as D1Database;

    const quotaEnv = { DB: quotaDb } as unknown as import("../worker/seoPlatform").SeoEnv;
    const rQuota = await app.request("https://mixhurtwolka.shop/produkt/test-SKU-9", {}, quotaEnv);
    expect(rQuota.status).toBe(503);
    expect(rQuota.headers.get("Cache-Control")).toBe("no-store");
  });
});
