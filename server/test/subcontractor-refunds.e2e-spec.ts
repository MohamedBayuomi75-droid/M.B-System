import { newUser } from './app';
import { G, J, liveLedger, LiveLedger } from './live-ledger';

/**
 * فلوس المقاول واخدها زيادة: دفعة مقدمة بموافقة صريحة، واستردادها منه نقدي أو بتحويل بحدود اللي عليه بس.
 * القيد على 2212 بالمقاول نفسه، والمطابقة فرقها صفر بعد كل حركة. بيانات صناعية بس.
 */
describe('money paid ahead to a subcontractor, and money he pays back', () => {
  const S = '/api/v1/subcontractors', O = `${G}/open-items`, L = `${G}/payments-log`;
  let x: LiveLedger, sub = '', debtor = '', back: J = {};
  const ok = async (r: Promise<{ status: number; body: J }>) => { const b = await r; expect([[200, 201].includes(b.status), b.body.message]).toEqual([true, undefined]); return b.body; };
  const pay = (subcontractorId: string, kind: string, amount: string, date: string, more: J = {}, tok?: string) => x.post(`${S}/payments`, { subcontractorId, kind, amount, date, method: 'تحويل بنكي', treasuryId: x.bank, transferRef: 'T-1', ...more }, tok);
  const due = async (id: string) => Number((await ok(x.get(`${S}/parties`))).find((p: J) => p.id === id).due);
  const prepaid = async (id: string, month = '2026-04') => { const r = (await ok(x.get(`${O}?side=receivable&month=${month}`))).rows.find((i: J) => i.partyId === id); return r ? [Number(r.amount), r.action.type] : null; };
  const cancel = async (p: J) => ok(x.post(`${S}/payments/${p.id}/cancel`, { rev: p.rev, reason: 'اتسجّلت غلط' }));

  beforeAll(async () => {
    x = await liveLedger([{ collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { id: 'p1', name: 'برج النيل', code: 'PRJ-001' } }], async (post) => {
      sub = (await post(`${S}/parties`, { name: 'مقاول المباني' })).body.id;
      debtor = (await post(`${S}/parties`, { name: 'مقاول عليه فلوس' })).body.id;
      return [{ account: '2212', debit: '500', party: ['subcontractor', debtor] }];
    });
    await ok(x.post('/api/v1/approvals/config/document-types', { code: 'subcontractor-certificate', name: 'مستخلص مقاول باطن', module: 'subcontractors.home' }));
    await ok(x.post('/api/v1/approvals/config/workflows', { documentType: 'subcontractor-certificate', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: x.fm.id }] }] }));
    let k = await ok(x.post(`${S}/contracts`, { subcontractorId: sub, projectId: 'p1', title: 'عقد مباني', contractDate: '2026-01-02', retentionPct: '10', items: [{ description: 'مباني', unit: 'م3', qty: '50', price: '200' }] }));
    k = await ok(x.post(`${S}/contracts/${k.id}/status`, { rev: k.rev, status: 'ساري' }));
    const cert = await ok(x.post(`${S}/certificates`, { contractId: k.id, certDate: '2026-03-05', lines: [{ itemId: k.items[0].id, qty: '10' }] }));
    await ok(x.post(`/api/v1/approvals/requests/${(await ok(x.post(`${S}/certificates/${cert.id}/submit`))).approvalRequestId}/approve`, {}, x.fm.token));
  });
  afterAll(async () => x?.close());

  it('paying more than he is owed needs a clear yes: the rest is an advance payment', async () => {
    expect(await due(sub)).toBe(1800); // 2000 أعمال ناقص 10% محتجز
    const no = await pay(sub, 'pay', '2500', '2026-04-01');
    expect([no.status, no.body.code, no.body.owed, no.body.excess]).toEqual([422, 'OVER_BALANCE', '1800.00', '700.00']);
    const p = await ok(pay(sub, 'pay', '2500', '2026-04-01', { advance: true }));
    expect(await x.entry('subcontractor-payment', p.id)).toEqual([['2212', 2500, 0, sub], ['1213', 0, 2500, '']]);
    expect([await due(sub), await prepaid(sub)]).toEqual([-700, [700, 'sub-refund']]);
    // المحتجز ملوش زيادة: بيترد اللي اتحجز بس
    const held = await pay(sub, 'retention', '200.01', '2026-04-01', { advance: true });
    expect([held.status, held.body.code]).toEqual([422, 'OVER_BALANCE']);
    await x.settled();
  });

  it('he pays part of it back in cash: the money comes in and his balance goes down', async () => {
    const before = await x.available(x.cash);
    back = await ok(pay(sub, 'refund', '300', '2026-04-02', { method: 'نقدي', treasuryId: x.cash, transferRef: '', notes: 'رجّعها الخزنة' }));
    expect([back.kind, back.code]).toEqual(['refund', expect.stringMatching(/^SCP-\d{4}-\d{5}$/)]);
    expect(await x.entry('subcontractor-payment', back.id)).toEqual([['2212', 0, 300, sub], ['1211', 300, 0, '']]);
    expect([await due(sub), await prepaid(sub), (await x.available(x.cash)) - before]).toEqual([-400, [400, 'sub-refund'], 300]);
    const lines = (await ok(x.get(`${S}/parties/${sub}/statement`))).rows;
    expect(lines.map((l: J) => [l.type, Number(l.amount), Number(l.due)])).toEqual([['مستخلص', 1800, 1800], ['سداد', 2500, -700], ['استرداد', 300, -400]]);
    await x.settled();
  });

  it('never more than what he owes, and not by cheque', async () => {
    expect(await due(debtor)).toBe(-500); // رصيده الافتتاحي مدين
    const over = await pay(debtor, 'refund', '500.01', '2026-04-03');
    expect([over.status, over.body.code, over.body.owed]).toEqual([422, 'OVER_BALANCE', '500.00']);
    expect([(await pay(debtor, 'refund', '100', '2026-04-03', { method: 'شيك' })).body.code, (await pay(debtor, 'refund', '100', '2026-04-03', { treasuryId: undefined })).body.code]).toEqual(['REFUND_BY_CHEQUE', 'TREASURY_REQUIRED']);
    const all = await ok(pay(debtor, 'refund', '500', '2026-04-03'));
    expect([await x.entry('subcontractor-payment', all.id), await due(debtor), await prepaid(debtor)]).toEqual([[['2212', 0, 500, debtor], ['1213', 500, 0, '']], 0, null]);
    await x.settled();
  });

  it('is money in, in the one log, with its own name', async () => {
    const rows = (await ok(x.get(`${L}?part=subs&direction=in`))).rows;
    expect(rows.map((r: J) => [r.sourceType, r.kindLabel, r.partyName, r.amount, r.method, r.state])).toEqual([['subcontractor-payment', 'استرداد من مقاول', 'مقاول عليه فلوس', '500.000000', 'تحويل بنكي', ''], ['subcontractor-payment', 'استرداد من مقاول', 'مقاول المباني', '300.000000', 'نقدي', '']]);
    const paper = await ok(x.get(`${L}/subcontractor-payment/${back.id}`));
    expect([paper.docs, paper.notes, paper.can.cancel]).toEqual([[{ label: 'استرداد دفعة مقدمة', ref: '', amount: '300.000000' }], 'رجّعها الخزنة', true]);
  });

  it('cancelling the refund puts the balance back with a reversing entry', async () => {
    await cancel(back);
    expect(await x.entry('subcontractor-payment-reversal', back.id)).toEqual([['2212', 300, 0, sub], ['1211', 0, 300, '']]);
    expect([await due(sub), await prepaid(sub)]).toEqual([-700, [700, 'sub-refund']]);
    await x.settled();
  });

  it('an advance cheque that bounced by mistake can stand again', async () => {
    const p = await ok(pay(debtor, 'pay', '250', '2026-04-05', { method: 'شيك', transferRef: 'CH-77', chequeBank: 'البنك الأهلي', advance: true }));
    const n = await ok(x.post('/api/v1/cheques/notices', { outcome: 'bounced', date: '2026-04-06', items: [{ sourceType: 'subcontractor-payment', sourceId: p.id }] }));
    expect(await due(debtor)).toBe(0);
    await ok(x.post(`/api/v1/cheques/notices/${n.noticeId}/cancel`, { reason: 'الشيك ماارتدش' }));
    expect(await due(debtor)).toBe(-250);
    await x.settled();
  });

  it('rights come first; an entry still waiting for its template is explained, and its money is not spent before', async () => {
    const view = (await newUser(x.t, x.admin, 'sr_view', 'custom', { editData: true, pages: [{ page: 'subcontractors.home', view: true, add: false, edit: false, delete: false }] })).token;
    for (const body of [{}, { amount: '-1' }, { subcontractorId: 'nope' }]) expect((await pay(debtor, 'refund', '10', '2026-04-08', body, view)).status).toBe(403);
    await x.t.ds.query(`DELETE FROM gl_posting_templates WHERE doc_type = 'subcontractor-payment'`);
    const before = await x.available(x.bank), p = await ok(pay(debtor, 'refund', '100', '2026-04-08'));
    expect([await x.entry('subcontractor-payment', p.id), (await x.available(x.bank)) - before]).toEqual([[], 0]);
    await x.settled();
  });
});
