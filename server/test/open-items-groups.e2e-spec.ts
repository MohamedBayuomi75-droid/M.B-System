import { newUser, sync } from './app';
import { attended, D, G, J, liveLedger, LiveLedger, up } from './live-ledger';

/**
 * «علينا» و«لنا» بكل فئات الشركة: كل فئة بصلاحيتها، وكل جهة برقم واحد صافي، والناحيتين مع بعض = أرصدة الأستاذ بالظبط لحد آخر الشهر المختار
 * (العملاء 1221 و1223 و2241، والموردين 2211، والمقاولين 2212 و2213، والأصول 2216، والمصروف الآجل، والأشخاص 1241 و222x). بيانات صناعية بس.
 */
describe('open balances: every group of the company, tied to the ledger', () => {
  const O = `${G}/open-items`, SP = '/api/v1/supplier-payments', S = '/api/v1/subcontractors', F = '/api/v1/fixed-assets', E = '/api/v1/general-expenses', CERT = '/api/v1/client-certificates', COL = '/api/v1/client-collections';
  const ACCOUNTS = ['1221', '1223', '2241', '2211', '2212', '2213', '2216', '2242', '1241', '1242', '2221', '2222', '2223'];
  let x: LiveLedger, sub = '', debtor = '', contract: J = {}, cert: J = {}, subCert: J = {}, extra: J = {}, expense: J = {}, asset: J = {}, ahead: J[] = [];
  const ok = async (r: Promise<{ status: number; body: J }>) => { const b = await r; expect([[200, 201].includes(b.status), b.body.message]).toEqual([true, undefined]); return b.body; };
  const side = async (which: string, month = '2026-03', tok?: string) => ok(x.get(`${O}?side=${which}&month=${month}`, tok));
  /** [الفئة، النوع، الطرف، المرجع، المبلغ] */
  const brief = (rows: J[]) => rows.map((r) => [r.group, r.kind, r.partyId, r.ref, Number(r.amount)]).sort((a, b) => a.join('|').localeCompare(b.join('|')));
  const sum = (rows: J[]) => rows.reduce((a: number, r: J) => a + Number(r.amount), 0);
  /** مدين − دائن لحد التاريخ */
  const ledger = async (asOf: string, codes = ACCOUNTS) => Number((await x.t.ds.query(`SELECT coalesce(sum(l.debit - l.credit), 0)::text AS b FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id JOIN gl_accounts a ON a.id = l.account_id
    WHERE j.status = 'posted' AND j.date <= $1::date AND a.code = ANY($2)`, [asOf, codes]))[0].b);
  const collect = (body: J) => ok(x.post(COL, { customerId: 'cu1', method: 'تحويل بنكي', treasuryId: x.bank, ...body }));
  const supplierPays = (supplierId: string, date: string, amount: string, more: J = {}) => ok(x.post(SP, { supplierId, date, direction: 'pay', method: 'تحويل بنكي', treasuryId: x.bank, transferRef: 'T-1', amount, general: true, ...more }));
  const approved = async (base: string, id: string) => { const sent = await ok(x.post(`${base}/${id}/submit`)); await ok(x.post(`/api/v1/approvals/requests/${sent.approvalRequestId}/approve`, {}, x.fm.token)); return ok(x.get(`${base}/${id}`)); };
  const advance = (personId: string, amount: string, date: string) => ok(x.post(`${D}/pay-many`, { month: '2026-03', date, items: [{ personType: 'worker', personId, amount }], type: 'advance', treasuryId: x.cash }));

  beforeAll(async () => {
    x = await liveLedger([
      up('projects', 'p1', { name: 'برج النيل', code: 'PRJ-001' }), up('projects', 'p2', { name: 'فيلات الواحة', code: 'PRJ-002' }),
      up('clients.customers', 'cu1', { name: 'عميل الأبراج', code: 'CUS-1' }), up('clients.customers', 'cu2', { name: 'عميل دافع مقدم' }),
      up('ledger.suppliers', 'sp1', { name: 'مورد الأسمنت' }), up('ledger.suppliers', 'sp2', { name: 'مورد المعدات' }), up('ledger.suppliers', 'sp3', { name: 'مورد واخد زيادة' }),
      up('workers', 'w1', { code: 'WRK-1', name: 'عامل بسلفة', status: 'active', dailyWage: 5000, project: 'برج النيل' }), up('workers', 'w2', { code: 'WRK-2', name: 'عامل سلفته أكبر من حقه', status: 'active', dailyWage: 100 }),
      attended('a1', 'worker', 'w1', '2026-03-10', 5000), attended('a2', 'worker', 'w2', '2026-03-11', 100),
    ], async (post) => {
      sub = (await post(`${S}/parties`, { name: 'مقاول المباني' })).body.id;
      debtor = (await post(`${S}/parties`, { name: 'مقاول عليه فلوس' })).body.id;
      return [{ account: '2212', debit: '500', party: ['subcontractor', debtor] }];
    });
    for (const [code, name, module] of [['client-certificate', 'مستخلص عميل', 'clients.invoices'], ['subcontractor-certificate', 'مستخلص مقاول باطن', 'subcontractors.home']]) {
      await ok(x.post('/api/v1/approvals/config/document-types', { code, name, module }));
      await ok(x.post('/api/v1/approvals/config/workflows', { documentType: code, levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: x.fm.id }] }] }));
    }

    contract = await ok(x.post('/api/v1/client-contracts', { customerId: 'cu1', projectId: 'p1', title: 'عقد تشطيبات', originalValue: '1000000', retentionPct: '10' }));
    cert = await approved(CERT, (await ok(x.post(CERT, { contractId: contract.id, certDate: '2026-03-01', currentWorks: '10000' }))).id);
    await collect({ certificateId: cert.id, amount: '2000', collectionDate: '2026-03-10' });
    await collect({ certificateId: cert.id, amount: '1000', collectionDate: '2026-04-05' });
    ahead = [await collect({ method: 'دفعة مقدمة', amount: '300', collectionDate: '2026-03-04' }), await collect({ customerId: 'cu2', method: 'دفعة مقدمة', amount: '700', collectionDate: '2026-03-05' })];

    const inv = (id: string, supplierId: string, project: string, date: string, net: number) => up('ledger.invoices', id, { supplierId, project, invoiceNo: id.toUpperCase(), date, baseValue: net, vat: 0, stampDuty: 0, withheld: 0, totalInvoice: net, netInvoice: net, isReturn: false, attachments: [] });
    const saved = await sync(x.t, x.admin, { changes: [inv('i1', 'sp1', 'برج النيل', '2026-03-02', 1000), inv('i2', 'sp1', 'فيلات الواحة', '2026-03-03', 500), inv('i3', 'sp3', 'برج النيل', '2026-03-02', 1000)] });
    expect([saved.status, saved.body.conflicts]).toEqual([200, []]);
    await supplierPays('sp1', '2026-03-04', '200');
    await supplierPays('sp3', '2026-03-03', '900');
    extra = await supplierPays('sp3', '2026-03-06', '400', { advance: true });

    let k = await ok(x.post(`${S}/contracts`, { subcontractorId: sub, projectId: 'p2', title: 'عقد مباني', contractDate: '2026-01-02', retentionPct: '10', items: [{ description: 'مباني', unit: 'م3', qty: '50', price: '200' }] }));
    k = await ok(x.post(`${S}/contracts/${k.id}/status`, { rev: k.rev, status: 'ساري' }));
    subCert = await approved(`${S}/certificates`, (await ok(x.post(`${S}/certificates`, { contractId: k.id, certDate: '2026-03-05', lines: [{ itemId: k.items[0].id, qty: '10' }] }))).id);
    await ok(x.post(`${S}/payments`, { subcontractorId: sub, kind: 'pay', date: '2026-03-12', amount: '500', method: 'تحويل بنكي', treasuryId: x.bank, transferRef: 'T-2' }));

    const maker = (await newUser(x.t, x.admin, 'oig_maker', 'admin')).token, eqp = (await x.get(`${G}/cost-centers`)).body.rows.find((r: J) => r.code === 'EQP').id;
    const a = await ok(x.post(F, { name: 'حفار', category: 'equipment', acquireDate: '2026-03-07', cost: '3000', lifeMonths: 60, costCenterId: eqp, fund: 'credit', supplierId: 'sp2' }, maker));
    asset = await ok(x.post(`${F}/${a.id}/approve`, { rev: a.rev }));
    let g = await ok(x.post(E, { expenseDate: '2026-03-08', description: 'إيجار المقر', accountId: x.account['6124'], payMethod: 'credit', creditAccountId: x.account['2242'], partyName: 'مالك المقر', docType: 'none', lines: [{ description: 'إيجار', quantity: '1', unitPrice: '800' }] }, maker));
    g = await ok(x.post(`${E}/${g.id}/submit`, { rev: g.rev }, maker));
    expense = await ok(x.post(`${E}/${g.id}/approve`, { rev: g.rev }));

    await advance('w1', '2000', '2026-03-05');
    await advance('w2', '600', '2026-03-06');
    await x.accrue('2026-03');
  });
  afterAll(async () => x?.close());

  it('ours: what clients owe, what they hold, advances beyond the dues, and money paid ahead to suppliers and subcontractors', async () => {
    const d = await side('receivable');
    expect(d.groups).toEqual(['clients', 'retention', 'advances', 'prepaid']);
    expect(brief(d.rows)).toEqual([
      ['advances', 'worker', 'w1', 'WRK-1', 0], ['advances', 'worker', 'w2', 'WRK-2', 500],
      ['clients', 'certificate', 'cu1', cert.code, 7000],
      ['prepaid', 'opening', debtor, '—', 500], ['prepaid', 'prepaid', 'sp3', extra.internalNo, 300],
    ].sort((a, b) => a.join('|').localeCompare(b.join('|'))));
    expect(brief(d.held)).toEqual([['retention', 'retention', 'cu1', cert.code, 1000]]);
    // رصيد السلفة كله ظاهر، واللي بيتعدّ في الإجمالي هو الزيادة عن مستحقاته بس
    expect(d.rows.filter((r: J) => r.group === 'advances').map((r: J) => [r.partyId, Number(r.advance), Number(r.amount)]).sort()).toEqual([['w1', 2000, 0], ['w2', 600, 500]]);
    expect([Number(d.totals.total), Number(d.heldTotal)]).toEqual([8300, 1000]);
  });

  it('owed: suppliers, subcontractors with what is held, assets, expenses, people, and money clients paid ahead', async () => {
    const d = await side('payable');
    expect(d.groups).toEqual(['suppliers', 'subs', 'assets', 'expenses', 'people', 'clientAdvances']);
    expect(brief(d.rows)).toEqual([
      ['assets', 'asset', 'sp2', `${asset.code} حفار`, 3000], ['clientAdvances', 'client-advance', 'cu1', ahead[0].code, 300], ['clientAdvances', 'client-advance', 'cu2', ahead[1].code, 700],
      ['expenses', 'expense', expense.id, expense.code, 800], ['people', 'worker', 'w1', 'WRK-1', 3000], ['subs', 'sub', sub, subCert.code, 1300],
      ['suppliers', 'supplier', 'sp1', 'I1', 800], ['suppliers', 'supplier', 'sp1', 'I2', 500],
    ].sort((a, b) => a.join('|').localeCompare(b.join('|'))));
    expect(brief(d.held)).toEqual([['subs', 'retention', sub, subCert.code, 200]]);
    expect([Number(d.totals.total), Number(d.heldTotal)]).toEqual([10400, 200]);
  });

  it.each([['2026-03', '2026-03-31'], ['2026-04', '2026-04-30']])('both sides together are the ledger, to the piastre (%s)', async (month, asOf) => {
    const [ours, owed] = [await side('receivable', month), await side('payable', month)];
    expect(sum([...ours.rows, ...ours.held]) - sum([...owed.rows, ...owed.held])).toBeCloseTo(await ledger(asOf), 6);
    // كل طرف بحساباته لوحده
    const of = (d: J, ...groups: string[]) => sum([...d.rows, ...d.held].filter((r: J) => groups.includes(r.group)));
    expect([of(ours, 'clients'), of(ours, 'retention'), of(owed, 'clientAdvances')]).toEqual([await ledger(asOf, ['1221']), await ledger(asOf, ['1223']), -(await ledger(asOf, ['2241']))]);
    await x.settled(asOf);
  });

  it('a collection after the month does not change the month before it', async () => {
    const due = async (month: string) => (await side('receivable', month)).rows.filter((r: J) => r.group === 'clients').map((r: J) => Number(r.amount));
    expect([await due('2026-03'), await due('2026-04')]).toEqual([[7000], [6000]]);
  });

  it('every row says its project and its party code, so the screen can filter and search', async () => {
    const [ours, owed] = [await side('receivable'), await side('payable')];
    const project = (d: J, group: string) => [...d.rows, ...d.held].filter((r: J) => r.group === group).map((r: J) => [r.ref, r.project]).sort();
    expect([project(ours, 'clients'), project(ours, 'retention'), project(owed, 'suppliers'), project(owed, 'subs'), project(owed, 'people'), project(ours, 'prepaid').map((p) => p[1])])
      .toEqual([[[cert.code, 'p1']], [[cert.code, 'p1']], [['I1', 'p1'], ['I2', 'p2']], [[subCert.code, 'p2'], [subCert.code, 'p2']], [['WRK-1', 'p1']], [null, null]]);
    expect([ours.projects, owed.projects]).toEqual([[{ id: 'p1', name: 'برج النيل' }], [{ id: 'p1', name: 'برج النيل' }, { id: 'p2', name: 'فيلات الواحة' }]]);
    expect([ours.rows.find((r: J) => r.partyId === 'cu1').partyCode, owed.rows.find((r: J) => r.partyId === 'w1').partyCode]).toEqual(['CUS-1', 'WRK-1']);
  });

  it('a button on the row knows what it opens: collect, get back, or pay', async () => {
    const [ours, owed] = [await side('receivable'), await side('payable')], action = (d: J, party: string) => [...d.rows, ...d.held].filter((r: J) => r.partyId === party).map((r: J) => r.action);
    expect(action(ours, 'sp3')).toEqual([{ type: 'supplier-refund', supplierId: 'sp3', paymentId: extra.id }]);
    // المحتجز بيقول مستخلصه، عشان رابط المستند يفتحه
    expect(action(ours, 'cu1')).toEqual([{ type: 'client-collection', customerId: 'cu1', certificateId: cert.id, revenueInvoiceId: null }, { type: 'retention', customerId: 'cu1', certificateId: cert.id }]);
    expect(action(ours, debtor)).toEqual([{ type: 'sub-refund', subcontractorId: debtor, paymentId: null }]);
    expect(action(ours, 'w2')).toEqual([{ type: 'dues-refund', personType: 'worker', personId: 'w2' }]);
    expect(action(owed, sub)).toEqual([{ type: 'sub-payment', subcontractorId: sub, projectId: 'p2', certificateId: subCert.id }, { type: 'sub-retention', subcontractorId: sub, projectId: 'p2', certificateId: subCert.id }]);
  });

  it('the strip on top: all that is ours, all that is owed, and the net for whoever sees everything', async () => {
    const strip = async (q: string, tok?: string) => { const { month, receivable, payable, net } = await ok(x.get(`${O}/standing${q}`, tok)); return { month, receivable, payable, net }; };
    // المحتجز جوه الإجمالي ومكتوب لوحده، والصافي = رصيد نفس الحسابات في الأستاذ
    const all = { month: '2026-03', receivable: { total: '9300.000000', held: '1000.000000' }, payable: { total: '10600.000000', held: '200.000000' }, net: '-1300.000000' };
    expect([await strip('?month=2026-03'), await ledger('2026-03-31')]).toEqual([all, -1300]);
    const user = async (name: string, pages: string[], extra: J = {}) => (await newUser(x.t, x.admin, name, 'custom', { pages: pages.map((page) => ({ page, view: true, add: false, edit: false, delete: false })), ...extra })).token;
    expect(await strip('?month=2026-03', await user('oig_strip', ['gl.reports']))).toEqual(all);
    expect(await strip('?month=2026-03', await user('oig_strip2', ['ledger.payments']))).toEqual({ month: '2026-03', receivable: { total: '300.000000', held: '0.000000' }, payable: { total: '1300.000000', held: '0.000000' }, net: null });
    expect(await strip('?month=2026-03', await user('oig_strip3', ['expenses']))).toEqual({ month: '2026-03', receivable: null, payable: { total: '800.000000', held: '0.000000' }, net: null });
    // نطاق مشروع واحد: اللي مشروعه مكتوب على مستنده بس، فمفيش صافي للشركة كلها
    expect(await strip('?month=2026-03', await user('oig_strip4', ['gl.reports'], { projectScope: ['p1'] }))).toEqual({ month: '2026-03', receivable: { total: '8000.000000', held: '1000.000000' }, payable: { total: '0.000000', held: '0.000000' }, net: null });
    expect((await strip('')).month).toBe(x.today().slice(0, 7)); // آخر شهر مفتوح
  });

  it('each group needs its own page, 403 comes before a wrong month, and nobody sees a group that is not theirs', async () => {
    const view = (page: string) => ({ page, view: true, add: false, edit: false, delete: false });
    const all = { receivable: ['clients', 'retention', 'advances', 'prepaid'], payable: ['suppliers', 'subs', 'assets', 'expenses', 'people', 'clientAdvances'] };
    const seen: [string, string[] | null, string[] | null][] = [
      ['gl.reports', all.receivable, all.payable], ['ledger.payments', ['prepaid'], ['suppliers']], ['ledger.suppliers', ['prepaid'], ['suppliers']], ['subcontractors.home', ['prepaid'], ['subs']],
      ['clients.collections', ['clients', 'retention'], ['clientAdvances']], ['clients.accounts', ['clients', 'retention'], ['clientAdvances']], ['workerDues', ['advances'], ['people']], ['expenses', null, ['expenses']], ['gl.assets', null, ['assets']], ['warehouses.home', null, null],
    ];
    for (const [page, ours, owed] of seen) {
      const { token } = await newUser(x.t, x.admin, `oig_${page.replace('.', '_').toLowerCase()}`, 'custom', { pages: [view(page)] });
      for (const [which, groups] of [['receivable', ours], ['payable', owed]] as const) {
        const r = await x.get(`${O}?side=${which}&month=2026-03`, token), bad = await x.get(`${O}?side=${which}&month=2999-01`, token), typo = await x.get(`${O}?side=${which}&month=2999-99`, token);
        expect([page, which, r.status, r.body.groups ?? null, bad.status, typo.status]).toEqual([page, which, groups ? 200 : 403, groups, groups ? 400 : 403, groups ? 400 : 403]);
        for (const row of [...(r.body.rows ?? []), ...(r.body.held ?? [])]) expect([page, groups!.includes(row.group)]).toEqual([page, true]);
      }
    }
    // كل صلاحية بجزءها من الدفعات المقدمة: المورد لصاحب الموردين، والمقاول لصاحب المقاولين
    const prepaid = async (user: string) => (await side('receivable', '2026-03', (await newUser(x.t, x.admin, user, 'custom', { pages: [view(user === 'oig_a' ? 'ledger.payments' : 'subcontractors.home')] })).token)).rows.map((r: J) => r.partyId);
    expect([await prepaid('oig_a'), await prepaid('oig_b')]).toEqual([['sp3'], [debtor]]);
  });

  it('what a client holds comes back with a last certificate that keeps nothing: it turns into money due, to collect like any other', async () => {
    const last = await approved(CERT, (await ok(x.post(CERT, { contractId: contract.id, certDate: '2026-05-10', retentionPct: '0' }))).id), d = await side('receivable', '2026-05');
    expect([last.payable, brief(d.rows.filter((r: J) => r.group === 'clients')), d.held]).toEqual(['1000.000000', [['clients', 'certificate', 'cu1', cert.code, 6000], ['clients', 'certificate', 'cu1', last.code, 1000]], []]);
    expect([await ledger('2026-05-31', ['1223']), await ledger('2026-05-31', ['1221'])]).toEqual([0, 7000]);
    await x.settled('2026-05-31');
  });
});
