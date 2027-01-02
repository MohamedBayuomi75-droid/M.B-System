import { amortSchedule } from './expense-items-rules';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import type { J } from './gl-rules';
import { sharedDoc, sharedRows } from '../common/coalesce';
import { loadPersonOpening, PersonOpening } from '../common/person-opening';

const BCOLS = `id, doc_type, template_version, to_char(date_from, 'YYYY-MM-DD') AS date_from, to_char(date_to, 'YYYY-MM-DD') AS date_to, status, journal_count, total::text AS total,
  skipped, approval_request_id, created_by, posted_by, posted_at, cancel_reason, row_version, created_at`;

/** طبقة الوصول (10.4): المستندات المصدر (legacy_records)، ومراجعة القوالب، ودفعات الترحيل وقيودها */
@Injectable()
export class PostingRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private m(em?: EntityManager) { return em ?? this.ds.manager; }

  /** مستندات مجموعة في فترة (بتاريخ المستند)، اللي مالهاش قيد شغّال من نفس النوع */
  documents(collection: string, sourceType: string, from: string, to: string, em?: EntityManager, id?: string): Promise<{ id: string; data: J }[]> {
    return this.m(em).query(`SELECT r.id, r.data FROM legacy_records r WHERE r.collection = $1 AND r.deleted_at IS NULL AND (r.data->>'date') BETWEEN $2 AND $3
      AND NOT EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = $4 AND j.source_id = r.id AND j.status <> 'cancelled')${id ? ' AND r.id = $5' : ''} ORDER BY r.data->>'date', r.id`, [collection, from, to, sourceType, ...(id ? [id] : [])]);
  }
  /** تحصيلات العملاء كمستندات للترحيل (باك لوج #9): المسجّلة في الفترة، أو الملغية (بعد ترحيلها) بتاريخ الإلغاء — اللي مالهاش قيد شغّال من نفس النوع */
  collectionDocs(reversal: boolean, from: string, to: string, em?: EntityManager, id?: string): Promise<{ id: string; data: J }[]> {
    const type = reversal ? 'client-collection-reversal' : 'client-collection';
    const dateExpr = reversal ? `to_char(c.updated_at AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD')` : `to_char(c.collection_date, 'YYYY-MM-DD')`;
    return this.m(em).query(`SELECT c.id::text AS id, jsonb_build_object('id', c.id::text, 'code', c.code, 'customerId', c.customer_id, 'amount', c.amount::text, 'method', c.method, 'treasuryId', c.treasury_id, 'status', c.status, 'date', ${dateExpr},
        'projectId', c.project_id, 'difference', c.difference::text, 'differenceKind', c.difference_kind) AS data
      FROM client_collections c WHERE c.status = $4 AND ${dateExpr} BETWEEN $1 AND $2
      AND NOT EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = $3 AND j.source_id = c.id::text AND j.status <> 'cancelled')
      ${reversal ? "AND EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = 'client-collection' AND j.source_id = c.id::text AND j.status = 'posted')" : ''}
      ${id ? 'AND c.id::text = $5' : ''} ORDER BY ${dateExpr}, c.id`, [from, to, type, reversal ? 'ملغي' : 'مسجّل', ...(id ? [id] : [])]);
  }
  /** مستندات اتلغت (في السلة) بعد ما قيدها اترحّل، ومعاها سطور القيد الأصلي — اللي لسه مالهاش قيد عكسي شغّال */
  cancelledDocs(type: string, collection: string, from: string, to: string, em?: EntityManager): Promise<{ id: string; data: J }[]> {
    return this.mirrorDocs(`x.d BETWEEN $3 AND $4 AND NOT EXISTS (SELECT 1 FROM gl_journals v WHERE v.source_type = $1 || '-reversal' AND v.source_id = x.id AND v.status <> 'cancelled')`, [type, collection, from, to], em);
  }
  /** للمطابقة لحد تاريخ: مستند ملغي قيده الأصلي في الدفتر وعكسه لسه ماترحّلش */
  unreversedDocs(type: string, collection: string, asOf: string): Promise<{ id: string; data: J }[]> {
    return this.mirrorDocs(`x.jd <= $3 AND NOT EXISTS (SELECT 1 FROM gl_journals v WHERE v.source_type = $1 || '-reversal' AND v.source_id = x.id AND v.status = 'posted' AND v.date <= $3::date)`, [type, collection, asOf]);
  }
  private mirrorDocs(where: string, params: unknown[], em?: EntityManager): Promise<{ id: string; data: J }[]> {
    return this.m(em).query(`SELECT x.id, jsonb_build_object('id', x.id, 'date', x.d, 'number', x.number, 'description', x.description, 'lines',
        (SELECT jsonb_agg(jsonb_build_object('accountId', l.account_id, 'costCenterId', l.cost_center_id, 'debit', l.debit::text, 'credit', l.credit::text, 'description', l.description, 'partyType', l.party_type, 'partyId', l.party_id) ORDER BY l.line_no)
          FROM gl_journal_lines l WHERE l.journal_id = x.jid)) AS data
      FROM (SELECT r.id, j.id AS jid, j.number, j.description, to_char(j.date, 'YYYY-MM-DD') AS jd, to_char(greatest((r.deleted_at AT TIME ZONE 'Africa/Cairo')::date, j.date), 'YYYY-MM-DD') AS d
        FROM gl_journals j JOIN legacy_records r ON r.collection = $2 AND r.id = j.source_id AND r.deleted_at IS NOT NULL
        WHERE j.source_type = $1 AND j.status = 'posted' AND NOT EXISTS (SELECT 1 FROM gl_journals v WHERE v.reversal_of = j.id AND v.source_type IS NULL AND v.status <> 'cancelled')) x
      WHERE ${where} ORDER BY x.d, x.id`, params);
  }
  /** مستخلصات العملاء للترحيل: المعتمدة في الفترة (أو الملغية بعد ترحيلها بتاريخ الإلغاء، أو اللي لسه بيتعتمد)، ومبالغها = الفرق عن المستخلص السابق */
  certificateDocs(reversal: boolean, from: string, to: string, em?: EntityManager, id?: string, deciding = false): Promise<{ id: string; data: J }[]> {
    const type = reversal ? 'client-certificate-reversal' : 'client-certificate';
    const dateExpr = reversal ? `to_char(c.updated_at AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD')` : `to_char(c.cert_date, 'YYYY-MM-DD')`;
    return this.m(em).query(`SELECT c.id::text AS id, jsonb_build_object('id', c.id::text, 'code', c.code, 'customerId', c.customer_id, 'projectId', c.project_id, 'date', ${dateExpr},
        'gross', (c.cumulative_gross - c.prev_cumulative_gross)::text, 'payable', c.payable::text, 'vat', c.vat_amount::text,
        'retention', (c.retention_amount - coalesce(p.retention_amount, 0))::text, 'withholding', (c.withholding_amount - coalesce(p.withholding_amount, 0))::text,
        'advance', (c.advance_deduct - coalesce(p.advance_deduct, 0))::text, 'deductions', (c.deductions - coalesce(p.deductions, 0))::text,
        'laborOffice', (c.labor_office_deduction - coalesce(p.labor_office_deduction, 0))::text, 'insurance', (c.insurance_deduction - coalesce(p.insurance_deduction, 0))::text) AS data
      FROM client_certificates c LEFT JOIN client_certificates p ON p.id = c.prev_cert_id
      WHERE c.status = ANY($4) AND ${dateExpr} BETWEEN $1 AND $2
      AND NOT EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = $3 AND j.source_id = c.id::text AND j.status <> 'cancelled')
      ${reversal ? "AND EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = 'client-certificate' AND j.source_id = c.id::text AND j.status = 'posted')" : ''}
      ${id ? 'AND c.id::text = $5' : ''} ORDER BY ${dateExpr}, c.code`, [from, to, type, deciding ? ['قيد الاعتماد'] : reversal ? ['ملغي'] : ['معتمد', 'محصّل جزئياً', 'محصّل'], ...(id ? [id] : [])]);
  }
  /** مستخلصات مقاولي الباطن: المعتمدة في الفترة، أو الملغية بعد ترحيلها (بتاريخ الإلغاء)، أو اللي لسه بيتعتمد */
  subcontractDocs(reversal: boolean, from: string, to: string, em?: EntityManager, id?: string, deciding = false): Promise<{ id: string; data: J }[]> {
    const type = reversal ? 'subcontractor-certificate-reversal' : 'subcontractor-certificate';
    const dateExpr = reversal ? `to_char(c.updated_at AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD')` : `to_char(c.cert_date, 'YYYY-MM-DD')`;
    return this.m(em).query(`SELECT c.id::text AS id, jsonb_build_object('id', c.id::text, 'code', c.code, 'party', p.name, 'partyId', p.id::text, 'projectId', c.project_id, 'date', ${dateExpr},
        'works', c.works::text, 'retention', c.retention_amount::text, 'withholding', c.withholding_amount::text, 'vat', c.vat_amount::text, 'payable', c.payable::text) AS data
      FROM subcontractor_certificates c JOIN subcontractors p ON p.id = c.subcontractor_id
      WHERE c.status = $4 AND ${dateExpr} BETWEEN $1 AND $2
      AND NOT EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = $3 AND j.source_id = c.id::text AND j.status <> 'cancelled')
      ${reversal ? "AND EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = 'subcontractor-certificate' AND j.source_id = c.id::text AND j.status = 'posted')" : ''}
      ${id ? 'AND c.id::text = $5' : ''} ORDER BY ${dateExpr}, c.code`, [from, to, type, deciding ? 'قيد الاعتماد' : reversal ? 'ملغي' : 'معتمد', ...(id ? [id] : [])]);
  }
  /** دفعات مقاولي الباطن: السارية في الفترة، أو الملغاة بعد ترحيلها (بتاريخ الإلغاء) */
  subcontractPayments(reversal: boolean, from: string, to: string, em?: EntityManager, id?: string): Promise<{ id: string; data: J }[]> {
    const type = reversal ? 'subcontractor-payment-reversal' : 'subcontractor-payment';
    const dateExpr = reversal ? `to_char(c.updated_at AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD')` : `to_char(c.pay_date, 'YYYY-MM-DD')`;
    return this.m(em).query(`SELECT c.id::text AS id, jsonb_build_object('id', c.id::text, 'code', c.code, 'party', p.name, 'partyId', p.id::text, 'kind', c.kind, 'amount', c.amount::text, 'treasuryId', c.treasury_id, 'method', c.method, 'bankFee', c.bank_fee::text, 'date', ${dateExpr},
        'origVersion', (SELECT min(coalesce(j.template_version, b.template_version)) FROM gl_journals j LEFT JOIN gl_posting_batches b ON b.id = j.batch_id WHERE j.source_type = 'subcontractor-payment' AND j.source_id = c.id::text AND j.status = 'posted')) AS data
      FROM subcontractor_payments c JOIN subcontractors p ON p.id = c.subcontractor_id
      WHERE c.status = $4 AND ${dateExpr} BETWEEN $1 AND $2
      AND NOT EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = $3 AND j.source_id = c.id::text AND j.status <> 'cancelled')
      ${reversal ? "AND EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = 'subcontractor-payment' AND j.source_id = c.id::text AND j.status = 'posted')" : ''}
      ${id ? 'AND c.id::text = $5' : ''} ORDER BY ${dateExpr}, c.code`, [from, to, type, reversal ? 'ملغاة' : 'سارية', ...(id ? [id] : [])]);
  }
  /** إشعارات الشيكات للترحيل: المسجّلة في الفترة (بتاريخ الإشعار) اللي مالهاش قيد شغّال */
  chequeDocs(from: string, to: string, em?: EntityManager, id?: string): Promise<{ id: string; data: J }[]> {
    return this.m(em).query(`SELECT c.id::text AS id, jsonb_build_object('id', c.id::text, 'code', c.notice_code, 'direction', c.direction, 'outcome', c.outcome, 'sourceType', c.source_type, 'sourceCode', c.source_code,
        'partyType', c.party_type, 'partyId', c.party_id, 'partyName', c.party_name, 'amount', c.amount::text, 'treasuryId', c.treasury_id, 'date', to_char(c.settle_date, 'YYYY-MM-DD'),
        'payKind', (SELECT p.kind FROM subcontractor_payments p WHERE c.source_type = 'subcontractor-payment' AND p.id::text = c.source_id),
        'isAdvance', (SELECT r.data->>'isAdvance' = 'true' FROM legacy_records r WHERE c.source_type = 'worker-payment' AND r.collection = 'workerPayments' AND r.id = c.source_id),
        'liabilityAccountId', (SELECT g.credit_account_id FROM general_expense_payments p JOIN general_expenses g ON g.id = p.expense_id WHERE c.source_type = 'expense-payment' AND p.id::text = c.source_id)) AS data
      FROM cheque_settlements c WHERE c.status = 'مسجّل' AND c.settle_date BETWEEN $1 AND $2
      AND NOT EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = 'cheque-settlement' AND j.source_id = c.id::text AND j.status <> 'cancelled')${id ? ' AND c.id::text = $3' : ''} ORDER BY c.settle_date, c.notice_code, c.id`, [from, to, ...(id ? [id] : [])]);
  }
  /** مصروفات عامة معتمدة (مستند المصروف بالبند) اللي مالهاش قيد شغّال */
  generalExpenseDocs(from: string, to: string, em?: EntityManager, id?: string): Promise<{ id: string; data: J }[]> {
    return this.m(em).query(`SELECT g.id::text AS id, jsonb_build_object('id', g.id::text, 'code', g.code, 'date', to_char(g.expense_date, 'YYYY-MM-DD'), 'description', g.description, 'debitAccountId', CASE WHEN g.prepaid_months IS NOT NULL THEN (SELECT pa.id FROM gl_accounts pa WHERE pa.system_key = 'asset.prepaid') ELSE g.account_id END,
        'amount', g.total::text, 'payMethod', g.pay_method, 'payAccountId', g.pay_account_id, 'creditAccountId', g.credit_account_id, 'costCenterId', g.cost_center_id, 'projectId', g.project_id,
        'allocations', (SELECT coalesce(jsonb_agg(jsonb_build_object('costCenterId', a.cost_center_id, 'amount', a.amount::text) ORDER BY a.line_no), '[]'::jsonb) FROM general_expense_allocations a WHERE a.expense_id = g.id)) AS data
      FROM general_expenses g WHERE g.status = 'معتمد' AND g.expense_date BETWEEN $1 AND $2
      AND NOT EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = 'expense-item' AND j.source_id = g.id::text AND j.status <> 'cancelled')${id ? ' AND g.id::text = $3' : ''} ORDER BY g.expense_date, g.code, g.id`, [from, to, ...(id ? [id] : [])]);
  }
  /** الأصول المعتمدة (من غير الافتتاحي) اللي مالهاش قيد شغّال */
  assetDocs(from: string, to: string, em?: EntityManager, id?: string): Promise<{ id: string; data: J }[]> {
    return this.m(em).query(`SELECT a.id::text AS id, jsonb_build_object('id', a.id::text, 'code', a.code, 'name', a.name, 'category', a.category, 'date', to_char(a.acquire_date, 'YYYY-MM-DD'), 'cost', a.cost::text, 'fund', a.fund, 'treasuryId', a.treasury_id, 'supplierId', a.supplier_id) AS data
      FROM fixed_assets a WHERE a.fund <> 'opening' AND a.status IN ('نشط', 'مستبعد', 'مباع') AND a.acquire_date BETWEEN $1 AND $2
      AND NOT EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = 'asset-acquisition' AND j.source_id = a.id::text AND j.status <> 'cancelled')${id ? ' AND a.id::text = $3' : ''} ORDER BY a.acquire_date, a.code`, [from, to, ...(id ? [id] : [])]);
  }
  depreciationDocs(from: string, to: string, em?: EntityManager, id?: string): Promise<{ id: string; data: J }[]> {
    return this.m(em).query(`SELECT r.id::text AS id, jsonb_build_object('id', r.id::text, 'code', r.code, 'month', r.month, 'date', to_char(r.run_date, 'YYYY-MM-DD'),
        'lines', (SELECT coalesce(jsonb_agg(x ORDER BY x.side DESC, x."costCenterId", x.category), '[]'::jsonb) FROM (SELECT l.side, l.cost_center_id AS "costCenterId", l.category, sum(l.amount)::text AS amount FROM depreciation_lines l WHERE l.run_id = r.id GROUP BY 1, 2, 3) x)) AS data
      FROM depreciation_runs r WHERE r.status = 'معتمد' AND r.run_date BETWEEN $1 AND $2
      AND NOT EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = 'asset-depreciation' AND j.source_id = r.id::text AND j.status <> 'cancelled')${id ? ' AND r.id::text = $3' : ''} ORDER BY r.run_date, r.code`, [from, to, ...(id ? [id] : [])]);
  }
  disposalDocs(from: string, to: string, em?: EntityManager, id?: string): Promise<{ id: string; data: J }[]> {
    return this.m(em).query(`SELECT d.id::text AS id, jsonb_build_object('id', d.id::text, 'kind', d.kind, 'date', to_char(d.disposal_date, 'YYYY-MM-DD'), 'assetCode', a.code, 'name', a.name, 'category', a.category, 'cost', d.cost::text, 'accumulated', d.accumulated::text, 'proceeds', d.proceeds::text, 'treasuryId', d.treasury_id, 'costCenterId', a.cost_center_id) AS data
      FROM fixed_asset_disposals d JOIN fixed_assets a ON a.id = d.asset_id WHERE d.status = 'معتمد' AND d.disposal_date BETWEEN $1 AND $2
      AND NOT EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = 'asset-disposal' AND j.source_id = d.id::text AND j.status <> 'cancelled')${id ? ' AND d.id::text = $3' : ''} ORDER BY d.disposal_date, d.code`, [from, to, ...(id ? [id] : [])]);
  }
  assetPaymentDocs(from: string, to: string, em?: EntityManager, id?: string): Promise<{ id: string; data: J }[]> {
    return this.m(em).query(`SELECT p.id::text AS id, jsonb_build_object('id', p.id::text, 'code', p.code, 'date', to_char(p.pay_date, 'YYYY-MM-DD'), 'amount', p.amount::text, 'method', p.method, 'bankFee', p.bank_fee::text, 'treasuryId', p.treasury_id, 'supplierId', p.supplier_id,
        'supplierName', (SELECT s.data->>'name' FROM legacy_records s WHERE s.collection = 'ledger.suppliers' AND s.id = p.supplier_id), 'assetCode', a.code, 'assetName', a.name) AS data
      FROM asset_payments p LEFT JOIN fixed_assets a ON a.id = p.asset_id WHERE p.status = 'معتمد' AND p.pay_date BETWEEN $1 AND $2
      AND NOT EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = 'asset-payment' AND j.source_id = p.id::text AND j.status <> 'cancelled')${id ? ' AND p.id::text = $3' : ''} ORDER BY p.pay_date, p.code`, [from, to, ...(id ? [id] : [])]);
  }
  guaranteeEventDocs(from: string, to: string, em?: EntityManager, id?: string): Promise<{ id: string; data: J }[]> {
    return this.m(em).query(`SELECT e.id::text AS id, jsonb_build_object('id', e.id::text, 'kind', e.kind, 'date', to_char(e.event_date, 'YYYY-MM-DD'), 'guaranteeCode', coalesce(g.code, r.code), 'letterNo', coalesce(g.letter_no, r.letter_no), 'tender', e.tender, 'projectId', e.project_id, 'accountKey', e.account_key,
        'cover', e.cover::text, 'commission', e.commission::text, 'extra', e.extra::text, 'treasuryId', e.treasury_id) AS data
      FROM guarantee_events e LEFT JOIN client_guarantees g ON g.id = e.guarantee_id LEFT JOIN received_guarantees r ON r.id = e.received_id WHERE e.status = 'معتمد' AND e.event_date BETWEEN $1 AND $2
      AND NOT EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = 'guarantee-event' AND j.source_id = e.id::text AND j.status <> 'cancelled')${id ? ' AND e.id::text = $3' : ''} ORDER BY e.event_date, e.code`, [from, to, ...(id ? [id] : [])]);
  }
  /** دفعات سداد المصروف الآجل المسجّلة اللي مالهاش قيد شغّال. المصروف من قبل تاريخ القطع مالوش قيد (التزامه في الافتتاحي)، وسداده ليه */
  expensePaymentDocs(from: string, to: string, em?: EntityManager, id?: string): Promise<{ id: string; data: J }[]> {
    return this.m(em).query(`SELECT p.id::text AS id, jsonb_build_object('id', p.id::text, 'date', to_char(p.pay_date, 'YYYY-MM-DD'), 'description', g.description, 'liabilityAccountId', g.credit_account_id, 'amount', p.amount::text, 'payMethod', p.pay_method, 'method', p.method, 'bankFee', p.bank_fee::text, 'payAccountId', p.pay_account_id) AS data
      FROM general_expense_payments p JOIN general_expenses g ON g.id = p.expense_id
      WHERE p.status = 'مسجّلة' AND g.status = 'معتمد' AND g.pay_method = 'credit' AND p.pay_date BETWEEN $1 AND $2
      AND NOT EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = 'expense-payment' AND j.source_id = p.id::text AND j.status <> 'cancelled')${id ? ' AND p.id::text = $3' : ''} ORDER BY p.pay_date, p.code`, [from, to, ...(id ? [id] : [])]);
  }
  /** أقساط إطفاء المصروف المدفوع مقدماً: المصروف الأصلي مرحَّل (قيده posted) والقسط تاريخه جوه الفترة ومالوش قيد شغّال */
  async prepaidAmortDocs(from: string, to: string, em?: EntityManager): Promise<{ id: string; data: J }[]> {
    const rows: J[] = await this.m(em).query(`SELECT g.id::text AS id, g.code, g.description, g.account_id, g.cost_center_id, g.total::text AS total, g.prepaid_months, g.prepaid_from::text AS prepaid_from, (SELECT pa.id FROM gl_accounts pa WHERE pa.system_key = 'asset.prepaid') AS prepaid_account
      FROM general_expenses g WHERE g.prepaid_months IS NOT NULL AND g.status = 'معتمد'
      AND EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = 'expense-item' AND j.source_id = g.id::text AND j.status = 'posted') ORDER BY g.expense_date, g.id`);
    const out: { id: string; data: J }[] = [];
    for (const r of rows) {
      for (const k of amortSchedule(r.total, r.prepaid_from, r.prepaid_months)) {
        if (k.date < from || k.date > to) continue;
        const id = `${r.id}:${k.n}`;
        const used = await this.m(em).query(`SELECT 1 FROM gl_journals j WHERE j.source_type = 'expense-prepaid' AND j.source_id = $1 AND j.status <> 'cancelled'`, [id]);
        if (used.length) continue;
        out.push({ id, data: { id, date: k.date, description: r.description, debitAccountId: r.account_id, prepaidAccountId: r.prepaid_account, costCenterId: r.cost_center_id, amount: k.amount, n: k.n, of: r.prepaid_months } });
      }
    }
    return out;
  }
  /** مستخلصات التوريد المعتمدة اللي مالهاش قيد شغّال */
  supplyExtractDocs(from: string, to: string, em?: EntityManager, id?: string): Promise<{ id: string; data: J }[]> {
    return this.m(em).query(`SELECT e.id::text AS id, jsonb_build_object('id', e.id::text, 'code', e.code, 'customerId', e.customer_id, 'customerName', (SELECT coalesce(l.data->>'name', '') FROM legacy_records l WHERE l.collection = 'clients.customers' AND l.id = e.customer_id),
        'projectId', e.project_id, 'revenue', e.revenue::text, 'cost', e.cost::text, 'haulFee', e.haul_fee::text, 'date', to_char(e.extract_date, 'YYYY-MM-DD')) AS data
      FROM supply_extracts e WHERE e.status = 'معتمد' AND e.extract_date BETWEEN $1 AND $2
      AND NOT EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = 'supply-extract' AND j.source_id = e.id::text AND j.status <> 'cancelled')${id ? ' AND e.id::text = $3' : ''} ORDER BY e.extract_date, e.code, e.id`, [from, to, ...(id ? [id] : [])]);
  }
  /** فواتير الإيراد المعتمدة (وبيع الخامات بعد ما الصرف اتسجّل) اللي مالهاش قيد شغّال، أو المسودة اللي بتتعتمد */
  revenueInvoiceDocs(from: string, to: string, em?: EntityManager, id?: string, deciding = false): Promise<{ id: string; data: J }[]> {
    return this.m(em).query(`SELECT i.id::text AS id, jsonb_build_object('id', i.id::text, 'code', i.code, 'description', i.description, 'customerId', i.customer_id, 'projectId', i.project_id,
        'settlement', i.settlement, 'treasuryId', i.treasury_id, 'accountId', i.account_id, 'amount', i.amount::text, 'cost', i.cost::text, 'date', to_char(i.invoice_date, 'YYYY-MM-DD')) AS data
      FROM revenue_invoices i WHERE ${deciding ? "i.status = 'مسودة'" : "i.status = 'معتمد' AND (i.kind <> 'material_sale' OR i.movement_id IS NOT NULL)"} AND i.invoice_date BETWEEN $1 AND $2
      AND NOT EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = 'revenue-invoice' AND j.source_id = i.id::text AND j.status <> 'cancelled')${id ? ' AND i.id::text = $3' : ''} ORDER BY i.invoice_date, i.code, i.id`, [from, to, ...(id ? [id] : [])]);
  }
  /** قيود اتولّدت من مستندات ولسه ما اترحّلتش (مسودة أو مستنية اعتماد الدفعة) */
  waitingJournals(): Promise<{ source_type: string; n: number }[]> {
    return this.ds.query(`SELECT source_type, count(*)::int AS n FROM gl_journals WHERE source_type IS NOT NULL AND status NOT IN ('posted', 'cancelled') GROUP BY source_type`);
  }
  /** سطور نفس القيود دي */
  waitingLines(): Promise<{ journal_id: string; source_type: string; date: string; account_id: string; party: boolean; net: string }[]> {
    return this.ds.query(`SELECT j.id AS journal_id, j.source_type, to_char(j.date, 'YYYY-MM-DD') AS date, l.account_id, l.party_id IS NOT NULL AS party, (l.debit - l.credit)::text AS net
      FROM gl_journals j JOIN gl_journal_lines l ON l.journal_id = j.id WHERE j.source_type IS NOT NULL AND j.status NOT IN ('posted', 'cancelled') ORDER BY j.date, j.id`);
  }
  accounts(em?: EntityManager): Promise<J[]> {
    return this.m(em).query(`SELECT a.id, a.code, a.name, a.system_key, a.active, a.requires_cost_center, (SELECT count(*)::int FROM gl_accounts c WHERE c.parent_id = a.id) AS child_count FROM gl_accounts a`);
  }
  costCenters(em?: EntityManager): Promise<J[]> { return this.m(em).query(`SELECT id, code, kind, project_id, active FROM cost_centers`); }
  projects(em?: EntityManager): Promise<{ id: string; name: string }[]> {
    return this.m(em).query(`SELECT id, coalesce(data->>'name', '') AS name FROM legacy_records WHERE collection = 'projects' AND deleted_at IS NULL`);
  }
  treasuries(em?: EntityManager): Promise<{ id: string; account_id: string; active: boolean }[]> { return this.m(em).query(`SELECT id, account_id, active FROM treasuries`); }

  /** علامة «راجعه المحاسب» الحالية لكل قالب ونسخته: آخر سطر في السجل */
  reviews(): Promise<{ doc_type: string; version: number; reviewed: boolean; at: Date; note: string | null; by_name: string }[]> {
    return this.ds.query(`SELECT DISTINCT ON (r.doc_type, r.version) r.doc_type, r.version, r.reviewed, r.at, r.note, coalesce(nullif(u.name, ''), u.username, '') AS by_name
      FROM gl_posting_template_reviews r LEFT JOIN users u ON u.id = r.by_user ORDER BY r.doc_type, r.version, r.id DESC`);
  }
  async addReview(em: EntityManager, docType: string, version: number, reviewed: boolean, by: string, note: string | null): Promise<void> {
    await em.query(`INSERT INTO gl_posting_template_reviews (doc_type, version, reviewed, by_user, note) VALUES ($1, $2, $3, $4, $5)`, [docType, version, reviewed, by, note]);
  }

  /** القيود الحية (غير الملغية) لمصادر معيّنة — لعمود «القيد» في شاشات المستندات */
  journalsOfSources(types: string[], ids: string[], em?: EntityManager): Promise<{ id: string; number: string | null; status: string; source_type: string; source_id: string }[]> {
    return this.m(em).query(`SELECT id, number, status, source_type, source_id FROM gl_journals WHERE source_type = ANY($1) AND source_id = ANY($2) AND status <> 'cancelled'`, [types, ids]);
  }
  batches(em?: EntityManager): Promise<J[]> { return this.m(em).query(`SELECT ${BCOLS} FROM gl_posting_batches ORDER BY created_at DESC`); }
  async batch(id: string, em?: EntityManager, lock = false): Promise<J | null> { return (await this.m(em).query(`SELECT ${BCOLS} FROM gl_posting_batches WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id]))[0] ?? null; }
  async insertBatch(em: EntityManager, r: J): Promise<void> {
    await em.query(`INSERT INTO gl_posting_batches (id, doc_type, template_version, date_from, date_to, journal_count, total, skipped, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)`,
      [r.id, r.doc_type, r.template_version, r.date_from, r.date_to, r.journal_count, r.total, JSON.stringify(r.skipped || []), r.created_by]);
  }
  async updateBatch(em: EntityManager, id: string, set: J): Promise<void> {
    const keys = Object.keys(set); if (!keys.length) return;
    await em.query(`UPDATE gl_posting_batches SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, row_version = row_version + 1, updated_at = now() WHERE id = $1`, [id, ...keys.map((k) => set[k])]);
  }
  async insertJournal(em: EntityManager, r: J, lines: J[]): Promise<void> {
    await em.query(`INSERT INTO gl_journals (id, date, description, total, created_by, source, source_type, source_id, batch_id, template_version, reversal_of) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [r.id, r.date, r.description, r.total, r.created_by, r.source ?? 'posting', r.source_type, r.source_id, r.batch_id ?? null, r.template_version ?? null, r.reversal_of ?? null]);
    for (const [i, l] of lines.entries()) {
      await em.query(`INSERT INTO gl_journal_lines (journal_id, line_no, account_id, cost_center_id, debit, credit, description, party_type, party_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [r.id, i + 1, l.account_id, l.cost_center_id ?? null, l.debit, l.credit, l.description ?? '', l.party_type ?? null, l.party_id ?? null]);
    }
  }
  // ---------- الترحيل التلقائي
  /** القيد الشغّال للمستند (مقفول للعكس) */
  async sourceJournal(type: string, id: string, em: EntityManager): Promise<J | null> {
    return (await em.query(`SELECT id, number, to_char(date, 'YYYY-MM-DD') AS date, description, total::text AS total, status FROM gl_journals
      WHERE source_type = $1 AND source_id = $2 AND status <> 'cancelled' FOR UPDATE`, [type, id]))[0] ?? null;
  }
  async hasChequeNotice(sourceType: string, sourceId: string, em: EntityManager): Promise<boolean> {
    return (await em.query(`SELECT 1 FROM cheque_settlements WHERE source_type = $1 AND source_id = $2 AND status = 'مسجّل' LIMIT 1`, [sourceType, sourceId])).length > 0;
  }
  /** حالة عكس القيد: يدوي (reversal_of) أو عكس المستند نفسه */
  async reversalStatus(journalId: string, type: string, id: string, em: EntityManager): Promise<string | null> {
    return (await em.query(`SELECT status FROM gl_journals WHERE status <> 'cancelled' AND (reversal_of = $1 OR (source_type = $2 || '-reversal' AND source_id = $3)) ORDER BY (status = 'posted') DESC LIMIT 1`, [journalId, type, id]))[0]?.status ?? null;
  }
  journalLines(journalId: string, em: EntityManager): Promise<J[]> {
    return em.query(`SELECT account_id, cost_center_id, debit::text AS debit, credit::text AS credit, description, party_type, party_id FROM gl_journal_lines WHERE journal_id = $1 ORDER BY line_no`, [journalId]);
  }
  async periodStatus(date: string, em?: EntityManager): Promise<string | null> {
    return (await this.m(em).query(`SELECT status FROM fiscal_periods WHERE $1::date BETWEEN start_date AND end_date`, [date]))[0]?.status ?? null;
  }
  /** فيه سنة مالية بدأت لحد التاريخ ده؟ (من غيرها الحسابات لسه ماكانتش شغّالة وقتها) */
  async booksStarted(date: string, em?: EntityManager): Promise<boolean> {
    return (await this.m(em).query(`SELECT 1 FROM fiscal_periods WHERE start_date <= $1::date LIMIT 1`, [date])).length > 0;
  }
  /** اعتمادين لنفس الشهر في نفس اللحظة بيتسلسلوا */
  async lockAccruals(em: EntityManager): Promise<void> { await em.query(`SELECT pg_advisory_xact_lock(hashtext('gl.accruals'))`); }
  invoicesByIds(ids: string[], em?: EntityManager): Promise<{ id: string; data: J }[]> {
    return ids.length ? this.m(em).query(`SELECT id, data FROM legacy_records WHERE collection = 'ledger.invoices' AND deleted_at IS NULL AND id = ANY($1)`, [ids]) : Promise.resolve([]);
  }
  batchJournals(batchId: string, em?: EntityManager, lock = false): Promise<J[]> {
    return this.m(em).query(`SELECT id, number, to_char(date, 'YYYY-MM-DD') AS date, description, status, total::text AS total, source_type, source_id FROM gl_journals WHERE batch_id = $1 ORDER BY date, id${lock ? ' FOR UPDATE' : ''}`, [batchId]);
  }
  async setBatchJournals(em: EntityManager, batchId: string, status: string): Promise<void> {
    await em.query(`UPDATE gl_journals SET status = $2, row_version = row_version + 1, updated_at = now() WHERE batch_id = $1 AND status <> 'posted'`, [batchId, status]);
  }
  async postJournal(em: EntityManager, id: string, number: string, by: string): Promise<void> {
    await em.query(`UPDATE gl_journals SET status = 'posted', number = $2, posted_by = $3, posted_at = now(), row_version = row_version + 1, updated_at = now() WHERE id = $1`, [id, number, by]);
  }
  async periodsCover(from: string, to: string, em?: EntityManager): Promise<J[]> {
    return this.m(em).query(`SELECT d::date::text AS d, (SELECT status FROM fiscal_periods p WHERE d::date BETWEEN p.start_date AND p.end_date) AS status FROM (SELECT DISTINCT date AS d FROM gl_journals WHERE date BETWEEN $1 AND $2) x`, [from, to]);
  }
  async journalDatesStatus(batchId: string, em?: EntityManager): Promise<{ date: string; status: string | null }[]> {
    return this.m(em).query(`SELECT DISTINCT to_char(j.date, 'YYYY-MM-DD') AS date, (SELECT p.status FROM fiscal_periods p WHERE j.date BETWEEN p.start_date AND p.end_date) AS status FROM gl_journals j WHERE j.batch_id = $1`, [batchId]);
  }
  users(em?: EntityManager): Promise<{ id: string; name: string }[]> { return this.m(em).query(`SELECT id, coalesce(nullif(name, ''), username) AS name FROM users`); }

  /** تاريخ الأرصدة الافتتاحية المرحّلة (لو فيه) — المستندات قبله مغطّاة بالافتتاحي */
  async openingDate(em?: EntityManager): Promise<string | null> { return (await this.m(em).query(`SELECT to_char(min(as_of), 'YYYY-MM-DD') AS d FROM gl_opening_sets WHERE status = 'posted'`))[0]?.d ?? null; }

  /** رصيد أول المدة للأشخاص من نفس القيد (المستحقات والمطابقة) */
  personOpening(em?: EntityManager): Promise<PersonOpening | null> { return loadPersonOpening(em ?? this.ds.manager); }

  // ---------- 10.5 الاستحقاق والمطابقة
  /** 11.8: بترتيب الإنشاء زي شاشة المستحقات (المكررة = التانية وبعدها بترتيب الإنشاء)، وبرا الـ transaction القراية المتزامنة بتشارك استعلام واحد */
  rows(collection: string, em?: EntityManager): Promise<{ id: string; data: J; rev: number }[]> {
    return sharedRows(this.ds, collection, em); // 12.5ب: الكاش برا الـ transaction وجوه الحفظ قبل الكتابة (common/coalesce.ts)
  }
  /** مستند الإعدادات (الصف نفسه — مفتاح مشاركة سياق المستحقات) */
  settingsDoc(em?: EntityManager): Promise<{ data: unknown; rev: number } | null> {
    return sharedDoc(this.ds, 'settings', em);
  }
  async settings(em?: EntityManager): Promise<J> { return ((await this.settingsDoc(em))?.data ?? {}) as J; }
  /** معرّفات المستندات اللي ليها قيد (شغّال / مرحّل) من نوع معيّن */
  async sourceIds(sourceType: string, postedOnly: boolean, em?: EntityManager): Promise<Set<string>> {
    const rows = await this.m(em).query(`SELECT source_id FROM gl_journals WHERE source_type = $1 AND ${postedOnly ? "status = 'posted'" : "status <> 'cancelled'"}`, [sourceType]);
    return new Set(rows.map((r: { source_id: string }) => r.source_id));
  }
  /** رصيد كل طرف (دائن − مدين) في حسابات معيّنة من القيود المرحّلة لحد تاريخ، والسطور اللي من غير طرف على نفس الحسابات */
  async partyBalances(accountIds: string[], asOf: string, em?: EntityManager): Promise<{ party_type: string | null; party_id: string | null; balance: string }[]> {
    if (!accountIds.length) return [];
    return this.m(em).query(`SELECT l.party_type, l.party_id, sum(l.credit - l.debit)::text AS balance FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id
      WHERE j.status = 'posted' AND j.date <= $2 AND l.account_id = ANY($1) GROUP BY l.party_type, l.party_id`, [accountIds, asOf]);
  }
  async addEvent(em: EntityManager, type: string, id: string, payload: J, by: string): Promise<void> {
    const [{ n }] = await em.query(`SELECT count(*)::int AS n FROM integration_events WHERE aggregate_type = 'gl-posting-batch' AND aggregate_id = $1`, [id]);
    await em.query(`INSERT INTO integration_events (event_type, aggregate_type, aggregate_id, idempotency_key, payload, created_by) VALUES ($1, 'gl-posting-batch', $2, $3, $4::jsonb, $5)
      ON CONFLICT (idempotency_key) DO NOTHING`, [type, id, `${type}:${id}:${n + 1}`, JSON.stringify(payload), by]);
  }
}
