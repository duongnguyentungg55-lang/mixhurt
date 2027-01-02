import { generateSecureToken } from "./security";

export type LogoPosition =
  | "bottom-right"
  | "bottom-left"
  | "top-right"
  | "top-left"
  | "center"
  | "watermark-tile";

export const VALID_LOGO_POSITIONS = new Set<LogoPosition>([
  "bottom-right",
  "bottom-left",
  "top-right",
  "top-left",
  "center",
  "watermark-tile",
]);

export const MAX_STORED_MEDIA_BYTES = 720 * 1024;
export const MAX_FETCH_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);

type NativeBufferLike = {
  from(data: string | Uint8Array, encoding?: string): Uint8Array & { toString(encoding?: string): string };
};

type NativeBase64Uint8ArrayConstructor = Uint8ArrayConstructor & {
  fromBase64?: (b64: string) => Uint8Array<ArrayBuffer>;
};

type Uint8ArrayWithToBase64 = Uint8Array & {
  toBase64?: () => string;
};

export function bytesToBase64(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) return "";
  const withToBase64 = bytes as Uint8ArrayWithToBase64;
  if (typeof withToBase64.toBase64 === "function") {
    return withToBase64.toBase64();
  }
  const nativeBuffer = (globalThis as { Buffer?: NativeBufferLike }).Buffer;
  if (nativeBuffer && typeof nativeBuffer.from === "function") {
    return nativeBuffer.from(bytes).toString("base64");
  }
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function throwInvalidBase64(): never {
  if (typeof DOMException === "function") {
    throw new DOMException("Invalid base64 string", "InvalidCharacterError");
  }
  const err = new Error("Invalid base64 string");
  err.name = "InvalidCharacterError";
  throw err;
}

function stripAsciiWhitespaceIfPresent(b64: string): string {
  const hasAsciiWs =
    b64.includes("\n") ||
    b64.includes("\r") ||
    b64.includes(" ") ||
    b64.includes("\t") ||
    b64.includes("\f");
  return hasAsciiWs ? b64.replace(/[\t\n\f\r ]+/g, "") : b64;
}

const INVALID_BASE64_CHAR_RE = /[^A-Za-z0-9+/]/;

export function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  if (!b64) return new Uint8Array(new ArrayBuffer(0));

  const nativeFromBase64 = (Uint8Array as NativeBase64Uint8ArrayConstructor).fromBase64;
  if (typeof nativeFromBase64 === "function") {
    try {
      const decoded = nativeFromBase64(b64);
      if (
        decoded.byteOffset === 0 &&
        decoded.buffer instanceof ArrayBuffer &&
        decoded.buffer.byteLength === decoded.byteLength
      ) {
        return decoded;
      }
      const out = new Uint8Array(new ArrayBuffer(decoded.byteLength));
      out.set(decoded);
      return out;
    } catch {
      throwInvalidBase64();
    }
  }

  const cleaned = stripAsciiWhitespaceIfPresent(b64);
  if (cleaned.length === 0) return new Uint8Array(new ArrayBuffer(0));

  const nativeBuffer = (globalThis as { Buffer?: NativeBufferLike }).Buffer;
  if (nativeBuffer && typeof nativeBuffer.from === "function") {
    const len = cleaned.length;
    if (len % 4 === 1) throwInvalidBase64();
    const eqIdx = cleaned.indexOf("=");
    if (eqIdx !== -1) {
      if (
        len % 4 !== 0 ||
        (eqIdx !== len - 1 && (eqIdx !== len - 2 || cleaned.charCodeAt(len - 1) !== 61))
      ) {
        throwInvalidBase64();
      }
    }
    const body = eqIdx === -1 ? cleaned : cleaned.slice(0, eqIdx);
    if (INVALID_BASE64_CHAR_RE.test(body)) throwInvalidBase64();
    const decoded = nativeBuffer.from(cleaned, "base64");
    const out = new Uint8Array(new ArrayBuffer(decoded.byteLength));
    out.set(decoded);
    return out;
  }

  const binStr = atob(cleaned);
  const buffer = new ArrayBuffer(binStr.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return bytes;
}

export function decodeImageDataUrl(
  dataUrl: string,
): { bytes: Uint8Array<ArrayBuffer>; contentType: string; dataUrl: string } | null {
  const trimmed = dataUrl.trim();
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(trimmed);
  if (!match) return null;
  const contentType = match[1];
  const cleanB64 = match[2].replace(/\s+/g, "");
  try {
    const bytes = base64ToBytes(cleanB64);
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_FETCH_IMAGE_BYTES) return null;
    return {
      bytes,
      contentType,
      dataUrl: `data:${contentType};base64,${cleanB64}`,
    };
  } catch {
    return null;
  }
}

export async function fetchImageBytes(
  url: string,
): Promise<{ bytes: Uint8Array<ArrayBuffer>; contentType: string } | null> {
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    const res = await fetch(parsed.toString(), {
      headers: { Accept: "image/jpeg,image/png,image/webp,image/*;q=0.8" },
    });
    if (!res.ok) return null;
    const rawType = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    const contentType = rawType === "image/jpg" ? "image/jpeg" : rawType;
    const ab = await res.arrayBuffer();
    if (ab.byteLength === 0 || ab.byteLength > MAX_FETCH_IMAGE_BYTES) return null;
    const bytes = new Uint8Array(ab);
    const detectedType = ALLOWED_MIME.has(contentType) ? contentType : sniffImageMime(bytes);
    if (!detectedType) return null;
    return { bytes, contentType: detectedType };
  } catch {
    return null;
  }
}

function sniffImageMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

export async function saveMediaBytesToDb(
  db: D1Database,
  bytes: Uint8Array,
  contentType: string,
  mediaBucket?: R2Bucket,
): Promise<string | null> {
  if (!ALLOWED_MIME.has(contentType)) return null;
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_STORED_MEDIA_BYTES) return null;

  if (mediaBucket) {
    const id = `r2_${generateSecureToken(12)}`;
    await mediaBucket.put(id, bytes, {
      httpMetadata: { contentType },
      customMetadata: {
        byteSize: String(bytes.byteLength),
        createdAt: String(Date.now()),
      },
    });
    return `/api/media/${id}`;
  }

  const id = `m_${generateSecureToken(12)}`;
  const dataBase64 = bytesToBase64(bytes);
  await db
    .prepare(
      "INSERT INTO media_assets (id, content_type, data_base64, byte_size, created_at) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(id, contentType, dataBase64, bytes.byteLength, Date.now())
    .run();
  return `/api/media/${id}`;
}

function bytesToStream(bytes: Uint8Array<ArrayBuffer>): ReadableStream<Uint8Array> {
  return new Blob([bytes]).stream() as ReadableStream<Uint8Array>;
}

async function resolveBrandLogoBytes(
  env: Env,
  customLogoUrl: string,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const trimmed = (customLogoUrl || "").trim();
  if (trimmed.startsWith("/api/media/")) {
    const id = trimmed.slice("/api/media/".length);
    if (/^[a-zA-Z0-9_-]{8,64}$/.test(id)) {
      if (env.MEDIA_BUCKET) {
        try {
          const obj = await env.MEDIA_BUCKET.get(id);
          const r2Type = obj?.httpMetadata?.contentType || "";
          if (obj && ALLOWED_MIME.has(r2Type)) {
            const ab = await obj.arrayBuffer();
            if (ab.byteLength > 0) return new Uint8Array(ab);
          }
        } catch {
          // fall through to D1 fallback
        }
      }
      const row = await env.DB.prepare(
        "SELECT content_type, data_base64 FROM media_assets WHERE id = ?",
      )
        .bind(id)
        .first<{ content_type: string; data_base64: string }>();
      if (row && ALLOWED_MIME.has(row.content_type) && row.data_base64) {
        try {
          return base64ToBytes(row.data_base64);
        } catch {
          // fall through to default watermark
        }
      }
    }
  } else if (trimmed.startsWith("https://")) {
    const fetched = await fetchImageBytes(trimmed);
    if (fetched) return fetched.bytes;
  }

  try {
    const assetRes = await env.ASSETS.fetch(new Request("https://local.assets/brand-watermark.png"));
    if (assetRes.ok) {
      const ab = await assetRes.arrayBuffer();
      if (ab.byteLength > 0) return new Uint8Array(ab);
    }
  } catch {
    // ignore asset miss in unit tests without static bundle
  }
  return null;
}

export async function processAndWatermarkImage(opts: {
  env: Env;
  baseBytes: Uint8Array<ArrayBuffer>;
  baseContentType: string;
  customLogoUrl: string;
  applyLogo: boolean;
  logoPosition: LogoPosition;
  logoOpacity: number;
  logoScale: number;
  alreadyWatermarked?: boolean;
}): Promise<{
  imageUrl: string;
  watermarked: boolean;
  contentType: string;
  dataUrlForAi: string | null;
}> {
  const { env, baseBytes, baseContentType } = opts;

  let workingBytes = baseBytes;
  let workingType = baseContentType;
  let watermarked = Boolean(opts.alreadyWatermarked);

  const safeOpacity = Math.min(1, Math.max(0.2, Number(opts.logoOpacity) || 0.9));
  const safeScale = Math.min(0.5, Math.max(0.1, Number(opts.logoScale) || 0.24));
  const pos: LogoPosition = VALID_LOGO_POSITIONS.has(opts.logoPosition)
    ? opts.logoPosition
    : "bottom-right";

  if (!opts.alreadyWatermarked && env.IMAGES) {
    try {
      const baseInfo = await env.IMAGES.info(bytesToStream(baseBytes));
      const baseW = "width" in baseInfo && baseInfo.width ? baseInfo.width : 1000;
      const baseH = "height" in baseInfo && baseInfo.height ? baseInfo.height : 1000;
      const targetBaseW = Math.min(baseW, 1920);
      const targetBaseH = Math.max(1, Math.round(baseH * (targetBaseW / baseW)));

      let pipeline = env.IMAGES.input(bytesToStream(baseBytes)).transform({
        width: 1920,
        fit: "scale-down",
      });

      if (opts.applyLogo) {
        const logoBytes = await resolveBrandLogoBytes(env, opts.customLogoUrl);
        if (logoBytes) {
          const logoInfo = await env.IMAGES.info(bytesToStream(logoBytes));
          const origLogoW = "width" in logoInfo && logoInfo.width ? logoInfo.width : 454;
          const origLogoH = "height" in logoInfo && logoInfo.height ? logoInfo.height : 116;
          const logoW = Math.max(96, Math.min(targetBaseW - 16, Math.round(targetBaseW * safeScale)));
          const logoH = Math.max(24, Math.round(logoW * (origLogoH / origLogoW)));
          const margin = Math.max(14, Math.round(targetBaseW * 0.025));

          let drawOpts: ImageDrawOptions;
          if (pos === "bottom-left") {
            drawOpts = { bottom: margin, left: margin, opacity: safeOpacity };
          } else if (pos === "top-right") {
            drawOpts = { top: margin, right: margin, opacity: safeOpacity };
          } else if (pos === "top-left") {
            drawOpts = { top: margin, left: margin, opacity: safeOpacity };
          } else if (pos === "center") {
            drawOpts = {
              top: Math.max(0, Math.round((targetBaseH - logoH) / 2)),
              left: Math.max(0, Math.round((targetBaseW - logoW) / 2)),
              opacity: safeOpacity,
            };
          } else if (pos === "watermark-tile") {
            drawOpts = { repeat: true, opacity: Math.min(safeOpacity, 0.35) };
          } else {
            drawOpts = { bottom: margin, right: margin, opacity: safeOpacity };
          }

          pipeline = pipeline.draw(
            env.IMAGES.input(bytesToStream(logoBytes)).transform({
              width: logoW,
              fit: "scale-down",
            }),
            drawOpts,
          );
          watermarked = true;
        }
      }

      const out = await pipeline.output({ format: "image/webp", quality: 90 });
      const outAb = await new Response(out.image()).arrayBuffer();
      if (outAb.byteLength > 0 && outAb.byteLength <= MAX_STORED_MEDIA_BYTES) {
        workingBytes = new Uint8Array(outAb);
        workingType = out.contentType() || "image/webp";
      } else if (outAb.byteLength > MAX_STORED_MEDIA_BYTES) {
        // Stepped Full HD fallback to preserve maximum sharpness inside D1 720 KB binary cap
        const fallbackSteps: Array<{ width: number; quality: number }> = [
          { width: 1920, quality: 82 },
          { width: 1600, quality: 82 },
          { width: 1280, quality: 80 },
          { width: 1080, quality: 78 },
        ];
        for (const step of fallbackSteps) {
          const outStep = await env.IMAGES.input(bytesToStream(new Uint8Array(outAb)))
            .transform({ width: step.width, fit: "scale-down" })
            .output({ format: "image/webp", quality: step.quality });
          const stepAb = await new Response(outStep.image()).arrayBuffer();
          if (stepAb.byteLength > 0 && stepAb.byteLength <= MAX_STORED_MEDIA_BYTES) {
            workingBytes = new Uint8Array(stepAb);
            workingType = "image/webp";
            break;
          }
        }
      }
    } catch (err) {
      watermarked = Boolean(opts.alreadyWatermarked);
      console.warn(
        JSON.stringify({
          event: "images_binding_fallback",
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }

  let storedUrl = "";
  if (workingBytes.byteLength <= MAX_STORED_MEDIA_BYTES) {
    storedUrl =
      (await saveMediaBytesToDb(env.DB, workingBytes, workingType, env.MEDIA_BUCKET)) || "";
  }

  // Always prepare a compact AI data URL (baseBytes if <= 1.2MB so AI reads original unwatermarked image!)
  const aiSource = baseBytes.byteLength <= 1_200_000 ? baseBytes : workingBytes;
  const aiType = baseBytes.byteLength <= 1_200_000 ? baseContentType : workingType;
  const dataUrlForAi =
    aiSource.byteLength <= 1_200_000 ? `data:${aiType};base64,${bytesToBase64(aiSource)}` : null;

  return {
    imageUrl: storedUrl,
    watermarked,
    contentType: workingType,
    dataUrlForAi,
  };
}
