import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const url = (p: string) => `https://example.com${p}`;

describe("Hot Hit admin API", () => {
  it("updates scores and marks/unmarks a product as posted", async () => {
    const login = await SELF.fetch(url("/api/admin/login"), {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://example.com" },
      body: JSON.stringify({ username: "admin", password: "test-admin-password-123" }),
    });
    expect(login.status).toBe(200);
    const headers = {
      "Content-Type": "application/json",
      Origin: "https://example.com",
      Cookie: login.headers.get("Set-Cookie")!.split(";")[0],
    };
    const post = (p: string, body: unknown) =>
      SELF.fetch(url(p), { method: "POST", headers, body: JSON.stringify(body) });
    const posted = async () => {
      const res = await SELF.fetch(url("/api/admin/hothit/ranking"), { headers });
      const data = (await res.json()) as { products: Array<{ product_id: string; posted_to_fb: number }> };
      return data.products.find((p) => p.product_id === "p1")?.posted_to_fb;
    };

    await post("/api/hothit/interaction", { product_id: "p1", action: "add_to_cart" });
    expect((await post("/api/admin/hothit/update", {})).status).toBe(200);
    expect((await post("/api/admin/hothit/mark-posted", { product_id: "p1" })).status).toBe(200);
    expect(await posted()).toBe(1);
    expect((await post("/api/admin/hothit/mark-posted", { product_id: "p1", posted: false })).status).toBe(200);
    expect(await posted()).toBe(0);
  });
});

describe("Hot Hit public interaction", () => {
  it("does not persist product views", async () => {
    const res = await SELF.fetch(url("/api/hothit/interaction"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ product_id: "p1", action: "view" }),
    });
    expect(res.status).toBe(400);
  });

  it("is rate limited per client", async () => {
    const send = () =>
      SELF.fetch(url("/api/hothit/interaction"), {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.9" },
        body: JSON.stringify({ product_id: "p1", action: "add_to_cart" }),
      });
    for (let i = 0; i < 60; i++) expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(429);
  });
});
