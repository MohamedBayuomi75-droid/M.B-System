import { newUser } from './app';
import { G, J, liveLedger, LiveLedger, up } from './live-ledger';

/**
 * إقفال فرق التحصيل من العملاء: الأصل «تحصيل جزئي»، والاختياري بيقفل المتبقي كله على حساب واحد من قايمة مقفولة
 * (دمغات ورسوم، عمولات بنكية، خصم مسموح به، ضريبة خصم من المنبع). الضريبة ممنوعة لو متخصومة في المستخلص نفسه. بيانات صناعية بس.
 */
describe('closing the difference when a client pays less', () => {
  const C = '/api/v1/client-collections', CERT = '/api/v1/client-certificates', R = '/api/v1/revenue-invoices', Q = '/api/v1/cheques';
  let x: LiveLedger, outsider = '', seller = '', adminCenter = '', projectCenter = '';
  const code = (r: { status: number; body: J }) => [r.status, r.body.code];
  const ok = async (r: Promise<{ status: number; body: J }>) => { const b = await r; expect([[200, 201].includes(b.status), b.body.message]).toEqual([true, undefined]); return b.body; };
  const collect = (body: J, tok?: string) => x.post(C, { customerId: 'cu1', collectionDate: '2026-03-10', method: 'تحويل بنكي', treasuryId: body.method === 'شيك' ? undefined : x.bank, ...body }, tok);
  const cancel = (id: string) => ok(x.post(`${C}/${id}/cancel`, { reason: 'اتسجّل غلط' }));
  /** أول سطر في ورقة التحصيل: اتحصّل على إيه، والمستند نفسه عشان يتفتح منها */
  const paid = async (id: string) => (await ok(x.get(`${G}/payments-log/client-collection/${id}`))).docs[0];
  const contract = async (customerId = 'cu1') => (await ok(x.post('/api/v1/client-contracts', { customerId, projectId: 'p1', title: 'عقد تشطيبات', originalValue: '1000000', retentionPct: '0' }))).id as string;
  /** مستخلص معتمد ومترحّل: بعقد لوحده، أو تاني على نفس العقد */
  const certificate = async (works: string, more: J = {}, on?: string) => {
    const c = await ok(x.post(CERT, { contractId: on ?? (await contract()), certDate: '2026-03-01', currentWorks: works, ...more }));
    const sent = await ok(x.post(`${CERT}/${c.id}/submit`));
    await ok(x.post(`/api/v1/approvals/requests/${sent.approvalRequestId}/approve`, {}, x.fm.token));
    return cert(c.id);
  };
  const cert = async (id: string) => (await x.get(`${CERT}/${id}`)).body;
  const state = async (id: string) => { const c = await cert(id); return [c.status, Number(c.collected)]; };
  const open = async (ref: string) => (await x.get(`${G}/open-items?side=receivable&asOf=2026-12-31`)).body.rows.filter((r: J) => r.ref === ref).map((r: J) => [r.kind, Number(r.amount)]);
  const closing = async (q: string, tok?: string) => (await x.get(`${C}/closing?${q}`, tok)).body;
  const saved = async () => (await x.t.ds.query(`SELECT (SELECT count(*) FROM client_collections)::int AS c, (SELECT count(*) FROM gl_journals)::int AS j`))[0];
  /** مركز تكلفة سطر الفرق في قيد التحصيل */
  const center = async (id: string, account: string) => (await x.t.ds.query(`SELECT l.cost_center_id AS cc FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id WHERE j.source_type = 'client-collection' AND j.source_id = $1 AND l.account_id = $2`, [id, x.account[account]]))[0].cc;

  beforeAll(async () => {
    x = await liveLedger([up('projects', 'p1', { name: 'برج النيل', code: 'PRJ-001' }), up('clients.customers', 'cu1', { name: 'عميل الأبراج' }), up('clients.customers', 'cu2', { name: 'عميل الفيلات' })]);
    await ok(x.post('/api/v1/approvals/config/document-types', { code: 'client-certificate', name: 'مستخلص عميل', module: 'clients.invoices' }));
    await ok(x.post('/api/v1/approvals/config/workflows', { documentType: 'client-certificate', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: x.fm.id }] }] }));
    outsider = (await newUser(x.t, x.admin, 'diff_out', 'warehouse')).token;
    seller = (await newUser(x.t, x.admin, 'diff_maker', 'admin')).token;
    const centers = (await x.get(`${G}/cost-centers`)).body.rows;
    adminCenter = centers.find((c: J) => c.kind === 'admin').id;
    projectCenter = centers.find((c: J) => c.kind === 'project').id;
  });
  afterAll(async () => x?.close());

  it('paying less stays a partial collection unless the difference is closed on purpose', async () => {
    const c = await certificate('10000');
    const r = await ok(collect({ certificateId: c.id, amount: '9950' }));
    expect([r.difference, r.differenceKind, await x.entry('client-collection', r.id)]).toEqual(['0.000000', null, [['1213', 9950, 0, ''], ['1221', 0, 9950, 'cu1']]]);
    expect([await state(c.id), await open(c.code)]).toEqual([['محصّل جزئياً', 9950], [['certificate', 50]]]);
    // اللي فاضل نفسه ممكن يتقفل بعدين مع آخر دفعة
    const last = await ok(collect({ certificateId: c.id, amount: '30', differenceKind: 'discount', difference: '20' }));
    expect(await x.entry('client-collection', last.id)).toEqual([['1213', 30, 0, ''], ['6412', 20, 0, ''], ['1221', 0, 50, 'cu1']]);
    expect([await state(c.id), await open(c.code)]).toEqual([['محصّل', 10000], []]);
    await x.settled();
  });

  it.each([['stamps', '5164', 'project'], ['bank', '6124', 'admin'], ['discount', '6412', 'admin'], ['withholding', '1248', '']])('%s: closes the certificate on its own account, and cancelling brings everything back', async (kind, account, where) => {
    const c = await certificate('10000'), before = await x.available(x.bank);
    const r = await ok(collect({ certificateId: c.id, amount: '9950', differenceKind: kind, difference: '50.00' }));
    expect(await paid(r.id)).toEqual({ label: 'مستخلص', ref: c.code, amount: '9950.000000', source: { type: 'client-certificate', id: c.id } });
    expect([Number(r.amount), Number(r.difference), r.differenceKind]).toEqual([9950, 50, kind]);
    expect(await x.entry('client-collection', r.id)).toEqual([['1213', 9950, 0, ''], [account, 50, 0, ''], ['1221', 0, 10000, 'cu1']]);
    expect(await center(r.id, account)).toBe({ project: projectCenter, admin: adminCenter, '': null }[where]);
    expect([await state(c.id), await open(c.code), (await x.available(x.bank)) - before]).toEqual([['محصّل', 10000], [], 9950]);
    expect(code(await collect({ certificateId: c.id, amount: '1' }))).toEqual([409, 'CERT_NOT_OPEN']);
    await x.settled();
    await cancel(r.id);
    expect(await x.entry('client-collection-reversal', r.id)).toEqual([['1213', 0, 9950, ''], [account, 0, 50, ''], ['1221', 10000, 0, 'cu1']]);
    expect([await state(c.id), await open(c.code), await x.available(x.bank)]).toEqual([['معتمد', 0], [['certificate', 10000]], before]);
    await x.settled();
  });

  it('withholding already taken in the certificate is shown, and is never taken twice', async () => {
    const on = await contract(), first = await certificate('10000', { withholdingPct: '1' }, on);
    expect(Number(first.payable)).toBe(9900);
    const info = await closing(`certificateId=${first.id}`), tax = info.kinds.find((k: J) => k.id === 'withholding');
    expect([Number(info.remaining), Number(info.withheld), info.kinds.map((k: J) => [k.id, k.label, k.blocked])]).toEqual([9900, 100, [['stamps', 'دمغات ورسوم', false], ['bank', 'عمولات ومصاريف بنكية', false], ['discount', 'خصم مسموح به', false], ['withholding', 'ضريبة خصم من المنبع', true]]]);
    expect(tax.reason).toContain('100.00');
    const before = await saved(), twice = await collect({ certificateId: first.id, amount: '9800', differenceKind: 'withholding', difference: '100' });
    expect([...code(twice), twice.body.message.includes('100.00'), await saved()]).toEqual([409, 'WITHHOLDING_TAKEN', true, before]);
    await ok(collect({ certificateId: first.id, amount: '9880', differenceKind: 'stamps', difference: '20' }));
    // المستخلص التاني: ضريبته هو بس (التراكمي ناقص اللي قبله)
    const second = await certificate('5000', { withholdingPct: '1' }, on);
    expect(Number((await closing(`certificateId=${second.id}`)).withheld)).toBe(50);
    // ومستخلص من غير ضريبة: مسموح
    const free = await certificate('3000');
    expect((await closing(`certificateId=${free.id}`)).kinds.some((k: J) => k.blocked)).toBe(false);
    await x.settled();
  });

  it('refuses a difference that is missing, stale, unknown, or without a document, and saves nothing', async () => {
    const c = await certificate('1000'), before = await saved(), on = { certificateId: c.id };
    expect(code(await collect({ amount: '900', differenceKind: 'stamps', difference: '100' }))).toEqual([400, 'DIFFERENCE_NEEDS_DOCUMENT']);
    expect(code(await collect({ ...on, amount: '1000', differenceKind: 'stamps', difference: '0' }))).toEqual([400, 'NO_DIFFERENCE']);
    expect(code(await collect({ ...on, amount: '900', differenceKind: 'stamps', difference: '99.99' }))).toEqual([409, 'DIFFERENCE_CHANGED']);
    expect(code(await collect({ ...on, amount: '900', differenceKind: 'stamps' }))).toEqual([400, 'DIFFERENCE_AMOUNT']);
    expect(code(await collect({ ...on, amount: '900', difference: '100' }))).toEqual([400, 'DIFFERENCE_AMOUNT']);
    expect((await collect({ ...on, amount: '900', differenceKind: 'salaries', difference: '100' })).status).toBe(400);
    expect(code(await collect({ ...on, amount: '1000.01', differenceKind: 'stamps', difference: '1' }))).toEqual([422, 'OVER_COLLECTION']);
    expect((await collect({ bogus: 1 }, outsider)).status).toBe(403);
    expect((await x.get(`${C}/closing?certificateId=nope`, outsider)).status).toBe(403);
    expect((await x.get(`${C}/closing?certificateId=00000000-0000-0000-0000-000000000000`)).status).toBe(404);
    expect((await x.get(`${C}/closing`)).status).toBe(400);
    expect(await saved()).toEqual(before);
  });

  it('a credit revenue invoice closes the same way', async () => {
    const draft = await ok(x.post(R, { kind: 'supervision', customerId: 'cu1', projectId: 'p1', date: '2026-03-01', description: 'إشراف مارس', amount: '800', settlement: 'credit' }, seller));
    const inv = await ok(x.post(`${R}/${draft.id}/approve`, { rev: draft.rev }));
    const collected = async () => Number((await x.get(R)).body.rows.find((r: J) => r.id === inv.id).collected);
    expect([Number((await closing(`revenueInvoiceId=${inv.id}`)).remaining), await open(inv.code)]).toEqual([800, [['revenue', 800]]]);
    const r = await ok(collect({ revenueInvoiceId: inv.id, amount: '785', differenceKind: 'bank', difference: '15' }));
    expect(await paid(r.id)).toEqual({ label: 'فاتورة إيراد', ref: inv.code, amount: '785.000000', source: { type: 'revenue-invoice', id: inv.id } });
    expect(await x.entry('client-collection', r.id)).toEqual([['1213', 785, 0, ''], ['6124', 15, 0, ''], ['1221', 0, 800, 'cu1']]);
    expect([await collected(), await open(inv.code), ...code(await collect({ revenueInvoiceId: inv.id, amount: '0.01' }))]).toEqual([800, [], 422, 'OVER_COLLECTION']);
    await x.settled();
    await cancel(r.id);
    expect([await collected(), await open(inv.code)]).toEqual([0, [['revenue', 800]]]);
    await x.settled();
  });

  it('a cheque that bounces brings back its own amount only; the closed difference stays until the collection is cancelled', async () => {
    const c = await certificate('6000'), r = await ok(collect({ certificateId: c.id, method: 'شيك', refNo: 'CH-77', amount: '5900', differenceKind: 'discount', difference: '100' }));
    expect(await x.entry('client-collection', r.id)).toEqual([['1214', 5900, 0, ''], ['6412', 100, 0, ''], ['1221', 0, 6000, 'cu1']]);
    await x.settled();
    const owed = await x.balance('1221', 'cu1'), n = await ok(x.post(`${Q}/notices`, { outcome: 'bounced', date: '2026-03-20', items: [{ sourceType: 'client-collection', sourceId: r.id }] }));
    expect([(await x.balance('1221', 'cu1')) - owed, (await x.get(`${G}/open-items?side=receivable&asOf=2026-12-31`)).body.rows.filter((i: J) => i.kind === 'bounced').map((i: J) => Number(i.amount))]).toEqual([5900, [5900]]);
    await x.settled();
    await x.settled('2026-03-15');
    expect(code(await x.post(`${C}/${r.id}/cancel`, { reason: 'الشيك ارتد' }))).toEqual([409, 'HAS_SETTLEMENT']);
    await ok(x.post(`${Q}/notices/${n.noticeId}/cancel`, { reason: 'الإشعار غلط' }));
    await cancel(r.id);
    expect([await state(c.id), await open(c.code)]).toEqual([['معتمد', 0], [['certificate', 6000]]]);
    await x.settled();
  });

  it('every report sees the client as settled, and the treasury sees only the money', async () => {
    const on = await contract('cu2'), c = await certificate('2000', {}, on);
    const r = await ok(collect({ customerId: 'cu2', certificateId: c.id, amount: '1950', differenceKind: 'stamps', difference: '50' }));
    const st = (await x.get('/api/v1/client-accounts/cu2/statement')).body;
    expect(st.rows.map((m: J) => [m.type, Number(m.debit), Number(m.credit), Number(m.balance)])).toEqual([['مستخلص', 2000, 0, 2000], ['تحصيل', 0, 1950, 50], ['فرق تحصيل', 0, 50, 0]]);
    expect(st.rows[2].desc).toBe(`دمغات ورسوم — فرق تحصيل ${r.code}`);
    const of = (body: J, id = 'customerId') => { const m = body.rows.find((i: J) => i[id] === 'cu2'); return [Number(m.collected), Number(m.balance ?? m.outstanding)]; };
    expect([of((await x.get('/api/v1/client-accounts')).body), of((await x.get('/api/v1/client-reports/summary')).body), of((await x.get('/api/v1/client-reports/by-project')).body)]).toEqual([[2000, 0], [2000, 0], [2000, 0]]);
    expect(await x.balance('1221', 'cu2')).toBe(0);
    const chain = (await x.get(`/api/v1/client-comparison?customerId=cu2&contractId=${on}`)).body.chain;
    expect([Number(chain.payable), Number(chain.collected), Number(chain.outstanding)]).toEqual([2000, 2000, 0]);
    // لنا = باقي العملاء في الإيرادات وربحية المشاريع والذمم
    const due = (await x.get(`${G}/open-items?side=receivable&asOf=2026-12-31`)).body.totals.total;
    const project = (await x.get('/api/v1/accounts-reports/summary')).body.rows.find((p: J) => p.projectId === 'p1');
    const sales = (await x.t.ds.query(`SELECT coalesce(sum(amount), 0)::float AS a FROM revenue_invoices WHERE status = 'معتمد'`))[0].a;
    expect([Number((await x.get(`${G}/revenue/summary`)).body.totals.outstanding), Number(project.outstanding) + sales]).toEqual([Number(due), Number(due)]);
    // الفلوس اللي دخلت بس: سجل السداد والتحصيل وقايمة التحصيلات
    const list = (await x.get(`${C}?customerId=cu2`)).body;
    expect([Number(list.totalCollected), Number(list.totalDifference), list.items.map((i: J) => [Number(i.amount), Number(i.difference), i.differenceLabel])]).toEqual([1950, 50, [[1950, 50, 'دمغات ورسوم']]]);
    await x.settled();
  });
});
