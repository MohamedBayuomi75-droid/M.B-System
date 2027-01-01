import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** سجل المدفوعات والمقبوضات (قراءة بس): كل الفلوس اللي دخلت وخرجت من مستندات الأقسام، وكل واحد بيشوف اللي صلاحيته تسمح بيه */
describe('payments and receipts log', () => {
  let t: TestApp; let admin: string; let k = 0;
  const G = '/api/v1/gl', L = `${G}/payments-log`;
  const post = (path: string, body: Record<string, unknown> = {}) => t.http().post(path).set(bearer(admin)).set('Idempotency-Key', `pl-key-${++k}`).send(body);
  const get = (path: string, tok = admin) => t.http().get(path).set(bearer(tok));
  interface Row { projectId: string | null; ref: string; sourceType: string; sourceId: string; kindLabel: string; direction: string; code: string; date: string; partyType: string; partyId: string; partyName: string; method: string; treasuryName: string; amount: string; state: string; reason: string; cancelledAt: string; cancel: boolean }
  const log = async (q = '', tok = admin): Promise<{ rows: Row[]; count: number; pages: number; totals: Record<string, string>; parts: { id: string; label: string }[]; treasuries: { id: string; name: string }[]; projects: { id: string; name: string }[] }> => {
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
      up('ledger.suppliers', 's1', { name: 'مورد الحديد', openingBalance: 5000, extraFields: [], attachments: [] }),
      ...[['i1', 10], ['i2', 20]].map(([id, net]) => up('ledger.invoices', id as string, { supplierId: 's1', invoiceNo: `F-${id}`, date: '2027-01-02', netInvoice: net, totalInvoice: net })), up('workers', 'w1', { name: 'عامل البناء', code: 'WRK-1', dailyWage: 200, department: 'company' }),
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
    await journal('back1', `reversal_of = 'pv1', source = 'reversal', description = 'عكس N-pv1: لسه مسودة'`, '2027-01-09', '30', [[acc['1221'], '0', '30', 'customer', 'cu1'], [acc['1213'], '30', '0', null, null]]);
    await journal('tv1', `voucher_type = 'TV', voucher_no = 'TV-2027-00001', ${posted('tv1')}`, '2027-01-06', '500', [[acc['1213'], '500', '0', null, null], [acc['1211'], '0', '500', null, null]]);
    await journal('rv2', `voucher_type = 'RV', voucher_no = 'RV-2027-00002'`, '2027-01-07', '999', [[acc['1211'], '999', '0', null, null], [acc['3111'], '0', '999', null, null]]);
    // مقبوضات: تحويل وشيك اتحصّل عليه إشعار ارتداد، وتحصيل ملغي مايظهرش
    const coll = async (over: Record<string, unknown>) => { const r = await post('/api/v1/client-collections', { customerId: 'cu1', collectionDate: '2027-01-10', amount: '1000.000001', method: 'تحويل بنكي', treasuryId: bank, refNo: 'TR-1', ...over }); expect([r.status, r.body.message]).toEqual([201, undefined]); return r.body.id as string; };
    await coll({ projectId: 'p1' }); await coll({ method: 'شيك', refNo: 'CH-7', amount: '400', treasuryId: undefined });
    bounced = await coll({ method: 'شيك', refNo: 'CH-8', amount: '250', treasuryId: undefined });
    const b = await post('/api/v1/cheques/notices', { outcome: 'bounced', date: '2027-01-15', items: [{ sourceType: 'client-collection', sourceId: bounced }] }); expect([b.status, b.body.message]).toEqual([201, undefined]);
    const gone = await coll({ amount: '77' }); expect((await post(`/api/v1/client-collections/${gone}/cancel`, { reason: 'اختبار' })).status).toBe(200);
    // مدفوعات: مورد نقدي وتحويل، واسترداد من مورد، ومقاول باطن، وعامل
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

    // واحد ملغي من كل نوع (بعد ما كان مؤكد)، ومعاهم تلاتة اتلغوا وهم لسه مش مؤكدين: دول عمرهم ما كانوا فلوس
    const cancelled = async (path: string, reason: string) => { const r = await post(`${path}/cancel`, { rev: 1, reason }); expect([path, r.status, r.body.message]).toEqual([path, 200, undefined]); };
    const twice = await post('/api/v1/supplier-payments', { supplierId: 's1', date: '2027-01-12', direction: 'pay', method: 'نقدي', amount: '30', allocations: [{ invoiceId: 'i1', amount: '10' }, { invoiceId: 'i2', amount: '20' }], treasuryId: cash });
    await cancelled(`/api/v1/supplier-payments/${twice.body.id}`, 'السند اتسجّل مرتين');
    const wage = await post('/api/v1/dues/pay', { mode: 'pay', personType: 'worker', personId: 'w1', date: '2027-01-14', payKind: 'daily', lines: [{ amount: '45' }], treasuryId: cash });
    await cancelled(`/api/v1/dues/pay/${wage.body.ids[0]}`, 'اتصرف لعامل تاني');
    await t.ds.query(`INSERT INTO subcontractor_payments (code, subcontractor_id, kind, pay_date, amount, method, treasury_id, status, cancel_reason, created_by) VALUES ('SCP-2', $1, 'pay', '2027-01-13', 61, 'نقدي', $2, 'ملغاة', 'مقاول غلط', gen_random_uuid())`, [sub, cash]);
    const void_ = (table: string, code: string, reason: string, approved: boolean) => t.ds.query(`UPDATE ${table} SET status = 'ملغي', cancel_reason = $2, approved_at = ${approved ? 'now()' : 'NULL'}${table === 'general_expenses' ? ', cancelled_at = now()' : ''} WHERE code = $1`, [code, reason]);
    await gx('GX-4', 'معتمد', 'cash', '41', '2027-01-16'); await void_('general_expenses', 'GX-4', 'فاتورة غلط', true);
    await gx('GX-5', 'مسودة', 'cash', '889', '2027-01-16'); await void_('general_expenses', 'GX-5', 'مسودة اتلغت', false);
    await t.ds.query(`INSERT INTO general_expense_payments (code, expense_id, pay_date, amount, pay_method, status, cancel_reason, cancelled_at, created_by) VALUES ('GXP-2', $1, '2027-01-17', 26, 'bank', 'ملغية', 'تحويل راجع', now(), gen_random_uuid())`, [credit]);
    for (const [code, amount, approved] of [['FAP-3', '37', true], ['FAP-4', '38', false]] as const) {
      await t.ds.query(`INSERT INTO asset_payments (code, supplier_id, pay_date, amount, treasury_id, created_by) VALUES ($1, 's1', '2027-01-18', $2, $3, gen_random_uuid())`, [code, amount, bank]); await void_('asset_payments', code, 'سداد مكرر', approved);
    }
    await t.ds.query(`INSERT INTO fixed_assets (code, name, category, acquire_date, cost, depreciation_from, cost_center_id, fund, treasury_id, created_by) SELECT 'FA-1', 'ماكينة لحام', 'equipment', '2027-01-18', 500, '2027-02', id, 'treasury', $1, gen_random_uuid() FROM cost_centers LIMIT 1`, [bank]);
    await void_('fixed_assets', 'FA-1', 'الشراء اتلغى', true);
    for (const [code, amount, approved] of [['RI-1', '71', true], ['RI-2', '890', false]] as const) {
      await t.ds.query(`INSERT INTO revenue_invoices (code, kind, customer_id, invoice_date, description, amount, settlement, treasury_id, account_id, created_by) VALUES ($1, 'misc', 'cu1', '2027-01-08', 'إيراد', $2, 'cash', $3, $4, gen_random_uuid())`, [code, amount, cash, acc['3111']]); await void_('revenue_invoices', code, 'إيراد مكرر', approved);
    }
    await journal('rv3', `voucher_type = 'RV', voucher_no = 'RV-2027-00003', ${posted('rv3')}`, '2027-01-07', '72', [[acc['1211'], '72', '0', null, null], [acc['3111'], '0', '72', null, null]]);
    await journal('rev3', `reversal_of = 'rv3', source = 'reversal', description = 'عكس N-rv3: السند غلط', ${posted('rev3')}`, '2027-01-09', '72', [[acc['1211'], '0', '72', null, null], [acc['3111'], '72', '0', null, null]]);
    await t.ds.query(`UPDATE gl_journals SET reversed_by = 'rev3' WHERE id = 'rv3'`);
  });
  afterAll(async () => t?.close());

  it('403 before 400 for a user without any of the pages', async () => {
    const none = await viewer('pl_none', ['warehouses.home']);
    for (const q of ['', '?direction=bad', '?from=x', '?status=cancelled', '?status=bad']) expect([q, (await get(`${L}${q}`, none)).status]).toEqual([q, 403]);
    for (const q of ['?direction=bad', '?status=bad']) expect([q, (await get(`${L}${q}`)).status]).toEqual([q, 400]);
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
    expect(all.rows.filter((r) => r.sourceType === 'voucher').map((r) => [r.code, r.direction, r.partyName, r.method, r.cancel])).toEqual([['PV-2027-00001', 'out', 'شركة الأمل', 'تحويل بنكي', false], ['RV-2027-00001', 'in', expect.any(String), 'نقدي', true]]);
    expect(all.count).toBe(all.rows.length);
    expect(all.rows.map((r) => r.date)).toEqual(all.rows.map((r) => r.date).sort().reverse());
  });

  it('totals: a bounced cheque is not money received, and cheques still waiting are shown apart', async () => {
    const all = await log();
    expect(all.rows.find((r) => r.sourceId === bounced)!.state).toBe('bounced');
    // المقبوض: 1000.000001 + 400 + 15 + 70 (الشيك المرتد 250 برّه) — المدفوع: 100 + 200 + 60 + 50 + 40 + 25 + 35 + 30
    expect(all.totals).toEqual({ in: '1485.000001', out: '540.000000', net: '945.000001', pendingIn: '400.000000', pendingOut: '0.000000', fees: '0.000000' });
  });

  it('cancelled papers are listed apart with the reason and the day of cancelling, and never counted as money', async () => {
    const gone = await log('?status=cancelled'), today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
    expect(gone.rows.map((r) => [r.sourceType, r.amount, r.state, r.reason]).sort()).toEqual([
      ['asset-acquisition', '500.000000', 'cancelled', 'الشراء اتلغى'], ['asset-payment', '37.000000', 'cancelled', 'سداد مكرر'], ['client-collection', '77.000000', 'cancelled', 'اختبار'],
      ['expense-item', '41.000000', 'cancelled', 'فاتورة غلط'], ['expense-payment', '26.000000', 'cancelled', 'تحويل راجع'], ['revenue-invoice', '71.000000', 'cancelled', 'إيراد مكرر'],
      ['subcontractor-payment', '61.000000', 'cancelled', 'مقاول غلط'], ['supplier-payment', '10.000000', 'cancelled', 'السند اتسجّل مرتين'], ['supplier-payment', '20.000000', 'cancelled', 'السند اتسجّل مرتين'],
      ['voucher', '72.000000', 'cancelled', 'السند غلط'], ['worker-payment', '45.000000', 'cancelled', 'اتصرف لعامل تاني']]);
    expect(gone.rows.map((r) => [r.sourceType, r.cancelledAt]).filter(([, at]) => at !== today)).toEqual([['voucher', '2027-01-09']]);
    expect([gone.count, gone.totals]).toEqual([11, { in: '0.000000', out: '0.000000', net: '0.000000', pendingIn: '0.000000', pendingOut: '0.000000', fees: '0.000000' }]);
    expect((await log()).rows.filter((r) => r.state === 'cancelled' || r.reason || r.cancelledAt)).toEqual([]);
    // نفس الفلاتر والبحث (بالسبب كمان)، ونفس صلاحية كل جزء
    expect(await types('?status=cancelled&direction=in')).toEqual(['client-collection', 'revenue-invoice', 'voucher']);
    expect(await types(`?status=cancelled&q=${encodeURIComponent('مرتين')}`)).toEqual(['supplier-payment']);
    expect(await types('?status=cancelled', await viewer('pl_gone', ['ledger.payments']))).toEqual(['supplier-payment']);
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
    // طرف واحد بعينه (من بطاقته): حركاته هو بس، والإجمالي عليها
    const mine = await log(`?party=supplier:s1`), others = (await log()).rows.filter((r) => `${r.partyType}:${r.partyId}` !== 'supplier:s1');
    expect([mine.rows.length > 0, mine.rows.every((r) => `${r.partyType}:${r.partyId}` === 'supplier:s1'), mine.count + others.length]).toEqual([true, true, (await log()).count]);
    expect((await log('?party=supplier:nobody')).rows).toEqual([]);
    const second = await log('?page=2'); expect([second.rows.length, second.count > 0, second.pages]).toEqual([0, true, 1]);
  });

  it('each user sees only what their own pages show: a supplier clerk never sees wages', async () => {
    const supp = await viewer('pl_supp', ['ledger.payments']);
    expect(await types('', supp)).toEqual(['supplier-payment']);
    expect(await types('?part=dues', supp)).toEqual([]);
    expect((await log('', supp)).totals).toEqual({ in: '15.000000', out: '300.000000', net: '-285.000000', pendingIn: '0.000000', pendingOut: '0.000000', fees: '0.000000' });
    expect((await log('', supp)).parts.map((p) => p.id)).toEqual(['suppliers']);
    expect((await log()).parts.map((p) => p.label)).toEqual(['العملاء', 'إيرادات نقدية', 'الموردون', 'مقاولو الباطن', 'الأفراد والمعدات', 'المصروفات والتكاليف', 'الأصول الثابتة', 'سندات القبض والصرف']);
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

  describe('papers waiting for approval', () => {
    const zero = '0.000000';
    beforeAll(async () => {
      const live = (await log()).count;
      await t.ds.query(`INSERT INTO general_expenses (code, status, expense_date, description, account_id, party_name, pay_method, credit_account_id, total, created_by) VALUES
        ('GX-6', 'بانتظار الاعتماد', '2027-01-16', 'صيانة', $1, 'ورشة', 'cash', NULL, 42, gen_random_uuid()), ('GX-7', 'بانتظار الاعتماد', '2027-01-16', 'آجل', $1, 'ورشة', 'credit', $2, 43, gen_random_uuid())`, [acc['6122'], acc['2242']]);
      await t.ds.query(`INSERT INTO fixed_assets (code, name, category, acquire_date, cost, depreciation_from, cost_center_id, fund, treasury_id, created_by) SELECT 'FA-2', 'خلاطة', 'equipment', '2027-01-18', 510, '2027-02', id, 'treasury', $1, gen_random_uuid() FROM cost_centers LIMIT 1`, [bank]);
      await t.ds.query(`INSERT INTO revenue_invoices (code, kind, customer_id, invoice_date, description, amount, settlement, treasury_id, account_id, created_by) VALUES ('RI-3', 'misc', 'cu1', '2027-01-08', 'إيجار', 73, 'cash', $1, $2, gen_random_uuid())`, [cash, acc['3111']]);
      await t.ds.query(`INSERT INTO gl_journals (id, date, status, source, total, created_by, description, voucher_type, voucher_no) VALUES ('pv4', '2027-01-07', 'draft', 'manual', 74, gen_random_uuid(), 'سند pv4', 'PV', 'PV-2027-00004')`);
      await t.ds.query(`INSERT INTO gl_journal_lines (journal_id, line_no, account_id, debit, credit) VALUES ('pv4', 1, $1, 74, 0), ('pv4', 2, $2, 0, 74)`, [acc['6122'], acc['1211']]); await t.ds.query(`UPDATE gl_journals SET status = 'submitted' WHERE id = 'pv4'`);
      expect((await log()).count).toBe(live); // اللي لسه مااتعتمدش مش في السجل الساري
    });

    it('are listed apart, without drafts and credit papers, and never counted as money', async () => {
      const w = await log('?status=waiting');
      expect(w.rows.map((r) => [r.sourceType, r.direction, r.amount, r.state, r.cancel]).sort()).toEqual([['asset-acquisition', 'out', '510.000000', 'waiting', false], ['asset-payment', 'out', '36.000000', 'waiting', false],
        ['expense-item', 'out', '42.000000', 'waiting', false], ['revenue-invoice', 'in', '73.000000', 'waiting', false], ['voucher', 'out', '74.000000', 'waiting', false]]);
      expect([w.count, w.totals]).toEqual([5, { in: zero, out: zero, net: zero, pendingIn: zero, pendingOut: zero, fees: zero }]);
      expect(await types('?status=waiting&direction=in')).toEqual(['revenue-invoice']);
      expect(await types('?status=waiting', await viewer('pl_wait', ['ledger.payments']))).toEqual([]);
      expect(await types('?status=waiting', await viewer('pl_wait2', ['expenses']))).toEqual(['expense-item']);
    });

    it('open like any other paper, with nothing to do on them from here', async () => {
      const row = (await log('?status=waiting&part=expenses')).rows[0], one = await get(`${L}/expense-item/${row.sourceId}`);
      expect([one.status, one.body.row?.state, one.body.can]).toEqual([200, 'waiting', { cancel: false, link: false, edit: false, classify: false }]);
    });

    it('the strip on top counts them and the cheques not cleared yet, each user within his own pages', async () => {
      const S = `${G}/open-items/standing`, of = async (tok = admin) => { const r = await get(S, tok); expect([r.status, r.body.message]).toEqual([200, undefined]); return r.body; };
      expect(await of()).toMatchObject({ cheques: { in: { count: 1, total: '400.000000' }, out: { count: 0, total: zero } }, waiting: { count: 5, in: '73.000000', out: '662.000000' } });
      const treasury = await of(await viewer('pl_strip', ['gl.treasury']));
      expect(treasury).toMatchObject({ receivable: null, payable: null, net: null, cheques: { in: { count: 1, total: '400.000000' } }, waiting: { count: 1, in: zero, out: '74.000000' } });
      expect(await of(await viewer('pl_strip2', ['workerDues']))).toMatchObject({ net: null, cheques: { in: { count: 0, total: zero }, out: { count: 0, total: zero } }, waiting: { count: 0, in: zero, out: zero } });
      const none = await viewer('pl_strip3', ['warehouses.home']);
      for (const q of ['', '?month=2999-01', '?month=bad']) expect([q, (await get(`${S}${q}`, none)).status]).toEqual([q, 403]);
      for (const q of ['?month=2999-01', '?month=bad']) expect([q, (await get(`${S}${q}`)).status]).toEqual([q, 400]);
    });
  });

  describe('filters of the unified log', () => {
    let cleared = '', linked = '', wage = '';
    beforeAll(async () => {
      const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
      expect((await sync(t, admin, { changes: [up('ledger.invoices', 'i3', { supplierId: 's1', invoiceNo: 'F-i3', date: '2027-01-02', netInvoice: 30, totalInvoice: 30, project: 'مشروع أ' }),
        up('supervisors', 'v1', { name: 'مشرف الموقع', code: 'SUP-1', project: 'مشروع أ' })] })).status).toBe(200);
      const c = await post('/api/v1/client-collections', { customerId: 'cu1', collectionDate: '2027-01-10', amount: '333', method: 'شيك', refNo: 'CH-9' }); cleared = c.body.id;
      const n = await post('/api/v1/cheques/notices', { outcome: 'cleared', date: '2027-01-20', treasuryId: bank, items: [{ sourceType: 'client-collection', sourceId: cleared }] }); expect([n.status, n.body.message]).toEqual([201, undefined]);
      const p = await post('/api/v1/supplier-payments', { supplierId: 's1', date: '2027-01-12', direction: 'pay', method: 'نقدي', amount: '30', allocations: [{ invoiceId: 'i3', amount: '30' }], treasuryId: cash }); expect([p.status, p.body.message]).toEqual([201, undefined]);
      linked = (await log('?part=suppliers')).rows.find((r) => r.amount === '30.000000')!.sourceId;
      const d = await post('/api/v1/dues/pay', { mode: 'pay', personType: 'supervisor', personId: 'v1', date: '2027-01-14', payKind: 'daily', lines: [{ amount: '80' }], treasuryId: bank, advance: true }); expect([d.status, d.body.message]).toEqual([201, undefined]);
      wage = d.body.ids[0];
    });
    const ids = async (q: string) => (await log(q)).rows.map((r) => r.sourceId);

    it('cheques still waiting, and the bounced ones, can be listed alone', async () => {
      expect((await log('?status=pending')).rows.map((r) => [r.ref, r.state])).toEqual([['CH-7', 'pending']]);
      expect((await log('?status=bounced')).rows.map((r) => [r.ref, r.state])).toEqual([['CH-8', 'bounced']]);
    });

    it('by treasury: everything that went in or out of it, with the cheques cleared into it', async () => {
      const inBank = await log(`?treasury=${bank}`);
      expect(inBank.rows.every((r) => r.treasuryName === 'البنك')).toBe(true);
      expect(inBank.rows.map((r) => r.sourceId)).toEqual(expect.arrayContaining([cleared, wage]));
      expect((await ids(`?treasury=${cash}`)).includes(linked)).toBe(true);
      expect((await ids(`?treasury=${cash}`)).some((id) => [cleared, wage].includes(id))).toBe(false);
      expect((await log()).treasuries).toEqual([{ id: bank, name: 'البنك' }, { id: cash, name: 'الخزنة' }]);
    });

    it('by project: the papers written on it, the payments of its invoices and the people working on it', async () => {
      const p1 = await log('?project=p1');
      expect(p1.rows.map((r) => [r.sourceType, r.projectId, r.amount]).sort()).toEqual([['client-collection', 'p1', '1000.000001'], ['supplier-payment', 'p1', '30.000000'], ['worker-payment', 'p1', '80.000000']]);
      expect(await types('?project=p2')).toEqual(['expense-item', 'expense-payment']);
      expect((await log()).projects).toEqual([{ id: 'p1', name: 'مشروع أ' }, { id: 'p2', name: 'مشروع ب' }]);
      // نطاق المشروعات زي ما هو: المستند اللي مشروعه مكتوب عليه بس
      const scoped = await viewer('pl_scope2', ['clients.collections', 'ledger.payments', 'workerDues'], { projectScope: ['p1'] });
      expect((await log('', scoped)).rows.map((r) => r.sourceType)).toEqual(['client-collection']);
      expect((await log('', scoped)).projects).toEqual([{ id: 'p1', name: 'مشروع أ' }]);
    });

    it('by the kind of party, people each by his own kind', async () => {
      expect(await ids('?partyType=supervisor')).toEqual([wage]);
      expect((await log('?partyType=worker')).rows.map((r) => r.partyName)).toEqual(['عامل البناء']);
      expect((await get(`${L}?partyType=bad`)).status).toBe(400);
    });
  });
});
