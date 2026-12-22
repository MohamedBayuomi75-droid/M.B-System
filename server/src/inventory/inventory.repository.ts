import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

export type Tx = EntityManager;
/** أي مُنفّذ استعلامات (اتصال المعاملة الجارية من محرك المزامنة أو EntityManager) */
export interface Q { query(sql: string, params?: unknown[]): Promise<any> }
export interface ItemRow { id: string; data: Record<string, unknown>; rev: number }
export interface JournalMove { id: string; type: string; item_id: string; qty: string; location_id: string; to_location_id: string; unit_cost: string | null; date: string; supplier: string; invoice: string; project: string; conversion_id: string; notes: string }
export interface CountRow { id: string; code: string; location_id: string; count_date: string; status: string; notes: string | null; cancel_reason: string | null; rev: number; created_by: string; created_at: Date; submitted_at: Date | null }
export interface LineRow { id: string; count_id: string; item_id: string; system_qty: string; counted_qty: string | null; adjustment_id: string | null; adjustment_status: string | null }

/** طبقة الوصول للمخزون والتكلفة والجرد — SQL بس (القراءة من legacy_records الموحّد قبل/بعد النقل، والتواريخ ::text) */
@Injectable()
export class InventoryRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private m(em?: Tx) { return em ?? this.ds.manager; }
  private static readonly COUNT = `id, code, location_id, count_date::text AS count_date, status, notes, cancel_reason, rev, created_by, created_at, submitted_at`;

  // ---- أصناف ومخازن ومشاريع
  async items(q: Q = this.ds): Promise<ItemRow[]> {
    return q.query(`SELECT id, data, rev FROM legacy_records WHERE collection = 'warehouses.items' AND deleted_at IS NULL ORDER BY data->>'name' LIMIT 20000`);
  }
  async item(id: string, q: Q = this.ds): Promise<ItemRow | null> {
    return (await q.query(`SELECT id, data, rev FROM legacy_records WHERE collection = 'warehouses.items' AND id = $1 AND deleted_at IS NULL`, [id]))[0] ?? null;
  }
  /** فاتورة مورد بمعرّفها (مش مرتجعة ولا ملغية بتتفلتر في الخدمة) */
  async invoice(id: string, q: Q = this.ds): Promise<{ id: string; data: Record<string, unknown> } | null> {
    return (await q.query(`SELECT id, data FROM legacy_records WHERE collection = 'ledger.invoices' AND id = $1 AND deleted_at IS NULL`, [id]))[0] ?? null;
  }
  async invoiceByNo(no: string, q: Q = this.ds): Promise<{ id: string; data: Record<string, unknown> }[]> {
    return q.query(`SELECT id, data FROM legacy_records WHERE collection = 'ledger.invoices' AND data->>'invoiceNo' = $1 AND deleted_at IS NULL LIMIT 2`, [no]);
  }
  /** فواتير الموردين (غير المرتجعة والسارية) للاختيار في شاشة الاستلام، الأحدث أولاً */
  async invoiceChoices(q: Q = this.ds): Promise<{ id: string; invoiceNo: string; date: string; supplier: string }[]> {
    return q.query(`SELECT i.id, coalesce(i.data->>'invoiceNo', i.id) AS "invoiceNo", coalesce(i.data->>'date', '') AS date, coalesce(s.data->>'name', '') AS supplier
      FROM legacy_records i LEFT JOIN legacy_records s ON s.collection = 'ledger.suppliers' AND s.id = i.data->>'supplierId' AND s.deleted_at IS NULL
      WHERE i.collection = 'ledger.invoices' AND i.deleted_at IS NULL AND coalesce((i.data->>'isReturn')::boolean, false) = false AND coalesce((i.data->>'cancelled')::boolean, false) = false
      ORDER BY coalesce(i.data->>'date', '') DESC, i.id LIMIT 500`);
  }
  /** فواتير الموردين السارية ببنودها (للأصناف وانتظار الاستلام)، الأحدث الأول */
  async stockInvoices(onlyToStock: boolean, q: Q = this.ds): Promise<{ id: string; data: Record<string, unknown>; supplier: string }[]> {
    return q.query(`SELECT i.id, i.data, coalesce(s.data->>'name', '') AS supplier
      FROM legacy_records i LEFT JOIN legacy_records s ON s.collection = 'ledger.suppliers' AND s.id = i.data->>'supplierId' AND s.deleted_at IS NULL
      WHERE i.collection = 'ledger.invoices' AND i.deleted_at IS NULL AND coalesce((i.data->>'isReturn')::boolean, false) = false AND coalesce((i.data->>'cancelled')::boolean, false) = false
        AND (NOT $1::boolean OR coalesce((i.data->>'toStock')::boolean, false))
      ORDER BY coalesce(i.data->>'date', '') DESC, i.id LIMIT 5000`, [onlyToStock]);
  }
  async receivedLines(q: Q = this.ds): Promise<Map<string, string>> {
    const r: { invoice: string; line: number; qty: string }[] = await q.query(`SELECT data->>'supplierInvoiceId' AS invoice, (data->>'invoiceLine')::int AS line, sum((data->>'qty')::numeric)::text AS qty FROM legacy_records
      WHERE collection = 'warehouses.movements' AND deleted_at IS NULL AND data->>'type' = 'in' AND data ? 'supplierInvoiceId' AND data ? 'invoiceLine' GROUP BY 1, 2`);
    return new Map(r.map((x) => [`${x.invoice}:${x.line}`, x.qty]));
  }
  /** مرتجعات الموردين المربوطة بفاتورة، لشاشة خروج المرتجع من المخزن */
  async returnChoices(q: Q = this.ds): Promise<{ id: string; invoiceNo: string; date: string; supplier: string }[]> {
    return q.query(`SELECT i.id, coalesce(i.data->>'invoiceNo', i.id) AS "invoiceNo", coalesce(i.data->>'date', '') AS date, coalesce(s.data->>'name', '') AS supplier
      FROM legacy_records i LEFT JOIN legacy_records s ON s.collection = 'ledger.suppliers' AND s.id = i.data->>'supplierId' AND s.deleted_at IS NULL
      WHERE i.collection = 'ledger.invoices' AND i.deleted_at IS NULL AND coalesce((i.data->>'isReturn')::boolean, false) AND coalesce(i.data->>'linkedInvoiceId', '') <> ''
      ORDER BY coalesce(i.data->>'date', '') DESC, i.id LIMIT 500`);
  }
  async supplierName(id: string, q: Q = this.ds): Promise<string> {
    return (await q.query(`SELECT coalesce(data->>'name', '') AS n FROM legacy_records WHERE collection = 'ledger.suppliers' AND id = $1`, [id]))[0]?.n ?? '';
  }
  /** الكمية المستلمة لكل بند من فاتورة (الاستلام من الفاتورة بس) */
  async receivedByLine(invoiceId: string, q: Q = this.ds): Promise<Map<number, string>> {
    const r: { line: number; qty: string }[] = await q.query(`SELECT (data->>'invoiceLine')::int AS line, sum((data->>'qty')::numeric)::text AS qty FROM legacy_records
      WHERE collection = 'warehouses.movements' AND deleted_at IS NULL AND data->>'type' = 'in' AND data->>'supplierInvoiceId' = $1 AND data ? 'invoiceLine' GROUP BY 1`, [invoiceId]);
    return new Map(r.map((x) => [x.line, x.qty]));
  }
  /** حركات المخزن المربوطة بفاتورة (وارد منها وخارج مرتجع عليها) */
  async invoiceMovements(invoiceId: string, q: Q = this.ds): Promise<{ type: string; itemId: string; qty: string; unitCost: string; returnId: string | null; invoicePrice: string | null }[]> {
    return q.query(`SELECT data->>'type' AS type, data->>'itemId' AS "itemId", data->>'qty' AS qty, coalesce(data->>'unitCost', '0') AS "unitCost", data->>'supplierReturnId' AS "returnId", data->>'invoicePrice' AS "invoicePrice"
      FROM legacy_records WHERE collection = 'warehouses.movements' AND deleted_at IS NULL AND data->>'supplierInvoiceId' = $1`, [invoiceId]);
  }
  /** قيمة اللي اتستلم على الفاتورة (كمية × تكلفة) */
  async receivedValue(invoiceId: string, q: Q = this.ds): Promise<string> {
    return (await q.query(`SELECT coalesce(sum((data->>'qty')::numeric * coalesce((data->>'unitCost')::numeric, 0)), 0)::numeric(20,6)::text AS v FROM legacy_records
      WHERE collection = 'warehouses.movements' AND deleted_at IS NULL AND data->>'type' = 'in' AND data->>'supplierInvoiceId' = $1`, [invoiceId]))[0].v;
  }
  /** حركات التحويلات (الصنف الناتج وخاماته) — الأحدث أولاً */
  async conversionMoves(q: Q = this.ds): Promise<{ id: string; data: Record<string, unknown> }[]> {
    return q.query(`SELECT id, data FROM legacy_records WHERE collection = 'warehouses.movements' AND deleted_at IS NULL AND data ? 'conversionId' ORDER BY data->>'date' DESC, id DESC LIMIT 4000`);
  }
  async subcontractors(q: Q = this.ds): Promise<{ id: string; name: string }[]> {
    return q.query(`SELECT id::text AS id, name FROM subcontractors WHERE active ORDER BY name LIMIT 2000`);
  }
  async subcontractorActive(id: string, q: Q = this.ds): Promise<boolean> {
    return (await q.query(`SELECT 1 FROM subcontractors WHERE id::text = $1 AND active`, [id])).length > 0;
  }
  /** حركات المخازن بتفاصيلها للدفاتر (يومية المشتريات والتحويلات وحركة الصنف) */
  async journalMoves(to: string, from: string | null, itemId: string | null, q: Q = this.ds): Promise<JournalMove[]> {
    return q.query(`SELECT id, data->>'type' AS type, data->>'itemId' AS item_id, coalesce(data->>'qty','0') AS qty, coalesce(data->>'locationId','') AS location_id, coalesce(data->>'toLocationId','') AS to_location_id,
        nullif(data->>'unitCost','') AS unit_cost, coalesce(nullif(data->>'date',''), '0000-01-01') AS date, coalesce(data->>'supplierName','') AS supplier, coalesce(data->>'supplierInvoiceId','') AS invoice,
        coalesce(data->>'project','') AS project, coalesce(data->>'conversionId','') AS conversion_id, coalesce(data->>'notes','') AS notes
      FROM legacy_records WHERE collection = 'warehouses.movements' AND deleted_at IS NULL AND data->>'itemId' IS NOT NULL
        AND coalesce(nullif(data->>'date',''), '0000-01-01') <= $1 AND ($2::text IS NULL OR coalesce(nullif(data->>'date',''), '0000-01-01') >= $2) AND ($3::text IS NULL OR data->>'itemId' = $3)
      ORDER BY 8, coalesce((substring(id from '(\\d+)\\s*$'))::bigint, 0), id LIMIT 20000`, [to, from, itemId]);
  }
  async locations(activeOnly = false, q: Q = this.ds): Promise<{ id: string; name: string }[]> {
    return q.query(`SELECT id, coalesce(data->>'name', id) AS name FROM legacy_records WHERE collection = 'warehouses.locations' AND deleted_at IS NULL
      AND (NOT $1::boolean OR id NOT IN (SELECT entity_id FROM party_deactivations WHERE kind = 'location' AND reactivated_at IS NULL)) ORDER BY 2 LIMIT 2000`, [activeOnly]);
  }
  async locationExists(id: string, q: Q = this.ds): Promise<boolean> {
    return (await q.query(`SELECT 1 FROM legacy_records WHERE collection = 'warehouses.locations' AND id = $1 AND deleted_at IS NULL`, [id])).length > 0;
  }
  async projects(q: Q = this.ds): Promise<{ id: string; name: string }[]> {
    return q.query(`SELECT id, coalesce(data->>'name', id) AS name FROM legacy_records WHERE collection = 'projects' AND deleted_at IS NULL ORDER BY 2 LIMIT 5000`);
  }
  async project(id: string, q: Q = this.ds): Promise<{ id: string; name: string } | null> {
    return (await q.query(`SELECT id, coalesce(data->>'name', id) AS name FROM legacy_records WHERE collection = 'projects' AND id = $1 AND deleted_at IS NULL`, [id]))[0] ?? null;
  }
  customers(): Promise<{ id: string; name: string }[]> { return this.ds.query(`SELECT id, coalesce(data->>'name', id) AS name FROM legacy_records WHERE collection = 'clients.customers' AND deleted_at IS NULL ORDER BY 2 LIMIT 2000`); }
  async customerExists(id: string, q: Q = this.ds): Promise<boolean> {
    return (await q.query(`SELECT 1 FROM legacy_records WHERE collection = 'clients.customers' AND id = $1 AND deleted_at IS NULL`, [id])).length > 0;
  }
  /** سعر التوريد الساري للعميل والصنف يوم التاريخ (أحدث سريان لحد التاريخ) */
  async supplyPrice(customerId: string, itemId: string, date: string, q: Q = this.ds): Promise<string | null> {
    return (await q.query(`SELECT price::text AS p FROM supply_prices WHERE customer_id = $1 AND item_id = $2 AND status = 'سارية' AND valid_from <= $3::date ORDER BY valid_from DESC LIMIT 1`, [customerId, itemId, date]))[0]?.p ?? null;
  }
  async movementPrefix(q: Q = this.ds): Promise<string> {
    const r = (await q.query(`SELECT data->>'movementPrefix' AS p FROM docs WHERE key = 'warehouses.settings'`))[0];
    return r?.p || 'MV-';
  }

  // ---- أرصدة (نفس قواعد wh_balance: وارد/تسوية بالزيادة +، منصرف/تسوية بالنقص/تحويل من المخزن −، تحويل إلى المخزن +)
  /** إجمالي رصيد الصنف على كل المخازن (التحويل صافيه صفر) */
  async totalQty(itemId: string, q: Q = this.ds): Promise<string> {
    const r = await q.query(`SELECT coalesce(sum(CASE WHEN data->>'type' IN ('in','adjust_in') THEN (data->>'qty')::numeric
        WHEN data->>'type' IN ('out','adjust_out') THEN -(data->>'qty')::numeric ELSE 0 END), 0)::text AS t
      FROM legacy_records WHERE collection = 'warehouses.movements' AND deleted_at IS NULL AND data->>'itemId' = $1`, [itemId]);
    return r[0].t;
  }
  async locationQty(itemId: string, locationId: string, q: Q = this.ds): Promise<string> {
    return (await q.query(`SELECT wh_balance($1, $2)::text AS b`, [itemId, locationId]))[0].b;
  }
  /** أرصدة كل الأصناف: في مخزن واحد، أو الإجمالي (locationId = null) */
  async balancesByItem(locationId: string | null, q: Q = this.ds): Promise<{ item_id: string; qty: string }[]> {
    return q.query(`SELECT data->>'itemId' AS item_id, coalesce(sum(CASE
        WHEN $1::text IS NULL THEN CASE WHEN data->>'type' IN ('in','adjust_in') THEN (data->>'qty')::numeric WHEN data->>'type' IN ('out','adjust_out') THEN -(data->>'qty')::numeric ELSE 0 END
        WHEN data->>'type' IN ('in','adjust_in') AND coalesce(data->>'locationId','') = $1 THEN (data->>'qty')::numeric
        WHEN data->>'type' IN ('out','adjust_out') AND coalesce(data->>'locationId','') = $1 THEN -(data->>'qty')::numeric
        WHEN data->>'type' = 'transfer' AND coalesce(data->>'locationId','') = $1 THEN -(data->>'qty')::numeric
        WHEN data->>'type' = 'transfer' AND coalesce(data->>'toLocationId','') = $1 THEN (data->>'qty')::numeric
        ELSE 0 END), 0)::text AS qty
      FROM legacy_records WHERE collection = 'warehouses.movements' AND deleted_at IS NULL AND data->>'itemId' IS NOT NULL GROUP BY 1`, [locationId]);
  }
  /** حركات صنف واحد بنفس الترتيب الزمني — لبناء طبقات FIFO */
  async itemMovements(itemId: string, q: Q = this.ds): Promise<{ id: string; type: string; item_id: string; qty: string; location_id: string; to_location_id: string; unit_cost: string | null; date: string }[]> {
    return q.query(`SELECT id, data->>'type' AS type, data->>'itemId' AS item_id, coalesce(data->>'qty','0') AS qty, coalesce(data->>'locationId','') AS location_id,
        coalesce(data->>'toLocationId','') AS to_location_id, nullif(data->>'unitCost','') AS unit_cost, coalesce(nullif(data->>'date',''), '0000-01-01') AS date
      FROM legacy_records WHERE collection = 'warehouses.movements' AND deleted_at IS NULL AND data->>'itemId' = $1
      ORDER BY coalesce(nullif(data->>'date',''), '0000-01-01'), coalesce((substring(id from '(\\d+)\\s*$'))::bigint, 0), id`, [itemId]);
  }
  /** كل حركات المخازن لحد تاريخ (شامل) بترتيب زمني ثابت (التاريخ ثم رقم الحركة) — لإعادة بناء التقييم في تاريخ سابق (باك لوج #5). قراءة فقط. */
  async movementsUpTo(asOf: string, q: Q = this.ds): Promise<{ id: string; type: string; item_id: string; qty: string; location_id: string; to_location_id: string; unit_cost: string | null; date: string }[]> {
    return q.query(`SELECT id, data->>'type' AS type, data->>'itemId' AS item_id, coalesce(data->>'qty','0') AS qty, coalesce(data->>'locationId','') AS location_id,
        coalesce(data->>'toLocationId','') AS to_location_id, nullif(data->>'unitCost','') AS unit_cost, coalesce(nullif(data->>'date',''), '0000-01-01') AS date
      FROM legacy_records WHERE collection = 'warehouses.movements' AND deleted_at IS NULL AND data->>'itemId' IS NOT NULL
        AND (coalesce(nullif(data->>'date',''), '0000-01-01') <= $1)
      ORDER BY coalesce(nullif(data->>'date',''), '0000-01-01'), coalesce((substring(id from '(\\d+)\\s*$'))::bigint, 0), id`, [asOf]);
  }
  /** الرقم التسلسلي التالي لحركة (أكبر رقم في آخر المعرّف + 1) — جوه قفل الكتابة العام فمفيش فجوات ولا تكرار */
  async nextMovementNo(q: Q): Promise<number> {
    const r = await q.query(`SELECT coalesce(max((substring(id from '(\\d+)\\s*$'))::bigint), 0)::text AS n FROM legacy_records WHERE collection = 'warehouses.movements'`);
    return Number(r[0].n) + 1;
  }
  // ---- الجرد
  newId(em: Tx): Promise<string> { return em.query(`SELECT gen_random_uuid() AS id`).then((r) => r[0].id); }
  counts(): Promise<(CountRow & { lines: number; counted: number })[]> {
    return this.ds.query(`SELECT ${InventoryRepository.COUNT}, (SELECT count(*)::int FROM stock_count_lines l WHERE l.count_id = c.id) AS lines,
      (SELECT count(*)::int FROM stock_count_lines l WHERE l.count_id = c.id AND l.counted_qty IS NOT NULL) AS counted FROM stock_counts c ORDER BY created_at DESC LIMIT 2000`);
  }
  async count(id: string, em?: Tx, lock = false): Promise<CountRow | null> {
    return (await this.m(em).query(`SELECT ${InventoryRepository.COUNT} FROM stock_counts WHERE id::text = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]))[0] ?? null;
  }
  lines(countId: string, em?: Tx): Promise<LineRow[]> {
    return this.m(em).query(`SELECT l.id, l.count_id, l.item_id, l.system_qty::text AS system_qty, l.counted_qty::text AS counted_qty, l.adjustment_id::text AS adjustment_id, a.status AS adjustment_status
      FROM stock_count_lines l LEFT JOIN stock_adjustments a ON a.id = l.adjustment_id WHERE l.count_id::text = $1 ORDER BY l.item_id`, [countId]);
  }
  async insertCount(em: Tx, id: string, c: { code: string; location: string; date: string; notes: string | null; by: string }): Promise<void> {
    await em.query(`INSERT INTO stock_counts (id, code, location_id, count_date, notes, created_by) VALUES ($1, $2, $3, $4, $5, $6)`, [id, c.code, c.location, c.date, c.notes, c.by]);
  }
  async insertLine(em: Tx, countId: string, itemId: string, systemQty: string): Promise<void> {
    await em.query(`INSERT INTO stock_count_lines (count_id, item_id, system_qty) VALUES ($1, $2, $3)`, [countId, itemId, systemQty]);
  }
  async setCounted(em: Tx, countId: string, itemId: string, qty: string): Promise<number> {
    const r = await em.query(`UPDATE stock_count_lines SET counted_qty = $3 WHERE count_id::text = $1 AND item_id = $2 RETURNING id`, [countId, itemId, qty]);
    return r.length;
  }
  async linkAdjustment(em: Tx, lineId: string, adjustmentId: string): Promise<void> {
    await em.query(`UPDATE stock_count_lines SET adjustment_id = $2 WHERE id::text = $1`, [lineId, adjustmentId]);
  }
  async updateCount(em: Tx, id: string, set: Record<string, unknown>): Promise<void> {
    const k = Object.keys(set);
    await em.query(`UPDATE stock_counts SET ${k.map((x, i) => `${x} = $${i + 2}`).join(', ')}, rev = rev + 1, updated_at = now() WHERE id::text = $1`, [id, ...k.map((x) => set[x])]);
  }
  async bumpRev(em: Tx, id: string): Promise<void> {
    await em.query(`UPDATE stock_counts SET rev = rev + 1, updated_at = now() WHERE id::text = $1`, [id]);
  }
}
