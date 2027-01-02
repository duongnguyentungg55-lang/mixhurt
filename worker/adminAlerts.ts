// WHY: Replaces the removed Telegram bot with a D1-backed alert outbox.
// No secrets leave the Worker; /command-center renders rows with textContent only.
import { Hono, type MiddlewareHandler } from 'hono';
import { safeBatch } from './lib/d1-guard';

export type AlertType =
  | 'SCRAPE_SUMMARY'
  | 'FB_AUTOPILOT'
  | 'NEW_ORDER'
  | 'MESSENGER_LEAD'
  | 'HANDOVER'
  | 'ANOMALY_409'
  | 'ANTI_BOT_PAUSE'
  | 'CIPHER_PROPOSED'
  | 'OPS_FAILURE';

export type AlertSeverity = 'info' | 'warn' | 'critical';
export type AlertStatus = 'open' | 'ack' | 'resolved';

const ALLOWED_ALERT_TYPES = new Set<AlertType>([
  'SCRAPE_SUMMARY',
  'FB_AUTOPILOT',
  'NEW_ORDER',
  'MESSENGER_LEAD',
  'HANDOVER',
  'ANOMALY_409',
  'ANTI_BOT_PAUSE',
  'CIPHER_PROPOSED',
  'OPS_FAILURE',
]);

const ALLOWED_SEVERITIES = new Set<AlertSeverity>(['info', 'warn', 'critical']);

export interface AdminAlertInput {
  alertType: AlertType;
  severity?: AlertSeverity;
  sourceCode?: string | null;
  refId?: string | null;
  title: string;
  payload: Record<string, unknown>;
}

export interface AlertsEnv {
  DB: D1Database;
}

const ALERT_SELECT = `
  id, dedup_key, severity, event_type, title, payload_json,
  occurrence_count, status, created_at, updated_at, resolved_at
`;

function dedupeKey(input: AdminAlertInput): string {
  return `${input.alertType}|${input.sourceCode ?? '-'}|${input.refId ?? '-'}`.slice(0, 200);
}

/**
 * Upsert by dedup_key: repeated events increment occurrence_count instead of
 * spamming the command center. Returns the alert id.
 */
export async function emitAdminAlert(db: D1Database, input: AdminAlertInput): Promise<string> {
  const now = Date.now();
  const id = `alrt_${now}_${Math.random().toString(36).slice(2, 10)}`;
  const key = dedupeKey(input);
  const title = input.title.slice(0, 180);
  const payloadJson = JSON.stringify(input.payload).slice(0, 16000);

  const result = await db
    .prepare(
      `INSERT INTO admin_alerts
        (id, dedup_key, severity, event_type, title, payload_json, occurrence_count, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, 'open', ?, ?)
       ON CONFLICT(dedup_key) DO UPDATE SET
         severity = excluded.severity,
         title = excluded.title,
         payload_json = excluded.payload_json,
         occurrence_count = admin_alerts.occurrence_count + 1,
         updated_at = excluded.updated_at
       RETURNING id`
    )
    .bind(id, key, input.severity ?? 'info', input.alertType, title, payloadJson, now, now)
    .all<{ id: string }>();

  return result.results?.[0]?.id ?? id;
}

export function createAdminAlertsRouter<E extends { Bindings: { DB: D1Database } }>(
  requireAdminAuth: MiddlewareHandler<E>
): Hono<E> {
  const app = new Hono<E>();
  app.use('*', requireAdminAuth);

  const noStore = (c: any) => c.header('Cache-Control', 'no-store');

  // Bounded query (<=50 rows) protects the D1 Free 5M row-reads/day cap.
  app.get('/', async (c) => {
    noStore(c);
    const status = c.req.query('status') ?? 'open';
    const safeStatus = status === 'all' || status === 'ack' || status === 'resolved' ? status : 'open';
    const rawLimit = Number(c.req.query('limit') ?? '50');
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 50) : 50;

    const sql =
      safeStatus === 'all'
        ? `SELECT ${ALERT_SELECT} FROM admin_alerts ORDER BY created_at DESC LIMIT ?`
        : `SELECT ${ALERT_SELECT} FROM admin_alerts WHERE status = ? ORDER BY created_at DESC LIMIT ?`;

    const { results } = await c.env.DB.prepare(sql).bind(safeStatus === 'all' ? limit : safeStatus, limit).all();
    return c.json({ ok: true, alerts: results ?? [] });
  });

  app.post('/', async (c) => {
    noStore(c);
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      return c.json({ ok: false, error: 'INVALID_JSON' }, 400);
    }

    const rawType = typeof body.alertType === 'string' ? body.alertType.trim().toUpperCase() : 'FB_AUTOPILOT';
    const alertType: AlertType = ALLOWED_ALERT_TYPES.has(rawType as AlertType)
      ? (rawType as AlertType)
      : 'OPS_FAILURE';
    const rawSeverity = typeof body.severity === 'string' ? body.severity.trim().toLowerCase() : 'info';
    const severity: AlertSeverity = ALLOWED_SEVERITIES.has(rawSeverity as AlertSeverity)
      ? (rawSeverity as AlertSeverity)
      : 'info';
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!title) {
      return c.json({ ok: false, error: 'TITLE_REQUIRED' }, 400);
    }

    const sourceCode = typeof body.sourceCode === 'string' ? body.sourceCode.trim().slice(0, 64) : null;
    const refId = typeof body.refId === 'string' ? body.refId.trim().slice(0, 128) : null;
    const payload =
      body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
        ? (body.payload as Record<string, unknown>)
        : {};

    const id = await emitAdminAlert(c.env.DB, {
      alertType,
      severity,
      sourceCode,
      refId,
      title,
      payload,
    });
    return c.json({ ok: true, id });
  });

  const ALERT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

  async function transition(
    c: { env: AlertsEnv; json: (body: unknown, status?: 200 | 400) => Response },
    rawId: string,
    nextStatus: AlertStatus,
    action: string,
  ) {
    const id = (rawId || '').trim();
    if (!ALERT_ID_RE.test(id)) {
      return c.json({ ok: false, error: 'INVALID_ALERT_ID' }, 400);
    }
    const now = Date.now();
    const auditId = `aud_${now}_${crypto.randomUUID().slice(0, 8)}`;
    const detailsJson = JSON.stringify({ target_type: 'admin_alerts', target_id: id, to: nextStatus, at: now });
    const [updateRes] = await safeBatch(c.env.DB, [
      c.env.DB.prepare(
        `UPDATE admin_alerts
            SET status = ?, updated_at = ?, resolved_at = CASE WHEN ? = 'resolved' THEN ? ELSE resolved_at END
          WHERE id = ?`
      ).bind(nextStatus, now, nextStatus, now, id),
      c.env.DB.prepare(
        `INSERT INTO admin_audit_log (id, action, details_json, performed_by, created_at)
         VALUES (?, ?, ?, 'admin', ?)`
      ).bind(auditId, action, detailsJson, Math.floor(now / 1000)),
    ]);
    return c.json({ ok: true, id, status: nextStatus, changes: updateRes?.meta.changes ?? 0 });
  }

  app.post('/:id/ack', async (c) => {
    noStore(c);
    return transition(c, c.req.param('id'), 'ack', 'ALERT_ACK');
  });

  app.post('/:id/resolve', async (c) => {
    noStore(c);
    return transition(c, c.req.param('id'), 'resolved', 'ALERT_RESOLVE');
  });

  return app;
}

/**
 * Retention: delete <=200 stale rows per pass (ack/resolved older than 30 days,
 * open scrape summaries older than 14 days). Called from the hourly cron.
 */
export async function cleanupOldAlerts(db: D1Database, retentionDays = 30): Promise<number> {
  const ackCutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  const infoCutoff = Date.now() - 14 * 24 * 60 * 60 * 1000;
  let deleted = 0;

  for (let pass = 0; pass < 5; pass += 1) {
    const result = await db
      .prepare(
        `DELETE FROM admin_alerts
          WHERE id IN (
            SELECT id FROM admin_alerts
             WHERE (status IN ('ack','resolved') AND updated_at < ?)
                OR (severity = 'info' AND updated_at < ?)
             ORDER BY updated_at ASC
             LIMIT 200
          )`
      )
      .bind(ackCutoff, infoCutoff)
      .run();

    const changes = result.meta?.changes ?? 0;
    deleted += changes;
    if (changes < 200) break;
  }

  return deleted;
}