import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { checkSlidingWindowRateLimit, isAllowedAdminOrigin } from "../worker/security";

describe("Security Hardening (CSRF, Rate Limiting, Headers)", () => {
  it("blocks cross-origin and cross-site state-changing admin requests with HTTP 403", async () => {
    const crossOriginRes = await SELF.fetch("https://mixhurtwolka.shop/api/admin/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://evil.example",
      },
      body: JSON.stringify({ username: "admin", password: "wrong" }),
    });
    expect(crossOriginRes.status).toBe(403);
    expect(crossOriginRes.headers.get("X-Frame-Options")).toBe("DENY");
    expect(crossOriginRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(crossOriginRes.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");

    const crossSiteRes = await SELF.fetch("https://mixhurtwolka.shop/api/admin/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Sec-Fetch-Site": "cross-site",
      },
      body: JSON.stringify({ username: "admin", password: "wrong" }),
    });
    expect(crossSiteRes.status).toBe(403);
  });

  it("allows same-origin requests and validates Origin/Referer logic", () => {
    expect(
      isAllowedAdminOrigin(
        new Request("https://mixhurtwolka.shop/api/admin/settings", {
          method: "PUT",
          headers: { Origin: "https://mixhurtwolka.shop", "Sec-Fetch-Site": "same-origin" },
        }),
      ),
    ).toBe(true);

    expect(
      isAllowedAdminOrigin(
        new Request("https://mixhurtwolka.shop/api/admin/settings", {
          method: "PUT",
          headers: { Origin: "null" },
        }),
      ),
    ).toBe(false);

    expect(
      isAllowedAdminOrigin(
        new Request("https://mixhurtwolka.shop/api/admin/settings", {
          method: "PUT",
          headers: { Referer: "https://attacker.example/page" },
        }),
      ),
    ).toBe(false);
  });

  it("enforces sliding-window rate limits accurately", () => {
    const t0 = 1_700_000_000_000;
    const r1 = checkSlidingWindowRateLimit("unit-test", "1.2.3.4", 2, 60_000, t0);
    const r2 = checkSlidingWindowRateLimit("unit-test", "1.2.3.4", 2, 60_000, t0 + 1000);
    const r3 = checkSlidingWindowRateLimit("unit-test", "1.2.3.4", 2, 60_000, t0 + 2000);
    const r4 = checkSlidingWindowRateLimit("unit-test", "1.2.3.4", 2, 60_000, t0 + 61_000);

    expect(r1.allowed).toBe(true);
    expect(r2.allowed).toBe(true);
    expect(r3.allowed).toBe(false);
    expect(r3.retryAfterSeconds).toBeGreaterThan(0);
    expect(r4.allowed).toBe(true);
  });

  it("rate-limits /api/search/image and /api/orders after burst threshold with HTTP 429", async () => {
    let lastImageStatus = 0;
    let lastImageRetry = "";
    for (let i = 0; i < 13; i++) {
      const res = await SELF.fetch("https://mixhurtwolka.shop/api/search/image", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": "198.51.100.42",
        },
        body: JSON.stringify({ imageDataUrl: "invalid" }),
      });
      lastImageStatus = res.status;
      lastImageRetry = res.headers.get("Retry-After") || "";
    }
    expect(lastImageStatus).toBe(429);
    expect(Number(lastImageRetry)).toBeGreaterThan(0);

    let lastOrderStatus = 0;
    let lastOrderRetry = "";
    for (let i = 0; i < 11; i++) {
      const res = await SELF.fetch("https://mixhurtwolka.shop/api/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": "198.51.100.99",
        },
        body: JSON.stringify({ items: [] }),
      });
      lastOrderStatus = res.status;
      lastOrderRetry = res.headers.get("Retry-After") || "";
    }
    expect(lastOrderStatus).toBe(429);
    expect(Number(lastOrderRetry)).toBeGreaterThan(0);
  });

  it("enforces admin auth on PATCH /api/admin/products/:id/price and DELETE /api/admin/products/:id", async () => {
    const unauthPrice = await SELF.fetch("https://mixhurtwolka.shop/api/admin/products/p1/price", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Origin: "https://mixhurtwolka.shop" },
      body: JSON.stringify({ packPrice: 12.5 }),
    });
    expect(unauthPrice.status).toBe(401);

    const unauthDelete = await SELF.fetch("https://mixhurtwolka.shop/api/admin/products/p1", {
      method: "DELETE",
      headers: { Origin: "https://mixhurtwolka.shop" },
    });
    expect(unauthDelete.status).toBe(401);

    const loginRes = await SELF.fetch("https://mixhurtwolka.shop/api/admin/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://mixhurtwolka.shop",
      },
      body: JSON.stringify({ username: "admin", password: "test-admin-password-123" }),
    });
    expect(loginRes.status).toBe(200);
    const cookie = (loginRes.headers.get("Set-Cookie") || "").split(";")[0];

    const createRes = await SELF.fetch("https://mixhurtwolka.shop/api/admin/products", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
        Origin: "https://mixhurtwolka.shop",
      },
      body: JSON.stringify({
        sku: "TEST-PRICE-01",
        category: "Odzież",
        name: "Test Produkt Cena",
        packSize: 1,
        packPrice: 10.0,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { product: { id: string; packPrice: number } };

    const patchRes = await SELF.fetch(
      `https://mixhurtwolka.shop/api/admin/products/${created.product.id}/price`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          Origin: "https://mixhurtwolka.shop",
        },
        body: JSON.stringify({ packPrice: 19.99 }),
      },
    );
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as { product: { packPrice: number } };
    expect(patched.product.packPrice).toBe(19.99);

    const delRes = await SELF.fetch(
      `https://mixhurtwolka.shop/api/admin/products/${created.product.id}`,
      {
        method: "DELETE",
        headers: {
          Cookie: cookie,
          Origin: "https://mixhurtwolka.shop",
        },
      },
    );
    expect(delRes.status).toBe(200);
  });

  it("enforces admin auth and CSRF protection on POST /api/admin/gemini", async () => {
    const crossOrigin = await SELF.fetch("https://mixhurtwolka.shop/api/admin/gemini", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://evil.example",
      },
      body: JSON.stringify({ model: "gemini-3-flash-preview", payload: {} }),
    });
    expect(crossOrigin.status).toBe(403);

    const unauth = await SELF.fetch("https://mixhurtwolka.shop/api/admin/gemini", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://mixhurtwolka.shop",
      },
      body: JSON.stringify({ model: "gemini-3-flash-preview", payload: {} }),
    });
    expect(unauth.status).toBe(401);
  });

  it("enforces admin auth and CSRF protection on /api/admin/facebook/* endpoints", async () => {
    const getCfg = await SELF.fetch("https://mixhurtwolka.shop/api/admin/facebook/config");
    expect(getCfg.status).toBe(401);

    const crossOriginPut = await SELF.fetch("https://mixhurtwolka.shop/api/admin/facebook/config", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://evil.example",
      },
      body: JSON.stringify({ pageId: "1487853314410075", token: "EAAtest" }),
    });
    expect(crossOriginPut.status).toBe(403);

    const unauthUpload = await SELF.fetch("https://mixhurtwolka.shop/api/admin/facebook/upload-photo", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://mixhurtwolka.shop",
      },
      body: JSON.stringify({ dataUrl: "data:image/jpeg;base64,/9j/4AAQ" }),
    });
    expect(unauthUpload.status).toBe(401);

    const unauthPub = await SELF.fetch("https://mixhurtwolka.shop/api/admin/facebook/publish", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://mixhurtwolka.shop",
      },
      body: JSON.stringify({ message: "Test post" }),
    });
    expect(unauthPub.status).toBe(401);

    const unauthComment = await SELF.fetch("https://mixhurtwolka.shop/api/admin/facebook/comment", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://mixhurtwolka.shop",
      },
      body: JSON.stringify({ postId: "1487853314410075_123456", message: "Test" }),
    });
    expect(unauthComment.status).toBe(401);
  });

  it("blocks invalid Bearer tokens on /api/internal/* and unauthenticated /api/skills/* requests", async () => {
    const internalRes = await SELF.fetch("https://mixhurtwolka.shop/api/internal/sheets/products", {
      headers: { Authorization: "Bearer forged-invalid-token" },
    });
    expect(internalRes.status).toBe(401);

    const proxyRes = await SELF.fetch("https://mixhurtwolka.shop/api/skills/image-proxy?url=https://example.com/a.jpg");
    expect(proxyRes.status).toBe(401);

    const skillRes = await SELF.fetch("https://mixhurtwolka.shop/api/skills/competitor-news-monitor", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://mixhurtwolka.shop" },
      body: JSON.stringify({}),
    });
    expect(skillRes.status).toBe(401);

    const healthRes = await SELF.fetch("https://mixhurtwolka.shop/api/skills/health");
    expect(healthRes.status).toBe(200);
  });

  it("fails closed when state-changing admin request lacks Origin, Referer, Fetch-Site, and X-Requested-With", () => {
    expect(
      isAllowedAdminOrigin(
        new Request("https://mixhurtwolka.shop/api/admin/settings", {
          method: "PUT",
        }),
      ),
    ).toBe(false);

    expect(
      isAllowedAdminOrigin(
        new Request("https://mixhurtwolka.shop/api/admin/settings", {
          method: "PUT",
          headers: { "X-Requested-With": "XMLHttpRequest" },
        }),
      ),
    ).toBe(true);
  });

  it("rejects unsigned POST requests to /api/messenger/webhook", async () => {
    const res = await SELF.fetch("https://mixhurtwolka.shop/api/messenger/webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entry: [] }),
    });
    expect([401, 403, 503]).toContain(res.status);
  });

  it("sets hardened security, robots, CORP, and cache-control headers on API and sitemap endpoints", async () => {
    const healthRes = await SELF.fetch("https://mixhurtwolka.shop/api/health");
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(healthRes.headers.get("X-Frame-Options")).toBe("DENY");
    expect(healthRes.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    expect(healthRes.headers.get("Cross-Origin-Resource-Policy")).toBe("same-origin");
    expect(healthRes.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
    expect(healthRes.headers.get("Cache-Control")).toBe("no-store");

    const bootRes = await SELF.fetch("https://mixhurtwolka.shop/api/bootstrap");
    expect(bootRes.status).toBe(200);
    expect(bootRes.headers.get("Vary")).toContain("Cookie");
    expect(bootRes.headers.get("Cache-Control")).toContain("stale-while-revalidate=");

    const sitemapRes = await SELF.fetch("https://mixhurtwolka.shop/sitemap.xml");
    expect(sitemapRes.status).toBe(200);
    expect(sitemapRes.headers.get("Content-Type")).toContain("application/xml");
    expect(sitemapRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(sitemapRes.headers.get("Cache-Control")).toContain("stale-while-revalidate=");
  });
});
