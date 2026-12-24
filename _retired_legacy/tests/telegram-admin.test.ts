import { describe, expect, it } from "vitest";
import {
  TELEGRAM_MAX_LEN,
  escapeHtml,
  handleTelegramWebhook,
  truncateTelegram,
  verifyTelegramSecret,
} from "../worker/telegramAdmin";

describe("Bot 4 — Telegram admin helpers", () => {
  it("escapes HTML in dynamic data", () => {
    expect(escapeHtml(`<b>&"'"</b>`)).toBe("&lt;b&gt;&amp;&quot;&#39;&quot;&lt;/b&gt;");
  });

  it("truncates at the limit and appends an ellipsis", () => {
    const out = truncateTelegram("a".repeat(TELEGRAM_MAX_LEN + 500));
    expect(out).toHaveLength(TELEGRAM_MAX_LEN);
    expect(out.endsWith("…")).toBe(true);
  });

  it("does not truncate short messages", () => {
    expect(truncateTelegram("ok")).toBe("ok");
  });

  it("verifies the Telegram webhook secret in constant time", () => {
    const req = new Request("https://example.com/api/telegram/webhook", {
      headers: { "X-Telegram-Bot-Api-Secret-Token": "s3cret" },
    });
    expect(verifyTelegramSecret(req, "s3cret")).toBe(true);
    expect(verifyTelegramSecret(req, "wrong")).toBe(false);
    expect(verifyTelegramSecret(req, "")).toBe(false);
  });

  it("returns 401 when the webhook secret is missing", async () => {
    const req = new Request("https://example.com/api/telegram/webhook", {
      method: "POST",
      body: JSON.stringify({ message: { chat: { id: 1 }, text: "/help" } }),
    });
    const res = await handleTelegramWebhook(req, { TELEGRAM_WEBHOOK_SECRET: "good" });
    expect(res.status).toBe(401);
  });
});