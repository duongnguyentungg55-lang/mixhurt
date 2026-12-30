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
});
