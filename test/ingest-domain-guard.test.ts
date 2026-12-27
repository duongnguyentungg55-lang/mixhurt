import { describe, expect, it } from "vitest";
import {
  BLOCKED_SUPPLIER_DOMAINS,
  hasBlockedSupplierDomain,
  isAllowedImageUrl,
  sanitizeAndValidateIngestPayload,
  sha256Hex,
} from "../worker/ingestDomainGuard";

describe("worker/ingestDomainGuard", () => {
  it("contains exactly the 16 required blacklisted supplier domains", () => {
    expect(BLOCKED_SUPPLIER_DOMAINS).toHaveLength(16);
    expect(new Set(BLOCKED_SUPPLIER_DOMAINS).size).toBe(16);
  });

  it("blocks every one of the 16 supplier domains in item fields", async () => {
    for (const domain of BLOCKED_SUPPLIER_DOMAINS) {
      expect(hasBlockedSupplierDomain(`https://${domain}/produkt/123`)).toBe(true);
      const res = await sanitizeAndValidateIngestPayload({
        sourceCode: "test",
        sourceDomain: domain,
        items: [
          {
            sku: "MHW-TEST-1",
            name: "Produkt testowy",
            image_url: `https://${domain}/storage/item.jpg`,
          },
        ],
      });
      expect(res.ok).toBe(false);
      expect(res.violations).toEqual([
        { path: "items[0].image_url", reason: "BLOCKED_SUPPLIER_DOMAIN" },
      ]);
      // Must never echo raw URL or supplier domain in violations
      const serialized = JSON.stringify(res.violations).toLowerCase();
      expect(serialized).not.toContain(domain);
      expect(serialized).not.toContain("https://");
    }
  });

  it("blocks subdomains, double-encoded URLs, and NFKC fullwidth variants", async () => {
    const subdomains = [
      "https://cdn.ikonka.eu/img/1.jpg",
      "https://img.ehurtwolka.pl/a/b.webp",
      "https://a.b.wolkahurtownia.pl/pic.png",
    ];
    for (const url of subdomains) {
      expect(hasBlockedSupplierDomain(url)).toBe(true);
    }

    // Single-encoded "ikonka.eu"
    const singleEncoded = "https://%69%6b%6f%6e%6b%61%2e%65%75/item/1";
    expect(hasBlockedSupplierDomain(singleEncoded)).toBe(true);

    // Double-encoded "ikonka.eu"
    const doubleEncoded = "https://%2569%256b%256f%256e%256b%2561%252e%2565%2575/item/2";
    expect(hasBlockedSupplierDomain(doubleEncoded)).toBe(true);

    // Fullwidth NFKC variant of "ikonka.eu"
    const fullwidth = "https://\uff49\uff4b\uff4f\uff4e\uff4b\uff41\uff0e\uff45\uff55/x";
    expect(hasBlockedSupplierDomain(fullwidth)).toBe(true);

    const res = await sanitizeAndValidateIngestPayload({
      items: [
        {
          sku: "MHW-ENC-1",
          name: "Encoded test",
          description: `ref ${doubleEncoded}`,
          image_url: "/api/media/m_ok",
        },
      ],
    });
    expect(res.ok).toBe(false);
    expect(res.violations).toEqual([
      { path: "items[0].description", reason: "BLOCKED_SUPPLIER_DOMAIN" },
    ]);
    expect(JSON.stringify(res.violations)).not.toContain("%2569");
  });

  it("strips source_url and URL metadata keys while keeping SHA-256 source_url_hash", async () => {
    const rawSourceUrl = "https://ikonka.eu/secret/product/999";
    const expectedHash = await sha256Hex(rawSourceUrl);

    const res = await sanitizeAndValidateIngestPayload({
      sourceCode: "ik",
      sourceDomain: "ikonka.eu",
      items: [
        {
          sku: "MHW-OK-1",
          name: "Bluza testowa",
          source_url: rawSourceUrl,
          product_url: "https://ikonka.eu/p/999",
          referer: "https://ikonka.eu/",
          canonical_url: "https://ikonka.eu/c/999",
          image_url: "https://pub-123456.r2.dev/clean/mhw-ok-1.jpg",
          image_urls: [
            "/api/media/m_abc123",
            "https://mixhurtwolka.shop/images/p1.webp",
          ],
        },
      ],
    });

    expect(res.ok).toBe(true);
    expect(res.violations).toEqual([]);
    const item = res.sanitized.items[0] as Record<string, unknown>;
    expect(item.source_url).toBeUndefined();
    expect(item.product_url).toBeUndefined();
    expect(item.referer).toBeUndefined();
    expect(item.canonical_url).toBeUndefined();
    expect(item.source_url_hash).toBe(expectedHash);
    expect(String(item.source_url_hash)).toMatch(/^[a-f0-9]{64}$/);
  });

  it("allows valid R2 and first-party image URLs and rejects non-allowlisted hosts", async () => {
    expect(isAllowedImageUrl("/api/media/m_0e5c7746")).toBe(true);
    expect(isAllowedImageUrl("/pimg/wc_1234.webp")).toBe(true);
    expect(isAllowedImageUrl("https://pub-abcdef.r2.dev/items/a.jpg")).toBe(true);
    expect(isAllowedImageUrl("https://bucket.account.r2.cloudflarestorage.com/a.jpg")).toBe(true);
    expect(isAllowedImageUrl("https://mixhurtwolka.shop/media/a.jpg")).toBe(true);
    expect(isAllowedImageUrl("//evil.example.com/a.jpg")).toBe(false);
    expect(isAllowedImageUrl("http://mixhurtwolka.shop/a.jpg")).toBe(false);
    expect(isAllowedImageUrl("https://evil.example.com/a.jpg")).toBe(false);

    const res = await sanitizeAndValidateIngestPayload({
      items: [
        {
          sku: "MHW-IMG-1",
          name: "Bad image host",
          image_url: "https://unknown-cdn.example.org/secret-pic.jpg",
        },
      ],
    });
    expect(res.ok).toBe(false);
    expect(res.violations).toEqual([
      { path: "items[0].image_url", reason: "IMAGE_URL_NOT_ALLOWLISTED" },
    ]);
    // Never echo raw URL in 422 payload
    const text = JSON.stringify(res.violations);
    expect(text).not.toContain("unknown-cdn.example.org");
    expect(text).not.toContain("secret-pic.jpg");
  });
});
