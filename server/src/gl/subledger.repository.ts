import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { MANUAL_ENTRY, OPENING_ENTRY } from '../common/opening-entries';

/** أثر المستندات على حساب مراقبة لطرف: الإجمالي، واللي قبل تاريخ الافتتاحي، واللي لسه مش في الدفتر */
export interface EffectRow { party_id: string; key: string; docs: string; before_opening: string; unposted: string }
export type SubledgerType = 'customer' | 'subcontractor';

/**
 * كل مستند ومبلغه على حساب المراقبة (العميل موجب = لينا، والمقاول موجب = علينا). `live`: ساري، وغيره ملغي — والملغي بيفرق بس لو قيده لسه ماتعكسش.
 * نفس مبالغ قوالب الترحيل (posting-templates): الدفعة المقدمة والمحتجز على حساباتهم، والشيك المرتد بيرجّع المديونية.
 */
const DOCS: Record<SubledgerType, string> = {
  customer: `
    SELECT 'client-certificate' AS t, c.id::text AS id, c.customer_id AS party, to_char(c.cert_date, 'YYYY-MM-DD') AS dt, c.status <> 'ملغي' AS live, x.key, x.amt
      FROM client_certificates c LEFT JOIN client_certificates p ON p.id = c.prev_cert_id
      CROSS JOIN LATERAL (VALUES ('ar.control', c.payable), ('ar.retention', c.retention_amount - coalesce(p.retention_amount, 0)), ('ar.advances', c.advance_deduct - coalesce(p.advance_deduct, 0))) x(key, amt)
      WHERE c.status IN ('معتمد', 'محصّل جزئياً', 'محصّل', 'ملغي')
    UNION ALL SELECT 'supply-extract', e.id::text, e.customer_id, to_char(e.extract_date, 'YYYY-MM-DD'), e.status = 'معتمد', 'ar.control', e.revenue FROM supply_extracts e WHERE e.status IN ('معتمد', 'ملغي')
    UNION ALL SELECT 'revenue-invoice', i.id::text, i.customer_id, to_char(i.invoice_date, 'YYYY-MM-DD'), i.status = 'معتمد', 'ar.control', i.amount FROM revenue_invoices i WHERE i.settlement = 'credit' AND i.status IN ('معتمد', 'ملغي')
    UNION ALL SELECT 'client-collection', c.id::text, c.customer_id, to_char(c.collection_date, 'YYYY-MM-DD'), c.status = 'مسجّل', CASE WHEN c.method = 'دفعة مقدمة' THEN 'ar.advances' ELSE 'ar.control' END, -(c.amount + c.difference) FROM client_collections c
    UNION ALL SELECT 'cheque-settlement', q.id::text, q.party_id, to_char(q.settle_date, 'YYYY-MM-DD'), q.status = 'مسجّل', 'ar.control', q.amount FROM cheque_settlements q WHERE q.source_type = 'client-collection' AND q.outcome = 'bounced'`,
  subcontractor: `
    SELECT 'subcontractor-certificate' AS t, c.id::text AS id, c.subcontractor_id::text AS party, to_char(c.cert_date, 'YYYY-MM-DD') AS dt, c.status = 'معتمد' AS live, x.key, x.amt
      FROM subcontractor_certificates c CROSS JOIN LATERAL (VALUES ('ap.subcontractors', c.payable), ('ap.retention', c.retention_amount)) x(key, amt) WHERE c.status IN ('معتمد', 'ملغي')
    UNION ALL SELECT 'subcontractor-payment', p.id::text, p.subcontractor_id::text, to_char(p.pay_date, 'YYYY-MM-DD'), p.status = 'سارية', CASE WHEN p.kind = 'retention' THEN 'ap.retention' ELSE 'ap.subcontractors' END, CASE WHEN p.kind = 'refund' THEN p.amount ELSE -p.amount END FROM subcontractor_payments p
    UNION ALL SELECT 'stock-issue', m.id, m.data->>'subcontractorId', coalesce(m.data->>'date', ''), m.deleted_at IS NULL, 'ap.subcontractors', -round((m.data->>'qty')::numeric * coalesce(nullif(m.data->>'unitCost', '')::numeric, 0), 6)
      FROM legacy_records m WHERE m.collection = 'warehouses.movements' AND m.data->>'type' = 'out' AND m.data->>'subcontractorId' IS NOT NULL
    UNION ALL SELECT 'cheque-settlement', q.id::text, q.party_id, to_char(q.settle_date, 'YYYY-MM-DD'), q.status = 'مسجّل',
      CASE WHEN (SELECT p.kind FROM subcontractor_payments p WHERE p.id::text = q.source_id) = 'retention' THEN 'ap.retention' ELSE 'ap.subcontractors' END, q.amount
      FROM cheque_settlements q WHERE q.source_type = 'subcontractor-payment' AND q.outcome = 'bounced'`,
};

/** أرصدة العملاء ومقاولي الباطن من مستنداتهم (قراءة بس) — للافتتاحي والذمم والمطابقة */
@Injectable()
export class SubledgerRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  /** `openingFrom`: تاريخ الافتتاحي المرحَّل — المستندات اللي قبله مغطّاة بيه فمش «مش مترحّلة» */
  effects(type: SubledgerType, asOf: string, openingFrom: string | null, em?: EntityManager): Promise<EffectRow[]> {
    return (em ?? this.ds).query(`WITH d AS (${DOCS[type]}), f AS (
        SELECT d.*, j.id AS jid, CASE WHEN d.live OR j.id IS NULL THEN false ELSE EXISTS (SELECT 1 FROM gl_journals v WHERE v.status = 'posted' AND v.date <= ($1::text)::date
            AND (v.reversal_of = j.id OR (v.source_type = d.t || '-reversal' AND v.source_id = d.id))) END AS reversed
        FROM d LEFT JOIN gl_journals j ON j.source_type = d.t AND j.source_id = d.id AND j.status = 'posted' AND j.date <= ($1::text)::date
        WHERE d.dt <= $1::text AND d.amt <> 0 AND d.party IS NOT NULL)
      SELECT party AS party_id, key, coalesce(sum(amt) FILTER (WHERE live), 0)::text AS docs, coalesce(sum(amt) FILTER (WHERE live AND dt < $2::text), 0)::text AS before_opening,
        (coalesce(sum(amt) FILTER (WHERE live AND jid IS NULL AND ($2::text IS NULL OR dt >= $2::text)), 0) - coalesce(sum(amt) FILTER (WHERE NOT live AND jid IS NOT NULL AND NOT reversed), 0))::text AS unposted
      FROM f GROUP BY 1, 2`, [asOf, openingFrom]);
  }
  /** رصيد كل طرف في القيد الافتتاحي المرحَّل (مدين − دائن) بحساب المراقبة */
  openings(type: SubledgerType | 'supplier', asOf: string, em?: EntityManager): Promise<{ party_id: string; key: string; balance: string }[]> {
    return (em ?? this.ds).query(`SELECT l.party_id, a.system_key AS key, sum(l.debit - l.credit)::text AS balance FROM gl_journals j JOIN gl_journal_lines l ON l.journal_id = j.id JOIN gl_accounts a ON a.id = l.account_id
      WHERE ${OPENING_ENTRY} AND j.status = 'posted' AND j.date <= $2::date AND l.party_type = $1 AND a.system_key IS NOT NULL GROUP BY 1, 2`, [type, asOf]);
  }
  /** رصيد حساب من غير طرف في القيد الافتتاحي المرحَّل (مدين − دائن) */
  async openingOf(accountId: string, asOf: string): Promise<string> {
    const [r] = await this.ds.query(`SELECT coalesce(sum(l.debit - l.credit), 0)::text AS balance FROM gl_journals j JOIN gl_journal_lines l ON l.journal_id = j.id
      WHERE ${OPENING_ENTRY} AND j.status = 'posted' AND j.date <= $2::date AND l.account_id = $1`, [accountId, asOf]);
    return r.balance;
  }
  manual(accountIds: string[], asOf: string): Promise<{ party_type: string; party_id: string; balance: string }[]> {
    return this.ds.query(`SELECT l.party_type, l.party_id, sum(l.credit - l.debit)::text AS balance FROM gl_journals j JOIN gl_journal_lines l ON l.journal_id = j.id
      WHERE ${MANUAL_ENTRY} AND j.status = 'posted' AND j.date <= $2::date AND l.party_id IS NOT NULL AND l.account_id = ANY($1) GROUP BY 1, 2`, [accountIds, asOf]);
  }
  /**
   * رصيد كل مقاول في الأستاذ (دائن − مدين). القيود اللي اترحّلت قبل ما المقاول يبقى طرف على السطور بيتعرف مقاولها من المستند الأصلي (القيد المرحَّل ما بيتعدّلش).
   */
  subcontractorLedger(accountIds: string[], asOf: string): Promise<{ party_id: string | null; balance: string }[]> {
    if (!accountIds.length) return Promise.resolve([]);
    return this.ds.query(`SELECT x.party_id, sum(x.amt)::text AS balance FROM (
        SELECT l.credit - l.debit AS amt, coalesce(l.party_id, CASE
            WHEN j.source_type LIKE 'subcontractor-certificate%' THEN (SELECT c.subcontractor_id::text FROM subcontractor_certificates c WHERE c.id::text = j.source_id)
            WHEN j.source_type LIKE 'subcontractor-payment%' THEN (SELECT p.subcontractor_id::text FROM subcontractor_payments p WHERE p.id::text = j.source_id)
            WHEN j.source_type LIKE 'cheque-settlement%' THEN (SELECT q.party_id FROM cheque_settlements q WHERE q.id::text = j.source_id)
            WHEN j.source_type LIKE 'stock-issue%' THEN (SELECT m.data->>'subcontractorId' FROM legacy_records m WHERE m.collection = 'warehouses.movements' AND m.id = j.source_id) END) AS party_id
        FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id WHERE j.status = 'posted' AND j.date <= $2::date AND l.account_id = ANY($1)) x GROUP BY 1`, [accountIds, asOf]);
  }
  /** تكلفة الخامات اللي خرجت بمستخلص توريد أو فاتورة بيع معتمدة في الفترة (قيدها مع المستند مش مع حركة الصرف) */
  async soldCost(from: string, to: string): Promise<string> {
    const [r] = await this.ds.query(`SELECT ((SELECT coalesce(sum(cost), 0) FROM supply_extracts WHERE status = 'معتمد' AND extract_date BETWEEN $1::date AND $2::date)
      + (SELECT coalesce(sum(cost), 0) FROM revenue_invoices WHERE status = 'معتمد' AND movement_id IS NOT NULL AND invoice_date BETWEEN $1::date AND $2::date))::text AS v`, [from, to]);
    return r.v;
  }
}
