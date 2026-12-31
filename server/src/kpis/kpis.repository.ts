import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/** 11.1: وقت الحساب من قاعدة البيانات (asOf واحد لكل الأرقام، بتوقيت القاهرة) */
@Injectable()
export class KpisRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  async clock(): Promise<{ asOf: string; today: string }> {
    const [r] = await this.ds.query(`SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "asOf", to_char(now() AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD') AS today`);
    return r;
  }

  /** 11.7: الإعدادات (مستند settings) — حدود التنبيهات */
  async settings(): Promise<{ data: Record<string, unknown>; rev: number }> {
    const [r] = await this.ds.query(`SELECT data, rev FROM docs WHERE key = 'settings'`);
    return { data: r?.data && typeof r.data === 'object' ? r.data : {}, rev: r?.rev ?? 0 };
  }

  /**
   * 11.6: سجل التدقيق — 3 مصادر بترتيب الوقت (الأحدث الأول): تعديلات البيانات (changes)، وأحداث الموديولات (integration_events)،
   * وأحداث الأمان والإدارة (audit_log). اليوم بتوقيت القاهرة. تفاصيل الأحداث (payload) مابترجعش — النوع والسجل بس.
   */
  private auditSql(f: AuditFilter, params: unknown[]) {
    const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
    const day = (col: string) => `(${col} AT TIME ZONE 'Africa/Cairo')::date BETWEEN ${p(f.from)}::date AND ${p(f.to)}::date`;
    const src = `
      SELECT 'data'::text AS source, c.at, c.user_id::text AS user_id, u.username, u.name AS user_name, c.op AS action, c.collection AS entity, c.record_id AS entity_id,
        jsonb_build_object('fields', to_jsonb(c.fields), 'rev', c.rev) AS details, 'c' || c.seq::text AS key
        FROM changes c LEFT JOIN users u ON u.id = c.user_id WHERE ${day('c.at')}
      UNION ALL
      SELECT 'event', e.occurred_at, e.created_by::text, u.username, u.name, e.event_type, e.aggregate_type, e.aggregate_id, NULL::jsonb, 'e' || e.seq::text
        FROM integration_events e LEFT JOIN users u ON u.id = e.created_by WHERE ${day('e.occurred_at')}
      UNION ALL
      SELECT 'security', a.at, a.user_id::text, coalesce(a.username, u.username), u.name,
        CASE WHEN a.action = 'ui' THEN coalesce(a.details->>'action', 'ui') ELSE a.action END, a.entity, a.entity_id,
        CASE WHEN a.action = 'ui' THEN jsonb_build_object('text', a.details->>'details') ELSE a.details END, 'a' || a.id::text
        FROM audit_log a LEFT JOIN users u ON u.id = a.user_id WHERE ${day('a.at')}`;
    const where: string[] = [];
    if (f.source) where.push(`source = ${p(f.source)}`);
    if (f.userId) where.push(`user_id = ${p(f.userId)}`);
    if (f.entity) where.push(`entity = ${p(f.entity)}`);
    if (f.q) { const like = p(`%${f.q}%`); where.push(`(entity_id ILIKE ${like} OR action ILIKE ${like} OR coalesce(entity, '') ILIKE ${like} OR coalesce(username, '') ILIKE ${like} OR coalesce(details::text, '') ILIKE ${like})`); }
    return `SELECT * FROM (${src}) x${where.length ? ' WHERE ' + where.join(' AND ') : ''}`;
  }
  /** القيمة قبل وبعد لتعديلات البيانات المعروضة بس (changes.diff) — المفتاح: رقم التغيير */
  async auditDiffs(seqs: string[]): Promise<Map<string, { op: string; collection: string; record_id: string; diff: Record<string, unknown> | null }>> {
    if (!seqs.length) return new Map();
    const rows = await this.ds.query(`SELECT seq::text AS seq, op, collection, record_id, diff FROM changes WHERE seq = ANY($1::bigint[])`, [seqs]);
    return new Map(rows.map((r: { seq: string; op: string; collection: string; record_id: string; diff: Record<string, unknown> | null }) => [r.seq, r]));
  }
  async auditEntries(f: AuditFilter): Promise<{ rows: AuditRow[]; total: number; bySource: Record<string, number>; byUser: { user_id: string | null; username: string | null; user_name: string | null; n: number }[] }> {
    const params: unknown[] = [];
    const base = this.auditSql(f, params);
    const lim = params.length;
    const [rows, agg, users] = await Promise.all([
      this.ds.query(`${base} ORDER BY at DESC, key DESC LIMIT $${lim + 1} OFFSET $${lim + 2}`, [...params, f.limit, f.offset]),
      this.ds.query(`SELECT source, count(*)::int AS n FROM (${base}) y GROUP BY source`, params),
      this.ds.query(`SELECT user_id, max(username) AS username, max(user_name) AS user_name, count(*)::int AS n FROM (${base}) y GROUP BY user_id ORDER BY n DESC LIMIT 20`, params),
    ]);
    const bySource: Record<string, number> = { data: 0, event: 0, security: 0 };
    for (const a of agg as { source: string; n: number }[]) bySource[a.source] = a.n;
    return { rows, total: Object.values(bySource).reduce((s, n) => s + n, 0), bySource, byUser: users };
  }
}

export interface AuditFilter { from: string; to: string; source?: string; userId?: string; entity?: string; q?: string; limit: number; offset: number }
export interface AuditRow { source: string; at: Date; user_id: string | null; username: string | null; user_name: string | null; action: string; entity: string | null; entity_id: string | null; details: Record<string, unknown> | null; key: string }
