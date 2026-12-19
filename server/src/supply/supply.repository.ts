import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

export interface PriceRow { id: string; customer_id: string; item_id: string; price: string; valid_from: string; notes: string | null; status: string; rev: number }

export interface ExtractRow { id: string; code: string; customer_id: string; project_id: string; extract_date: string; movement_ids: string[]; revenue: string; cost: string; haul_fee: string; status: string; cancel_reason: string | null; notes: string | null; rev: number }
export interface SupplyMove { id: string; date: string; item_id: string; qty: string; unit_cost: string; client_total: string; haul_fee: string | null }
const X = `id::text AS id, code, customer_id, project_id, extract_date::text AS extract_date, movement_ids, revenue::text AS revenue, cost::text AS cost, haul_fee::text AS haul_fee, status, cancel_reason, notes, rev`;

/** أسعار التوريد للعملاء + مستخلصات التوريد — SQL هنا */
@Injectable()
export class SupplyRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  prices(): Promise<PriceRow[]> {
    return this.ds.query(`SELECT id::text AS id, customer_id, item_id, price::text AS price, valid_from::text AS valid_from, notes, status, rev FROM supply_prices ORDER BY valid_from DESC, created_at DESC LIMIT 5000`);
  }
  async price(id: string): Promise<PriceRow | null> {
    return (await this.ds.query(`SELECT id::text AS id, customer_id, item_id, price::text AS price, valid_from::text AS valid_from, notes, status, rev FROM supply_prices WHERE id::text = $1`, [id]))[0] ?? null;
  }
  async customerExists(id: string): Promise<boolean> { return (await this.ds.query(`SELECT 1 FROM legacy_records WHERE collection = 'clients.customers' AND id = $1 AND deleted_at IS NULL`, [id])).length > 0; }
  async itemExists(id: string): Promise<boolean> { return (await this.ds.query(`SELECT 1 FROM legacy_records WHERE collection = 'warehouses.items' AND id = $1 AND deleted_at IS NULL`, [id])).length > 0; }
  async insertPrice(userId: string, customerId: string, itemId: string, price: string, validFrom: string, notes: string | null): Promise<PriceRow> {
    const id = (await this.ds.query(`INSERT INTO supply_prices (customer_id, item_id, price, valid_from, notes, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id::text AS id`, [customerId, itemId, price, validFrom, notes, userId]))[0].id;
    return (await this.price(id))!;
  }
  private m(em?: EntityManager) { return em ?? this.ds.manager; }
  extracts(): Promise<ExtractRow[]> { return this.ds.query(`SELECT ${X} FROM supply_extracts ORDER BY created_at DESC LIMIT 2000`); }
  async extract(id: string, em?: EntityManager, lock = false): Promise<ExtractRow | null> { return (await this.m(em).query(`SELECT ${X} FROM supply_extracts WHERE id::text = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]))[0] ?? null; }
  async projectExists(id: string): Promise<boolean> { return (await this.ds.query(`SELECT 1 FROM legacy_records WHERE collection = 'projects' AND id = $1 AND deleted_at IS NULL`, [id])).length > 0; }
  /** صرفات «توريد لعميل» غير المفوترة (مش داخلة في مستخلص شغّال) لعميل ومشروع لحد تاريخ */
  unbilled(customerId: string, projectId: string, to: string, em?: EntityManager): Promise<SupplyMove[]> {
    return this.m(em).query(`SELECT r.id, r.data->>'date' AS date, r.data->>'itemId' AS item_id, r.data->>'qty' AS qty, coalesce(r.data->>'unitCost', '0') AS unit_cost,
        coalesce(r.data->>'clientTotal', '0') AS client_total, r.data->>'haulFee' AS haul_fee
      FROM legacy_records r WHERE r.collection = 'warehouses.movements' AND r.deleted_at IS NULL AND r.data->>'type' = 'out'
        AND r.data->>'supplyCustomerId' = $1 AND r.data->>'projectId' = $2 AND r.data->>'date' <= $3
        AND NOT EXISTS (SELECT 1 FROM supply_extracts e WHERE e.status <> 'ملغي' AND e.movement_ids ? r.id)
      ORDER BY r.data->>'date', r.id`, [customerId, projectId, to]);
  }
  async newId(em: EntityManager): Promise<string> { return (await em.query(`SELECT gen_random_uuid()::text AS id`))[0].id; }
  async insertExtract(em: EntityManager, userId: string, id: string, v: { code: string; customerId: string; projectId: string; date: string; movementIds: string[]; revenue: string; cost: string; haulFee: string; notes: string | null }): Promise<string> {
    return (await em.query(`INSERT INTO supply_extracts (id, code, customer_id, project_id, extract_date, movement_ids, revenue, cost, haul_fee, notes, created_by) VALUES ($11::uuid,$1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10) RETURNING id::text AS id`,
      [v.code, v.customerId, v.projectId, v.date, JSON.stringify(v.movementIds), v.revenue, v.cost, v.haulFee, v.notes, userId, id]))[0].id;
  }
  async setStatus(em: EntityManager, id: string, status: string, reason?: string): Promise<void> { await em.query(`UPDATE supply_extracts SET status = $2, cancel_reason = $3, rev = rev + 1, updated_at = now() WHERE id::text = $1`, [id, status, reason ?? null]); }
  async liveJournal(id: string, em: EntityManager): Promise<boolean> { return (await em.query(`SELECT 1 FROM gl_journals WHERE source_type = 'supply-extract' AND source_id = $1 AND status <> 'cancelled' LIMIT 1`, [id])).length > 0; }
  /** كل صرفات التوريد في فترة (للتقارير) بحقولها */
  reportMoves(from: string, to: string): Promise<{ id: string; data: Record<string, string> }[]> {
    return this.ds.query(`SELECT r.id, r.data FROM legacy_records r WHERE r.collection = 'warehouses.movements' AND r.deleted_at IS NULL AND r.data->>'type' = 'out' AND r.data->>'supplyCustomerId' IS NOT NULL AND r.data->>'date' BETWEEN $1 AND $2 ORDER BY r.data->>'date', r.id`, [from, to]);
  }
  names(collection: string): Promise<{ id: string; name: string; avg: string | null; last: string | null }[]> {
    return this.ds.query(`SELECT id, coalesce(data->>'name', id) AS name, data->>'avgCost' AS avg, data->>'lastCost' AS last FROM legacy_records WHERE collection = $1 AND deleted_at IS NULL`, [collection]);
  }
  async expire(id: string): Promise<void> { await this.ds.query(`UPDATE supply_prices SET status = 'منتهية', rev = rev + 1, updated_at = now() WHERE id::text = $1 AND status = 'سارية'`, [id]); }
}
