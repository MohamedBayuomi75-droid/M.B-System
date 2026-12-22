import { adminToken, bearer, createTestApp, sync, TestApp } from './app';
import { ChartSidesAndOtherExpenses1769600000000 } from '../src/migrations/1769600000000-ChartSidesAndOtherExpenses';

/** اختيار خزنة/بنك بعينه في المصروف العام، مفتاح المصروف المقدم، طبيعة الحسابات المقابلة، وفرع 65 */
describe('general expense treasury choice and chart sides', () => {
  let t: TestApp;
  let admin: string;
  let k = 0;
  const E = '/api/v1/general-expenses';
  const G = '/api/v1/gl';
  const post = (path: string, body: Record<string, unknown> = {}) => t.http().post(path).set(bearer(admin)).set('Idempotency-Key', `gts-key-${++k}`).send(body);
  const get = (path: string) => t.http().get(path).set(bearer(admin));
  let acc: Record<string, { id: string; name: string; normalSide: string; type: string; systemKey: string | null }> = {};
  const load = async () => { acc = Object.fromEntries(((await get(`${G}/accounts`)).body.rows as { code: string }[]).map((r) => [r.code, r])) as unknown as typeof acc; };
  const body = (over: Record<string, unknown> = {}) => ({ expenseDate: '2027-02-01', description: 'إيجار', accountId: acc['6121'].id, payMethod: 'bank', docType: 'none', lines: [{ description: 'إيجار', quantity: '1', unitPrice: '1000' }], ...over });
  const lines = async (id: string) => ((await get(`${E}/${id}/preview`)).body.lines as { accountCode: string }[]).map((l) => l.accountCode);

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    await sync(t, admin, { changes: [{ collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { name: 'برج', code: 'PRJ-001' } }] });
    expect((await post(`${G}/accounts/load-template`)).status).toBe(201);
    expect((await post(`${G}/expense-items/sync`)).status).toBe(201);
    expect((await post(`${G}/cost-centers/sync-projects`)).status).toBe(201);
    expect((await post(`${G}/fiscal-years`, { year: 2027 })).status).toBe(201);
    await load();
    expect((await post(`${G}/accounts`, { code: '1215', name: 'بنك تاني', parentId: acc['121'].id })).status).toBe(201);
    await load();
    expect((await post(`${G}/treasuries`, { code: 'BNK-2', name: 'البنك التاني', kind: 'bank', accountId: acc['1215'].id })).status).toBe(201);
    expect((await post(`${G}/treasuries`, { code: 'CSH-1', name: 'الرئيسية', kind: 'cash', accountId: acc['1211'].id })).status).toBe(201);
  });
  afterAll(async () => t?.close());

  it('the expense is credited to the chosen bank, and to the default one when none is chosen', async () => {
    const o = (await get(`${E}/options`)).body;
    expect(o.treasuries.map((x: { accountCode: string; kind: string }) => [x.accountCode, x.kind])).toEqual(expect.arrayContaining([['1215', 'bank'], ['1211', 'cash']]));
    const chosen = await post(E, body({ payAccountId: acc['1215'].id }));
    expect(chosen.status).toBe(201);
    expect(chosen.body.payAccountId).toBe(acc['1215'].id);
    expect(await lines(chosen.body.id)).toEqual(['6121', '1215']);
    expect(await lines((await post(E, body())).body.id)).toEqual(['6121', '1213']);
  });

  it('only an active treasury of the matching kind is accepted', async () => {
    for (const bad of [acc['1211'].id, acc['6121'].id, 'nope']) expect((await post(E, body({ payAccountId: bad }))).status).toBe(400);
    expect((await post(E, body({ payMethod: 'credit', creditAccountId: acc['2242'].id, payAccountId: acc['1215'].id }))).status).toBe(400);
  });

  it('prepaid expenses find their account by a stable key, not by the code number', async () => {
    expect(acc['1246'].systemKey).toBe('asset.prepaid');
    const d = await post(E, body({ prepaidMonths: 3, payAccountId: acc['1215'].id }));
    await t.ds.query(`UPDATE gl_accounts SET code = '12460' WHERE code = '1246'`);
    expect(await lines(d.body.id)).toEqual(['12460', '1215']);
    await t.ds.query(`UPDATE gl_accounts SET code = '1246' WHERE code = '12460'`);
  });

  it('contra accounts show their real side; subcontractor advances and branch 65 exist', async () => {
    expect(['1121', '1229', '3133', '1211', '2211'].map((c) => acc[c].normalSide)).toEqual(['credit', 'credit', 'debit', 'debit', 'credit']);
    expect([acc['1243'].name, acc['1249'].name]).toEqual(['دفعات مقدمة للموردين', 'دفعات مقدمة لمقاولي الباطن']);
    expect(['65', '651', '6511', '6512', '6513', '6514'].every((c) => acc[c]?.type === 'expense')).toBe(true);
    expect(['6414', '6415', '6416', '6417'].some((c) => acc[c])).toBe(false);
  });

  it('the migration upgrades a chart loaded before it, keeping account ids, and is safe to repeat', async () => {
    const moved = acc['6511'].id;
    await t.ds.query(`UPDATE gl_accounts SET code = '6414', parent_id = (SELECT id FROM gl_accounts WHERE code = '641') WHERE code = '6511'`);
    await t.ds.query(`DELETE FROM gl_accounts WHERE code = '1249'`);
    await t.ds.query(`UPDATE gl_accounts SET name = 'دفعات مقدمة للموردين ومقاولي الباطن' WHERE code = '1243'`);
    await t.ds.query(`UPDATE gl_accounts SET system_key = NULL WHERE code = '1246'`);
    const q = t.ds.createQueryRunner();
    try {
      await new ChartSidesAndOtherExpenses1769600000000().up(q);
      await new ChartSidesAndOtherExpenses1769600000000().up(q);
    } finally { await q.release(); }
    await load();
    expect(acc['6511'].id).toBe(moved);
    expect(acc['1249']).toBeTruthy();
    expect(acc['1243'].name).toBe('دفعات مقدمة للموردين');
    expect(acc['1246'].systemKey).toBe('asset.prepaid');
  });
});
