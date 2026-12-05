import { adminToken, createTestApp, sync, TestApp } from './app';
import { WarehousesRepository } from '../src/warehouses/warehouses.repository';
import { cutoverModule } from '../src/cutover/module-cutover';
import { WAREHOUSES } from '../src/cutover/parties-cutover';

/**
 * 11.8: رصيد المخازن بتجميعة واحدة (WarehousesRepository.balances) = الدالتين wh_balance / wh_reserved لكل زوج (صنف، مخزن) بالظبط —
 * قبل نقل المخازن (records) وبعده (wh_movements)، بالتحويلات والتسويات والمحجوز.
 */
describe('11.8 warehouse balances: one aggregate = wh_balance / wh_reserved per pair', () => {
  let t: TestApp; let admin: string;
  beforeAll(async () => { t = await createTestApp(); admin = await adminToken(t); }, 60_000);
  afterAll(async () => t?.close());
  const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  it('same rows before and after the cutover', async () => {
    const rows: unknown[] = [up('warehouses.locations', 'l1', { name: 'A' }), up('warehouses.locations', 'l2', { name: 'B' })];
    for (let i = 0; i < 12; i++) rows.push(up('warehouses.items', `it${i}`, { code: `I${i}`, name: `صنف ${i}`, unit: 'قطعة' }));
    let n = 0; const mv = (s: Record<string, unknown>) => rows.push(up('warehouses.movements', `MV-${String(n++).padStart(4, '0')}`, { date: '2026-11-01', ...s }));
    for (let i = 0; i < 12; i++) mv({ type: 'in', itemId: `it${i}`, locationId: 'l1', qty: 10 + i + 0.25 * (i % 3) });
    for (let i = 0; i < 12; i += 2) mv({ type: 'transfer', itemId: `it${i}`, locationId: 'l1', toLocationId: 'l2', qty: 3 });
    for (let i = 0; i < 12; i += 3) mv({ type: 'out', itemId: `it${i}`, locationId: 'l1', qty: 1.5 });
    for (let i = 1; i < 12; i += 4) mv({ type: 'adjust_out', itemId: `it${i}`, locationId: 'l1', qty: 2 });
    for (let i = 1; i < 12; i += 5) mv({ type: 'adjust_in', itemId: `it${i}`, locationId: 'l2', qty: 4 });
    mv({ type: 'transfer', itemId: 'it4', locationId: 'l2', toLocationId: 'l1', qty: 1 });
    for (const r of rows) { const s = await sync(t, admin, { changes: [r] }); if (s.status !== 200) throw new Error(JSON.stringify(s.body)); }
    await t.ds.query(`INSERT INTO stock_reservations (item_id, location_id, qty, source_type, source_id) VALUES ('it2', 'l1', 1.5, 'test', 'R1'), ('it4', 'l2', 0.5, 'test', 'R2')`);
    type B = { item_id: string; location_id: string; balance: string; reserved: string };
    const k = (x: B) => `${x.item_id}|${x.location_id}|${x.balance}|${x.reserved}`;
    const cmp = async (label: string) => {
      const old: B[] = await t.ds.query(`WITH pairs AS (
          SELECT DISTINCT data->>'itemId' AS item_id, coalesce(data->>'locationId', '') AS location_id FROM legacy_records WHERE collection = 'warehouses.movements' AND deleted_at IS NULL
          UNION SELECT DISTINCT data->>'itemId', data->>'toLocationId' FROM legacy_records WHERE collection = 'warehouses.movements' AND deleted_at IS NULL AND data->>'type' = 'transfer')
        SELECT item_id, location_id, wh_balance(item_id, location_id)::text AS balance, wh_reserved(item_id, location_id)::text AS reserved FROM pairs`);
      const now = await t.app.get(WarehousesRepository).balances();
      expect([label, now.map(k).sort()]).toEqual([label, old.map(k).sort()]);
      expect(old.length).toBeGreaterThan(15);
      expect([label, now.filter((x) => x.reserved !== '0').length]).toEqual([label, 2]);
    };
    await cmp('records');
    await cutoverModule(t.ds, WAREHOUSES, 'test', 'execute');
    expect((await t.ds.query(`SELECT 1 FROM module_cutover WHERE collection = 'warehouses.movements'`)).length).toBe(1);
    await cmp('cutover');
  }, 120_000);
});
