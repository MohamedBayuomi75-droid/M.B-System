import { FixedAssetsGuarantees1770600000000 } from '../src/migrations/1770600000000-FixedAssetsGuarantees';
import { adminToken, bearer, createTestApp, newUser, onOneConnection, sync, TestApp } from './app';

/** الدفعة 5: سجل الأصول الثابتة، وتشغيل الإهلاك الشهري، والبيع والاستبعاد — بقيودهم */
describe('fixed assets: register, monthly depreciation, disposal', () => {
  let t: TestApp; let admin: string; let maker: string; let k = 0;
  const G = '/api/v1/gl', F = '/api/v1/fixed-assets';
  const post = (path: string, body: Record<string, unknown> = {}, tok = maker, key = `fa-key-${++k}`) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', key).send(body);
  const get = async (path: string, tok = admin) => (await t.http().get(path).set(bearer(tok))).body;
  const patch = (path: string, body: Record<string, unknown>, tok = maker) => t.http().patch(path).set(bearer(tok)).send(body);
  let acc: Record<string, string> = {}, cc: Record<string, string> = {}, cash = '';
  const lines = async (type: string, id: string) => (await t.ds.query(`SELECT a.code || '|' || l.debit::numeric(20,6) || '|' || l.credit::numeric(20,6) || '|' || coalesce(c.code, '') || '|' || coalesce(l.party_id, '') AS x, j.status, to_char(j.date, 'YYYY-MM-DD') AS date
    FROM gl_journals j JOIN gl_journal_lines l ON l.journal_id = j.id JOIN gl_accounts a ON a.id = l.account_id LEFT JOIN cost_centers c ON c.id = l.cost_center_id WHERE j.source_type = $1 AND j.source_id = $2 ORDER BY l.line_no`, [type, id])) as { x: string; status: string; date: string }[];
  const available = async () => (await get(`${G}/treasuries/options`)).rows.find((r: { id: string }) => r.id === cash).available as string;
  const base = (over: Record<string, unknown> = {}) => ({ name: 'حفار', category: 'equipment', acquireDate: '2027-01-10', cost: '1000', salvage: '100', lifeMonths: 7, costCenterId: cc['EQP'], fund: 'treasury', treasuryId: cash, ...over });
  const asset = async (over: Record<string, unknown> = {}, approve = true) => {
    const r = await post(F, base(over)); expect([r.status, r.body.message]).toEqual([201, undefined]);
    if (!approve) return r.body;
    const a = await post(`${F}/${r.body.id}/approve`, { rev: r.body.rev }, admin); expect([a.status, a.body.message]).toEqual([200, undefined]);
    return a.body;
  };
  const runMonth = async (month: string) => {
    const r = await post(`${F}/depreciation/runs`, { month }); expect([month, r.status, r.body.message]).toEqual([month, 201, undefined]);
    const a = await post(`${F}/depreciation/runs/${r.body.id}/approve`, { rev: r.body.rev }, admin); expect([a.status, a.body.message]).toEqual([200, undefined]);
    return a.body;
  };

  beforeAll(async () => {
    t = await createTestApp(); admin = await adminToken(t);
    const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set });
    expect((await sync(t, admin, { changes: [up('projects', 'p1', { name: 'برج النيل', code: 'PRJ-001' }), up('equipment', 'e1', { name: 'حفار كات' }), up('ledger.suppliers', 's1', { name: 'مورد معدات' }), up('ledger.suppliers', 's2', { name: 'موقوف' })] })).status).toBe(200);
    maker = (await newUser(t, admin, 'fa_maker', 'admin')).token;
    await post(`${G}/accounts/load-template`); await post(`${G}/expense-items/sync`); await post(`${G}/cost-centers/sync-projects`); await post(`${G}/fiscal-years`, { year: 2027 });
    acc = Object.fromEntries((await get(`${G}/accounts`)).rows.map((r: { code: string; id: string }) => [r.code, r.id]));
    cc = Object.fromEntries((await get(`${G}/cost-centers`)).rows.map((r: { code: string; id: string }) => [r.code, r.id]));
    await t.ds.query(`INSERT INTO gl_journals (id, date, status, source, total, created_by) VALUES ('fa-open', '2027-01-01', 'draft', 'manual', 50000, gen_random_uuid())`);
    await t.ds.query(`INSERT INTO gl_journal_lines (journal_id, line_no, account_id, debit, credit) VALUES ('fa-open', 1, $1, 50000, 0), ('fa-open', 2, $2, 0, 50000)`, [acc['1211'], acc['3111']]);
    await t.ds.query(`UPDATE gl_journals SET status = 'posted', number = 'FA-OPEN', posted_by = gen_random_uuid(), posted_at = now() WHERE id = 'fa-open'`);
    cash = (await post(`${G}/treasuries`, { name: 'الخزنة', kind: 'cash', accountId: acc['1211'], code: 'T1' })).body.id;
    for (const d of ['asset-acquisition', 'asset-depreciation', 'asset-disposal']) expect([d, (await post(`${G}/posting/templates/${d}/approve`, { note: 'مراجعة' }, admin)).status]).toEqual([d, 201]);
  });
  afterAll(async () => t?.close());

  it('the migration puts the account keys on an existing chart, twice without duplicates', async () => {
    await t.ds.query(`UPDATE gl_accounts SET system_key = NULL WHERE code IN ('1112', '5136', '1251')`);
    await t.ds.query(`DELETE FROM gl_expense_items WHERE account_id IN (SELECT id FROM gl_accounts WHERE code = '2216')`);
    await t.ds.query(`DELETE FROM gl_accounts WHERE code = '2216'`);
    const q = t.ds.createQueryRunner(), m = new FixedAssetsGuarantees1770600000000();
    try { await m.accounts(q); await m.accounts(q); } finally { await q.release(); }
    expect((await t.ds.query(`SELECT code, system_key AS k FROM gl_accounts WHERE code IN ('1112', '5136', '1251', '2216') ORDER BY code`)).map((r: { code: string; k: string }) => `${r.code}:${r.k}`)).toEqual(['1112:asset.equipment', '1251:guarantees.tender', '2216:ap.assets', '5136:cost.depreciation']);
  });

  it('403 before 400 and 404 on every endpoint for a user without the page', async () => {
    const u = (await newUser(t, admin, 'fa_none', 'custom')).token, id = '00000000-0000-4000-8000-000000000001';
    for (const p of ['', '/options', '/depreciation/preview', '/depreciation/runs', `/depreciation/runs/${id}`, `/${id}`, `/${id}/disposal-preview`]) expect([p, (await t.http().get(F + p).set(bearer(u))).status]).toEqual([p, 403]);
    for (const p of ['', '/depreciation/runs', ...['approve', 'reject', 'cancel'].flatMap((x) => [`/${id}/${x}`, `/depreciation/runs/${id}/${x}`, `/disposals/${id}/${x}`]), `/${id}/disposals`]) expect([p, (await post(F + p, {}, u)).status]).toEqual([p, 403]);
    expect((await patch(`${F}/${id}`, {}, u)).status).toBe(403);
  });

  it('input rules: no built-in rate, one method, supplier, center, funds', async () => {
    const code = async (over: Record<string, unknown>) => { const r = await post(F, base(over)); return [r.status, r.body.code]; };
    expect(await code({ lifeMonths: undefined })).toEqual([400, 'METHOD_REQUIRED']);
    expect(await code({ annualRate: '20' })).toEqual([400, 'ONE_METHOD']);
    expect(await code({ salvage: '1001' })).toEqual([400, 'BAD_AMOUNT']);
    expect(await code({ acquireDate: '2027-02-31' })).toEqual([400, 'BAD_DATES']);
    expect(await code({ depreciationFrom: '2026-12' })).toEqual([400, 'BAD_DATES']);
    expect(await code({ costCenterId: 'x' })).toEqual([400, 'BAD_CENTER']);
    expect(await code({ equipmentId: 'x' })).toEqual([400, 'UNKNOWN_EQUIPMENT']);
    expect(await code({ fund: 'credit' })).toEqual([400, 'UNKNOWN_SUPPLIER']);
    expect(await code({ treasuryId: undefined })).toEqual([400, 'TREASURY_REQUIRED']);
    expect(await code({ cost: '50000.01' })).toEqual([409, 'INSUFFICIENT_FUNDS']);
    expect((await post('/api/v1/party-status/supplier/s2/deactivate', { reason: 'إيقاف التعامل' }, admin)).status).toBeLessThan(300);
    expect(await code({ fund: 'credit', supplierId: 's2' })).toEqual([409, 'PARTY_INACTIVE']);
    expect((await get(F)).rows).toEqual([]);
    expect((await t.ds.query(`SELECT count(*)::int AS n FROM document_counters WHERE scope = 'fixed-asset' AND last_value > 0`).catch(() => [{ n: 0 }]))[0].n).toBe(0);
  });

  let a1: { id: string; code: string; rev: number };
  it('approval by someone else posts the purchase; the treasury goes down; the card is then locked', async () => {
    const key = 'fa-same-key', first = await post(F, base({ equipmentId: 'e1' }), maker, key), again = await post(F, base({ equipmentId: 'e1' }), maker, key);
    expect([first.body.code, first.body.status, again.body.id === first.body.id]).toEqual(['FA-00001', 'بانتظار الاعتماد', true]);
    expect((await post(`${F}/${first.body.id}/approve`, { rev: 1 }, maker)).body.code).toBe('SEPARATION_OF_DUTIES');
    expect((await post(F, base({ equipmentId: 'e1' }))).body.code).toBe('EQUIPMENT_LINKED');
    expect((await post(`${F}/${first.body.id}/approve`, { rev: 9 }, admin)).status).toBe(409);
    expect(await lines('asset-acquisition', first.body.id)).toEqual([]);
    a1 = (await post(`${F}/${first.body.id}/approve`, { rev: 1 }, admin)).body;
    expect((await lines('asset-acquisition', a1.id)).map((l) => l.x)).toEqual(['1112|1000.000000|0.000000||', '1211|0.000000|1000.000000||']);
    expect(await available()).toBe('49000.000000');
    expect((await patch(`${F}/${a1.id}`, { rev: a1.rev, cost: '900' })).body.code).toBe('POSTED');
    const renamed = await patch(`${F}/${a1.id}`, { rev: a1.rev, name: 'حفار كاتربيلر' });
    expect([renamed.status, renamed.body.name]).toEqual([200, 'حفار كاتربيلر']);
    a1 = renamed.body;
  });

  it('credit purchase goes to 2216 with the supplier and leaves the suppliers control account alone', async () => {
    const a = await asset({ name: 'لودر', cost: '1200', salvage: '0', lifeMonths: undefined, annualRate: '10', fund: 'credit', supplierId: 's1', treasuryId: undefined, costCenterId: cc['PRJ-001'], acquireDate: '2027-02-05' });
    expect((await lines('asset-acquisition', a.id)).map((l) => l.x)).toEqual(['1112|1200.000000|0.000000||', '2216|0.000000|1200.000000||s1']);
    expect([a.monthly, a.expenseAccount, a.depreciationFrom]).toEqual(['10.000000', '5136', '2027-02']);
    const office = await asset({ name: 'مكاتب', category: 'furniture', cost: '600', salvage: '0', lifeMonths: 60, costCenterId: cc['ADM'] });
    expect([office.monthly, office.expenseAccount]).toEqual(['10.000000', '6311']);
    const land = await asset({ name: 'أرض المخزن', category: 'buildings', cost: '500', salvage: '0', lifeMonths: undefined, costCenterId: cc['ADM'] });
    expect([land.monthly, land.displayStatus]).toEqual(['0.000000', 'نشط']);
  });

  let run1: { id: string; rev: number };
  it('month preview, one balanced journal per run, and the same month never runs twice', async () => {
    const p = await get(`${F}/depreciation/preview?month=2027-01`);
    expect(p.rows.map((r: Record<string, string>) => [r.code, r.account, r.amount, r.nbvAfter])).toEqual([['FA-00001', '5136', '128.571429', '871.428571'], ['FA-00003', '6311', '10.000000', '590.000000']]);
    expect([p.total, p.date, p.late]).toEqual(['138.571429', '2027-01-31', 0]);
    expect((await post(`${F}/depreciation/runs`, { month: '2027-01', expectedTotal: '1' })).body.code).toBe('PREVIEW_CHANGED');
    const [x, y] = await Promise.all([post(`${F}/depreciation/runs`, { month: '2027-01', expectedTotal: p.total }), post(`${F}/depreciation/runs`, { month: '2027-01' })]);
    expect([x.status, y.status].sort()).toEqual([201, 409]);
    const r = x.status === 201 ? x.body : y.body;
    expect([r.code, r.status, r.total]).toEqual(['DP-2027-00001', 'بانتظار الاعتماد', '138.571429']);
    const waiting = async () => { const c = (await get(F)).cards; return [c.pending, c.pendingBy.depreciation]; };
    expect(await waiting()).toEqual([1, 1]);
    expect((await post(`${F}/depreciation/runs/${r.id}/approve`, { rev: 1 }, maker)).body.code).toBe('SEPARATION_OF_DUTIES');
    run1 = (await post(`${F}/depreciation/runs/${r.id}/approve`, { rev: 1 }, admin)).body;
    expect(await waiting()).toEqual([0, 0]);
    const l = await lines('asset-depreciation', r.id);
    expect(l.map((i) => i.x).sort()).toEqual(['1122|0.000000|128.571429||', '1124|0.000000|10.000000||', '5136|128.571429|0.000000|EQP|', '6311|10.000000|0.000000|ADM|']);
    expect([...new Set(l.map((i) => i.date))]).toEqual(['2027-01-31']);
    expect((await post(`${F}/depreciation/runs`, { month: '2027-01' })).body.code).toBe('NOTHING_TO_DEPRECIATE');
    const card = await get(`${F}/${a1.id}`);
    expect([card.accumulated, card.nbv, card.lines.length]).toEqual(['128.571429', '871.428571', 1]);
  });

  it('depreciation counts as cost: the costs page still matches the ledger', async () => {
    const c = await get('/api/v1/project-cost/analysis?from=2027-01-01&to=2027-12-31');
    const eqp = c.centers.find((x: { code: string }) => x.code === 'EQP');
    expect([eqp.cost, eqp.ledger, eqp.difference, c.pool]).toEqual(['128.571429', '128.571429', '0.000000', '10.000000']);
  });

  it('missed months are caught up, and it stops exactly at the salvage value', async () => {
    const p = await get(`${F}/depreciation/preview?month=2027-08`), first = p.rows.find((r: { code: string }) => r.code === 'FA-00001');
    expect([first.months.length, first.amount, first.nbvAfter, first.final]).toEqual([6, '771.428571', '100.000000', true]);
    expect(p.late).toBe(3);
    await runMonth('2027-08');
    const card = await get(`${F}/${a1.id}`);
    expect([card.accumulated, card.nbv, card.displayStatus]).toEqual(['900.000000', '100.000000', 'مهلك بالكامل']);
    expect((await get(`${F}/depreciation/preview?month=2027-09`)).rows.map((r: { code: string }) => r.code)).toEqual(['FA-00002', 'FA-00003']);
    const project = (await get('/api/v1/project-cost/analysis?from=2027-01-01&to=2027-12-31')).rows.find((x: { id: string }) => x.id === 'p1');
    expect([project.cost, project.difference]).toEqual(['70.000000', '0.000000']);
  });

  it('only the latest run can be cancelled; cancelling reverses it and frees the month', async () => {
    expect((await post(`${F}/depreciation/runs/${run1.id}/cancel`, { rev: run1.rev, reason: 'خطأ في الشهر' })).body.code).toBe('HAS_LATER');
    const last = (await get(`${F}/depreciation/runs`)).rows[0];
    const c = await post(`${F}/depreciation/runs/${last.id}/cancel`, { rev: last.rev, reason: 'خطأ في الشهر' });
    expect([c.status, c.body.status]).toEqual([200, 'ملغي']);
    expect((await lines('asset-depreciation-reversal', last.id)).length).toBeGreaterThan(0);
    expect((await get(`${F}/${a1.id}`)).nbv).toBe('871.428571');
    await runMonth('2027-03');
    expect((await get(`${F}/${a1.id}`)).nbv).toBe('614.285713');
  });

  it('disposal needs depreciation up to the month before, then closes cost and accumulated with the gain', async () => {
    let card = await get(`${F}/${a1.id}`);
    const sell = (date: string, over: Record<string, unknown> = {}) => post(`${F}/${a1.id}/disposals`, { rev: card.rev, kind: 'بيع', date, proceeds: '700', treasuryId: cash, buyer: 'مشتري', ...over });
    expect((await sell('2027-05-10')).body.code).toBe('DEPRECIATION_DUE');
    expect((await sell('2027-03-10')).body.code).toBe('DEPRECIATION_AHEAD');
    expect((await sell('2027-04-10', { proceeds: '0' })).body.code).toBe('BAD_AMOUNT');
    expect(await get(`${F}/${a1.id}/disposal-preview?date=2027-04-10&proceeds=700`)).toEqual({ cost: '1000.000000', accumulated: '385.714287', nbv: '614.285713', proceeds: '700.000000', gain: '85.714287', loss: '0.000000' });
    const d = await sell('2027-04-10'); expect([d.status, d.body.disposal.status]).toEqual([201, 'بانتظار الاعتماد']);
    const did = d.body.disposal.id;
    expect((await get(`${F}/depreciation/preview?month=2027-04`)).rows.map((r: { code: string }) => r.code)).toEqual(['FA-00002', 'FA-00003']);
    expect((await post(`${F}/disposals/${did}/approve`, { rev: 1 }, maker)).body.code).toBe('SEPARATION_OF_DUTIES');
    const before = await available();
    card = (await post(`${F}/disposals/${did}/approve`, { rev: 1 }, admin)).body;
    expect([card.status, card.nbv]).toEqual(['مباع', '0.000000']);
    expect((await lines('asset-disposal', did)).map((l) => l.x)).toEqual(['1122|385.714287|0.000000||', '1211|700.000000|0.000000||', '1112|0.000000|1000.000000||', '4211|0.000000|85.714287||']);
    expect(Number(await available()) - Number(before)).toBe(700);
    // الإلغاء بيرجّع الأصل والخزنة
    const back = await post(`${F}/disposals/${did}/cancel`, { rev: card.disposals[0].rev, reason: 'البيع ماتمّش' });
    expect([back.status, back.body.status, back.body.nbv, await available()]).toEqual([200, 'نشط', '614.285713', before]);
    // استبعاد من غير متحصل = خسارة بصافي القيمة كلها
    const w = await post(`${F}/${a1.id}/disposals`, { rev: back.body.rev, kind: 'استبعاد', date: '2027-04-20', reason: 'تلف كامل' });
    const done = await post(`${F}/disposals/${w.body.disposal.id}/approve`, { rev: 1 }, admin);
    expect(done.body.status).toBe('مستبعد');
    expect((await lines('asset-disposal', w.body.disposal.id)).map((l) => l.x)).toEqual(['1122|385.714287|0.000000||', '6511|614.285713|0.000000|EQP|', '1112|0.000000|1000.000000||']);
  });

  it('a new asset can be cancelled with a reversal; with depreciation it cannot; rejected can be fixed and resent', async () => {
    const before = await available(), a = await asset({ name: 'خلاطة', acquireDate: '2027-06-01' });
    expect((await post(`${F}/${a.id}/cancel`, { rev: a.rev })).body.code).toBe('REASON_REQUIRED');
    const c = await post(`${F}/${a.id}/cancel`, { rev: a.rev, reason: 'مكرر' });
    expect([c.status, c.body.status, await available()]).toEqual([200, 'ملغي', before]);
    const l2 = (await get(F)).rows.find((r: { code: string }) => r.code === 'FA-00002');
    expect((await post(`${F}/${l2.id}/cancel`, { rev: l2.rev, reason: 'مكرر' })).body.code).toBe('HAS_DEPRECIATION');
    const d = await asset({ name: 'ونش' }, false), rej = await post(`${F}/${d.id}/reject`, { rev: d.rev, reason: 'السعر غلط' }, admin);
    expect(rej.body.status).toBe('مرفوض');
    const fixed = await patch(`${F}/${d.id}`, { rev: rej.body.rev, cost: '900' });
    expect([fixed.body.status, fixed.body.cost, fixed.body.rejectReason]).toEqual(['بانتظار الاعتماد', '900.000000', null]);
    expect((await post(`${F}/${d.id}/cancel`, { rev: fixed.body.rev, reason: 'مش مطلوب' })).body.status).toBe('ملغي');
  });

  it('a closed period blocks the approval as a whole', async () => {
    const a = await asset({ name: 'مولد', acquireDate: '2027-07-01' }, false);
    await t.ds.query(`UPDATE fiscal_periods SET status = 'closed', closed_by = gen_random_uuid(), closed_at = now() WHERE start_date = '2027-07-01'`);
    expect((await post(`${F}/${a.id}/approve`, { rev: a.rev }, admin)).body.code).toBe('PERIOD_CLOSED');
    expect((await get(`${F}/${a.id}`)).status).toBe('بانتظار الاعتماد');
    await t.ds.query(`UPDATE fiscal_periods SET status = 'open', closed_by = NULL, closed_at = NULL WHERE start_date = '2027-07-01'`);
  });

  it('opening asset: no journal, old accumulated counted, and nothing before the opening date', async () => {
    await t.ds.query(`INSERT INTO gl_opening_sets (id, as_of, status, created_by) VALUES ('fa-os', '2027-01-01', 'posted', gen_random_uuid())`).catch(async () => { throw new Error((await t.ds.query(`SELECT column_name, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'gl_opening_sets'`)).map((c: Record<string, string>) => JSON.stringify(c)).join()); });
    expect((await post(F, base({ acquireDate: '2026-06-01' }))).body).toMatchObject({ code: 'BEFORE_OPENING', message: expect.stringContaining('(1/1/2027)') });
    expect((await post(F, base({ fund: 'opening', acquireDate: '2027-02-01' }))).body.code).toBe('AFTER_OPENING');
    const a = await asset({ name: 'سيارة', category: 'vehicles', fund: 'opening', treasuryId: undefined, acquireDate: '2025-01-01', openingAccumulated: '850', costCenterId: cc['ADM'] });
    expect([a.depreciationFrom, a.nbv, a.journal, a.fund]).toEqual(['2027-01', '150.000000', null, 'opening']);
    expect((await t.http().get(`${F}/depreciation/preview?month=2026-12`).set(bearer(admin))).body.code).toBe('BEFORE_OPENING');
    const row = (await get(`${F}/depreciation/preview?month=2027-05`)).rows.find((r: { code: string }) => r.code === a.code);
    expect([row.months, row.amount, row.final]).toEqual([['2027-01'], '50.000000', true]);
  });

  it('the accounts card counts the active assets the user can see, like the register', async () => {
    const card = async (tok: string) => { const r = await t.http().get('/api/v1/section-boards').set(bearer(tok)); return [r.status, r.body.counts?.['gl.assets']]; };
    const center = (await t.ds.query(`SELECT id FROM cost_centers WHERE project_id = 'p1'`))[0].id;
    await asset({ name: 'خلاطة المشروع', costCenterId: center }); await asset({ name: 'حفار الشركة' }); await asset({ name: 'لسه منتظر', costCenterId: center }, false);
    const view = { pages: [{ page: 'gl.assets', view: true, add: false, edit: false, delete: false }] };
    const all = (await newUser(t, admin, 'fa_view', 'custom', view)).token, one = (await newUser(t, admin, 'fa_scoped', 'custom', { ...view, projectScope: ['p1'] })).token;
    const register = async (tok: string) => (await get(F, tok)).cards.count;
    expect(await card(admin)).toEqual([200, await register(admin)]);
    expect(await card(all)).toEqual([200, await register(all)]);
    const mine = await register(one);
    expect(await card(one)).toEqual([200, mine]);
    expect(mine).toBeGreaterThan(0); expect(mine).toBeLessThan(await register(admin));
  });

  it('an asset, its edit, approval, depreciation, sale and cancellation are each saved on one connection', async () => {
    const act = (path: string, verb: string, rev: number, extra: Record<string, unknown> = {}, tok = admin) => post(`${F}/${path}/${verb}`, { rev, ...extra }, tok);
    await onOneConnection(t, async (_, ok) => {
      // من الخزنة: تسجيل وتعديل واعتماد وبيع، وإهلاك شهر وإلغاؤه
      let a = await ok(post(F, base({ name: 'هزاز', acquireDate: '2027-04-01', costCenterId: cc['PRJ-001'] })));
      a = await ok(patch(`${F}/${a.id}`, { rev: a.rev, cost: '900' }));
      a = await ok(act(a.id, 'approve', a.rev));
      const sale = (await ok(post(`${F}/${a.id}/disposals`, { rev: a.rev, kind: 'بيع', date: '2027-04-05', proceeds: '950', treasuryId: cash, buyer: 'مشتري' }))).disposal;
      expect((await ok(act(`disposals/${sale.id}`, 'approve', sale.rev))).status).toBe('مباع');
      const run = await ok(post(`${F}/depreciation/runs`, { month: '2027-04' })), month = `depreciation/runs/${run.id}`;
      await ok(act(month, 'cancel', (await ok(act(month, 'approve', run.rev))).rev, { reason: 'تجربة' }, maker));
      // بالآجل من مورد: اعتماد وإلغاء، ورفض
      const credit = base({ name: 'كسارة', acquireDate: '2027-05-01', fund: 'credit', supplierId: 's1', treasuryId: undefined });
      const c = await ok(post(F, credit)); await ok(act(c.id, 'cancel', (await ok(act(c.id, 'approve', c.rev))).rev, { reason: 'تجربة' }, maker));
      const r = await ok(post(F, credit)); await ok(act(r.id, 'reject', r.rev, { reason: 'تجربة' }));
    });
  });

  it('the books stay balanced and nothing is left unposted', async () => {
    const [{ d, c }] = await t.ds.query(`SELECT sum(l.debit)::text AS d, sum(l.credit)::text AS c FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id WHERE j.status = 'posted'`);
    expect(d).toBe(c);
    const [{ cost, acc: ac }] = await t.ds.query(`SELECT coalesce(sum(l.debit - l.credit) FILTER (WHERE a.code LIKE '111%'), 0)::text AS cost, coalesce(sum(l.credit - l.debit) FILTER (WHERE a.code LIKE '112%'), 0)::text AS acc FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id JOIN gl_accounts a ON a.id = l.account_id WHERE j.status = 'posted'`);
    const live = (await get(F)).rows.filter((r: { status: string; fund: string }) => r.status === 'نشط' && r.fund !== 'opening') as { cost: string; accumulated: string }[];
    expect([Number(cost), Number(ac)]).toEqual([live.reduce((s, r) => s + Number(r.cost), 0), Number(live.reduce((s, r) => s + Number(r.accumulated), 0).toFixed(6))]);
  });
});
