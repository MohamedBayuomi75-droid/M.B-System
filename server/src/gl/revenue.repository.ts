import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { J } from './gl-rules';

const posted = (type: string, id: string) =>
  `EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = '${type}' AND j.source_id = ${id}::text AND j.status = 'posted')`;

/** طبقة الوصول لصفحة الإيرادات (قراءة بس): مستندات الإيراد وتحصيلاتها، وأي إيراد مرحَّل من غير مستند */
@Injectable()
export class RevenueRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  rows(from: string | null, to: string | null, projectId: string | null, scope: string[] | null = null, ledger = true): Promise<J[]> {
    return this.ds.query(
      `WITH r AS (
        SELECT c.cert_date AS d, '411' AS family, c.code, 'مستخلص رقم ' || c.cert_no AS title, c.project_id, c.customer_id,
          c.payable AS due,
          (SELECT coalesce(sum(x.amount + x.difference), 0) FROM client_collections x WHERE x.certificate_id = c.id AND x.status = 'مسجّل') AS collected,
          ${posted('client-certificate', 'c.id')} AS posted
        FROM client_certificates c WHERE c.status IN ('معتمد', 'محصّل جزئياً', 'محصّل')
        UNION ALL
        SELECT e.extract_date, '413', e.code, 'مستخلص توريد', e.project_id, e.customer_id, e.revenue, NULL::numeric, ${posted('supply-extract', 'e.id')}
        FROM supply_extracts e WHERE e.status = 'معتمد'
        UNION ALL
        SELECT i.invoice_date, substring(a.code, 1, 3), i.code, i.description, i.project_id, i.customer_id, i.amount,
          CASE WHEN i.settlement = 'cash' THEN i.amount ELSE (SELECT coalesce(sum(x.amount + x.difference), 0) FROM client_collections x WHERE x.revenue_invoice_id = i.id AND x.status = 'مسجّل') END,
          ${posted('revenue-invoice', 'i.id')}
        FROM revenue_invoices i JOIN gl_accounts a ON a.id = i.account_id WHERE i.status = 'معتمد'
        UNION ALL
        SELECT x.collection_date, '', x.code, 'تحصيل من غير مستخلص', x.project_id, x.customer_id, 0, x.amount, ${posted('client-collection', 'x.id')}
        FROM client_collections x WHERE x.certificate_id IS NULL AND x.revenue_invoice_id IS NULL AND x.status = 'مسجّل'
        UNION ALL
        SELECT j.date, CASE WHEN substring(a.code, 1, 3) IN ('411', '412', '413', '414') THEN substring(a.code, 1, 3) ELSE '421' END,
          j.number, a.name, cc.project_id, NULL, l.credit - l.debit, NULL::numeric, true
        FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id JOIN gl_accounts a ON a.id = l.account_id
        LEFT JOIN cost_centers cc ON cc.id = l.cost_center_id
        WHERE $5::boolean AND j.status = 'posted' AND a.code ~ '^4[0-9]{3}'
          AND coalesce(j.source_type, '') NOT IN ('client-certificate', 'supply-extract', 'revenue-invoice', 'year-closing')
          AND NOT EXISTS (SELECT 1 FROM gl_journals o WHERE o.id = j.reversal_of AND o.source_type IN ('client-certificate', 'supply-extract', 'revenue-invoice', 'year-closing'))
      )
      SELECT to_char(r.d, 'YYYY-MM-DD') AS date, r.family, r.code, r.title, p.data->>'name' AS project, cu.data->>'name' AS customer,
        r.due::numeric(20,6)::text AS due, r.collected::numeric(20,6)::text AS collected, r.posted
      FROM r LEFT JOIN legacy_records p ON p.collection = 'projects' AND p.id = r.project_id AND p.deleted_at IS NULL
      LEFT JOIN legacy_records cu ON cu.collection = 'clients.customers' AND cu.id = r.customer_id AND cu.deleted_at IS NULL
      WHERE ($1::date IS NULL OR r.d >= $1::date) AND ($2::date IS NULL OR r.d <= $2::date) AND ($3::text IS NULL OR r.project_id = $3) AND ($4::text[] IS NULL OR r.project_id = ANY($4))
      ORDER BY r.d DESC, r.code DESC`,
      [from, to, projectId, scope, ledger],
    );
  }
  /** أوامر التغيير المعتمدة (عرض بس — بتتعدّل من عقود العملاء) */
  changeOrders(from: string | null, to: string | null, projectId: string | null, scope: string[] | null = null): Promise<J[]> {
    return this.ds.query(`SELECT to_char(o.order_date, 'YYYY-MM-DD') AS date, o.code, o.title, o.amount::text AS amount, c.code AS contract, p.data->>'name' AS project, cu.data->>'name' AS customer
      FROM client_change_orders o JOIN client_contracts c ON c.id = o.contract_id
      LEFT JOIN legacy_records p ON p.collection = 'projects' AND p.id = c.project_id LEFT JOIN legacy_records cu ON cu.collection = 'clients.customers' AND cu.id = c.customer_id
      WHERE o.status = 'معتمد' AND ($1::date IS NULL OR o.order_date >= $1::date) AND ($2::date IS NULL OR o.order_date <= $2::date) AND ($3::text IS NULL OR c.project_id = $3) AND ($4::text[] IS NULL OR c.project_id = ANY($4))
      ORDER BY o.order_date DESC, o.code DESC`, [from, to, projectId, scope]);
  }
  projects(): Promise<J[]> {
    return this.ds.query(`SELECT id, coalesce(data->>'name', '') AS name FROM legacy_records WHERE collection = 'projects' AND deleted_at IS NULL ORDER BY 2`);
  }
}
