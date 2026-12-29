import { describe, expect, it } from "vitest";
import {
  formatFbGraphError,
  isRetryableFbGraphFailure,
  MAX_FB_PHOTO_BYTES,
  parseImageDataUrl,
} from "../worker/fbUpload";

describe("Facebook photo upload hardening", () => {
  it("parses valid jpeg/png/webp data URLs with matching extension and strips base64 whitespace", () => {
    const jpeg = parseImageDataUrl("data:image/jpg;base64,/9j/\n4AAQ", 1);
    expect(jpeg.ok).toBe(true);
    if (jpeg.ok) {
      expect(jpeg.mime).toBe("image/jpeg");
      expect(jpeg.ext).toBe("jpg");
      expect(jpeg.bytes.length).toBeGreaterThan(0);
    }

    const png = parseImageDataUrl("data:image/png;base64,iVBORw0KGgo=", 2);
    expect(png.ok).toBe(true);
    if (png.ok) {
      expect(png.mime).toBe("image/png");
      expect(png.ext).toBe("png");
    }

    const webp = parseImageDataUrl("data:image/webp;base64,UklGRg==", 3);
    expect(webp.ok).toBe(true);
    if (webp.ok) {
      expect(webp.mime).toBe("image/webp");
      expect(webp.ext).toBe("webp");
    }
  });

  it("rejects images exceeding MAX_FB_PHOTO_BYTES with clear Vietnamese diagnostic", () => {
    const oversizedB64 = btoa("A".repeat(MAX_FB_PHOTO_BYTES + 1024));
    const res = parseImageDataUrl(`data:image/jpeg;base64,${oversizedB64}`, 2);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toContain("Ảnh #2 quá lớn");
    }
  });

  it("formats non-JSON HTTP 4xx/429 responses with sanitized snippet and redacts tokens", () => {
    const msg = formatFbGraphError(
      undefined,
      429,
      "<html><body>Too Many Requests token=EAAtestSecretToken123456</body></html>",
    );
    expect(msg).toContain("HTTP 429");
    expect(msg).toContain("Too Many Requests");
    expect(msg).toContain("[REDACTED_TOKEN]");
    expect(msg).not.toContain("EAAtestSecretToken123456");
    expect(msg).toContain("rate limit");
  });

  it("includes Meta error code, subcode, and user message when present", () => {
    const msg = formatFbGraphError(
      {
        message: "Application request limit reached",
        code: 4,
        error_subcode: 1349210,
        error_user_msg: "Proszę spróbować ponownie za chwilę.",
      },
      400,
    );
    expect(msg).toContain("code 4");
    expect(msg).toContain("subcode 1349210");
    expect(msg).toContain("Proszę spróbować ponownie za chwilę.");
    expect(msg).toContain("rate limit");
  });

  it("flags HTTP 429, 5xx, and transient Graph codes as retryable, and 400 auth errors as non-retryable", () => {
    expect(isRetryableFbGraphFailure(429)).toBe(true);
    expect(isRetryableFbGraphFailure(503)).toBe(true);
    expect(isRetryableFbGraphFailure(400, { code: 4 })).toBe(true);
    expect(isRetryableFbGraphFailure(400, { code: 613 })).toBe(true);
    expect(isRetryableFbGraphFailure(400, { code: 190 })).toBe(false);
    expect(isRetryableFbGraphFailure(403, { code: 200 })).toBe(false);
  });
});
