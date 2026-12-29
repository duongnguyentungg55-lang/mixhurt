import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const url = (p: string) => `https://mixhurtwolka.shop${p}`;

describe("GET /api/product deep-link lookup", () => {
  it("resolves published products by ID or SKU and hides unpublished products", async () => {
    await env.DB.prepare(
      `INSERT OR REPLACE INTO products
        (id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at, is_published)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        "p_fb_deep_1",
        "MHW-FB-777",
        "AGD",
        "Czajnik bezprzewodowy test",
        6,
        120,
        "Pakiet 6 szt.",
        "NOWOŚĆ",
        "Dostępny",
        "/pimg/test.webp",
        "Opis testowy",
        1,
        1700000000000,
        1700000000000,
        1,
      )
      .run();

    await env.DB.prepare(
      `INSERT OR REPLACE INTO products
        (id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at, is_published)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        "p_fb_hidden_1",
        "MHW-FB-HIDDEN",
        "AGD",
        "Ukryty test",
        6,
        100,
        "Pakiet 6 szt.",
        "",
        "Dostępny",
        "/pimg/hidden.webp",
        "Opis",
        2,
        1700000000000,
        1700000000000,
        0,
      )
      .run();

    const bySku = await SELF.fetch(url("/api/product?produkt=mhw-fb-777"));
    expect(bySku.status).toBe(200);
    const skuJson = (await bySku.json()) as { product: { id: string; sku: string } };
    expect(skuJson.product.id).toBe("p_fb_deep_1");
    expect(skuJson.product.sku).toBe("MHW-FB-777");

    const byId = await SELF.fetch(url("/api/product?produkt=p_fb_deep_1"));
    expect(byId.status).toBe(200);
    const idJson = (await byId.json()) as { product: { id: string; sku: string } };
    expect(idJson.product.id).toBe("p_fb_deep_1");

    const hiddenRes = await SELF.fetch(url("/api/product?produkt=MHW-FB-HIDDEN"));
    expect(hiddenRes.status).toBe(404);

    const missingRes = await SELF.fetch(url("/api/product?produkt=MHW-NOPE-404"));
    expect(missingRes.status).toBe(404);
  });
});
