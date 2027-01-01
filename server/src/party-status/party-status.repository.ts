import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, QueryRunner } from 'typeorm';

export interface StatusRow { id: string; kind: string; entity_id: string; reason: string; deactivated_by: string; deactivated_at: Date; reactivated_by: string | null; reactivated_at: Date | null; reactivate_reason: string | null }
export type Q = EntityManager | DataSource | QueryRunner;
/** اتصال المعاملة الجارية (للفحص جوّاها بنفس الاتصال) */
export type Tx = QueryRunner;

/** SQL بس — حالة الإيقاف في جدول مستقل (التاريخ كله محفوظ)، وفحوصات المعاملات المفتوحة قراءة بس */
@Injectable()
export class PartyStatusRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  async entity(collection: string, id: string): Promise<{ id: string; data: Record<string, unknown> } | null> {
    return (await this.ds.query(`SELECT id, data FROM legacy_records WHERE collection = $1 AND id = $2 AND deleted_at IS NULL`, [collection, id]))[0] ?? null;
  }
  /** اللي لسه مفتوح على المخزن: أصناف برصيد، تسويات ما اترحّلتش، وجرد مسودة */
  async locationOpen(id: string): Promise<{ items: number; adjustments: number; counts: number }> {
    const [r] = await this.ds.query(`SELECT
      (SELECT count(*)::int FROM (SELECT item_id FROM (
         SELECT data->>'itemId' AS item_id, CASE WHEN data->>'type' = 'transfer' AND data->>'toLocationId' = $1 THEN (data->>'qty')::numeric
           WHEN data->>'locationId' <> $1 THEN 0 WHEN data->>'type' IN ('in','adjust_in') THEN (data->>'qty')::numeric ELSE -(data->>'qty')::numeric END AS qty
         FROM legacy_records WHERE collection = 'warehouses.movements' AND deleted_at IS NULL AND (data->>'locationId' = $1 OR data->>'toLocationId' = $1)) m
         GROUP BY item_id HAVING sum(qty) <> 0) b) AS items,
      (SELECT count(*)::int FROM stock_adjustments WHERE (location_id = $1 OR to_location_id = $1) AND status IN ('draft','submitted','approved','returned')) AS adjustments,
      (SELECT count(*)::int FROM stock_counts WHERE location_id = $1 AND status = 'draft') AS counts`, [id]);
    return r;
  }
  async active(kind: string, id: string, q: Q = this.ds): Promise<StatusRow | null> {
    return (await q.query(`SELECT * FROM party_deactivations WHERE kind = $1 AND entity_id = $2 AND reactivated_at IS NULL`, [kind, id]))[0] ?? null;
  }
  list(kind?: string): Promise<StatusRow[]> {
    return this.ds.query(`SELECT * FROM party_deactivations WHERE ($1::text IS NULL OR kind = $1) ORDER BY deactivated_at DESC, id`, [kind ?? null]);
  }
  history(kind: string, id: string): Promise<StatusRow[]> {
    return this.ds.query(`SELECT * FROM party_deactivations WHERE kind = $1 AND entity_id = $2 ORDER BY deactivated_at DESC`, [kind, id]);
  }
  async insert(em: EntityManager, kind: string, id: string, reason: string, by: string): Promise<void> {
    await em.query(`INSERT INTO party_deactivations (kind, entity_id, reason, deactivated_by) VALUES ($1, $2, $3, $4)`, [kind, id, reason, by]);
  }
  async reactivate(em: EntityManager, rowId: string, reason: string, by: string): Promise<void> {
    await em.query(`UPDATE party_deactivations SET reactivated_at = now(), reactivated_by = $2, reactivate_reason = $3 WHERE id = $1`, [rowId, by, reason]);
  }
  /** فواتير/مدفوعات مورد (بيانات JSON زي ما هي، للحساب بقاعدة F-05) */
  async supplierDocs(supplierId: string): Promise<{ invoices: { id: string; data: Record<string, unknown> }[]; payments: { id: string; data: Record<string, unknown> }[] }> {
    const rows: { id: string; collection: string; data: Record<string, unknown> }[] = await this.ds.query(
      `SELECT id, collection, data FROM legacy_records WHERE collection IN ('ledger.invoices', 'ledger.payments') AND data->>'supplierId' = $1 AND deleted_at IS NULL`, [supplierId]);
    return { invoices: rows.filter((r) => r.collection === 'ledger.invoices'), payments: rows.filter((r) => r.collection === 'ledger.payments') };
  }
  async openContracts(customerId: string): Promise<number> {
    return (await this.ds.query(`SELECT count(*)::int AS n FROM client_contracts WHERE customer_id = $1 AND status = 'ساري'`, [customerId]))[0].n;
  }
  async itemQty(itemId: string): Promise<string> {
    return (await this.ds.query(`SELECT coalesce(sum(CASE WHEN data->>'type' IN ('in','adjust_in') THEN (data->>'qty')::numeric
        WHEN data->>'type' IN ('out','adjust_out') THEN -(data->>'qty')::numeric ELSE 0 END), 0)::text AS t
      FROM legacy_records WHERE collection = 'warehouses.movements' AND deleted_at IS NULL AND data->>'itemId' = $1`, [itemId]))[0].t;
  }
}
