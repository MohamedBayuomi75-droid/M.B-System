import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { sharedRows } from '../common/coalesce';

export interface Row { id: string; data: Record<string, any>; rev: number } // eslint-disable-line @typescript-eslint/no-explicit-any

/** حركات الضمان اللي على 5161: عمولة غير المناقصات على مشروع، والمصادرة المسجّلة كمصاريف خطابات ضمان */
const GUARANTEE_COST = `e.status = 'معتمد' AND e.project_id IS NOT NULL AND ((e.kind IN ('issue', 'renew') AND NOT e.tender AND e.commission > 0) OR (e.kind = 'seize' AND e.account_key = 'cost.guarantee_fees'))`;

/** طبقة الوصول للبيانات (8.8.3): التكاليف ومدخلات تكلفة المشروع — القراية من legacy_records (قبل النقل وبعده بنفس الشكل) والمستندات من docs */
@Injectable()
export class CostsRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  /** 11.8: برا الـ transaction القراية المتزامنة بتشارك استعلام واحد (sharedRows) */
  rows(collection: string, em?: EntityManager): Promise<Row[]> {
    return sharedRows(this.ds, collection, em); // 12.5ب: الكاش برا الـ transaction وجوه الحفظ قبل الكتابة (common/coalesce.ts)
  }
  private subcontract: { sig: string; rows: Record<string, unknown>[] } = { sig: '[]', rows: [] };
  /** أعمال المستخلصات المعتمدة لمقاولي الباطن. نفس المصفوفة طول ما البيانات ماتغيرتش (عشان memo التكلفة) */
  async subcontractRows(em: EntityManager = this.ds.manager): Promise<Record<string, unknown>[]> {
    const rows = await em.query(`SELECT c.id::text AS id, coalesce(r.data->>'name', '') AS project, to_char(c.cert_date, 'YYYY-MM-DD') AS date, c.works::text AS amount
      FROM subcontractor_certificates c JOIN legacy_records r ON r.collection = 'projects' AND r.id = c.project_id WHERE c.status = 'معتمد' ORDER BY c.id`);
    const sig = JSON.stringify(rows);
    if (sig !== this.subcontract.sig) this.subcontract = { sig, rows };
    return this.subcontract.rows;
  }
  private general: { sig: string; rows: Record<string, unknown>[] } = { sig: '[]', rows: [] };
  /** المصروفات المعتمدة المخصّصة لمشروع (من غير توزيع = على مشروعها؛ الموزّعة = نصيب كل مشروع)، ومعاها إهلاك أصول المشروع وعمولات ومصادرات خطابات ضمانه. المسودة وبانتظار الاعتماد مش تكلفة */
  async generalRows(em: EntityManager = this.ds.manager): Promise<Record<string, unknown>[]> {
    const rows = await em.query(`SELECT x.id, coalesce(r.data->>'name', '') AS project, to_char(g.expense_date, 'YYYY-MM-DD') AS date, x.amount::text AS amount, g.description AS note, g.party_name AS party, g.code, g.boq_item_id::text AS "boqItemId"
      FROM (SELECT g.id::text AS id, g.id AS expense_id, g.project_id, g.total AS amount FROM general_expenses g WHERE g.project_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM general_expense_allocations a WHERE a.expense_id = g.id)
        UNION ALL SELECT a.expense_id::text || ':' || a.line_no, a.expense_id, a.project_id, a.amount FROM general_expense_allocations a) x
      JOIN general_expenses g ON g.id = x.expense_id AND g.status = 'معتمد'
      JOIN legacy_records r ON r.collection = 'projects' AND r.id = x.project_id
      UNION ALL SELECT 'dep:' || r.id || ':' || l.project_id, coalesce(p.data->>'name', ''), to_char(r.run_date, 'YYYY-MM-DD'), sum(l.amount)::text, 'إهلاك أصول شهر ' || r.month, '', r.code, NULL
      FROM depreciation_lines l JOIN depreciation_runs r ON r.id = l.run_id AND r.status = 'معتمد' JOIN legacy_records p ON p.collection = 'projects' AND p.id = l.project_id WHERE l.side = 'ops' GROUP BY r.id, l.project_id, p.data
      UNION ALL SELECT 'gar:' || e.id, coalesce(p.data->>'name', ''), to_char(e.event_date, 'YYYY-MM-DD'), (e.commission + CASE WHEN e.kind = 'seize' THEN e.cover + e.extra ELSE 0 END)::text,
        CASE WHEN e.kind = 'seize' THEN 'مصادرة خطاب ضمان ' ELSE 'عمولة خطاب ضمان ' END || g.code, coalesce(g.issuer, ''), e.code, NULL
      FROM guarantee_events e JOIN client_guarantees g ON g.id = e.guarantee_id JOIN legacy_records p ON p.collection = 'projects' AND p.id = e.project_id
      WHERE ${GUARANTEE_COST} ORDER BY 1`);
    const sig = JSON.stringify(rows);
    if (sig !== this.general.sig) this.general = { sig, rows };
    return this.general.rows;
  }
  /** بنود مقايسات المشروع السارية وموازنة كل بند */
  boqItems(projectId: string): Promise<{ id: string; boq_code: string; boq_title: string; code: string | null; name: string | null; unit: string | null; total: string; budget: string | null }[]> {
    return this.ds.query(`SELECT i.id::text AS id, q.code AS boq_code, q.title AS boq_title, i.code, i.name, i.unit, i.total::text AS total, b.budget::text AS budget
      FROM client_boqs q JOIN client_boq_items i ON i.boq_id = q.id LEFT JOIN boq_budgets b ON b.boq_item_id = i.id
      WHERE q.project_id = $1 AND q.status = 'ساري' ORDER BY q.code, i.line_no`, [projectId]);
  }
  /** مشروع بند المقايسة (null = البند مش موجود أو مقايسته ملغاة) */
  async boqProject(itemId: string, em: EntityManager = this.ds.manager): Promise<string | null> {
    return (await em.query(`SELECT q.project_id FROM client_boq_items i JOIN client_boqs q ON q.id = i.boq_id AND q.status = 'ساري' WHERE i.id::text = $1`, [itemId]))[0]?.project_id ?? null;
  }
  async setBoqBudget(itemId: string, budget: string | null, by: string): Promise<void> {
    if (budget === null) await this.ds.query(`DELETE FROM boq_budgets WHERE boq_item_id::text = $1`, [itemId]);
    else await this.ds.query(`INSERT INTO boq_budgets (boq_item_id, budget, updated_by) VALUES ($1, $2, $3) ON CONFLICT (boq_item_id) DO UPDATE SET budget = $2, updated_by = $3, updated_at = now()`, [itemId, budget, by]);
  }
  /** مجمع المصاريف الإدارية: المصروفات المعتمدة على حسابات 6 اللي مش على مشروع */
  async adminPool(from: string, to: string): Promise<string> {
    return (await this.ds.query(`SELECT (coalesce((SELECT sum(l.amount) FROM depreciation_lines l JOIN depreciation_runs r ON r.id = l.run_id WHERE r.status = 'معتمد' AND l.side = 'admin' AND r.run_date BETWEEN $1::date AND $2::date), 0)
        + coalesce((SELECT sum(e.commission + CASE WHEN e.kind = 'seize' THEN e.cover + e.extra ELSE 0 END) FROM guarantee_events e WHERE e.status = 'معتمد' AND e.event_date BETWEEN $1::date AND $2::date
            AND ((e.kind IN ('issue', 'renew') AND (e.tender OR e.project_id IS NULL)) OR (e.kind = 'seize' AND e.account_key = 'expense.penalties' AND e.project_id IS NULL))), 0)
        + coalesce(sum(g.total), 0))::text AS s FROM general_expenses g JOIN gl_accounts a ON a.id = g.account_id
      WHERE g.status = 'معتمد' AND g.project_id IS NULL AND a.code LIKE '6%' AND NOT EXISTS (SELECT 1 FROM general_expense_allocations x WHERE x.expense_id = g.id)
        AND g.expense_date BETWEEN $1::date AND $2::date`, [from, to]))[0].s;
  }
  /** مراكز التكلفة التشغيلية (اللي مش مشروع) */
  operatingCenters(): Promise<{ id: string; code: string; name: string; kind: string; active: boolean }[]> {
    return this.ds.query(`SELECT id, code, name, kind, active FROM cost_centers WHERE project_id IS NULL ORDER BY array_position(ARRAY['equipment', 'shared', 'supply', 'admin', 'other'], kind), code`);
  }
  /** تكلفة مراكز التشغيل: سندات المجموعة 5 المعتمدة اللي مركزها مش مشروع (المخصّصة لمشروع محسوبة على مشروعها) */
  costByCenter(from: string, to: string): Promise<{ center: string | null; amount: string }[]> {
    return this.ds.query(`SELECT center, sum(amount)::text AS amount FROM (SELECT g.cost_center_id AS center, g.total AS amount FROM general_expenses g JOIN gl_accounts a ON a.id = g.account_id
      WHERE g.status = 'معتمد' AND g.project_id IS NULL AND a.code LIKE '5%' AND NOT EXISTS (SELECT 1 FROM general_expense_allocations x WHERE x.expense_id = g.id)
        AND g.expense_date BETWEEN $1::date AND $2::date
      UNION ALL SELECT l.cost_center_id, l.amount FROM depreciation_lines l JOIN depreciation_runs r ON r.id = l.run_id WHERE r.status = 'معتمد' AND l.side = 'ops' AND l.project_id IS NULL AND r.run_date BETWEEN $1::date AND $2::date) x GROUP BY 1`, [from, to]);
  }
  /** المرحّل في الأستاذ على المجموعة 5 لكل مركز تكلفة (من غير إقفال السنة وعكسه) — للمطابقة مع التكلفة الفعلية */
  ledgerByCenter(from: string, to: string): Promise<{ center: string | null; project_id: string | null; net: string }[]> {
    return this.ds.query(`SELECT l.cost_center_id AS center, cc.project_id, sum(l.debit - l.credit)::text AS net FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id JOIN gl_accounts a ON a.id = l.account_id
      LEFT JOIN cost_centers cc ON cc.id = l.cost_center_id WHERE j.status = 'posted' AND a.code LIKE '5%' AND coalesce(j.source_type, '') <> 'year-closing'
        AND NOT EXISTS (SELECT 1 FROM gl_journals o WHERE o.id = j.reversal_of AND o.source_type = 'year-closing') AND j.date BETWEEN $1::date AND $2::date GROUP BY 1, 2`, [from, to]);
  }
  async doc(key: string, em: EntityManager = this.ds.manager): Promise<{ data: unknown; rev: number } | null> {
    const [r] = await em.query(`SELECT data, rev FROM docs WHERE key = $1`, [key]);
    return r ? { data: r.data, rev: Number(r.rev) } : null;
  }
  /** حدث cost.saved / cost.deleted (مرة لكل حفظ) */
  async addEvent(em: EntityManager, action: 'saved' | 'deleted' | 'cancelled', id: string, payload: Record<string, unknown>, by: string): Promise<void> {
    const [{ n }] = await em.query(`SELECT count(*)::int AS n FROM integration_events WHERE aggregate_type = 'cost' AND aggregate_id = $1`, [id]);
    await em.query(`INSERT INTO integration_events (event_type, aggregate_type, aggregate_id, idempotency_key, payload, created_by) VALUES ($1, 'cost', $2, $3, $4::jsonb, $5)
      ON CONFLICT (idempotency_key) DO NOTHING`, [`cost.${action}`, id, `cost.${action}:${id}:${n + 1}`, JSON.stringify(payload), by]);
  }
  events(id: string, em: EntityManager = this.ds.manager): Promise<{ type: string; key: string }[]> {
    return em.query(`SELECT event_type AS type, idempotency_key AS key FROM integration_events WHERE aggregate_type = 'cost' AND aggregate_id = $1 ORDER BY seq`, [id]);
  }
}
