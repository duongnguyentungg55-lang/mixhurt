import { describe, expect, it } from "vitest";
import {
  buildControlledNetQuote,
  EU_AI_DISCLOSURE,
  existingVolumeDiscountRate,
  extractSkuCandidates,
  prependAiDisclosureIfFirstTurn,
  sanitizeMessengerOutput,
} from "../worker/messengerGuard";

describe("Messenger AI 24/7 guardrails & controlled net quotes", () => {
  it("prepends EU AI Act Art. 50 disclosure only on the first assistant turn", () => {
    const first = prependAiDisclosureIfFirstTurn("Hej, pomoge.", [], "pl");
    expect(first).toContain(EU_AI_DISCLOSURE.pl);
    expect(first).toContain("Hej, pomoge.");

    const second = prependAiDisclosureIfFirstTurn(
      "Dalsza odpowiedź.",
      [{ role: "user", content: "hi" }, { role: "assistant", content: first }],
      "pl",
    );
    expect(second).toBe("Dalsza odpowiedź.");
    expect(second).not.toContain(EU_AI_DISCLOSURE.pl);

    const viFirst = prependAiDisclosureIfFirstTurn("Xin chào.", [], "vi");
    expect(viFirst).toContain("Trợ lý AI");
  });

  it("redacts blocked supplier domains and internal warehouse/cost tokens", () => {
    const raw =
      "Towar z hurtownia.example oraz https://hurtownia.example/p/1, hala GD4 boks C18, min_floor_price 40, giá vốn 30.";
    const res = sanitizeMessengerOutput(raw, ["hurtownia.example"]);
    expect(res.redacted).toBe(true);
    expect(res.text).not.toContain("hurtownia.example");
    expect(res.text).not.toContain("GD4");
    expect(res.text).not.toContain("C18");
    expect(res.text).not.toContain("min_floor_price");
    expect(res.text).not.toContain("giá vốn");
  });

  it("extracts SKU candidates cleanly", () => {
    expect(extractSkuCandidates("Ile kosztuje MHW-1234 i ab9988? 5 kartonów")).toEqual([
      "MHW-1234",
      "AB9988",
    ]);
  });

  it("preserves existing volume discount tiers (3+ -5%, 10+ -10%)", () => {
    expect(existingVolumeDiscountRate(1)).toBe(0);
    expect(existingVolumeDiscountRate(2)).toBe(0);
    expect(existingVolumeDiscountRate(3)).toBe(0.05);
    expect(existingVolumeDiscountRate(9)).toBe(0.05);
    expect(existingVolumeDiscountRate(10)).toBe(0.1);
  });

  it("quotes exact net price when above min_floor_price and blocks below floor", () => {
    const okQuote = buildControlledNetQuote(
      {
        sku: "MHW-1001",
        name: "Zestaw AGD",
        pack_size: 10,
        pack_price: 100,
        min_floor_price: 90,
        stock: "Dostępny",
        bot_reply_mode: "AUTO_QUOTE",
      },
      10,
    );
    expect(okQuote.action).toBe("AUTO_QUOTE");
    expect(okQuote.discountRate).toBe(0.1);
    expect(okQuote.effectivePackPriceNetPln).toBe(90);
    expect(okQuote.totalNetPln).toBe(900);
    expect(okQuote.summary).toContain("90.00 PLN netto");

    const blockedQuote = buildControlledNetQuote(
      {
        sku: "MHW-1002",
        name: "Kurtka",
        pack_size: 5,
        pack_price: 100,
        min_floor_price: 95,
        stock: "Dostępny",
        bot_reply_mode: "AUTO_QUOTE",
      },
      10,
    );
    expect(blockedQuote.action).toBe("BELOW_FLOOR_ASK_ADMIN");
    expect(blockedQuote.summary).not.toContain("90.00");

    const oos = buildControlledNetQuote(
      {
        sku: "MHW-1003",
        name: "Zabawka",
        pack_size: 12,
        pack_price: 120,
        min_floor_price: 80,
        stock: "Wyprzedany",
      },
      2,
    );
    expect(oos.action).toBe("OUT_OF_STOCK");

    const askAdmin = buildControlledNetQuote(
      {
        sku: "MHW-1004",
        name: "Nowość",
        pack_size: 12,
        pack_price: 120,
        min_floor_price: 80,
        stock: "Dostępny",
        bot_reply_mode: "ASK_ADMIN",
      },
      2,
    );
    expect(askAdmin.action).toBe("ASK_ADMIN");
  });
});
