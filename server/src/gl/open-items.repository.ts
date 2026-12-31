import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { sharedDoc, sharedRows } from '../common/coalesce';
import { loadPersonOpening, PersonOpening } from '../common/person-opening';
import { stands } from './cheque-sql';
import type { J } from './gl-rules';

export type Rec = { id: string; data: J; rev: number };

/** الذمم (قراءة بس): المستندات المفتوحة من جداول كل قسم، وتحصيلاتها وسدادها */
@Injectable()
export class OpenItemsRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  rows(collection: string): Promise<Rec[]> { return this.ds.query(`SELECT id, data, rev FROM legacy_records WHERE collection = $1 AND deleted_at IS NULL ORDER BY created_at, id`, [collection]); }
  personOpening(): Promise<PersonOpening | null> { return loadPersonOpening(this.ds.manager); }
  settingsDoc(): Promise<{ data: unknown; rev: number } | null> { return sharedDoc(this.ds, 'settings'); }

  /** مستندات العملاء المفتوحة: مستخلصات (ناقص تحصيلها والفروق اللي اتقفلت معاه)، ومستخلصات توريد، وفواتير إيراد آجلة، وشيكات ارتدّت (تحصيلها اتحسب والمديونية رجعت) */
  receivables(asOf: string): Promise<J[]> {
    return this.ds.query(
      `SELECT * FROM (
        SELECT 'certificate' AS kind, c.id::text AS doc_id, c.code, c.customer_id AS party_id, c.project_id, to_char(c.cert_date, 'YYYY-MM-DD') AS date, NULL::text AS due_date,
          (c.payable - (SELECT coalesce(sum(x.amount + x.difference), 0) FROM client_collections x WHERE x.certificate_id = c.id AND x.status = 'مسجّل'))::text AS amount
        FROM client_certificates c WHERE c.status IN ('معتمد', 'محصّل جزئياً', 'محصّل') AND c.cert_date <= $1::date
        UNION ALL
        SELECT 'supply', e.id::text, e.code, e.customer_id, e.project_id, to_char(e.extract_date, 'YYYY-MM-DD'), NULL, e.revenue::text
        FROM supply_extracts e WHERE e.status = 'معتمد' AND e.extract_date <= $1::date
        UNION ALL
        SELECT 'revenue', i.id::text, i.code, i.customer_id, i.project_id, to_char(i.invoice_date, 'YYYY-MM-DD'), to_char(i.due_date, 'YYYY-MM-DD'),
          (i.amount - (SELECT coalesce(sum(x.amount + x.difference), 0) FROM client_collections x WHERE x.revenue_invoice_id = i.id AND x.status = 'مسجّل'))::text
        FROM revenue_invoices i WHERE i.status = 'معتمد' AND i.settlement = 'credit' AND i.invoice_date <= $1::date
        UNION ALL
        SELECT 'bounced', q.id::text, coalesce(nullif(q.source_code, ''), q.notice_code), q.party_id, k.project_id, to_char(q.settle_date, 'YYYY-MM-DD'), NULL, q.amount::text
        FROM cheque_settlements q LEFT JOIN client_collections k ON k.id::text = q.source_id
        WHERE q.source_type = 'client-collection' AND q.outcome = 'bounced' AND q.status = 'مسجّل' AND q.settle_date <= $1::date) r
      WHERE r.amount::numeric > 0`,
      [asOf],
    );
  }
  /** تحصيلات مش مربوطة بمستند (دفعات على الحساب) */
  freeCollections(asOf: string): Promise<{ party_id: string; amount: string }[]> {
    return this.ds.query(`SELECT customer_id AS party_id, sum(amount)::text AS amount FROM client_collections WHERE status = 'مسجّل' AND certificate_id IS NULL AND revenue_invoice_id IS NULL AND collection_date <= $1::date GROUP BY 1`, [asOf]);
  }
  /** المحتجز عند العملاء: آخر مستخلص معتمد لكل عقد */
  clientRetention(asOf: string): Promise<J[]> {
    return this.ds.query(`SELECT customer_id AS party_id, project_id, sum(retention_amount)::text AS amount FROM (
        SELECT DISTINCT ON (contract_id) customer_id, project_id, retention_amount FROM client_certificates WHERE status IN ('معتمد', 'محصّل جزئياً', 'محصّل') AND cert_date <= $1::date ORDER BY contract_id, cert_no DESC) x
      GROUP BY 1, 2 HAVING sum(retention_amount) > 0`, [asOf]);
  }
  subCertificates(asOf: string): Promise<J[]> {
    return this.ds.query(`SELECT c.id::text AS doc_id, c.code, k.subcontractor_id::text AS party_id, k.project_id, to_char(c.cert_date, 'YYYY-MM-DD') AS date, c.payable::text AS payable, c.retention_amount::text AS retention
      FROM subcontractor_certificates c JOIN subcontractor_contracts k ON k.id = c.contract_id WHERE c.status = 'معتمد' AND c.cert_date <= $1::date`, [asOf]);
  }
  /** المدفوع (من غير اللي شيكه ارتدّ لحد التاريخ) والخامات المصروفة لكل مقاول */
  subSettled(asOf: string): Promise<{ party_id: string; paid: string; returned: string }[]> {
    return this.ds.query(`SELECT party_id, sum(paid)::text AS paid, sum(returned)::text AS returned FROM (
        SELECT p.subcontractor_id::text AS party_id, CASE WHEN p.kind = 'pay' THEN p.amount ELSE 0 END AS paid, CASE WHEN p.kind = 'retention' THEN p.amount ELSE 0 END AS returned
          FROM subcontractor_payments p WHERE p.status = 'سارية' AND p.pay_date <= $1::date AND ${stands('subcontractor-payment', 'p.id', '$1')}
        UNION ALL
        SELECT m.data->>'subcontractorId', round((m.data->>'qty')::numeric * coalesce((m.data->>'unitCost')::numeric, 0), 6), 0
          FROM legacy_records m WHERE m.collection = 'warehouses.movements' AND m.deleted_at IS NULL AND m.data->>'type' = 'out' AND m.data->>'subcontractorId' IS NOT NULL AND coalesce(m.data->>'date', '') <= $2) x
      GROUP BY 1`, [asOf, asOf]);
  }
  subcontractors(): Promise<{ id: string; name: string }[]> { return this.ds.query(`SELECT id::text AS id, name FROM subcontractors`); }
  /** مصروفات آجلة معتمدة ناقص دفعاتها (من غير اللي شيكها ارتدّ لحد التاريخ) */
  creditExpenses(asOf: string): Promise<J[]> {
    return this.ds.query(`SELECT * FROM (SELECT g.id::text AS doc_id, g.code, g.party_name, g.description, g.project_id, to_char(g.expense_date, 'YYYY-MM-DD') AS date, to_char(g.due_date, 'YYYY-MM-DD') AS due_date,
        (g.total - (SELECT coalesce(sum(p.amount), 0) FROM general_expense_payments p WHERE p.expense_id = g.id AND p.status = 'مسجّلة' AND p.pay_date <= $1::date AND ${stands('expense-payment', 'p.id', '$1')}))::text AS amount, g.row_version AS rev
      FROM general_expenses g WHERE g.status = 'معتمد' AND g.pay_method = 'credit' AND g.expense_date <= $1::date) x WHERE x.amount::numeric > 0`, [asOf]);
  }
}
