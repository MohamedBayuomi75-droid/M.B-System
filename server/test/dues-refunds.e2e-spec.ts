import { newUser, sync } from './app';
import { attended, D, G, J, liveLedger, LiveLedger, up } from './live-ledger';

/**
 * استرداد فلوس من شخص: سلفة رجّعها نقدي أو بتحويل، أو زيادة كان واخدها فوق مستحقاته.
 * الفلوس بتدخل الخزنة، والسلفة (1241 / 1242) بتقل بنفس المبلغ، والمطابقة مع الأستاذ فرقها صفر. بيانات صناعية بس.
 */
describe('money a person pays back', () => {
  const R = `${D}/refunds`, O = `${G}/open-items`, L = `${G}/payments-log`;
  let x: LiveLedger;
  const ok = async (r: Promise<{ status: number; body: J }>) => { const b = await r; expect([[200, 201].includes(b.status), b.body.message]).toEqual([true, undefined]); return b.body; };
  const refund = (personId: string, amount: string, date: string, more: J = {}, tok?: string) => x.post(R, { personType: 'worker', personId, amount, date, treasuryId: x.cash, method: 'نقدي', ...more }, tok);
  const advance = (personType: string, personId: string, amount: string, date: string) => ok(x.post(`${D}/pay-many`, { month: date.slice(0, 7), date, items: [{ personType, personId, amount }], type: 'advance', treasuryId: x.cash }));
  /** سلفة الشخص في «لنا»: [الباقي عليه فوق مستحقاته، رصيد السلفة] */
  const lent = async (personId: string, month: string) => { const r = (await ok(x.get(`${O}?side=receivable&month=${month}`))).rows.find((i: J) => i.partyId === personId); return r ? [Number(r.amount), Number(r.advance)] : null; };
  const right = (page: string, ...on: string[]) => ({ page, view: true, add: on.includes('add'), edit: on.includes('edit'), delete: on.includes('delete') });
  const user = async (name: string, ...pages: J[]) => (await newUser(x.t, x.admin, name, 'custom', { editData: true, deleteData: true, pages })).token;
  let w2Advance = '', back = '';

  beforeAll(async () => {
    x = await liveLedger([
      up('workers', 'w1', { name: 'عامل النجارة', code: 'WRK-1', dailyWage: 200 }), up('workers', 'w2', { name: 'عامل الحدادة', code: 'WRK-2', dailyWage: 200 }), up('workers', 'w3', { name: 'عامل البناء', code: 'WRK-3', dailyWage: 200 }),
      up('employees', 'e1', { code: 'EMP-1', name: 'منى المحاسبة', status: 'resigned', salary: 1000, hireDate: '2026-01-01', resignedAt: '2026-01-31' }), up('equipment', 'q1', { code: 'EQ-1', name: 'لودر', dailyCost: 500 }),
      attended('a1', 'worker', 'w1', '2026-01-10', 5000), attended('a2', 'worker', 'w2', '2026-01-10', 100),
    ], [{ account: '2221', debit: '150', party: ['worker', 'w3'] }, { account: '1241', debit: '200', party: ['worker', 'w3'] }, { account: '2223', debit: '80', party: ['equipment', 'q1'] }]);
    await x.accrue('2026-01');
    await advance('worker', 'w1', '2000', '2026-02-01');
    w2Advance = (await advance('worker', 'w2', '600', '2026-02-01')).ids[0];
    await advance('employee', 'e1', '3000', '2026-02-02');
  });
  afterAll(async () => x?.close());

  it('an advance paid back in cash: the money comes in, the advance goes down, and the month before does not change', async () => {
    const before = await x.available(x.cash);
    const r = await refund('w2', '500', '2026-04-02', { notes: 'رجّعها الخزنة' });
    expect([r.status, r.body.message]).toEqual([201, undefined]); back = r.body.ids[0];
    expect(r.body).toEqual({ ids: [back], total: '500', advance: '500', due: '0' });
    expect(await x.entry('worker-refund', back)).toEqual([['1211', 500, 0, ''], ['1241', 0, 500, 'w2']]);
    expect([await x.balance('1241', 'w2'), (await x.available(x.cash)) - before]).toEqual([100, 500]);
    expect([await lent('w2', '2026-03'), await lent('w2', '2026-04')]).toEqual([[500, 600], [0, 100]]);
    expect([(await x.row('2026-03', 'w2')).left, (await x.row('2026-04', 'w2')).prev, (await x.row('2026-04', 'w2')).advances, (await x.row('2026-04', 'w2')).left]).toEqual(['-500', '-500', '-500', '0']);
    for (const day of ['2026-03-31', '2026-04-30', x.today()]) await x.settled(day);
  });

  it('by bank transfer, from someone who left the company and owes more than his dues', async () => {
    const r = await ok(refund('e1', '2000', '2026-04-03', { personType: 'employee', treasuryId: x.bank, method: 'تحويل بنكي', reference: 'TR-55' }));
    expect(await x.entry('worker-refund', r.ids[0])).toEqual([['1213', 2000, 0, ''], ['1242', 0, 2000, 'e1']]);
    expect(await lent('e1', '2026-04')).toEqual([0, 1000]);
    await x.settled();
  });

  it('never more than what he has: the rest would be money that is not ours', async () => {
    const cash = await x.available(x.cash), over = await refund('w2', '100.01', '2026-04-04');
    expect([over.status, over.body.code, over.body.max]).toEqual([409, 'OVER_BALANCE', '100.00']);
    const none = await refund('w1', '2000.01', '2026-04-04'); // مستحقاته أكبر من السلفة: أكتر حاجة يرجّعها السلفة نفسها
    expect([none.status, none.body.max]).toEqual([409, '2000.00']);
    const early = await refund('w1', '100', '2026-01-20'); // السلفة اتاخدت في فبراير
    expect([early.status, early.body.code, early.body.max]).toEqual([409, 'OVER_BALANCE', '0.00']);
    expect(await x.available(x.cash)).toBe(cash);
  });

  it('what he took over his dues without an advance closes too, each account by its own part', async () => {
    const r = await ok(refund('w3', '350', '2026-04-05'));
    expect([r.ids.length, r.advance, r.due]).toEqual([2, '200', '150']);
    expect([await x.entry('worker-refund', r.ids[0]), await x.entry('worker-refund', r.ids[1])]).toEqual([[['1211', 200, 0, ''], ['1241', 0, 200, 'w3']], [['1211', 150, 0, ''], ['2221', 0, 150, 'w3']]]);
    expect([await x.balance('1241', 'w3'), await x.balance('2221', 'w3'), (await x.row('2026-04', 'w3')).left, await lent('w3', '2026-04')]).toEqual([0, 0, '0', null]);
    const q = await ok(refund('q1', '80', '2026-04-05', { personType: 'equipment' }));
    expect(await x.entry('worker-refund', q.ids[0])).toEqual([['1211', 80, 0, ''], ['2223', 0, 80, 'q1']]);
    await x.settled();
  });

  it('paying the dues after a refund takes only what is left of the advance', async () => {
    await ok(refund('w1', '1500', '2026-04-06'));
    const row = await x.row('2026-04', 'w1');
    expect([row.gross, row.advance, row.deduct, row.payable]).toEqual(['5000', '500', '500', '4500']);
    const paid = await ok(x.post(`${D}/pay-many`, { month: '2026-04', date: '2026-04-07', items: [{ personType: 'worker', personId: 'w1', amount: '4500' }], treasuryId: x.cash }));
    expect(await x.entry('worker-payment', paid.ids[0])).toEqual([['2221', 5000, 0, 'w1'], ['1241', 0, 500, 'w1'], ['1211', 0, 4500, '']]);
    expect([await x.balance('1241', 'w1'), await x.balance('2221', 'w1')]).toEqual([0, 0]);
    await x.settled();
  });

  it('shows as money in, in the one log, with its own paper', async () => {
    const rows = (await ok(x.get(`${L}?part=dues&direction=in&to=2026-04-02`))).rows;
    expect(rows.map((r: J) => [r.sourceType, r.sourceId, r.kindLabel, r.partyName, r.amount, r.treasuryName, r.cancel])).toEqual([['worker-refund', back, 'استرداد سلفة', 'عامل الحدادة', '500.000000', 'الخزنة الرئيسية', true]]);
    expect((await ok(x.get(`${L}?part=dues&direction=in&from=2026-04-05&to=2026-04-05`))).rows.map((r: J) => r.kindLabel).sort()).toEqual(['استرداد زيادة', 'استرداد زيادة', 'استرداد سلفة']);
    const paper = await ok(x.get(`${L}/worker-refund/${back}`));
    expect([paper.total, paper.docs, paper.notes, paper.files?.collection, paper.journals.length, paper.can.cancel]).toEqual(['500.000000', [{ label: 'استرداد سلفة', ref: '', amount: '500.000000' }], 'رجّعها الخزنة', 'workerPayments', 1, true]);
    // في حركات الشخص: راجعة منه، مش مدفوعة له
    const move = (await x.sheet('2026-04')).log.rows.find((m: J) => m.id === back);
    expect([move.type, move.amount, move.item]).toEqual(['refund', '-500', 'استرداد سلفة']);
  });

  it('an advance he paid back cannot be cancelled; cancelling the refund opens the advance again', async () => {
    const cancel = async (id: string) => { const rev = (await x.t.ds.query(`SELECT rev FROM legacy_records WHERE collection = 'workerPayments' AND id = $1`, [id]))[0].rev; return x.post(`${D}/pay/${id}/cancel`, { rev, reason: 'اتسجّل غلط' }); };
    const refused = await cancel(w2Advance);
    expect([refused.status, refused.body.code]).toEqual([409, 'ADVANCE_DEDUCTED']);
    const cash = await x.available(x.cash);
    expect((await cancel(back)).status).toBe(200);
    expect(await x.entry('worker-refund-reversal', back)).toEqual([['1211', 0, 500, ''], ['1241', 500, 0, 'w2']]);
    expect([await x.balance('1241', 'w2'), (await x.available(x.cash)) - cash, await lent('w2', '2026-04')]).toEqual([600, -500, [500, 600]]);
    expect((await ok(x.get(`${L}?part=dues&status=cancelled`))).rows.map((r: J) => [r.sourceType, r.sourceId, r.reason])).toEqual([['worker-refund', back, 'اتسجّل غلط']]);
    await x.settled();
  });

  it('rights come first, then the input, then the person', async () => {
    const view = await user('rf_view', right('workerDues')), clerk = await user('rf_clerk', right('workerDues', 'add')), other = await user('rf_other', right('ledger.payments', 'add'));
    for (const tok of [view, other]) for (const body of [{}, { amount: '-1' }, { personId: 'nope' }]) expect((await refund('w2', '10', '2026-04-08', body, tok)).status).toBe(403);
    const code = async (body: J, person = 'w2') => { const r = await refund(person, '10', '2026-04-08', body, clerk); return [r.status, r.body.code]; };
    expect([await code({ amount: '0' }), await code({ amount: '-1' }), await code({ amount: '1.001' }), await code({ date: '2026-02-31' })].map((r) => r[0])).toEqual([400, 400, 400, 400]);
    expect(await code({ method: 'شيك', reference: 'CH-1', treasuryId: x.bank })).toEqual([400, 'VALIDATION']);
    expect(await code({ method: 'تحويل بنكي' })).toEqual([400, 'VALIDATION']); // الخزنة مش بنك
    expect(await code({ treasuryId: undefined })).toEqual([400, 'TREASURY_REQUIRED']);
    expect(await code({}, 'nope')).toEqual([404, 'NOT_FOUND']);
    expect(await code({ date: '2025-12-31' })).toEqual([400, 'BEFORE_OPENING']);
    expect((await refund('w2', '10', '2026-04-08', {}, clerk)).status).toBe(201);
  });

  it('only this window writes a refund, and a posted one never changes', async () => {
    const forged = await sync(x.t, x.admin, { changes: [up('workerPayments', 'forged', { personType: 'worker', personId: 'w2', workerId: 'w2', type: 'refund', isAdvance: true, date: '2026-04-08', amount: 99999, treasuryId: x.cash })] });
    expect([forged.status, forged.body.code]).toEqual([400, 'REFUND_WINDOW']);
    const [{ rev, id }] = await x.t.ds.query(`SELECT rev, id FROM legacy_records WHERE collection = 'workerPayments' AND deleted_at IS NULL AND data->>'type' = 'refund' AND data->>'personId' = 'e1'`);
    const edited = await sync(x.t, x.admin, { changes: [{ collection: 'workerPayments', id, op: 'upsert', baseRev: rev, set: { amount: 1 } }] });
    expect(edited.status).toBeGreaterThanOrEqual(400);
    expect(await x.balance('1242', 'e1')).toBe(1000);
  });

  it('a refund whose entry is still waiting for its template is explained in the reconciliation, not a difference', async () => {
    await x.t.ds.query(`DELETE FROM gl_posting_templates WHERE doc_type = 'worker-refund'`);
    const r = await ok(refund('w2', '50', '2026-04-09'));
    expect(await x.entry('worker-refund', r.ids[0])).toEqual([]);
    await x.settled();
  });
});
