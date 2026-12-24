import { describe, expect, it } from "vitest";
import {
  evaluateBrokerOrder,
  parseMerkandiFeed,
} from "../worker/brokerV2";

describe("Bot 5 — Merkandi feed (zero price)", () => {
  it("parses items, ignores price and non-JPEG/PNG images", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <feed>
        <item>
          <sku>A1</sku>
          <name>Kubka</name>
          <price>199.00</price>
          <image>https://cdn.test/a.jpg</image>
          <image>https://cdn.test/b.png</image>
          <image>https://cdn.test/c.gif</image>
        </item>
        <item>
          <sku>A2</sku>
          <name>Miska</name>
          <image>https://cdn.test/d.jpg</image>
        </item>
      </feed>`;

    const r = parseMerkandiFeed(xml);
    expect(r.items).toHaveLength(2);
    expect(r.items[0]?.sku).toBe("A1");
    expect(r.items[0]?.imageUrls).toEqual([
      "https://cdn.test/a.jpg",
      "https://cdn.test/b.png",
    ]);
    expect(r.items[1]?.imageUrls).toEqual(["https://cdn.test/d.jpg"]);
    expect(r.ignoredPriceTags).toBe(1);
    expect(r.ignoredImageCount).toBe(1);
  });

  it("caps images per item at 7", () => {
    const images = Array.from({ length: 9 }, (_, i) => `<image>https://cdn.test/${i}.jpg</image>`).join("");
    const r = parseMerkandiFeed(`<item><sku>Z1</sku><name>Test</name>${images}</item>`);
    expect(r.items[0]?.imageUrls).toHaveLength(7);
    expect(r.ignoredImageCount).toBe(2);
  });
});

describe("Bot 5 — order guard", () => {
  const products = [
    { id: "p1", pack_price: 100, min_floor_price: 120 },
    { id: "p2", pack_price: 200, min_floor_price: null },
  ];

  it("blocks a cart below the floor price", () => {
    const r = evaluateBrokerOrder({
      orderCode: "MW-1",
      items: [{ productId: "p1", cartons: 2 }],
      products,
      existingOrderCodes: new Set(),
      wdtProof: "proof",
    });
    expect(r.ok).toBe(false);
    expect(r.errors[0]?.code).toBe("BELOW_MIN_FLOOR_PRICE");
    expect(r.totalCartons).toBe(2);
  });

  it("blocks a duplicate order code", () => {
    const r = evaluateBrokerOrder({
      orderCode: "MW-1",
      items: [{ productId: "p2", cartons: 1 }],
      products,
      existingOrderCodes: new Set(["MW-1"]),
      wdtProof: "proof",
    });
    expect(r.errors.some((e) => e.code === "DUPLICATE_ORDER_CODE")).toBe(true);
  });

  it("requires WDT proof before confirmation", () => {
    const r = evaluateBrokerOrder({
      orderCode: "MW-2",
      items: [{ productId: "p2", cartons: 3 }],
      products,
      existingOrderCodes: new Set(),
      wdtProof: "pending",
    });
    expect(r.wdtStatus).toBe("WDT_PENDING_PROOF");
    expect(r.errors.some((e) => e.code === "WDT_PENDING_PROOF")).toBe(true);
  });

  it("passes a valid order and returns WDT_0", () => {
    const r = evaluateBrokerOrder({
      orderCode: "MW-3",
      items: [
        { productId: "p2", cartons: 2 },
        { productId: "p2", cartons: 1 },
      ],
      products,
      existingOrderCodes: new Set(),
      wdtProof: "proof",
    });
    expect(r.ok).toBe(true);
    expect(r.wdtStatus).toBe("WDT_0");
    expect(r.totalCartons).toBe(3);
  });
});