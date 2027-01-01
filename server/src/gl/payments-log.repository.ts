import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Money } from '../common/money';
import { DIFFERENCES, DifferenceKind } from './payment-lines';

export const LOG_PARTS = ['collections', 'revenue', 'suppliers', 'subs', 'dues', 'expenses', 'assets', 'vouchers'] as const;
export type LogPart = (typeof LOG_PARTS)[number];
/** `all` = كل طرق الدفع، و`bank` = التحويلات والشيكات بس، و`cheque` = الشيكات بس (اللي صفحة الخزائن بتشوفه من مستندات الأقسام) */
export type PartAccess = Partial<Record<LogPart, 'all' | 'bank' | 'cheque'>>;
/** live: مؤكدة وسارية · waiting: لسه مستنية الاعتماد · cancelled: ملغية بعد ما كانت مؤكدة */
type Mode = 'live' | 'waiting' | 'cancelled';
/** status: السارية (الافتراضي)، أو الشيكات اللي لسه ماتصرفتش أو المرتدة منها، أو المستنية الاعتماد، أو الملغية بسببها، أو الكل (فتح حركة واحدة بنوعها ورقمها) */
export interface LogFilter { direction?: string; method?: string; from?: string; to?: string; q?: string; /** طرف واحد: «نوع:رقم» */ party?: string; partyType?: string; treasury?: string; project?: string; status?: Mode | 'pending' | 'bounced' | 'any'; type?: string; id?: string;
  /** نطاق مشروعات المستخدم: المشروع المكتوب على المستند نفسه */ projects: string[] | null; limit: number; offset: number }
export interface Named { id: string; name: string }
export interface LogRow { part: LogPart; kind: string; direction: 'in' | 'out'; sourceType: string; sourceId: string; sourceParentId: string | null; code: string; date: string; partyType: string; partyId: string; partyName: string;
  method: string; treasuryName: string; projectId: string | null; ref: string; amount: string; /** عمولة التحويل: بتخرج من نفس البنك فوق المبلغ */ fee: string; state: 'bounced' | 'pending' | 'waiting' | 'cancelled' | ''; reason: string; cancelledAt: string; /** اللي سجّل التحصيل (بيلغيه هو أو المدير) */ by: string; /** سند لسه ما اترحّلش أو له قيد عكسي مفتوح */ locked: boolean }
export interface LogTotals { n: number; in: string; out: string; pendingIn: string; pendingOut: string; fees: string; /** الخزن والمشروعات اللي في السجل بتاع المستخدم (للفلاتر) */ treasuries: Named[]; projects: Named[] }
/** شيكات لسه ماتصرفتش، أو مستندات مستنية الاعتماد */
export interface OpenSum { direction: 'in' | 'out'; state: 'pending' | 'waiting'; n: number; amount: string }

/** `source`: الفاتورة أو المستخلص اللي الحركة اتسجّلت عليه، عشان يتفتح من الورقة */
export interface PaperLine { label: string; ref: string; amount: string; source?: { type: string; id: string } }
export interface PaperJournal { id: string; number: string | null; date: string; status: string; reversal: boolean }
/** ورقة الحركة: اللي مش ظاهر في سطر السجل. `owner` = السجل اللي مرفقاتها عليه */
export interface Paper { total: string; /** اللي اتخصم من سلفة الشخص مع الدفعة، من غير فلوس */ deducted: string; docs: PaperLine[]; extra: { label: string; value: string }[]; notes: string; chequeBank: string; chequeDue: string; createdBy: string; createdByName: string; createdAt: string; projectName: string; rev: number;
  journals: PaperJournal[]; owner: { collection: string; id: string } | null; onAccount: boolean; unclassified: boolean }

const BANK = 'تحويل بنكي';
/** سندات ومصروفات من غير «طريقة دفع» مكتوبة: من نوع الخزنة نفسها */
const BY_KIND = (kind: string) => `CASE WHEN ${kind} = 'bank' THEN '${BANK}' ELSE 'نقدي' END`;
/** الطريقة المكتوبة في السند، ولو مش مكتوبة فمن نوع الخزنة */
const WRITTEN = (method: string, kind: string) => `CASE WHEN ${method} IN ('نقدي', '${BANK}', 'شيك') THEN ${method} ELSE ${BY_KIND(kind)} END`;
const PAY_ACCOUNT = (t: string) => `coalesce(${t}.pay_account_id, (SELECT k.id FROM gl_accounts k WHERE k.system_key = CASE ${t}.pay_method WHEN 'cash' THEN 'cash.main' WHEN 'sites' THEN 'cash.sites' WHEN 'bank' THEN 'bank.current' END))`;
const EXPENSE_KIND = `CASE WHEN a.code LIKE '5%' THEN 'cost' ELSE 'expense' END`;
const CAIRO = (at: string) => `to_char(${at} AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD')`;
/** آخر أعمدة في كل جزء: حالته، وسبب الإلغاء ويومه، ومين سجّله، وينفع يتلغي من هنا؟ */
const GONE = (mode: Mode, reason: string, at: string, by = "''", locked = 'false') => `'${mode}', ${mode === 'cancelled' ? `coalesce(${reason}, ''), coalesce(${at}, '')` : `'', ''`}, ${by}, ${locked}`;
/** شرط حالة المستند اللي بيتعمله اعتماد: الملغي قبل ما يتعتمد عمره ما كان فلوس */
const APPROVED = (t: string, mode: Mode, live = `${t}.status = 'معتمد'`, waiting = 'بانتظار الاعتماد') => (mode === 'cancelled' ? `${t}.status = 'ملغي' AND ${t}.approved_at IS NOT NULL` : mode === 'waiting' ? `${t}.status = '${waiting}'` : live);
/** دفعات الموردين والأشخاص الملغية في السلة، وسببها في حدث الإلغاء */
const CANCELLED = (type: string, key: string) => `LATERAL (SELECT v.payload->>'reason' AS reason, ${CAIRO('v.occurred_at')} AS at FROM integration_events v WHERE v.aggregate_type = '${type}' AND v.event_type = '${type}.cancelled' AND v.aggregate_id = ${key} ORDER BY v.seq DESC LIMIT 1) e`;
/** كل جزء بنفس الأعمدة وترتيبها. اللي مالوش خطوة اعتماد (فاضي) مؤكد من ساعة ما يتسجّل، والمسودات مش في السجل */
const SELECTS: Record<LogPart, (mode: Mode) => string[]> = {
  collections: (mode) => (mode === 'waiting' ? [] : [`SELECT 'collections', 'collection', 'in', 'client-collection', c.id::text, NULL::text, c.code, to_char(c.collection_date, 'YYYY-MM-DD'), 'customer', c.customer_id, NULL::text, c.method, t.id, t.name, c.project_id, NULL::text, coalesce(c.ref_no, ''), c.amount, 0::numeric, ${GONE(mode, 'c.cancel_reason', CAIRO('c.updated_at'), 'c.created_by::text')}
    FROM client_collections c LEFT JOIN treasuries t ON t.id = c.treasury_id WHERE c.status = '${mode === 'cancelled' ? 'ملغي' : 'مسجّل'}'`]),
  revenue: (mode) => [`SELECT 'revenue', 'revenue', 'in', 'revenue-invoice', i.id::text, NULL, i.code, to_char(i.invoice_date, 'YYYY-MM-DD'), 'customer', i.customer_id, NULL, ${BY_KIND('t.kind')}, t.id, t.name, i.project_id, NULL, i.description, i.amount, 0, ${GONE(mode, 'i.cancel_reason', CAIRO('i.updated_at'))}
    FROM revenue_invoices i LEFT JOIN treasuries t ON t.id = i.treasury_id WHERE i.settlement = 'cash' AND ${APPROVED('i', mode, undefined, 'مسودة')}`],
  // مشروع الدفعة = مشروع الفاتورة اللي اتدفعت
  suppliers: (mode) => (mode === 'waiting' ? [] : [`SELECT 'suppliers', CASE r.data->>'direction' WHEN 'collect' THEN 'supplier-back' WHEN 'pay' THEN 'supplier' ELSE 'supplier-old' END, CASE WHEN r.data->>'direction' = 'collect' THEN 'in' ELSE 'out' END, 'supplier-payment', r.id, NULL,
      coalesce(nullif(r.data->>'internalNo', ''), '#' || nullif(r.data->>'paymentNo', ''), ''), coalesce(r.data->>'date', ''), 'supplier', r.data->>'supplierId', NULL, coalesce(r.data->>'method', ''), t.id, t.name, NULL, i.data->>'project', coalesce(r.data->>'transferRef', ''), (r.data->>'amount')::numeric, coalesce(nullif(r.data->>'bankFee', '')::numeric, 0), ${GONE(mode, 'e.reason', 'e.at')}
    FROM legacy_records r LEFT JOIN treasuries t ON t.id = r.data->>'treasuryId' LEFT JOIN legacy_records i ON i.collection = 'ledger.invoices' AND i.id = nullif(r.data->>'invoiceId', '') ${mode === 'cancelled' ? `LEFT JOIN ${CANCELLED('supplier-payment', "coalesce(nullif(r.data->>'batchId', ''), r.id)")} ON true` : ''}
    WHERE r.collection = 'ledger.payments' AND ${mode === 'cancelled' ? "(e.at IS NOT NULL AND r.deleted_at IS NOT NULL OR r.deleted_at IS NULL AND r.data->>'cancelled' = 'true')" : "r.deleted_at IS NULL AND coalesce(r.data->>'cancelled', 'false') <> 'true'"}`]),
  subs: (mode) => (mode === 'waiting' ? [] : [`SELECT 'subs', CASE p.kind WHEN 'retention' THEN 'sub-retention' WHEN 'refund' THEN 'sub-back' ELSE 'sub' END, CASE WHEN p.kind = 'refund' THEN 'in' ELSE 'out' END, 'subcontractor-payment', p.id::text, NULL, p.code, to_char(p.pay_date, 'YYYY-MM-DD'), 'subcontractor', p.subcontractor_id::text, s.name, coalesce(p.method, ''), t.id, t.name, p.project_id, NULL, coalesce(p.transfer_ref, ''), p.amount, p.bank_fee, ${GONE(mode, 'p.cancel_reason', CAIRO('p.updated_at'))}
    FROM subcontractor_payments p JOIN subcontractors s ON s.id = p.subcontractor_id LEFT JOIN treasuries t ON t.id = p.treasury_id WHERE p.status = '${mode === 'cancelled' ? 'ملغاة' : 'سارية'}'`]),
  // اللي الشخص رجّعه (استرداد) قبض، والباقي صرف ليه
  dues: (mode) => (mode === 'waiting' ? [] : [`SELECT 'dues', CASE WHEN r.data->>'type' = 'refund' THEN CASE WHEN r.data->>'isAdvance' = 'true' THEN 'advance-back' ELSE 'dues-back' END WHEN r.data->>'isAdvance' = 'true' OR r.data->>'payCategory' = 'سلفة' THEN 'advance' ELSE 'dues' END,
      CASE WHEN r.data->>'type' = 'refund' THEN 'in' ELSE 'out' END, CASE WHEN r.data->>'type' = 'refund' THEN 'worker-refund' ELSE 'worker-payment' END, r.id, NULL, '', coalesce(r.data->>'date', ''), coalesce(nullif(r.data->>'personType', ''), 'worker'), coalesce(nullif(r.data->>'personId', ''), r.data->>'workerId'), NULL,
      ${WRITTEN("r.data->>'method'", 't.kind')}, t.id, t.name, NULL, NULL, concat_ws(' — ', nullif(r.data->>'payCategory', ''), nullif(r.data->>'transferRef', '')), (r.data->>'amount')::numeric, coalesce(nullif(r.data->>'bankFee', '')::numeric, 0), ${GONE(mode, 'e.reason', 'e.at')}
    FROM legacy_records r LEFT JOIN treasuries t ON t.id = r.data->>'treasuryId' ${mode === 'cancelled' ? `JOIN ${CANCELLED('payment', 'r.id')} ON true` : ''}
    WHERE r.collection = 'workerPayments' AND r.deleted_at IS ${mode === 'cancelled' ? 'NOT NULL' : 'NULL'} AND r.data->>'type' IN ('pay', 'refund') AND (r.data->>'amount')::numeric <> 0`]),
  expenses: (mode) => [`SELECT 'expenses', ${EXPENSE_KIND}, 'out', 'expense-item', g.id::text, NULL, g.code, to_char(g.expense_date, 'YYYY-MM-DD'), '', '', coalesce(nullif(g.party_name, ''), g.description), ${BY_KIND(`g.pay_method`)}, t.id, t.name, g.project_id, NULL, g.description, g.total, 0, ${GONE(mode, 'g.cancel_reason', CAIRO('g.cancelled_at'))}
    FROM general_expenses g JOIN gl_accounts a ON a.id = g.account_id LEFT JOIN treasuries t ON t.account_id = ${PAY_ACCOUNT('g')} WHERE g.pay_method <> 'credit' AND ${APPROVED('g', mode)}`,
    ...(mode === 'waiting' ? [] : [`SELECT 'expenses', ${EXPENSE_KIND}, 'out', 'expense-payment', p.id::text, g.id::text, p.code, to_char(p.pay_date, 'YYYY-MM-DD'), '', '', coalesce(nullif(g.party_name, ''), g.description), ${WRITTEN('p.method', 'p.pay_method')}, t.id, t.name, g.project_id, NULL, coalesce(nullif(p.reference, ''), g.description), p.amount, p.bank_fee, ${GONE(mode, 'p.cancel_reason', CAIRO('p.cancelled_at'))}
    FROM general_expense_payments p JOIN general_expenses g ON g.id = p.expense_id JOIN gl_accounts a ON a.id = g.account_id LEFT JOIN treasuries t ON t.account_id = ${PAY_ACCOUNT('p')} WHERE p.status = '${mode === 'cancelled' ? 'ملغية' : 'مسجّلة'}'`])],
  assets: (mode) => [`SELECT 'assets', 'asset', 'out', 'asset-payment', p.id::text, p.asset_id::text, p.code, to_char(p.pay_date, 'YYYY-MM-DD'), 'supplier', p.supplier_id, NULL, ${WRITTEN('p.method', 't.kind')}, t.id, t.name, a.project_id, NULL, coalesce(p.reference, a.name, ''), p.amount, p.bank_fee, ${GONE(mode, 'p.cancel_reason', CAIRO('p.updated_at'))}
    FROM asset_payments p LEFT JOIN fixed_assets a ON a.id = p.asset_id LEFT JOIN treasuries t ON t.id = p.treasury_id WHERE ${APPROVED('p', mode)}`,
    `SELECT 'assets', 'asset-buy', 'out', 'asset-acquisition', a.id::text, NULL, a.code, to_char(a.acquire_date, 'YYYY-MM-DD'), 'supplier', coalesce(a.supplier_id, ''), a.name, ${BY_KIND('t.kind')}, t.id, t.name, a.project_id, NULL, a.name, a.cost, 0, ${GONE(mode, 'a.cancel_reason', CAIRO('a.updated_at'))}
    FROM fixed_assets a LEFT JOIN treasuries t ON t.id = a.treasury_id WHERE a.fund = 'treasury' AND ${APPROVED('a', mode, "a.status IN ('نشط', 'مستبعد', 'مباع')")}`],
  // سند التحويل بين الخزائن (TV) حركة داخلية: مش قبض ولا صرف. والسند المرحَّل بيتلغي بقيد عكسي، وسببه في وصف القيد ده («عكس JV-…: السبب»)
  vouchers: (mode) => [`SELECT 'vouchers', CASE v.voucher_type WHEN 'RV' THEN 'rv' ELSE 'pv' END, CASE v.voucher_type WHEN 'RV' THEN 'in' ELSE 'out' END, 'voucher', v.id, NULL, v.voucher_no, to_char(v.date, 'YYYY-MM-DD'), coalesce(o.party_type, ''), coalesce(o.party_id, ''),
      CASE WHEN o.party_id IS NULL THEN o.account ELSE NULL END, ${BY_KIND('m.kind')}, m.id, m.name, NULL, NULL, coalesce(v.description, ''), v.total, 0, ${GONE(mode, "regexp_replace(z.description, '^عكس [^:]*: *', '')", "to_char(z.date, 'YYYY-MM-DD')", "''", "v.status <> 'posted' OR EXISTS (SELECT 1 FROM gl_journals x WHERE x.reversal_of = v.id AND x.status <> 'cancelled')")}
    FROM gl_journals v ${mode === 'cancelled' ? 'JOIN gl_journals z ON z.id = v.reversed_by' : ''}
      LEFT JOIN LATERAL (SELECT t.id, t.name, t.kind FROM gl_journal_lines l JOIN treasuries t ON t.account_id = l.account_id WHERE l.journal_id = v.id ORDER BY l.line_no LIMIT 1) m ON true
      LEFT JOIN LATERAL (SELECT l.party_type, l.party_id, a.name AS account FROM gl_journal_lines l JOIN gl_accounts a ON a.id = l.account_id WHERE l.journal_id = v.id AND NOT EXISTS (SELECT 1 FROM treasuries t WHERE t.account_id = l.account_id) ORDER BY l.line_no LIMIT 1) o ON true
    WHERE v.voucher_type IN ('RV', 'PV') AND v.status IN (${mode === 'waiting' ? "'submitted'" : "'approved', 'posted'"}) AND v.reversal_of IS NULL ${mode === 'cancelled' ? '' : 'AND v.reversed_by IS NULL'}`],
};
/** الشيك المرتد والمستند الملغي أو اللي لسه مااتعتمدش مش فلوس اتحركت */
const PAID = `state NOT IN ('bounced', 'cancelled', 'waiting')`;
const NOTHING: LogTotals = { n: 0, in: '0', out: '0', pendingIn: '0', pendingOut: '0', fees: '0', treasuries: [], projects: [] };
/** المستند في جدوله: بنفس أسماء الأعمدة لكل نوع. `of` = السجل اللي مرفقاته عليه لو غير المستند نفسه */
const ON_DAY = (at: string) => `coalesce(to_char(${at}, 'YYYY-MM-DD'), '')`;
const FACTS: Record<string, string> = {
  'client-collection': `SELECT c.amount AS total, CASE WHEN c.certificate_id IS NOT NULL THEN 'مستخلص' WHEN c.revenue_invoice_id IS NOT NULL THEN 'فاتورة إيراد' WHEN c.method = 'دفعة مقدمة' THEN 'دفعة مقدمة' ELSE 'على الحساب' END AS label, coalesce(k.code, i.code) AS ref,
      CASE WHEN c.certificate_id IS NOT NULL THEN 'client-certificate' ELSE 'revenue-invoice' END AS source_type, coalesce(c.certificate_id, c.revenue_invoice_id)::text AS source_id,
      c.difference, c.difference_kind, c.notes, c.cheque_bank, ${ON_DAY('c.cheque_due')} AS cheque_due, c.created_by, c.created_at, c.rev, 'client-collections' AS files, NULL AS of
    FROM client_collections c LEFT JOIN client_certificates k ON k.id = c.certificate_id LEFT JOIN revenue_invoices i ON i.id = c.revenue_invoice_id WHERE c.id::text = $1`,
  'revenue-invoice': `SELECT i.amount AS total, i.description AS label, i.code AS ref, i.created_by, i.created_at, i.rev, 'gl-journals' AS files, coalesce((SELECT j.id FROM gl_journals j WHERE j.source_type = 'revenue-invoice' AND j.source_id = i.id::text AND j.status <> 'cancelled' LIMIT 1), '') AS of FROM revenue_invoices i WHERE i.id::text = $1`,
  'subcontractor-payment': `SELECT p.amount AS total, CASE p.kind WHEN 'retention' THEN 'رد محتجز' WHEN 'refund' THEN 'استرداد دفعة مقدمة' ELSE 'مستحقات مقاول باطن' END AS label, p.notes, p.cheque_bank, ${ON_DAY('p.cheque_due')} AS cheque_due, p.created_by, p.created_at, p.rev, 'subcontractor-payments' AS files, NULL AS of FROM subcontractor_payments p WHERE p.id::text = $1`,
  'expense-item': `SELECT g.total, g.description AS label, g.code AS ref, g.notes, g.created_by, g.created_at, g.row_version AS rev, 'general-expenses' AS files, NULL AS of FROM general_expenses g WHERE g.id::text = $1`,
  'expense-payment': `SELECT p.amount AS total, g.description AS label, g.code AS ref, p.notes, p.cheque_bank, ${ON_DAY('p.cheque_due')} AS cheque_due, p.created_by, p.created_at, p.row_version AS rev, 'general-expenses' AS files, g.id::text AS of FROM general_expense_payments p JOIN general_expenses g ON g.id = p.expense_id WHERE p.id::text = $1`,
  'asset-payment': `SELECT p.amount AS total, coalesce(a.name, 'مشتريات أصول ثابتة') AS label, a.code AS ref, p.notes, p.cheque_bank, ${ON_DAY('p.cheque_due')} AS cheque_due, p.created_by, p.created_at, p.rev, 'fixed-assets' AS files, coalesce(a.id::text, '') AS of FROM asset_payments p LEFT JOIN fixed_assets a ON a.id = p.asset_id WHERE p.id::text = $1`,
  'asset-acquisition': `SELECT a.cost AS total, a.name AS label, a.code AS ref, a.notes, a.created_by, a.created_at, a.rev, 'fixed-assets' AS files, NULL AS of FROM fixed_assets a WHERE a.id::text = $1`,
  voucher: `SELECT v.total, o.name AS label, o.code AS ref, v.created_by, v.created_at, v.row_version AS rev, 'gl-journals' AS files, NULL AS of
    FROM gl_journals v LEFT JOIN LATERAL (SELECT a.name, a.code FROM gl_journal_lines l JOIN gl_accounts a ON a.id = l.account_id WHERE l.journal_id = v.id AND NOT EXISTS (SELECT 1 FROM treasuries t WHERE t.account_id = l.account_id) ORDER BY l.line_no LIMIT 1) o ON true WHERE v.id = $1`,
};
/** اللي لسه محفوظ كسجلات: دفعات الموردين والأشخاص */
const RECORDS: Record<string, string> = { 'supplier-payment': 'ledger.payments', 'worker-payment': 'workerPayments', 'worker-refund': 'workerPayments' };
const s = (v: unknown) => (v == null ? '' : String(v).trim());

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

  /** ورقة حركة ظاهرة للمستخدم في السجل (`row` جاية من page بنفس صلاحياته) */
  async paper(row: LogRow): Promise<Paper> {
    const own = RECORDS[row.sourceType] ? await this.record(row, RECORDS[row.sourceType]) : await this.document(row);
    const [names] = await this.ds.query(`SELECT coalesce((SELECT coalesce(nullif(u.name, ''), u.username) FROM users u WHERE u.id::text = $1), '') AS by, coalesce((SELECT p.data->>'name' FROM legacy_records p WHERE p.collection = 'projects' AND p.id = $2), '') AS project`, [own.createdBy, row.projectId ?? '']);
    const journals: PaperJournal[] = await this.ds.query(`SELECT j.id, j.number, to_char(j.date, 'YYYY-MM-DD') AS date, j.status, j.reversal_of IS NOT NULL AS reversal FROM gl_journals j
      WHERE j.status <> 'cancelled' AND (j.id = ANY($1) OR j.reversal_of = ANY($1)) ORDER BY j.date, j.created_at, j.id`,
      [row.sourceType === 'voucher' ? [row.sourceId] : (await this.ds.query(`SELECT id FROM gl_journals WHERE source_type = $1 AND source_id = ANY($2) AND status <> 'cancelled'`, [row.sourceType, own.ids])).map((j: { id: string }) => j.id)]);
    return { ...own, createdByName: names.by, projectName: names.project, journals };
  }
  private async document(row: LogRow) {
    const [d] = await this.ds.query(`SELECT x.*, ${CAIRO('x.created_at')} AS day FROM (${FACTS[row.sourceType]}) x`, [row.sourceId]);
    const docs: PaperLine[] = [{ label: s(d.label), ref: s(d.ref), amount: s(d.total), ...(d.source_id ? { source: { type: d.source_type, id: d.source_id } } : {}) }];
    if (d.difference_kind) docs.push({ label: `فرق الإقفال: ${DIFFERENCES[d.difference_kind as DifferenceKind].label}`, ref: '', amount: s(d.difference) });
    return { ids: [row.sourceId], total: s(d.total), deducted: '', docs, extra: [], notes: s(d.notes), chequeBank: s(d.cheque_bank), chequeDue: s(d.cheque_due), createdBy: s(d.created_by), createdAt: s(d.day), rev: Number(d.rev),
      owner: d.of === '' ? null : { collection: s(d.files), id: s(d.of) || row.sourceId }, onAccount: false, unclassified: false };
  }
  /** السند ممكن يبقى كذا سجل بنفس رقم العملية (مورد على كذا فاتورة، أو دفع مجمّع لأشخاص): المرفقات على أول واحد فيهم أو على اللي اترفعت عليه */
  private async record(row: LogRow, collection: string) {
    const all: { id: string; data: Record<string, unknown>; rev: number; day: string; invoice: string | null }[] = await this.ds.query(`SELECT r.id, r.data, r.rev, ${CAIRO('r.created_at')} AS day, i.data->>'invoiceNo' AS invoice
      FROM legacy_records r JOIN legacy_records o ON o.collection = r.collection AND o.id = $2 AND (r.id = o.id OR r.data->>'batchId' <> '' AND r.data->>'batchId' = o.data->>'batchId' AND (r.deleted_at IS NULL) = (o.deleted_at IS NULL))
        LEFT JOIN legacy_records i ON i.collection = 'ledger.invoices' AND i.id = nullif(r.data->>'invoiceId', '')
      WHERE r.collection = $1`, [collection, row.sourceId]);
    const no = (r: (typeof all)[number]) => s(r.data.paymentNo) || s(r.data.batchNo);
    all.sort((a, b) => no(a).localeCompare(no(b), 'en', { numeric: true }) || a.id.localeCompare(b.id));
    const me = all.find((r) => r.id === row.sourceId)!, d = me.data, supplier = collection === RECORDS['supplier-payment'], mine = supplier ? all : [me], ids = all.map((r) => r.id);
    const line = (r: (typeof all)[number]): PaperLine => (supplier ? { label: s(r.data.invoiceId) ? 'فاتورة' : 'على الحساب', ref: s(r.invoice), amount: s(r.data.amount), ...(r.invoice ? { source: { type: 'supplier-invoice', id: s(r.data.invoiceId) } } : {}) } : { label: s(r.data.payCategory) || 'صرف مستحقات', ref: '', amount: s(r.data.amount) });
    const cut = supplier ? '' : s(d.advanceDeduction), [by] = await this.ds.query(`SELECT user_id AS id FROM changes WHERE collection = $1 AND record_id = $2 ORDER BY seq LIMIT 1`, [collection, me.id]);
    const [file] = await this.ds.query(`SELECT owner_id AS id FROM attachments WHERE owner_collection = $1 AND owner_id = ANY($2) AND deleted_at IS NULL AND superseded_at IS NULL ORDER BY owner_id <> $3, array_position($2, owner_id) LIMIT 1`, [collection, ids, me.id]);
    return { ids: mine.map((r) => r.id), total: Money.sum(mine.map((r) => s(r.data.amount) || '0')).toFixed(), deducted: cut, docs: [...mine.map(line), ...(cut ? [{ label: 'اتخصم من السلفة (من غير صرف)', ref: '', amount: cut }] : [])],
      extra: ((d.extraFields as { label?: string; value?: string }[] | undefined) ?? []).map((f) => ({ label: s(f.label), value: s(f.value) })), notes: s(d.notes), chequeBank: s(d.chequeBank), chequeDue: s(d.chequeDue),
      createdBy: s(by?.id), createdAt: me.day, rev: Number(me.rev), owner: { collection, id: s(file?.id) || ids[0] }, onAccount: supplier && d.direction === 'pay' && !s(d.invoiceId), unclassified: supplier && !['pay', 'collect'].includes(s(d.direction)) };
  }

  /** حركات المستخدم (seen: حسب صلاحيته ونطاقه) والمطابق للفلاتر منها (hit). null: مفيش جزء فيه الحالة دي */
  private base(access: PartAccess, f: Omit<LogFilter, 'limit' | 'offset'>, modes: Mode[]): { sql: string; args: unknown[] } | null {
    const parts = LOG_PARTS.filter((p) => access[p]), docs = modes.flatMap((mode) => parts.flatMap((p) => SELECTS[p](mode)));
    if (!docs.length) return null;
    const only = (x: 'bank' | 'cheque') => parts.filter((p) => access[p] === x);
    const words = (f.q ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 8);
    const args: unknown[] = [only('bank'), f.direction ?? '', f.method ?? '', f.from ?? '', f.to ?? '', f.projects, words, only('cheque'), f.type ?? '', f.id ?? '', f.party ?? '', f.status === 'pending' || f.status === 'bounced' ? f.status : '', f.treasury ?? '', f.project ?? '', f.partyType ?? ''];
    const sql = `WITH names AS MATERIALIZED (SELECT CASE collection WHEN 'clients.customers' THEN 'customer' WHEN 'ledger.suppliers' THEN 'supplier' WHEN 'workers' THEN 'worker' WHEN 'supervisors' THEN 'supervisor' WHEN 'drivers' THEN 'driver' WHEN 'employees' THEN 'employee' ELSE 'equipment' END AS type,
          id, coalesce(nullif(data->>'name', ''), nullif(data->>'typeLabel', ''), data->>'code', '') AS name, CASE WHEN collection NOT IN ('clients.customers', 'ledger.suppliers') THEN data->>'project' END AS project
        FROM legacy_records WHERE collection IN ('clients.customers', 'ledger.suppliers', 'workers', 'supervisors', 'drivers', 'employees', 'equipment')
        UNION ALL SELECT 'subcontractor', id::text, name, NULL FROM subcontractors),
      places AS MATERIALIZED (SELECT id, btrim(data->>'name') AS name, deleted_at FROM legacy_records WHERE collection = 'projects'),
      docs(part, kind, direction, type, id, parent, code, date, party_type, party_id, own_name, method, bank_id, bank, project_id, about, ref, amount, fee, mode, reason, cancelled_at, by, locked) AS (${docs.join('\n UNION ALL ')}),
      log AS (SELECT d.*, coalesce(nullif(n.name, ''), nullif(d.own_name, ''), d.party_id, '') AS party_name, coalesce(d.bank_id, b.id) AS treasury_id, coalesce(d.bank, b.name) AS treasury, coalesce(nullif(d.project_id, ''), w.id) AS project, w.name AS project_name,
          CASE WHEN d.mode <> 'live' THEN d.mode WHEN d.method <> 'شيك' OR d.type NOT IN ('client-collection', 'supplier-payment', 'subcontractor-payment', 'worker-payment', 'asset-payment', 'expense-payment') OR d.kind = 'supplier-back' THEN '' WHEN q.outcome = 'bounced' THEN 'bounced' WHEN q.outcome IS NULL THEN 'pending' ELSE '' END AS state
        FROM docs d LEFT JOIN names n ON n.type = d.party_type AND n.id = d.party_id
          LEFT JOIN LATERAL (SELECT c.outcome, c.treasury_id FROM cheque_settlements c WHERE c.source_type = d.type AND c.source_id = d.id AND c.status = 'مسجّل' ORDER BY c.created_at DESC LIMIT 1) q ON d.method = 'شيك'
          LEFT JOIN treasuries b ON d.bank_id IS NULL AND q.outcome = 'cleared' AND b.id = q.treasury_id
          LEFT JOIN LATERAL (SELECT p.id, p.name FROM places p WHERE p.id = d.project_id OR coalesce(d.project_id, '') = '' AND p.name = btrim(coalesce(d.about, n.project)) ORDER BY p.deleted_at NULLS FIRST, p.id LIMIT 1) w ON true),
      seen AS (SELECT * FROM log WHERE (part <> ALL($1::text[]) OR method IN ('${BANK}', 'شيك')) AND (part <> ALL($8::text[]) OR method = 'شيك') AND ($6::text[] IS NULL OR project_id = ANY($6::text[]))),
      hit AS (SELECT * FROM seen WHERE ($2 = '' OR direction = $2) AND ($3 = '' OR method = $3) AND ($4 = '' OR date >= $4) AND ($5 = '' OR date <= $5)
        AND ($9 = '' OR type = $9) AND ($10 = '' OR id = $10) AND ($11 = '' OR party_type || ':' || party_id = $11) AND ($12 = '' OR state = $12) AND ($13 = '' OR treasury_id = $13) AND ($14 = '' OR project = $14) AND ($15 = '' OR party_type = $15)
        AND NOT EXISTS (SELECT 1 FROM unnest($7::text[]) w WHERE position(${NORM('w')} IN ${NORM("concat_ws(' ', party_name, code, ref, treasury, reason)")}) = 0))`;
    return { sql, args };
  }

  async page(access: PartAccess, f: LogFilter): Promise<{ rows: LogRow[]; totals: LogTotals }> {
    const status = f.status ?? 'live', found = this.base(access, f, status === 'any' ? ['live', 'waiting', 'cancelled'] : status === 'waiting' || status === 'cancelled' ? [status] : ['live']);
    if (!found) return { rows: [], totals: NOTHING };
    const { sql: base, args } = found, names = (id: string, name: string) => `(SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('id', ${id}, 'name', coalesce(${name}, ${id}))), '[]') FROM seen WHERE ${id} IS NOT NULL)`;
    const sum = (where: string, col = 'amount') => `coalesce(sum(${col}) FILTER (WHERE ${where}), 0)::text`;
    const [t] = await this.ds.query(`${base} SELECT count(*)::int AS n, ${sum(`direction = 'in' AND ${PAID}`)} AS "in", ${sum(`direction = 'out' AND ${PAID}`)} AS "out", ${sum(`direction = 'in' AND state = 'pending'`)} AS "pendingIn", ${sum(`direction = 'out' AND state = 'pending'`)} AS "pendingOut", ${sum(`direction = 'out' AND ${PAID}`, 'fee')} AS fees, ${names('treasury_id', 'treasury')} AS treasuries, ${names('project', 'project_name')} AS projects FROM hit`, args);
    const rows = await this.ds.query(`${base} SELECT part, kind, direction, type AS "sourceType", id AS "sourceId", parent AS "sourceParentId", coalesce(code, '') AS code, date, party_type AS "partyType", party_id AS "partyId", party_name AS "partyName", method, coalesce(treasury, '') AS "treasuryName",
        project AS "projectId", ref, amount::text AS amount, fee::text AS fee, state, reason, cancelled_at AS "cancelledAt", by, locked FROM hit ORDER BY date DESC, code DESC, id LIMIT ${Number(f.limit)} OFFSET ${Number(f.offset)}`, args);
    return { rows, totals: t };
  }

  /** الشيكات اللي لسه ماتصرفتش واللي مستني الاعتماد: عدد ومبلغ لكل اتجاه */
  async open(access: PartAccess, projects: string[] | null): Promise<OpenSum[]> {
    const found = this.base(access, { projects }, ['live', 'waiting']);
    return found ? this.ds.query(`${found.sql} SELECT direction, state, count(*)::int AS n, sum(amount)::text AS amount FROM hit WHERE state IN ('pending', 'waiting') GROUP BY 1, 2`, found.args) : [];
  }
}
