import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { ProjRaw } from './accounts-reports-rules';

/** قراءة بس: تجميع جهة العملاء لكل مشروع — SQL هنا */
@Injectable()
export class AccountsReportsRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  /** لكل مشروع: قيمة العقود الحالية، المستخلصات المعتمدة (الصافي المستحق)، المحتجز التراكمي (آخر مستخلص لكل عقد)، التحصيلات المسجّلة (ومعاها الفروق اللي اتقفلت) */
  perProject(): Promise<ProjRaw[]> {
    return this.ds.query(`
      WITH k AS (SELECT project_id, sum(current_value) AS v FROM client_contracts WHERE status <> 'ملغي' GROUP BY project_id),
      c AS (SELECT project_id, sum(payable) AS p FROM client_certificates WHERE status IN ('معتمد','محصّل جزئياً','محصّل') GROUP BY project_id),
      lastc AS (SELECT DISTINCT ON (contract_id) project_id, retention_amount FROM client_certificates WHERE status IN ('معتمد','محصّل جزئياً','محصّل') ORDER BY contract_id, cert_no DESC),
      r AS (SELECT project_id, sum(retention_amount) AS ret FROM lastc GROUP BY project_id),
      l AS (SELECT project_id, sum(amount + difference) AS a FROM client_collections WHERE status = 'مسجّل' GROUP BY project_id),
      ids AS (SELECT project_id FROM k UNION SELECT project_id FROM c UNION SELECT project_id FROM l)
      SELECT ids.project_id, coalesce(k.v, 0)::text AS contract_value, coalesce(c.p, 0)::text AS certified, coalesce(r.ret, 0)::text AS retained, coalesce(l.a, 0)::text AS collected
      FROM ids LEFT JOIN k USING (project_id) LEFT JOIN c USING (project_id) LEFT JOIN r USING (project_id) LEFT JOIN l USING (project_id)`);
  }
  async names(): Promise<Map<string, string>> {
    const rows: { id: string; name: string }[] = await this.ds.query(`SELECT id, coalesce(data->>'name', id) AS name FROM legacy_records WHERE collection = 'projects' AND deleted_at IS NULL LIMIT 5000`);
    return new Map(rows.map((r) => [r.id, r.name]));
  }
}
