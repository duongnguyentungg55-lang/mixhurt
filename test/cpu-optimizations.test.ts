import { describe, expect, it, vi } from "vitest";
import {
  base64ToBytes,
  bytesToBase64,
  MAX_STORED_MEDIA_BYTES,
} from "../worker/image-watermark";
import { runMaintenance, scheduled } from "../worker/index";
import { runScheduledSkills } from "../src/skills/skillManager.js";

type TestD1 = Parameters<typeof runMaintenance>[0]["DB"];

function makeTrackingDb(deletesPerCall = 500) {
  const queries: string[] = [];
  const deleteCounts = new Map<string, number>();

  const db = {
    prepare(sql: string) {
      queries.push(sql);
      const handle = {
        async run() {
          if (sql.includes("INSERT OR IGNORE INTO cron_runs")) {
            return { meta: { changes: 1 } };
          }
          if (sql.startsWith("DELETE FROM ")) {
            const match = /^DELETE FROM\s+(\w+)/.exec(sql);
            const table = match ? match[1] : "unknown";
            deleteCounts.set(table, (deleteCounts.get(table) ?? 0) + 1);
            return { meta: { changes: deletesPerCall } };
          }
          return { meta: { changes: 0 } };
        },
        async first() {
          return null;
        },
        async all() {
          if (sql.includes("PRAGMA page_count")) return { results: [{ page_count: 100 }] };
          if (sql.includes("PRAGMA page_size")) return { results: [{ page_size: 4096 }] };
          return { results: [] };
        },
        bind(..._args: unknown[]) {
          return handle;
        },
      };
      return handle;
    },
  } as unknown as TestD1;

  return { db, queries, deleteCounts };
}

function makeCtx() {
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil(p: Promise<unknown>) {
      pending.push(p);
    },
  } as unknown as ExecutionContext;
  return { ctx, flush: () => Promise.all(pending) };
}

describe("Native base64 decode/encode helpers", () => {
  it("round-trips empty, padded, unpadded, and full binary byte ranges with exact ArrayBuffer sizing", () => {
    const cases: Uint8Array[] = [
      new Uint8Array(0),
      new Uint8Array([0x61]), // "a" -> padded ==
      new Uint8Array([0x61, 0x62]), // "ab" -> padded =
      new Uint8Array([0x61, 0x62, 0x63]), // "abc" -> unpadded
      Uint8Array.from({ length: 256 }, (_, i) => i),
    ];

    for (const input of cases) {
      const encoded = bytesToBase64(input);
      const decoded = base64ToBytes(encoded);
      expect(decoded.byteLength).toBe(input.byteLength);
      expect(decoded.buffer.byteLength).toBe(input.byteLength);
      expect(Array.from(decoded)).toEqual(Array.from(input));
    }
  });

  it("handles unpadded base64 input and 720 KB Full HD D1-cap buffers", () => {
    // "abc" = YWJj, "ab" = YWI (unpadded), "a" = YQ (unpadded)
    expect(Array.from(base64ToBytes("YWI"))).toEqual([0x61, 0x62]);
    expect(Array.from(base64ToBytes("YQ"))).toEqual([0x61]);

    const fullHdBuf = new Uint8Array(MAX_STORED_MEDIA_BYTES);
    for (let i = 0; i < fullHdBuf.length; i++) {
      fullHdBuf[i] = (i * 31 + 7) & 0xff;
    }
    const encoded = bytesToBase64(fullHdBuf);
    const decoded = base64ToBytes(encoded);
    expect(decoded.byteLength).toBe(MAX_STORED_MEDIA_BYTES);
    expect(decoded[0]).toBe(fullHdBuf[0]);
    expect(decoded[fullHdBuf.length - 1]).toBe(fullHdBuf[fullHdBuf.length - 1]);
    expect(decoded[123456]).toBe(fullHdBuf[123456]);
  });

  it("handles ASCII whitespace in valid base64 and rejects malformed base64 inputs", () => {
    // Valid with embedded ASCII whitespace
    expect(Array.from(base64ToBytes("YW\nJj\r\t "))).toEqual([0x61, 0x62, 0x63]);
    expect(base64ToBytes("   \n\t ").byteLength).toBe(0);
    expect(Array.from(base64ToBytes("YQ=="))).toEqual([0x61]);
    expect(Array.from(base64ToBytes("YWI="))).toEqual([0x61, 0x62]);

    const validJpegPrefix = "/9j/4AAQ";
    const invalidCases = [
      "!!!",
      "A",
      "AB=C",
      "====",
      "AAAA=",
      "AA==AA==",
      "not-base64!",
      validJpegPrefix + "!!!",
    ];
    for (const bad of invalidCases) {
      expect(() => base64ToBytes(bad), `expected ${JSON.stringify(bad)} to throw`).toThrow();
      try {
        base64ToBytes(bad);
      } catch (err) {
        expect((err as Error).name).toBe("InvalidCharacterError");
      }
    }
  });
});

describe("Free Tier cron & skill CPU guards", () => {
  it("caps runMaintenance DELETE passes at 3 per table even when every batch is full (500 rows)", async () => {
    const { db, deleteCounts } = makeTrackingDb(500);
    const settings = {
      alerts: {
        alerts_retention_days: 30,
        audit_retention_days: 90,
        d1_usage_warn_pct: 80,
      },
    } as never;

    await runMaintenance({ DB: db } as never, settings);

    for (const table of [
      "hot_hit_cache",
      "admin_audit_log",
      "sync_queue",
      "daily_proposals",
      "fb_post_queue",
      "fb_delayed_comments",
      "cron_runs",
    ]) {
      expect(deleteCounts.get(table)).toBe(3);
    }
  });

  it("skips competitor-news-monitor inside runScheduledSkills so cron does not scrape 6 sites", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      await runScheduledSkills({ cron: "0 * * * *" }, {}, {}, {});
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("gates maintenance to Warsaw 03:00, idempotency prune to 04:00, and skips skills at 06:00", async () => {
    // 2026-12-29T05:00:00Z = 06:00 CET (Europe/Warsaw)
    const db06 = makeTrackingDb(0);
    const ctx06 = makeCtx();
    const fetch06 = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("", { status: 200 }));
    try {
      await scheduled(
        { cron: "0 * * * *", scheduledTime: Date.parse("2026-12-29T05:00:00Z"), noRetry() {} } as ScheduledController,
        { DB: db06.db } as never,
        ctx06.ctx,
      );
      await ctx06.flush();
      expect(db06.queries.some((q) => q.includes("PRAGMA optimize"))).toBe(false);
      expect(db06.queries.some((q) => q.includes("DELETE FROM ios_idempotency_keys"))).toBe(false);
      expect(db06.queries.some((q) => q.includes("DELETE FROM push_outbox"))).toBe(false);
      expect(db06.queries.some((q) => q.includes("PRAGMA page_count"))).toBe(false);
    } finally {
      fetch06.mockRestore();
    }

    // 2026-12-29T02:00:00Z = 03:00 CET (Europe/Warsaw) -> runs maintenance
    const db03 = makeTrackingDb(0);
    const ctx03 = makeCtx();
    await scheduled(
      { cron: "0 * * * *", scheduledTime: Date.parse("2026-12-29T02:00:00Z"), noRetry() {} } as ScheduledController,
      { DB: db03.db } as never,
      ctx03.ctx,
    );
    await ctx03.flush();
    expect(db03.queries.some((q) => q.includes("PRAGMA optimize"))).toBe(true);
    expect(db03.queries.some((q) => q.includes("PRAGMA page_count"))).toBe(true);
    expect(db03.queries.some((q) => q.includes("DELETE FROM ios_idempotency_keys"))).toBe(false);

    // 2026-12-29T03:00:00Z = 04:00 CET (Europe/Warsaw) -> runs pruneIosIdempotency (not maintenance)
    const db04 = makeTrackingDb(0);
    const ctx04 = makeCtx();
    await scheduled(
      { cron: "0 * * * *", scheduledTime: Date.parse("2026-12-29T03:00:00Z"), noRetry() {} } as ScheduledController,
      { DB: db04.db } as never,
      ctx04.ctx,
    );
    await ctx04.flush();
    expect(db04.queries.some((q) => q.includes("PRAGMA optimize"))).toBe(false);
    expect(db04.queries.some((q) => q.includes("DELETE FROM ios_idempotency_keys"))).toBe(true);
  });

  it("blocks repeated IPs with peekSlidingWindowRateLimit without mutating counter", async () => {
    const { checkSlidingWindowRateLimit, peekSlidingWindowRateLimit } = await import("../worker/security");
    const key = `test-peek-${Date.now()}`;
    expect(peekSlidingWindowRateLimit("admin-login-test", key, 2, 60_000).allowed).toBe(true);
    expect(peekSlidingWindowRateLimit("admin-login-test", key, 2, 60_000).remaining).toBe(2);
    checkSlidingWindowRateLimit("admin-login-test", key, 2, 60_000);
    checkSlidingWindowRateLimit("admin-login-test", key, 2, 60_000);
    const blocked = peekSlidingWindowRateLimit("admin-login-test", key, 2, 60_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  });
});
