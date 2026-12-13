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
});
