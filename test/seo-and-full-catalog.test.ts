import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { callSkill, extractFirstImage } from "../src/skills/skillManager.js";
import { MAX_STORED_MEDIA_BYTES } from "../worker/image-watermark";

describe("Full 15k Catalog, Paginated Sitemap Index, Dynamic JSON-LD & Marketing Safety", () => {
  it("serves a valid XML Sitemap Index and paginated child sitemaps covering D1 + static products with <lastmod>", async () => {
    const idxRes = await SELF.fetch("https://mixhurtwolka.shop/sitemap.xml");
    expect(idxRes.status).toBe(200);
    expect(idxRes.headers.get("Content-Type")).toContain("application/xml");
    const idxXml = await idxRes.text();
    expect(idxXml).toContain("<sitemapindex");
    expect(idxXml).toContain("https://mixhurtwolka.shop/sitemaps/static-hubs.xml");
    expect(idxXml).toContain("https://mixhurtwolka.shop/sitemaps/categories.xml");
    expect(idxXml).toContain("https://mixhurtwolka.shop/sitemaps/products-1.xml");
    expect(idxXml).toContain("<lastmod>");

    const hubsRes = await SELF.fetch("https://mixhurtwolka.shop/sitemaps/static-hubs.xml");
    expect(hubsRes.status).toBe(200);
    const hubsXml = await hubsRes.text();
    expect(hubsXml).toContain("/pl/hurtownia-wolka-kosowska");
    expect(hubsXml).toContain("/vi/cho-si-wolka-kosowska-gom-hang");

    const catsRes = await SELF.fetch("https://mixhurtwolka.shop/sitemaps/categories.xml");
    expect(catsRes.status).toBe(200);
    const catsXml = await catsRes.text();
    expect(catsXml).toContain("/hurtownia/agd");
    expect(catsXml).toContain("/hurtownia/palety");

    const dynRes = await SELF.fetch("https://mixhurtwolka.shop/sitemap-dynamic.xml");
    expect(dynRes.status).toBe(200);
    expect(dynRes.headers.get("Cache-Control")).toContain("s-maxage=21600");
    expect(await dynRes.text()).toContain("<urlset");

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
    expect(prod1Xml).toContain("/produkt/");
    expect(prod1Xml).toContain("<image:image>");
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

    // When dist/client is built (e.g. post-build & production), verify full >9k unique static merge, static shard sitemap, SSR JSON-LD, and static order pricing
    if (body.staticCount > 0) {
      expect(body.staticCount).toBeGreaterThanOrEqual(9_000);

      const staticSmRes = await SELF.fetch("https://mixhurtwolka.shop/pimg/seo-shards/sitemap-static.xml");
      expect(staticSmRes.status).toBe(200);
      expect(await staticSmRes.text()).toContain("?produkt=");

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

  it("enforces D1-safe Full HD media cap and extracts highest-resolution Full HD URLs in scraper", () => {
    expect(MAX_STORED_MEDIA_BYTES).toBe(720 * 1024);
    const maxBase64Bytes = Math.ceil((MAX_STORED_MEDIA_BYTES * 4) / 3);
    expect(maxBase64Bytes).toBeLessThan(1_048_576);

    const wpCardHtml = `<img src="https://example.com/uploads/item-300x300.jpg" srcset="https://example.com/uploads/item-300x300.jpg 300w, https://example.com/uploads/item-1920x1920.webp 1920w" />`;
    expect(extractFirstImage(wpCardHtml, "https://example.com/")).toBe(
      "https://example.com/uploads/item-1920x1920.webp",
    );

    const thumbOnlyHtml = `<img src="/wp-content/uploads/2026/toy-300x225.jpg" />`;
    expect(extractFirstImage(thumbOnlyHtml, "https://hurtowniazabawek.pl/nowosci/")).toBe(
      "https://hurtowniazabawek.pl/wp-content/uploads/2026/toy.jpg",
    );

    const zoomAttrHtml = `<img data-large_image="https://shop.pl/full/jacket.webp" src="https://shop.pl/thumb/jacket-150x150.jpg" />`;
    expect(extractFirstImage(zoomAttrHtml, "https://shop.pl/")).toBe(
      "https://shop.pl/full/jacket.webp",
    );
  });
});
