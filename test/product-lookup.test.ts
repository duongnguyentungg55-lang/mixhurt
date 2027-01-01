import { describe, expect, it } from "vitest";
import { findProductByIdOrSku } from "../src/productLookup";
import { applyProductImageManifest } from "../src/productImage";

const SAMPLE = [
  { id: "hw_13842771", sku: "HW-8488773", name: "Gniotek antystresowy", isPublished: 1 },
  { id: "p_176000123", sku: "MHW-AGD-001", name: "Czajnik elektryczny", isPublished: 1 },
  { id: "p_hidden", sku: "MHW-HIDDEN-9", name: "Ukryty produkt", isPublished: 0 },
];

describe("findProductByIdOrSku", () => {
  it("matches exact ID", () => {
    expect(findProductByIdOrSku(SAMPLE, "hw_13842771")?.sku).toBe("HW-8488773");
  });

  it("matches SKU regardless of case (e.g. Facebook album ?produkt=MHW-...)", () => {
    expect(findProductByIdOrSku(SAMPLE, "MHW-AGD-001")?.id).toBe("p_176000123");
    expect(findProductByIdOrSku(SAMPLE, "mhw-agd-001")?.id).toBe("p_176000123");
  });

  it("strips trailing punctuation added by social auto-linking", () => {
    expect(findProductByIdOrSku(SAMPLE, "MHW-AGD-001.")?.id).toBe("p_176000123");
    expect(findProductByIdOrSku(SAMPLE, "hw_13842771)")?.id).toBe("hw_13842771");
  });

  it("hides unpublished products for public visitors but allows them for admins", () => {
    expect(findProductByIdOrSku(SAMPLE, "MHW-HIDDEN-9")).toBeUndefined();
    expect(
      findProductByIdOrSku(SAMPLE, "MHW-HIDDEN-9", { includeUnpublished: true })?.id,
    ).toBe("p_hidden");
  });
});

describe("product image manifest fallback", () => {
  it("preserves the original media URL when using a static manifest image", () => {
    const product = {
      id: "product-1",
      imageUrl: "/api/media/image-12345678",
      name: "Product",
    };

    expect(applyProductImageManifest(product, { "product-1": "/pimg/product-1.webp" })).toEqual({
      ...product,
      imageUrl: "/pimg/product-1.webp",
      imageFallbackUrl: "/api/media/image-12345678",
    });
  });

  it("does not replace a valid product image with a manifest entry", () => {
    const product = { id: "product-1", imageUrl: "/pimg/current.webp" };
    expect(applyProductImageManifest(product, { "product-1": "/pimg/manifest.webp" })).toBe(product);
  });
});
