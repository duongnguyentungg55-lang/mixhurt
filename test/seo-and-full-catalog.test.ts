import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { callSkill } from "../src/skills/skillManager.js";

describe("Full 15k Catalog, Paginated Sitemap Index, Dynamic JSON-LD & Marketing Safety", () => {
  it("serves a valid XML Sitemap Index and paginated child sitemaps covering D1 + static products with <lastmod>", async () => {
    const idxRes = await SELF.fetch("https://mixhurtwolka.shop/sitemap.xml");
    expect(idxRes.status).toBe(200);
    expect(idxRes.headers.get("Content-Type")).toContain("application/xml");
    const idxXml = await idxRes.text();
    expect(idxXml).toContain("<sitemapindex");
    expect(idxXml).toContain("https://mixhurtwolka.shop/sitemaps/core.xml");
    expect(idxXml).toContain("https://mixhurtwolka.shop/sitemaps/products-1.xml");
    expect(idxXml).toContain("<lastmod>");

    const coreRes = await SELF.fetch("https://mixhurtwolka.shop/sitemaps/core.xml");
    expect(coreRes.status).toBe(200);
    const coreXml = await coreRes.text();
    expect(coreXml).toContain("<urlset");
    expect(coreXml).toContain("https://mixhurtwolka.shop/");
    expect(coreXml).toContain("kategoria=Palety%20i%20Kartony");

    const prod1Res = await SELF.fetch("https://mixhurtwolka.shop/sitemaps/products-1.xml");
    expect(prod1Res.status).toBe(200);
    const prod1Xml = await prod1Res.text();
    expect(prod1Xml).toContain("<urlset");
    expect(prod1Xml).toContain("?produkt=");
    expect(prod1Xml).toContain("<lastmod>");

    const outOfRangeRes = await SELF.fetch("https://mixhurtwolka.shop/sitemaps/products-9999.xml");
    expect(outOfRangeRes.status).toBe(404);
  });

  it("exposes merged catalog breakdown (d1Count + staticCount = total), SSR JSON-LD, and static-catalog orders when built assets are present", async () => {
    const res = await SELF.fetch("https://mixhurtwolka.shop/api/products?page=1&limit=10");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      products: Array<{ id: string }>;
      total: number;
      d1Count: number;
      staticCount: number;
      page: number;
      limit: number;
    };
    expect(body.products.length).toBe(10);
    expect(body.d1Count).toBeGreaterThanOrEqual(17);
    expect(body.total).toBe(body.d1Count + body.staticCount);
    expect(body.page).toBe(1);
    expect(body.limit).toBe(10);

    // When dist/client is built (e.g. post-build & production), verify full >10k static merge, chunk 5 sitemap, SSR JSON-LD, and static order pricing
    if (body.staticCount > 0) {
      expect(body.staticCount).toBeGreaterThanOrEqual(10_000);

      const prod5Res = await SELF.fetch("https://mixhurtwolka.shop/sitemaps/products-5.xml");
      expect(prod5Res.status).toBe(200);
      expect(await prod5Res.text()).toContain("?produkt=");

      const prodRes = await SELF.fetch("https://mixhurtwolka.shop/?produkt=hw_13849240");
      expect(prodRes.status).toBe(200);
      const prodHtml = await prodRes.text();
      expect(prodHtml).toContain('"@type":"Product"');
      expect(prodHtml).toContain('"sku":"HW-3473630"');
      expect(prodHtml).toContain('"price":"4.60"');
      expect(prodHtml).toContain('"@type":"BreadcrumbList"');

      const catRes = await SELF.fetch("https://mixhurtwolka.shop/?kategoria=Skarpety");
      expect(catRes.status).toBe(200);
      const catHtml = await catRes.text();
      expect(catHtml).toContain('"@type":"CollectionPage"');
      expect(catHtml).toContain("Skarpety (hurt) — Mix Hurt Wolka");

      // hw_13849240 packPrice = 4.60 zł; 3 cartons => 13.80 zł, -5% volume discount (0.69) => 13.11 zł
      const orderRes = await SELF.fetch("https://mixhurtwolka.shop/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channel: "whatsapp",
          items: [{ productId: "hw_13849240", cartons: 3 }],
          customerName: "Sklep Skarpety PL",
          customerPhone: "48500111222",
        }),
      });
      expect(orderRes.status).toBe(201);
      const orderBody = (await orderRes.json()) as {
        order: { subtotalPln: number; volumeDiscountPln: number; totalPln: number };
      };
      expect(orderBody.order.subtotalPln).toBe(13.8);
      expect(orderBody.order.volumeDiscountPln).toBe(0.69);
      expect(orderBody.order.totalPln).toBe(13.11);
    }
  });

  it("generates Polish B2B Facebook captions free of spelling errors and banned keywords", async () => {
    for (let hookIndex = 0; hookIndex < 5; hookIndex++) {
      const res = await callSkill(
        "b2b-wholesale-ops",
        {
          action: "generate-caption",
          productName: "Skarpety damskie 35-42",
          category: "Skarpety",
          source: "Wólka Kosowska",
          hookIndex,
        },
        {},
        {},
      );
      expect(res.ok).toBe(true);
      const data = res.data as { caption: string; firstComment: string };
      expect(data.caption).not.toContain("lód hurtowy");
      expect(data.caption).not.toContain("dettagicznych");
      expect(data.firstComment).not.toContain("#SprzedażWoli");
      expect(data.firstComment).toContain("#WólkaKosowskaHurt");
      expect(data.caption).not.toMatch(/https?:\/\//i);
    }
  });
});
