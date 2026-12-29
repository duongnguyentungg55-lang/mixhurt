import { describe, expect, it, vi } from 'vitest';
import { dispatchGitHubFbAutopilot, runMaintenance, scheduled, withCronLock } from '../worker/index';

type TestD1 = Parameters<typeof runMaintenance>[0]['DB'];

function fakeCronDb() {
  const rows: Array<{
    job: string;
    run_key: string;
    started_at: number;
    finished_at: number | null;
    status: string;
    details: string | null;
  }> = [];

  const db = {
    prepare(sql: string) {
      return {
        run: async () => ({ meta: { changes: 0 } }),
        bind(...args: unknown[]) {
          return {
            async run() {
              if (sql.includes('CREATE TABLE IF NOT EXISTS cron_runs')) {
                return { meta: { changes: 0 } };
              }
              if (sql.includes('INSERT OR IGNORE INTO cron_runs')) {
                const [job, runKey, startedAt, status, details] = args;
                if (rows.some((row) => row.job === job && row.run_key === runKey)) {
                  return { meta: { changes: 0 } };
                }
                rows.push({
                  job: job as string,
                  run_key: runKey as string,
                  started_at: startedAt as number,
                  finished_at: null,
                  status: status as string,
                  details: (details ?? null) as string | null,
                });
                return { meta: { changes: 1 } };
              }
              if (sql.includes('UPDATE cron_runs')) {
                const [status, finishedAt, details, job, runKey] = args;
                const row = rows.find((item) => item.job === job && item.run_key === runKey);
                if (row) {
                  row.status = status as string;
                  row.finished_at = finishedAt as number;
                  if (details != null) row.details = details as string;
                }
                return { meta: { changes: row ? 1 : 0 } };
              }
              return { meta: { changes: 0 } };
            },
            async first() {
              return null;
            },
            async all() {
              return { results: [] };
            },
          };
        },
      };
    },
  } as unknown as TestD1;

  return { db, rows };
}

function fakeMaintenanceDb() {
  const deletes: string[] = [];

  const db = {
    prepare(sql: string) {
      return {
        run: async () => ({ meta: { changes: 0 } }),
        bind(..._args: unknown[]) {
          return {
            async run() {
              if (sql.includes('DELETE FROM admin_alerts')) return { meta: { changes: 0 } };
              if (sql.includes('DELETE FROM')) {
                deletes.push(sql);
                return { meta: { changes: 0 } };
              }
              if (sql.includes('PRAGMA optimize')) return { meta: { changes: 0 } };
              return { meta: { changes: 0 } };
            },
            async first() {
              return null;
            },
            async all() {
              if (sql.includes('PRAGMA page_count')) return { results: [{ page_count: 100 }] };
              if (sql.includes('PRAGMA page_size')) return { results: [{ page_size: 4096 }] };
              return { results: [] };
            },
          };
        },
      };
    },
  } as unknown as TestD1;

  return { db, deletes };
}

describe('cron lock', () => {
  it('claims a run and skips a duplicate key', async () => {
    const { db, rows } = fakeCronDb();
    const first = await withCronLock(db, 'maintenance', 'maintenance:2026-12-25', async () => 'ok');
    expect(first.ran).toBe(true);
    expect(first.result).toBe('ok');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe('success');

    const second = await withCronLock(db, 'maintenance', 'maintenance:2026-12-25', async () => 'no');
    expect(second.ran).toBe(false);
    expect(second.reason).toBe('locked');
    expect(rows).toHaveLength(1);
  });

  it('marks the run failed and rethrows', async () => {
    const { db, rows } = fakeCronDb();
    await expect(
      withCronLock(db, 'scan', 'scan:2026-12-25', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(rows[0]?.status).toBe('failed');
    expect(rows[0]?.details).toContain('boom');
  });
});

describe('D1 maintenance cleanup', () => {
  it('cleans all seven tables in <=500 batches and checks storage usage', async () => {
    const { db, deletes } = fakeMaintenanceDb();
    const settings = {
      alerts: {
        alerts_retention_days: 30,
        audit_retention_days: 90,
        d1_usage_warn_pct: 80,
      },
    } as never;

    await runMaintenance({ DB: db } as never, settings);

    const tableDeletes = deletes.filter(
      (sql) => sql.startsWith('DELETE FROM') && !sql.includes('admin_alerts'),
    );
    expect(tableDeletes.length).toBeGreaterThanOrEqual(7);
    for (const sql of tableDeletes) expect(sql).toContain('LIMIT 500');

    expect(deletes.some((sql) => sql.includes('DELETE FROM hot_hit_cache'))).toBe(true);
    expect(deletes.some((sql) => sql.includes('DELETE FROM admin_audit_log'))).toBe(true);
    expect(deletes.some((sql) => sql.includes('DELETE FROM sync_queue'))).toBe(true);
    expect(deletes.some((sql) => sql.includes('DELETE FROM daily_proposals'))).toBe(true);
    expect(deletes.some((sql) => sql.includes('DELETE FROM fb_post_queue'))).toBe(true);
    expect(deletes.some((sql) => sql.includes('DELETE FROM fb_delayed_comments'))).toBe(true);
    expect(deletes.some((sql) => sql.includes('DELETE FROM cron_runs'))).toBe(true);
  });
});

describe('FB Autopilot GitHub workflow_dispatch cron', () => {
  it('dispatches fb-autopilot.yml once per Warsaw morning window and deduplicates repeats', async () => {
    const { db, rows } = fakeCronDb();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    try {
      const env = {
        DB: db,
        GITHUB_DISPATCH_TOKEN: 'gh-dispatch-test-token',
      } as unknown as Parameters<typeof scheduled>[1];

      const makeCtx = () => {
        const pending: Promise<unknown>[] = [];
        const ctx = {
          waitUntil(p: Promise<unknown>) {
            pending.push(p);
          },
        } as unknown as ExecutionContext;
        return { ctx, flush: () => Promise.all(pending) };
      };

      // 06:30 UTC in December = 07:30 CET (Europe/Warsaw morning window 07:30-08:30)
      const firstRun = makeCtx();
      await scheduled(
        { cron: '30 5,6 * * *', scheduledTime: Date.parse('2026-12-29T06:30:00Z'), noRetry() {} } as ScheduledController,
        env,
        firstRun.ctx,
      );
      await firstRun.flush();

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [url, init] = fetchSpy.mock.calls[0]!;
      expect(url).toBe('https://api.github.com/repos/duongnguyentungg55-lang/mixhurt/actions/workflows/fb-autopilot.yml/dispatches');
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toEqual({
        ref: 'main',
        inputs: { dry_run: 'false', init_page: 'false' },
      });
      expect(rows.some((r) => r.job === 'fb_dispatch' && r.run_key === 'fb_dispatch:2026-12-29:am' && r.status === 'success')).toBe(true);

      // Duplicate trigger inside same window must be skipped by withCronLock
      const secondRun = makeCtx();
      await scheduled(
        { cron: '0 * * * *', scheduledTime: Date.parse('2026-12-29T07:00:00Z'), noRetry() {} } as ScheduledController,
        env,
        secondRun.ctx,
      );
      await secondRun.flush();

      const dispatchCalls = fetchSpy.mock.calls.filter(([u]) =>
        String(u).includes('/actions/workflows/fb-autopilot.yml/dispatches'),
      );
      expect(dispatchCalls).toHaveLength(1);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('throws clear error when GITHUB_DISPATCH_TOKEN is missing', async () => {
    await expect(
      dispatchGitHubFbAutopilot({} as Parameters<typeof dispatchGitHubFbAutopilot>[0], {
        dateKey: '2026-12-29',
        phase: 'am',
      }),
    ).rejects.toThrow('GITHUB_DISPATCH_TOKEN');
  });
});