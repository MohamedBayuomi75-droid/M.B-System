import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { sharedDoc, sharedRows } from '../common/coalesce';
import { loadPersonOpening, PersonOpening } from '../common/person-opening';
import { stands } from './cheque-sql';
import type { J } from './gl-rules';

export type Rec = { id: string; data: J; rev: number };
export interface Paid { id: string; party_id: string; code: string; date: string; project_id: string | null; amount: string }

/** الذمم (قراءة بس): المستندات المفتوحة من جداول كل قسم، وتحصيلاتها وسدادها */
@Injectable()
export class OpenItemsRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  rows(collection: string): Promise<Rec[]> { return sharedRows(this.ds, collection); }
  personOpening(): Promise<PersonOpening | null> { return loadPersonOpening(this.ds.manager); }
  settingsDoc(): Promise<{ data: unknown; rev: number } | null> { return sharedDoc(this.ds, 'settings'); }

  /** مستندات العملاء المفتوحة: مستخلصات (ناقص تحصيلها والفروق اللي اتقفلت معاه)، ومستخلصات توريد، وفواتير إيراد آجلة، وشيكات ارتدّت (تحصيلها اتحسب والمديونية رجعت) */
  receivables(asOf: string): Promise<J[]> {
    return this.ds.query(
      `SELECT * FROM (
        SELECT 'certificate' AS kind, c.id::text AS doc_id, c.code, c.customer_id AS party_id, c.project_id, to_char(c.cert_date, 'YYYY-MM-DD') AS date, NULL::text AS due_date,
          (c.payable - (SELECT coalesce(sum(x.amount + x.difference), 0) FROM client_collections x WHERE x.certificate_id = c.id AND x.status = 'مسجّل' AND x.collection_date <= $1::date))::text AS amount
        FROM client_certificates c WHERE c.status IN ('معتمد', 'محصّل جزئياً', 'محصّل') AND c.cert_date <= $1::date
        UNION ALL
        SELECT 'supply', e.id::text, e.code, e.customer_id, e.project_id, to_char(e.extract_date, 'YYYY-MM-DD'), NULL, e.revenue::text
        FROM supply_extracts e WHERE e.status = 'معتمد' AND e.extract_date <= $1::date
        UNION ALL
        SELECT 'revenue', i.id::text, i.code, i.customer_id, i.project_id, to_char(i.invoice_date, 'YYYY-MM-DD'), to_char(i.due_date, 'YYYY-MM-DD'),
          (i.amount - (SELECT coalesce(sum(x.amount + x.difference), 0) FROM client_collections x WHERE x.revenue_invoice_id = i.id AND x.status = 'مسجّل' AND x.collection_date <= $1::date))::text
        FROM revenue_invoices i WHERE i.status = 'معتمد' AND i.settlement = 'credit' AND i.invoice_date <= $1::date
        UNION ALL
        SELECT 'bounced', q.id::text, coalesce(nullif(q.source_code, ''), q.notice_code), q.party_id, k.project_id, to_char(q.settle_date, 'YYYY-MM-DD'), NULL, q.amount::text
        FROM cheque_settlements q LEFT JOIN client_collections k ON k.id::text = q.source_id
        WHERE q.source_type = 'client-collection' AND q.outcome = 'bounced' AND q.status = 'مسجّل' AND q.settle_date <= $1::date) r
      WHERE r.amount::numeric > 0`,
      [asOf],
    );
  }
  /** تحصيلات مش مربوطة بمستند، الأحدث الأول: دفعات مقدمة (2241) أو على الحساب (1221) */
  freeCollections(asOf: string): Promise<(Paid & { ahead: boolean })[]> {
    return this.ds.query(`SELECT id::text AS id, customer_id AS party_id, code, to_char(collection_date, 'YYYY-MM-DD') AS date, project_id, amount::text AS amount, method = 'دفعة مقدمة' AS ahead
      FROM client_collections WHERE status = 'مسجّل' AND certificate_id IS NULL AND revenue_invoice_id IS NULL AND collection_date <= $1::date ORDER BY collection_date DESC, code DESC`, [asOf]);
  }
  /** المحتجز عند العملاء لكل عقد: التراكمي في آخر مستخلص معتمد */
  clientRetention(asOf: string): Promise<J[]> {
    return this.ds.query(`SELECT * FROM (SELECT DISTINCT ON (contract_id) id::text AS doc_id, customer_id AS party_id, project_id, code, to_char(cert_date, 'YYYY-MM-DD') AS date, retention_amount::text AS amount
        FROM client_certificates WHERE status IN ('معتمد', 'محصّل جزئياً', 'محصّل') AND cert_date <= $1::date ORDER BY contract_id, cert_no DESC) x WHERE amount::numeric > 0`, [asOf]);
  }
  subCertificates(asOf: string): Promise<J[]> {
    return this.ds.query(`SELECT c.id::text AS doc_id, c.code, k.subcontractor_id::text AS party_id, k.project_id, to_char(c.cert_date, 'YYYY-MM-DD') AS date, c.payable::text AS payable, c.retention_amount::text AS retention
      FROM subcontractor_certificates c JOIN subcontractor_contracts k ON k.id = c.contract_id WHERE c.status = 'معتمد' AND c.cert_date <= $1::date`, [asOf]);
  }
  /** دفعات المستحق للمقاولين (من غير اللي شيكها ارتدّ لحد التاريخ)، الأحدث الأول */
  subPayments(asOf: string): Promise<Paid[]> {
    return this.ds.query(`SELECT p.id::text AS id, p.subcontractor_id::text AS party_id, p.code, to_char(p.pay_date, 'YYYY-MM-DD') AS date, p.project_id, p.amount::text AS amount
      FROM subcontractor_payments p WHERE p.kind = 'pay' AND p.status = 'سارية' AND p.pay_date <= $1::date AND ${stands('subcontractor-payment', 'p.id', '$1')} ORDER BY p.pay_date DESC, p.code DESC`, [asOf]);
  }
  /** مصروفات آجلة معتمدة ناقص دفعاتها (من غير اللي شيكها ارتدّ لحد التاريخ) */
  creditExpenses(asOf: string): Promise<J[]> {
    return this.ds.query(`SELECT * FROM (SELECT g.id::text AS doc_id, g.code, g.party_name, g.description, g.project_id, to_char(g.expense_date, 'YYYY-MM-DD') AS date, to_char(g.due_date, 'YYYY-MM-DD') AS due_date,
        (g.total - (SELECT coalesce(sum(p.amount), 0) FROM general_expense_payments p WHERE p.expense_id = g.id AND p.status = 'مسجّلة' AND p.pay_date <= $1::date AND ${stands('expense-payment', 'p.id', '$1')}))::text AS amount, g.row_version AS rev
      FROM general_expenses g WHERE g.status = 'معتمد' AND g.pay_method = 'credit' AND g.expense_date <= $1::date) x WHERE x.amount::numeric > 0`, [asOf]);
  }
}
