import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

export const LOG_PARTS = ['collections', 'revenue', 'suppliers', 'subs', 'dues', 'expenses', 'assets', 'vouchers'] as const;
export type LogPart = (typeof LOG_PARTS)[number];
/** `all` = كل طرق الدفع، و`bank` = التحويلات والشيكات بس، و`cheque` = الشيكات بس (اللي صفحة الخزائن بتشوفه من مستندات الأقسام) */
export type PartAccess = Partial<Record<LogPart, 'all' | 'bank' | 'cheque'>>;
export interface LogFilter { direction?: string; method?: string; from?: string; to?: string; q?: string; projects: string[] | null; limit: number; offset: number }
export interface LogRow { part: LogPart; kind: string; direction: 'in' | 'out'; sourceType: string; sourceId: string; sourceParentId: string | null; code: string; date: string; partyType: string; partyId: string; partyName: string;
  method: string; treasuryName: string; projectId: string | null; ref: string; amount: string; /** عمولة التحويل: بتخرج من نفس البنك فوق المبلغ */ fee: string; state: 'bounced' | 'pending' | '' }
export interface LogTotals { n: number; in: string; out: string; pendingIn: string; pendingOut: string; fees: string }

const BANK = 'تحويل بنكي';
/** سندات ومصروفات من غير «طريقة دفع» مكتوبة: من نوع الخزنة نفسها */
const BY_KIND = (kind: string) => `CASE WHEN ${kind} = 'bank' THEN '${BANK}' ELSE 'نقدي' END`;
/** الطريقة المكتوبة في السند، ولو مش مكتوبة فمن نوع الخزنة */
const WRITTEN = (method: string, kind: string) => `CASE WHEN ${method} IN ('نقدي', '${BANK}', 'شيك') THEN ${method} ELSE ${BY_KIND(kind)} END`;
const PAY_ACCOUNT = (t: string) => `coalesce(${t}.pay_account_id, (SELECT k.id FROM gl_accounts k WHERE k.system_key = CASE ${t}.pay_method WHEN 'cash' THEN 'cash.main' WHEN 'sites' THEN 'cash.sites' WHEN 'bank' THEN 'bank.current' END))`;
const EXPENSE_KIND = `CASE WHEN a.code LIKE '5%' THEN 'cost' ELSE 'expense' END`;
/** كل جزء بنفس الأعمدة وترتيبها: المستندات السارية المؤكدة بس (من غير مسودات ولا ملغي ولا سلة) */
const SELECTS: Record<LogPart, string> = {
  collections: `SELECT 'collections' AS part, 'collection' AS kind, 'in' AS direction, 'client-collection' AS type, c.id::text AS id, NULL::text AS parent, c.code, to_char(c.collection_date, 'YYYY-MM-DD') AS date, 'customer' AS party_type, c.customer_id AS party_id,
      NULL::text AS party_name, c.method, t.name AS treasury, c.project_id, coalesce(c.ref_no, '') AS ref, c.amount, 0::numeric AS fee
    FROM client_collections c LEFT JOIN treasuries t ON t.id = c.treasury_id WHERE c.status = 'مسجّل'`,
  revenue: `SELECT 'revenue', 'revenue', 'in', 'revenue-invoice', i.id::text, NULL, i.code, to_char(i.invoice_date, 'YYYY-MM-DD'), 'customer', i.customer_id, NULL, ${BY_KIND('t.kind')}, t.name, i.project_id, i.description, i.amount, 0
    FROM revenue_invoices i LEFT JOIN treasuries t ON t.id = i.treasury_id WHERE i.status = 'معتمد' AND i.settlement = 'cash'`,
  suppliers: `SELECT 'suppliers', CASE WHEN r.data->>'direction' = 'collect' THEN 'supplier-back' ELSE 'supplier' END, CASE WHEN r.data->>'direction' = 'collect' THEN 'in' ELSE 'out' END, 'supplier-payment', r.id, NULL,
      coalesce(nullif(r.data->>'internalNo', ''), '#' || coalesce(r.data->>'paymentNo', '')), coalesce(r.data->>'date', ''), 'supplier', r.data->>'supplierId', NULL, coalesce(r.data->>'method', ''), t.name, NULL, coalesce(r.data->>'transferRef', ''), (r.data->>'amount')::numeric, coalesce(nullif(r.data->>'bankFee', '')::numeric, 0)
    FROM legacy_records r LEFT JOIN treasuries t ON t.id = r.data->>'treasuryId' WHERE r.collection = 'ledger.payments' AND r.deleted_at IS NULL AND coalesce(r.data->>'cancelled', 'false') <> 'true'`,
  subs: `SELECT 'subs', CASE WHEN p.kind = 'retention' THEN 'sub-retention' ELSE 'sub' END, 'out', 'subcontractor-payment', p.id::text, NULL, p.code, to_char(p.pay_date, 'YYYY-MM-DD'), 'subcontractor', p.subcontractor_id::text, s.name, coalesce(p.method, ''), t.name, p.project_id, coalesce(p.transfer_ref, ''), p.amount, p.bank_fee
    FROM subcontractor_payments p JOIN subcontractors s ON s.id = p.subcontractor_id LEFT JOIN treasuries t ON t.id = p.treasury_id WHERE p.status = 'سارية'`,
  dues: `SELECT 'dues', CASE WHEN r.data->>'isAdvance' = 'true' OR r.data->>'payCategory' = 'سلفة' THEN 'advance' ELSE 'dues' END, 'out', 'worker-payment', r.id, NULL, '', coalesce(r.data->>'date', ''), coalesce(nullif(r.data->>'personType', ''), 'worker'), coalesce(nullif(r.data->>'personId', ''), r.data->>'workerId'), NULL,
      ${WRITTEN("r.data->>'method'", 't.kind')}, t.name, NULL, concat_ws(' — ', nullif(r.data->>'payCategory', ''), nullif(r.data->>'transferRef', '')), (r.data->>'amount')::numeric, coalesce(nullif(r.data->>'bankFee', '')::numeric, 0)
    FROM legacy_records r LEFT JOIN treasuries t ON t.id = r.data->>'treasuryId' WHERE r.collection = 'workerPayments' AND r.deleted_at IS NULL AND r.data->>'type' = 'pay' AND (r.data->>'amount')::numeric <> 0`,
  expenses: `SELECT 'expenses', ${EXPENSE_KIND}, 'out', 'expense-item', g.id::text, NULL, g.code, to_char(g.expense_date, 'YYYY-MM-DD'), '', '', coalesce(nullif(g.party_name, ''), g.description), ${BY_KIND(`g.pay_method`)}, t.name, g.project_id, g.description, g.total, 0
    FROM general_expenses g JOIN gl_accounts a ON a.id = g.account_id LEFT JOIN treasuries t ON t.account_id = ${PAY_ACCOUNT('g')} WHERE g.status = 'معتمد' AND g.pay_method <> 'credit'
    UNION ALL
    SELECT 'expenses', ${EXPENSE_KIND}, 'out', 'expense-payment', p.id::text, g.id::text, p.code, to_char(p.pay_date, 'YYYY-MM-DD'), '', '', coalesce(nullif(g.party_name, ''), g.description), ${WRITTEN('p.method', 'p.pay_method')}, t.name, g.project_id, coalesce(nullif(p.reference, ''), g.description), p.amount, p.bank_fee
    FROM general_expense_payments p JOIN general_expenses g ON g.id = p.expense_id JOIN gl_accounts a ON a.id = g.account_id LEFT JOIN treasuries t ON t.account_id = ${PAY_ACCOUNT('p')} WHERE p.status = 'مسجّلة'`,
  assets: `SELECT 'assets', 'asset', 'out', 'asset-payment', p.id::text, p.asset_id::text, p.code, to_char(p.pay_date, 'YYYY-MM-DD'), 'supplier', p.supplier_id, NULL, ${WRITTEN('p.method', 't.kind')}, t.name, a.project_id, coalesce(p.reference, a.name, ''), p.amount, p.bank_fee
    FROM asset_payments p LEFT JOIN fixed_assets a ON a.id = p.asset_id LEFT JOIN treasuries t ON t.id = p.treasury_id WHERE p.status = 'معتمد'
    UNION ALL
    SELECT 'assets', 'asset-buy', 'out', 'asset-acquisition', a.id::text, NULL, a.code, to_char(a.acquire_date, 'YYYY-MM-DD'), 'supplier', coalesce(a.supplier_id, ''), a.name, ${BY_KIND('t.kind')}, t.name, a.project_id, a.name, a.cost, 0
    FROM fixed_assets a LEFT JOIN treasuries t ON t.id = a.treasury_id WHERE a.fund = 'treasury' AND a.status IN ('نشط', 'مستبعد', 'مباع')`,
  // سند التحويل بين الخزائن (TV) حركة داخلية: مش قبض ولا صرف
  vouchers: `SELECT 'vouchers', CASE v.voucher_type WHEN 'RV' THEN 'rv' ELSE 'pv' END, CASE v.voucher_type WHEN 'RV' THEN 'in' ELSE 'out' END, 'voucher', v.id, NULL, v.voucher_no, to_char(v.date, 'YYYY-MM-DD'), coalesce(o.party_type, ''), coalesce(o.party_id, ''),
      CASE WHEN o.party_id IS NULL THEN o.account ELSE NULL END, ${BY_KIND('m.kind')}, m.name, NULL, coalesce(v.description, ''), v.total, 0
    FROM gl_journals v
      LEFT JOIN LATERAL (SELECT t.name, t.kind FROM gl_journal_lines l JOIN treasuries t ON t.account_id = l.account_id WHERE l.journal_id = v.id ORDER BY l.line_no LIMIT 1) m ON true
      LEFT JOIN LATERAL (SELECT l.party_type, l.party_id, a.name AS account FROM gl_journal_lines l JOIN gl_accounts a ON a.id = l.account_id WHERE l.journal_id = v.id AND NOT EXISTS (SELECT 1 FROM treasuries t WHERE t.account_id = l.account_id) ORDER BY l.line_no LIMIT 1) o ON true
    WHERE v.voucher_type IN ('RV', 'PV') AND v.status IN ('approved', 'posted') AND v.reversed_by IS NULL AND v.reversal_of IS NULL`,
};
/** البحث: من غير فرق بين الهمزات والتاء المربوطة والياء */
const NORM = (x: string) => `translate(lower(${x}), 'أإآٱىةؤئ', 'اااايهوي')`;

/** سجل المدفوعات والمقبوضات (قراءة بس): تجميع من مستندات الأقسام، من غير دفتر موازي ولا أي قيد */
@Injectable()
export class PaymentsLogRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  /** سندات التحويل بين الخزائن والبنوك والعُهد: الدائن = المحوَّل منها، والمدين = المحوَّل ليها */
  internal(): Promise<{ id: string; code: string; date: string; fromName: string; toName: string; amount: string; description: string; status: string }[]> {
    const side = (col: string) => `(SELECT coalesce(t.name, a.name) FROM gl_journal_lines l JOIN gl_accounts a ON a.id = l.account_id LEFT JOIN treasuries t ON t.account_id = l.account_id WHERE l.journal_id = v.id AND l.${col} > 0 ORDER BY l.line_no LIMIT 1)`;
    return this.ds.query(`SELECT v.id, v.voucher_no AS code, to_char(v.date, 'YYYY-MM-DD') AS date, ${side('credit')} AS "fromName", ${side('debit')} AS "toName", v.total::text AS amount, coalesce(v.description, '') AS description, v.status
      FROM gl_journals v WHERE v.voucher_type = 'TV' AND v.status <> 'cancelled' AND v.reversed_by IS NULL AND v.reversal_of IS NULL ORDER BY v.date DESC, v.voucher_no DESC LIMIT 200`);
  }

  async page(access: PartAccess, f: LogFilter): Promise<{ rows: LogRow[]; totals: LogTotals }> {
    const parts = LOG_PARTS.filter((p) => access[p]);
    if (!parts.length) return { rows: [], totals: { n: 0, in: '0', out: '0', pendingIn: '0', pendingOut: '0', fees: '0' } };
    const only = (x: 'bank' | 'cheque') => parts.filter((p) => access[p] === x);
    const words = (f.q ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 8);
    const args: unknown[] = [only('bank'), f.direction ?? '', f.method ?? '', f.from ?? '', f.to ?? '', f.projects, words, only('cheque')];
    // أول جزء بيسمّي الأعمدة، فالتسمية متثبتة برّه عشان أي جزء ممكن ييجي الأول
    const base = `WITH names AS MATERIALIZED (SELECT CASE collection WHEN 'clients.customers' THEN 'customer' WHEN 'ledger.suppliers' THEN 'supplier' WHEN 'workers' THEN 'worker' WHEN 'supervisors' THEN 'supervisor' WHEN 'drivers' THEN 'driver' WHEN 'employees' THEN 'employee' ELSE 'equipment' END AS type,
          id, coalesce(nullif(data->>'name', ''), nullif(data->>'typeLabel', ''), data->>'code', '') AS name
        FROM legacy_records WHERE collection IN ('clients.customers', 'ledger.suppliers', 'workers', 'supervisors', 'drivers', 'employees', 'equipment')
        UNION ALL SELECT 'subcontractor', id::text, name FROM subcontractors),
      docs(part, kind, direction, type, id, parent, code, date, party_type, party_id, own_name, method, treasury, project_id, ref, amount, fee) AS (${parts.map((p) => SELECTS[p]).join('\n UNION ALL ')}),
      log AS (SELECT d.*, coalesce(nullif(n.name, ''), nullif(d.own_name, ''), d.party_id, '') AS party_name,
          CASE WHEN d.method <> 'شيك' OR d.type NOT IN ('client-collection', 'supplier-payment', 'subcontractor-payment', 'worker-payment', 'asset-payment', 'expense-payment') OR d.kind = 'supplier-back' THEN '' WHEN q.outcome = 'bounced' THEN 'bounced' WHEN q.outcome IS NULL THEN 'pending' ELSE '' END AS state
        FROM docs d LEFT JOIN names n ON n.type = d.party_type AND n.id = d.party_id
          LEFT JOIN LATERAL (SELECT c.outcome FROM cheque_settlements c WHERE c.source_type = d.type AND c.source_id = d.id AND c.status = 'مسجّل' ORDER BY c.created_at DESC LIMIT 1) q ON d.method = 'شيك'),
      hit AS (SELECT * FROM log WHERE (part <> ALL($1::text[]) OR method IN ('${BANK}', 'شيك')) AND (part <> ALL($8::text[]) OR method = 'شيك') AND ($2 = '' OR direction = $2) AND ($3 = '' OR method = $3) AND ($4 = '' OR date >= $4) AND ($5 = '' OR date <= $5)
        AND ($6::text[] IS NULL OR project_id = ANY($6::text[]))
        AND NOT EXISTS (SELECT 1 FROM unnest($7::text[]) w WHERE position(${NORM('w')} IN ${NORM("concat_ws(' ', party_name, code, ref, treasury)")}) = 0))`;
    const sum = (where: string, col = 'amount') => `coalesce(sum(${col}) FILTER (WHERE ${where}), 0)::text`;
    const [t] = await this.ds.query(`${base} SELECT count(*)::int AS n, ${sum(`direction = 'in' AND state <> 'bounced'`)} AS "in", ${sum(`direction = 'out' AND state <> 'bounced'`)} AS "out", ${sum(`direction = 'in' AND state = 'pending'`)} AS "pendingIn", ${sum(`direction = 'out' AND state = 'pending'`)} AS "pendingOut", ${sum(`direction = 'out' AND state <> 'bounced'`, 'fee')} AS fees FROM hit`, args);
    const rows = await this.ds.query(`${base} SELECT part, kind, direction, type AS "sourceType", id AS "sourceId", parent AS "sourceParentId", coalesce(code, '') AS code, date, party_type AS "partyType", party_id AS "partyId", party_name AS "partyName", method, coalesce(treasury, '') AS "treasuryName",
        project_id AS "projectId", ref, amount::text AS amount, fee::text AS fee, state FROM hit ORDER BY date DESC, code DESC, id LIMIT ${Number(f.limit)} OFFSET ${Number(f.offset)}`, args);
    return { rows, totals: t };
  }
}
