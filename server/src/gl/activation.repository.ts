import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import type { J } from './gl-rules';

/** بوابة التفعيل (10.8): حالة المحاسبة (ظل / مفعّلة) وسجل البوابة (إلحاق بس) */
@Injectable()
export class ActivationRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private m(em?: EntityManager) { return em ?? this.ds.manager; }

  async state(em?: EntityManager, lock = false): Promise<{ mode: 'shadow' | 'active'; changed_by: string | null; changed_at: Date | null; row_version: number }> {
    return (await this.m(em).query(`SELECT mode, changed_by, changed_at, row_version FROM gl_activation_state WHERE id = 1${lock ? ' FOR UPDATE' : ''}`))[0];
  }
  /** القوائم والتقارير بتقول «وضع ظل» لحد التفعيل */
  async isShadow(em?: EntityManager): Promise<boolean> { return (await this.state(em))?.mode !== 'active'; }
  async setMode(em: EntityManager, mode: 'shadow' | 'active', by: string): Promise<void> {
    await em.query(`UPDATE gl_activation_state SET mode = $1, changed_by = $2, changed_at = now(), row_version = row_version + 1 WHERE id = 1`, [mode, by]);
  }
  async addLog(em: EntityManager, r: { by: string; kind: string; reference: string; notes: string | null; gates: unknown }): Promise<void> {
    await em.query(`INSERT INTO gl_activation_log (by, kind, reference, notes, gates) VALUES ($1, $2, $3, $4, $5::jsonb)`, [r.by, r.kind, r.reference, r.notes, r.gates == null ? null : JSON.stringify(r.gates)]);
  }
  log(em?: EntityManager): Promise<J[]> {
    return this.m(em).query(`SELECT l.id::text AS id, l.at, l.kind, l.reference, l.notes, l.gates, l.by, u.role AS by_role, coalesce(nullif(u.name, ''), u.username, '') AS by_name
      FROM gl_activation_log l LEFT JOIN users u ON u.id = l.by ORDER BY l.at, l.id`);
  }
  async userName(id: string | null, em?: EntityManager): Promise<string> {
    if (!id) return '';
    return (await this.m(em).query(`SELECT coalesce(nullif(name, ''), username) AS n FROM users WHERE id = $1`, [id]))[0]?.n ?? '';
  }
  /** أنواع مستندات الاعتماد المطلوبة: موجودة وشغّالة وليها مسار شغّال */
  approvalSetup(codes: string[], em?: EntityManager): Promise<{ code: string; active: boolean; has_workflow: boolean }[]> {
    return this.m(em).query(`SELECT t.code, t.active, EXISTS (SELECT 1 FROM approval_workflows w WHERE w.document_type = t.code AND w.active) AS has_workflow
      FROM approval_document_types t WHERE t.code = ANY($1::text[])`, [codes]);
  }
  async accountCount(em?: EntityManager): Promise<number> { return (await this.m(em).query(`SELECT count(*)::int AS n FROM gl_accounts`))[0].n; }
  async postedOpening(em?: EntityManager): Promise<{ as_of: string; number: string | null } | null> {
    return (await this.m(em).query(`SELECT to_char(s.as_of, 'YYYY-MM-DD') AS as_of, j.number FROM gl_opening_sets s LEFT JOIN gl_journals j ON j.id = s.journal_id
      WHERE s.status = 'posted' ORDER BY s.as_of LIMIT 1`))[0] ?? null;
  }
  /** آخر تاريخ قيد مرحّل (الفحوصات بتتحسب لحد الأحدث من النهارده وده — الاستحقاق بيترحّل لآخر الشهر) */
  async lastPostedDate(em?: EntityManager): Promise<string | null> {
    return (await this.m(em).query(`SELECT to_char(max(date), 'YYYY-MM-DD') AS d FROM gl_journals WHERE status = 'posted'`))[0]?.d ?? null;
  }
  async pendingAll(em?: EntityManager): Promise<{ journals: number; batches: number; openings: number }> {
    const [r] = await this.m(em).query(`SELECT
      (SELECT count(*)::int FROM gl_journals WHERE status IN ('submitted', 'approved') AND batch_id IS NULL) AS journals,
      (SELECT count(*)::int FROM gl_posting_batches WHERE status IN ('submitted', 'approved')) AS batches,
      (SELECT count(*)::int FROM gl_opening_sets WHERE status IN ('submitted', 'approved')) AS openings`);
    return r;
  }
}
