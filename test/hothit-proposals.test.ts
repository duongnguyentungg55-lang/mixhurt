import { describe, expect, it } from "vitest";

import { buildHotHitProposals } from "../worker/index";

function hotRow(overrides: Record<string, unknown> = {}) {
  return {
    sku: "SKU-001",
    name_pl: "Kubek termiczny budżetowy",
    category_group: "Dom",
    category: "Dom",
    pack_size: 1,
    image_url: "https://example.test/images/kubek.jpg",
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
      [hotRow({ name_pl: "Kubek termiczny 12 zł", category: "Hala", badge: "BESTSELLER" })],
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
  it("rejects junk names, images and synthetic SKUs", () => {
    const drafts = buildHotHitProposals(
      [
        hotRow({ sku: "NAV-1", name_pl: "Nowości" }),
        hotRow({ sku: "SHORT-2", name_pl: "Kubek" }),
        hotRow({ sku: "HTML-3", name_pl: "<b>Kubek termiczny</b>" }),
        hotRow({ sku: "ENT-4", name_pl: "Kubek &lt;termiczny&gt;" }),
        hotRow({ sku: "SKU-1750000000000-0", name_pl: "Kubek termiczny" }),
        hotRow({ sku: "UNSPLASH-5", name_pl: "Kubek termiczny", image_url: "https://images.unsplash.com/photo-1" }),
        hotRow({ sku: "POLISH-6", name_pl: "Kubek termiczny", image_url: "https://example.test/images/polish.png" }),
        hotRow({ sku: "NOBCKGR-7", name_pl: "Kubek termiczny", image_url: "https://example.test/images/nobckgr.jpg" }),
        hotRow({ sku: "LOGO-8", name_pl: "Kubek termiczny", image_url: "https://example.test/images/logo.png" }),
        hotRow({ sku: "PLACEHOLDER-9", name_pl: "Kubek termiczny", image_url: "https://example.test/images/placeholder.jpg" }),
        hotRow({ sku: "OK-10", name_pl: "Kubek termiczny", image_url: "https://example.test/images/kubek.jpg" }),
        hotRow({ sku: "API-MEDIA-11", name_pl: "Kubek termiczny", image_url: "/api/media/asset-12345678" }),
        hotRow({ sku: "PIMG-12", name_pl: "Kubek termiczny", image_url: "/pimg/asset-12345678" }),
      ],
      [],
      50,
    );

    expect(drafts.map((draft) => draft.sku)).toEqual(["OK-10", "API-MEDIA-11", "PIMG-12"]);
  });

  it("removes URLs, blocked domains, prices and internal fields from caption_pl", () => {
    const [draft] = buildHotHitProposals(
      [
        hotRow({
          name_pl: "Kubek termiczny https://ads.example.test/x unsplash.com 12 zł netto",
          category: "Hala",
          badge: "BESTSELLER",
        }),
      ],
      [],
      50,
    );

    expect(draft?.caption_pl).toBeDefined();
    expect(draft?.caption_pl).not.toMatch(/https?:\/\//i);
    expect(draft?.caption_pl.toLowerCase()).not.toContain("unsplash");
    expect(draft?.caption_pl.toLowerCase()).not.toMatch(/\b(?:zł|pln|netto|brutto|vat)\b/);
    expect(draft?.caption_pl.toLowerCase()).not.toMatch(/\b(?:hala|boks|stoisko|supplier_unit_netto)\b/);
    expect(draft?.caption_pl).toContain("Kubek termiczny");
  });

  it("keeps each SKU's real category and interleaves categories round-robin", () => {
    const drafts = buildHotHitProposals(
      [
        hotRow({ sku: "DOM-90", category: "Dom", score: 90 }),
        hotRow({ sku: "DOM-80", category: "Dom", score: 80 }),
        hotRow({ sku: "ZAB-70", category: "Zabawki", score: 70 }),
      ],
      [],
      50,
    );

    expect(drafts.map((draft) => draft.sku)).toEqual(["DOM-90", "ZAB-70", "DOM-80"]);
    expect(drafts.map((draft) => draft.category)).toEqual(["Dom", "Zabawki", "Dom"]);
  });

  it("removes uppercase blocked domains from caption_pl", () => {
    const [draft] = buildHotHitProposals(
      [hotRow({ name_pl: "Kubek termiczny WOLKA-CENTRUM.EU 12 zł" })],
      [],
      50,
    );

    expect(draft?.caption_pl.toLowerCase()).not.toContain("wolka-centrum.eu");
    expect(draft?.caption_pl).toContain("Kubek termiczny");
  });

  it("does not reject real names that merely contain nav words", () => {
    const drafts = buildHotHitProposals(
      [
        hotRow({ sku: "CONTAINS-SKLEP", name_pl: "Kubek termiczny sklep" }),
        hotRow({ sku: "CONTAINS-DOSTAWA", name_pl: "Kubek termiczny dostawa" }),
        hotRow({ sku: "CONTAINS-PRODUKTY", name_pl: "Kubek termiczny produkty" }),
      ],
      [],
      50,
    );

    expect(drafts.map((draft) => draft.sku)).toEqual([
      "CONTAINS-SKLEP",
      "CONTAINS-DOSTAWA",
      "CONTAINS-PRODUKTY",
    ]);
  });
});
