import { adminToken, bearer, createTestApp, newUser, onOneConnection, sync, TestApp } from './app';

/** الدفعة 5.1: سداد التزامات شراء الأصول بالآجل (2216) باسم المورد والأصل، وظهورها في الذمم «علينا» */
describe('asset payables (2216): receivables page, payments, approval, reversal, opening balance', () => {
  let t: TestApp; let admin: string; let maker: string; let k = 0;
  const G = '/api/v1/gl', F = '/api/v1/fixed-assets', P = `${F}/payments`;
  const post = (path: string, body: Record<string, unknown> = {}, tok = maker, key = `ap-key-${++k}`) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', key).send(body);
  const get = async (path: string, tok = admin) => (await t.http().get(path).set(bearer(tok))).body;
  const codeOf = (r: { status: number; body: { code?: string } }) => [r.status, r.body.code];
  let acc: Record<string, string> = {}, cash = '', eqp = '';
  const lines = async (type: string, id: string) => (await t.ds.query(`SELECT a.code || '|' || l.debit::numeric(20,6) || '|' || l.credit::numeric(20,6) || '|' || coalesce(l.party_type || ':' || l.party_id, '') AS x
    FROM gl_journals j JOIN gl_journal_lines l ON l.journal_id = j.id JOIN gl_accounts a ON a.id = l.account_id WHERE j.source_type = $1 AND j.source_id = $2 AND j.status = 'posted' ORDER BY l.line_no`, [type, id])).map((r: { x: string }) => r.x);
  const available = async () => (await get(`${G}/treasuries/options`)).rows.find((r: { id: string }) => r.id === cash).available as string;
  interface Item { kind: string; partyName: string; ref: string; amount: string; pending: string; available: string; action: Record<string, string | null> }
  const owed = async (tok = admin): Promise<Item[]> => (await get(`${G}/open-items?side=payable`, tok)).rows.filter((r: Item) => r.kind === 'asset');
  const asset = async (over: Record<string, unknown> = {}) => {
    const r = await post(F, { name: 'حفار', category: 'equipment', acquireDate: '2027-01-10', cost: '1000', lifeMonths: 10, costCenterId: eqp, fund: 'credit', supplierId: 's1', ...over }); expect([r.status, r.body.message]).toEqual([201, undefined]);
    const a = await post(`${F}/${r.body.id}/approve`, { rev: r.body.rev }, admin); expect([a.status, a.body.message]).toEqual([200, undefined]);
    return a.body;
  };
  const pay = (over: Record<string, unknown>, tok = maker) => post(P, { date: '2027-01-20', amount: '400', treasuryId: cash, ...over }, tok);
  const act = (p: { id: string; rev: number }, verb: string, tok = admin, extra = {}) => post(`${P}/${p.id}/${verb}`, { rev: p.rev, ...extra }, tok);

  beforeAll(async () => {
    t = await createTestApp(); admin = await adminToken(t);
    const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set });
    expect((await sync(t, admin, { changes: [up('projects', 'p1', { name: 'برج النيل', code: 'PRJ-001' }), up('ledger.suppliers', 's1', { name: 'مورد معدات' }), up('ledger.suppliers', 's2', { name: 'مورد افتتاحي' }), up('ledger.suppliers', 's3', { name: 'مورد هيتوقف' })] })).status).toBe(200);
    maker = (await newUser(t, admin, 'ap_maker', 'admin')).token;
    await post(`${G}/accounts/load-template`); await post(`${G}/expense-items/sync`); await post(`${G}/cost-centers/sync-projects`); await post(`${G}/fiscal-years`, { year: 2027 });
    acc = Object.fromEntries((await get(`${G}/accounts`)).rows.map((r: { code: string; id: string }) => [r.code, r.id]));
    eqp = (await get(`${G}/cost-centers`)).rows.find((r: { code: string }) => r.code === 'EQP').id;
    // الافتتاحي 2027-01-01: 5000 خزنة، و300 على 2216 للمورد s2
    await t.ds.query(`INSERT INTO gl_journals (id, date, status, source, source_type, source_id, total, created_by) VALUES ('ap-open', '2027-01-01', 'draft', 'opening', 'opening', 'ap-set', 5000, gen_random_uuid())`);
    await t.ds.query(`INSERT INTO gl_journal_lines (journal_id, line_no, account_id, debit, credit, party_type, party_id) VALUES ('ap-open', 1, $1, 5000, 0, NULL, NULL), ('ap-open', 2, $2, 0, 300, 'supplier', 's2'), ('ap-open', 3, $3, 0, 4700, NULL, NULL)`, [acc['1211'], acc['2216'], acc['3111']]);
    await t.ds.query(`UPDATE gl_journals SET status = 'posted', number = 'AP-OPEN', posted_by = gen_random_uuid(), posted_at = now() WHERE id = 'ap-open'`);
    await t.ds.query(`INSERT INTO gl_opening_sets (id, as_of, status, created_by) VALUES ('ap-set', '2027-01-01', 'posted', gen_random_uuid())`);
    cash = (await post(`${G}/treasuries`, { name: 'الخزنة', kind: 'cash', accountId: acc['1211'], code: 'T1' })).body.id;
    for (const d of ['asset-acquisition', 'asset-payment']) expect([d, (await post(`${G}/posting/templates/${d}/approve`, { note: 'مراجعة' }, admin)).status]).toEqual([d, 201]);
  });
  afterAll(async () => t?.close());

  it('403 before 400 and 404 for a user without the page', async () => {
    const u = (await newUser(t, admin, 'ap_none', 'custom')).token, id = '00000000-0000-4000-8000-000000000001';
    expect((await t.http().get(P).set(bearer(u))).status).toBe(403);
    for (const p of [P, ...['approve', 'reject', 'cancel'].map((x) => `${P}/${id}/${x}`)]) expect([p, (await post(p, {}, u)).status]).toEqual([p, 403]);
    expect(codeOf(await act({ id, rev: 1 }, 'approve'))).toEqual([404, 'NOT_FOUND']);
  });

  let a: { id: string; rev: number; code: string };
  it('«علينا» shows what is left by supplier and asset, and to whoever sees the assets page only', async () => {
    a = await asset();
    expect(await lines('asset-acquisition', a.id)).toEqual(['1112|1000.000000|0.000000|', '2216|0.000000|1000.000000|supplier:s1']);
    const rows = await owed();
    expect(rows.map((r) => [r.partyName, r.ref, r.amount, r.action.type, r.action.assetId, r.action.supplierId]).sort()).toEqual([['مورد افتتاحي', '—', '300.000000', 'asset-payment', null, 's2'], ['مورد معدات', `${a.code} حفار`, '1000.000000', 'asset-payment', a.id, null]]);
    // المورد مايتحسبش مرتين مع فواتيره، ومطابقة 2211 مابتتأثرش بـ 2216
    expect((await get(`${G}/open-items?side=payable`)).rows.filter((r: Item) => r.kind === 'supplier')).toEqual([]);
    expect((await get(`${G}/posting/reconciliation?asOf=2027-01-31`)).suppliers.summary.unexplainedCount).toBe(0);
    const worker = (await newUser(t, admin, 'ap_exp', 'ledgerAccountant')).token; expect(await owed(worker)).toEqual([]);
  });

  it('input rules: amount, date, target, cut-off, funds, overpayment and stopped supplier', async () => {
    expect(codeOf(await pay({ assetId: a.id, amount: '0' }))).toEqual([400, 'BAD_AMOUNT']);
    expect(codeOf(await pay({}))).toEqual([400, 'TARGET_REQUIRED']);
    expect(codeOf(await pay({ assetId: a.id, supplierId: 's1' }))).toEqual([400, 'TARGET_REQUIRED']);
    expect(codeOf(await pay({ assetId: a.id, date: '2027-01-05' }))).toEqual([400, 'BAD_DATES']);
    expect(codeOf(await pay({ supplierId: 's2', date: '2026-12-31', amount: '10' }))).toEqual([400, 'BEFORE_OPENING']);
    expect(codeOf(await pay({ assetId: a.id, amount: '1000.000001' }))).toEqual([400, 'OVERPAY']);
    expect(codeOf(await pay({ supplierId: 's1', amount: '1' }))).toEqual([400, 'OVERPAY']); // المورد مالوش رصيد افتتاحي
    const paidCash = await asset({ name: 'مكتب', category: 'furniture', cost: '100', fund: 'treasury', supplierId: undefined, treasuryId: cash });
    expect(codeOf(await pay({ assetId: paidCash.id, amount: '1' }))).toEqual([400, 'NOT_CREDIT']);
    const big = await asset({ name: 'ونش', cost: '9000', supplierId: 's3' });
    expect(codeOf(await pay({ assetId: big.id, amount: '6000' }))).toEqual([409, 'INSUFFICIENT_FUNDS']);
    await t.ds.query(`INSERT INTO party_deactivations (kind, entity_id, reason, deactivated_by) VALUES ('supplier', 's3', 'تجربة', 'اختبار')`);
    expect(codeOf(await pay({ assetId: big.id, amount: '10' }))).toEqual([409, 'PARTY_INACTIVE']);
  });

  let p1: { id: string; rev: number; code: string };
  it('a payment waits for someone else, then posts 2216 against the treasury once', async () => {
    const before = await available(), key = 'ap-same-key', body = { assetId: a.id, date: '2027-01-20', amount: '400', treasuryId: cash, reference: 'TR-1' };
    const r = await post(P, body, maker, key), again = await post(P, body, maker, key);
    expect([r.status, r.body.code, r.body.status, again.body.id]).toEqual([201, 'AP-2027-00001', 'بانتظار الاعتماد', r.body.id]);
    expect([(await owed()).find((x) => x.action.assetId === a.id)].map((x) => [x!.amount, x!.pending, x!.available])).toEqual([['1000.000000', '400.000000', '600.000000']]);
    expect(codeOf(await pay({ assetId: a.id, amount: '601' }))).toEqual([400, 'OVERPAY']); // المنتظر محسوب
    expect(codeOf(await act(r.body, 'approve', maker))).toEqual([403, 'SEPARATION_OF_DUTIES']);
    expect(codeOf(await act({ ...r.body, rev: 9 }, 'approve'))).toEqual([409, 'CONFLICT']);
    const ok = await act(r.body, 'approve'); p1 = ok.body;
    expect([ok.status, ok.body.status, ok.body.journal != null, ok.body.supplierName, ok.body.can.approve]).toEqual([200, 'معتمد', true, 'مورد معدات', false]);
    expect(await lines('asset-payment', p1.id)).toEqual(['2216|400.000000|0.000000|supplier:s1', '1211|0.000000|400.000000|']);
    expect((await owed()).find((x) => x.action.assetId === a.id)!.amount).toBe('600.000000');
    expect((Number(before) - Number(await available())).toFixed(2)).toBe('400.00');
    expect((await act(p1, 'approve')).status).toBe(400);
    const j = (await t.ds.query(`SELECT id FROM gl_journals WHERE source_type = 'asset-payment' AND source_id = $1`, [p1.id]))[0].id;
    expect((await get(`${G}/journals/${j}`)).sourceParentId).toBe(a.id);
  });

  it('the asset card shows payments and what is left; an asset with a payment cannot be cancelled', async () => {
    const x = await get(`${F}/${a.id}`);
    expect([x.payable.remaining, x.payments.length, x.payments[0].code]).toEqual(['600.000000', 1, 'AP-2027-00001']);
    expect(codeOf(await post(`${F}/${a.id}/cancel`, { rev: x.rev, reason: 'تجربة' }))).toEqual([409, 'HAS_PAYMENTS']);
  });

  it('reject frees the amount; cancelling an approved payment reverses the journal and the debt comes back', async () => {
    const r = (await pay({ assetId: a.id, amount: '600' })).body;
    expect(codeOf(await act(r, 'reject', admin, {}))).toEqual([400, 'REASON_REQUIRED']);
    expect((await act(r, 'reject', admin, { reason: 'مبلغ غلط' })).body.status).toBe('مرفوض');
    const last = await act((await pay({ assetId: a.id, amount: '600' })).body, 'approve'); expect(last.status).toBe(200);
    expect((await owed()).some((x) => x.action.assetId === a.id)).toBe(false);
    expect((await get(F)).rows.find((x: { id: string }) => x.id === a.id).can.pay).toBe(false);
    const c = await act(last.body, 'cancel', maker, { reason: 'اتدفع غلط' }); expect([c.status, c.body.status]).toEqual([200, 'ملغي']);
    expect(await lines('asset-payment-reversal', last.body.id)).toEqual(['2216|0.000000|600.000000|supplier:s1', '1211|600.000000|0.000000|']);
    expect((await owed()).find((x) => x.action.assetId === a.id)!.amount).toBe('600.000000');
    expect(codeOf(await act(c.body, 'cancel', maker, { reason: 'تاني مرة' }))).toEqual([400, 'NOT_LIVE']);
  });

  it('a payment, its approval and its cancellation are each saved on one connection', async () => {
    const extra = await asset({ name: 'خلاطة', cost: '50' });
    await onOneConnection(t, async (send) => {
      const r = await send(pay({ assetId: extra.id, amount: '50' })); expect([r.status, r.body.message]).toEqual([201, undefined]);
      const ok = await send(act(r.body, 'approve')); expect([ok.status, ok.body.status]).toEqual([200, 'معتمد']);
      const c = await send(act(ok.body, 'cancel', maker, { reason: 'تجربة' })); expect([c.status, c.body.status]).toEqual([200, 'ملغي']);
    });
  });

  it('opening balance on 2216 is paid by supplier; vouchers on 2216 need the supplier and reduce what is left', async () => {
    const r = await pay({ supplierId: 's2', amount: '100' }); expect([r.status, r.body.assetName]).toEqual([201, 'رصيد افتتاحي']);
    expect((await act(r.body, 'approve')).status).toBe(200);
    const left = async () => (await owed()).find((x) => x.action.supplierId === 's2')?.amount;
    expect(await left()).toBe('200.000000');
    const journal = (party: Record<string, unknown>) => ({ date: '2027-01-21', description: 'تسوية', lines: [{ accountId: acc['2216'], debit: '50', credit: '0', ...party }, { accountId: acc['3111'], debit: '0', credit: '50' }] });
    expect(codeOf(await post(`${G}/journals`, journal({})))).toEqual([400, 'PARTY_REQUIRED']);
    await t.ds.query(`INSERT INTO gl_journals (id, date, status, source, total, created_by) VALUES ('ap-man', '2027-01-21', 'draft', 'manual', 50, gen_random_uuid())`);
    await t.ds.query(`INSERT INTO gl_journal_lines (journal_id, line_no, account_id, debit, credit, party_type, party_id) VALUES ('ap-man', 1, $1, 50, 0, 'supplier', 's2'), ('ap-man', 2, $2, 0, 50, NULL, NULL)`, [acc['2216'], acc['3111']]);
    await t.ds.query(`UPDATE gl_journals SET status = 'posted', number = 'AP-MAN', posted_by = gen_random_uuid(), posted_at = now() WHERE id = 'ap-man'`);
    expect(await left()).toBe('150.000000');
    expect(codeOf(await pay({ supplierId: 's2', amount: '151' }))).toEqual([400, 'OVERPAY']);
  });

  it('numbers have no gaps, and what is left always equals the ledger balance of 2216', async () => {
    const codes = (await t.ds.query(`SELECT code FROM asset_payments ORDER BY code`)).map((r: { code: string }) => r.code);
    expect(codes).toEqual(codes.map((_: string, i: number) => `AP-2027-${String(i + 1).padStart(5, '0')}`));
    const [{ b }] = await t.ds.query(`SELECT sum(l.credit - l.debit)::numeric(20,6)::text AS b FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id WHERE l.account_id = $1 AND j.status = 'posted'`, [acc['2216']]);
    const total = await t.ds.query(`SELECT sum(x::numeric)::numeric(20,6)::text AS s FROM unnest($1::text[]) x`, [(await owed()).map((r) => r.amount)]);
    expect(total[0].s).toBe(b);
  });
});
