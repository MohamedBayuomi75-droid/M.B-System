import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import type { J } from './gl-rules';

/** طبقة الوصول (10.1): دليل الحسابات، ومراكز التكلفة، والسنة المالية وفتراتها، والمشاريع (لمراكز التكلفة) */
@Injectable()
export class GlRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private m(em?: EntityManager) { return em ?? this.ds.manager; }

  // ---------- الحسابات
  accounts(em?: EntityManager): Promise<J[]> {
    return this.m(em).query(`SELECT a.*, (SELECT count(*)::int FROM gl_accounts c WHERE c.parent_id = a.id) AS child_count FROM gl_accounts a ORDER BY a.code`);
  }
  async account(id: string, em?: EntityManager, lock = false): Promise<J | null> {
    return (await this.m(em).query(`SELECT a.*, (SELECT count(*)::int FROM gl_accounts c WHERE c.parent_id = a.id) AS child_count FROM gl_accounts a WHERE a.id = $1${lock ? ' FOR UPDATE OF a' : ''}`, [id]))[0] ?? null;
  }
  async accountByCode(code: string, em?: EntityManager): Promise<J | null> { return (await this.m(em).query(`SELECT * FROM gl_accounts WHERE code = $1`, [code]))[0] ?? null; }
  async countAccounts(em?: EntityManager): Promise<number> { return (await this.m(em).query(`SELECT count(*)::int AS n FROM gl_accounts`))[0].n; }
  async insertAccount(em: EntityManager, r: J): Promise<void> {
    await em.query(`INSERT INTO gl_accounts (id, code, name, parent_id, level, type, requires_cost_center, system_key, description, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [r.id, r.code, r.name, r.parent_id, r.level, r.type, r.requires_cost_center, r.system_key ?? null, r.description ?? '', r.created_by ?? null]);
  }
  async updateAccount(em: EntityManager, id: string, set: J): Promise<void> {
    const keys = Object.keys(set); if (!keys.length) return;
    await em.query(`UPDATE gl_accounts SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, row_version = row_version + 1, updated_at = now() WHERE id = $1`, [id, ...keys.map((k) => set[k])]);
  }
  async hasLines(id: string, em?: EntityManager): Promise<boolean> { return (await this.m(em).query(`SELECT 1 FROM gl_journal_lines WHERE account_id = $1 LIMIT 1`, [id])).length > 0; }
  async deleteAccount(em: EntityManager, id: string): Promise<void> { await em.query(`DELETE FROM gl_accounts WHERE id = $1`, [id]); }

  // ---------- مراكز التكلفة
  costCenters(em?: EntityManager): Promise<J[]> { return this.m(em).query(`SELECT * FROM cost_centers ORDER BY kind = 'project', array_position(ARRAY['admin', 'equipment', 'shared', 'supply', 'other'], kind), code`); }
  async costCenter(id: string, em?: EntityManager, lock = false): Promise<J | null> { return (await this.m(em).query(`SELECT * FROM cost_centers WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id]))[0] ?? null; }
  async costCenterByCode(code: string, em?: EntityManager): Promise<J | null> { return (await this.m(em).query(`SELECT * FROM cost_centers WHERE code = $1`, [code]))[0] ?? null; }
  async insertCostCenter(em: EntityManager, r: J): Promise<void> {
    await em.query(`INSERT INTO cost_centers (id, code, name, kind, project_id) VALUES ($1, $2, $3, $4, $5)`, [r.id, r.code, r.name, r.kind, r.project_id ?? null]);
  }
  async updateCostCenter(em: EntityManager, id: string, set: J): Promise<void> {
    const keys = Object.keys(set); if (!keys.length) return;
    await em.query(`UPDATE cost_centers SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, row_version = row_version + 1, updated_at = now() WHERE id = $1`, [id, ...keys.map((k) => set[k])]);
  }
  projects(em?: EntityManager): Promise<{ id: string; name: string; code: string; status: string }[]> {
    return this.m(em).query(`SELECT id, coalesce(data->>'name', '') AS name, coalesce(data->>'code', '') AS code, coalesce(data->>'status', '') AS status FROM legacy_records WHERE collection = 'projects' AND deleted_at IS NULL ORDER BY data->>'code', data->>'name'`);
  }

  // ---------- الخزاين والبنوك (10.3)
  treasuries(em?: EntityManager): Promise<J[]> {
    return this.m(em).query(`SELECT t.*, a.code AS account_code, a.name AS account_name,
      coalesce((SELECT sum(l.debit - l.credit) FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id WHERE j.status = 'posted' AND l.account_id = t.account_id), 0)::text AS balance
      FROM treasuries t JOIN gl_accounts a ON a.id = t.account_id ORDER BY t.kind <> 'cash', t.code`);
  }
  async treasury(id: string, em?: EntityManager, lock = false): Promise<J | null> { return (await this.m(em).query(`SELECT * FROM treasuries WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id]))[0] ?? null; }
  async insertTreasury(em: EntityManager, r: J): Promise<void> {
    await em.query(`INSERT INTO treasuries (id, code, name, kind, account_id, bank_name, account_no, created_by, custodian) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [r.id, r.code, r.name, r.kind, r.account_id, r.bank_name ?? '', r.account_no ?? '', r.created_by ?? null, r.custodian ?? '']);
  }
  async updateTreasury(em: EntityManager, id: string, set: J): Promise<void> {
    const keys = Object.keys(set); if (!keys.length) return;
    await em.query(`UPDATE treasuries SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, row_version = row_version + 1, updated_at = now() WHERE id = $1`, [id, ...keys.map((k) => set[k])]);
  }

  // ---------- السنة المالية والفترات
  years(em?: EntityManager): Promise<J[]> { return this.m(em).query(`SELECT year, to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(end_date, 'YYYY-MM-DD') AS end_date FROM fiscal_years ORDER BY year DESC`); }
  async yearExists(year: number, em?: EntityManager): Promise<boolean> { return (await this.m(em).query(`SELECT 1 FROM fiscal_years WHERE year = $1`, [year])).length > 0; }
  periods(year?: number, em?: EntityManager, lock = false): Promise<J[]> {
    return this.m(em).query(`SELECT id, year, period_no, to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(end_date, 'YYYY-MM-DD') AS end_date, status, closed_by, closed_at, row_version
      FROM fiscal_periods ${year ? 'WHERE year = $1' : ''} ORDER BY year DESC, period_no${lock ? ' FOR UPDATE' : ''}`, year ? [year] : []);
  }
  async insertYear(em: EntityManager, year: number, start: string, end: string, by: string, periods: { id: string; period_no: number; start_date: string; end_date: string }[]): Promise<void> {
    await em.query(`INSERT INTO fiscal_years (year, start_date, end_date, created_by) VALUES ($1, $2, $3, $4)`, [year, start, end, by]);
    for (const p of periods) await em.query(`INSERT INTO fiscal_periods (id, year, period_no, start_date, end_date) VALUES ($1, $2, $3, $4, $5)`, [p.id, year, p.period_no, p.start_date, p.end_date]);
  }
  async setPeriod(em: EntityManager, id: string, status: 'open' | 'closed', by: string | null): Promise<void> {
    await em.query(`UPDATE fiscal_periods SET status = $2, closed_by = $3, closed_at = CASE WHEN $2 = 'closed' THEN now() ELSE NULL END, row_version = row_version + 1 WHERE id = $1`, [id, status, status === 'closed' ? by : null]);
  }
  /** المستندات المعلّقة (في الاعتماد / معتمدة) بتاريخ جوه الفترة: قيود، ودفعات ترحيل، وأرصدة افتتاحية */
  async pendingInPeriod(start: string, end: string, em?: EntityManager): Promise<{ journals: number; batches: number; openings: number }> {
    const [r] = await this.m(em).query(`SELECT
      (SELECT count(*)::int FROM gl_journals WHERE status IN ('submitted', 'approved') AND date BETWEEN $1 AND $2) AS journals,
      (SELECT count(DISTINCT b.id)::int FROM gl_posting_batches b JOIN gl_journals j ON j.batch_id = b.id WHERE b.status IN ('submitted', 'approved') AND j.date BETWEEN $1 AND $2) AS batches,
      (SELECT count(*)::int FROM gl_opening_sets WHERE status IN ('submitted', 'approved') AND as_of BETWEEN $1 AND $2) AS openings`, [start, end]);
    return r;
  }
  async addPeriodHistory(em: EntityManager, periodId: string, by: string, action: 'closed' | 'reopened', reason: string | null): Promise<void> {
    await em.query(`INSERT INTO fiscal_period_history (period_id, by, action, reason) VALUES ($1, $2, $3, $4)`, [periodId, by, action, reason]);
  }
  periodHistory(year: number, em?: EntityManager): Promise<J[]> {
    return this.m(em).query(`SELECT h.at, h.action, h.reason, p.period_no, coalesce(nullif(u.name, ''), u.username, '') AS by_name FROM fiscal_period_history h
      JOIN fiscal_periods p ON p.id = h.period_id LEFT JOIN users u ON u.id = h.by WHERE p.year = $1 ORDER BY h.at, h.id`, [year]);
  }
  users(em?: EntityManager): Promise<{ id: string; name: string }[]> { return this.m(em).query(`SELECT id, coalesce(nullif(name, ''), username) AS name FROM users`); }

  async addEvent(em: EntityManager, type: string, aggregate: string, id: string, payload: J, by: string): Promise<void> {
    const [{ n }] = await em.query(`SELECT count(*)::int AS n FROM integration_events WHERE aggregate_type = $1 AND aggregate_id = $2`, [aggregate, id]);
    await em.query(`INSERT INTO integration_events (event_type, aggregate_type, aggregate_id, idempotency_key, payload, created_by) VALUES ($1, $2, $3, $4, $5::jsonb, $6)
      ON CONFLICT (idempotency_key) DO NOTHING`, [type, aggregate, id, `${type}:${id}:${n + 1}`, JSON.stringify(payload), by]);
  }
}
