import { beforeEach, describe, expect, it } from "vitest";
import { BLOCKED_SUPPLIER_DOMAINS } from "../worker/ingestDomainGuard";
import {
  APNS_JWT_KV_KEY,
  APNS_MAX_PAYLOAD_BYTES,
  authenticateInternalBot,
  authenticateIosRequest,
  buildApnsAlertPayload,
  flushPushOutbox,
  getOrSignApnsJwt,
  resetApnsJwtCache,
  sanitizePushText,
  type IosApnsEnv,
  type PushOutboxJob,
} from "../worker/iosApns";

const ADMIN_KEY = "mhw_admin_test_key_2026_99999999";
const PICKER_KEY = "mhw_picker_test_key_2026_8888888";
const MCP_KEY = "mhw_mcp_readonly_key_2026_777777";
const BOT_TOKEN = "mhw_bot_internal_token_2026_6666";

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const padded =
    b64url.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - (b64url.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function generateEphemeralP8KeyPair(): Promise<{
  p8Pem: string;
  p8Escaped: string;
  publicKey: CryptoKey;
}> {
  const pair = (await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const pkcs8 = (await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer;
  const b64 = bytesToBase64(new Uint8Array(pkcs8));
  const lines = b64.match(/.{1,64}/g) ?? [b64];
  const p8Pem = [
    "-----BEGIN PRIVATE KEY-----",
    ...lines,
    "-----END PRIVATE KEY-----",
  ].join("\n");
  const p8Escaped = p8Pem.replace(/\n/g, "\\n");
  return { p8Pem, p8Escaped, publicKey: pair.publicKey };
}

function createMockKv() {
  const store = new Map<string, { value: string; ttl?: number }>();
  let putCount = 0;
  let getCount = 0;
  let deleteCount = 0;

  const kv = {
    async get(key: string) {
      getCount += 1;
      return store.get(key)?.value ?? null;
    },
    async put(key: string, value: string, opts?: { expirationTtl?: number }) {
      putCount += 1;
      store.set(key, { value, ttl: opts?.expirationTtl });
    },
    async delete(key: string) {
      deleteCount += 1;
      store.delete(key);
    },
  } as unknown as KVNamespace;

  return {
    kv,
    store,
    stats: () => ({ putCount, getCount, deleteCount }),
  };
}

interface MockDevice {
  device_id: string;
  role_scope: "picker" | "admin";
  apns_token: string;
  apns_env: "sandbox" | "production";
  subscribed_topics: string;
  is_active: number;
}

function createMockD1ForOutbox(initial: {
  devices: MockDevice[];
  jobs: PushOutboxJob[];
}) {
  const devices = initial.devices.map((d) => ({ ...d }));
  const jobs = initial.jobs.map((j) => ({ ...j }));

  function makeStatement(sql: string, params: unknown[] = []): D1PreparedStatement {
    const stmt = {
      _sql: sql,
      _params: params,
      bind(...nextParams: unknown[]) {
        return makeStatement(sql, nextParams);
      },
      async all<T>() {
        const norm = sql.replace(/\s+/g, " ").trim();
        if (norm.startsWith("SELECT id, dedup_key, event_type")) {
          const nowIso = String(params[0] ?? "");
          const limit = Number(params[1] ?? 15);
          const matched = jobs
            .filter((j) => j.status === "pending" && j.next_retry_at <= nowIso)
            .slice(0, limit);
          return { results: matched as unknown as T[], success: true, meta: {} };
        }
        if (norm.startsWith("SELECT device_id, role_scope, apns_token")) {
          const matched = devices.filter((d) => d.is_active === 1);
          return { results: matched as unknown as T[], success: true, meta: {} };
        }
        return { results: [] as T[], success: true, meta: {} };
      },
      async run() {
        const norm = sql.replace(/\s+/g, " ").trim();
        if (norm.startsWith("UPDATE ios_devices SET is_active = 0 WHERE device_id = ?")) {
          const deviceId = String(params[0] ?? "");
          const dev = devices.find((d) => d.device_id === deviceId);
          if (dev) dev.is_active = 0;
          return { success: true, meta: { changes: dev ? 1 : 0 } };
        }
        if (norm.startsWith("UPDATE push_outbox SET status = 'sent', last_error = 'NO_MATCHING_DEVICES'")) {
          const id = Number(params[0]);
          const job = jobs.find((j) => j.id === id);
          if (job) {
            job.status = "sent";
            job.last_error = "NO_MATCHING_DEVICES";
          }
          return { success: true, meta: { changes: job ? 1 : 0 } };
        }
        if (norm.startsWith("UPDATE push_outbox SET status = 'sent', attempts = attempts + 1")) {
          const id = Number(params[0]);
          const job = jobs.find((j) => j.id === id);
          if (job) {
            job.status = "sent";
            job.attempts += 1;
            job.last_error = null;
          }
          return { success: true, meta: { changes: job ? 1 : 0 } };
        }
        if (norm.startsWith("UPDATE push_outbox SET status = 'failed', attempts = attempts + 1")) {
          const err = String(params[0] ?? "");
          const id = Number(params[1]);
          const job = jobs.find((j) => j.id === id);
          if (job) {
            job.status = "failed";
            job.attempts += 1;
            job.last_error = err;
          }
          return { success: true, meta: { changes: job ? 1 : 0 } };
        }
        if (norm.startsWith("UPDATE push_outbox SET status = ?, attempts = ?, next_retry_at = ?, last_error = ?")) {
          const [status, attempts, nextRetryAt, lastError, id] = params;
          const job = jobs.find((j) => j.id === Number(id));
          if (job) {
            job.status = status as PushOutboxJob["status"];
            job.attempts = Number(attempts);
            job.next_retry_at = String(nextRetryAt);
            job.last_error = String(lastError);
          }
          return { success: true, meta: { changes: job ? 1 : 0 } };
        }
        return { success: true, meta: { changes: 0 } };
      },
    };
    return stmt as unknown as D1PreparedStatement;
  }

  const db = {
    prepare(sql: string) {
      return makeStatement(sql);
    },
    async batch(stmts: D1PreparedStatement[]) {
      const results = [];
      for (const s of stmts) {
        results.push(await s.run());
      }
      return results;
    },
  } as unknown as D1Database;

  return { db, devices, jobs };
}

describe("iOS ReBAC 2-key auth & internal bot auth", () => {
  const authEnv = {
    IOS_ADMIN_API_KEY: ADMIN_KEY,
    IOS_PICKER_API_KEY: PICKER_KEY,
    MCP_READ_API_KEY: MCP_KEY,
    BOT_API_TOKEN: BOT_TOKEN,
  };

  it("distinguishes admin and picker keys cleanly and blocks wrong, short, empty, and MCP keys", async () => {
    const adminRes = await authenticateIosRequest(
      new Request("https://mixhurtwolka.shop/api/ios/v1/pick-route", {
        headers: { "X-API-Key": ADMIN_KEY },
      }),
      authEnv,
    );
    expect(adminRes).toEqual({ ok: true, role: "admin" });

    const pickerRes = await authenticateIosRequest(
      new Request("https://mixhurtwolka.shop/api/ios/v1/pick-route", {
        headers: { "X-API-Key": PICKER_KEY },
      }),
      authEnv,
    );
    expect(pickerRes).toEqual({ ok: true, role: "picker" });

    const mcpRes = await authenticateIosRequest(
      new Request("https://mixhurtwolka.shop/api/ios/v1/pick-route", {
        headers: { "X-API-Key": MCP_KEY },
      }),
      authEnv,
    );
    expect(mcpRes.ok).toBe(false);

    const shortRes = await authenticateIosRequest(
      new Request("https://mixhurtwolka.shop/api/ios/v1/pick-route", {
        headers: { "X-API-Key": "short-key-12345" },
      }),
      authEnv,
    );
    expect(shortRes.ok).toBe(false);

    const emptyRes = await authenticateIosRequest(
      new Request("https://mixhurtwolka.shop/api/ios/v1/pick-route"),
      authEnv,
    );
    expect(emptyRes.ok).toBe(false);

    const wrongRes = await authenticateIosRequest(
      new Request("https://mixhurtwolka.shop/api/ios/v1/pick-route", {
        headers: { "X-API-Key": "wrong_key_with_enough_length_123456" },
      }),
      authEnv,
    );
    expect(wrongRes.ok).toBe(false);
  });

  it("authenticates internal chatbot worker using BOT_API_TOKEN", async () => {
    expect(
      await authenticateInternalBot(
        new Request("https://mixhurtwolka.shop/api/ios/v1/internal/enqueue-push", {
          headers: { Authorization: `Bearer ${BOT_TOKEN}` },
        }),
        authEnv,
      ),
    ).toBe(true);

    expect(
      await authenticateInternalBot(
        new Request("https://mixhurtwolka.shop/api/ios/v1/internal/enqueue-push", {
          headers: { "X-API-Key": PICKER_KEY },
        }),
        authEnv,
      ),
    ).toBe(false);
  });
});

describe("Apple APNs ES256 (.p8) WebCrypto JWT signer & 2-tier cache", () => {
  beforeEach(() => {
    resetApnsJwtCache();
  });

  it("signs a real verifiable 64-byte ES256 JWS from PKCS#8 PEM (multiline and escaped \\n) and reuses CHAT_KV cache within 50m", async () => {
    const { p8Pem, p8Escaped, publicKey } = await generateEphemeralP8KeyPair();
    const { kv, store, stats } = createMockKv();
    const baseNow = 1_767_000_000;

    const jwt1 = await getOrSignApnsJwt(
      {
        APNS_AUTH_KEY_P8: p8Escaped,
        APNS_KEY_ID: "ABC1234567",
        APNS_TEAM_ID: "TEAM987654",
        CHAT_KV: kv,
      },
      baseNow,
    );

    const parts = jwt1.split(".");
    expect(parts).toHaveLength(3);

    const header = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[0]!)));
    const payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[1]!)));
    const sigBytes = base64UrlToBytes(parts[2]!);

    expect(header).toEqual({ alg: "ES256", kid: "ABC1234567" });
    expect(payload).toEqual({ iss: "TEAM987654", iat: baseNow });
    expect(sigBytes.byteLength).toBe(64);

    // Cryptographically verify JWS ES256 signature with the paired P-256 public key
    const signingInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    const sigCopy = new Uint8Array(sigBytes.byteLength);
    sigCopy.set(sigBytes);
    const valid = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      publicKey,
      sigCopy,
      signingInput,
    );
    expect(valid).toBe(true);
    expect(store.get(APNS_JWT_KV_KEY)?.value).toBe(jwt1);
    expect(store.get(APNS_JWT_KV_KEY)?.ttl).toBe(3000);

    // Clear isolate RAM cache and call 20 minutes later -> must reuse CHAT_KV token without re-signing
    resetApnsJwtCache();
    const jwt2 = await getOrSignApnsJwt(
      {
        APNS_AUTH_KEY_P8: p8Pem,
        APNS_KEY_ID: "ABC1234567",
        APNS_TEAM_ID: "TEAM987654",
        CHAT_KV: kv,
      },
      baseNow + 20 * 60,
    );
    expect(jwt2).toBe(jwt1);
    expect(stats().putCount).toBe(1);
  });
});

describe("Zero-PII & Anti-Leak push sanitizer", () => {
  it("strips all 16 blacklisted supplier domains, URLs, phones, emails, PESEL, internal cost keys, and tax tokens", () => {
    for (const domain of BLOCKED_SUPPLIER_DOMAINS) {
      const sample = `Zamówienie z https://sub.${domain}/item/123 oraz ${domain} OK`;
      const cleaned = sanitizePushText(sample);
      expect(cleaned.toLowerCase()).not.toContain(domain.toLowerCase());
      expect(cleaned).not.toMatch(/https?:\/\//i);
    }

    const piiSample =
      "Zamówienie MHW-20261229-59A07A Klient +48 880 659 992 email jan.kowalski@firma.pl PESEL 90010112345 supplier_unit_netto 12.50 KSeF NIP WDT gotowe";
    const cleanedPii = sanitizePushText(piiSample);
    expect(cleanedPii).toContain("MHW-20261229-59A07A");
    expect(cleanedPii).not.toContain("880");
    expect(cleanedPii).not.toContain("jan.kowalski@firma.pl");
    expect(cleanedPii).not.toContain("90010112345");
    expect(cleanedPii).not.toMatch(/supplier_unit_netto|ksef|nip|wdt|pesel/i);
    expect(cleanedPii).toContain("gotowe");
  });

  it("guarantees serialized APNs payload stays strictly under 4096 bytes", () => {
    const hugeBody = "Zamówienie B2B ".repeat(600);
    const payload = buildApnsAlertPayload({
      event_type: "NEW_B2B_ORDER",
      interruption_level: "time-sensitive",
      title_text: "Nowe zamówienie MHW-20261229-AABBCC",
      body_safe: hugeBody,
      deep_link: "mixhurt://orders/MHW-20261229-AABBCC",
    });
    expect(new TextEncoder().encode(payload).byteLength).toBeLessThan(APNS_MAX_PAYLOAD_BYTES);
  });
});

describe("Direct Apple APNs outbox flusher", () => {
  beforeEach(() => {
    resetApnsJwtCache();
  });

  it("no-ops cleanly when APNS_AUTH_KEY_P8 is missing without throwing or mutating jobs", async () => {
    const { db, jobs } = createMockD1ForOutbox({
      devices: [],
      jobs: [
        {
          id: 1,
          dedup_key: "ord:1",
          event_type: "NEW_B2B_ORDER",
          target_role: "all",
          collapse_id: "order-1",
          interruption_level: "time-sensitive",
          title_text: "Nowe zamówienie",
          body_safe: "MHW-1: 3 kart.",
          deep_link: "mixhurt://orders/MHW-1",
          status: "pending",
          attempts: 0,
          next_retry_at: "2026-12-29T00:00:00.000Z",
          last_error: null,
          created_at: "2026-12-29T00:00:00.000Z",
        },
      ],
    });

    const result = await flushPushOutbox({ DB: db });
    expect(result.ok).toBe(true);
    expect(result.skipped).toBe(true);
    expect(result.reason).toBe("APNS_NOT_CONFIGURED");
    expect(jobs[0]!.status).toBe("pending");
  });

  it("delivers 200 OK -> sent, deactivates 410/400 dead tokens, retries 503 with exponential backoff, and never sends admin VIP pushes to pickers", async () => {
    const { p8Pem } = await generateEphemeralP8KeyPair();
    const { kv } = createMockKv();
    const now = new Date("2026-12-29T12:00:00.000Z");

    const { db, devices, jobs } = createMockD1ForOutbox({
      devices: [
        {
          device_id: "dev-admin-ok",
          role_scope: "admin",
          apns_token: "a".repeat(64),
          apns_env: "production",
          subscribed_topics: JSON.stringify(["NEW_B2B_ORDER", "CHAT_HANDOVER_VIP"]),
          is_active: 1,
        },
        {
          device_id: "dev-picker-dead-410",
          role_scope: "picker",
          apns_token: "b".repeat(64),
          apns_env: "sandbox",
          // Even if picker topics were tampered to include CHAT_HANDOVER_VIP, target_role='admin' must block it
          subscribed_topics: JSON.stringify(["NEW_B2B_ORDER", "CHAT_HANDOVER_VIP"]),
          is_active: 1,
        },
        {
          device_id: "dev-picker-bad-400",
          role_scope: "picker",
          apns_token: "c".repeat(64),
          apns_env: "production",
          subscribed_topics: JSON.stringify(["NEW_B2B_ORDER"]),
          is_active: 1,
        },
      ],
      jobs: [
        {
          id: 10,
          dedup_key: "ord:10",
          event_type: "NEW_B2B_ORDER",
          target_role: "all",
          collapse_id: "order-MHW-10",
          interruption_level: "time-sensitive",
          title_text: "Nowe zamówienie MHW-10",
          body_safe: "MHW-10: 5 kart. • DPD",
          deep_link: "mixhurt://orders/MHW-10",
          status: "pending",
          attempts: 0,
          next_retry_at: "2026-12-29T11:55:00.000Z",
          last_error: null,
          created_at: "2026-12-29T11:55:00.000Z",
        },
        {
          id: 11,
          dedup_key: "vip:11",
          event_type: "CHAT_HANDOVER_VIP",
          target_role: "admin",
          collapse_id: "vip-11",
          interruption_level: "time-sensitive",
          title_text: "VIP Handover",
          body_safe: "Klient B2B oczekuje na konsultanta",
          deep_link: "mixhurt://radar/handover",
          status: "pending",
          attempts: 0,
          next_retry_at: "2026-12-29T11:55:00.000Z",
          last_error: null,
          created_at: "2026-12-29T11:55:00.000Z",
        },
      ],
    });

    const calledUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.includes("b".repeat(64))) {
        return new Response(JSON.stringify({ reason: "Unregistered" }), { status: 410 });
      }
      if (url.includes("c".repeat(64))) {
        return new Response(JSON.stringify({ reason: "BadDeviceToken" }), { status: 400 });
      }
      return new Response(null, { status: 200 });
    };

    const env: IosApnsEnv = {
      DB: db,
      CHAT_KV: kv,
      APNS_AUTH_KEY_P8: p8Pem,
      APNS_KEY_ID: "KEY1234567",
      APNS_TEAM_ID: "TEAM123456",
      APNS_BUNDLE_ID: "shop.mixhurtwolka.warehouse",
    };

    const res1 = await flushPushOutbox(env, 15, { fetchImpl: mockFetch, now });
    expect(res1.ok).toBe(true);
    expect(res1.sent).toBe(2);
    expect(res1.deactivatedDevices).toBe(2);
    expect(jobs.find((j) => j.id === 10)?.status).toBe("sent");
    expect(jobs.find((j) => j.id === 11)?.status).toBe("sent");
    expect(devices.find((d) => d.device_id === "dev-picker-dead-410")?.is_active).toBe(0);
    expect(devices.find((d) => d.device_id === "dev-picker-bad-400")?.is_active).toBe(0);
    expect(devices.find((d) => d.device_id === "dev-admin-ok")?.is_active).toBe(1);

    // Job 11 (admin-only CHAT_HANDOVER_VIP) must ONLY call admin device (4 total calls: 3 for job 10 + 1 for job 11)
    expect(calledUrls).toHaveLength(4);
    expect(calledUrls[3]).toContain("a".repeat(64));

    // Now test 503 exponential backoff on a fresh job
    const { db: db503, jobs: jobs503 } = createMockD1ForOutbox({
      devices: [
        {
          device_id: "dev-admin-ok",
          role_scope: "admin",
          apns_token: "d".repeat(64),
          apns_env: "production",
          subscribed_topics: JSON.stringify(["NEW_B2B_ORDER"]),
          is_active: 1,
        },
      ],
      jobs: [
        {
          id: 20,
          dedup_key: "ord:20",
          event_type: "NEW_B2B_ORDER",
          target_role: "admin",
          collapse_id: "order-20",
          interruption_level: "active",
          title_text: "Order 20",
          body_safe: "MHW-20: 2 kart.",
          deep_link: "mixhurt://orders/MHW-20",
          status: "pending",
          attempts: 0,
          next_retry_at: "2026-12-29T11:55:00.000Z",
          last_error: null,
          created_at: "2026-12-29T11:55:00.000Z",
        },
      ],
    });

    const res503 = await flushPushOutbox(
      { ...env, DB: db503 },
      15,
      {
        now,
        fetchImpl: async () => new Response(JSON.stringify({ reason: "ServiceUnavailable" }), { status: 503 }),
      },
    );
    expect(res503.retried).toBe(1);
    expect(jobs503[0]!.status).toBe("pending");
    expect(jobs503[0]!.attempts).toBe(1);
    // Attempt 1 backoff = +3 minutes from 12:00:00 -> 12:03:00
    expect(jobs503[0]!.next_retry_at).toBe("2026-12-29T12:03:00.000Z");

    // Verify picker-only device NEVER receives admin-only event even when no admin device exists
    const { db: dbIso } = createMockD1ForOutbox({
      devices: [
        {
          device_id: "dev-picker-only",
          role_scope: "picker",
          apns_token: "e".repeat(64),
          apns_env: "production",
          subscribed_topics: JSON.stringify(["CHAT_HANDOVER_VIP", "NEW_B2B_ORDER"]),
          is_active: 1,
        },
      ],
      jobs: [
        {
          id: 30,
          dedup_key: "vip:30",
          event_type: "CHAT_HANDOVER_VIP",
          target_role: "admin",
          collapse_id: "vip-30",
          interruption_level: "time-sensitive",
          title_text: "VIP",
          body_safe: "Handover",
          deep_link: "mixhurt://radar",
          status: "pending",
          attempts: 0,
          next_retry_at: "2026-12-29T11:55:00.000Z",
          last_error: null,
          created_at: "2026-12-29T11:55:00.000Z",
        },
      ],
    });
    let pickerCalls = 0;
    await flushPushOutbox(
      { ...env, DB: dbIso },
      15,
      {
        now,
        fetchImpl: async () => {
          pickerCalls += 1;
          return new Response(null, { status: 200 });
        },
      },
    );
    expect(pickerCalls).toBe(0);
  });
});
