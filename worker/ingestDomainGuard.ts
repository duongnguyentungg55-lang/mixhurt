/**
 * Ingest Domain & URL Guard for Mix Hurt Wolka.
 *
 * Blocks any of the 16 supplier domains (including subdomains, NFKC/fullwidth
 * homoglyphs, and up to 2x URL-encoded variants) from entering D1/KV via
 * POST /api/admin/scraper/ingest, strips raw URL metadata keys down to a
 * SHA-256 `source_url_hash`, and enforces an image-host allowlist.
 *
 * Violations intentionally contain ONLY `{ path, reason }` and never echo raw
 * URLs or blocked domain strings.
 */

export const BLOCKED_SUPPLIER_DOMAINS = [
  "hurtowniawolka.com",
  "wolka-centrum.eu",
  "wolkacentrum.eu",
  "wolka24.com",
  "wolkahurt.pl",
  "wolkahurtownia.pl",
  "wukonghurtownia.pl",
  "media.wukonghurtownia.pl",
  "ehurtwolka.pl",
  "centrumhurt.pl",
  "gdonline.pl",
  "e24wolka.eu",
  "asg3hurt.com",
  "ikonka.eu",
  "hurtowniazabawek.pl",
  "hurtowniaprzemyslowa.pl",
] as const;

/** Metadata keys that may carry raw supplier URLs and must be stripped. */
export const URL_METADATA_KEYS = new Set([
  "source_url",
  "sourceurl",
  "origin_url",
  "originurl",
  "supplier_url",
  "supplierurl",
  "page_url",
  "pageurl",
  "product_url",
  "producturl",
  "detail_url",
  "detailurl",
  "canonical_url",
  "canonicalurl",
  "href",
  "referer",
  "referrer",
]);

/** First-party hosts allowed for absolute image URLs. */
const ALLOWED_IMAGE_EXACT_HOSTS = new Set([
  "mixhurtwolka.shop",
  "www.mixhurtwolka.shop",
  "cdn.mixhurtwolka.shop",
  "media.mixhurtwolka.shop",
  "images.mixhurtwolka.shop",
]);

const ALLOWED_IMAGE_HOST_SUFFIXES = [
  ".r2.dev",
  ".r2.cloudflarestorage.com",
  ".mixhurtwolka.shop",
];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const BLOCKED_DOMAIN_RE = new RegExp(
  `(^|[^a-z0-9-])(?:[a-z0-9-]+\\.)*(?:${BLOCKED_SUPPLIER_DOMAINS.map(escapeRegex).join("|")})(?=$|[^a-z0-9-])`,
  "i",
);

export interface IngestViolation {
  path: string;
  reason: string;
}

export interface IngestGuardResult<T = Record<string, unknown>> {
  ok: boolean;
  sanitized: T;
  violations: IngestViolation[];
}

/**
 * Normalize text with NFKC and decodeURIComponent up to 2 rounds so obfuscated
 * or double-encoded supplier domains are caught reliably.
 */
export function normalizeForDomainScan(raw: string): string {
  let current = raw.normalize("NFKC");
  for (let round = 0; round < 2; round++) {
    try {
      const decoded = decodeURIComponent(current);
      if (decoded === current) break;
      current = decoded.normalize("NFKC");
    } catch {
      // Malformed percent-encoding: keep previous string and continue scanning.
      break;
    }
  }
  return current.toLowerCase();
}

/** Return true if text references any of the 16 blocked domains or subdomains. */
export function hasBlockedSupplierDomain(raw: string): boolean {
  if (!raw) return false;
  const normalized = normalizeForDomainScan(raw);
  return BLOCKED_DOMAIN_RE.test(normalized);
}

/** Check whether an image URL is on our own origin or allowlisted R2 hosts. */
export function isAllowedImageUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (hasBlockedSupplierDomain(trimmed)) return false;

  const normalized = normalizeForDomainScan(trimmed);
  // Allow single-leading-slash relative paths on our own origin (reject protocol-relative //host).
  if (normalized.startsWith("/") && !normalized.startsWith("//")) {
    return true;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed.normalize("NFKC"));
  } catch {
    return false;
  }

  if (parsed.protocol !== "https:") return false;
  const host = parsed.hostname.toLowerCase();
  if (hasBlockedSupplierDomain(host)) return false;
  if (ALLOWED_IMAGE_EXACT_HOSTS.has(host)) return true;
  return ALLOWED_IMAGE_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

/** Compute lowercase SHA-256 hex digest using Web Crypto (Workers & Node 22). */
export async function sha256Hex(value: string): Promise<string> {
  const encoded = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function sanitizeValue(
  value: unknown,
  path: string,
  violations: IngestViolation[],
  options: { checkImages?: boolean; isImageField?: boolean } = {},
): Promise<unknown> {
  if (typeof value === "string") {
    if (options.isImageField) {
      if (hasBlockedSupplierDomain(value)) {
        violations.push({ path, reason: "BLOCKED_SUPPLIER_DOMAIN" });
      } else if (value.trim() && !isAllowedImageUrl(value)) {
        violations.push({ path, reason: "IMAGE_URL_NOT_ALLOWLISTED" });
      }
      return value;
    }
    if (hasBlockedSupplierDomain(value)) {
      violations.push({ path, reason: "BLOCKED_SUPPLIER_DOMAIN" });
    }
    return value;
  }

  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (let i = 0; i < value.length; i++) {
      out.push(
        await sanitizeValue(value[i], `${path}[${i}]`, violations, {
          checkImages: options.checkImages,
          isImageField: options.isImageField,
        }),
      );
    }
    return out;
  }

  if (!isPlainObject(value)) {
    return value;
  }

  const out: Record<string, unknown> = {};
  let pendingHash: string | null =
    typeof value.source_url_hash === "string" && SHA256_HEX_RE.test(value.source_url_hash.trim())
      ? value.source_url_hash.trim().toLowerCase()
      : null;

  for (const [key, rawChild] of Object.entries(value)) {
    const lowerKey = key.toLowerCase();
    const childPath = path ? `${path}.${key}` : key;

    // Strip raw URL metadata keys; keep only SHA-256 hash for `source_url` / `sourceUrl`.
    if (URL_METADATA_KEYS.has(lowerKey)) {
      if ((lowerKey === "source_url" || lowerKey === "sourceurl") && typeof rawChild === "string" && rawChild.trim() && !pendingHash) {
        pendingHash = await sha256Hex(rawChild.trim());
      }
      continue;
    }

    if (lowerKey === "source_url_hash") {
      if (typeof rawChild === "string" && SHA256_HEX_RE.test(rawChild.trim())) {
        out.source_url_hash = rawChild.trim().toLowerCase();
      } else if (typeof rawChild === "string" && hasBlockedSupplierDomain(rawChild)) {
        violations.push({ path: childPath, reason: "BLOCKED_SUPPLIER_DOMAIN" });
      }
      continue;
    }

    const isImgKey =
      Boolean(options.checkImages) &&
      (lowerKey === "image_url" ||
        lowerKey === "imageurl" ||
        lowerKey === "image_urls" ||
        lowerKey === "imageurls" ||
        lowerKey === "images");

    out[key] = await sanitizeValue(rawChild, childPath, violations, {
      checkImages: options.checkImages,
      isImageField: isImgKey,
    });
  }

  if (pendingHash && !out.source_url_hash) {
    out.source_url_hash = pendingHash;
  }

  return out;
}

/**
 * Sanitize and validate an incoming POST /api/admin/scraper/ingest payload.
 *
 * - Strips URL metadata keys from every item and replaces `source_url` with
 *   SHA-256 `source_url_hash`.
 * - Rejects any blocked supplier domain/URL in item fields (including nested
 *   objects, subdomains, NFKC variants, and double-encoded URLs).
 * - Rejects any `image_url` / `image_urls` outside the R2 / first-party allowlist.
 * - Top-level `sourceDomain` / `sourceCode` / `sourceName` are preserved as
 *   internal supplier lookup keys (never written to `products`).
 */
export async function sanitizeAndValidateIngestPayload<T extends Record<string, unknown>>(
  payload: T,
): Promise<IngestGuardResult<T>> {
  const violations: IngestViolation[] = [];
  const rawItems = Array.isArray(payload.items) ? payload.items : [];
  const sanitizedItems: unknown[] = [];

  for (let i = 0; i < rawItems.length; i++) {
    sanitizedItems.push(
      await sanitizeValue(rawItems[i], `items[${i}]`, violations, {
        checkImages: true,
      }),
    );
  }

  const sanitized = {
    ...payload,
    items: sanitizedItems,
  } as T;

  return {
    ok: violations.length === 0,
    sanitized,
    violations,
  };
}
