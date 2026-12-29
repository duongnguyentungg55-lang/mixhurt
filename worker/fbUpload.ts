import { base64ToBytes } from "./image-watermark";

export const MAX_FB_PHOTO_BYTES = 3_900_000;

export const FB_RETRYABLE_GRAPH_CODES = new Set<number>([1, 2, 4, 17, 32, 341, 613]);

export interface FbGraphErrorPayload {
  message?: string;
  type?: string;
  code?: number;
  error_subcode?: number;
  error_user_title?: string;
  error_user_msg?: string;
}

export function isRetryableFbGraphFailure(status: number, errObj?: FbGraphErrorPayload): boolean {
  if (status === 408 || status === 429 || status >= 500) return true;
  if (typeof errObj?.code === "number" && FB_RETRYABLE_GRAPH_CODES.has(errObj.code)) {
    return true;
  }
  return false;
}

function sanitizeRawErrorSnippet(rawText: string): string {
  const cleaned = rawText
    .replace(/<[^>]*>/g, " ")
    .replace(/EAA[A-Za-z0-9_-]{10,}/g, "[REDACTED_TOKEN]")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  return cleaned.length > 160 ? `${cleaned.slice(0, 157)}...` : cleaned;
}

export function formatFbGraphError(
  errObj: FbGraphErrorPayload | undefined,
  status: number,
  rawBody?: string,
): string {
  const code = errObj?.code;
  const subcode = errObj?.error_subcode;
  const snippet = !errObj?.message && rawBody ? sanitizeRawErrorSnippet(rawBody) : "";
  const baseMsg = errObj?.message
    ? errObj.message
    : snippet
      ? `HTTP ${status} (${snippet})`
      : `HTTP ${status}`;

  const codeTags: string[] = [];
  if (typeof code === "number") codeTags.push(`code ${code}`);
  if (typeof subcode === "number") codeTags.push(`subcode ${subcode}`);
  const msgWithCodes =
    codeTags.length > 0 && !baseMsg.includes(`code ${code}`)
      ? `${baseMsg} [${codeTags.join(", ")}]`
      : baseMsg;

  const userMsg =
    errObj?.error_user_msg && !msgWithCodes.includes(errObj.error_user_msg)
      ? ` — ${errObj.error_user_msg}`
      : "";
  const msg = `${msgWithCodes}${userMsg}`;

  if (/Unpublished posts must be posted to a page as the page itself/i.test(msg)) {
    return `${msg} — Token hiện tại là User Token (tài khoản cá nhân), KHÔNG phải Page Access Token của Fanpage! Trong Graph API Explorer, tại mục "User or Page" hãy bấm "Get Page Access Token" → chọn đúng Fanpage "Hurtownia MixHurt Wólka" rồi copy lại token EAA... mới.`;
  }
  if (/publish_actions is deprecated/i.test(msg)) {
    return `${msg} — Token hiện tại là User Token nên Facebook chặn đăng bài. Hãy chọn "Get Page Access Token" cho đúng Fanpage trong Graph API Explorer rồi lưu lại.`;
  }
  if (code === 283 || /pages_manage_metadata/i.test(msg)) {
    return `${msg} — Lưu ý: Token bạn nhập đang là User Token hoặc thiếu quyền Page. Trong Graph API Explorer hãy chọn đúng Page ở mục "User or Page" (Get Page Access Token) và bật đủ quyền: pages_show_list, pages_read_engagement, pages_manage_posts, pages_manage_metadata.`;
  }
  if (code === 200 || /pages_manage_posts/i.test(msg)) {
    return `${msg} — Token thiếu quyền đăng bài (pages_manage_posts). Hãy cấp quyền pages_manage_posts + pages_read_engagement cho Page Access Token.`;
  }
  if (code === 190) {
    return `${msg} — Token đã hết hạn hoặc không hợp lệ. Vui lòng tạo lại Page Access Token mới.`;
  }
  if (status === 429 || code === 4 || code === 17 || code === 32 || code === 341 || code === 613) {
    return `${msg} — Meta Graph API đang giới hạn tốc độ tạm thời (rate limit). Hệ thống sẽ tự thử lại hoặc vui lòng chờ vài giây.`;
  }
  if (status === 413 || code === 324) {
    return `${msg} — Ảnh không hợp lệ hoặc vượt quá giới hạn dung lượng (~4 MB) của Facebook.`;
  }
  return msg;
}

export function parseImageDataUrl(
  dataUrl: string,
  indexLabel: number,
):
  | { ok: true; mime: string; ext: string; bytes: Uint8Array<ArrayBuffer> }
  | { ok: false; error: string } {
  const match = /^data:(image\/(?:jpeg|jpg|png|webp))(?:;[^;,]*)?;base64,([\s\S]+)$/i.exec(dataUrl);
  if (!match) {
    return { ok: false, error: `Ảnh #${indexLabel} không đúng định dạng base64 hợp lệ.` };
  }
  const rawMime = match[1].toLowerCase();
  const mime = rawMime === "image/jpg" ? "image/jpeg" : rawMime;
  const ext = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = base64ToBytes(match[2]);
  } catch {
    return { ok: false, error: `Ảnh #${indexLabel} có dữ liệu base64 bị hỏng.` };
  }
  if (bytes.byteLength === 0) {
    return { ok: false, error: `Ảnh #${indexLabel} bị rỗng (0 bytes).` };
  }
  if (bytes.byteLength > MAX_FB_PHOTO_BYTES) {
    const mb = (bytes.byteLength / (1024 * 1024)).toFixed(2);
    return {
      ok: false,
      error: `Ảnh #${indexLabel} quá lớn (${mb} MB, tối đa 3.7 MB cho Facebook Graph API).`,
    };
  }
  return { ok: true, mime, ext, bytes };
}
