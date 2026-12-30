import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { J } from './gl-rules';
import { ORIGIN_JOIN, SOURCE_SQL } from './ledger-source';

/** شرط القيود المرحّلة على حسابات التكاليف (المجموعة 5 بأي طول كود، عشان الحسابات الفرعية ماتقعش من الإجمالي) من غير قيود إقفال السنة */
const POSTED_51 = (from?: string, to?: string, args: unknown[] = []) => {
  const w = [`j.status = 'posted'`, `a.code LIKE '5%'`, `${SOURCE_SQL} <> 'year-closing'`];
  if (from) { args.push(from); w.push(`j.date >= $${args.length}`); }
  if (to) { args.push(to); w.push(`j.date <= $${args.length}`); }
  return { where: w.join(' AND '), args };
};
const FROM = `gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id ${ORIGIN_JOIN} JOIN gl_accounts a ON a.id = l.account_id LEFT JOIN cost_centers cc ON cc.id = l.cost_center_id`;

/** طبقة الوصول لتقرير التكاليف من الأستاذ (قراءة بس) */
@Injectable()
export class CostLedgerRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  /** صافي (مدين − دائن) وعدد السطور والقيود لكل حساب تكلفة */
  byAccount(from?: string, to?: string): Promise<J[]> {
    const { where, args } = POSTED_51(from, to);
    return this.ds.query(`SELECT a.code, a.name, (coalesce(sum(l.debit), 0) - coalesce(sum(l.credit), 0))::text AS net, count(*)::int AS lines, count(DISTINCT j.id)::int AS journals FROM ${FROM} WHERE ${where} GROUP BY a.code, a.name ORDER BY a.code`, args);
  }
  /** صافي لكل نوع مركز تكلفة (project / admin / equipment / other / none) */
  byCenterKind(from?: string, to?: string): Promise<J[]> {
    const { where, args } = POSTED_51(from, to);
    return this.ds.query(`SELECT coalesce(cc.kind, 'none') AS kind, (coalesce(sum(l.debit), 0) - coalesce(sum(l.credit), 0))::text AS net, count(*)::int AS lines FROM ${FROM} WHERE ${where} GROUP BY 1 ORDER BY 1`, args);
  }
  /** صافي لكل مصدر قيد (مستند، يدوي…)، والعكس مع أصله. الأكبر الأول */
  bySource(from?: string, to?: string): Promise<J[]> {
    const { where, args } = POSTED_51(from, to);
    return this.ds.query(`SELECT ${SOURCE_SQL} AS source, sum(l.debit - l.credit)::text AS net, count(*)::int AS lines, count(DISTINCT j.id)::int AS journals FROM ${FROM} WHERE ${where} GROUP BY 1 ORDER BY abs(sum(l.debit - l.credit)) DESC, 1`, args);
  }
  /** دفتر المصادر: كل سطر بقيده ومستنده ومركزه */
  async lines(f: { from?: string; to?: string; family?: string; exception?: string; source?: string; offset: number; limit: number }): Promise<{ rows: J[]; total: number }> {
    const { where, args } = POSTED_51(f.from, f.to);
    const w = [where];
    if (f.family) { args.push(`${f.family}%`); w.push(`a.code LIKE $${args.length}`); }
    if (f.source) { args.push(f.source); w.push(`${SOURCE_SQL} = $${args.length}`); }
    if (f.exception === 'no-center') w.push(`l.cost_center_id IS NULL`);
    if (f.exception === 'unallocated') w.push(`cc.id IS NOT NULL AND cc.kind <> 'project'`);
    const W = w.join(' AND ');
    const [{ n }] = await this.ds.query(`SELECT count(*)::int AS n FROM ${FROM} WHERE ${W}`, args);
    const rows = await this.ds.query(`SELECT j.id AS journal_id, j.number, to_char(j.date, 'YYYY-MM-DD') AS date, j.source_type, coalesce(j.source_id, o.source_id) AS source_id, j.reversal_of, ${SOURCE_SQL} AS source, a.code AS account_code, a.name AS account_name,
        cc.code AS cc_code, cc.name AS cc_name, cc.kind AS cc_kind, l.debit::text AS debit, l.credit::text AS credit, (l.debit - l.credit)::text AS net, l.description,
        (SELECT g.code FROM general_expenses g WHERE j.source_type = 'expense-item' AND g.id::text = j.source_id) AS doc_code
      FROM ${FROM} WHERE ${W} ORDER BY j.date DESC, j.number DESC, l.line_no LIMIT ${Number(f.limit)} OFFSET ${Number(f.offset)}`, args);
    return { rows, total: n };
  }
  /** مصروفات عامة على حسابات الفرع 51 اتبعتت/اتعتمدت ولسه ماترحّلتش (ملتزم بيها، مش في الأستاذ، فمابتتعدّش مرتين) */
  pendingCommitments(from?: string, to?: string): Promise<J[]> {
    const args: unknown[] = []; const w = [`g.status IN ('بانتظار الاعتماد', 'معتمد')`, `a.code LIKE '5%'`,
      `NOT EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = 'expense-item' AND j.source_id = g.id::text AND j.status <> 'cancelled')`];
    if (from) { args.push(from); w.push(`g.expense_date >= $${args.length}`); }
    if (to) { args.push(to); w.push(`g.expense_date <= $${args.length}`); }
    return this.ds.query(`SELECT g.status, substring(a.code, 1, 3) AS family, count(*)::int AS n, coalesce(sum(g.total), 0)::text AS sum FROM general_expenses g JOIN gl_accounts a ON a.id = g.account_id WHERE ${w.join(' AND ')} GROUP BY 1, 2 ORDER BY 2, 1`, args);
  }
  families(): Promise<J[]> { return this.ds.query(`SELECT code, name FROM gl_accounts WHERE code ~ '^5[0-9]{2}$' ORDER BY code`); }
}
