import { OperatingCostCenters1770500000000 } from '../src/migrations/1770500000000-OperatingCostCenters';
import { adminToken, bearer, createTestApp, dropEntry, newUser, sync, TestApp } from './app';

/** مراكز التكلفة التشغيلية: الدليل، والمراكز الأساسية، وتوجيه المركز حسب البند، والإجمالي الواحد لصفحة التكاليف */
describe('operating cost centers and the single cost total', () => {
  let t: TestApp; let admin: string; let maker: string; let k = 0;
  const G = '/api/v1/gl', E = '/api/v1/general-expenses';
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `op-key-${++k}`).send(body);
  const get = async (path: string, tok = admin) => (await t.http().get(path).set(bearer(tok))).body;
  let acc: Record<string, { id: string; name: string; typeLabel: string; normalSide: string; requiresCostCenter: boolean }> = {};
  let cc: Record<string, { id: string; name: string; kind: string; kindLabel: string }> = {};
  const load = async () => {
    acc = Object.fromEntries((await get(`${G}/accounts`)).rows.map((r: { code: string }) => [r.code, r]));
    cc = Object.fromEntries((await get(`${G}/cost-centers`)).rows.map((r: { code: string }) => [r.code, r]));
  };
  const draft = (code: string, amount: string, over: Record<string, unknown> = {}) => post(E, { expenseDate: '2027-02-01', description: `سند ${code}`, accountId: acc[code].id, payMethod: 'cash', docType: 'receipt', lines: [{ description: 'بند', quantity: '1', unitPrice: amount }], ...over }, maker);
  const approve = async (code: string, amount: string, over: Record<string, unknown> = {}) => {
    const d = (await draft(code, amount, over)).body, s = await post(`${E}/${d.id}/submit`, { rev: d.rev }, maker);
    expect([code, s.status, s.body.message]).toEqual([code, 200, undefined]);
    expect((await post(`${E}/${d.id}/approve`, { rev: s.body.rev })).status).toBe(200);
    return s.body;
  };

  beforeAll(async () => {
    t = await createTestApp(); admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      { collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { name: 'برج النيل', code: 'PRJ-001', budget: 10000 } },
      { collection: 'projects', id: 'p2', op: 'upsert', baseRev: 0, set: { name: 'برج الشروق', code: 'PRJ-002' } }] })).status).toBe(200);
    maker = (await newUser(t, admin, 'op_maker', 'admin')).token;
    await post(`${G}/accounts/load-template`); await post(`${G}/expense-items/sync`); await post(`${G}/cost-centers/sync-projects`); await post(`${G}/fiscal-years`, { year: 2027 });
    await load();
    await t.ds.query(`INSERT INTO gl_journals (id, date, status, source, total, created_by) VALUES ('op-open', '2027-01-01', 'draft', 'manual', 100000, gen_random_uuid())`);
    await t.ds.query(`INSERT INTO gl_journal_lines (journal_id, line_no, account_id, debit, credit) VALUES ('op-open', 1, $1, 100000, 0), ('op-open', 2, $2, 0, 100000)`, [acc['1211'].id, acc['3111'].id]);
    await t.ds.query(`UPDATE gl_journals SET status = 'posted', number = 'OP-OPEN', posted_by = gen_random_uuid(), posted_at = now() WHERE id = 'op-open'`);
  });
  afterAll(async () => t?.close());

  it('chart: branch 5 covers operations, supply cost accounts, optional center on general income, contra sides', () => {
    expect([acc['5'].name, acc['5'].typeLabel, acc['5172'].name, acc['5173'].name, acc['5172'].requiresCostCenter]).toEqual(['تكاليف المشروعات والتشغيل', 'تكاليف', 'تكلفة عقود التوريدات', 'نقل وشحن التوريدات', true]);
    expect(['4214', '4215', '4216', '4217', '4218'].map((c) => acc[c].requiresCostCenter)).toEqual([false, true, false, false, false]);
    expect(['112', '1121', '1122', '1123', '1124', '1125', '1229'].map((c) => acc[c].normalSide)).toEqual(Array(7).fill('credit'));
  });

  it('centers: clear kinds and one base center of each, also through the migration, without duplicates', async () => {
    expect(['ADM', 'EQP', 'OPS', 'TRD', 'PRJ-001'].map((c) => [cc[c].name, cc[c].kindLabel])).toEqual([['الإدارة العامة', 'الإدارة العامة'], ['أسطول المعدات والورشة', 'أسطول المعدات والورشة'],
      ['التشغيل المشترك والمخزن المركزي', 'التشغيل المشترك'], ['التوريدات والمبيعات', 'عقد توريد / توريدات'], ['برج النيل', 'مشروع مقاولة']]);
    const extra = await post(`${G}/cost-centers`, { code: 'SC-1', name: 'عقد توريد خرسانة', kind: 'supply' });
    expect([extra.status, extra.body.kindLabel]).toEqual([201, 'عقد توريد / توريدات']);
    // نظام قديم: الاسم القديم للمعدات، ومن غير المراكز الجديدة، والاسم اللي المستخدم غيّره مايتلمسش
    await t.ds.query(`DELETE FROM cost_centers WHERE code IN ('OPS', 'TRD', 'SC-1')`);
    await t.ds.query(`UPDATE cost_centers SET name = 'المعدات والسيارات' WHERE code = 'EQP'`);
    await t.ds.query(`DELETE FROM gl_expense_items WHERE account_id IN (SELECT id FROM gl_accounts WHERE code IN ('5172', '5173'))`);
    await t.ds.query(`DELETE FROM gl_accounts WHERE code IN ('5172', '5173')`);
    await t.ds.query(`UPDATE gl_accounts SET name = 'تكاليف المشروعات' WHERE code = '5'`);
    await t.ds.query(`UPDATE gl_accounts SET requires_cost_center = true WHERE code = '4214'`);
    const eqp = cc['EQP'].id, q = t.ds.createQueryRunner();
    try { await new OperatingCostCenters1770500000000().up(q); await new OperatingCostCenters1770500000000().up(q); } finally { await q.release(); }
    await load();
    expect([cc['EQP'].id, cc['EQP'].name, cc['OPS'].kind, cc['TRD'].kind, Object.keys(cc).length]).toEqual([eqp, 'أسطول المعدات والورشة', 'shared', 'supply', 6]);
    expect([acc['5'].name, acc['5172'].name, acc['5173'].name, acc['4214'].requiresCostCenter]).toEqual(['تكاليف المشروعات والتشغيل', 'تكلفة عقود التوريدات', 'نقل وشحن التوريدات', false]);
    await t.ds.query(`UPDATE gl_accounts SET name = 'تكاليف الشركة' WHERE code = '5'`);
    const q2 = t.ds.createQueryRunner(); try { await new OperatingCostCenters1770500000000().up(q2); } finally { await q2.release(); }
    expect((await t.ds.query(`SELECT name FROM gl_accounts WHERE code = '5'`))[0].name).toBe('تكاليف الشركة');
    expect((await post(`${G}/cost-centers/sync-projects`)).body.created).toBe(0);
  });

  it('the item decides which centers are allowed, and shared costs go to the shared center on their own', async () => {
    const items = (await get(`${E}/options`)).items as { code: string; centerKinds: string[] | null; centerAuto: string | null }[];
    const rule = (c: string) => { const i = items.find((x) => x.code === c)!; return [i.centerKinds, i.centerAuto]; };
    expect(['5151', '5156', '5133', '5172', '5211', '6121'].map(rule)).toEqual([[['project'], null], [['project', 'shared'], null], [['project', 'equipment'], null], [['project', 'supply'], null], [null, 'shared'], [null, 'admin']]);
    for (const [code, center] of [['5151', 'EQP'], ['5151', 'OPS'], ['5133', 'TRD'], ['5172', 'EQP']]) {
      const r = await draft(code, '10', { costCenterId: cc[center].id });
      expect([code, center, r.status, r.body.code]).toEqual([code, center, 400, 'CENTER_NOT_ALLOWED']);
    }
    const shared = (await draft('5211', '10')).body;
    expect(shared.costCenterName).toBe('التشغيل المشترك والمخزن المركزي');
    const free = (await draft('5133', '10')).body;
    const no = await post(`${E}/${free.id}/submit`, { rev: free.rev }, maker);
    expect([no.status, no.body.code]).toEqual([400, 'PROJECT_REQUIRED']);
  });

  it('one total: projects + operating centers = the page, the categories, and nothing counted twice', async () => {
    await approve('5151', '3000', { projectId: 'p1' });
    await approve('5151', '1000', { projectId: 'p2' });
    await approve('5133', '500', { costCenterId: cc['EQP'].id });
    await approve('5172', '700', { costCenterId: cc['TRD'].id });
    await approve('5211', '400');
    await approve('6121', '200');
    const a = await get('/api/v1/project-cost/analysis'), comp = await get('/api/v1/project-cost');
    expect(a.totals).toMatchObject({ cost: '5600.000000', projects: '4000.000000', centers: '1600.000000', budget: '10000.000000', remaining: '7000.000000' });
    expect(Number(comp.totals.new.total)).toBe(4000);
    expect(comp.cols.some((c: { key: string }) => c.key === 'advances')).toBe(false);
    const sum = (xs: { [x: string]: string }[], f: string) => xs.reduce((n, x) => n + Number(x[f]), 0);
    expect(sum(a.categories, 'amount')).toBe(5600);
    expect(a.centers.map((c: { code: string; cost: string }) => [c.code, c.cost])).toEqual([['EQP', '500.000000'], ['OPS', '400.000000'], ['TRD', '700.000000']]);
    // التوزيع: الإداري 200 + المشترك 400 على المشاريع بنسبة 3:1، والإجمالي بعد التوزيع = التكلفة + الإداري بس
    expect([a.pool, a.rows.map((r: { id: string; share: string }) => [r.id, r.share]), a.totals.withShare]).toEqual(['600.000000', [['p1', '450.000000'], ['p2', '150.000000']], '5800.000000']);
    // الفترة بتتطبق على التكلفة والأستاذ مع بعض
    const none = await get('/api/v1/project-cost/analysis?from=2028-01-01&to=2028-12-31');
    expect([none.totals.cost, none.totals.ledger, none.pool]).toEqual(['0.000000', '0.000000', '0.000000']);
  });

  it('the ledger column covers every group 5 line, and the difference is what is not posted yet', async () => {
    await dropEntry(t, 'expense-item', (await approve('5134', '90', { costCenterId: cc['EQP'].id })).id);
    const a = await get('/api/v1/project-cost/analysis'), l = await get(`${G}/cost-ledger/summary`);
    expect(Number(a.totals.ledger)).toBe(Number(l.total));
    expect(Number(a.totals.cost) - Number(a.totals.ledger)).toBe(Number(a.totals.difference));
    expect([Number(a.totals.cost), Number(a.totals.difference)]).toEqual([5690, 90]);
    expect(l.reconciliation.balanced).toBe(true);
  });

  it('a user limited to one project sees that project only', async () => {
    const u = await newUser(t, admin, 'op_scoped', 'custom', { pages: [{ page: 'costs', view: true, add: false, edit: false, delete: false }], projectScope: ['p1'] });
    const a = await get('/api/v1/project-cost/analysis', u.token);
    expect([a.rows.map((r: { id: string }) => r.id), a.centers, a.totals.cost, a.rows[0].share]).toEqual([['p1'], [], '3000.000000', '450.000000']);
  });
});
