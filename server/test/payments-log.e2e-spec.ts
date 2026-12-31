import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** سجل المدفوعات والمقبوضات (قراءة بس): كل الفلوس اللي دخلت وخرجت من مستندات الأقسام، وكل واحد بيشوف اللي صلاحيته تسمح بيه */
describe('payments and receipts log', () => {
  let t: TestApp; let admin: string; let k = 0;
  const G = '/api/v1/gl', L = `${G}/payments-log`;
  const post = (path: string, body: Record<string, unknown> = {}) => t.http().post(path).set(bearer(admin)).set('Idempotency-Key', `pl-key-${++k}`).send(body);
  const get = (path: string, tok = admin) => t.http().get(path).set(bearer(tok));
  interface Row { sourceType: string; sourceId: string; kindLabel: string; direction: string; code: string; date: string; partyType: string; partyName: string; method: string; treasuryName: string; amount: string; state: string }
  const log = async (q = '', tok = admin): Promise<{ rows: Row[]; count: number; pages: number; totals: Record<string, string>; parts: { id: string }[] }> => {
    const r = await get(`${L}${q}`, tok); expect([r.status, r.body.message]).toEqual([200, undefined]); return r.body;
  };
  const types = async (q: string, tok = admin) => [...new Set((await log(q, tok)).rows.map((r) => r.sourceType))].sort();
  const page = (p: string) => ({ page: p, view: true, add: false, edit: false, delete: false });
  const viewer = async (name: string, pages: string[], extra: Record<string, unknown> = {}) => (await newUser(t, admin, name, 'custom', { pages: pages.map(page), ...extra })).token;
  let acc: Record<string, string> = {}, cash = '', bank = '', sub = '', bounced = '';

  beforeAll(async () => {
    t = await createTestApp(); admin = await adminToken(t);
    const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
    expect((await sync(t, admin, { changes: [
      up('projects', 'p1', { name: 'مشروع أ', code: 'PRJ-1' }), up('projects', 'p2', { name: 'مشروع ب', code: 'PRJ-2' }), up('clients.customers', 'cu1', { name: 'شركة الأمل' }),
      up('ledger.suppliers', 's1', { name: 'مورد الحديد', openingBalance: 5000, extraFields: [], attachments: [] }), up('workers', 'w1', { name: 'عامل البناء', code: 'WRK-1', dailyWage: 200, department: 'company' }),
      up('workerAttendance', 'a1', { personKind: 'worker', personType: 'worker', personId: 'w1', workerId: 'w1', date: '2026-12-01', days: 1, dayWage: 5000, deduction: 0, notes: '', status: 'present' }),
    ] })).status).toBe(200);
    await post(`${G}/accounts/load-template`); await post(`${G}/expense-items/sync`); await post(`${G}/cost-centers/sync-projects`); await post(`${G}/fiscal-years`, { year: 2027 });
    acc = Object.fromEntries((await get(`${G}/accounts`)).body.rows.map((r: { code: string; id: string }) => [r.code, r.id]));
    cash = (await post(`${G}/treasuries`, { code: 'C1', name: 'الخزنة', kind: 'cash', accountId: acc['1211'] })).body.id;
    bank = (await post(`${G}/treasuries`, { code: 'B1', name: 'البنك', kind: 'bank', accountId: acc['1213'] })).body.id;
    // رصيد للخزنة والبنك، وسند قبض وسند صرف وسند تحويل مرحّلين، وسند قبض لسه مسودة
    const journal = async (id: string, set: string, date: string, total: string, lines: [string, string, string, string | null, string | null][]) => {
      await t.ds.query(`INSERT INTO gl_journals (id, date, status, source, total, created_by, description) VALUES ($1, $2, 'draft', 'manual', $3, gen_random_uuid(), 'سند ' || $1)`, [id, date, total]);
      for (const [i, l] of lines.entries()) await t.ds.query(`INSERT INTO gl_journal_lines (journal_id, line_no, account_id, debit, credit, party_type, party_id) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [id, i + 1, ...l]);
      await t.ds.query(`UPDATE gl_journals SET ${set} WHERE id = $1`, [id]);
    };
    const posted = (no: string) => `status = 'posted', number = 'N-${no}', posted_by = gen_random_uuid(), posted_at = now()`;
    await journal('open', posted('open'), '2027-01-01', '20000', [[acc['1211'], '10000', '0', null, null], [acc['1213'], '10000', '0', null, null], [acc['3111'], '0', '20000', null, null]]);
    await journal('rv1', `voucher_type = 'RV', voucher_no = 'RV-2027-00001', ${posted('rv1')}`, '2027-01-05', '70', [[acc['1211'], '70', '0', null, null], [acc['3111'], '0', '70', null, null]]);
    await journal('pv1', `voucher_type = 'PV', voucher_no = 'PV-2027-00001', ${posted('pv1')}`, '2027-01-06', '30', [[acc['1221'], '30', '0', 'customer', 'cu1'], [acc['1213'], '0', '30', null, null]]);
    await journal('tv1', `voucher_type = 'TV', voucher_no = 'TV-2027-00001', ${posted('tv1')}`, '2027-01-06', '500', [[acc['1213'], '500', '0', null, null], [acc['1211'], '0', '500', null, null]]);
    await journal('rv2', `voucher_type = 'RV', voucher_no = 'RV-2027-00002'`, '2027-01-07', '999', [[acc['1211'], '999', '0', null, null], [acc['3111'], '0', '999', null, null]]);
    // مقبوضات: تحويل وشيك اتحصّل عليه إشعار ارتداد، وتحصيل ملغي مايظهرش
    const coll = async (over: Record<string, unknown>) => { const r = await post('/api/v1/client-collections', { customerId: 'cu1', collectionDate: '2027-01-10', amount: '1000.000001', method: 'تحويل بنكي', treasuryId: bank, refNo: 'TR-1', ...over }); expect([r.status, r.body.message]).toEqual([201, undefined]); return r.body.id as string; };
    await coll({ projectId: 'p1' }); await coll({ method: 'شيك', refNo: 'CH-7', amount: '400', treasuryId: undefined });
    bounced = await coll({ method: 'شيك', refNo: 'CH-8', amount: '250', treasuryId: undefined });
    const b = await post('/api/v1/cheques/notices', { outcome: 'bounced', date: '2027-01-15', items: [{ sourceType: 'client-collection', sourceId: bounced }] }); expect([b.status, b.body.message]).toEqual([201, undefined]);
    const gone = await coll({ amount: '77' }); expect((await post(`/api/v1/client-collections/${gone}/cancel`, { reason: 'اختبار' })).status).toBe(200);
    // مدفوعات: مورد نقدي وتحويل، ومردود من مورد، ومقاول باطن، وعامل
    const sup = async (over: Record<string, unknown>) => { const r = await post('/api/v1/supplier-payments', { supplierId: 's1', date: '2027-01-12', direction: 'pay', method: 'نقدي', amount: '100', general: true, treasuryId: cash, ...over }); expect([r.status, r.body.message]).toEqual([201, undefined]); };
    await sup({}); await sup({ method: 'تحويل بنكي', transferRef: 'TR-9', amount: '200', treasuryId: bank }); await sup({ direction: 'collect', amount: '15' });
    sub = (await post('/api/v1/subcontractors/parties', { name: 'مقاول النجارة' })).body.id;
    await t.ds.query(`INSERT INTO subcontractor_payments (code, subcontractor_id, kind, pay_date, amount, method, treasury_id, created_by) VALUES ('SCP-1', $1, 'pay', '2027-01-13', 60, 'نقدي', $2, gen_random_uuid())`, [sub, cash]);
    const due = await post('/api/v1/dues/pay', { mode: 'pay', personType: 'worker', personId: 'w1', date: '2027-01-14', payKind: 'daily', lines: [{ amount: '50' }], treasuryId: cash }); expect([due.status, due.body.message]).toEqual([201, undefined]);
    // مصروف نقدي معتمد (على مشروع)، ومصروف آجل ليه دفعة، ومصروف لسه مسودة
    const gx = (code: string, status: string, method: string, total: string, date: string) => t.ds.query(`INSERT INTO general_expenses (code, status, expense_date, description, account_id, project_id, party_name, pay_method, credit_account_id, total, created_by)
      VALUES ($1, $2, $3, 'مصروف ' || $1, $4, 'p2', 'مكتبة النور', $5, $6, $7, gen_random_uuid()) RETURNING id::text AS id`, [code, status, date, acc['6122'], method, method === 'credit' ? acc['2242'] : null, total]).then((r) => r[0].id as string);
    await gx('GX-1', 'معتمد', 'cash', '40', '2027-01-16'); const credit = await gx('GX-2', 'معتمد', 'credit', '90', '2027-01-16'); await gx('GX-3', 'مسودة', 'cash', '888', '2027-01-16');
    await t.ds.query(`INSERT INTO general_expense_payments (code, expense_id, pay_date, amount, pay_method, created_by) VALUES ('GXP-1', $1, '2027-01-17', 25, 'bank', gen_random_uuid())`, [credit]);
    // سداد أصل معتمد، وسداد لسه بانتظار الاعتماد
    for (const [code, status, amount] of [['FAP-1', 'معتمد', '35'], ['FAP-2', 'بانتظار الاعتماد', '36']]) await t.ds.query(`INSERT INTO asset_payments (code, supplier_id, pay_date, amount, treasury_id, status, created_by) VALUES ($1, 's1', '2027-01-18', $2, $3, $4, gen_random_uuid())`, [code, amount, bank, status]);
  });
  afterAll(async () => t?.close());

  it('403 before 400 for a user without any of the pages', async () => {
    const none = await viewer('pl_none', ['warehouses.home']);
    for (const q of ['', '?direction=bad', '?from=x']) expect([q, (await get(`${L}${q}`, none)).status]).toEqual([q, 403]);
    expect((await get(`${L}?direction=bad`)).status).toBe(400);
  });

  it('gathers every confirmed receipt and payment once, newest first, without drafts, cancelled papers or internal transfers', async () => {
    const all = await log();
    const of = (type: string) => all.rows.filter((r) => r.sourceType === type).map((r) => [r.direction, r.partyName, r.method, r.treasuryName, r.amount]).sort();
    expect(of('client-collection')).toEqual([['in', 'شركة الأمل', 'تحويل بنكي', 'البنك', '1000.000001'], ['in', 'شركة الأمل', 'شيك', '', '250.000000'], ['in', 'شركة الأمل', 'شيك', '', '400.000000']]);
    expect(of('supplier-payment')).toEqual([['in', 'مورد الحديد', 'نقدي', 'الخزنة', '15.000000'], ['out', 'مورد الحديد', 'تحويل بنكي', 'البنك', '200.000000'], ['out', 'مورد الحديد', 'نقدي', 'الخزنة', '100.000000']]);
    expect(of('subcontractor-payment')).toEqual([['out', 'مقاول النجارة', 'نقدي', 'الخزنة', '60.000000']]);
    expect(of('worker-payment')).toEqual([['out', 'عامل البناء', 'نقدي', 'الخزنة', '50.000000']]);
    expect(of('expense-item')).toEqual([['out', 'مكتبة النور', 'نقدي', 'الخزنة', '40.000000']]);
    expect(of('expense-payment')).toEqual([['out', 'مكتبة النور', 'تحويل بنكي', 'البنك', '25.000000']]);
    expect(of('asset-payment')).toEqual([['out', 'مورد الحديد', 'تحويل بنكي', 'البنك', '35.000000']]);
    expect(all.rows.filter((r) => r.sourceType === 'voucher').map((r) => [r.code, r.direction, r.partyName, r.method])).toEqual([['PV-2027-00001', 'out', 'شركة الأمل', 'تحويل بنكي'], ['RV-2027-00001', 'in', expect.any(String), 'نقدي']]);
    expect(all.count).toBe(all.rows.length);
    expect(all.rows.map((r) => r.date)).toEqual(all.rows.map((r) => r.date).sort().reverse());
  });

  it('totals: a bounced cheque is not money received, and cheques still waiting are shown apart', async () => {
    const all = await log();
    expect(all.rows.find((r) => r.sourceId === bounced)!.state).toBe('bounced');
    // المقبوض: 1000.000001 + 400 + 15 + 70 (الشيك المرتد 250 برّه) — المدفوع: 100 + 200 + 60 + 50 + 40 + 25 + 35 + 30
    expect(all.totals).toEqual({ in: '1485.000001', out: '540.000000', net: '945.000001', pendingIn: '400.000000', pendingOut: '0.000000', fees: '0.000000' });
  });

  it('filters by direction, method, kind, dates and search, and the totals follow', async () => {
    expect((await log('?direction=in')).rows.every((r) => r.direction === 'in')).toBe(true);
    const bankOnly = await log(`?method=${encodeURIComponent('تحويل بنكي')}`);
    expect(bankOnly.rows.map((r) => r.amount).sort()).toEqual(['1000.000001', '200.000000', '25.000000', '30.000000', '35.000000']);
    expect(await types('?part=dues')).toEqual(['worker-payment']);
    expect((await log('?from=2027-01-13&to=2027-01-14')).rows.map((r) => r.amount).sort()).toEqual(['50.000000', '60.000000']);
    expect(await types(`?q=${encodeURIComponent('مقاول نجاره')}`)).toEqual(['subcontractor-payment']);
    expect((await log('?q=TR-9')).totals).toMatchObject({ in: '0.000000', out: '200.000000' });
    expect((await log('?q=%25')).rows).toEqual([]);
    const second = await log('?page=2'); expect([second.rows.length, second.count > 0, second.pages]).toEqual([0, true, 1]);
  });

  it('each user sees only what their own pages show: a supplier clerk never sees wages', async () => {
    const supp = await viewer('pl_supp', ['ledger.payments']);
    expect(await types('', supp)).toEqual(['supplier-payment']);
    expect(await types('?part=dues', supp)).toEqual([]);
    expect((await log('', supp)).totals).toEqual({ in: '15.000000', out: '300.000000', net: '-285.000000', pendingIn: '0.000000', pendingOut: '0.000000', fees: '0.000000' });
    expect((await log('', supp)).parts.map((p) => p.id)).toEqual(['suppliers']);
    expect(await types('', await viewer('pl_dues', ['workerDues']))).toEqual(['worker-payment']);
    expect(await types('', await viewer('pl_coll', ['clients.collections']))).toEqual(['client-collection']);
    expect(await types('', await viewer('pl_exp', ['expenses']))).toEqual(['expense-item', 'expense-payment']);
    // صفحة الخزائن: السندات، ومن الأقسام التحويلات والشيكات بس (نفس اللي كانت بتشوفه في «التحويلات البنكية» و«الشيكات»)
    const rows = (await log('', await viewer('pl_tr', ['gl.treasury']))).rows;
    expect([...new Set(rows.map((r) => r.sourceType))].sort()).toEqual(['client-collection', 'supplier-payment', 'voucher']);
    expect(rows.filter((r) => r.sourceType !== 'voucher').every((r) => ['تحويل بنكي', 'شيك'].includes(r.method))).toBe(true);
  });

  it('internal transfers between treasuries are listed apart, for the treasury page only', async () => {
    expect((await get(`${L}/internal`, await viewer('pl_int', ['ledger.payments']))).status).toBe(403);
    const r = await get(`${L}/internal`, await viewer('pl_int2', ['gl.treasury']));
    expect([r.status, r.body.rows]).toEqual([200, [{ id: 'tv1', code: 'TV-2027-00001', date: '2027-01-06', fromName: 'الخزنة', toName: 'البنك', amount: '500.000000', description: 'سند tv1', status: 'posted', statusLabel: 'مرحّل' }]]);
  });

  it('a user limited to some projects sees only the papers of these projects', async () => {
    const scoped = await viewer('pl_scope', ['clients.collections', 'expenses', 'workerDues', 'gl.treasury'], { projectScope: ['p1'] });
    expect((await log('', scoped)).rows.map((r) => [r.sourceType, r.amount])).toEqual([['client-collection', '1000.000001']]);
  });
});
