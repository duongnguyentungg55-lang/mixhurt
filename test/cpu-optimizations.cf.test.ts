import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

interface ExtraProductSample {
  id: string;
  sku: string;
  stock?: string;
}

describe("CPU Optimization CF Integration Checks", () => {
  it("short-circuits invalid category query on / without injecting CollectionPage JSON-LD", async () => {
    const res = await SELF.fetch("https://mixhurtwolka.shop/?kategoria=__INVALID_BOT_CAT__");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).not.toContain('"@type":"CollectionPage"');
  });

  it("caches /sitemap.xml and /sitemaps/core.xml with expected XML and Cache-Control", async () => {
    const first = await SELF.fetch("https://mixhurtwolka.shop/sitemap.xml");
    expect(first.status).toBe(200);
    expect(first.headers.get("Cache-Control")).toContain("s-maxage=3600");
    expect(await first.text()).toContain("<sitemapindex");

    const second = await SELF.fetch("https://mixhurtwolka.shop/sitemap.xml");
    expect(second.status).toBe(200);
    expect(await second.text()).toContain("<sitemapindex");

    const core1 = await SELF.fetch("https://mixhurtwolka.shop/sitemaps/core.xml");
    expect(core1.status).toBe(200);
    expect(core1.headers.get("Cache-Control")).toContain("s-maxage=3600");
    expect(await core1.text()).toContain("<urlset");
  });

  it("serves public read APIs with expected JSON shapes and Edge Cache headers", async () => {
    const bestRes = await SELF.fetch("https://mixhurtwolka.shop/api/bestsellers?limit=6");
    expect(bestRes.status).toBe(200);
    expect(bestRes.headers.get("Cache-Control")).toContain("s-maxage=600");
    const bestBody = (await bestRes.json()) as { products: unknown[]; total: number };
    expect(Array.isArray(bestBody.products)).toBe(true);
    expect(bestBody.total).toBe(bestBody.products.length);

    const searchRes = await SELF.fetch("https://mixhurtwolka.shop/api/search?q=kurtka&limit=5");
    expect(searchRes.status).toBe(200);
    expect(searchRes.headers.get("Cache-Control")).toContain("s-maxage=600");
    expect(searchRes.headers.get("Cache-Control")).toContain("stale-while-revalidate=300");
    const searchBody = (await searchRes.json()) as { products: unknown[]; total: number };
    expect(Array.isArray(searchBody.products)).toBe(true);
    expect(typeof searchBody.total).toBe("number");

    const img404 = await SELF.fetch("https://mixhurtwolka.shop/api/img/NONEXISTENT_SKU_CPU_TEST");
    expect(img404.status).toBe(404);
  });

  it("does not poison product SEO Edge Cache with CollectionPage HTML when ?produkt= misses with valid ?kategoria=", async () => {
    const first = await SELF.fetch(
      "https://mixhurtwolka.shop/?produkt=nonexistent-xyz&kategoria=Odzie%C5%BC",
    );
    expect(first.status).toBe(200);
    await first.text();

    const second = await SELF.fetch("https://mixhurtwolka.shop/?produkt=nonexistent-xyz");
    expect(second.status).toBe(200);
    const secondHtml = await second.text();
    expect(secondHtml).not.toContain('"@type":"CollectionPage"');
  });

  it("rejects POST /api/orders with 400 when 51+ static-extra items include a hidden SKU (is_published = 0)", async () => {
    const assetsRes = await env.ASSETS.fetch("https://mixhurtwolka.shop/pimg/extra-products.json");
    expect(assetsRes.ok).toBe(true);
    const raw = (await assetsRes.json()) as
      | ExtraProductSample[]
      | { products: ExtraProductSample[] };
    const allExtras = Array.isArray(raw) ? raw : raw.products;
    const availableExtras = allExtras.filter(
      (p) => p && p.id && p.sku && p.stock !== "Wyprzedany",
    );
    expect(availableExtras.length).toBeGreaterThanOrEqual(52);

    const batch = availableExtras.slice(0, 52);
    // Place the hidden SKU in the second chunk (index 51, past batch size 40 and 100-param threshold)
    const targetHidden = batch[51];
    const hiddenRowId = "test-hidden-sku-row-52";
    const now = Math.floor(Date.now() / 1000);

    await env.DB.prepare(
      `INSERT INTO products (id, sku, category, name, pack_size, pack_price, stock, is_published, created_at, updated_at)
       VALUES (?, ?, 'Odzież', 'Hidden By SKU Test', 10, 19.99, 'Dostępny', 0, ?, ?)`,
    )
      .bind(hiddenRowId, targetHidden.sku, now, now)
      .run();

    try {
      const orderRes = await SELF.fetch("https://mixhurtwolka.shop/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName: "Test B2B",
          phone: "+48123456789",
          items: batch.map((p) => ({ productId: p.id, cartons: 1 })),
        }),
      });
      expect(orderRes.status).toBe(400);
      const errBody = (await orderRes.json()) as { error?: string };
      expect(errBody.error).toContain(targetHidden.id);
    } finally {
      await env.DB.prepare("DELETE FROM products WHERE id = ?").bind(hiddenRowId).run();
    }
  });

  it("rejects POST /api/orders with 400 when a D1 product ID has is_published = 0", async () => {
    const hiddenId = "test-hidden-primary-id";
    const now = Math.floor(Date.now() / 1000);

    await env.DB.prepare(
      `INSERT INTO products (id, sku, category, name, pack_size, pack_price, stock, is_published, created_at, updated_at)
       VALUES (?, 'TEST-HIDDEN-PRIMARY-SKU', 'Odzież', 'Hidden By Primary ID', 10, 29.99, 'Dostępny', 0, ?, ?)`,
    )
      .bind(hiddenId, now, now)
      .run();

    try {
      const orderRes = await SELF.fetch("https://mixhurtwolka.shop/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName: "Test B2B",
          phone: "+48123456789",
          items: [{ productId: hiddenId, cartons: 1 }],
        }),
      });
      expect(orderRes.status).toBe(400);
      const errBody = (await orderRes.json()) as { error?: string };
      expect(errBody.error).toContain(hiddenId);
    } finally {
      await env.DB.prepare("DELETE FROM products WHERE id = ?").bind(hiddenId).run();
    }
  });

  it("bypasses edge cache on /api/products and /api/bootstrap for requests carrying admin cookie, Authorization, or X-API-Key, and supports ?offset=", async () => {
    const first = await SELF.fetch("https://mixhurtwolka.shop/api/products?limit=5&offset=0");
    expect(first.status).toBe(200);
    expect(first.headers.get("Cache-Control")).toContain("s-maxage=600");
    const body1 = (await first.json()) as { products: Array<{ id: string }>; offset: number };
    expect(body1.offset).toBe(0);
    expect(body1.products.length).toBeGreaterThan(0);

    const page2 = await SELF.fetch("https://mixhurtwolka.shop/api/products?limit=2&offset=2");
    expect(page2.status).toBe(200);
    const body2 = (await page2.json()) as { products: Array<{ id: string }>; offset: number };
    expect(body2.offset).toBe(2);
    expect(body2.products[0]?.id).toBe(body1.products[2]?.id);

    const bypassHeaders: Record<string, string>[] = [
      { Cookie: "mhw_admin_session=fake-token" },
      { Authorization: "Bearer test-token" },
      { "X-API-Key": "test-key" },
    ];
    for (const headers of bypassHeaders) {
      const rProd = await SELF.fetch("https://mixhurtwolka.shop/api/products?limit=5&offset=0", { headers });
      expect(rProd.headers.get("Cache-Control")).toContain("no-store");
      expect(rProd.headers.get("X-Cache")).toBe("BYPASS");

      const rBoot = await SELF.fetch("https://mixhurtwolka.shop/api/bootstrap", { headers });
      expect(rBoot.headers.get("Cache-Control")).toContain("no-store");
    }

    const merkandi = await SELF.fetch("https://mixhurtwolka.shop/feeds/merkandi.xml");
    expect(merkandi.status).toBe(200);
    expect(merkandi.headers.get("Cache-Control")).toContain("s-maxage=7200");
    expect(await merkandi.text()).toContain("<catalog");
  });
});
