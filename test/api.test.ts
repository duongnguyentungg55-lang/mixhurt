import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

async function loginAsAdmin(password = "test-admin-password-123"): Promise<string> {
  const res = await SELF.fetch("https://example.com/api/admin/login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "https://example.com",
    },
    body: JSON.stringify({ username: "admin", password }),
  });
  expect(res.status).toBe(200);
  const cookie = res.headers.get("Set-Cookie");
  expect(cookie).toContain("mhw_admin_session=");
  return cookie!.split(";")[0];
}

describe("Mix Hurt Wolka Worker API", () => {
  it("serves /api/health and /api/bootstrap with seeded catalog", async () => {
    const healthRes = await SELF.fetch("https://example.com/api/health");
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean; service: string };
    expect(health.ok).toBe(true);
    expect(health.service).toBe("mixhurtwolka");

    const bootRes = await SELF.fetch("https://example.com/api/bootstrap");
    expect(bootRes.status).toBe(200);
    const boot = (await bootRes.json()) as {
      products: Array<{ id: string; sku: string; packPrice?: number }>;
      settings: { whatsapp: string };
      authenticated: boolean;
    };
    expect(boot.products.length).toBe(17);
    expect(boot.products[0].packPrice).toBeGreaterThan(0);
    expect(boot.settings.whatsapp).toBe("48880659992");
    expect(boot.authenticated).toBe(false);
  });

  it("calculates volume + promo discounts server-side when creating an order", async () => {
    // p1 packPrice = 540.00, 3 cartons => subtotal 1620.00
    // volume discount (3..9 cartons = 5%) => 81.00, afterVol = 1539.00
    // promo SWIETA (10%) => 153.90, total = 1385.10
    const res = await SELF.fetch("https://example.com/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        channel: "whatsapp",
        items: [{ productId: "p1", cartons: 3 }],
        promoCode: "SWIETA",
        customerName: "Butik Testowy",
        customerPhone: "48111222333",
        customerCity: "Warszawa",
        deliveryMethod: "Kurier DPD",
      }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      order: {
        orderCode: string;
        subtotalPln: number;
        volumeDiscountPln: number;
        promoDiscountPln: number;
        totalPln: number;
      };
    };
    expect(body.order.orderCode).toMatch(/^MHW-\d{8}-[A-F0-9]{6}$/);
    expect(body.order.subtotalPln).toBe(1620);
    expect(body.order.volumeDiscountPln).toBe(81);
    expect(body.order.promoDiscountPln).toBe(153.9);
    expect(body.order.totalPln).toBe(1385.1);
  });

  it("blocks unauthenticated admin requests and allows CRUD + password rotation after login", async () => {
    const unauthRes = await SELF.fetch("https://example.com/api/admin/orders");
    expect(unauthRes.status).toBe(401);

    const cookie = await loginAsAdmin();

    // Create product
    const createRes = await SELF.fetch("https://example.com/api/admin/products", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
        Origin: "https://example.com",
      },
      body: JSON.stringify({
        name: "Kurtka testowa",
        sku: "MHW-ODZ-999",
        category: "Odzież",
        packPrice: 600,
        packSize: 10,
        variant: "S-XL",
        badge: "NOWOŚĆ",
        stock: "Dostępny",
        desc: "Opis testowy",
        imageUrl: "",
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { product: { id: string; sku: string } };
    expect(created.product.sku).toBe("MHW-ODZ-999");

    // Upload media & fetch back
    const mediaRes = await SELF.fetch("https://example.com/api/admin/media", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
        Origin: "https://example.com",
      },
      body: JSON.stringify({
        dataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      }),
    });
    expect(mediaRes.status).toBe(201);
    const media = (await mediaRes.json()) as { url: string };
    const imgRes = await SELF.fetch(`https://example.com${media.url}`);
    expect(imgRes.status).toBe(200);
    expect(imgRes.headers.get("Content-Type")).toBe("image/png");

    // Rotate password using PBKDF2 and verify login with new password
    const settingsRes = await SELF.fetch("https://example.com/api/admin/settings", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
        Origin: "https://example.com",
      },
      body: JSON.stringify({
        whatsapp: "48600999888",
        messengerId: "mixhurtwolka",
        newPassword: "NewStrongPassword#2026",
      }),
    });
    expect(settingsRes.status).toBe(200);

    const newCookie = await loginAsAdmin("NewStrongPassword#2026");
    expect(newCookie).toContain("mhw_admin_session=");
  });

  it("rejects sold-out orders, unsafe media uploads, and throttles repeated failed logins", async () => {
    const cookie = await loginAsAdmin("NewStrongPassword#2026");

    // Mark p1 as Wyprzedany and verify order rejection
    const soldOutRes = await SELF.fetch("https://example.com/api/admin/products/p1", {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookie, Origin: "https://example.com" },
      body: JSON.stringify({
        name: "Bluza test",
        sku: "MHW-ODZ-101",
        category: "Odzież",
        packPrice: 540,
        packSize: 12,
        stock: "Wyprzedany",
      }),
    });
    expect(soldOutRes.status).toBe(200);

    const badOrderRes = await SELF.fetch("https://example.com/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [{ productId: "p1", cartons: 1 }],
      }),
    });
    expect(badOrderRes.status).toBe(400);

    // Reject SVG uploads to prevent stored XSS
    const svgUploadRes = await SELF.fetch("https://example.com/api/admin/media", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie, Origin: "https://example.com" },
      body: JSON.stringify({
        dataUrl: "data:image/svg+xml;base64,PHN2Zy8+",
      }),
    });
    expect(svgUploadRes.status).toBe(400);

    // Trigger 10 failed logins and verify 429 lockout
    for (let i = 0; i < 10; i++) {
      const failRes = await SELF.fetch("https://example.com/api/admin/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": "203.0.113.99",
          Origin: "https://example.com",
        },
        body: JSON.stringify({ username: "admin", password: "wrong-password" }),
      });
      expect(failRes.status).toBe(401);
    }
    const lockedRes = await SELF.fetch("https://example.com/api/admin/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "203.0.113.99",
        Origin: "https://example.com",
      },
      body: JSON.stringify({ username: "admin", password: "test-admin-password-123" }),
    });
    expect(lockedRes.status).toBe(429);
  });

  it("reports unpublished D1 products in hiddenIds and hiddenSkus on public /api/bootstrap", async () => {
    const cookie = await loginAsAdmin("NewStrongPassword#2026");

    const hideRes = await SELF.fetch("https://example.com/api/admin/products/p2/publish", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie, Origin: "https://example.com" },
      body: JSON.stringify({ is_published: false }),
    });
    expect(hideRes.status).toBe(200);

    const bootRes = await SELF.fetch("https://example.com/api/bootstrap");
    expect(bootRes.status).toBe(200);
    const boot = (await bootRes.json()) as {
      products: Array<{ id: string }>;
      hiddenIds: string[];
      hiddenSkus: string[];
    };
    expect(boot.products.some((p) => p.id === "p2")).toBe(false);
    expect(boot.hiddenIds).toContain("p2");
    expect(boot.hiddenSkus.length).toBeGreaterThanOrEqual(1);
  });

  it("allows scraper X-API-Key uploads to R2 /api/admin/media and clean /api/admin/scraper/ingest", async () => {
    const mediaRes = await SELF.fetch("https://example.com/api/admin/media", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": "test-bot-token-secret",
      },
      body: JSON.stringify({
        dataUrl:
          "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      }),
    });
    expect(mediaRes.status).toBe(201);
    const media = (await mediaRes.json()) as { id: string; url: string; storage?: string };
    expect(media.url).toMatch(/^\/api\/media\/r2_/);
    expect(media.storage).toBe("r2");

    const fetchRes = await SELF.fetch(`https://example.com${media.url}`);
    expect(fetchRes.status).toBe(200);
    expect(fetchRes.headers.get("Content-Type")).toBe("image/png");

    const ingestRes = await SELF.fetch("https://example.com/api/admin/scraper/ingest", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": "test-bot-token-secret",
      },
      body: JSON.stringify({
        sourceCode: "eh",
        sourceDomain: "ehurtwolka.pl",
        items: [
          {
            sku: "EH-CLEAN-999",
            name: "Produkt testowy czysty",
            category: "AGD",
            pack_size: 6,
            pack_price: 90.0,
            image_url: media.url,
            image_urls: [media.url],
            description: "Cena hurtowa: 90.00 zł.",
            source_url: "https://ehurtwolka.pl/produkt/clean-999",
          },
        ],
      }),
    });
    expect(ingestRes.status).toBe(200);
    const ingestJson = (await ingestRes.json()) as { ok: boolean; count: number };
    expect(ingestJson.ok).toBe(true);
    expect(ingestJson.count).toBe(1);
  });

  it("overwrites dirty/auto descriptions on ingest conflict while keeping manual admin descriptions", async () => {
    const cookie = await loginAsAdmin("NewStrongPassword#2026");

    // 1. Seed a legacy dirty product and an admin-edited product
    const dirtySeed = await SELF.fetch("https://example.com/api/admin/products", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie, Origin: "https://example.com" },
      body: JSON.stringify({
        sku: "EH-DIRTY-2712",
        name: "Produkt z 27/12",
        category: "AGD",
        packPrice: 80,
        packSize: 10,
        desc: "Cena ze źródła: 8.00 zł/szt. × 10 = 80.00 zł/paczka. Źródło: https://ehurtwolka.pl/item/1",
      }),
    });
    expect(dirtySeed.status).toBe(201);

    const manualSeed = await SELF.fetch("https://example.com/api/admin/products", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie, Origin: "https://example.com" },
      body: JSON.stringify({
        sku: "EH-MANUAL-1",
        name: "Produkt z opisem ręcznym",
        category: "AGD",
        packPrice: 50,
        packSize: 5,
        desc: "Szczegółowy opis ręczny przygotowany przez administratora.",
      }),
    });
    expect(manualSeed.status).toBe(201);

    // 2. First clean ingest: dirty description should be overwritten; manual description preserved
    const ingest1 = await SELF.fetch("https://example.com/api/admin/scraper/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": "test-bot-token-secret" },
      body: JSON.stringify({
        sourceCode: "eh",
        sourceDomain: "ehurtwolka.pl",
        items: [
          {
            sku: "EH-DIRTY-2712",
            name: "Produkt z 27/12",
            category: "AGD",
            pack_size: 10,
            pack_price: 95,
            image_url: "/api/media/r2_clean_1",
            description: "Cena hurtowa: 95.00 zł.",
          },
          {
            sku: "EH-MANUAL-1",
            name: "Produkt z opisem ręcznym",
            category: "AGD",
            pack_size: 5,
            pack_price: 55,
            image_url: "/api/media/r2_clean_2",
            description: "Cena hurtowa: 55.00 zł.",
          },
        ],
      }),
    });
    expect(ingest1.status).toBe(200);

    // 3. Second ingest with updated price: auto-generated Cena hurtowa description should update
    const ingest2 = await SELF.fetch("https://example.com/api/admin/scraper/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": "test-bot-token-secret" },
      body: JSON.stringify({
        sourceCode: "eh",
        sourceDomain: "ehurtwolka.pl",
        items: [
          {
            sku: "EH-DIRTY-2712",
            name: "Produkt z 27/12",
            category: "AGD",
            pack_size: 10,
            pack_price: 105,
            image_url: "/api/media/r2_clean_1",
            description: "Cena hurtowa: 105.00 zł.",
          },
        ],
      }),
    });
    expect(ingest2.status).toBe(200);

    const listRes = await SELF.fetch("https://example.com/api/products");
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      products: Array<{ sku: string; desc: string; packPrice: number }>;
    };
    const dirtyRow = listJson.products.find((p) => p.sku === "EH-DIRTY-2712");
    const manualRow = listJson.products.find((p) => p.sku === "EH-MANUAL-1");

    expect(dirtyRow?.desc).toBe("Cena hurtowa: 105.00 zł.");
    expect(dirtyRow?.packPrice).toBe(105);
    expect(manualRow?.desc).toBe("Szczegółowy opis ręczny przygotowany przez administratora.");
    expect(manualRow?.packPrice).toBe(55);
  });
});
