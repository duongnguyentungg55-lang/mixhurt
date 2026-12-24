// WHY: Eliminates Telegram Bot secrets, HTML-escape HTTP 400 crashes, and third-party
// leakage of stall/cost data. Everything renders inside /command-center.
import { Hono, type MiddlewareHandler } from 'hono';

export type AlertType =
  | 'SCRAPE_SUMMARY'
  | 'NEW_ORDER'
  | 'HANDOVER'
  | 'ANOMALY_409'
  | 'ANTI_BOT_PAUSE'
  | 'CIPHER_PROPOSED'
  | 'OPS_FAILURE';

export type AlertSeverity = 'info' | 'warn' | 'critical';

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

export async function emitAdminAlert(db: D1Database, input: AdminAlertInput): Promise<void> {
  const safeTitle = input.title.slice(0, 180);
  const payloadJson = JSON.stringify(input.payload).slice(0, 16000);
  await db
    .prepare(
      `INSERT INTO admin_alerts (alert_type, severity, source_code, ref_id, title, payload_json)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .bind(
      input.alertType,
      input.severity ?? 'info',
      input.sourceCode ?? null,
      input.refId ?? null,
      safeTitle,
      payloadJson
    )
    .run();
}

export function createAdminAlertsRouter<E extends { Bindings: AlertsEnv }>(
  requireAdminAuth: MiddlewareHandler<E>
): Hono<E> {
  const app = new Hono<E>();
  app.use('*', requireAdminAuth);

  // Bounded query (<=50 rows) protects D1 Free 5M row reads/day cap.
  app.get('/', async (c) => {
    const unreadOnly = c.req.query('unread') !== '0';
    const rawLimit = Number(c.req.query('limit') ?? '50');
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 50) : 50;

    const sql = unreadOnly
      ? `SELECT id, alert_type, severity, source_code, ref_id, title, payload_json, is_read, created_at
         FROM admin_alerts WHERE is_read = 0 ORDER BY created_at DESC LIMIT ?`
      : `SELECT id, alert_type, severity, source_code, ref_id, title, payload_json, is_read, created_at
         FROM admin_alerts ORDER BY created_at DESC LIMIT ?`;

    const { results } = await c.env.DB.prepare(sql).bind(limit).all();
    return c.json({ ok: true, alerts: results });
  });

  app.post('/:id/ack', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ ok: false, error: 'INVALID_ALERT_ID' }, 400);
    }

    const now = new Date().toISOString();
    // Same batch commits alert ack + audit trail atomically.
    const [updateRes] = await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE admin_alerts SET is_read = 1, resolved_at = ?, resolved_by = 'admin' WHERE id = ?`
      ).bind(now, id),
      c.env.DB.prepare(
        `INSERT INTO admin_audit_log (actor, action, target_type, target_id, detail_json)
         VALUES ('admin', 'ALERT_ACK', 'admin_alerts', ?, ?)`
      ).bind(String(id), JSON.stringify({ resolvedAt: now })),
    ]);

    return c.json({ ok: true, changes: updateRes.meta.changes ?? 0 });
  });

  // Read-only schema inventory to inspect table bloat without dumping BLOBs/base64.
  app.get('/schema-tables', async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`
    ).all<{ name: string }>();
    return c.json({ ok: true, count: results.length, tables: results.map((r) => r.name) });
  });

  return app;
}