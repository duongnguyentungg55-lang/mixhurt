import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const SAMPLE_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

async function loginAsAdmin(password = "test-admin-password-123"): Promise<string> {
  const res = await SELF.fetch("https://example.com/api/admin/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://example.com" },
    body: JSON.stringify({ username: "admin", password }),
  });
  expect(res.status).toBe(200);
  const cookie = res.headers.get("Set-Cookie");
  expect(cookie).toContain("mhw_admin_session=");
  return cookie!.split(";")[0];
}

async function signViberPayload(rawBody: string, token: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(token),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(rawBody));
  return Array.from(new Uint8Array(mac))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

describe("Viber Group Ingestion, Markup, Watermark & Webhook Pipeline", () => {
  it("enforces group-only filtering, zero default markup (giữ nguyên giá nhập), deduplication, and auto-publishing", async () => {
    const unauthCfg = await SELF.fetch("https://example.com/api/admin/viber/config");
    expect(unauthCfg.status).toBe(401);

    const cookie = await loginAsAdmin();
    const cfgRes = await SELF.fetch("https://example.com/api/admin/viber/config", {
      headers: { Cookie: cookie },
    });
    expect(cfgRes.status).toBe(200);
    const cfgData = (await cfgRes.json()) as {
      config: {
        groupsOnly: boolean;
        autoPublish: boolean;
        autoLogo: boolean;
        markupPercent: number;
        priceRounding: number;
        bridgeToken: string;
      };
    };
    expect(cfgData.config.groupsOnly).toBe(true);
    expect(cfgData.config.autoPublish).toBe(true);
    expect(cfgData.config.autoLogo).toBe(true);
    expect(cfgData.config.markupPercent).toBe(0);
    expect(cfgData.config.priceRounding).toBe(0);
    expect(cfgData.config.bridgeToken).toMatch(/^mhw_vbr_/);

    const bridgeToken = cfgData.config.bridgeToken;

    // Unauthorized bridge call rejected
    const badBridge = await SELF.fetch("https://example.com/api/viber/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chatType: "group", rawText: "Bluza 50 zł" }),
    });
    expect(badBridge.status).toBe(401);

    // 1-on-1 direct chat is strictly skipped when groupsOnly is true
    const directRes = await SELF.fetch("https://example.com/api/viber/ingest", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${bridgeToken}`,
      },
      body: JSON.stringify({
        chatType: "direct",
        chatName: "Czat prywatny",
        rawText: "Bluza 40 zł/szt paczka 10 szt",
        externalMsgId: "dm-msg-1",
      }),
    });
    expect(directRes.status).toBe(201);
    const directBody = (await directRes.json()) as {
      results: Array<{ status: string }>;
      publishedProducts: unknown[];
    };
    expect(directBody.results[0].status).toBe("skipped_not_group");
    expect(directBody.publishedProducts.length).toBe(0);

    // Casual group chat without product offer is skipped cleanly
    const casualRes = await SELF.fetch("https://example.com/api/viber/ingest", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${bridgeToken}`,
      },
      body: JSON.stringify({
        chatType: "group",
        chatName: "Nguồn Sỉ Wólka",
        rawText: "ok cảm ơn",
        externalMsgId: "grp-casual-1",
      }),
    });
    expect(casualRes.status).toBe(201);
    const casualBody = (await casualRes.json()) as {
      results: Array<{ status: string }>;
    };
    expect(casualBody.results[0].status).toBe("skipped_not_product");

    // Real group product message + photo => keeps supplier price unchanged (0% markup: 40 * 10 = 400 zł) and auto-published!
    const groupRes = await SELF.fetch("https://example.com/api/viber/ingest", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${bridgeToken}`,
      },
      body: JSON.stringify({
        chatType: "group",
        chatId: "grp-wolka-1",
        chatName: "Nguồn Sỉ Wólka",
        externalMsgId: "grp-prod-101",
        rawText: "Áo khoác nỉ hoodie paczka 10 szt S-XXL 40 zł/szt SKU: MHW-VBR-701",
        watermarkedDataUrl: SAMPLE_PNG_DATA_URL,
      }),
    });
    expect(groupRes.status).toBe(201);
    const groupBody = (await groupRes.json()) as {
      results: Array<{
        status: string;
        supplierPrice: number;
        finalPrice: number;
        watermarkedImageUrl: string;
      }>;
      publishedProducts: Array<{
        id: string;
        sku: string;
        packSize: number;
        packPrice: number;
        imageUrl: string;
      }>;
    };
    expect(groupBody.results[0].status).toBe("published");
    expect(groupBody.results[0].supplierPrice).toBe(400);
    expect(groupBody.results[0].finalPrice).toBe(400);
    expect(groupBody.results[0].watermarkedImageUrl).toMatch(/^\/api\/media\/m_/);
    expect(groupBody.publishedProducts.length).toBe(1);
    expect(groupBody.publishedProducts[0].sku).toBe("MHW-VBR-701");
    expect(groupBody.publishedProducts[0].packPrice).toBe(400);

    // Exact decimal grosz price preservation (4.60 zł must stay 4.60 zł, NOT round to 5 zł)
    const decimalRes = await SELF.fetch("https://example.com/api/viber/ingest", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${bridgeToken}`,
      },
      body: JSON.stringify({
        chatType: "group",
        chatId: "grp-wolka-1",
        chatName: "Nguồn Sỉ Wólka",
        externalMsgId: "grp-prod-decimal-102",
        rawText: "Skarpety damskie paczka 1 szt 4.60 zł SKU: MHW-VBR-460",
        watermarkedDataUrl: SAMPLE_PNG_DATA_URL,
      }),
    });
    expect(decimalRes.status).toBe(201);
    const decimalBody = (await decimalRes.json()) as {
      results: Array<{ status: string; supplierPrice: number; finalPrice: number }>;
      publishedProducts: Array<{ sku: string; packPrice: number }>;
    };
    expect(decimalBody.results[0].status).toBe("published");
    expect(decimalBody.results[0].supplierPrice).toBe(4.6);
    expect(decimalBody.results[0].finalPrice).toBe(4.6);
    expect(decimalBody.publishedProducts[0].packPrice).toBe(4.6);

    // Deduplication check on repeat externalMsgId
    const dupRes = await SELF.fetch("https://example.com/api/viber/ingest", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${bridgeToken}`,
      },
      body: JSON.stringify({
        chatType: "group",
        externalMsgId: "grp-prod-101",
        rawText: "Duplicate message",
      }),
    });
    expect(dupRes.status).toBe(201);
    const dupBody = (await dupRes.json()) as { publishedProducts: unknown[] };
    expect(dupBody.publishedProducts.length).toBe(0);

    // Storefront bootstrap includes the newly auto-published Viber product
    const bootRes = await SELF.fetch("https://example.com/api/bootstrap");
    const boot = (await bootRes.json()) as { products: Array<{ sku: string }> };
    expect(boot.products.some((p) => p.sku === "MHW-VBR-701")).toBe(true);
  });

  it("verifies Viber Bot Webhook HMAC signatures and enforces allowedGroups + draft publishing", async () => {
    const cookie = await loginAsAdmin();
    const botToken = "test-viber-bot-auth-token-999";

    const updateRes = await SELF.fetch("https://example.com/api/admin/viber/config", {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookie, Origin: "https://example.com" },
      body: JSON.stringify({
        viberBotToken: botToken,
        markupPercent: 25,
        priceRounding: 5,
        allowedGroups: "Hurt Wólka, Kanal VIP",
      }),
    });
    expect(updateRes.status).toBe(200);

    // Reject webhook with bad signature
    const webhookInitRaw = JSON.stringify({ event: "webhook", timestamp: 1700000000 });
    const badSigRes = await SELF.fetch("https://example.com/api/viber/webhook", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Viber-Content-Signature": "0".repeat(64),
      },
      body: webhookInitRaw,
    });
    expect(badSigRes.status).toBe(401);

    // Accept valid HMAC signature for Viber set_webhook verification ping
    const initSig = await signViberPayload(webhookInitRaw, botToken);
    const okPing = await SELF.fetch("https://example.com/api/viber/webhook", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Viber-Content-Signature": initSig,
      },
      body: webhookInitRaw,
    });
    expect(okPing.status).toBe(200);

    // Valid webhook from allowed channel/group auto-publishes with +25% rounded to nearest 5 zł
    const msgRaw = JSON.stringify({
      event: "message",
      message_token: 88997766,
      group_id: "ch-1",
      chat_name: "Kanal VIP Odzież",
      sender: { id: "u1", name: "Hurtownia" },
      message: {
        type: "text",
        text: "Kurtka zimowa puchowa karton 6 szt 310 zł",
      },
    });
    const msgSig = await signViberPayload(msgRaw, botToken);
    const msgRes = await SELF.fetch("https://example.com/api/viber/webhook", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Viber-Content-Signature": msgSig,
      },
      body: msgRaw,
    });
    expect(msgRes.status).toBe(200);
    const msgJson = (await msgRes.json()) as {
      ingestStatus: string;
      productId: string | null;
    };
    expect(msgJson.ingestStatus).toBe("published");
    expect(msgJson.productId).toBeTruthy();

    // Admin manual import without price => saves as draft => publish manually with price
    const draftRes = await SELF.fetch("https://example.com/api/admin/viber/import", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie, Origin: "https://example.com" },
      body: JSON.stringify({
        chatType: "group",
        chatName: "Hurt Wólka",
        rawText: "Nowy model swetra zimowego S-XL bez ceny",
        watermarkedDataUrl: SAMPLE_PNG_DATA_URL,
      }),
    });
    expect(draftRes.status).toBe(201);
    const draftJson = (await draftRes.json()) as { item: { id: string; status: string } };
    expect(draftJson.item.status).toBe("draft");

    const pubDraftRes = await SELF.fetch(
      `https://example.com/api/admin/viber/items/${draftJson.item.id}/publish`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie, Origin: "https://example.com" },
        body: JSON.stringify({
          name: "Sweter zimowy S-XL",
          sku: "MHW-ODZ-888",
          category: "Odzież",
          packPrice: 450,
          packSize: 10,
          variant: "S-XL",
          badge: "NOWOŚĆ",
          desc: "Sweter z grupy Viber",
        }),
      },
    );
    expect(pubDraftRes.status).toBe(200);
    const pubJson = (await pubDraftRes.json()) as { product: { sku: string }; item: { status: string } };
    expect(pubJson.product.sku).toBe("MHW-ODZ-888");
    expect(pubJson.item.status).toBe("published");
  });
});
