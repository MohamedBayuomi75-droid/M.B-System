import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import type { J } from './gl-rules';
import { OPENING_ENTRY } from '../common/opening-entries';

const JCOLS = `voucher_type, voucher_no, id, number, to_char(date, 'YYYY-MM-DD') AS date, description, status, source, reversal_of, reversed_by, approval_request_id, total::text AS total,
  created_by, posted_by, posted_at, cancel_reason, row_version, created_at, updated_at, source_type, source_id, batch_id`;

/** طبقة الوصول (10.2): القيود وسطورها، والأرصدة للتقارير (القيود المرحّلة بس) */
@Injectable()
export class JournalsRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private m(em?: EntityManager) { return em ?? this.ds.manager; }

  list(em?: EntityManager): Promise<J[]> { return this.m(em).query(`SELECT ${JCOLS} FROM gl_journals ORDER BY date DESC, coalesce(number, '~'), created_at DESC`); }
  async one(id: string, em?: EntityManager, lock = false): Promise<J | null> { return (await this.m(em).query(`SELECT ${JCOLS} FROM gl_journals WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id]))[0] ?? null; }
  lines(journalId: string, em?: EntityManager): Promise<J[]> {
    return this.m(em).query(`SELECT l.line_no, l.account_id, a.code AS account_code, a.name AS account_name, a.system_key, l.cost_center_id, cc.code AS cc_code, cc.name AS cc_name,
      l.debit::text AS debit, l.credit::text AS credit, l.description, l.party_type, l.party_id FROM gl_journal_lines l JOIN gl_accounts a ON a.id = l.account_id LEFT JOIN cost_centers cc ON cc.id = l.cost_center_id
      WHERE l.journal_id = $1 ORDER BY l.line_no`, [journalId]);
  }
  /** المصروف اللي دفعة السداد تبعه (لفتح المستند الأصلي) */
  async expenseOfPayment(id: string): Promise<string | null> { return (await this.ds.query(`SELECT expense_id::text AS id FROM general_expense_payments WHERE id::text = $1`, [id]))[0]?.id ?? null; }
  async assetOfPayment(id: string): Promise<string | null> { return (await this.ds.query(`SELECT asset_id::text AS id FROM asset_payments WHERE id::text = $1`, [id]))[0]?.id ?? null; }
  async openingDate(em?: EntityManager): Promise<string | null> { return (await this.m(em).query(`SELECT to_char(min(as_of), 'YYYY-MM-DD') AS d FROM gl_opening_sets WHERE status = 'posted'`))[0]?.d ?? null; }
  treasuries(em?: EntityManager): Promise<J[]> { return this.m(em).query(`SELECT id, name, account_id, active FROM treasuries`); }
  /** المستند المصدر اتلغى وله قيد عكسي من قالب العكس (مرحَّل أو في دفعة) — عشان مايتعكسش مرتين */
  async hasReversalDoc(type: string, id: string, em: EntityManager): Promise<boolean> {
    return (await em.query(`SELECT 1 FROM gl_journals WHERE source_type = $1 || '-reversal' AND source_id = $2 AND status <> 'cancelled' LIMIT 1`, [type, id])).length > 0;
  }
  async insert(em: EntityManager, r: J): Promise<void> {
    await em.query(`INSERT INTO gl_journals (id, date, description, reversal_of, total, created_by, source) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [r.id, r.date, r.description, r.reversal_of ?? null, r.total, r.created_by, r.source ?? 'manual']);
  }
  async replaceLines(em: EntityManager, journalId: string, lines: J[]): Promise<void> {
    await em.query(`DELETE FROM gl_journal_lines WHERE journal_id = $1`, [journalId]);
    for (const [i, l] of lines.entries()) {
      await em.query(`INSERT INTO gl_journal_lines (journal_id, line_no, account_id, cost_center_id, debit, credit, description, party_type, party_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [journalId, i + 1, l.account_id, l.cost_center_id ?? null, l.debit, l.credit, l.description ?? '', l.party_type ?? null, l.party_id ?? null]);
    }
  }
  async update(em: EntityManager, id: string, set: J): Promise<void> {
    const keys = Object.keys(set); if (!keys.length) return;
    await em.query(`UPDATE gl_journals SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, row_version = row_version + 1, updated_at = now() WHERE id = $1`, [id, ...keys.map((k) => set[k])]);
  }
  /** آخر طلب اعتماد للقيد (لعرض المسار) */
  async approvalStatus(requestId: string, em?: EntityManager): Promise<string | null> {
    return (await this.m(em).query(`SELECT status FROM approval_requests WHERE id = $1`, [requestId]))[0]?.status ?? null;
  }
  async periodStatus(date: string, em?: EntityManager): Promise<string | null> {
    return (await this.m(em).query(`SELECT status FROM fiscal_periods WHERE $1::date BETWEEN start_date AND end_date`, [date]))[0]?.status ?? null;
  }

  /** سطور القيود المرحّلة (للميزان وكشف الحساب) لحد تاريخ معيّن، بفلتر مركز التكلفة. `opening`: من القيد الافتتاحي */
  postedLines(q: { from?: string; to?: string; accountId?: string; costCenterId?: string; excludeClosing?: boolean }, em?: EntityManager): Promise<J[]> {
    const where = [`j.status = 'posted'`]; const args: unknown[] = [];
    if (q.from) { args.push(q.from); where.push(`j.date >= $${args.length}`); }
    if (q.excludeClosing) where.push(`coalesce(j.source_type, '') <> 'year-closing' AND NOT EXISTS (SELECT 1 FROM gl_journals o WHERE o.id = j.reversal_of AND o.source_type = 'year-closing')`);
    if (q.to) { args.push(q.to); where.push(`j.date <= $${args.length}`); }
    if (q.accountId) { args.push(q.accountId); where.push(`l.account_id = $${args.length}`); }
    if (q.costCenterId) { args.push(q.costCenterId); where.push(`l.cost_center_id = $${args.length}`); }
    return this.m(em).query(`SELECT j.id AS journal_id, j.number, to_char(j.date, 'YYYY-MM-DD') AS date, j.description AS journal_description, j.source_type, ${OPENING_ENTRY} AS opening, l.line_no, l.account_id,
      l.cost_center_id, cc.code AS cc_code, l.debit::text AS debit, l.credit::text AS credit, l.description
      FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id LEFT JOIN cost_centers cc ON cc.id = l.cost_center_id
      WHERE ${where.join(' AND ')} ORDER BY j.date, j.number, l.line_no`, args);
  }
  accounts(em?: EntityManager): Promise<J[]> {
    return this.m(em).query(`SELECT a.id, a.code, a.name, a.parent_id, a.level, a.type, a.system_key, a.active, a.requires_cost_center, (SELECT count(*)::int FROM gl_accounts c WHERE c.parent_id = a.id) AS child_count FROM gl_accounts a ORDER BY a.code`);
  }
  costCenters(em?: EntityManager): Promise<J[]> { return this.m(em).query(`SELECT id, code, name, kind, active FROM cost_centers ORDER BY code`); }
  /** رصيد حسابات الإيرادات والمصروفات لكل (حساب، مركز تكلفة) في سنة — للإقفال */
  pnlBalances(year: number, includeClosing: boolean, em?: EntityManager): Promise<{ account_id: string; type: string; cost_center_id: string | null; balance: string }[]> {
    return this.m(em).query(`SELECT l.account_id, a.type, l.cost_center_id, sum(l.credit - l.debit)::text AS balance FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id JOIN gl_accounts a ON a.id = l.account_id
      WHERE j.status = 'posted' AND extract(year FROM j.date) = $1 AND a.type IN ('revenue', 'expense') ${includeClosing ? '' : "AND coalesce(j.source_type, '') <> 'year-closing' AND NOT EXISTS (SELECT 1 FROM gl_journals o WHERE o.id = j.reversal_of AND o.source_type = 'year-closing')"}
      GROUP BY l.account_id, a.type, l.cost_center_id HAVING sum(l.credit - l.debit) <> 0`, [year]);
  }
  async accountByKey(key: string, em?: EntityManager): Promise<J | null> { return (await this.m(em).query(`SELECT id, code FROM gl_accounts WHERE system_key = $1`, [key]))[0] ?? null; }
  async insertClosing(em: EntityManager, r: J, lines: J[]): Promise<void> {
    await em.query(`INSERT INTO gl_journals (id, date, description, total, created_by, source, source_type, source_id) VALUES ($1, $2, $3, $4, $5, 'closing', 'year-closing', $6)`, [r.id, r.date, r.description, r.total, r.created_by, r.source_id]);
    for (const [i, l] of lines.entries()) await em.query(`INSERT INTO gl_journal_lines (journal_id, line_no, account_id, cost_center_id, debit, credit, description) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [r.id, i + 1, l.account_id, l.cost_center_id ?? null, l.debit, l.credit, l.description ?? '']);
  }
  async pendingCount(year: number, em?: EntityManager): Promise<number> {
    return (await this.m(em).query(`SELECT count(*)::int AS n FROM gl_journals WHERE status IN ('submitted', 'approved') AND extract(year FROM date) = $1`, [year]))[0].n;
  }
  async closingJournal(year: number, em?: EntityManager): Promise<J | null> {
    // قيد الإقفال الشغّال (مش ملغي ومش معكوس)؛ بعد عكسه ينفع قيد جديد (source_id = سنة:رقم)
    return (await this.m(em).query(`SELECT id, status, number FROM gl_journals WHERE source_type = 'year-closing' AND source_id LIKE $1 AND status <> 'cancelled' AND reversed_by IS NULL ORDER BY created_at DESC LIMIT 1`, [`${year}:%`]))[0] ?? null;
  }
  async closingCount(year: number, em?: EntityManager): Promise<number> {
    return (await this.m(em).query(`SELECT count(*)::int AS n FROM gl_journals WHERE source_type = 'year-closing' AND source_id LIKE $1`, [`${year}:%`]))[0].n;
  }
  users(em?: EntityManager): Promise<{ id: string; name: string }[]> { return this.m(em).query(`SELECT id, coalesce(nullif(name, ''), username) AS name FROM users`); }
  async addEvent(em: EntityManager, type: string, id: string, payload: J, by: string): Promise<void> {
    const [{ n }] = await em.query(`SELECT count(*)::int AS n FROM integration_events WHERE aggregate_type = 'gl-journal' AND aggregate_id = $1`, [id]);
    await em.query(`INSERT INTO integration_events (event_type, aggregate_type, aggregate_id, idempotency_key, payload, created_by) VALUES ($1, 'gl-journal', $2, $3, $4::jsonb, $5)
      ON CONFLICT (idempotency_key) DO NOTHING`, [type, id, `${type}:${id}:${n + 1}`, JSON.stringify(payload), by]);
  }
}
