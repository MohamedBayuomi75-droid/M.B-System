import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { OPENING_ENTRY } from '../common/opening-entries';
import type { J } from './gl-rules';

export interface LedgerFilter { accountIds?: string[]; partyType?: string; partyId?: string; costCenterId?: string; from?: string; to?: string }

/** دفتر الأستاذ والتدفقات النقدية (قراءة بس، من القيود المرحّلة) */
@Injectable()
export class LedgerRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private where(q: LedgerFilter): { sql: string; args: unknown[] } {
    const w = [`j.status = 'posted'`], args: unknown[] = [];
    const add = (cond: string, v: unknown) => { args.push(v); w.push(cond.replace('?', `$${args.length}`)); };
    if (q.accountIds) add('l.account_id = ANY(?)', q.accountIds);
    if (q.partyType) add('l.party_type = ?', q.partyType);
    if (q.partyId) add('l.party_id = ?', q.partyId);
    if (q.costCenterId) add('l.cost_center_id = ?', q.costCenterId);
    if (q.to) add('j.date <= ?::date', q.to);
    return { sql: w.join(' AND '), args };
  }
  /** حركات الفترة بالترتيب، ومعاها المستند المصدر والطرف */
  lines(q: LedgerFilter): Promise<J[]> {
    const { sql, args } = this.where(q);
    if (q.from) args.push(q.from);
    return this.ds.query(`SELECT j.id AS journal_id, j.number, to_char(j.date, 'YYYY-MM-DD') AS date, j.description AS journal_description, j.source_type, j.source_id, l.account_id,
        cc.code AS cc_code, l.debit::text AS debit, l.credit::text AS credit, l.description, l.party_type, l.party_id
      FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id LEFT JOIN cost_centers cc ON cc.id = l.cost_center_id
      WHERE ${sql}${q.from ? ` AND j.date >= $${args.length}::date` : ''} ORDER BY j.date, j.number, l.line_no`, args);
  }
  /** المدين والدائن قبل بداية الفترة (الرصيد الافتتاحي) */
  async before(q: LedgerFilter, from: string): Promise<{ debit: string; credit: string }> {
    const { sql, args } = this.where({ ...q, to: undefined });
    args.push(from);
    return (await this.ds.query(`SELECT coalesce(sum(l.debit), 0)::text AS debit, coalesce(sum(l.credit), 0)::text AS credit FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id
      WHERE ${sql} AND j.date < $${args.length}::date`, args))[0];
  }
  /** حسابات النقدية الفعلية: مجموعة 121 من غير الشيكات تحت التحصيل، وأي حساب مربوط بخزنة أو بنك */
  async cashAccountIds(): Promise<string[]> {
    return (await this.ds.query(`SELECT a.id FROM gl_accounts a WHERE (a.code LIKE '121%' AND length(a.code) > 3 AND a.system_key IS DISTINCT FROM 'cheques.receivable') OR EXISTS (SELECT 1 FROM treasuries t WHERE t.account_id = a.id)`)).map((r: { id: string }) => r.id);
  }
  /**
   * صافي كل (قيد، حساب، نوع طرف) للقيود اللي لمست النقدية في الفترة — من غير القيد الافتتاحي (رصيد أول المدة مش تدفق).
   * `settles`: كود الالتزام اللي الشيك المصروف سدّده لو مورد أصل أو مصروف آجل (نوع الطرف لوحده مايكفيش).
   */
  cashJournals(cashIds: string[], from: string, to: string): Promise<{ journal_id: string; account_id: string; party_type: string | null; settles: string | null; net: string }[]> {
    return this.ds.query(`SELECT l.journal_id, l.account_id, l.party_type, q.settles, sum(l.debit - l.credit)::text AS net FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id
        LEFT JOIN LATERAL (SELECT CASE c.source_type WHEN 'asset-payment' THEN (SELECT a.code FROM gl_accounts a WHERE a.system_key = 'ap.assets')
            WHEN 'expense-payment' THEN (SELECT a.code FROM general_expense_payments p JOIN general_expenses g ON g.id = p.expense_id JOIN gl_accounts a ON a.id = g.credit_account_id WHERE p.id::text = c.source_id) END AS settles
          FROM cheque_settlements c WHERE c.id::text = j.source_id) q ON j.source_type LIKE 'cheque-settlement%'
      WHERE j.status = 'posted' AND j.date BETWEEN $2::date AND $3::date AND (${OPENING_ENTRY}) IS NOT TRUE
        AND EXISTS (SELECT 1 FROM gl_journal_lines c WHERE c.journal_id = j.id AND c.account_id = ANY($1))
      GROUP BY 1, 2, 3, 4 ORDER BY 1, 2, 3`, [cashIds, from, to]);
  }
  /** رصيد النقدية: قبل الفترة (ومعاه القيد الافتتاحي لو تاريخه جواها)، ولحد آخرها */
  async cashBalances(cashIds: string[], from: string, to: string): Promise<{ opening: string; closing: string }> {
    return (await this.ds.query(`SELECT coalesce(sum(l.debit - l.credit) FILTER (WHERE j.date < $2::date OR ${OPENING_ENTRY}), 0)::text AS opening, coalesce(sum(l.debit - l.credit), 0)::text AS closing
      FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id WHERE j.status = 'posted' AND l.account_id = ANY($1) AND j.date <= $3::date`, [cashIds, from, to]))[0];
  }
}
