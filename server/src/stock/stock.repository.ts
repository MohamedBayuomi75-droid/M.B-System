import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

export interface AdjustmentRow {
  id: string; kind: string; direction: 'in' | 'out' | 'transfer'; item_id: string; location_id: string; to_location_id: string | null; qty: string; reason: string;
  status: string; approval_request_id: string | null; movement_id: string | null; post_error: string | null; created_by: string; created_at: Date;
  submitted_at: Date | null; approved_at: Date | null; posted_by: string | null; posted_at: Date | null; cancel_reason: string | null; row_version: number; project_id: string | null;
}

/** طبقة الوصول للتسويات المخزنية (B-51) — SQL بس */
@Injectable()
export class StockRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private m(em?: EntityManager) { return em ?? this.ds.manager; }
  /** تكلفة الصنف الحالية (متوسط أو آخر تكلفة) — لتثبيتها على حركات التسويات المرحّلة (13م.8أ) */
  async itemCost(itemId: string, em?: EntityManager): Promise<{ avg: string | null; last: string | null } | null> {
    return (await this.m(em).query(`SELECT data->>'avgCost' AS avg, data->>'lastCost' AS last FROM legacy_records WHERE collection = 'warehouses.items' AND id = $1 AND deleted_at IS NULL`, [itemId]))[0] ?? null;
  }
  /** حركات الصنف بالترتيب الزمني — لتكلفة العجز من أقدم طبقة (FIFO) */
  itemMovements(itemId: string, em?: EntityManager): Promise<{ type: string; item_id: string; qty: string; location_id: string; to_location_id: string; unit_cost: string | null }[]> {
    return this.m(em).query(`SELECT data->>'type' AS type, data->>'itemId' AS item_id, coalesce(data->>'qty','0') AS qty, coalesce(data->>'locationId','') AS location_id,
        coalesce(data->>'toLocationId','') AS to_location_id, nullif(data->>'unitCost','') AS unit_cost
      FROM legacy_records WHERE collection = 'warehouses.movements' AND deleted_at IS NULL AND data->>'itemId' = $1
      ORDER BY coalesce(nullif(data->>'date',''), '0000-01-01'), coalesce((substring(id from '(\\d+)\\s*$'))::bigint, 0), id`, [itemId]);
  }
  list(): Promise<AdjustmentRow[]> { return this.ds.query(`SELECT * FROM stock_adjustments ORDER BY created_at DESC LIMIT 500`); }
  async get(id: string, em?: EntityManager, lock = false): Promise<AdjustmentRow | null> {
    return (await this.m(em).query(`SELECT * FROM stock_adjustments WHERE id::text = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]))[0] ?? null;
  }
  async insert(a: { kind: string; direction: string; item: string; location: string; to: string | null; qty: string; reason: string; by: string; project: string | null }): Promise<string> {
    const [r] = await this.ds.query(`INSERT INTO stock_adjustments (kind, direction, item_id, location_id, to_location_id, qty, reason, created_by, project_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [a.kind, a.direction, a.item, a.location, a.to, a.qty, a.reason, a.by, a.project]);
    return r.id;
  }
  update(id: string, set: Record<string, unknown>, em?: EntityManager) {
    const k = Object.keys(set);
    return this.m(em).query(`UPDATE stock_adjustments SET ${k.map((x, i) => `${x} = $${i + 2}`).join(', ')}, row_version = row_version + 1 WHERE id = $1`, [id, ...k.map((x) => set[x])]);
  }
  /** الصنف والمخزن والمشروع لازم يكونوا موجودين */
  async exists(collection: 'warehouses.items' | 'warehouses.locations' | 'projects', id: string): Promise<boolean> {
    return (await this.ds.query(`SELECT 1 FROM legacy_records WHERE collection = $1 AND id = $2 AND deleted_at IS NULL`, [collection, id])).length > 0;
  }
}
