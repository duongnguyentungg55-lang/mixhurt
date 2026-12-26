import { describe, expect, it } from "vitest";

import { buildHotHitProposals } from "../worker/index";

function hotRow(overrides: Record<string, unknown> = {}) {
  return {
    sku: "SKU-001",
    name_pl: "Kubek termiczny",
    category_group: "Dom",
    category: "Dom",
    pack_size: 1,
    image_url: "https://example.test/kubek.jpg",
    badge: "NOWOŚĆ",
    score: 80,
    status: "Chưa đăng",
    ...overrides,
  };
}

describe("buildHotHitProposals", () => {
  it("skips SKUs that already have a PROPOSED/APPROVED/PUBLISHED proposal", () => {
    const drafts = buildHotHitProposals([hotRow({ sku: "SKU-001" })], ["sku-001"], 50);
    expect(drafts).toHaveLength(0);
  });

  it("limits to 50 and orders by score descending", () => {
    const rows = Array.from({ length: 60 }, (_, index) =>
      hotRow({
        sku: `SKU-${String(index).padStart(3, "0")}`,
        score: 100 - index,
      }),
    );

    const drafts = buildHotHitProposals(rows, [], 50);

    expect(drafts).toHaveLength(50);
    expect(drafts[0]?.sku).toBe("SKU-000");
    expect(drafts[49]?.sku).toBe("SKU-049");
    expect(drafts.map((draft) => draft.trend_score)).toEqual(
      Array.from({ length: 50 }, (_, index) => 100 - index),
    );
  });

  it("does not skip a SKU only because it exists in products", () => {
    // The function receives proposal SKUs, not product SKUs; a catalog SKU
    // with no daily_proposal must still be proposed.
    const drafts = buildHotHitProposals([hotRow({ sku: "IN-CATALOG" })], [], 50);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]?.sku).toBe("IN-CATALOG");
  });

  it("builds a Polish caption with no price or internal fields", () => {
    const [draft] = buildHotHitProposals(
      [hotRow({ name_pl: "Kubek 12 zł", category: "Hala", badge: "BESTSELLER" })],
      [],
      50,
    );

    expect(draft).toBeDefined();
    expect(draft?.caption_pl).toContain("Zapytaj o warunki hurtowe");
    expect(draft?.caption_pl).not.toMatch(/\d+\s*(?:zł|PLN|netto|brutto)/i);
    expect(draft?.caption_pl.toLowerCase()).not.toMatch(
      /\b(?:hala|boks|stoisko|supplier_unit_netto)\b/,
    );
    expect(draft).not.toHaveProperty("supplier_unit_netto");
    expect(draft).not.toHaveProperty("hala");
    expect(draft).not.toHaveProperty("boks");
    expect(draft).not.toHaveProperty("stoisko");
  });

  it("skips rows that are not Chưa đăng and duplicate SKUs", () => {
    const drafts = buildHotHitProposals(
      [
        hotRow({ sku: "PUBLISHED-1", status: "Đã đăng" }),
        hotRow({ sku: "DUP-1", score: 10 }),
        hotRow({ sku: "DUP-1", score: 90 }),
      ],
      [],
      50,
    );
    expect(drafts.map((draft) => draft.sku)).toEqual(["DUP-1"]);
  });
});