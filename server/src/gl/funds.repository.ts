import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

/** طريقة الدفع في المصروف العام ← مفتاح الحساب لو مفيش خزنة متحددة (نفس ما قالب الترحيل بيعمل) */
const PAY_KEY_SQL = (col: string) => `CASE ${col} WHEN 'cash' THEN 'cash.main' WHEN 'sites' THEN 'cash.sites' WHEN 'bank' THEN 'bank.current' END`;

export type Tx = EntityManager;

@Injectable()
export class FundsRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private m(em?: EntityManager) { return em ?? this.ds.manager; }

  async accountIdOfKey(key: string, em?: EntityManager): Promise<string | null> { return (await this.m(em).query(`SELECT id FROM gl_accounts WHERE system_key = $1`, [key]))[0]?.id ?? null; }
  /** قفل صف الحساب: اعتمادين في نفس اللحظة على نفس الخزنة يتعملوا ورا بعض */
  async lock(accountId: string, em: EntityManager): Promise<{ code: string; name: string } | null> { return (await em.query(`SELECT code, name FROM gl_accounts WHERE id = $1 FOR UPDATE`, [accountId]))[0] ?? null; }
  async postedBalance(accountId: string, em?: EntityManager): Promise<string> {
    return (await this.m(em).query(`SELECT coalesce(sum(l.debit - l.credit), 0)::text AS s FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id WHERE j.status = 'posted' AND l.account_id = $1`, [accountId]))[0].s;
  }
  /** ملتزم بيه ولسه ماترحّلش: مصروفات معتمدة، ودفعاتها، وسندات الصرف والتحويل */
  async committed(accountId: string, em?: EntityManager): Promise<string> {
    const posted = (type: string, id: string) => `EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = '${type}' AND j.source_id = ${id} AND j.status = 'posted')`;
    return (await this.m(em).query(`SELECT (
      coalesce((SELECT sum(g.total) FROM general_expenses g LEFT JOIN gl_accounts k ON k.system_key = ${PAY_KEY_SQL('g.pay_method')}
        WHERE g.status = 'معتمد' AND g.pay_method IN ('cash', 'sites', 'bank') AND coalesce(g.pay_account_id, k.id) = $1 AND NOT ${posted('expense-item', 'g.id::text')}), 0)
      + coalesce((SELECT sum(p.amount) FROM general_expense_payments p LEFT JOIN gl_accounts k ON k.system_key = ${PAY_KEY_SQL('p.pay_method')}
        WHERE p.status = 'مسجّلة' AND coalesce(p.pay_account_id, k.id) = $1 AND NOT ${posted('expense-payment', 'p.id::text')}), 0)
      + coalesce((SELECT sum(l.credit) FROM gl_journal_lines l JOIN gl_journals v ON v.id = l.journal_id
        WHERE v.voucher_type IN ('PV', 'TV') AND v.status NOT IN ('posted', 'cancelled') AND l.account_id = $1), 0))::text AS s`, [accountId]))[0].s;
  }
}
