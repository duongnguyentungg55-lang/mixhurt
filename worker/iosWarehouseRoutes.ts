/**
 * iOS Warehouse Companion API Router (`/api/ios/v1/*`).
 *
 * Implements 10 role-scoped endpoints for Wólka Kosowska warehouse pickers & admin:
 *  1. POST   /api/ios/v1/devices/register
 *  2. DELETE /api/ios/v1/devices/:deviceId
 *  3. GET    /api/ios/v1/pick-route
 *  4. PATCH  /api/ios/v1/pick-items/:itemId
 *  5. POST   /api/ios/v1/stall-sync/:sku
 *  6. POST   /api/ios/v1/media/quick-proof
 *  7. GET    /api/ios/v1/radar
 *  8. POST   /api/ios/v1/cipher/:ruleId/decision
 *  9. POST   /api/ios/v1/handover/:senderId/release
 * 10. POST   /api/ios/v1/internal/enqueue-push
 *
 * Guardrails:
 *  - ReBAC 2-key isolation (IOS_ADMIN_API_KEY / IOS_PICKER_API_KEY); MCP_READ_API_KEY blocked.
 *  - 100% Tax-Isolated (0 KSeF/WDT/NIP/REGON/KRS/PESEL fields).
 *  - Zero supplier-domain leakage in picker/public payloads and APNs notifications.
 *  - All multi-step D1 writes use bounded `env.DB.batch()`.
 */

import { Hono, type Context } from "hono";
import { base64ToBytes } from "./image-watermark";
import { hasBlockedSupplierDomain } from "./ingestDomainGuard";
import {
  ADMIN_ONLY_TOPICS,
  authenticateInternalBot,
  authenticateIosRequest,
  buildEnqueuePushStatement,
  DEFAULT_PICKER_TOPICS,
  enqueuePushEvent,
  flushPushOutbox,
  IOS_ALLOWED_TOPICS,
  IOS_ALLOWED_TOPICS_SET,
  sanitizePushText,
  type ApnsEnvMode,
  type ApnsInterruptionLevel,
  type IosApnsEnv,
  type IosRole,
  type PushTargetRole,
} from "./iosApns";
import { sha256Hex } from "./security";
import { queryInListSafe, safeBatch } from "./lib/d1-guard";
import {
  MediaValidationError,
  uploadMediaAndPersist,
  type AllowedImageMime,
} from "./lib/r2-media";

export interface IosWarehouseEnv extends IosApnsEnv {
  MEDIA_BUCKET?: R2Bucket;
  PUBLIC_MEDIA_BASE_URL?: string;
}

export interface IosRouterOptions {
  onCatalogMutated?: (productCacheKeys?: readonly string[]) => Promise<void> | void;
  fetchImpl?: typeof fetch;
}

type IosAppBindings = {
  Bindings: IosWarehouseEnv;
  Variables: {
    iosRole: IosRole;
    iosDeviceId: string;
  };
};

type IosContext = Context<IosAppBindings>;

// ============================================================================
// Wólka Kosowska 10-zone opening-hour resolver & natural stall sorting
// ============================================================================

export interface WolkaZoneSpec {
  code: string;
  slot: string;
  rank: number;
  aliases: readonly string[];
}

export const WOLKA_ZONE_SPECS: readonly WolkaZoneSpec[] = [
  { code: "PCH", slot: "03:00", rank: 10, aliases: ["pch", "cho dem", "chợ đêm", "chi dem", "nocny"] },
  { code: "EACC", slot: "05:00", rank: 20, aliases: ["eacc"] },
  { code: "GD1", slot: "07:00", rank: 31, aliases: ["gd1", "gd 1", "hala gd1"] },
  { code: "GD2", slot: "07:00", rank: 32, aliases: ["gd2", "gd 2", "hala gd2"] },
  { code: "GD3", slot: "07:00", rank: 33, aliases: ["gd3", "gd 3", "hala gd3"] },
  { code: "GD4", slot: "07:00", rank: 34, aliases: ["gd4", "gd 4", "hala gd4"] },
  { code: "GD5", slot: "07:00", rank: 35, aliases: ["gd5", "gd 5", "hala gd5"] },
  { code: "GD6", slot: "07:00", rank: 36, aliases: ["gd6", "gd 6", "hala gd6"] },
  { code: "ASG", slot: "08:00", rank: 40, aliases: ["asg", "asg1", "asg2", "asg3", "asg4"] },
  { code: "EUROPEAN", slot: "08:30+", rank: 50, aliases: ["european", "eu"] },
];

const ZONE_BY_CODE = new Map<string, WolkaZoneSpec>(
  WOLKA_ZONE_SPECS.map((z) => [z.code, z]),
);

function foldText(raw: string): string {
  return String(raw ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const COMPILED_WOLKA_ZONE_MATCHERS = WOLKA_ZONE_SPECS.map((spec) => ({
  spec,
  patterns: spec.aliases.map((alias) => {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`);
  }),
}));

export function resolveWolkaZoneAndStall(
  rawText: string,
  explicitHala?: string | null,
  explicitBooth?: string | null,
): { zoneCode: string; stallCode: string; openingSlot: string; zoneRank: number } {
  const halaFolded = foldText(explicitHala ?? "");
  const combinedFolded = foldText(`${explicitHala ?? ""} ${rawText ?? ""}`);

  let matched: WolkaZoneSpec | null = null;
  for (const candidate of [halaFolded, combinedFolded]) {
    if (!candidate) continue;
    for (const entry of COMPILED_WOLKA_ZONE_MATCHERS) {
      if (entry.patterns.some((re) => re.test(candidate))) {
        matched = entry.spec;
        break;
      }
    }
    if (matched) break;
  }

  const boothSource = `${explicitBooth ?? ""} ${rawText ?? ""}`;
  const stallMatch = boothSource.match(/\b([A-Za-z])\s?[-_]?\s?([1-9][0-9]?)\b/);
  const stallCode = stallMatch
    ? `${stallMatch[1]!.toUpperCase()}${Number(stallMatch[2])}`
    : "UNKNOWN";

  return {
    zoneCode: matched?.code ?? "UNASSIGNED",
    stallCode,
    openingSlot: matched?.slot ?? "—",
    zoneRank: matched?.rank ?? 99,
  };
}

export function getWolkaZoneMeta(zoneCode: string): { code: string; slot: string; rank: number } {
  const norm = String(zoneCode ?? "").trim().toUpperCase();
  const direct = ZONE_BY_CODE.get(norm);
  if (direct) return { code: direct.code, slot: direct.slot, rank: direct.rank };
  const resolved = resolveWolkaZoneAndStall(zoneCode, zoneCode);
  return { code: resolved.zoneCode, slot: resolved.openingSlot, rank: resolved.zoneRank };
}

export function parseNaturalStallKey(stallCode: string): [string, number, string] {
  const clean = String(stallCode ?? "").trim().toUpperCase();
  if (!clean || clean === "UNKNOWN") return ["ZZZ", 999999, "UNKNOWN"];
  const m = /^([A-Z]+)\s*[-_]?\s*(\d+)(.*)$/.exec(clean);
  if (!m) return ["ZZY", 999998, clean];
  return [m[1]!, Number(m[2]), m[3] || ""];
}

export function comparePickRouteItems(
  a: { zone_code: string; stall_code: string; order_code?: string; mhw_sku?: string },
  b: { zone_code: string; stall_code: string; order_code?: string; mhw_sku?: string },
): number {
  const za = getWolkaZoneMeta(a.zone_code);
  const zb = getWolkaZoneMeta(b.zone_code);
  if (za.rank !== zb.rank) return za.rank - zb.rank;

  const [la, na, sa] = parseNaturalStallKey(a.stall_code);
  const [lb, nb, sb] = parseNaturalStallKey(b.stall_code);
  if (la !== lb) return la.localeCompare(lb);
  if (na !== nb) return na - nb;
  if (sa !== sb) return sa.localeCompare(sb);

  const ordCmp = String(a.order_code ?? "").localeCompare(String(b.order_code ?? ""));
  if (ordCmp !== 0) return ordCmp;
  return String(a.mhw_sku ?? "").localeCompare(String(b.mhw_sku ?? ""));
}

// ============================================================================
// Validation, Magic Bytes, Headers & Idempotency Helpers
// ============================================================================

const DEVICE_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const APNS_TOKEN_HEX_RE = /^[a-fA-F0-9]{64,200}$/;
const IDEM_KEY_RE = /^[A-Za-z0-9._:-]{8,128}$/;
const SAFE_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const MAX_PROOF_IMAGE_BYTES = 720 * 1024; // 720 KB strict limit

function setNoStoreSecurityHeaders(c: IosContext, cacheControl = "private, no-store"): void {
  c.header("Cache-Control", cacheControl);
  c.header("X-Robots-Tag", "noindex, nofollow");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
}

function safeWaitUntil(c: IosContext, promise: Promise<unknown>): void {
  try {
    c.executionCtx.waitUntil(promise.catch(() => undefined));
  } catch {
    // Direct app.fetch() tests without ExecutionContext: ignore waitUntil cleanly
    void promise.catch(() => undefined);
  }
}

export function detectAllowedProofImageFormat(
  bytes: Uint8Array,
): { mime: "image/jpeg" | "image/webp"; ext: "jpg" | "webp" } | null {
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x45 && // E
    bytes[10] === 0x42 && // B
    bytes[11] === 0x50 // P
  ) {
    return { mime: "image/webp", ext: "webp" };
  }
  return null;
}

function decodeBase64ToBytes(raw: string): Uint8Array {
  const cleaned = raw.replace(/^data:[^;]+;base64,/i, "").replace(/\s+/g, "");
  return base64ToBytes(cleaned);
}

async function sha256BytesHex(data: ArrayBuffer | Uint8Array): Promise<string> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function safeProductImageUrl(rawImageUrl: string, sku: string): string {
  const trimmed = String(rawImageUrl ?? "").trim();
  if (!trimmed || hasBlockedSupplierDomain(trimmed)) {
    return `/api/img/${encodeURIComponent(sku)}`;
  }
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (
      host === "mixhurtwolka.shop" ||
      host.endsWith(".mixhurtwolka.shop") ||
      host.endsWith(".r2.dev") ||
      host.endsWith(".r2.cloudflarestorage.com")
    ) {
      return trimmed;
    }
  } catch {
    // Fallback to first-party proxy
  }
  return `/api/img/${encodeURIComponent(sku)}`;
}

async function writeIosAuditLog(
  db: D1Database,
  action: string,
  details: Record<string, unknown>,
  performedBy: string,
): Promise<void> {
  const now = Date.now();
  const id = `aud_${now}_${crypto.randomUUID().slice(0, 8)}`;
  await db
    .prepare(
      `INSERT INTO admin_audit_log (id, action, details_json, performed_by, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(id, action, JSON.stringify(details).slice(0, 4000), performedBy, Math.floor(now / 1000))
    .run();
}

interface IdempotencyRow {
  idem_key: string;
  endpoint: string;
  request_hash: string;
  response_status: number;
  response_json: string;
}

/**
 * Executes a write handler wrapped in D1-backed idempotency (`ios_idempotency_keys`).
 * - When `required === true`, rejects missing/malformed `Idempotency-Key` with HTTP 400.
 * - On matching key + identical `request_hash`, replays exact prior JSON + status without re-running.
 * - On matching key + different `request_hash`, rejects with HTTP 409 `IDEMPOTENCY_PAYLOAD_MISMATCH`.
 */
async function withIosIdempotency(
  c: IosContext,
  options: { required: boolean; endpoint: string },
  handler: () => Promise<{ status: number; body: Record<string, unknown> }>,
): Promise<Response> {
  const rawKey = (c.req.header("Idempotency-Key") ?? "").trim();
  if (!rawKey) {
    if (options.required) {
      return c.json(
        { ok: false, error: "IDEMPOTENCY_KEY_REQUIRED", message: "Nagłówek Idempotency-Key jest wymagany." },
        400,
      );
    }
    const result = await handler();
    return c.json(result.body, result.status as 200);
  }

  if (!IDEM_KEY_RE.test(rawKey)) {
    return c.json(
      { ok: false, error: "INVALID_IDEMPOTENCY_KEY", message: "Nieprawidłowy format Idempotency-Key." },
      400,
    );
  }

  // Hash method + endpoint + raw payload bytes without consuming the original body stream
  const rawBodyBuf = await c.req.raw.clone().arrayBuffer();
  const bodyDigest = await sha256BytesHex(rawBodyBuf);
  const requestHash = await sha256Hex(`${c.req.method.toUpperCase()}:${options.endpoint}:${bodyDigest}`);

  const existing = await c.env.DB.prepare(
    `SELECT idem_key, endpoint, request_hash, response_status, response_json
       FROM ios_idempotency_keys
      WHERE idem_key = ?`,
  )
    .bind(rawKey)
    .first<IdempotencyRow>();

  if (existing) {
    if (existing.request_hash !== requestHash || existing.endpoint !== options.endpoint) {
      return c.json(
        {
          ok: false,
          error: "IDEMPOTENCY_PAYLOAD_MISMATCH",
          message: "Ten sam Idempotency-Key został użyty z innym ładunkiem.",
        },
        409,
      );
    }
    c.header("X-Idempotency-Replayed", "true");
    let parsed: Record<string, unknown> = { ok: true };
    try {
      parsed = JSON.parse(existing.response_json) as Record<string, unknown>;
    } catch {
      // fallback
    }
    return c.json(parsed, existing.response_status as 200);
  }

  const result = await handler();
  // Persist deterministic outcomes (2xx and 4xx business errors) so flaky 4G retries stay idempotent
  if (result.status < 500) {
    const deviceId = (c.req.header("X-Device-ID") ?? "unknown").trim().toLowerCase().slice(0, 64) || "unknown";
    const nowIso = new Date().toISOString();
    await c.env.DB.prepare(
      `INSERT OR IGNORE INTO ios_idempotency_keys (
        idem_key, device_id, endpoint, request_hash, response_status, response_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        rawKey,
        deviceId,
        options.endpoint,
        requestHash,
        result.status,
        JSON.stringify(result.body).slice(0, 32000),
        nowIso,
      )
      .run();
  }

  return c.json(result.body, result.status as 200);
}

// ============================================================================
// Sync helper: ensure active orders have corresponding rows in `ios_pick_items`
// ============================================================================

export interface OrderLineForPick {
  sku: string;
  cartons: number;
  packSize?: number;
  hala?: string;
  booth?: string;
}

export async function buildOrderPickAndPushStatements(
  db: D1Database,
  params: {
    orderCode: string;
    notes?: string;
    deliveryMethod: string;
    totalCartons: number;
    items: readonly OrderLineForPick[];
    nowIso?: string;
  },
): Promise<D1PreparedStatement[]> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const statements: D1PreparedStatement[] = [];

  // Best-effort lookup of supplier stall locations for ordered SKUs (<= 50 params)
  const skusUpper = Array.from(
    new Set(params.items.map((it) => String(it.sku ?? "").trim().toUpperCase()).filter(Boolean)),
  ).slice(0, 80);

  const locBySku = new Map<string, { hala: string; booth: string; stall_name: string }>();
  if (skusUpper.length > 0) {
    try {
      const rows = await queryInListSafe<{
        sku_u: string;
        hala: string;
        booth: string;
        stall_name: string;
      }>(db, {
        buildSql: (ph) =>
          `SELECT UPPER(TRIM(o.supplier_sku)) AS sku_u,
                  COALESCE(s.hala, '') AS hala,
                  COALESCE(s.booth, '') AS booth,
                  COALESCE(s.stall_name, '') AS stall_name
             FROM supplier_offers o
             LEFT JOIN suppliers s ON s.id = o.supplier_id
            WHERE o.is_archived = 0
              AND UPPER(TRIM(o.supplier_sku)) IN (${ph})
            ORDER BY o.scraped_at DESC`,
        inValues: skusUpper,
      });
      for (const r of rows) {
        if (r.sku_u && !locBySku.has(r.sku_u)) {
          locBySku.set(r.sku_u, {
            hala: r.hala || "",
            booth: r.booth || "",
            stall_name: r.stall_name || "",
          });
        }
      }
    } catch {
      // Optional table lookup
    }
  }

  for (let i = 0; i < params.items.length; i += 1) {
    const it = params.items[i]!;
    const sku = String(it.sku ?? "").trim() || `ITEM-${i + 1}`;
    const sup = locBySku.get(sku.toUpperCase());
    const loc = resolveWolkaZoneAndStall(
      `${params.notes ?? ""} ${sup?.stall_name ?? ""}`,
      it.hala || sup?.hala || "",
      it.booth || sup?.booth || "",
    );
    const pickItemId = `pick_${params.orderCode}_${i + 1}_${sku.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 24)}`.slice(0, 96);
    const packsRequested = Math.max(1, Math.floor(Number(it.cartons) || 1));
    const pcsPerPack = Math.max(1, Math.floor(Number(it.packSize) || 1));

    statements.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO ios_pick_items (
            pick_item_id, order_code, mhw_sku, zone_code, stall_code,
            packs_requested, packs_picked, pcs_per_pack, pick_status,
            updated_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, 'pending', ?, ?)`,
        )
        .bind(
          pickItemId,
          params.orderCode,
          sku,
          loc.zoneCode === "UNASSIGNED" ? "GD1" : loc.zoneCode,
          loc.stallCode,
          packsRequested,
          pcsPerPack,
          nowIso,
          nowIso,
        ),
    );
  }

  const safeDelivery = sanitizePushText(params.deliveryMethod, 48) || "Kurier";
  statements.push(
    buildEnqueuePushStatement(db, {
      dedupKey: `NEW_B2B_ORDER:${params.orderCode}`,
      eventType: "NEW_B2B_ORDER",
      targetRole: "all",
      collapseId: `order-${params.orderCode}`,
      interruptionLevel: "time-sensitive",
      titleText: `Nowe zamówienie ${params.orderCode}`,
      bodySafe: `${params.orderCode}: ${params.totalCartons} kart. • ${safeDelivery}`,
      deepLink: `mixhurt://orders/${params.orderCode}`,
      nowIso,
    }),
  );

  return statements;
}

async function syncPendingOrdersToPickItems(db: D1Database): Promise<void> {
  const ordersRes = await db
    .prepare(
      `SELECT o.order_code, o.notes, o.items_json
         FROM orders o
        WHERE o.status IN ('Nowe', 'new', 'confirmed', 'pending')
          AND NOT EXISTS (
            SELECT 1 FROM ios_pick_items p WHERE p.order_code = o.order_code
          )
        ORDER BY o.created_at ASC
        LIMIT 50`,
    )
    .all<{ order_code: string; notes: string; items_json: string }>();

  const pendingOrders = ordersRes.results ?? [];
  if (pendingOrders.length === 0) return;

  const locBySku = new Map<string, { hala: string; booth: string; stall_name: string }>();
  try {
    const locRows = await db
      .prepare(
        `SELECT UPPER(TRIM(o.supplier_sku)) AS sku_u,
                COALESCE(s.hala, '') AS hala,
                COALESCE(s.booth, '') AS booth,
                COALESCE(s.stall_name, '') AS stall_name
           FROM supplier_offers o
           LEFT JOIN suppliers s ON s.id = o.supplier_id
          WHERE o.is_archived = 0
          ORDER BY o.scraped_at DESC
          LIMIT 2000`,
      )
      .all<{ sku_u: string; hala: string; booth: string; stall_name: string }>();
    for (const r of locRows.results ?? []) {
      if (r.sku_u && !locBySku.has(r.sku_u)) {
        locBySku.set(r.sku_u, { hala: r.hala || "", booth: r.booth || "", stall_name: r.stall_name || "" });
      }
    }
  } catch {
    // supplier_offers optional
  }

  const nowIso = new Date().toISOString();
  const stmts: D1PreparedStatement[] = [];

  for (const ord of pendingOrders) {
    let items: Array<{ sku?: string; cartons?: number; qty?: number; packSize?: number; hala?: string; booth?: string }> = [];
    try {
      items = JSON.parse(ord.items_json);
    } catch {
      continue;
    }
    if (!Array.isArray(items)) continue;
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i]!;
      const sku = String(it.sku ?? "").trim();
      if (!sku) continue;
      const sup = locBySku.get(sku.toUpperCase());
      const loc = resolveWolkaZoneAndStall(
        `${ord.notes ?? ""} ${sup?.stall_name ?? ""}`,
        it.hala || sup?.hala || "",
        it.booth || sup?.booth || "",
      );
      const pickItemId = `pick_${ord.order_code}_${i + 1}_${sku.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 24)}`.slice(0, 96);
      const packsRequested = Math.max(1, Math.floor(Number(it.cartons ?? it.qty ?? 1) || 1));
      const pcsPerPack = Math.max(1, Math.floor(Number(it.packSize ?? 1) || 1));
      stmts.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO ios_pick_items (
              pick_item_id, order_code, mhw_sku, zone_code, stall_code,
              packs_requested, packs_picked, pcs_per_pack, pick_status,
              updated_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, 'pending', ?, ?)`,
          )
          .bind(
            pickItemId,
            ord.order_code,
            sku,
            loc.zoneCode,
            loc.stallCode,
            packsRequested,
            pcsPerPack,
            nowIso,
            nowIso,
          ),
      );
    }
  }

  await safeBatch(db, stmts, 40);
}

// ============================================================================
// Router Factory
// ============================================================================

export function createIosWarehouseRouter(options: IosRouterOptions = {}): Hono<IosAppBindings> {
  const router = new Hono<IosAppBindings>();

  // Global security headers for every `/api/ios/v1/*` response
  router.use("*", async (c, next) => {
    setNoStoreSecurityHeaders(c);
    await next();
  });

  // --------------------------------------------------------------------------
  // 10. POST /api/ios/v1/internal/enqueue-push (BOT_API_TOKEN or IOS_ADMIN_API_KEY)
  //     Registered BEFORE general iOS middleware so BOT_API_TOKEN works cleanly.
  // --------------------------------------------------------------------------
  router.post("/internal/enqueue-push", async (c) => {
    setNoStoreSecurityHeaders(c);
    const botOk = await authenticateInternalBot(c.req.raw, c.env);
    let authorized = botOk;

    if (!authorized) {
      const iosAuth = await authenticateIosRequest(c.req.raw, c.env);
      if (iosAuth.ok) {
        if (iosAuth.role !== "admin") {
          return c.json({ ok: false, error: "ADMIN_OR_BOT_REQUIRED" }, 403);
        }
        authorized = true;
      }
    }

    if (!authorized) {
      return c.json({ ok: false, error: "UNAUTHORIZED" }, 401);
    }

    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ ok: false, error: "INVALID_JSON" }, 400);
    }

    const eventType = String(body.event_type ?? "").trim().toUpperCase();
    if (!IOS_ALLOWED_TOPICS_SET.has(eventType)) {
      return c.json(
        { ok: false, error: "INVALID_EVENT_TYPE", allowed: [...IOS_ALLOWED_TOPICS] },
        400,
      );
    }

    const defaultTarget: PushTargetRole = ADMIN_ONLY_TOPICS.has(eventType) ? "admin" : "all";
    const rawTarget = typeof body.target_role === "string" ? body.target_role.trim().toLowerCase() : "";
    const targetRole: PushTargetRole =
      rawTarget === "admin" || rawTarget === "picker" || rawTarget === "all"
        ? ADMIN_ONLY_TOPICS.has(eventType)
          ? "admin"
          : rawTarget
        : defaultTarget;

    const rawLevel =
      typeof body.interruption_level === "string" ? body.interruption_level.trim().toLowerCase() : "";
    const interruptionLevel: ApnsInterruptionLevel =
      rawLevel === "passive" || rawLevel === "active" || rawLevel === "time-sensitive"
        ? rawLevel
        : eventType === "CHAT_HANDOVER_VIP" || eventType === "NEW_B2B_ORDER" || eventType === "STALL_OUT_OF_STOCK"
          ? "time-sensitive"
          : "active";

    const titleRaw = String(body.title_text ?? body.title ?? "").trim();
    const bodyRaw = String(body.body_safe ?? body.body ?? "").trim();
    if (!titleRaw || !bodyRaw) {
      return c.json({ ok: false, error: "TITLE_AND_BODY_REQUIRED" }, 400);
    }

    const nowIso = new Date().toISOString();
    const collapseId = String(body.collapse_id ?? `${eventType.toLowerCase()}-${nowIso.slice(0, 13)}`).trim();
    const dedupKey = String(body.dedup_key ?? `${eventType}:${collapseId}:${crypto.randomUUID().slice(0, 8)}`).trim();
    const deepLink = String(body.deep_link ?? "mixhurt://warehouse").trim();

    const { enqueued } = await enqueuePushEvent(c.env.DB, {
      dedupKey,
      eventType,
      targetRole,
      collapseId,
      interruptionLevel,
      titleText: titleRaw,
      bodySafe: bodyRaw,
      deepLink,
      nowIso,
    });

    safeWaitUntil(c, flushPushOutbox(c.env, 15, { fetchImpl: options.fetchImpl }));

    return c.json(
      {
        ok: true,
        enqueued,
        event_type: eventType,
        target_role: targetRole,
        interruption_level: interruptionLevel,
      },
      202,
    );
  });

  // --------------------------------------------------------------------------
  // ReBAC 2-Key Auth Middleware for all other `/api/ios/v1/*` routes
  // --------------------------------------------------------------------------
  router.use("*", async (c, next) => {
    if (c.req.path.endsWith("/internal/enqueue-push")) {
      return next();
    }
    const auth = await authenticateIosRequest(c.req.raw, c.env);
    if (!auth.ok) {
      return c.json({ ok: false, error: auth.error }, auth.status);
    }
    c.set("iosRole", auth.role);
    c.set("iosDeviceId", (c.req.header("X-Device-ID") ?? "").trim().toLowerCase());
    await next();
  });

  // --------------------------------------------------------------------------
  // 1. POST /api/ios/v1/devices/register (`picker` | `admin`)
  // --------------------------------------------------------------------------
  router.post("/devices/register", async (c) => {
    const role = c.get("iosRole");
    const rawDeviceId = (c.req.header("X-Device-ID") ?? "").trim();
    if (!DEVICE_ID_RE.test(rawDeviceId)) {
      return c.json(
        { ok: false, error: "INVALID_DEVICE_ID", message: "Nagłówek X-Device-ID (8-64 znaków) jest wymagany." },
        400,
      );
    }
    const deviceId = rawDeviceId.toLowerCase();

    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ ok: false, error: "INVALID_JSON" }, 400);
    }

    const apnsToken = typeof body.apns_token === "string" ? body.apns_token.trim() : "";
    if (!APNS_TOKEN_HEX_RE.test(apnsToken)) {
      return c.json(
        { ok: false, error: "INVALID_APNS_TOKEN", message: "apns_token musi zawierać 64-200 znaków hex." },
        400,
      );
    }

    const rawEnv = typeof body.apns_env === "string" ? body.apns_env.trim().toLowerCase() : "production";
    if (rawEnv !== "sandbox" && rawEnv !== "production") {
      return c.json({ ok: false, error: "INVALID_APNS_ENV" }, 400);
    }
    const apnsEnv: ApnsEnvMode = rawEnv;

    const rawName = typeof body.device_name === "string" ? body.device_name.trim() : "";
    const deviceName = sanitizePushText(rawName, 80) || "iPhone Warehouse";

    let topics: string[];
    if (Array.isArray(body.subscribed_topics)) {
      const unique = new Set<string>();
      for (const t of body.subscribed_topics) {
        if (typeof t !== "string") continue;
        const norm = t.trim().toUpperCase();
        if (!IOS_ALLOWED_TOPICS_SET.has(norm)) continue;
        if (role === "picker" && ADMIN_ONLY_TOPICS.has(norm)) continue;
        unique.add(norm);
      }
      topics = unique.size > 0 ? Array.from(unique) : [...DEFAULT_PICKER_TOPICS];
    } else {
      topics = role === "admin" ? [...IOS_ALLOWED_TOPICS] : [...DEFAULT_PICKER_TOPICS];
    }

    const nowIso = new Date().toISOString();
    await c.env.DB.prepare(
      `INSERT INTO ios_devices (
        device_id, device_name, role_scope, apns_token, apns_env,
        subscribed_topics, is_active, last_seen_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
      ON CONFLICT(device_id) DO UPDATE SET
        device_name = excluded.device_name,
        role_scope = excluded.role_scope,
        apns_token = excluded.apns_token,
        apns_env = excluded.apns_env,
        subscribed_topics = excluded.subscribed_topics,
        is_active = 1,
        last_seen_at = excluded.last_seen_at`,
    )
      .bind(
        deviceId,
        deviceName,
        role, // Authoritative from API key — never trust client-supplied role
        apnsToken.toLowerCase(),
        apnsEnv,
        JSON.stringify(topics),
        nowIso,
        nowIso,
      )
      .run();

    return c.json({
      ok: true,
      device: {
        device_id: deviceId,
        device_name: deviceName,
        role_scope: role,
        apns_env: apnsEnv,
        subscribed_topics: topics,
        is_active: 1,
        last_seen_at: nowIso,
      },
    });
  });

  // --------------------------------------------------------------------------
  // 2. DELETE /api/ios/v1/devices/:deviceId (`picker` self-only | `admin` any)
  // --------------------------------------------------------------------------
  router.delete("/devices/:deviceId", async (c) => {
    const role = c.get("iosRole");
    const targetRaw = (c.req.param("deviceId") ?? "").trim();
    if (!DEVICE_ID_RE.test(targetRaw)) {
      return c.json({ ok: false, error: "INVALID_DEVICE_ID" }, 400);
    }
    const targetId = targetRaw.toLowerCase();

    if (role === "picker") {
      const callerDeviceId = c.get("iosDeviceId");
      if (!callerDeviceId || callerDeviceId !== targetId) {
        return c.json(
          { ok: false, error: "FORBIDDEN_DEVICE_SCOPE", message: "Rola picker może dezaktywować wyłącznie własne urządzenie." },
          403,
        );
      }
    }

    const nowIso = new Date().toISOString();
    const res = await c.env.DB.prepare(
      `UPDATE ios_devices
          SET is_active = 0, last_seen_at = ?
        WHERE device_id = ?`,
    )
      .bind(nowIso, targetId)
      .run();

    return c.json({
      ok: true,
      device_id: targetId,
      is_active: 0,
      deactivated: (res.meta?.changes ?? 0) > 0,
    });
  });

  // --------------------------------------------------------------------------
  // 3. GET /api/ios/v1/pick-route (`picker` | `admin`) + ETag / 304
  // --------------------------------------------------------------------------
  router.get("/pick-route", async (c) => {
    const role = c.get("iosRole");
    setNoStoreSecurityHeaders(c, "private, no-cache");

    await syncPendingOrdersToPickItems(c.env.DB);

    const updatedSince = (c.req.query("updated_since") ?? "").trim();
    const includeCompleted = c.req.query("include_completed") === "1";

    const whereClauses: string[] = [];
    const params: unknown[] = [];
    if (!includeCompleted) {
      whereClauses.push("pick_status != 'picked'");
    }
    if (updatedSince) {
      whereClauses.push("updated_at >= ?");
      params.push(updatedSince);
    }
    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";

    const rowsRes = await c.env.DB.prepare(
      `SELECT pick_item_id, order_code, mhw_sku, zone_code, stall_code,
              packs_requested, packs_picked, pcs_per_pack, pick_status,
              proof_r2_key, updated_at
         FROM ios_pick_items
         ${whereSql}
        ORDER BY updated_at DESC
        LIMIT 300`,
    )
      .bind(...params)
      .all<{
        pick_item_id: string;
        order_code: string;
        mhw_sku: string;
        zone_code: string;
        stall_code: string;
        packs_requested: number;
        packs_picked: number;
        pcs_per_pack: number;
        pick_status: string;
        proof_r2_key: string | null;
        updated_at: string;
      }>();

    const rawItems = rowsRes.results ?? [];
    const skusUpper = Array.from(
      new Set(rawItems.map((r) => r.mhw_sku.trim().toUpperCase()).filter(Boolean)),
    );

    const productBySku = new Map<
      string,
      { name_pl: string; name: string; image_url: string; pack_price: number; pack_size: number }
    >();
    const supplierBySku = new Map<
      string,
      { hala: string; booth: string; pack_price: number; pack_size: number }
    >();

    // Chunked lookups via d1-guard queryInListSafe (<= 90 bound parameters per D1 SQL query)
    const prodRows = await queryInListSafe<{
      sku_u: string;
      name: string;
      name_pl: string;
      image_url: string;
      pack_price: number;
      pack_size: number;
    }>(c.env.DB, {
      buildSql: (ph) =>
        `SELECT UPPER(TRIM(sku)) AS sku_u, name, COALESCE(name_pl, '') AS name_pl,
                image_url, pack_price, pack_size
           FROM products
          WHERE UPPER(TRIM(sku)) IN (${ph})`,
      inValues: skusUpper,
    });
    for (const p of prodRows) {
      if (p.sku_u && !productBySku.has(p.sku_u)) {
        productBySku.set(p.sku_u, {
          name_pl: p.name_pl || p.name,
          name: p.name,
          image_url: p.image_url || "",
          pack_price: Number(p.pack_price) || 0,
          pack_size: Math.max(1, Number(p.pack_size) || 1),
        });
      }
    }

    try {
      const supRows = await queryInListSafe<{
        sku_u: string;
        hala: string;
        booth: string;
        pack_price: number;
        pack_size: number;
      }>(c.env.DB, {
        buildSql: (ph) =>
          `SELECT UPPER(TRIM(o.supplier_sku)) AS sku_u,
                  COALESCE(s.hala, '') AS hala,
                  COALESCE(s.booth, '') AS booth,
                  o.pack_price,
                  o.pack_size
             FROM supplier_offers o
             LEFT JOIN suppliers s ON s.id = o.supplier_id
            WHERE o.is_archived = 0
              AND UPPER(TRIM(o.supplier_sku)) IN (${ph})
            ORDER BY o.scraped_at DESC`,
        inValues: skusUpper,
      });
      for (const s of supRows) {
        if (s.sku_u && !supplierBySku.has(s.sku_u)) {
          supplierBySku.set(s.sku_u, {
            hala: s.hala || "",
            booth: s.booth || "",
            pack_price: Number(s.pack_price) || 0,
            pack_size: Math.max(1, Number(s.pack_size) || 1),
          });
        }
      }
    } catch {
      // Optional supplier enrichment
    }

    const enriched = rawItems.map((row) => {
      const skuKey = row.mhw_sku.trim().toUpperCase();
      const prod = productBySku.get(skuKey);
      const sup = supplierBySku.get(skuKey);

      const zoneMeta = getWolkaZoneMeta(row.zone_code || sup?.hala || "UNASSIGNED");
      const stallCode =
        row.stall_code && row.stall_code !== "UNKNOWN"
          ? row.stall_code
          : sup?.booth
            ? resolveWolkaZoneAndStall("", zoneMeta.code, sup.booth).stallCode
            : "UNKNOWN";

      const baseItem = {
        pick_item_id: row.pick_item_id,
        order_code: row.order_code,
        mhw_sku: row.mhw_sku,
        name_pl: sanitizePushText(prod?.name_pl || prod?.name || row.mhw_sku, 140),
        image_url: safeProductImageUrl(prod?.image_url || "", row.mhw_sku),
        zone_code: zoneMeta.code,
        opening_slot: zoneMeta.slot,
        stall_code: stallCode,
        packs_requested: Number(row.packs_requested),
        packs_picked: Number(row.packs_picked),
        pcs_per_pack: Number(row.pcs_per_pack) || prod?.pack_size || 1,
        pick_status: row.pick_status,
        proof_r2_key: row.proof_r2_key,
        updated_at: row.updated_at,
      };

      if (role === "admin") {
        const unitCostNetto =
          sup && sup.pack_price > 0
            ? Math.round((sup.pack_price / Math.max(1, sup.pack_size)) * 100) / 100
            : null;
        const sellPack = prod && prod.pack_price > 0 ? prod.pack_price : null;
        const estimatedMarginPln =
          sellPack !== null && sup && sup.pack_price > 0
            ? Math.round((sellPack - sup.pack_price) * Number(row.packs_requested) * 100) / 100
            : null;
        return {
          ...baseItem,
          unit_cost_netto: unitCostNetto,
          estimated_margin_pln: estimatedMarginPln,
        };
      }

      return baseItem;
    });

    enriched.sort(comparePickRouteItems);

    const zonesSummaryMap = new Map<string, { zone_code: string; opening_slot: string; items_count: number; packs_requested: number }>();
    for (const item of enriched) {
      const existing = zonesSummaryMap.get(item.zone_code);
      if (existing) {
        existing.items_count += 1;
        existing.packs_requested += item.packs_requested;
      } else {
        zonesSummaryMap.set(item.zone_code, {
          zone_code: item.zone_code,
          opening_slot: item.opening_slot,
          items_count: 1,
          packs_requested: item.packs_requested,
        });
      }
    }

    const payload = {
      ok: true,
      role,
      total_items: enriched.length,
      zones: Array.from(zonesSummaryMap.values()),
      items: enriched,
    };

    const digest = await sha256Hex(JSON.stringify(payload));
    const etag = `"${digest.slice(0, 32)}"`;
    c.header("ETag", etag);

    const ifNoneMatch = (c.req.header("If-None-Match") ?? "").trim();
    const normalizedInm = ifNoneMatch.replace(/^W\//i, "");
    if (ifNoneMatch && (ifNoneMatch === etag || normalizedInm === etag)) {
      return new Response(null, {
        status: 304,
        headers: {
          ETag: etag,
          "Cache-Control": "private, no-cache",
          "X-Robots-Tag": "noindex, nofollow",
          "X-Content-Type-Options": "nosniff",
          "X-Frame-Options": "DENY",
        },
      });
    }

    return c.json(payload);
  });

  // --------------------------------------------------------------------------
  // 4. PATCH /api/ios/v1/pick-items/:itemId (`picker` | `admin`, mandatory Idempotency-Key)
  // --------------------------------------------------------------------------
  router.patch("/pick-items/:itemId", async (c) => {
    const itemId = (c.req.param("itemId") ?? "").trim();
    if (!SAFE_ID_RE.test(itemId)) {
      return c.json({ ok: false, error: "INVALID_ITEM_ID" }, 400);
    }

    return withIosIdempotency(
      c,
      { required: true, endpoint: `PATCH:/api/ios/v1/pick-items/${itemId}` },
      async () => {
        const role = c.get("iosRole");
        let body: Record<string, unknown>;
        try {
          body = (await c.req.json()) as Record<string, unknown>;
        } catch {
          return { status: 400, body: { ok: false, error: "INVALID_JSON" } };
        }

        const nextStatus = typeof body.pick_status === "string" ? body.pick_status.trim() : "";
        if (
          nextStatus !== "picked" &&
          nextStatus !== "partial" &&
          nextStatus !== "stall_out_of_stock"
        ) {
          return {
            status: 400,
            body: {
              ok: false,
              error: "INVALID_PICK_STATUS",
              allowed: ["picked", "partial", "stall_out_of_stock"],
            },
          };
        }

        const existing = await c.env.DB.prepare(
          `SELECT pick_item_id, order_code, mhw_sku, zone_code, stall_code,
                  packs_requested, packs_picked, pcs_per_pack, pick_status, proof_r2_key
             FROM ios_pick_items
            WHERE pick_item_id = ?`,
        )
          .bind(itemId)
          .first<{
            pick_item_id: string;
            order_code: string;
            mhw_sku: string;
            zone_code: string;
            stall_code: string;
            packs_requested: number;
            packs_picked: number;
            pcs_per_pack: number;
            pick_status: string;
            proof_r2_key: string | null;
          }>();

        if (!existing) {
          return { status: 404, body: { ok: false, error: "PICK_ITEM_NOT_FOUND" } };
        }

        let packsPicked = existing.packs_picked;
        if (body.packs_picked !== undefined && body.packs_picked !== null) {
          const parsed = Math.floor(Number(body.packs_picked));
          if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100_000) {
            return { status: 400, body: { ok: false, error: "INVALID_PACKS_PICKED" } };
          }
          packsPicked = parsed;
        } else if (nextStatus === "picked") {
          packsPicked = existing.packs_requested;
        }

        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();

        if (nextStatus === "stall_out_of_stock") {
          const alertId = `alrt_${nowMs}_${crypto.randomUUID().slice(0, 8)}`;
          const alertDedup = `STALL_OOS|${existing.mhw_sku.toUpperCase()}|${existing.order_code}`.slice(0, 200);
          const alertTitle = sanitizePushText(
            `Brak towaru na boksie: ${existing.mhw_sku} (${existing.zone_code} ${existing.stall_code})`,
            180,
          );
          const alertPayload = JSON.stringify({
            sku: existing.mhw_sku,
            order_code: existing.order_code,
            zone_code: existing.zone_code,
            stall_code: existing.stall_code,
            reported_by_role: role,
          });

          await safeBatch(c.env.DB, [
            c.env.DB.prepare(
              `UPDATE ios_pick_items
                  SET pick_status = 'stall_out_of_stock',
                      packs_picked = ?,
                      updated_by_role = ?,
                      updated_at = ?
                WHERE pick_item_id = ?`,
            ).bind(packsPicked, role, nowIso, itemId),
            c.env.DB.prepare(
              `UPDATE products
                  SET is_published = 0,
                      is_archived = 1,
                      stock = 'Wyprzedany',
                      stock_status = 'HẾT HÀNG',
                      updated_at = ?
                WHERE UPPER(TRIM(sku)) = UPPER(TRIM(?))`,
            ).bind(nowMs, existing.mhw_sku),
            c.env.DB.prepare(
              `INSERT INTO admin_alerts
                (id, dedup_key, severity, event_type, title, payload_json, occurrence_count, status, created_at, updated_at)
               VALUES (?, ?, 'warn', 'OPS_FAILURE', ?, ?, 1, 'open', ?, ?)
               ON CONFLICT(dedup_key) DO UPDATE SET
                 severity = excluded.severity,
                 title = excluded.title,
                 payload_json = excluded.payload_json,
                 occurrence_count = admin_alerts.occurrence_count + 1,
                 status = 'open',
                 updated_at = excluded.updated_at`,
            ).bind(alertId, alertDedup, alertTitle, alertPayload, nowMs, nowMs),
            buildEnqueuePushStatement(c.env.DB, {
              dedupKey: `STALL_OUT_OF_STOCK:${existing.pick_item_id}:${existing.mhw_sku}`,
              eventType: "STALL_OUT_OF_STOCK",
              targetRole: "admin",
              collapseId: `oos-${existing.mhw_sku}`,
              interruptionLevel: "time-sensitive",
              titleText: `Brak na boksie: ${existing.mhw_sku}`,
              bodySafe: `SKU ${existing.mhw_sku} (${existing.zone_code} ${existing.stall_code}) wyprzedany — ukryto w katalogu.`,
              deepLink: `mixhurt://radar/sku/${existing.mhw_sku}`,
              nowIso,
            }),
          ]);

          if (c.env.CHAT_KV) {
            try {
              await c.env.CHAT_KV.delete(`sku:${existing.mhw_sku.toUpperCase()}`);
            } catch {
              // Best-effort KV cache eviction
            }
          }
          if (options.onCatalogMutated) {
            await options.onCatalogMutated([existing.mhw_sku]);
          }
          safeWaitUntil(c, flushPushOutbox(c.env, 15, { fetchImpl: options.fetchImpl }));
        } else {
          await c.env.DB.prepare(
            `UPDATE ios_pick_items
                SET pick_status = ?,
                    packs_picked = ?,
                    updated_by_role = ?,
                    updated_at = ?
              WHERE pick_item_id = ?`,
          )
            .bind(nextStatus, packsPicked, role, nowIso, itemId)
            .run();
        }

        return {
          status: 200,
          body: {
            ok: true,
            item: {
              pick_item_id: existing.pick_item_id,
              order_code: existing.order_code,
              mhw_sku: existing.mhw_sku,
              zone_code: existing.zone_code,
              stall_code: existing.stall_code,
              packs_requested: existing.packs_requested,
              packs_picked: packsPicked,
              pick_status: nextStatus,
              updated_by_role: role,
              updated_at: nowIso,
            },
            catalog_hidden: nextStatus === "stall_out_of_stock",
          },
        };
      },
    );
  });

  // --------------------------------------------------------------------------
  // 5. POST /api/ios/v1/stall-sync/:sku (`picker` 48h sync | `admin` + cost/floor)
  // --------------------------------------------------------------------------
  router.post("/stall-sync/:sku", async (c) => {
    const rawSku = (c.req.param("sku") ?? "").trim();
    if (!rawSku || rawSku.length > 80) {
      return c.json({ ok: false, error: "INVALID_SKU" }, 400);
    }

    return withIosIdempotency(
      c,
      { required: false, endpoint: `POST:/api/ios/v1/stall-sync/${rawSku.toUpperCase()}` },
      async () => {
        const role = c.get("iosRole");
        let body: Record<string, unknown> = {};
        const rawText = await c.req.text();
        if (rawText.trim()) {
          try {
            body = JSON.parse(rawText) as Record<string, unknown>;
          } catch {
            return { status: 400, body: { ok: false, error: "INVALID_JSON" } };
          }
        }

        const hasCostUpdate =
          body.supplier_unit_netto !== undefined && body.supplier_unit_netto !== null;
        if (hasCostUpdate && role !== "admin") {
          return {
            status: 403,
            body: {
              ok: false,
              error: "ADMIN_SCOPE_REQUIRED",
              message: "Aktualizacja supplier_unit_netto wymaga klucza administratora.",
            },
          };
        }

        const product = await c.env.DB.prepare(
          `SELECT id, sku, name, pack_size, pack_price, min_floor_price
             FROM products
            WHERE UPPER(TRIM(sku)) = UPPER(TRIM(?))
            LIMIT 1`,
        )
          .bind(rawSku)
          .first<{
            id: string;
            sku: string;
            name: string;
            pack_size: number;
            pack_price: number;
            min_floor_price: number | null;
          }>();

        if (!product) {
          return { status: 404, body: { ok: false, error: "SKU_NOT_FOUND" } };
        }

        const nowMs = Date.now();
        const batch: D1PreparedStatement[] = [];
        let updatedFloor: number | null = product.min_floor_price ?? null;
        let floorBreachAlert = false;

        if (hasCostUpdate) {
          const supplierUnitNetto = Number(body.supplier_unit_netto);
          if (!Number.isFinite(supplierUnitNetto) || supplierUnitNetto <= 0 || supplierUnitNetto > 100_000) {
            return { status: 400, body: { ok: false, error: "INVALID_SUPPLIER_UNIT_NETTO" } };
          }
          const packSize = Math.max(1, Number(product.pack_size) || 1);
          const packCostNetto = Math.round(supplierUnitNetto * packSize * 100) / 100;

          const explicitFloorRaw =
            body.min_floor_price !== undefined && body.min_floor_price !== null
              ? Number(body.min_floor_price)
              : null;
          if (explicitFloorRaw !== null && (!Number.isFinite(explicitFloorRaw) || explicitFloorRaw <= 0)) {
            return { status: 400, body: { ok: false, error: "INVALID_MIN_FLOOR_PRICE" } };
          }

          updatedFloor =
            explicitFloorRaw !== null
              ? Math.max(Math.round(explicitFloorRaw * 100) / 100, packCostNetto)
              : Math.max(Number(product.min_floor_price ?? 0), packCostNetto);

          floorBreachAlert = Number(product.pack_price) < updatedFloor;

          batch.push(
            c.env.DB.prepare(
              `UPDATE products
                  SET last_synced_at = ?,
                      is_archived = 0,
                      min_floor_price = ?,
                      updated_at = ?
                WHERE id = ?`,
            ).bind(nowMs, updatedFloor, nowMs, product.id),
            c.env.DB.prepare(
              `UPDATE supplier_offers
                  SET pack_price = ?, scraped_at = ?, is_archived = 0
                WHERE UPPER(TRIM(supplier_sku)) = UPPER(TRIM(?))`,
            ).bind(packCostNetto, nowMs, product.sku),
            c.env.DB.prepare(
              `INSERT INTO admin_audit_log (id, action, details_json, performed_by, created_at)
               VALUES (?, 'IOS_STALL_SYNC_PRICE', ?, 'ios_admin', ?)`,
            ).bind(
              `aud_${nowMs}_${crypto.randomUUID().slice(0, 8)}`,
              JSON.stringify({
                sku: product.sku,
                pack_size: packSize,
                pack_cost_netto: packCostNetto,
                min_floor_price: updatedFloor,
                floor_breach_alert: floorBreachAlert,
              }),
              Math.floor(nowMs / 1000),
            ),
          );

          if (floorBreachAlert) {
            const alertId = `alrt_${nowMs}_${crypto.randomUUID().slice(0, 8)}`;
            const dedupKey = `FLOOR_BREACH|IOS|${product.sku.toUpperCase()}`.slice(0, 200);
            const title = `Cena sprzedaży poniżej progu minimalnego: ${product.sku}`;
            batch.push(
              c.env.DB.prepare(
                `INSERT INTO admin_alerts
                  (id, dedup_key, severity, event_type, title, payload_json, occurrence_count, status, created_at, updated_at)
                 VALUES (?, ?, 'warn', 'OPS_FAILURE', ?, ?, 1, 'open', ?, ?)
                 ON CONFLICT(dedup_key) DO UPDATE SET
                   severity = excluded.severity,
                   title = excluded.title,
                   payload_json = excluded.payload_json,
                   occurrence_count = admin_alerts.occurrence_count + 1,
                   status = 'open',
                   updated_at = excluded.updated_at`,
              ).bind(
                alertId,
                dedupKey,
                title,
                JSON.stringify({
                  sku: product.sku,
                  pack_price: product.pack_price,
                  min_floor_price: updatedFloor,
                }),
                nowMs,
                nowMs,
              ),
            );
          }
        } else {
          batch.push(
            c.env.DB.prepare(
              `UPDATE products
                  SET last_synced_at = ?, is_archived = 0, updated_at = ?
                WHERE id = ?`,
            ).bind(nowMs, nowMs, product.id),
            c.env.DB.prepare(
              `UPDATE supplier_offers
                  SET scraped_at = ?
                WHERE UPPER(TRIM(supplier_sku)) = UPPER(TRIM(?))`,
            ).bind(nowMs, product.sku),
          );
        }

        await safeBatch(c.env.DB, batch);
        if (options.onCatalogMutated) {
          await options.onCatalogMutated([product.id, product.sku]);
        }

        return {
          status: 200,
          body: {
            ok: true,
            sku: product.sku,
            last_synced_at: nowMs,
            ...(role === "admin"
              ? {
                  min_floor_price: updatedFloor,
                  floor_breach_alert: floorBreachAlert,
                }
              : {}),
          },
        };
      },
    );
  });

  // --------------------------------------------------------------------------
  // 6. POST /api/ios/v1/media/quick-proof (`picker` | `admin`, mandatory Idempotency-Key)
  // --------------------------------------------------------------------------
  router.post("/media/quick-proof", async (c) => {
    return withIosIdempotency(
      c,
      { required: true, endpoint: "POST:/api/ios/v1/media/quick-proof" },
      async () => {
        const role = c.get("iosRole");
        const contentType = (c.req.header("Content-Type") ?? "").toLowerCase();

        let orderCode = "";
        let pickItemId = "";
        let imageBytes: Uint8Array | null = null;

        if (contentType.includes("multipart/form-data")) {
          let form: FormData;
          try {
            form = await c.req.formData();
          } catch {
            return { status: 400, body: { ok: false, error: "INVALID_MULTIPART" } };
          }
          orderCode = String(form.get("order_code") ?? "").trim();
          pickItemId = String(form.get("pick_item_id") ?? "").trim();
          const fileEntry = form.get("file");
          if (!fileEntry || typeof fileEntry === "string") {
            return { status: 400, body: { ok: false, error: "FILE_REQUIRED" } };
          }
          const ab = await (fileEntry as Blob).arrayBuffer();
          imageBytes = new Uint8Array(ab);
        } else {
          let body: Record<string, unknown>;
          try {
            body = (await c.req.json()) as Record<string, unknown>;
          } catch {
            return { status: 400, body: { ok: false, error: "INVALID_JSON" } };
          }
          orderCode = typeof body.order_code === "string" ? body.order_code.trim() : "";
          pickItemId = typeof body.pick_item_id === "string" ? body.pick_item_id.trim() : "";
          const b64 = typeof body.image_base64 === "string" ? body.image_base64.trim() : "";
          if (!b64) {
            return { status: 400, body: { ok: false, error: "IMAGE_BASE64_REQUIRED" } };
          }
          try {
            imageBytes = decodeBase64ToBytes(b64);
          } catch {
            return { status: 400, body: { ok: false, error: "INVALID_BASE64" } };
          }
        }

        if (!orderCode || !/^[A-Za-z0-9_-]{2,64}$/.test(orderCode)) {
          return { status: 400, body: { ok: false, error: "INVALID_ORDER_CODE" } };
        }
        if (pickItemId && !SAFE_ID_RE.test(pickItemId)) {
          return { status: 400, body: { ok: false, error: "INVALID_PICK_ITEM_ID" } };
        }
        if (!imageBytes || imageBytes.byteLength === 0) {
          return { status: 400, body: { ok: false, error: "EMPTY_IMAGE" } };
        }
        const bucket = c.env.MEDIA_BUCKET;
        if (!bucket) {
          return { status: 503, body: { ok: false, error: "R2_BUCKET_UNAVAILABLE" } };
        }

        const safeOrder = orderCode.replace(/[^A-Za-z0-9_-]/g, "");
        const allowedProofMimes: ReadonlySet<AllowedImageMime> = new Set([
          "image/jpeg",
          "image/webp",
        ]);
        const nowIso = new Date().toISOString();

        try {
          const uploaded = await uploadMediaAndPersist(
            {
              DB: c.env.DB,
              MEDIA_BUCKET: bucket,
              PUBLIC_MEDIA_BASE_URL: c.env.PUBLIC_MEDIA_BASE_URL,
            },
            {
              bytes: imageBytes,
              maxBytes: MAX_PROOF_IMAGE_BYTES,
              allowedMimes: allowedProofMimes,
              keyPrefix: `warehouse-proofs/${safeOrder}`,
              cacheControl: "private, max-age=31536000, immutable",
              customMetadata: {
                orderCode: safeOrder,
                uploadedByRole: role,
              },
              persistToD1: pickItemId
                ? ({ objectKey }) => [
                    c.env.DB.prepare(
                      `UPDATE ios_pick_items
                          SET proof_r2_key = ?, updated_by_role = ?, updated_at = ?
                        WHERE pick_item_id = ?`,
                    ).bind(objectKey, role, nowIso, pickItemId),
                  ]
                : undefined,
            },
          );

          return {
            status: 201,
            body: {
              ok: true,
              proof_r2_key: uploaded.objectKey,
              order_code: safeOrder,
              pick_item_id: pickItemId || null,
              content_type: uploaded.contentType,
              bytes: uploaded.byteSize,
            },
          };
        } catch (err) {
          if (err instanceof MediaValidationError) {
            if (err.code === "PAYLOAD_TOO_LARGE") {
              return {
                status: 413,
                body: {
                  ok: false,
                  error: "PAYLOAD_TOO_LARGE",
                  max_bytes: MAX_PROOF_IMAGE_BYTES,
                  actual_bytes: imageBytes.byteLength,
                },
              };
            }
            if (err.code === "UNSUPPORTED_MEDIA_TYPE" || err.code === "MIME_MAGIC_MISMATCH") {
              return {
                status: 415,
                body: {
                  ok: false,
                  error: "UNSUPPORTED_MEDIA_TYPE",
                  allowed: ["image/jpeg", "image/webp"],
                },
              };
            }
            return {
              status: err.status,
              body: { ok: false, error: err.code },
            };
          }
          throw err;
        }
      },
    );
  });

  // --------------------------------------------------------------------------
  // 7. GET /api/ios/v1/radar (`admin` ONLY)
  // --------------------------------------------------------------------------
  router.get("/radar", async (c) => {
    if (c.get("iosRole") !== "admin") {
      return c.json({ ok: false, error: "ADMIN_SCOPE_REQUIRED" }, 403);
    }

    const nowMs = Date.now();
    const warning36hCutoff = nowMs - 36 * 3600_000;
    const sevenDaysCutoff = nowMs - 7 * 24 * 3600_000;

    const [
      pendingOrdersRow,
      zonesRes,
      expiringRes,
      pausedRes,
      cipherRes,
      handoverRow,
      revenueRes,
    ] = await Promise.all([
      c.env.DB.prepare(
        `SELECT COUNT(*) AS n
           FROM orders
          WHERE status IN ('Nowe', 'new', 'confirmed', 'pending')`,
      ).first<{ n: number }>(),
      c.env.DB.prepare(
        `SELECT zone_code,
                COUNT(*) AS lines_count,
                COALESCE(SUM(packs_requested), 0) AS packs_requested,
                COALESCE(SUM(packs_picked), 0) AS packs_picked
           FROM ios_pick_items
          WHERE pick_status != 'picked'
          GROUP BY zone_code`,
      ).all<{
        zone_code: string;
        lines_count: number;
        packs_requested: number;
        packs_picked: number;
      }>(),
      c.env.DB.prepare(
        `SELECT sku, name, last_synced_at
           FROM products
          WHERE is_archived = 0
            AND is_published = 1
            AND last_synced_at IS NOT NULL
            AND last_synced_at < ?
          ORDER BY last_synced_at ASC
          LIMIT 30`,
      )
        .bind(warning36hCutoff)
        .all<{ sku: string; name: string; last_synced_at: number }>(),
      c.env.DB.prepare(
        `SELECT domain, paused_antibot, paused, pause_reason, last_page, updated_at
           FROM scraper_checkpoints
          WHERE paused_antibot = 1 OR paused = 1
          ORDER BY updated_at DESC
          LIMIT 30`,
      ).all<{
        domain: string;
        paused_antibot: number;
        paused: number;
        pause_reason: string;
        last_page: number;
        updated_at: number;
      }>(),
      c.env.DB.prepare(
        `SELECT id, cipher_method, status, created_at, updated_at
           FROM domain_cipher_rules
          WHERE status = 'proposed_needs_approval'
          ORDER BY created_at DESC
          LIMIT 30`,
      ).all<{
        id: string;
        cipher_method: string;
        status: string;
        created_at: number;
        updated_at: number;
      }>(),
      c.env.DB.prepare(
        `SELECT COUNT(*) AS n
           FROM admin_alerts
          WHERE status = 'open'
            AND event_type = 'HANDOVER'`,
      ).first<{ n: number }>(),
      c.env.DB.prepare(
        `SELECT COUNT(*) AS orders_count,
                COALESCE(SUM(total_cartons), 0) AS total_cartons,
                COALESCE(SUM(total_pln), 0) AS revenue_pln
           FROM orders
          WHERE created_at >= ?`,
      )
        .bind(sevenDaysCutoff)
        .first<{ orders_count: number; total_cartons: number; revenue_pln: number }>(),
    ]);

    const packsByZone = (zonesRes.results ?? [])
      .map((z) => {
        const meta = getWolkaZoneMeta(z.zone_code);
        return {
          zone_code: meta.code,
          opening_slot: meta.slot,
          lines_count: Number(z.lines_count) || 0,
          packs_requested: Number(z.packs_requested) || 0,
          packs_picked: Number(z.packs_picked) || 0,
          _rank: meta.rank,
        };
      })
      .sort((a, b) => a._rank - b._rank)
      .map(({ _rank: _ignored, ...rest }) => rest);

    const expiringSkus = (expiringRes.results ?? []).map((row) => ({
      sku: row.sku,
      name: sanitizePushText(row.name, 120),
      last_synced_at: row.last_synced_at,
      hours_since_sync: Math.round(((nowMs - Number(row.last_synced_at)) / 3600_000) * 10) / 10,
    }));

    // Mask source domain into an opaque source_id so none of the 16 supplier domains leak
    const pausedAntibotSources = await Promise.all(
      (pausedRes.results ?? []).map(async (row) => {
        const hash = (await sha256Hex(String(row.domain || "").toLowerCase())).slice(0, 12);
        return {
          source_id: `src_${hash}`,
          paused_antibot: Number(row.paused_antibot) || 0,
          paused: Number(row.paused) || 0,
          pause_reason: sanitizePushText(row.pause_reason || "", 100),
          last_page: Number(row.last_page) || 1,
          updated_at: row.updated_at,
        };
      }),
    );

    const revenuePln = Math.round((Number(revenueRes?.revenue_pln) || 0) * 100) / 100;
    // Conservative 18% net margin estimate when wholesale cost rows are sparse
    const estimatedNetProfitPln = Math.round(revenuePln * 0.18 * 100) / 100;

    return c.json({
      ok: true,
      pending_orders_count: Number(pendingOrdersRow?.n ?? 0),
      packs_by_zone: packsByZone,
      expiring_skus_48h: expiringSkus,
      paused_antibot_sources: pausedAntibotSources,
      pending_cipher_rules: cipherRes.results ?? [],
      open_handover_alerts_count: Number(handoverRow?.n ?? 0),
      summary_7d: {
        orders_count: Number(revenueRes?.orders_count ?? 0),
        total_cartons: Number(revenueRes?.total_cartons ?? 0),
        revenue_netto_pln: revenuePln,
        estimated_net_profit_pln: estimatedNetProfitPln,
      },
    });
  });

  // --------------------------------------------------------------------------
  // 8. POST /api/ios/v1/cipher/:ruleId/decision (`admin` ONLY, mandatory Idempotency-Key)
  // --------------------------------------------------------------------------
  router.post("/cipher/:ruleId/decision", async (c) => {
    if (c.get("iosRole") !== "admin") {
      return c.json({ ok: false, error: "ADMIN_SCOPE_REQUIRED" }, 403);
    }

    const ruleId = (c.req.param("ruleId") ?? "").trim();
    if (!SAFE_ID_RE.test(ruleId)) {
      return c.json({ ok: false, error: "INVALID_RULE_ID" }, 400);
    }

    return withIosIdempotency(
      c,
      { required: true, endpoint: `POST:/api/ios/v1/cipher/${ruleId}/decision` },
      async () => {
        let body: Record<string, unknown>;
        try {
          body = (await c.req.json()) as Record<string, unknown>;
        } catch {
          return { status: 400, body: { ok: false, error: "INVALID_JSON" } };
        }

        const decision = typeof body.decision === "string" ? body.decision.trim().toLowerCase() : "";
        if (decision !== "approved" && decision !== "rejected") {
          return {
            status: 400,
            body: { ok: false, error: "INVALID_DECISION", allowed: ["approved", "rejected"] },
          };
        }
        const note = typeof body.note === "string" ? sanitizePushText(body.note, 200) : "";
        const isActive = decision === "approved" ? 1 : 0;
        const nowMs = Date.now();

        const updateRes = await c.env.DB.prepare(
          `UPDATE domain_cipher_rules
              SET status = ?, is_active = ?, updated_at = ?
            WHERE id = ?`,
        )
          .bind(decision, isActive, nowMs, ruleId)
          .run();

        if ((updateRes.meta?.changes ?? 0) === 0) {
          return { status: 404, body: { ok: false, error: "CIPHER_RULE_NOT_FOUND" } };
        }

        await writeIosAuditLog(
          c.env.DB,
          "IOS_CIPHER_DECISION",
          { rule_id: ruleId, decision, is_active: isActive, note },
          "ios_admin",
        );

        return {
          status: 200,
          body: {
            ok: true,
            rule_id: ruleId,
            decision,
            is_active: isActive,
          },
        };
      },
    );
  });

  // --------------------------------------------------------------------------
  // 9. POST /api/ios/v1/handover/:senderId/release (`admin` ONLY)
  // --------------------------------------------------------------------------
  router.post("/handover/:senderId/release", async (c) => {
    if (c.get("iosRole") !== "admin") {
      return c.json({ ok: false, error: "ADMIN_SCOPE_REQUIRED" }, 403);
    }

    const senderId = (c.req.param("senderId") ?? "").trim();
    if (!SAFE_ID_RE.test(senderId)) {
      return c.json({ ok: false, error: "INVALID_SENDER_ID" }, 400);
    }

    let kvCleared = false;
    if (c.env.CHAT_KV) {
      try {
        await c.env.CHAT_KV.delete(`handover:${senderId}`);
        kvCleared = true;
      } catch {
        // Best-effort KV delete
      }
    }

    const nowMs = Date.now();
    const auditId = `aud_${nowMs}_${crypto.randomUUID().slice(0, 8)}`;
    const senderHash = (await sha256Hex(senderId)).slice(0, 16);
    const likePattern = `%${senderId}%`;

    const [takeoverRes, alertsRes] = await safeBatch(c.env.DB, [
      c.env.DB.prepare(
        `DELETE FROM messenger_human_takeover WHERE sender_id = ?`,
      ).bind(senderId),
      c.env.DB.prepare(
        `UPDATE admin_alerts
            SET status = 'resolved', resolved_at = ?, updated_at = ?
          WHERE status IN ('open', 'ack')
            AND event_type = 'HANDOVER'
            AND (dedup_key LIKE ? OR payload_json LIKE ?)`,
      ).bind(nowMs, nowMs, likePattern, likePattern),
      c.env.DB.prepare(
        `INSERT INTO admin_audit_log (id, action, details_json, performed_by, created_at)
         VALUES (?, 'IOS_HANDOVER_RELEASE', ?, 'ios_admin', ?)`,
      ).bind(
        auditId,
        JSON.stringify({ sender_hash: senderHash, kv_cleared: kvCleared }),
        Math.floor(nowMs / 1000),
      ),
    ]);

    return c.json({
      ok: true,
      sender_id: senderId,
      kv_cleared: kvCleared,
      d1_takeover_cleared: (takeoverRes.meta?.changes ?? 0) > 0,
      alerts_resolved: alertsRes.meta?.changes ?? 0,
    });
  });

  return router;
}
