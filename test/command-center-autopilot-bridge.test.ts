import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

describe("Command Center <-> fb-autopilot bridge routes", () => {
  it("supports POST /api/admin/alerts, GET /api/admin/trends/inbox, and POST /api/admin/fb/delayed-comments with X-API-Key", async () => {
    const now = Date.now();
    await env.DB.prepare(
      `INSERT OR REPLACE INTO daily_proposals
       (id, sku, name_pl, category, badge, trend_score, hook_type, hook_pl, caption_pl, first_comment_pl, suggested_slot_cet, status, created_at, updated_at)
       VALUES ('dp_bridge_900', 'MHW-AGD-900', 'Nawilżacz powietrza zimowy', 'AGD', 'NOWOŚĆ', 92, 'A', 'Nowość', 'Caption', 'Comment', '07:30', 'PROPOSED', ?, ?)`,
    )
      .bind(now, now)
      .run();

    // 1. POST /api/admin/alerts
    const alertRes = await SELF.fetch("https://mixhurtwolka.shop/api/admin/alerts", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": "test-bot-token-secret",
      },
      body: JSON.stringify({
        alertType: "FB_AUTOPILOT",
        severity: "info",
        sourceCode: "fb-autopilot",
        refId: "post_900",
        title: "FB 20-Photo Album Posted",
        payload: { photo_count: 20 },
      }),
    });
    expect(alertRes.status).toBe(200);
    const alertJson = (await alertRes.json()) as { ok: boolean; id: string };
    expect(alertJson.ok).toBe(true);

    // 2. GET /api/admin/trends/inbox
    const trendsRes = await SELF.fetch("https://mixhurtwolka.shop/api/admin/trends/inbox", {
      headers: { "X-API-Key": "test-bot-token-secret" },
    });
    expect(trendsRes.status).toBe(200);
    const trendsJson = (await trendsRes.json()) as {
      ok: boolean;
      hot_categories: string[];
      boost_skus: string[];
    };
    expect(trendsJson.ok).toBe(true);
    expect(trendsJson.boost_skus).toContain("MHW-AGD-900");
    expect(trendsJson.hot_categories).toContain("AGD");

    // 3. POST /api/admin/fb/delayed-comments (blocks price leak, allows clean comment)
    const badComment = await SELF.fetch("https://mixhurtwolka.shop/api/admin/fb/delayed-comments", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": "test-bot-token-secret",
      },
      body: JSON.stringify({
        fb_post_id: "1487853314410075_900",
        comment_text: "Cena 19,90 zł netto",
      }),
    });
    expect(badComment.status).toBe(400);

    const okComment = await SELF.fetch("https://mixhurtwolka.shop/api/admin/fb/delayed-comments", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": "test-bot-token-secret",
      },
      body: JSON.stringify({
        fb_post_id: "1487853314410075_900",
        comment_text: "Kod: MHW-AGD-900\nhttps://mixhurtwolka.shop\nhttps://m.me/61597170003642",
        delay_seconds: 45,
      }),
    });
    expect(okComment.status).toBe(200);
    const okCommentJson = (await okComment.json()) as { ok: boolean; fb_post_id: string };
    expect(okCommentJson.ok).toBe(true);

    const row = await env.DB.prepare(
      "SELECT fb_post_id, status FROM fb_delayed_comments WHERE fb_post_id = ?",
    )
      .bind("1487853314410075_900")
      .first<{ fb_post_id: string; status: string }>();
    expect(row?.status).toBe("pending");
  });
});
