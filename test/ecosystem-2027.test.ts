import { describe, expect, it, vi } from "vitest";
import {
  M1_CMR_CAP_PLN_PER_KG,
  M1_PACKING_FEE_PLN,
  M2_INPOST_PENALTY_PLN,
  M2_PAYMENT_RESERVE_PCT,
  assertAllowedModel,
  calculateM1Quote,
  calculateM2UnitEconomics,
  checkPaczkomatCLimits,
  detectOrderLanguage,
  dispatchEcosystemWebhook,
  evaluateThreeLayerFirewallSync,
  generateMultipackTiers,
  isBannedModel,
  isBannedOmsUrl,
  runMistralOcrReceipt,
  signHmacSha256Hex,
} from "../worker/ecosystem2027";

describe("Mix Hurt Wolka AI Ecosystem 2026-2027", () => {
  describe("Model & vendor guards", () => {
    it("allows Gemini 3.1 Flash-Lite, Claude Haiku 5.5, and Mistral OCR 4.1", () => {
      expect(assertAllowedModel("gemini-3.1-flash-lite")).toBe("gemini-3.1-flash-lite");
      expect(assertAllowedModel("claude-haiku-5-5")).toBe("claude-haiku-5-5");
      expect(assertAllowedModel("mistral-ocr-4-1")).toBe("mistral-ocr-4-1");
    });

    it("blocks deprecated/banned models and Base.com/Baselinker fee traps", () => {
      expect(isBannedModel("gpt-4o-mini")).toBe(true);
      expect(isBannedModel("gpt-4.1")).toBe(true);
      expect(isBannedModel("gemini-2.5-flash")).toBe(true);
      expect(isBannedModel("gemini-2.0-flash")).toBe(true);
      expect(isBannedModel("gemini-3.8-flash")).toBe(true);
      expect(isBannedModel("gemini-4-argon")).toBe(true);
      expect(isBannedModel("google-generativeai")).toBe(true);
      expect(() => assertAllowedModel("gpt-4o-mini")).toThrow(/MODEL_BANNED/);
      expect(() => assertAllowedModel("gemini-3.8-flash")).toThrow(/MODEL_BANNED/);

      expect(isBannedOmsUrl("https://api.base.com/webhook")).toBe(true);
      expect(isBannedOmsUrl("https://panel.baselinker.com/connector")).toBe(true);
      expect(isBannedOmsUrl("https://easyitem.pl/api/hook")).toBe(false);
      expect(isBannedOmsUrl("https://sellasist.pl/api/hook")).toBe(false);
    });
  });

  describe("M1 — Multi-lang Quote, CMR/Cargo, InPost 5+ & Mistral OCR 4.1", () => {
    it("detects PL/DE/CZ/UA/VI orders accurately", () => {
      expect(detectOrderLanguage("Potrzebuję 10 kartonów zabawek")).toBe("pl");
      expect(detectOrderLanguage("Bitte Bestellung 5 Karton Preis inkl. Versand")).toBe("de");
      expect(detectOrderLanguage("Prosím objednávku 4 kartony, kolik cena?")).toBe("cz");
      expect(detectOrderLanguage("Будь ласка, замовлення 3 коробки, яка ціна?")).toBe("ua");
      expect(detectOrderLanguage("Lấy giúp 5 thùng đồ chơi báo giá gửi Đức")).toBe("vi");
    });

    it("calculates 5% GMV + 60 PLN packing, CMR 45.95 PLN/kg cap, Cargo insurance, and free InPost pickup >= 5", () => {
      const intl = calculateM1Quote({
        goodsValuePln: 2000,
        weightKg: 20, // CMR cap = 919.00 PLN < 2000 -> Cargo required!
        parcelCount: 5,
        isInternational: true,
        carrier: "inpost",
        language: "vi",
      });
      expect(intl.pricePolicy).toBe("keep_original_stall_price");
      expect(intl.commissionPln).toBe(100);
      expect(intl.packingFeePln).toBe(M1_PACKING_FEE_PLN);
      expect(intl.cmrCapPln).toBe(20 * M1_CMR_CAP_PLN_PER_KG);
      expect(intl.cargoInsuranceRequired).toBe(true);
      expect(intl.cargoExcessPln).toBe(1081);
      expect(intl.cargoInsurancePln).toBe(15);
      expect(intl.serviceFeeTotalPln).toBe(175);
      expect(intl.invoiceLines.map((l) => [l.code, l.amountPln])).toEqual([
        ["goods_original", 2000],
        ["service_commission", 100],
        ["service_packing", 60],
        ["service_cargo_insurance", 15],
      ]);
      expect(intl.inpostFreePickup).toBe(true);
      expect(intl.totalQuotePln).toBe(2175);
      expect(intl.replyText).toContain("Báo giá M1");

      const dom = calculateM1Quote({
        goodsValuePln: 1000,
        weightKg: 10,
        parcelCount: 3,
        isInternational: false,
        carrier: "inpost",
        language: "pl",
      });
      expect(dom.cargoInsuranceRequired).toBe(false);
      expect(dom.inpostFreePickup).toBe(false);
      expect(dom.serviceFeeTotalPln).toBe(110);
      expect(dom.totalQuotePln).toBe(1110);
    });

    it("calls Mistral OCR 4.1 (mistral-ocr-4-1) and reconciles against D1 ledger", async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            model: "mistral-ocr-4-1",
            pages: [
              {
                markdown: "Paragon fiskalny\nRazem: 450,00 PLN",
                blocks: [{ type: "text", confidence: 0.94 }],
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

      const res = await runMistralOcrReceipt(
        {
          imageBase64: "dGVzdA==",
          imageMimeType: "image/jpeg",
          ledgerExpectedPln: 450,
        },
        { MISTRAL_API_KEY: "test-key" },
        fetchMock as unknown as typeof fetch,
      );
      expect(res.ok).toBe(true);
      expect(res.pricePolicy).toBe("keep_original_receipt_unit_price");
      expect(res.separateServiceFees).toBe(true);
      expect(res.extractedTotalPln).toBe(450);
      expect(res.variancePln).toBe(0);
      expect(res.reconcileStatus).toBe("matched");
      expect(res.confidenceAvg).toBe(0.94);

      const mismatch = await runMistralOcrReceipt(
        { rawMarkdownOverride: "Suma: 510.50 zł", ledgerExpectedPln: 450 },
        {},
      );
      expect(mismatch.reconcileStatus).toBe("mismatch");
      expect(mismatch.variancePln).toBe(60.5);
    });
  });

  describe("M2 — Multipack SKUs, Unit Economics & Paczkomat C Lock", () => {
    it("enforces Paczkomat C (<40x37x63 cm, <24 kg) and flags 312.10 PLN InPost penalty", () => {
      const ok = checkPaczkomatCLimits(60, 39, 36, 23.5);
      expect(ok.ok).toBe(true);
      expect(ok.penaltyRiskPln).toBe(0);

      const tooBig = checkPaczkomatCLimits(63, 40, 37, 24);
      expect(tooBig.ok).toBe(false);
      expect(tooBig.penaltyRiskPln).toBe(M2_INPOST_PENALTY_PLN);
      expect(tooBig.violations.length).toBe(4);
    });

    it("computes pre-tax Unit Economics (2% promo vs 5%-9% + 1.02% reserve) & Channel B comparison", () => {
      const promo = calculateM2UnitEconomics({
        categoryMix: "agd_small",
        units: 6,
        costPerUnitPln: 15,
        salePriceNettoPln: 180,
        packagingCostPln: 4.5,
        shippingCostPln: 14.99,
        isPromo2Pct: true,
        lengthCm: 40 - 1,
        widthCm: 36,
        heightCm: 25,
        weightKg: 6,
        productName: "Czajnik elektryczny mały",
      });
      expect(promo.platformFeePct).toBe(2);
      expect(promo.paymentReservePct).toBe(M2_PAYMENT_RESERVE_PCT);
      expect(promo.salePriceNettoPln).toBe(180);
      expect(promo.fashionBlocked).toBe(false);
      expect(promo.paczkomatC.ok).toBe(true);
      expect(promo.channelBCompare.selmoLiveFeePct).toBe(3);
      expect(promo.channelBCompare.allegroBiznesSavingsPln).toBeGreaterThan(0);

      const tiers = generateMultipackTiers({
        parentSku: "AGD-100",
        baseNamePl: "Mini blender USB",
        categoryMix: "agd_small",
        costPerUnitPln: 18,
        anchorUnitPriceNettoPln: 49,
        unitWeightKg: 0.4,
        lengthCm: 35,
        widthCm: 25,
        heightCm: 20,
      });
      expect(tiers.map((t) => t.tier)).toEqual(["anchor_1", "pack_4_6", "carton_12_24"]);
      expect(tiers[1].units).toBe(6);
      expect(tiers[2].units).toBe(12);
      // GIỮ NGUYÊN GIÁ GỐC: no automatic discount by default
      expect(tiers[0].discountPct).toBe(0);
      expect(tiers[1].discountPct).toBe(0);
      expect(tiers[2].discountPct).toBe(0);
      expect(tiers[0].economics.salePriceNettoPln).toBe(49);
      expect(tiers[1].economics.salePriceNettoPln).toBe(294);
      expect(tiers[2].economics.salePriceNettoPln).toBe(588);

      const overridden = generateMultipackTiers({
        parentSku: "AGD-100",
        baseNamePl: "Mini blender USB",
        categoryMix: "agd_small",
        costPerUnitPln: 18,
        anchorUnitPriceNettoPln: 49,
        packDiscountPct: 5,
        cartonDiscountPct: 10,
        unitWeightKg: 0.4,
        lengthCm: 35,
        widthCm: 25,
        heightCm: 20,
      });
      expect(overridden[1].discountPct).toBe(5);
      expect(overridden[1].economics.salePriceNettoPln).toBe(279.3);
      expect(overridden[2].discountPct).toBe(10);
      expect(overridden[2].economics.salePriceNettoPln).toBe(529.2);
    });

    it("blocks multi-size fashion from TikTok Shop Polska", () => {
      const res = calculateM2UnitEconomics({
        categoryMix: "bags_accessories",
        units: 1,
        costPerUnitPln: 20,
        salePriceNettoPln: 60,
        lengthCm: 30,
        widthCm: 20,
        heightCm: 10,
        weightKg: 0.5,
        productName: "Kurtka damska zimowa size XL",
      });
      expect(res.fashionBlocked).toBe(true);
    });
  });

  describe("3-Layer Legal Firewall & Channel A/B Segregation", () => {
    const validAgdGpsr = {
      categoryMix: "agd_small" as const,
      manufacturerName: "WolkaTech Sp. z o.o.",
      manufacturerAddress: "ul. Nadrzeczna 16, 05-552 Wólka Kosowska",
      euResponsiblePerson: "WolkaTech EU Rep",
      ceMarked: true,
      en71Certified: false,
      rohsCertified: true,
      safetyWarningsPl: "Chronić przed wilgocią. Nie zanurzać w wodzie.",
    };

    it("blocks Art. 305 PWP counterfeit/logo/dupe terms and missing GPSR/CE/RoHS", () => {
      const blocked = evaluateThreeLayerFirewallSync({
        channel: "A_tiktok",
        title: "Torebka 1:1 dupe Louis Vuitton monogram",
        gpsr: { ...validAgdGpsr, ceMarked: false, rohsCertified: false },
      });
      expect(blocked.allowed).toBe(false);
      expect(blocked.layer1IpArt305.passed).toBe(false);
      expect(blocked.layer2GpsrPl.missingFields).toEqual(expect.arrayContaining(["CE", "RoHS"]));
    });

    it("enforces Channel A TikTok Shop isolation (no links/phones/QR/#AIGC/human-only LIVE/no utility knife)", () => {
      const bad = evaluateThreeLayerFirewallSync({
        channel: "A_tiktok",
        title: "Mini czajnik USB",
        scriptOrCaption: "Napisz na WhatsApp +48 880 659 992 https://mixhurtwolka.shop nóż do tapet",
        isShortVideo: true,
        hasAigcLabel: false,
        isLiveStream: true,
        liveUsesHumanOnly: false,
        liveUsesAiVoice: true,
        liveUsesUtilityKnife: true,
        boxContainsQrOrFlyer: true,
        gpsr: validAgdGpsr,
      });
      expect(bad.allowed).toBe(false);
      expect(bad.layer3ChannelFirewall.violations).toEqual(
        expect.arrayContaining([
          expect.stringContaining("CHANNEL_A_EXTERNAL_LEAK"),
          "CHANNEL_A_QR_OR_FLYER_IN_BOX",
          "CHANNEL_A_SHORT_VIDEO_REQUIRES_AIGC_LABEL",
          "CHANNEL_A_LIVE_REQUIRES_100PCT_HUMAN_NO_AI_VOICE",
          "CHANNEL_A_LIVE_FORBIDS_UTILITY_KNIFE",
        ]),
      );

      const clean = evaluateThreeLayerFirewallSync({
        channel: "A_tiktok",
        title: "Mini czajnik USB",
        scriptOrCaption: "Szybki czajnik turystyczny do biura #AIGC",
        isShortVideo: true,
        hasAigcLabel: true,
        isLiveStream: true,
        liveUsesHumanOnly: true,
        liveUsesAiVoice: false,
        liveUsesUtilityKnife: false,
        boxContainsQrOrFlyer: false,
        gpsr: validAgdGpsr,
      });
      expect(clean.allowed).toBe(true);
    });
  });

  describe("Outbound Webhooks (n8n Community CX23, Easyitem, Sellasist)", () => {
    it("blocks Base.com URL and signs valid n8n/Easyitem webhooks with HMAC-SHA256", async () => {
      const blocked = await dispatchEcosystemWebhook({
        target: "easyitem",
        endpointUrl: "https://api.base.com/orders",
        eventType: "test",
        payload: {},
      });
      expect(blocked.ok).toBe(false);
      expect(blocked.error).toBe("BLOCKED_BASE_COM_FEE_TRAP");

      const fetchMock = vi.fn().mockResolvedValue(new Response("ok", { status: 200 }));
      const sent = await dispatchEcosystemWebhook({
        target: "n8n",
        endpointUrl: "https://n8n.example.org/webhook/mhw",
        eventType: "m1.whatsapp.quoted",
        payload: { id: "m1_1" },
        signingSecret: "secret-123",
        fetchImpl: fetchMock as unknown as typeof fetch,
      });
      expect(sent.ok).toBe(true);
      const callArgs = fetchMock.mock.calls[0];
      const headers = callArgs[1].headers as Record<string, string>;
      const expectedSig = `sha256=${await signHmacSha256Hex("secret-123", callArgs[1].body)}`;
      expect(headers["X-MHW-Signature"]).toBe(expectedSig);
    });
  });
});

describe("Expert Ecosystem Upgrade (Vault, OCR Fallback, Dual Locker, EU 1007/2011, A6 GPSR, Sellasist)", () => {
  it("encrypts and decrypts secrets using AES-256-GCM Vault", async () => {
    const { encryptVaultValue, decryptVaultValue } = await import("../worker/vault");
    const master = "a".repeat(64);
    const enc = await encryptVaultValue(master, "sk-mistral-secret-9876");
    expect(enc.hint).toBe("••••9876");
    expect(enc.ciphertextB64).not.toContain("sk-mistral");
    const dec = await decryptVaultValue(master, enc.ciphertextB64, enc.ivB64);
    expect(dec).toBe("sk-mistral-secret-9876");
  });

  it("retries mistral-ocr-4-1 -> mistral-ocr-latest on 404 and falls back to Gemini Vision without MISTRAL_API_KEY", async () => {
    const mistralMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("model not found", { status: 404 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ model: "mistral-ocr-latest", pages: [{ markdown: "Razem: 320.00 PLN", blocks: [{ confidence: 0.91 }] }] }),
          { status: 200 },
        ),
      );
    const retried = await runMistralOcrReceipt(
      { imageBase64: "dGVzdA==", ledgerExpectedPln: 320 },
      { MISTRAL_API_KEY: "m-key" },
      mistralMock as unknown as typeof fetch,
    );
    expect(retried.ok).toBe(true);
    expect(retried.extractedTotalPln).toBe(320);
    expect(retried.reconcileStatus).toBe("matched");
    expect(mistralMock).toHaveBeenCalledTimes(2);

    const gemFallbackMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ steps: [{ type: "model_output", content: [{ type: "text", text: '{"markdown":"Razem: 215.00 PLN","totalPln":215,"items":[{"name":"Blender","qty":5,"unitPln":43,"totalPln":215}]}' }] }] }),
        { status: 200 },
      ),
    );
    const fb = await runMistralOcrReceipt(
      { imageBase64: "dGVzdA==", ledgerExpectedPln: 200 },
      { GEMINI_API_KEY: "g-key" },
      gemFallbackMock as unknown as typeof fetch,
    );
    expect(fb.ok).toBe(true);
    expect(fb.fallbackUsed).toBe(true);
    expect(fb.extractedTotalPln).toBe(215);
    expect(fb.reconcileStatus).toBe("mismatch");
    expect(fb.variancePln).toBe(15);
  });

  it("supports M1 tier 80 PLN + 3% GMV (<3000 PLN), Cargo Open Cover 0.5%, and CMR uninsured loss", () => {
    const q = calculateM1Quote({
      goodsValuePln: 2000,
      weightKg: 10,
      isInternational: true,
      feeMode: "tier_80_plus_3pct",
      cargoOpenCoverEnabled: false,
    });
    expect(q.feeMode).toBe("tier_80_plus_3pct");
    expect(q.commissionPln).toBe(140); // 80 + 60
    expect(q.cmrCapPln).toBe(459.5);
    expect(q.cargoInsurancePln).toBe(0);
    expect(q.cmrRiskUninsuredPln).toBe(1540.5);
  });

  it("checks DPD Pickup, parallel M2 ROAS/Max CPA, mystery box, EU 1007/2011, A6 GPSR slip, hooks, and Sellasist XML", async () => {
    const {
      buildA6GpsrSlip,
      buildSellasistXmlFeed,
      calculateM2Comparison,
      checkDpdPickupLimits,
      generateShortVideoHooksPl,
    } = await import("../worker/ecosystem2027");
    expect(checkDpdPickupLimits(58, 49, 43, 19.0).ok).toBe(true);
    expect(checkDpdPickupLimits(60, 49, 43, 20.0).ok).toBe(false);

    const cmp = calculateM2Comparison({
      categoryMix: "agd_small",
      units: 4,
      costPerUnitPln: 28,
      salePriceNettoPln: 192,
      returnRatePct: 3,
      lengthCm: 48,
      widthCm: 36,
      heightCm: 30,
      weightKg: 5.2,
      productName: "Czajnik LED",
    });
    expect(cmp.promo2pct.platformFeePct).toBe(2);
    expect(cmp.standard.platformFeePct).toBe(5);
    expect(cmp.promo2pct.roasBreakEvenAds).toBeGreaterThan(1);
    expect(cmp.promo2pct.maxCpaPln).toBeGreaterThan(cmp.standard.maxCpaPln);

    const fw = evaluateThreeLayerFirewallSync({
      channel: "A_tiktok",
      title: "Mystery Box 80% cot. 20% poly.",
      gpsr: {
        categoryMix: "bags_accessories",
        manufacturerName: "M",
        manufacturerAddress: "A",
        euResponsiblePerson: "EU",
        ceMarked: false,
        en71Certified: false,
        rohsCertified: false,
        safetyWarningsPl: "W",
      },
    });
    expect(fw.allowed).toBe(false);
    expect(fw.layer1IpArt305.reasons.some((r) => r.includes("mystery box") || r.includes("Mystery Box"))).toBe(true);
    expect(fw.layer1IpArt305.reasons.some((r) => r.includes("EU_1007_2011"))).toBe(true);

    const slip = buildA6GpsrSlip({
      sku: "AGD-1",
      productNamePl: "Czajnik LED https://mixhurtwolka.shop +48 880 659 992",
      manufacturerName: "WolkaTech",
      manufacturerAddress: "Wólka",
      euResponsiblePerson: "UE Rep",
      ceMarked: true,
      en71Certified: false,
      rohsCertified: true,
      safetyWarningsPl: "Zostaw 5 gwiazdek na WhatsApp!",
    });
    expect(slip.strippedExternalLeaks).toBe(true);
    expect(slip.productNamePl).not.toMatch(/mixhurtwolka|880/);
    expect(slip.safetyWarningsPl).not.toMatch(/whatsapp|5 gwiazd/i);

    const hooks = generateShortVideoHooksPl("Czajnik LED", "agd_small");
    expect(hooks.hooks.length).toBe(3);
    expect(hooks.hooks[0]).toContain("#AIGC");

    const xml = buildSellasistXmlFeed([{ sku: "S1", name: "Test & Co", category: "AGD", priceNetto: 100, stock: "Dostępny" }]);
    expect(xml).toContain('allegro_biznes_min_discount_qty6="0%"');
    expect(xml).toContain("<allegro_biznes_qty6_discount_pct>0</allegro_biznes_qty6_discount_pct>");
    expect(xml).toContain("<allegro_biznes_qty6_price_netto>100.00</allegro_biznes_qty6_price_netto>");

    const xmlOverride = buildSellasistXmlFeed(
      [{ sku: "S1", name: "Test & Co", category: "AGD", priceNetto: 100, stock: "Dostępny" }],
      { allegroBiznesQty6DiscountPct: 5 },
    );
    expect(xmlOverride).toContain('allegro_biznes_min_discount_qty6="5%"');
    expect(xmlOverride).toContain("<allegro_biznes_qty6_discount_pct>5</allegro_biznes_qty6_discount_pct>");
    expect(xmlOverride).toContain("<allegro_biznes_qty6_price_netto>95.00</allegro_biznes_qty6_price_netto>");
  });

  it("includes optional TIKTOK_PIXEL_ID in Vault allowed keys for Channel B only and sanitizes Channel A scripts", async () => {
    const { VAULT_ALLOWED_KEYS, isAllowedVaultKey } = await import("../worker/vault");
    const { sanitizeChannelAText } = await import("../worker/ecosystem2027");
    expect(VAULT_ALLOWED_KEYS).toContain("TIKTOK_PIXEL_ID");
    expect(isAllowedVaultKey("TIKTOK_PIXEL_ID")).toBe(true);
    const cleaned = sanitizeChannelAText("Sprawdź https://mixhurtwolka.shop +48 880 659 992 WhatsApp i zostaw 5 gwiazdek!");
    expect(cleaned).not.toMatch(/https|mixhurtwolka|880|whatsapp|5 gwiazd/i);
  });
});
