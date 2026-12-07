import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { readFile } from 'node:fs/promises';
import { DataSource } from 'typeorm';
import { MIGRATIONS } from '../migrations';
import { backupProblemLabel, BackupAlertService, evaluateBackupStatus } from '../notifications/backup-alert.service';
import { requiredTwoFactorRoles } from '../users/users.service';
import { SERVER_VERSION } from '../version';
import { LATENCY_BOUNDS, p95FromBuckets, RequestStatsService } from './request-stats.service';

/** أهداف د-2 (المرحلة 12): p95 للشاشات والحفظ ≤ ثانية */
export const P95_TARGET_MS = 1000;

type StatRow = { method: string; route: string; requests: string; client_errors: string; server_errors: string; total_ms: string; b0: string; b1: string; b2: string; b3: string; b4: string; b5: string; b6: string };

const n = (x: unknown) => Number(x ?? 0);
const bucketsOf = (r: StatRow) => [r.b0, r.b1, r.b2, r.b3, r.b4, r.b5, r.b6].map(n);
const fmtP95 = (v: number | null) => (v === null ? null : v === Infinity ? `> ${LATENCY_BOUNDS[LATENCY_BOUNDS.length - 1]}` : `≤ ${v}`);

function summarize(rows: StatRow[]) {
  const b = new Array(LATENCY_BOUNDS.length + 1).fill(0);
  let requests = 0, client = 0, server = 0, totalMs = 0;
  for (const r of rows) { requests += n(r.requests); client += n(r.client_errors); server += n(r.server_errors); totalMs += n(r.total_ms); bucketsOf(r).forEach((x, i) => { b[i] += x; }); }
  const p95 = p95FromBuckets(b);
  return {
    requests, clientErrors: client, serverErrors: server,
    serverErrorRate: requests ? Math.round((server / requests) * 10000) / 100 : 0,
    avgMs: requests ? Math.round(totalMs / requests) : null,
    p95Ms: fmtP95(p95),
    withinTarget: p95 === null ? null : p95 <= P95_TARGET_MS,
    buckets: b,
  };
}

/**
 * 13.2 (DEC-0155 د-7): ملخص التشغيل لفترة (افتراضي آخر 7 أيام) للتقرير الأسبوعي.
 * **أعداد ونسب بس**: مفيش أسماء ولا مبالغ ولا معرّفات سجلات. المسارات قوالب (`/api/v1/x/:id`).
 */
@Injectable()
export class OpsService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly stats: RequestStatsService,
    private readonly backup: BackupAlertService,
  ) {}

  async weekly(q: { from?: string; to?: string }, now = new Date()) {
    const to = q.to ? new Date(q.to) : now;
    const from = q.from ? new Date(q.from) : new Date(to.getTime() - 7 * 86_400_000);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) throw new BadRequestException({ code: 'BAD_PERIOD', message: 'الفترة غلط: from لازم قبل to' });
    if (to.getTime() - from.getTime() > 92 * 86_400_000) throw new BadRequestException({ code: 'BAD_PERIOD', message: 'أقصى فترة 92 يوم' });
    await this.stats.flush();
    const p = [from.toISOString(), to.toISOString()];

    const rows: StatRow[] = await this.ds.query(
      `SELECT "method", "route", sum("requests") requests, sum("client_errors") client_errors, sum("server_errors") server_errors, sum("total_ms") total_ms,
              sum("b0") b0, sum("b1") b1, sum("b2") b2, sum("b3") b3, sum("b4") b4, sum("b5") b5, sum("b6") b6
         FROM "ops_request_stats" WHERE "hour" >= date_trunc('hour', $1::timestamptz) AND "hour" < $2 GROUP BY 1, 2`, p);
    const routes = rows.map((r) => ({ method: r.method, route: r.route, ...summarize([r]) }));
    const rank = (x: (typeof routes)[number]) => (x.p95Ms === null ? -1 : x.buckets.findIndex((_, i) => x.buckets.slice(0, i + 1).reduce((a, y) => a + y, 0) >= x.requests * 0.95));
    const slowest = routes.filter((r) => r.requests >= 5).sort((a, b) => rank(b) - rank(a) || b.requests - a.requests).slice(0, 10)
      .map(({ method, route, requests, p95Ms, avgMs, withinTarget }) => ({ method, route, requests, p95Ms, avgMs, withinTarget }));
    const errors = routes.filter((r) => r.serverErrors > 0).sort((a, b) => b.serverErrors - a.serverErrors).slice(0, 10)
      .map(({ method, route, requests, serverErrors }) => ({ method, route, requests, serverErrors }));

    const auth: { action: string; c: string }[] = await this.ds.query(
      `SELECT "action", count(*) c FROM "audit_log" WHERE "at" >= $1 AND "at" < $2 AND "action" IN ('auth.login', 'auth.login_failed', 'auth.account_locked', 'auth.refresh_reuse_detected') GROUP BY 1`, p);
    const authBy = Object.fromEntries(auth.map((a) => [a.action, n(a.c)]));
    const [{ c: activeUsers }] = await this.ds.query(`SELECT count(DISTINCT "user_id") c FROM "audit_log" WHERE "at" >= $1 AND "at" < $2 AND "action" = 'auth.login'`, p);

    // 13.3: الحسابات الحساسة (REQUIRE_2FA_ROLES) اللي لسه مافعّلتش 2FA، واللي لسه ماغيّرتش كلمة السر المؤقتة. أعداد بس
    const twoFactorRoles = requiredTwoFactorRoles();
    const [{ c: twoFactorPending }] = twoFactorRoles.length
      ? await this.ds.query(`SELECT count(*) c FROM "users" WHERE "active" AND NOT "totp_enabled" AND "role" = ANY($1)`, [twoFactorRoles])
      : [{ c: 0 }];
    const [{ c: passwordChangePending }] = await this.ds.query(`SELECT count(*) c FROM "users" WHERE "active" AND "must_change_password"`);

    const changes: { collection: string; op: string; c: string }[] = await this.ds.query(
      `SELECT "collection", "op", count(*) c FROM "changes" WHERE "at" >= $1 AND "at" < $2 GROUP BY 1, 2 ORDER BY 1, 2`, p);
    const activity: Record<string, { insert: number; update: number; delete: number }> = {};
    for (const c of changes) (activity[c.collection] ??= { insert: 0, update: 0, delete: 0 })[c.op as 'insert'] = n(c.c);

    const [{ c: backupAlerts }] = await this.ds.query(
      `SELECT count(DISTINCT "entity_id") c FROM "notifications" WHERE "kind" = 'backup.alert' AND "created_at" >= $1 AND "created_at" < $2`, p);
    let raw: string | null = null;
    if (this.backup.file) { try { raw = await readFile(this.backup.file, 'utf8'); } catch { raw = null; } }
    const bh = this.backup.file ? evaluateBackupStatus(raw, now, Number(process.env.BACKUP_ALERT_STALE_MINUTES || 120)) : null;

    const [{ c: unbalanced }] = await this.ds.query(
      `SELECT count(*) c FROM (SELECT j."id" FROM "gl_journals" j JOIN "gl_journal_lines" l ON l."journal_id" = j."id"
         WHERE j."status" = 'posted' GROUP BY j."id" HAVING sum(l."debit") <> sum(l."credit")) x`);
    const [{ c: stuckKeys }] = await this.ds.query(`SELECT count(*) c FROM "idempotency_keys" WHERE "status_code" IS NULL AND "created_at" < now() - interval '1 hour'`);
    const applied: { name: string }[] = await this.ds.query(`SELECT "name" FROM "typeorm_migrations"`);
    const names = new Set(applied.map((r) => r.name));
    const pendingMigrations = MIGRATIONS.map((m) => m.name).filter((x) => !names.has(x)).length;

    const isRead = (m: string) => m === 'GET' || m === 'HEAD';
    return {
      period: { from: from.toISOString(), to: to.toISOString() },
      generatedAt: now.toISOString(),
      version: SERVER_VERSION,
      targetP95Ms: P95_TARGET_MS,
      requests: {
        all: summarize(rows),
        reads: summarize(rows.filter((r) => isRead(r.method))),
        writes: summarize(rows.filter((r) => !isRead(r.method))),
      },
      slowest,
      errors,
      security: {
        logins: authBy['auth.login'] ?? 0,
        failedLogins: authBy['auth.login_failed'] ?? 0,
        lockedAccounts: authBy['auth.account_locked'] ?? 0,
        refreshReuse: authBy['auth.refresh_reuse_detected'] ?? 0,
        activeUsers: n(activeUsers),
        twoFactorRoles,
        twoFactorPending: n(twoFactorPending),
        passwordChangePending: n(passwordChangePending),
      },
      activity,
      backup: {
        alertsInPeriod: n(backupAlerts),
        current: bh ? { state: bh.state, checkedAt: bh.checkedAt, problems: bh.codes.map(backupProblemLabel) } : { state: 'unconfigured', checkedAt: null, problems: [] },
      },
      integrity: { unbalancedPostedJournals: n(unbalanced), stuckIdempotencyKeys: n(stuckKeys), pendingMigrations },
    };
  }
}
