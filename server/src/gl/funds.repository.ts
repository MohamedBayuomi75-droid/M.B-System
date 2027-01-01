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
  accounts(ids: string[], em?: EntityManager): Promise<{ id: string; code: string; system_key: string | null }[]> { return this.m(em).query(`SELECT id, code, system_key FROM gl_accounts WHERE id = ANY($1) ORDER BY code`, [ids]); }
  /** قفل صف الحساب: اعتمادين في نفس اللحظة على نفس الخزنة يتعملوا ورا بعض */
  async lock(accountId: string, em: EntityManager): Promise<{ code: string; name: string } | null> { return (await em.query(`SELECT code, name FROM gl_accounts WHERE id = $1 FOR UPDATE`, [accountId]))[0] ?? null; }
  async postedBalance(accountId: string, em?: EntityManager): Promise<string> {
    return (await this.m(em).query(`SELECT coalesce(sum(l.debit - l.credit), 0)::text AS s FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id WHERE j.status = 'posted' AND l.account_id = $1`, [accountId]))[0].s;
  }
  async accountIdOfTreasury(treasuryId: string, em?: EntityManager): Promise<string | null> { return (await this.m(em).query(`SELECT account_id FROM treasuries WHERE id::text = $1`, [treasuryId]))[0]?.account_id ?? null; }
  /** رقم شيك صادر ساري متسجّل على نفس حساب البنك — في أي سند صرف */
  async chequeUsed(accountId: string, no: string, em?: EntityManager): Promise<boolean> {
    const mine = (col: string) => `${col} IN (SELECT id::text FROM treasuries WHERE account_id = $1)`;
    return (await this.m(em).query(`
      SELECT 1 FROM legacy_records r WHERE r.collection IN ('ledger.payments', 'workerPayments') AND r.deleted_at IS NULL AND r.data->>'method' = 'شيك' AND ${mine("r.data->>'treasuryId'")} AND btrim(r.data->>'transferRef') = $2
      UNION ALL SELECT 1 FROM subcontractor_payments WHERE status = 'سارية' AND method = 'شيك' AND ${mine('treasury_id')} AND btrim(transfer_ref) = $2
      UNION ALL SELECT 1 FROM asset_payments WHERE status IN ('بانتظار الاعتماد', 'معتمد') AND method = 'شيك' AND ${mine('treasury_id')} AND btrim(reference) = $2
      UNION ALL SELECT 1 FROM general_expense_payments WHERE status = 'مسجّلة' AND method = 'شيك' AND pay_account_id = $1 AND btrim(reference) = $2
      LIMIT 1`, [accountId, no])).length > 0;
  }

  /**
   * ملتزم بيه ولسه ماترحّلش من الحساب ده: مصروفات معتمدة ودفعاتها، وسندات الصرف والتحويل، ودفعات الموردين ومقاولي الباطن
   * وصرف المستحقات وموردي الأصول (بعمولة التحويل، ومن غير الشيكات)، والشيكات الصادرة اللي اتصرفت. اللي تاريخه قبل الأرصدة الافتتاحية داخل في الافتتاحي.
   */
  async committed(accountId: string, em?: EntityManager): Promise<string> {
    const posted = (type: string, id: string) => `EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = '${type}' AND j.source_id = ${id} AND j.status = 'posted')`;
    const mine = (col: string) => `${col} IN (SELECT id::text FROM treasuries WHERE account_id = $1)`;
    const legacy = (collection: string, type: string, extra: string) => `coalesce((SELECT sum((r.data->>'amount')::numeric + coalesce(nullif(r.data->>'bankFee', ''), '0')::numeric) FROM legacy_records r, o
        WHERE r.collection = '${collection}' AND r.deleted_at IS NULL AND ${mine("r.data->>'treasuryId'")} AND ${extra}
          AND coalesce(r.data->>'date', '') >= o.d AND NOT ${posted(type, 'r.id')}), 0)`;
    return (await this.m(em).query(`WITH o AS (SELECT coalesce((SELECT to_char(min(as_of), 'YYYY-MM-DD') FROM gl_opening_sets WHERE status = 'posted'), '') AS d)
      SELECT (
      coalesce((SELECT sum(g.total) FROM general_expenses g LEFT JOIN gl_accounts k ON k.system_key = ${PAY_KEY_SQL('g.pay_method')}, o
        WHERE g.status = 'معتمد' AND g.pay_method IN ('cash', 'sites', 'bank') AND coalesce(g.pay_account_id, k.id) = $1
          AND to_char(g.expense_date, 'YYYY-MM-DD') >= o.d AND NOT ${posted('expense-item', 'g.id::text')}), 0)
      + coalesce((SELECT sum(p.amount + p.bank_fee) FROM general_expense_payments p LEFT JOIN gl_accounts k ON k.system_key = ${PAY_KEY_SQL('p.pay_method')}
        WHERE p.status = 'مسجّلة' AND coalesce(p.method, '') <> 'شيك' AND coalesce(p.pay_account_id, k.id) = $1 AND NOT ${posted('expense-payment', 'p.id::text')}), 0)
      + coalesce((SELECT sum(l.credit) FROM gl_journal_lines l JOIN gl_journals v ON v.id = l.journal_id
        WHERE v.voucher_type IN ('PV', 'TV') AND v.status NOT IN ('posted', 'cancelled') AND l.account_id = $1), 0)
      + ${legacy('ledger.payments', 'supplier-payment', "r.data->>'direction' = 'pay' AND coalesce(r.data->>'method', '') <> 'شيك'")}
      + ${legacy('workerPayments', 'worker-payment', "r.data->>'type' = 'pay' AND coalesce(r.data->>'method', '') <> 'شيك'")}
      + coalesce((SELECT sum(s.amount + s.bank_fee) FROM subcontractor_payments s, o WHERE s.status = 'سارية' AND s.kind <> 'refund' AND coalesce(s.method, '') <> 'شيك' AND ${mine('s.treasury_id')}
          AND to_char(s.pay_date, 'YYYY-MM-DD') >= o.d AND NOT ${posted('subcontractor-payment', 's.id::text')}), 0)
      + coalesce((SELECT sum(a.cost) FROM fixed_assets a, o WHERE a.fund = 'treasury' AND a.status IN ('نشط', 'مستبعد', 'مباع') AND ${mine('a.treasury_id')}
          AND to_char(a.acquire_date, 'YYYY-MM-DD') >= o.d AND NOT ${posted('asset-acquisition', 'a.id::text')}), 0)
      + coalesce((SELECT sum(a.amount + a.bank_fee) FROM asset_payments a, o WHERE a.status = 'معتمد' AND coalesce(a.method, '') <> 'شيك' AND ${mine('a.treasury_id')}
          AND to_char(a.pay_date, 'YYYY-MM-DD') >= o.d AND NOT ${posted('asset-payment', 'a.id::text')}), 0)
      + coalesce((SELECT sum(CASE WHEN e.kind = 'seize' THEN e.extra ELSE e.cover + e.commission END) FROM guarantee_events e, o WHERE e.status = 'معتمد' AND e.kind IN ('issue', 'renew', 'seize') AND ${mine('e.treasury_id')}
          AND to_char(e.event_date, 'YYYY-MM-DD') >= o.d AND NOT ${posted('guarantee-event', 'e.id::text')}), 0)
      + coalesce((SELECT sum(c.amount) FROM cheque_settlements c WHERE c.status = 'مسجّل' AND c.direction = 'out' AND c.outcome = 'cleared' AND ${mine('c.treasury_id')}
          AND NOT ${posted('cheque-settlement', 'c.id::text')}), 0))::text AS s`, [accountId]))[0].s;
  }
}
