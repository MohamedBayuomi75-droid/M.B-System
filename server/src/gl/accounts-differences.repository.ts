import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { MANUAL_ENTRY, OPENING_ENTRY } from '../common/opening-entries';
import { stands } from './cheque-sql';

/**
 * رصيد حساب (مدين − دائن) من القيود المرحّلة، لسطور الأطراف لوحدها (`party`) ولغيرها لوحدها: `upto` لحد التاريخ و`later` بعده.
 * ومن `upto`: `opening` القيد الافتتاحي، و`manual` قيود يدوية «الذمم» مابتشوفهاش، و`expense` التزام المصروفات الآجلة وسدادها.
 */
export interface SplitBalance { account_id: string; code: string; name: string; system_key: string | null; party: boolean; upto: string; later: string; opening: string; manual: string; expense: string }

/** قراية بس: أرصدة الأصول والالتزامات مقسومة بالسبب، عشان فرق كروت المحاسبة عن «الذمم والمدفوعات» */
@Injectable()
export class AccountsDifferencesRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  balances(asOf: string): Promise<SplitBalance[]> {
    const sum = (where: string) => `coalesce(sum(l.debit - l.credit) FILTER (WHERE ${where}), 0)::text`;
    return this.ds.query(`WITH credit AS (
        SELECT j.id, g.credit_account_id AS account_id FROM gl_journals j JOIN general_expenses g ON g.id::text = j.source_id AND g.pay_method = 'credit' WHERE j.source_type IN ('expense-item', 'expense-item-reversal')
        UNION ALL SELECT j.id, g.credit_account_id FROM gl_journals j JOIN general_expense_payments p ON p.id::text = j.source_id JOIN general_expenses g ON g.id = p.expense_id WHERE j.source_type IN ('expense-payment', 'expense-payment-reversal')
        UNION ALL SELECT j.id, g.credit_account_id FROM gl_journals j JOIN cheque_settlements c ON c.id::text = j.source_id AND c.source_type = 'expense-payment' JOIN general_expense_payments p ON p.id::text = c.source_id JOIN general_expenses g ON g.id = p.expense_id
          WHERE j.source_type LIKE 'cheque-settlement%')
      SELECT a.id AS account_id, a.code, a.name, a.system_key, l.party_id IS NOT NULL AS party, ${sum('j.date <= $1::date')} AS upto, ${sum('j.date > $1::date')} AS later, ${sum(`j.date <= $1::date AND ${OPENING_ENTRY}`)} AS opening,
        ${sum(`j.date <= $1::date AND ${MANUAL_ENTRY} AND (a.system_key IS DISTINCT FROM 'ap.assets' OR o.source_type IS NOT NULL)`)} AS manual, ${sum('j.date <= $1::date AND x.id IS NOT NULL')} AS expense
      FROM gl_journals j JOIN gl_journal_lines l ON l.journal_id = j.id JOIN gl_accounts a ON a.id = l.account_id LEFT JOIN gl_journals o ON o.id = j.reversal_of LEFT JOIN credit x ON x.id = j.id AND x.account_id = l.account_id
      WHERE j.status = 'posted' AND left(a.code, 1) IN ('1', '2') GROUP BY 1, 2, 3, 4, 5 ORDER BY a.code, 5`, [asOf]);
  }
  /** حسابات التزام المصروفات الآجلة المعتمدة، واللي كان لسه مفتوح عليها في التاريخ (صفر من غير تاريخ) */
  creditAccounts(asOf: string | null): Promise<{ account_id: string; open: string }[]> {
    return this.ds.query(`SELECT g.credit_account_id AS account_id, coalesce(sum(g.total - (SELECT coalesce(sum(p.amount), 0) FROM general_expense_payments p WHERE p.expense_id = g.id AND p.status = 'مسجّلة' AND p.pay_date <= $1::date AND ${stands('expense-payment', 'p.id', '$1')}))
        FILTER (WHERE g.expense_date <= $1::date), 0)::text AS open
      FROM general_expenses g WHERE g.status = 'معتمد' AND g.pay_method = 'credit' GROUP BY 1`, [asOf]);
  }
  accounts(): Promise<{ id: string; code: string; system_key: string | null }[]> { return this.ds.query(`SELECT id, code, system_key FROM gl_accounts`); }
}
