import { sharedRows } from '../common/coalesce';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

export interface Rec { id: string; data: Record<string, unknown>; rev: number }

/** طبقة الوصول لبيانات المخازن (6.2-ب) — القراءة من legacy_records (records قبل النقل والجداول بعده). الكتابة عن طريق DataService.sync */
@Injectable()
export class WarehousesRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  all(collection: string): Promise<Rec[]> {
    return sharedRows(this.ds, collection) as Promise<Rec[]>; // 12.5ج: نفس كاش الصفوف المشترك (متجمّد — للقراية بس)
  }
  async one(collection: string, id: string): Promise<Rec | null> {
    return (await this.ds.query(`SELECT id, data, rev FROM legacy_records WHERE collection = $1 AND id = $2 AND deleted_at IS NULL`, [collection, id]))[0] ?? null;
  }
  async deletedIds(collection: string): Promise<string[]> {
    return ((await this.ds.query(`SELECT id FROM legacy_records WHERE collection = $1 AND deleted_at IS NOT NULL`, [collection])) as { id: string }[]).map((r) => r.id);
  }
  async locationUsed(id: string): Promise<boolean> {
    const [r] = await this.ds.query(`SELECT EXISTS (SELECT 1 FROM legacy_records WHERE collection = 'warehouses.movements' AND deleted_at IS NULL AND (data->>'locationId' = $1 OR data->>'toLocationId' = $1))
      OR EXISTS (SELECT 1 FROM stock_adjustments WHERE location_id = $1 OR to_location_id = $1)
      OR EXISTS (SELECT 1 FROM stock_counts WHERE location_id = $1) AS used`, [id]);
    return r.used;
  }
  async inactiveLocations(): Promise<Set<string>> {
    const r: { entity_id: string }[] = await this.ds.query(`SELECT entity_id FROM party_deactivations WHERE kind = 'location' AND reactivated_at IS NULL`);
    return new Set(r.map((x) => x.entity_id));
  }
  async locationWork(id: string): Promise<{ adjustments: number; counts: number }> {
    const [r] = await this.ds.query(`SELECT (SELECT count(*)::int FROM stock_adjustments WHERE (location_id = $1 OR to_location_id = $1) AND status IN ('draft','submitted','approved','returned')) AS adjustments,
      (SELECT count(*)::int FROM stock_counts WHERE location_id = $1 AND status = 'draft') AS counts`, [id]);
    return r;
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
  /**
   * الرصيد والمحجوز لكل (صنف، مخزن). 11.8: تجميعة واحدة بدل wh_balance / wh_reserved لكل زوج (كل نداء كان بيمسح كل حركات الصنف) —
   * **نفس قواعد الدالتين بالظبط** (أول شرط بيطابق: الوارد/التسوية بالزيادة +، والمنصرف/التسوية بالنقص/التحويل من المخزن −، والتحويل للمخزن +
   * لو مش هو نفس مخزن المصدر)، ومن نفس المصدر (الجدول بعد النقل، وإلا records). الزوج اللي مخزنه أو صنفه فاضي (NULL) رصيده 0 زي الدالة.
   */
  async balances(): Promise<{ item_id: string; location_id: string; balance: string; reserved: string }[]> {
    const cut = (await this.ds.query(`SELECT 1 FROM module_cutover WHERE collection = 'warehouses.movements'`)).length > 0;
    const src = cut
      ? `SELECT item_id AS item, coalesce(location_id, '') AS l, to_location_id AS tl, type AS t, qty AS q FROM wh_movements WHERE deleted_at IS NULL`
      : `SELECT data->>'itemId' AS item, coalesce(data->>'locationId', '') AS l, coalesce(data->>'toLocationId', '') AS tl, data->>'type' AS t, (data->>'qty')::numeric AS q
           FROM records WHERE collection = 'warehouses.movements' AND deleted_at IS NULL`;
    return this.ds.query(`WITH pairs AS (
        SELECT DISTINCT data->>'itemId' AS item_id, coalesce(data->>'locationId', '') AS location_id FROM legacy_records WHERE collection = 'warehouses.movements' AND deleted_at IS NULL
        UNION SELECT DISTINCT data->>'itemId', data->>'toLocationId' FROM legacy_records WHERE collection = 'warehouses.movements' AND deleted_at IS NULL AND data->>'type' = 'transfer'),
      m AS (${src}),
      c AS (
        SELECT item, l AS loc, CASE WHEN t IN ('in', 'adjust_in') THEN q WHEN t IN ('out', 'adjust_out', 'transfer') THEN -q ELSE 0 END AS v FROM m
        UNION ALL SELECT item, tl, q FROM m WHERE t = 'transfer' AND tl IS NOT NULL AND tl <> l),
      b AS (SELECT item, loc, sum(v) AS bal FROM c GROUP BY item, loc),
      r AS (SELECT item_id, location_id, sum(qty) AS res FROM stock_reservations WHERE status = 'active' GROUP BY item_id, location_id)
      SELECT p.item_id, p.location_id, coalesce(b.bal, 0)::text AS balance, coalesce(r.res, 0)::text AS reserved
      FROM pairs p LEFT JOIN b ON b.item = p.item_id AND b.loc = p.location_id LEFT JOIN r ON r.item_id = p.item_id AND r.location_id = p.location_id`);
  }
  async settings(): Promise<Record<string, unknown>> {
    const [r] = await this.ds.query(`SELECT data FROM docs WHERE key = 'warehouses.settings'`);
    return r?.data && typeof r.data === 'object' ? r.data : {};
  }
}
