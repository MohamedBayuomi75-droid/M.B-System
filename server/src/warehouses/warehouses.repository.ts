import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

export interface Rec { id: string; data: Record<string, unknown>; rev: number }

/** طبقة الوصول لبيانات المخازن (6.2-ب) — القراءة من legacy_records (records قبل النقل والجداول بعده). الكتابة عن طريق DataService.sync */
@Injectable()
export class WarehousesRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  all(collection: string): Promise<Rec[]> {
    return this.ds.query(`SELECT id, data, rev FROM legacy_records WHERE collection = $1 AND deleted_at IS NULL ORDER BY created_at, id`, [collection]);
  }
  async one(collection: string, id: string): Promise<Rec | null> {
    return (await this.ds.query(`SELECT id, data, rev FROM legacy_records WHERE collection = $1 AND id = $2 AND deleted_at IS NULL`, [collection, id]))[0] ?? null;
  }
  movements(itemId: string | null, limit: number): Promise<Rec[]> {
    return this.ds.query(`SELECT id, data, rev FROM legacy_records WHERE collection = 'warehouses.movements' AND deleted_at IS NULL AND ($1::text IS NULL OR data->>'itemId' = $1)
      ORDER BY created_at DESC, id DESC LIMIT $2`, [itemId, limit]);
  }
  /** الأرصدة (صنف × مخزن) بنفس دالة B-50 في قاعدة البيانات — المحجوز والمتاح كمان */
  /** عدد الحركات الحية كلها (كارت «حركات» في الواجهة القديمة بيعدّها كلها، مش آخر 300) */
  /** 11.1 (K-12): عدد الحركات والتحويلات بتاريخ الحركة في فترة */
  async periodCounts(from: string, to: string): Promise<{ movements: number; transfers: number }> {
    const [r] = await this.ds.query(`SELECT count(*)::int AS movements, count(*) FILTER (WHERE data->>'type' = 'transfer')::int AS transfers FROM legacy_records
      WHERE collection = 'warehouses.movements' AND deleted_at IS NULL AND left(coalesce(data->>'date', ''), 10) BETWEEN $1 AND $2`, [from, to]);
    return r;
  }
  /**
   * 11.4: حركة كل صنف (كل المخازن، أو مخزن واحد) — رصيد أول المدة (قبل from)، والوارد والمنصرف في الفترة، ورصيد آخر المدة (لحد to).
   * نفس قواعد wh_balance: in/adjust_in وارد، out/adjust_out منصرف، والتحويل منصرف من مخزنه ووارد للمخزن التاني (من غير مخزن: صافيه صفر فمابيتحسبش).
   */
  periodByItem(from: string, to: string, loc: string | null): Promise<{ item_id: string; opening: string; in_qty: string; out_qty: string; adj_in: string; adj_out: string; tr_in: string; tr_out: string; moves: number }[]> {
    return this.ds.query(`WITH m AS (
        SELECT data->>'itemId' AS item_id, data->>'type' AS t, coalesce(data->>'locationId', '') AS l, coalesce(data->>'toLocationId', '') AS tl,
          coalesce((data->>'qty')::numeric, 0) AS q, left(coalesce(data->>'date', ''), 10) AS d
        FROM legacy_records WHERE collection = 'warehouses.movements' AND deleted_at IS NULL),
      s AS (SELECT item_id, d,
          CASE WHEN t IN ('in','adjust_in') AND ($3::text IS NULL OR l = $3) THEN q WHEN t IN ('out','adjust_out') AND ($3::text IS NULL OR l = $3) THEN -q
               WHEN t = 'transfer' AND $3::text IS NOT NULL AND tl = $3 THEN q WHEN t = 'transfer' AND $3::text IS NOT NULL AND l = $3 THEN -q ELSE 0 END AS net,
          CASE WHEN t = 'in' AND ($3::text IS NULL OR l = $3) THEN q ELSE 0 END AS i, CASE WHEN t = 'out' AND ($3::text IS NULL OR l = $3) THEN q ELSE 0 END AS o,
          CASE WHEN t = 'adjust_in' AND ($3::text IS NULL OR l = $3) THEN q ELSE 0 END AS ai, CASE WHEN t = 'adjust_out' AND ($3::text IS NULL OR l = $3) THEN q ELSE 0 END AS ao,
          CASE WHEN t = 'transfer' AND $3::text IS NOT NULL AND tl = $3 THEN q ELSE 0 END AS ti, CASE WHEN t = 'transfer' AND $3::text IS NOT NULL AND l = $3 THEN q ELSE 0 END AS tout,
          ($3::text IS NULL OR l = $3 OR (t = 'transfer' AND tl = $3)) AS touches FROM m)
      SELECT item_id, coalesce(sum(net) FILTER (WHERE d < $1), 0)::text AS opening,
        coalesce(sum(i) FILTER (WHERE d BETWEEN $1 AND $2), 0)::text AS in_qty, coalesce(sum(o) FILTER (WHERE d BETWEEN $1 AND $2), 0)::text AS out_qty,
        coalesce(sum(ai) FILTER (WHERE d BETWEEN $1 AND $2), 0)::text AS adj_in, coalesce(sum(ao) FILTER (WHERE d BETWEEN $1 AND $2), 0)::text AS adj_out,
        coalesce(sum(ti) FILTER (WHERE d BETWEEN $1 AND $2), 0)::text AS tr_in, coalesce(sum(tout) FILTER (WHERE d BETWEEN $1 AND $2), 0)::text AS tr_out,
        (count(*) FILTER (WHERE d BETWEEN $1 AND $2 AND touches))::int AS moves
      FROM s GROUP BY item_id`, [from, to, loc]);
  }
  async movementsCount(): Promise<number> {
    return (await this.ds.query(`SELECT count(*)::int AS n FROM legacy_records WHERE collection = 'warehouses.movements' AND deleted_at IS NULL`))[0].n;
  }
  balances(): Promise<{ item_id: string; location_id: string; balance: string; reserved: string }[]> {
    return this.ds.query(`WITH pairs AS (
        SELECT DISTINCT data->>'itemId' AS item_id, coalesce(data->>'locationId', '') AS location_id FROM legacy_records WHERE collection = 'warehouses.movements' AND deleted_at IS NULL
        UNION SELECT DISTINCT data->>'itemId', data->>'toLocationId' FROM legacy_records WHERE collection = 'warehouses.movements' AND deleted_at IS NULL AND data->>'type' = 'transfer')
      SELECT item_id, location_id, wh_balance(item_id, location_id)::text AS balance, wh_reserved(item_id, location_id)::text AS reserved FROM pairs`);
  }
  async settings(): Promise<Record<string, unknown>> {
    const [r] = await this.ds.query(`SELECT data FROM docs WHERE key = 'warehouses.settings'`);
    return r?.data && typeof r.data === 'object' ? r.data : {};
  }
}
