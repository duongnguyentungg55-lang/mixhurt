import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  normalizePl,
  rankProductsForVisualQuery,
  type SearchableProduct,
  type VisualSearchAnalysis,
} from "../worker/image-search";

const SAMPLE_PRODUCTS: SearchableProduct[] = [
  {
    id: "p1",
    sku: "MHW-ODZ-101",
    category: "Odzież",
    name: "Bluza bawełniana z kapturem unisex 320g",
    variant: "Paczka 12 szt. • Rozmiary S–XXL",
    description: "Gruba bluza z bawełny czesanej z kapturem.",
    badge: "NOWOŚĆ",
    stock: "Dostępny",
    packPrice: 540,
    packSize: 12,
    imageUrl: "",
  },
  {
    id: "p2",
    sku: "MHW-AGD-201",
    category: "AGD",
    name: "Czajnik bezprzewodowy szkło / LED 1.8L",
    variant: "Karton 12 szt.",
    description: "Szklany czajnik elektryczny LED.",
    badge: "BESTSELLER",
    stock: "Dostępny",
    packPrice: 444,
    packSize: 12,
    imageUrl: "",
  },
  {
    id: "p3",
    sku: "MHW-ZAB-301",
    category: "Zabawki",
    name: "Pluszowy miś premium 50 cm z kokardą",
    variant: "Karton 10 szt.",
    description: "Miękki miś pluszowy z kokardą.",
    badge: "",
    stock: "Dostępny",
    packPrice: 290,
    packSize: 10,
    imageUrl: "",
  },
];

describe("AI Image Search", () => {
  it("normalizes Polish diacritics and ranks matching products by visual attributes", () => {
    expect(normalizePl("Odzież świąteczna — żółta łódź")).toBe("odziez swiateczna zolta lodz");

    const analysis: VisualSearchAnalysis = {
      summary: "Czarna bluza bawełniana z kapturem",
      category: "Odzież",
      productType: "bluza",
      keywords: ["kaptur", "bawełna", "dresowa", "unisex"],
      colors: ["czarny"],
      material: "bawełna",
      detectedSku: "",
      aiUsed: true,
      model: "@cf/mistralai/mistral-small-3.1-24b-instruct",
    };

    const matches = rankProductsForVisualQuery(SAMPLE_PRODUCTS, analysis, 10);
    expect(matches.length).toBeGreaterThanOrEqual(1);
    expect(matches[0].productId).toBe("p1");
    expect(matches[0].matchPercent).toBeGreaterThanOrEqual(80);
  });

  it("prioritizes exact detected SKU above other matches", () => {
    const analysis: VisualSearchAnalysis = {
      summary: "Czajnik elektryczny",
      category: "AGD",
      productType: "czajnik",
      keywords: ["szkło", "led"],
      colors: [],
      material: "szkło",
      detectedSku: "MHW-AGD-201",
      aiUsed: true,
      model: "@cf/mistralai/mistral-small-3.1-24b-instruct",
    };

    const matches = rankProductsForVisualQuery(SAMPLE_PRODUCTS, analysis, 5);
    expect(matches[0].productId).toBe("p2");
    expect(matches[0].score).toBeGreaterThanOrEqual(100);
  });

  it("validates /api/search/image payload format and size", async () => {
    const badRes = await SELF.fetch("https://example.com/api/search/image", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ imageDataUrl: "not-an-image" }),
    });
    expect(badRes.status).toBe(400);

    const hugeBase64 = "A".repeat(3_600_000);
    const bigRes = await SELF.fetch("https://example.com/api/search/image", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ imageDataUrl: `data:image/jpeg;base64,${hugeBase64}` }),
    });
    expect(bigRes.status).toBe(413);
  });
});
