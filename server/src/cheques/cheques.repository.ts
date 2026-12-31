import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

export type Tx = EntityManager;
export interface ChequeSource {
  sourceType: string; sourceId: string; code: string; date: string; amount: string; partyType: string; partyId: string; partyName: string; payKind: string; treasuryId: string; ref?: string; depositDate?: string | null; depositTreasuryId?: string | null; bank?: string; due?: string;
}
export interface SettlementRow {
  id: string; notice_id: string; notice_code: string; direction: string; outcome: string; source_type: string; source_id: string; source_code: string | null; party_type: string | null; party_id: string | null;
  party_name: string | null; amount: string; settle_date: string; treasury_id: string | null; notes: string | null; status: string; cancel_reason: string | null; rev: number; created_by: string; created_at: string;
}
const LIVE = `NOT EXISTS (SELECT 1 FROM cheque_settlements s WHERE s.source_type = $T AND s.source_id = $ID AND s.status = 'مسجّل')`;
const live = (t: string, id: string) => LIVE.replace('$T', t).replace('$ID', id);

export interface TransferRow { direction: 'in' | 'out'; sourceType: string; sourceId: string; code: string; date: string; amount: string; ref: string; partyType: string; partyName: string; bankName: string }
/** الشيكات تحت التحصيل/الصرف + دفتر الإشعارات — SQL بس */
@Injectable()
export class ChequesRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private m(em?: Tx) { return em ?? this.ds.manager; }

  /** شيكات واردة من تحصيلات العملاء (طريقة «شيك») وملهاش إشعار شغّال */
  incoming(em?: Tx): Promise<ChequeSource[]> {
    return this.m(em).query(`SELECT to_char(d.deposit_date, 'YYYY-MM-DD') AS "depositDate", d.treasury_id AS "depositTreasuryId", 'client-collection' AS "sourceType", c.id::text AS "sourceId", c.code, to_char(c.collection_date, 'YYYY-MM-DD') AS date, c.amount::text AS amount, coalesce(c.ref_no, '') AS ref, coalesce(c.cheque_bank, '') AS bank, coalesce(c.cheque_due::text, '') AS due,
        'customer' AS "partyType", c.customer_id AS "partyId", coalesce(nullif((SELECT l.data->>'name' FROM legacy_records l WHERE l.collection = 'clients.customers' AND l.id = c.customer_id AND l.deleted_at IS NULL LIMIT 1), ''), nullif(cu.name, ''), c.customer_id) AS "partyName", '' AS "payKind", '' AS "treasuryId"
      FROM client_collections c LEFT JOIN customers cu ON cu.id = c.customer_id
        LEFT JOIN cheque_deposits d ON d.source_type = 'client-collection' AND d.source_id = c.id::text AND d.status = 'مسجّل'
      WHERE c.method = 'شيك' AND c.status = 'مسجّل' AND ${live("'client-collection'", 'c.id::text')} ORDER BY c.collection_date, c.code`);
  }
  /** شيكات صادرة لأي طرف (مورد، مقاول باطن، شخص أو معدة، مورد أصل، مصروف آجل) وملهاش إشعار شغّال */
  outgoing(em?: Tx): Promise<ChequeSource[]> {
    return this.m(em).query(`
      SELECT 'supplier-payment' AS "sourceType", r.id AS "sourceId", coalesce(nullif(r.data->>'internalNo', ''), '#' || coalesce(r.data->>'paymentNo', '')) AS code, r.data->>'date' AS date,
        amt AS amount, coalesce(r.data->>'transferRef', '') AS ref, coalesce(r.data->>'chequeBank', '') AS bank, coalesce(r.data->>'chequeDue', '') AS due, 'supplier' AS "partyType", coalesce(r.data->>'supplierId', '') AS "partyId",
        coalesce((SELECT s.data->>'name' FROM legacy_records s WHERE s.collection = 'ledger.suppliers' AND s.id = r.data->>'supplierId' LIMIT 1), '') AS "partyName", '' AS "payKind", coalesce(r.data->>'treasuryId', '') AS "treasuryId"
      FROM (SELECT *, (data->>'amount')::numeric::text AS amt FROM legacy_records WHERE collection = 'ledger.payments' AND deleted_at IS NULL) r
      WHERE r.data->>'method' = 'شيك' AND r.data->>'direction' = 'pay' AND coalesce(r.data->>'cancelled', 'false') <> 'true' AND ${live("'supplier-payment'", 'r.id')}
      UNION ALL
      SELECT 'subcontractor-payment', p.id::text, p.code, to_char(p.pay_date, 'YYYY-MM-DD'), p.amount::text, coalesce(p.transfer_ref, ''), coalesce(p.cheque_bank, ''), coalesce(p.cheque_due::text, ''), 'subcontractor', p.subcontractor_id::text, s.name, p.kind, coalesce(p.treasury_id, '')
      FROM subcontractor_payments p JOIN subcontractors s ON s.id = p.subcontractor_id
      WHERE p.method = 'شيك' AND p.status = 'سارية' AND ${live("'subcontractor-payment'", 'p.id::text')}
      UNION ALL
      SELECT 'worker-payment', w.id, '#' || w.no, w.date, w.amt, w.no, w.bank, w.due, w.kind, w.pid,
        coalesce((SELECT coalesce(nullif(x.data->>'name', ''), nullif(x.data->>'typeLabel', ''), x.data->>'code') FROM legacy_records x WHERE x.id = w.pid
          AND x.collection = CASE w.kind WHEN 'employee' THEN 'employees' WHEN 'supervisor' THEN 'supervisors' WHEN 'driver' THEN 'drivers' WHEN 'equipment' THEN 'equipment' ELSE 'workers' END LIMIT 1), ''), '', w.treasury
      FROM (SELECT id, coalesce(data->>'transferRef', '') AS no, data->>'date' AS date, (data->>'amount')::numeric::text AS amt, coalesce(data->>'chequeBank', '') AS bank, coalesce(data->>'chequeDue', '') AS due,
          coalesce(nullif(data->>'personType', ''), 'worker') AS kind, coalesce(nullif(data->>'personId', ''), data->>'workerId', '') AS pid, coalesce(data->>'treasuryId', '') AS treasury
        FROM legacy_records WHERE collection = 'workerPayments' AND deleted_at IS NULL AND data->>'type' = 'pay' AND data->>'method' = 'شيك') w
      WHERE ${live("'worker-payment'", 'w.id')}
      UNION ALL
      SELECT 'asset-payment', p.id::text, p.code, to_char(p.pay_date, 'YYYY-MM-DD'), p.amount::text, coalesce(p.reference, ''), coalesce(p.cheque_bank, ''), coalesce(p.cheque_due::text, ''), 'supplier', p.supplier_id,
        coalesce((SELECT s.data->>'name' FROM legacy_records s WHERE s.collection = 'ledger.suppliers' AND s.id = p.supplier_id LIMIT 1), ''), '', coalesce(p.treasury_id, '')
      FROM asset_payments p WHERE p.method = 'شيك' AND p.status = 'معتمد' AND ${live("'asset-payment'", 'p.id::text')}
      UNION ALL
      SELECT 'expense-payment', p.id::text, p.code, to_char(p.pay_date, 'YYYY-MM-DD'), p.amount::text, coalesce(p.reference, ''), coalesce(p.cheque_bank, ''), coalesce(p.cheque_due::text, ''), '', '',
        coalesce(nullif(g.party_name, ''), g.description), '', coalesce((SELECT t.id FROM treasuries t WHERE t.account_id = coalesce(p.pay_account_id, (SELECT k.id FROM gl_accounts k WHERE k.system_key = 'bank.current'))), '')
      FROM general_expense_payments p JOIN general_expenses g ON g.id = p.expense_id WHERE p.method = 'شيك' AND p.status = 'مسجّلة' AND ${live("'expense-payment'", 'p.id::text')}
      ORDER BY date, code`);
  }
  /** التحويلات البنكية: تحصيلات العملاء ودفعات الموردين ومقاولي الباطن بطريقة «تحويل بنكي» (من غير الملغي) */
  transfers(em?: Tx): Promise<TransferRow[]> {
    return this.m(em).query(`
      SELECT 'in' AS direction, 'client-collection' AS "sourceType", c.id::text AS "sourceId", c.code, to_char(c.collection_date, 'YYYY-MM-DD') AS date, c.amount::text AS amount, coalesce(c.ref_no, '') AS ref,
        'customer' AS "partyType", coalesce(nullif((SELECT l.data->>'name' FROM legacy_records l WHERE l.collection = 'clients.customers' AND l.id = c.customer_id AND l.deleted_at IS NULL LIMIT 1), ''), cu.name, '') AS "partyName", coalesce((SELECT t.name FROM treasuries t WHERE t.id = c.treasury_id), '') AS "bankName"
      FROM client_collections c LEFT JOIN customers cu ON cu.id = c.customer_id
      WHERE c.method = 'تحويل بنكي' AND c.status = 'مسجّل'
      UNION ALL
      SELECT CASE WHEN r.data->>'direction' = 'collect' THEN 'in' ELSE 'out' END, 'supplier-payment', r.id, coalesce(nullif(r.data->>'internalNo', ''), '#' || coalesce(r.data->>'paymentNo', '')), r.data->>'date',
        (r.data->>'amount')::numeric::text, coalesce(r.data->>'transferRef', ''), 'supplier',
        coalesce((SELECT s.data->>'name' FROM legacy_records s WHERE s.collection = 'ledger.suppliers' AND s.id = r.data->>'supplierId' LIMIT 1), ''), coalesce((SELECT t.name FROM treasuries t WHERE t.id = r.data->>'treasuryId'), '')
      FROM legacy_records r WHERE r.collection = 'ledger.payments' AND r.deleted_at IS NULL AND r.data->>'method' = 'تحويل بنكي' AND coalesce(r.data->>'cancelled', 'false') <> 'true'
      UNION ALL
      SELECT 'out', 'subcontractor-payment', p.id::text, p.code, to_char(p.pay_date, 'YYYY-MM-DD'), p.amount::text, coalesce(p.transfer_ref, ''), 'subcontractor', s.name, coalesce((SELECT t.name FROM treasuries t WHERE t.id = p.treasury_id), '')
      FROM subcontractor_payments p JOIN subcontractors s ON s.id = p.subcontractor_id
      WHERE p.method = 'تحويل بنكي' AND p.status = 'سارية'
      ORDER BY date DESC, code DESC`);
  }
  async deposit(em: Tx, r: { source_id: string; treasury_id: string; deposit_date: string; created_by: string }): Promise<void> {
    await em.query(`INSERT INTO cheque_deposits (source_type, source_id, treasury_id, deposit_date, created_by) VALUES ('client-collection', $1, $2, $3, $4)`, [r.source_id, r.treasury_id, r.deposit_date, r.created_by]);
  }
  async cancelDeposit(em: Tx, sourceId: string): Promise<boolean> {
    const r = await em.query(`UPDATE cheque_deposits SET status = 'ملغي', updated_at = now() WHERE source_type = 'client-collection' AND source_id = $1 AND status = 'مسجّل' RETURNING id`, [sourceId]);
    return (Array.isArray(r[0]) ? r[0] : r).length > 0;
  }
  async treasuryKind(id: string, em?: Tx): Promise<string | null> { return (await this.m(em).query(`SELECT kind FROM treasuries WHERE id = $1 AND active`, [id]))[0]?.kind ?? null; }
  /** مصدر واحد (للتحقق وقت الإشعار) — بيرجع فقط لو شيك سارٍ */
  async source(type: string, id: string, em?: Tx): Promise<ChequeSource | null> {
    const all = type === 'client-collection' ? await this.incoming(em) : await this.outgoing(em);
    return all.find((x) => x.sourceType === type && x.sourceId === id) ?? null;
  }
  /** نسخة سند الصرف المحفوظ كسجل (مورد أو شخص) — تاريخ الارتداد بيتكتب عليه */
  async recordRev(em: Tx, collection: string, id: string): Promise<number> { return (await em.query(`SELECT rev FROM legacy_records WHERE collection = $1 AND id = $2`, [collection, id]))[0]?.rev ?? 0; }
  /** أقل إصدار قالب اترحّل بيه قيد الدفعة (لو اترحّلت) — الدفعات المرحّلة قبل نظام الشيكات خرجت من البنك وقت الإصدار */
  async postedVersion(type: string, id: string, em?: Tx): Promise<number | null> {
    const r = await this.m(em).query(`SELECT min(coalesce(j.template_version, b.template_version))::int AS v FROM gl_journals j LEFT JOIN gl_posting_batches b ON b.id = j.batch_id WHERE j.source_type = $1 AND j.source_id = $2 AND j.status = 'posted'`, [type, id]);
    return r[0]?.v ?? null;
  }
  list(em?: Tx): Promise<SettlementRow[]> {
    return this.m(em).query(`SELECT *, settle_date::text AS settle_date, created_at::text AS created_at FROM cheque_settlements ORDER BY cheque_settlements.created_at DESC, notice_code DESC, id`);
  }
  byNotice(noticeId: string, em?: Tx, lock = false): Promise<SettlementRow[]> {
    return this.m(em).query(`SELECT *, settle_date::text AS settle_date, created_at::text AS created_at FROM cheque_settlements WHERE notice_id::text = $1 ORDER BY id ${lock ? 'FOR UPDATE' : ''}`, [noticeId]);
  }
  async newId(em: Tx): Promise<string> { return (await em.query(`SELECT gen_random_uuid()::text AS id`))[0].id; }
  async insert(em: Tx, r: Record<string, unknown>): Promise<void> {
    const keys = Object.keys(r);
    await em.query(`INSERT INTO cheque_settlements (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`, keys.map((k) => r[k]));
  }
  async cancelNotice(em: Tx, noticeId: string, reason: string): Promise<void> {
    await em.query(`UPDATE cheque_settlements SET status = 'ملغي', cancel_reason = $2, rev = rev + 1, updated_at = now() WHERE notice_id::text = $1`, [noticeId, reason]);
  }
}
