/**
 * iOS Warehouse Companion — ReBAC 2-Key Auth, Direct Apple APNs ES256 (.p8) Signer,
 * Zero-PII / Anti-Leak Push Sanitizer, and Transactional Push Outbox Flusher.
 *
 * Pure Web Standards (crypto.subtle + fetch) — zero external npm dependencies.
 * Compliant with Mix Hurt Wolka v6.1 Zero-VPS (No-Telegram, No-Viber, Tax-Isolated).
 */

import { BLOCKED_SUPPLIER_DOMAINS, normalizeForDomainScan } from "./ingestDomainGuard";

export type IosRole = "picker" | "admin";
export type PushTargetRole = "picker" | "admin" | "all";
export type ApnsEnvMode = "sandbox" | "production";
export type ApnsInterruptionLevel = "passive" | "active" | "time-sensitive";

export const IOS_ALLOWED_TOPICS = [
  "NEW_B2B_ORDER",
  "PICK_ROUTE_READY",
  "STALL_OUT_OF_STOCK",
  "CHAT_HANDOVER_VIP",
  "CIPHER_OR_SCRAPER_WARN",
] as const;

export type IosPushTopic = (typeof IOS_ALLOWED_TOPICS)[number];

export const IOS_ALLOWED_TOPICS_SET = new Set<string>(IOS_ALLOWED_TOPICS);

/** Topics restricted exclusively to admin devices; stripped when a picker registers. */
export const ADMIN_ONLY_TOPICS = new Set<string>([
  "CHAT_HANDOVER_VIP",
  "CIPHER_OR_SCRAPER_WARN",
  "STALL_OUT_OF_STOCK",
]);

export const DEFAULT_PICKER_TOPICS: readonly IosPushTopic[] = [
  "NEW_B2B_ORDER",
  "PICK_ROUTE_READY",
];

export const APNS_JWT_KV_KEY = "apns:provider_jwt:v1";
export const APNS_JWT_KV_TTL_SECONDS = 3000; // 50 minutes (Apple limit: 60 min)
export const APNS_JWT_LIFETIME_SECONDS = 3600;
export const APNS_JWT_MIN_REMAINING_SECONDS = 300; // Reuse while > 5 min remain
export const APNS_MAX_PAYLOAD_BYTES = 4096;
export const APNS_MAX_COLLAPSE_ID_BYTES = 64;
export const APNS_MAX_ATTEMPTS = 5;
export const APNS_RETRY_BACKOFF_MINUTES = [3, 6, 12, 24, 30] as const;
export const MIN_IOS_API_KEY_LENGTH = 24;

export interface IosApnsEnv {
  DB: D1Database;
  CHAT_KV?: KVNamespace;
  IOS_ADMIN_API_KEY?: string;
  IOS_PICKER_API_KEY?: string;
  MCP_READ_API_KEY?: string;
  BOT_API_TOKEN?: string;
  APNS_AUTH_KEY_P8?: string;
  APNS_KEY_ID?: string;
  APNS_TEAM_ID?: string;
  APNS_BUNDLE_ID?: string;
}

export interface IosAuthSuccess {
  ok: true;
  role: IosRole;
}

export interface IosAuthFailure {
  ok: false;
  status: 401;
  error: string;
}

export type IosAuthResult = IosAuthSuccess | IosAuthFailure;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * Constant-time SHA-256 comparison using Cloudflare Workers' `crypto.subtle.timingSafeEqual`
 * with a constant-time XOR accumulator fallback for Node 22 unit tests.
 */
export async function timingSafeStringEqual(a: string, b: string): Promise<boolean> {
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", textEncoder.encode(a)),
    crypto.subtle.digest("SHA-256", textEncoder.encode(b)),
  ]);
  const subtle = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (x: ArrayBuffer | ArrayBufferView, y: ArrayBuffer | ArrayBufferView) => boolean;
  };
  if (typeof subtle.timingSafeEqual === "function") {
    return subtle.timingSafeEqual(hashA, hashB);
  }
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  if (bytesA.length !== bytesB.length) return false;
  let diff = 0;
  for (let i = 0; i < bytesA.length; i += 1) {
    diff |= bytesA[i]! ^ bytesB[i]!;
  }
  return diff === 0;
}

/**
 * ReBAC 2-key authentication for `/api/ios/v1/*`.
 * - Rejects empty keys or keys shorter than 24 characters immediately.
 * - Always iterates through both IOS_ADMIN_API_KEY and IOS_PICKER_API_KEY (plus MCP_READ_API_KEY deny check)
 *   to prevent timing leaks across key slots.
 * - Never grants access to MCP_READ_API_KEY.
 */
export async function authenticateIosRequest(
  request: Request,
  env: Pick<IosApnsEnv, "IOS_ADMIN_API_KEY" | "IOS_PICKER_API_KEY" | "MCP_READ_API_KEY">,
): Promise<IosAuthResult> {
  const provided = (request.headers.get("X-API-Key") ?? "").trim();
  if (!provided || provided.length < MIN_IOS_API_KEY_LENGTH) {
    return { ok: false, status: 401, error: "INVALID_OR_MISSING_API_KEY" };
  }

  const adminKey = String(env.IOS_ADMIN_API_KEY ?? "").trim();
  const pickerKey = String(env.IOS_PICKER_API_KEY ?? "").trim();
  const mcpKey = String(env.MCP_READ_API_KEY ?? "").trim();

  const slots: Array<{ role: IosRole; secret: string; configured: boolean }> = [
    { role: "admin", secret: adminKey || "__unconfigured_admin_slot_placeholder__", configured: adminKey.length >= MIN_IOS_API_KEY_LENGTH },
    { role: "picker", secret: pickerKey || "__unconfigured_picker_slot_placeholder__", configured: pickerKey.length >= MIN_IOS_API_KEY_LENGTH },
  ];

  let matchedRole: IosRole | null = null;
  for (const slot of slots) {
    const eq = await timingSafeStringEqual(provided, slot.secret);
    if (eq && slot.configured && matchedRole === null) {
      matchedRole = slot.role;
    }
  }

  // Explicit defense-in-depth: MCP_READ_API_KEY must never access /api/ios/v1/* even if misconfigured.
  const mcpMatches = await timingSafeStringEqual(
    provided,
    mcpKey || "__unconfigured_mcp_slot_placeholder__",
  );
  if (mcpKey.length > 0 && mcpMatches) {
    return { ok: false, status: 401, error: "MCP_KEY_NOT_ALLOWED" };
  }

  if (!matchedRole) {
    return { ok: false, status: 401, error: "UNAUTHORIZED" };
  }

  return { ok: true, role: matchedRole };
}

/**
 * Timing-safe authentication for internal bots (e.g. mixhurt-ai-chatbot-worker)
 * using BOT_API_TOKEN via X-API-Key, X-Bot-Token, or Authorization: Bearer.
 */
export async function authenticateInternalBot(
  request: Request,
  env: Pick<IosApnsEnv, "BOT_API_TOKEN">,
): Promise<boolean> {
  const expected = String(env.BOT_API_TOKEN ?? "").trim();
  if (!expected) return false;

  const authHeader = (request.headers.get("Authorization") ?? "").trim();
  const bearer = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : "";
  const provided =
    (request.headers.get("X-Bot-Token") ?? "").trim() ||
    (request.headers.get("X-API-Key") ?? "").trim() ||
    bearer;

  if (!provided) return false;
  return timingSafeStringEqual(provided, expected);
}

// ============================================================================
// Apple APNs ES256 (.p8) Provider JWT Signer + 2-Tier Cache (Isolate RAM + KV)
// ============================================================================

interface CachedApnsJwt {
  token: string;
  iat: number;
  kid: string;
  iss: string;
}

let isolateJwtCache: CachedApnsJwt | null = null;

export function resetApnsJwtCache(): void {
  isolateJwtCache = null;
}

export async function invalidateApnsJwtCache(env: Pick<IosApnsEnv, "CHAT_KV">): Promise<void> {
  isolateJwtCache = null;
  if (env.CHAT_KV) {
    try {
      await env.CHAT_KV.delete(APNS_JWT_KV_KEY);
    } catch {
      // Best-effort KV eviction
    }
  }
}

export function isApnsConfigured(
  env: Pick<IosApnsEnv, "APNS_AUTH_KEY_P8" | "APNS_KEY_ID" | "APNS_TEAM_ID" | "APNS_BUNDLE_ID">,
): boolean {
  return Boolean(
    String(env.APNS_AUTH_KEY_P8 ?? "").trim() &&
    String(env.APNS_KEY_ID ?? "").trim() &&
    String(env.APNS_TEAM_ID ?? "").trim() &&
    String(env.APNS_BUNDLE_ID ?? "").trim(),
  );
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function stringToBase64Url(input: string): string {
  return bytesToBase64Url(textEncoder.encode(input));
}

function base64UrlToString(b64url: string): string {
  const padded = b64url.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (b64url.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return textDecoder.decode(bytes);
}

/**
 * Normalizes a PKCS#8 PEM string (handles literal `\n` escapes from Cloudflare Secrets
 * as well as multiline PEM) and decodes it to an ArrayBuffer suitable for `importKey('pkcs8')`.
 */
export function pemToPkcs8Buffer(rawPem: string): ArrayBuffer {
  const normalized = String(rawPem ?? "")
    .replace(/\\r\\n/g, "\n")
    .replace(/\\n/g, "\n")
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");

  if (!normalized || normalized.length < 32) {
    throw new Error("INVALID_APNS_P8_PEM");
  }

  const binary = atob(normalized);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return buffer;
}

function parseCachedJwt(token: string): CachedApnsJwt | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(base64UrlToString(parts[0]!)) as { alg?: string; kid?: string };
    const payload = JSON.parse(base64UrlToString(parts[1]!)) as { iss?: string; iat?: number };
    if (
      header.alg !== "ES256" ||
      typeof header.kid !== "string" ||
      typeof payload.iss !== "string" ||
      typeof payload.iat !== "number" ||
      !Number.isFinite(payload.iat)
    ) {
      return null;
    }
    return { token, iat: payload.iat, kid: header.kid, iss: payload.iss };
  } catch {
    return null;
  }
}

function isCachedJwtFresh(entry: CachedApnsJwt, kid: string, iss: string, nowSec: number): boolean {
  if (entry.kid !== kid || entry.iss !== iss) return false;
  if (entry.iat > nowSec + 60) return false;
  const remaining = entry.iat + APNS_JWT_LIFETIME_SECONDS - nowSec;
  return remaining > APNS_JWT_MIN_REMAINING_SECONDS;
}

/**
 * Returns a valid Apple APNs ES256 Provider Token JWT, backed by a 2-tier cache
 * (Worker isolate RAM + CHAT_KV for 50 min) to avoid Apple 429 TooManyProviderTokenUpdates.
 */
export async function getOrSignApnsJwt(
  env: Pick<IosApnsEnv, "APNS_AUTH_KEY_P8" | "APNS_KEY_ID" | "APNS_TEAM_ID" | "CHAT_KV">,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<string> {
  const p8 = String(env.APNS_AUTH_KEY_P8 ?? "").trim();
  const kid = String(env.APNS_KEY_ID ?? "").trim();
  const iss = String(env.APNS_TEAM_ID ?? "").trim();

  if (!p8 || !kid || !iss) {
    throw new Error("APNS_CREDENTIALS_INCOMPLETE");
  }

  // Tier 1: Isolate RAM cache
  if (isolateJwtCache && isCachedJwtFresh(isolateJwtCache, kid, iss, nowSec)) {
    return isolateJwtCache.token;
  }

  // Tier 2: Cloudflare KV cache (CHAT_KV)
  if (env.CHAT_KV) {
    try {
      const fromKv = await env.CHAT_KV.get(APNS_JWT_KV_KEY);
      if (fromKv) {
        const parsed = parseCachedJwt(fromKv.trim());
        if (parsed && isCachedJwtFresh(parsed, kid, iss, nowSec)) {
          isolateJwtCache = parsed;
          return parsed.token;
        }
      }
    } catch {
      // Fall through to re-sign if KV read fails
    }
  }

  // Fresh ES256 signing via WebCrypto PKCS#8 P-256
  const derBuffer = pemToPkcs8Buffer(p8);
  const privateKey = await crypto.subtle.importKey(
    "pkcs8",
    derBuffer,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );

  const headerB64 = stringToBase64Url(JSON.stringify({ alg: "ES256", kid }));
  const payloadB64 = stringToBase64Url(JSON.stringify({ iss, iat: nowSec }));
  const signingInput = `${headerB64}.${payloadB64}`;

  const signatureBuffer = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    privateKey,
    textEncoder.encode(signingInput),
  );

  const sigBytes = new Uint8Array(signatureBuffer);
  if (sigBytes.byteLength !== 64) {
    throw new Error(`UNEXPECTED_ES256_SIGNATURE_LENGTH_${sigBytes.byteLength}`);
  }

  const token = `${signingInput}.${bytesToBase64Url(sigBytes)}`;
  isolateJwtCache = { token, iat: nowSec, kid, iss };

  if (env.CHAT_KV) {
    try {
      await env.CHAT_KV.put(APNS_JWT_KV_KEY, token, {
        expirationTtl: APNS_JWT_KV_TTL_SECONDS,
      });
    } catch {
      // Best-effort KV write
    }
  }

  return token;
}

// ============================================================================
// Zero-PII & Anti-Leak Push Text Sanitizer
// ============================================================================

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const BLOCKED_DOMAIN_GLOBAL_RE = new RegExp(
  `(?:https?:\\/\\/[^\\s]*)?(?:[a-z0-9-]+\\.)*(?:${BLOCKED_SUPPLIER_DOMAINS.map(escapeRegex).join("|")})(?:\\/[^\\s]*)?`,
  "gi",
);

const URL_RE = /https?:\/\/[^\s]+/gi;
const WWW_RE = /\bwww\.[^\s]+/gi;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// Matches international phones (+48 880 659 992), 9-12 consecutive digits, and 11-digit PESEL
// while preserving alphanumeric order codes such as MHW-20261229-59A07A.
const PHONE_OR_PESEL_RE = /(?<![A-Za-z0-9-])(?:\+|00)?\d(?:[\s.-]?\d){8,14}(?![A-Za-z0-9])/g;
const FORBIDDEN_INTERNAL_OR_TAX_RE =
  /\b(?:supplier_unit_netto|ksef_ref|ksef|wdt_pending_proof|wdt|zaw-fa|nip|regon|krs|pesel)\b/gi;

export function truncateUtf8(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  const encoded = textEncoder.encode(text);
  if (encoded.byteLength <= maxBytes) return text;
  let end = maxBytes;
  // Walk back past UTF-8 continuation bytes (10xxxxxx) so we never cut mid-codepoint.
  while (end > 0 && (encoded[end]! & 0xc0) === 0x80) {
    end -= 1;
  }
  return textDecoder.decode(encoded.subarray(0, end)).trimEnd();
}

/**
 * Strips all 16 blacklisted supplier domains (including encoded/NFKC variants),
 * URLs, emails, phone numbers, 9-12 digit IDs/PESEL, internal cost keys, and tax tokens.
 */
export function sanitizePushText(raw: string, maxBytes = 240): string {
  const input = String(raw ?? "");
  if (!input.trim()) return "";

  // Decode up to 2x percent-encoded strings when a blocked domain is hidden inside
  let cleaned = input.normalize("NFKC");
  const decodedProbe = normalizeForDomainScan(cleaned);
  if (BLOCKED_DOMAIN_GLOBAL_RE.test(decodedProbe)) {
    BLOCKED_DOMAIN_GLOBAL_RE.lastIndex = 0;
    // Also strip percent-encoded URL tokens containing blocked domains
    cleaned = cleaned.replace(/[^\s]*%[0-9a-fA-F]{2}[^\s]*/g, (token) => {
      const probed = normalizeForDomainScan(token);
      BLOCKED_DOMAIN_GLOBAL_RE.lastIndex = 0;
      return BLOCKED_DOMAIN_GLOBAL_RE.test(probed) ? "" : token;
    });
  }
  BLOCKED_DOMAIN_GLOBAL_RE.lastIndex = 0;

  cleaned = cleaned
    .replace(URL_RE, "")
    .replace(WWW_RE, "")
    .replace(BLOCKED_DOMAIN_GLOBAL_RE, "")
    .replace(EMAIL_RE, "")
    .replace(PHONE_OR_PESEL_RE, "")
    .replace(FORBIDDEN_INTERNAL_OR_TAX_RE, "")
    .replace(/\s+/g, " ")
    .trim();

  return truncateUtf8(cleaned, maxBytes);
}

export interface PushOutboxJob {
  id: number;
  dedup_key: string | null;
  event_type: string;
  target_role: PushTargetRole;
  collapse_id: string;
  interruption_level: ApnsInterruptionLevel;
  title_text: string;
  body_safe: string;
  deep_link: string;
  status: "pending" | "sent" | "failed";
  attempts: number;
  next_retry_at: string;
  last_error: string | null;
  created_at: string;
}

export interface EnqueuePushInput {
  dedupKey: string;
  eventType: IosPushTopic | string;
  targetRole: PushTargetRole;
  collapseId: string;
  interruptionLevel?: ApnsInterruptionLevel;
  titleText: string;
  bodySafe: string;
  deepLink: string;
  nowIso?: string;
}

function sanitizeDeepLink(raw: string): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "mixhurt://warehouse";
  if (/^mixhurt:\/\/[a-zA-Z0-9/_-]{1,120}$/.test(trimmed)) {
    return trimmed;
  }
  return "mixhurt://warehouse";
}

/**
 * Builds a prepared D1 statement to insert a sanitized push event into `push_outbox`.
 * Suitable for atomic inclusion inside `env.DB.batch([...])`.
 */
export function buildEnqueuePushStatement(
  db: D1Database,
  input: EnqueuePushInput,
): D1PreparedStatement {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const safeTitle = sanitizePushText(input.titleText, 120) || "Mix Hurt Wolka";
  const safeBody = sanitizePushText(input.bodySafe, 260) || "Nowe zdarzenie magazynowe.";
  const safeCollapse = truncateUtf8(
    String(input.collapseId || input.eventType || "mhw").replace(/[^a-zA-Z0-9._:-]/g, "-"),
    APNS_MAX_COLLAPSE_ID_BYTES,
  );
  const level: ApnsInterruptionLevel =
    input.interruptionLevel === "passive" ||
    input.interruptionLevel === "active" ||
    input.interruptionLevel === "time-sensitive"
      ? input.interruptionLevel
      : "active";
  const targetRole: PushTargetRole =
    input.targetRole === "picker" || input.targetRole === "admin" || input.targetRole === "all"
      ? input.targetRole
      : "admin";
  const safeLink = sanitizeDeepLink(input.deepLink);
  const safeEvent = String(input.eventType || "NEW_B2B_ORDER").trim().slice(0, 64);
  const safeDedup = String(input.dedupKey || `${safeEvent}:${nowIso}`).trim().slice(0, 180);

  return db
    .prepare(
      `INSERT OR IGNORE INTO push_outbox (
        dedup_key, event_type, target_role, collapse_id, interruption_level,
        title_text, body_safe, deep_link, status, attempts, next_retry_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?)`,
    )
    .bind(
      safeDedup,
      safeEvent,
      targetRole,
      safeCollapse,
      level,
      safeTitle,
      safeBody,
      safeLink,
      nowIso,
      nowIso,
    );
}

export async function enqueuePushEvent(
  db: D1Database,
  input: EnqueuePushInput,
): Promise<{ enqueued: boolean }> {
  const res = await buildEnqueuePushStatement(db, input).run();
  return { enqueued: (res.meta?.changes ?? 0) > 0 };
}

/**
 * Constructs an Apple APNs JSON alert payload guaranteed to be strictly < 4096 bytes
 * and free of PII, supplier domains, internal costs, and tax identifiers.
 */
export function buildApnsAlertPayload(job: Pick<
  PushOutboxJob,
  "event_type" | "interruption_level" | "title_text" | "body_safe" | "deep_link"
>): string {
  const title = sanitizePushText(job.title_text, 120) || "Mix Hurt Wolka";
  let body = sanitizePushText(job.body_safe, 260) || "Aktualizacja magazynu.";
  const deepLink = sanitizeDeepLink(job.deep_link);
  const level: ApnsInterruptionLevel =
    job.interruption_level === "passive" ||
    job.interruption_level === "active" ||
    job.interruption_level === "time-sensitive"
      ? job.interruption_level
      : "active";

  const makePayload = (b: string) =>
    JSON.stringify({
      aps: {
        alert: { title, body: b },
        ...(level === "passive" ? {} : { sound: "default" }),
        "interruption-level": level,
      },
      event_type: String(job.event_type || "").slice(0, 64),
      deep_link: deepLink,
    });

  let serialized = makePayload(body);
  // Hard invariant: APNs payload must always be < 4096 bytes
  if (textEncoder.encode(serialized).byteLength >= APNS_MAX_PAYLOAD_BYTES) {
    const overhead = textEncoder.encode(makePayload("")).byteLength;
    const budget = Math.max(0, APNS_MAX_PAYLOAD_BYTES - overhead - 16);
    body = truncateUtf8(body, budget);
    serialized = makePayload(body);
  }
  return serialized;
}

// ============================================================================
// Direct Apple APNs HTTP/2 Outbox Flusher & Cleanup
// ============================================================================

interface IosDeviceRow {
  device_id: string;
  role_scope: IosRole;
  apns_token: string;
  apns_env: ApnsEnvMode;
  subscribed_topics: string;
}

const DEAD_TOKEN_REASONS = new Set([
  "BadDeviceToken",
  "Unregistered",
  "DeviceTokenNotForTopic",
]);

const PROVIDER_TOKEN_REASONS = new Set([
  "ExpiredProviderToken",
  "InvalidProviderToken",
]);

function parseDeviceTopics(raw: string): Set<string> {
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((v): v is string => typeof v === "string"));
    }
  } catch {
    // fallback empty
  }
  return new Set();
}

export function deviceMatchesPushJob(
  device: Pick<IosDeviceRow, "role_scope" | "subscribed_topics">,
  job: Pick<PushOutboxJob, "target_role" | "event_type">,
): boolean {
  // Strict ReBAC enforcement: admin-only notifications NEVER go to picker devices.
  if (job.target_role === "admin" && device.role_scope !== "admin") {
    return false;
  }
  // 'picker' targets both picker and admin; 'all' targets both picker and admin.
  if (
    job.target_role !== "admin" &&
    job.target_role !== "picker" &&
    job.target_role !== "all"
  ) {
    return false;
  }
  const topics = parseDeviceTopics(device.subscribed_topics);
  return topics.has(job.event_type);
}

export interface FlushPushResult {
  ok: boolean;
  skipped: boolean;
  reason?: string;
  processed: number;
  sent: number;
  retried: number;
  failed: number;
  deactivatedDevices: number;
}

export async function flushPushOutbox(
  env: IosApnsEnv,
  limit = 15,
  options?: { fetchImpl?: typeof fetch; now?: Date },
): Promise<FlushPushResult> {
  if (!isApnsConfigured(env)) {
    return {
      ok: true,
      skipped: true,
      reason: "APNS_NOT_CONFIGURED",
      processed: 0,
      sent: 0,
      retried: 0,
      failed: 0,
      deactivatedDevices: 0,
    };
  }

  const nowDate = options?.now ?? new Date();
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();
  const nowSec = Math.floor(nowMs / 1000);
  const fetchFn = options?.fetchImpl ?? fetch;
  const boundedLimit = Math.min(Math.max(Math.trunc(limit) || 15, 1), 50);

  let jobs: PushOutboxJob[] = [];
  try {
    const res = await env.DB.prepare(
      `SELECT id, dedup_key, event_type, target_role, collapse_id, interruption_level,
              title_text, body_safe, deep_link, status, attempts, next_retry_at, last_error, created_at
         FROM push_outbox
        WHERE status = 'pending'
          AND next_retry_at <= ?
        ORDER BY id ASC
        LIMIT ?`,
    )
      .bind(nowIso, boundedLimit)
      .all<PushOutboxJob>();
    jobs = res.results ?? [];
  } catch {
    return {
      ok: true,
      skipped: true,
      reason: "PUSH_OUTBOX_TABLE_UNAVAILABLE",
      processed: 0,
      sent: 0,
      retried: 0,
      failed: 0,
      deactivatedDevices: 0,
    };
  }

  if (jobs.length === 0) {
    return {
      ok: true,
      skipped: false,
      processed: 0,
      sent: 0,
      retried: 0,
      failed: 0,
      deactivatedDevices: 0,
    };
  }

  const devRes = await env.DB.prepare(
    `SELECT device_id, role_scope, apns_token, apns_env, subscribed_topics
       FROM ios_devices
      WHERE is_active = 1
      LIMIT 200`,
  ).all<IosDeviceRow>();
  const activeDevices = devRes.results ?? [];

  let jwt: string;
  try {
    jwt = await getOrSignApnsJwt(env, nowSec);
  } catch (err) {
    const safeMsg = err instanceof Error ? err.message.slice(0, 120) : "JWT_SIGN_ERROR";
    return {
      ok: false,
      skipped: false,
      reason: safeMsg,
      processed: 0,
      sent: 0,
      retried: 0,
      failed: 0,
      deactivatedDevices: 0,
    };
  }

  const topic = String(env.APNS_BUNDLE_ID ?? "").trim();
  let sent = 0;
  let retried = 0;
  let failed = 0;
  let deactivatedDevices = 0;
  const deactivatedSet = new Set<string>();
  const batchStatements: D1PreparedStatement[] = [];

  for (const job of jobs) {
    const targets = activeDevices.filter(
      (dev) => !deactivatedSet.has(dev.device_id) && deviceMatchesPushJob(dev, job),
    );

    if (targets.length === 0) {
      batchStatements.push(
        env.DB.prepare(
          `UPDATE push_outbox
              SET status = 'sent', last_error = 'NO_MATCHING_DEVICES'
            WHERE id = ?`,
        ).bind(job.id),
      );
      sent += 1;
      continue;
    }

    const payloadBody = buildApnsAlertPayload(job);
    const priority = job.interruption_level === "passive" ? "5" : "10";
    const collapseId = truncateUtf8(job.collapse_id || job.event_type, APNS_MAX_COLLAPSE_ID_BYTES);

    let okCount = 0;
    let retryableError: string | null = null;
    let terminalError: string | null = null;

    for (const dev of targets) {
      const host =
        dev.apns_env === "sandbox"
          ? "https://api.sandbox.push.apple.com"
          : "https://api.push.apple.com";
      const url = `${host}/3/device/${encodeURIComponent(dev.apns_token)}`;

      try {
        const res = await fetchFn(url, {
          method: "POST",
          headers: {
            authorization: `bearer ${jwt}`,
            "apns-topic": topic,
            "apns-push-type": "alert",
            "apns-priority": priority,
            "apns-collapse-id": collapseId,
            "content-type": "application/json",
          },
          body: payloadBody,
        });

        if (res.status === 200) {
          okCount += 1;
          continue;
        }

        let apnsReason = "";
        try {
          const errJson = (await res.json()) as { reason?: unknown };
          if (typeof errJson.reason === "string") {
            apnsReason = errJson.reason.trim().slice(0, 64);
          }
        } catch {
          // Non-JSON error body
        }

        const errCode = apnsReason ? `HTTP_${res.status}:${apnsReason}` : `HTTP_${res.status}`;

        if (
          res.status === 410 ||
          (res.status === 400 && DEAD_TOKEN_REASONS.has(apnsReason))
        ) {
          deactivatedSet.add(dev.device_id);
          deactivatedDevices += 1;
          batchStatements.push(
            env.DB.prepare(
              `UPDATE ios_devices SET is_active = 0 WHERE device_id = ?`,
            ).bind(dev.device_id),
          );
          terminalError = errCode;
          continue;
        }

        if (res.status === 403 && PROVIDER_TOKEN_REASONS.has(apnsReason)) {
          await invalidateApnsJwtCache(env);
          retryableError = errCode;
          continue;
        }

        if (res.status === 429 || res.status >= 500 || res.status === 403) {
          retryableError = errCode;
          continue;
        }

        terminalError = errCode;
      } catch (err) {
        retryableError = err instanceof Error ? `NET:${err.name.slice(0, 48)}` : "NET:FETCH_FAILED";
      }
    }

    if (retryableError && okCount === 0) {
      const nextAttempts = Number(job.attempts || 0) + 1;
      const delayMin =
        APNS_RETRY_BACKOFF_MINUTES[
          Math.min(nextAttempts - 1, APNS_RETRY_BACKOFF_MINUTES.length - 1)
        ] ?? 30;
      const nextRetryIso = new Date(nowMs + delayMin * 60_000).toISOString();
      const nextStatus = nextAttempts >= APNS_MAX_ATTEMPTS ? "failed" : "pending";

      batchStatements.push(
        env.DB.prepare(
          `UPDATE push_outbox
              SET status = ?, attempts = ?, next_retry_at = ?, last_error = ?
            WHERE id = ?`,
        ).bind(nextStatus, nextAttempts, nextRetryIso, retryableError.slice(0, 120), job.id),
      );
      if (nextStatus === "failed") failed += 1;
      else retried += 1;
    } else if (okCount > 0) {
      batchStatements.push(
        env.DB.prepare(
          `UPDATE push_outbox
              SET status = 'sent', attempts = attempts + 1, last_error = NULL
            WHERE id = ?`,
        ).bind(job.id),
      );
      sent += 1;
    } else {
      // Zero deliveries and only terminal (e.g., all target tokens returned 410 Unregistered)
      batchStatements.push(
        env.DB.prepare(
          `UPDATE push_outbox
              SET status = 'failed', attempts = attempts + 1, last_error = ?
            WHERE id = ?`,
        ).bind((terminalError || "DELIVERY_TERMINAL_ERROR").slice(0, 120), job.id),
      );
      failed += 1;
    }
  }

  // Execute updates in bounded D1 batches
  for (let i = 0; i < batchStatements.length; i += 40) {
    await env.DB.batch(batchStatements.slice(i, i + 40));
  }

  return {
    ok: true,
    skipped: false,
    processed: jobs.length,
    sent,
    retried,
    failed,
    deactivatedDevices,
  };
}

/**
 * Cleans up expired idempotency records (> 7 days) and sent push_outbox rows (> 14 days)
 * to keep D1 well within the 500 MB free-tier cap. Called from the hourly Worker cron.
 */
export async function pruneIosIdempotency(
  env: Pick<IosApnsEnv, "DB">,
  now = new Date(),
): Promise<{ prunedIdempotency: number; prunedOutbox: number }> {
  const cutoff7dIso = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const cutoff14dIso = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000).toISOString();
  let prunedIdempotency = 0;
  let prunedOutbox = 0;

  try {
    for (let pass = 0; pass < 5; pass += 1) {
      const res = await env.DB.prepare(
        `DELETE FROM ios_idempotency_keys
          WHERE idem_key IN (
            SELECT idem_key FROM ios_idempotency_keys WHERE created_at < ? LIMIT 500
          )`,
      )
        .bind(cutoff7dIso)
        .run();
      const n = res.meta?.changes ?? 0;
      prunedIdempotency += n;
      if (n < 500) break;
    }
  } catch {
    // Table may not exist yet before migration 0018
  }

  try {
    for (let pass = 0; pass < 5; pass += 1) {
      const res = await env.DB.prepare(
        `DELETE FROM push_outbox
          WHERE id IN (
            SELECT id FROM push_outbox WHERE status = 'sent' AND created_at < ? LIMIT 500
          )`,
      )
        .bind(cutoff14dIso)
        .run();
      const n = res.meta?.changes ?? 0;
      prunedOutbox += n;
      if (n < 500) break;
    }
  } catch {
    // Table may not exist yet before migration 0018
  }

  return { prunedIdempotency, prunedOutbox };
}
