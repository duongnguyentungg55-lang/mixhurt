import { env, SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";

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
    const media = (await mediaRes.json()) as { id: string; objectKey?: string; url: string; storage?: string };
    expect(media.url).toMatch(/^\/media\/products\/\d{4}\/\d{2}\/[a-f0-9-]+\.png$/);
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

  it("overwrites dirty/auto/empty descriptions on ingest conflict while keeping manual admin descriptions and blocking new leaks", async () => {
    const cookie = await loginAsAdmin("NewStrongPassword#2026");

    // (a) Seed EH-1693342 with dirty 27/12 supplier URL + link, empty-desc item, and (b) manual admin item
    const dirtySeed = await SELF.fetch("https://example.com/api/admin/products", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie, Origin: "https://example.com" },
      body: JSON.stringify({
        sku: "EH-1693342",
        name: "Skarpety męskie z 27/12",
        category: "Skarpety",
        packPrice: 206.4,
        packSize: 48,
        desc: "Cena ze źródła: 4.30 zł/szt. × 48 = 206.40 zł/paczka. Źródło: https://ehurtwolka.pl/home/dodatek/skarpety/men/1693342",
      }),
    });
    expect(dirtySeed.status).toBe(201);

    const emptySeed = await SELF.fetch("https://example.com/api/admin/products", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie, Origin: "https://example.com" },
      body: JSON.stringify({
        sku: "EH-EMPTY-1",
        name: "Produkt bez opisu",
        category: "AGD",
        packPrice: 40,
        packSize: 4,
        desc: "",
      }),
    });
    expect(emptySeed.status).toBe(201);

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

    // First clean ingest: dirty EH-1693342 & empty EH-EMPTY-1 overwritten; manual preserved vs template
    const ingest1 = await SELF.fetch("https://example.com/api/admin/scraper/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": "test-bot-token-secret" },
      body: JSON.stringify({
        sourceCode: "eh",
        sourceDomain: "ehurtwolka.pl",
        items: [
          {
            sku: "EH-1693342",
            name: "Skarpety męskie z 27/12",
            category: "Skarpety",
            pack_size: 48,
            pack_price: 206.4,
            image_url: "/api/media/r2_clean_1",
            description: "CENA HURTOWA: 206.40 zł.",
          },
          {
            sku: "EH-EMPTY-1",
            name: "Produkt bez opisu",
            category: "AGD",
            pack_size: 4,
            pack_price: 40,
            image_url: "/api/media/r2_clean_2",
            description: "Cena hurtowa: 40.00 zł.",
          },
          {
            sku: "EH-MANUAL-1",
            name: "Produkt z opisem ręcznym",
            category: "AGD",
            pack_size: 5,
            pack_price: 55,
            image_url: "/api/media/r2_clean_3",
            description: "Cena hurtowa: 55.00 zł.",
          },
        ],
      }),
    });
    expect(ingest1.status).toBe(200);

    // Second ingest: EH-1693342 (starts with "CENA HURTOWA:") updates on price change;
    // EH-MANUAL-1 stays untouched when incoming description is empty ""
    const ingest2 = await SELF.fetch("https://example.com/api/admin/scraper/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": "test-bot-token-secret" },
      body: JSON.stringify({
        sourceCode: "eh",
        sourceDomain: "ehurtwolka.pl",
        items: [
          {
            sku: "EH-1693342",
            name: "Skarpety męskie z 27/12",
            category: "Skarpety",
            pack_size: 48,
            pack_price: 215.0,
            image_url: "/api/media/r2_clean_1",
            description: "Cena hurtowa: 215.00 zł.",
          },
          {
            sku: "EH-MANUAL-1",
            name: "Produkt z opisem ręcznym",
            category: "AGD",
            pack_size: 5,
            pack_price: 58,
            image_url: "/api/media/r2_clean_3",
            description: "   ",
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
    const dirtyRow = listJson.products.find((p) => p.sku === "EH-1693342");
    const emptyRow = listJson.products.find((p) => p.sku === "EH-EMPTY-1");
    const manualRow = listJson.products.find((p) => p.sku === "EH-MANUAL-1");

    expect(dirtyRow?.desc).toBe("Cena hurtowa: 215.00 zł.");
    expect(dirtyRow?.packPrice).toBe(215);
    expect(emptyRow?.desc).toBe("Cena hurtowa: 40.00 zł.");
    expect(manualRow?.desc).toBe("Szczegółowy opis ręczny przygotowany przez administratora.");
    expect(manualRow?.packPrice).toBe(58);

    // (c) Guard still blocks any new ingest payload leaking a supplier domain
    const blockedIngest = await SELF.fetch("https://example.com/api/admin/scraper/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": "test-bot-token-secret" },
      body: JSON.stringify({
        sourceCode: "eh",
        sourceDomain: "ehurtwolka.pl",
        items: [
          {
            sku: "EH-LEAK-NEW",
            name: "Nowy wyciek",
            category: "AGD",
            pack_size: 10,
            pack_price: 50,
            image_url: "/api/media/r2_clean_1",
            description: "Źródło: https://ehurtwolka.pl/item/999",
          },
        ],
      }),
    });
    expect(blockedIngest.status).toBe(422);
    const blockedJson = (await blockedIngest.json()) as { ok: boolean; error: string };
    expect(blockedJson.ok).toBe(false);
    expect(blockedJson.error).toBe("INGEST_DOMAIN_POLICY_VIOLATION");
  });

  it("disables duplicate Worker FB publish cron by default while keeping fb_auto_post_enabled true for GitHub Actions", async () => {
    const cookie = await loginAsAdmin("NewStrongPassword#2026");

    const toolsRes = await SELF.fetch("https://example.com/api/admin/tools/settings", {
      headers: { Cookie: cookie },
    });
    expect(toolsRes.status).toBe(200);
    const toolsJson = (await toolsRes.json()) as {
      settings: { facebook: { auto_post_enabled: boolean; worker_cron_publish_enabled: boolean } };
    };
    expect(toolsJson.settings.facebook.auto_post_enabled).toBe(true);
    expect(toolsJson.settings.facebook.worker_cron_publish_enabled).toBe(false);

    const statusRes = await SELF.fetch("https://example.com/api/internal/autopilot/status", {
      headers: { "X-API-Key": "test-bot-token-secret" },
    });
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as { fb_auto_post_enabled: boolean };
    expect(statusJson.fb_auto_post_enabled).toBe(true);
  });

  it("handles native Interactions input, outputs parsing, and Workers AI 502 fallback on POST /api/admin/gemini", async () => {
    const cookie = await loginAsAdmin("NewStrongPassword#2026");
    const mutableEnv = env as unknown as {
      GEMINI_API_KEY?: string;
      AI?: { run: (model: string, input: unknown) => Promise<{ response?: string }> };
    };
    const prevKey = mutableEnv.GEMINI_API_KEY;
    const prevAi = mutableEnv.AI;
    const origFetch = globalThis.fetch.bind(globalThis);

    let mode: "ok" | "502" = "ok";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "https://generativelanguage.googleapis.com/v1/interactions") {
        if (mode === "ok") {
          const sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
          expect(sent.system_instruction).toBe("Rola B2B");
          expect(sent.input).toEqual([{ type: "text", text: "Napisz post B2B" }]);
          return new Response(
            JSON.stringify({ outputs: [{ type: "text", text: "Post B2B z Interactions" }] }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("bad gateway", { status: 502 });
      }
      return origFetch(input, init);
    });

    try {
      mutableEnv.GEMINI_API_KEY = "test-gemini-key-xyz";

      const okRes = await SELF.fetch("https://example.com/api/admin/gemini", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          Origin: "https://example.com",
        },
        body: JSON.stringify({
          model: "gemini-4-hydrogen",
          payload: {
            system_instruction: { parts: [{ text: "Rola B2B" }] },
            input: [{ type: "text", text: "Napisz post B2B" }],
          },
        }),
      });
      expect(okRes.status).toBe(200);
      const okJson = (await okRes.json()) as {
        candidates: Array<{ content: { parts: Array<{ text: string }> } }>;
      };
      expect(okJson.candidates[0].content.parts[0].text).toBe("Post B2B z Interactions");

      mode = "502";
      let capturedAiMessages: unknown = null;
      mutableEnv.AI = {
        run: async (_model: string, input: unknown) => {
          capturedAiMessages = (input as { messages?: unknown }).messages;
          return { response: "Awaryjna odpowiedź Workers AI" };
        },
      };

      const fbRes = await SELF.fetch("https://example.com/api/admin/gemini", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          Origin: "https://example.com",
        },
        body: JSON.stringify({
          model: "gemini-4-hydrogen",
          payload: {
            input: [{ type: "text", text: "Zapytanie awaryjne" }],
          },
        }),
      });
      expect(fbRes.status).toBe(200);
      const fbJson = (await fbRes.json()) as {
        candidates: Array<{ content: { parts: Array<{ text: string }> } }>;
        fallbackProvider?: string;
      };
      expect(fbJson.fallbackProvider).toBe("cloudflare-workers-ai");
      expect(fbJson.candidates[0].content.parts[0].text).toBe("Awaryjna odpowiedź Workers AI");
      expect(JSON.stringify(capturedAiMessages)).toContain("Zapytanie awaryjne");
    } finally {
      fetchSpy.mockRestore();
      mutableEnv.GEMINI_API_KEY = prevKey;
      mutableEnv.AI = prevAi;
    }
  });

  it("strips sensitive source fields and proxies external product images via /api/img/:sku", async () => {
    const cookie = await loginAsAdmin("NewStrongPassword#2026");

    // Seed an external-image product via admin API
    const createRes = await SELF.fetch("https://example.com/api/admin/products", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
        Origin: "https://example.com",
      },
      body: JSON.stringify({
        name: "Kurtka zimowa testowa https://hidden-origin.example/item/1",
        sku: "MHW-PROXY-001",
        category: "Odzież",
        packPrice: 320,
        packSize: 10,
        variant: "S-XL",
        badge: "BESTSELLER",
        stock: "Dostępny",
        desc: "Opis czysty hala B boks 12",
        imageUrl: "https://cdn-supplier.example.org/photos/jacket.jpg",
      }),
    });
    expect(createRes.status).toBe(201);

    const sensitiveKeys = [
      "source",
      "source_url",
      "source_name",
      "supplier",
      "supplier_url",
      "origin_url",
      "scraped_from",
      "external_id",
      "vendor",
      "raw_url",
      "booth",
      "hall_code",
      "wholesale_origin",
    ];

    for (const path of ["/api/products?q=MHW-PROXY-001", "/api/search?q=MHW-PROXY-001", "/api/bestsellers?limit=24"]) {
      const res = await SELF.fetch(`https://example.com${path}`);
      expect(res.status).toBe(200);
      const data = (await res.json()) as { products: Array<Record<string, unknown>> };
      const hit = data.products.find((p) => p.sku === "MHW-PROXY-001");
      if (hit) {
        expect(hit.imageUrl).toBe("/api/img/MHW-PROXY-001");
        expect(String(hit.name)).not.toContain("hidden-origin.example");
        expect(String(hit.desc)).not.toMatch(/\bhala\b|\bboks\b/i);
        for (const k of sensitiveKeys) {
          expect(hit).not.toHaveProperty(k);
        }
      }
    }

    const origFetch = globalThis.fetch.bind(globalThis);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "https://cdn-supplier.example.org/photos/jacket.jpg") {
        return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), {
          status: 200,
          headers: {
            "Content-Type": "image/jpeg",
            Server: "nginx/1.24",
            Via: "1.1 upstream-cdn",
            "X-Powered-By": "PHP/8.2",
          },
        });
      }
      return origFetch(input, init);
    });

    try {
      const imgRes = await SELF.fetch("https://example.com/api/img/MHW-PROXY-001");
      expect(imgRes.status).toBe(200);
      expect(imgRes.headers.get("Content-Type")).toBe("image/jpeg");
      expect(imgRes.headers.get("Cache-Control")).toBe("public, max-age=604800");
      expect(imgRes.headers.get("Referrer-Policy")).toBe("no-referrer");
      expect(imgRes.headers.get("Server")).toBeNull();
      expect(imgRes.headers.get("Via")).toBeNull();
      expect(imgRes.headers.get("X-Powered-By")).toBeNull();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
