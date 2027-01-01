import { attended, D, G, J, liveLedger, LiveLedger, up } from './live-ledger';

/**
 * تقسيط السلفة وقت الصرف: السلفة على حساب السلف (1241) لحد ما تتخصم، والدفعة بتخصم منها المبلغ المختار بس،
 * والباقي بيفضل مفتوح للشهر اللي بعده — و«علينا» و«مستحقات الشهر» والدفتر رقم واحد بعد كل خطوة.
 */
describe('an advance deducted in instalments', () => {
  let x: LiveLedger;
  const many = (month: string, date: string, items: J[], extra: J = {}) => x.post(`${D}/pay-many`, { month, date, items, treasuryId: x.cash, ...extra });
  const w = (personId: string, amount: string, deduct?: string) => ({ personType: 'worker', personId, amount, ...(deduct === undefined ? {} : { deduct }) });
  const code = (r: { status: number; body: J }) => [r.status, r.body.code];
  /** المستحق قبل السلفة، والسلفة المفتوحة، والخصم الافتراضي، والصافي، والباقي في الشهر */
  const four = async (month: string, id = 'w1') => { const r = await x.row(month, id); return [r.gross, r.advance, r.deduct, r.payable, r.left]; };
  /** الذمم: «علينا» للشخص، وفي «لنا» سلفته المفتوحة واللي زايد منها عن مستحقاته */
  const owed = async (id = 'w1') => {
    const of = async (side: string) => (await x.get(`${G}/open-items?side=${side}&asOf=2026-12-31`)).body.rows.filter((i: J) => i.partyId === id) as J[], lent = await of('receivable');
    return [(await of('payable')).map((i) => Number(i.amount)), lent.reduce((a, i) => a + Number(i.advance), 0), lent.reduce((a, i) => a + Number(i.amount), 0)];
  };
  const books = async (id = 'w1') => [await x.balance('2221', id), await x.balance('1241', id)];
  let advance = '', first = '', expense = '';

  beforeAll(async () => {
    x = await liveLedger([
      up('workers', 'w1', { code: 'WRK-1', name: 'عامل أول', status: 'active', dailyWage: 5000 }), up('workers', 'w2', { code: 'WRK-2', name: 'عامل تاني', status: 'active', dailyWage: 100 }),
      up('workers', 'w3', { code: 'WRK-3', name: 'عامل بسلفة قديمة', status: 'active', dailyWage: 100 }), up('equipment', 'q1', { code: 'EQ-1', name: 'لودر مؤجر', status: 'active', dailyCost: 1000 }),
      attended('a1', 'worker', 'w1', '2026-01-10', 5000), attended('a2', 'worker', 'w1', '2026-02-10', 5000), attended('a3', 'worker', 'w3', '2026-01-11', 900),
      up('equipmentDaily', 'ed1', { equipmentId: 'q1', date: '2026-01-12', days: 1, hours: 8 }),
    ], [{ account: '1241', debit: '600', party: ['worker', 'w3'] }]);
  });
  afterAll(async () => x?.close());

  it('money taken ahead sits on the advances account, and the sheet shows the due before it', async () => {
    const r = await many('2026-01', '2026-01-05', [w('w1', '2000')], { type: 'advance' });
    expect([r.status, r.body.message, r.body.advance, r.body.ids.length]).toEqual([201, undefined, '2000', 1]);
    advance = r.body.ids[0];
    expect(await x.entry('worker-payment', advance)).toEqual([['1241', 2000, 0, 'w1'], ['1211', 0, 2000, '']]);
    expect(await four('2026-01')).toEqual(['5000', '2000', '2000', '3000', '3000']);
    await x.settled();
    for (const m of ['2026-01', '2026-02']) await x.accrue(m);
    // قيد الشهر: التكلفة والمستحق كاملين، والسلفة مفتوحة زي ما هي
    expect([await x.entry('labor-accrual', 'worker:w1:2026-01'), await books()]).toEqual([[['5121', 5000, 0, ''], ['2221', 0, 5000, 'w1']], [-10000, 2000]]);
    expect(await owed()).toEqual([[8000], 2000, 0]);
    await x.settled();
  });

  it('the first instalment: only what was chosen leaves the advance, and the net leaves the cash', async () => {
    const before = await x.available(x.cash);
    const r = await many('2026-01', '2026-02-01', [w('w1', '4500', '500')]);
    expect([r.status, r.body.message, r.body.total, r.body.deducted, r.body.advance]).toEqual([201, undefined, '4500', '500', '0']);
    first = r.body.ids[0];
    expect(await x.entry('worker-payment', first)).toEqual([['2221', 5000, 0, 'w1'], ['1241', 0, 500, 'w1'], ['1211', 0, 4500, '']]);
    expect([before - (await x.available(x.cash)), await books()]).toEqual([4500, [-5000, 1500]]);
    expect([await four('2026-01'), await four('2026-02')]).toEqual([['0', '1500', '0', '0', '-1500'], ['5000', '1500', '1500', '3500', '3500']]);
    expect(await owed()).toEqual([[3500], 1500, 0]);
    const line = (await x.sheet('2026-01')).log.rows.find((l: J) => l.id === first);
    expect([line.type, line.amount, line.deducted]).toEqual(['pay', '4500', '500']);
    await x.settled();
  });

  it('never more than the open advance or the due, and a zero payment needs a deduction', async () => {
    const count = async () => Number((await x.t.ds.query(`SELECT count(*)::int AS n FROM legacy_records WHERE collection = 'workerPayments' AND deleted_at IS NULL`))[0].n);
    const n = await count();
    const over = await many('2026-02', '2026-03-01', [w('w1', '3000', '1500.01')]);
    expect([...code(over), over.body.message]).toEqual([400, 'DEDUCT_OVER', 'الخصم من سلفة «عامل أول» (1,500.01 ج.م) أكبر من المسموح 1,500 ج.م: السلفة المفتوحة 1,500 ج.م والمستحق 5,000 ج.م']);
    expect(code(await many('2026-02', '2026-03-01', [w('w2', '0', '10')]))).toEqual([400, 'DEDUCT_OVER']);
    for (const bad of [w('w1', '0'), w('w1', '0', '0'), w('w1', '0', '0.00')]) expect(code(await many('2026-02', '2026-03-01', [bad]))).toEqual([400, 'VALIDATION']);
    expect((await many('2026-02', '2026-03-01', [w('w1', '10', '-5')])).status).toBe(400);
    expect(code(await many('2026-02', '2026-03-01', [w('w1', '100', '50')], { type: 'advance' }))).toEqual([400, 'VALIDATION']);
    // بعد خصم 500 الصافي 4500، فالزيادة عنه لسه محتاجة موافقة إنها سلفة
    const more = await many('2026-02', '2026-03-01', [w('w1', '4600', '500')]);
    expect([...code(more), more.body.people]).toEqual([409, 'OVER_BALANCE', [{ personType: 'worker', personId: 'w1', name: 'عامل أول', payable: '4500', excess: '100' }]]);
    expect(await count()).toBe(n);
  });

  it('the second instalment closes it: by default everything that can be deducted is', async () => {
    const r = await many('2026-02', '2026-03-01', [w('w1', '3500')], { treasuryId: x.bank });
    expect([r.status, r.body.message, r.body.deducted]).toEqual([201, undefined, '1500']);
    expect(await x.entry('worker-payment', r.body.ids[0])).toEqual([['2221', 5000, 0, 'w1'], ['1241', 0, 1500, 'w1'], ['1213', 0, 3500, '']]);
    expect([await books(), await four('2026-02'), await owed()]).toEqual([[0, 0], ['0', '0', '0', '0', '0'], [[], 0, 0]]);
    await x.settled();
    // إلغاء القسط بيرجّع الاتنين: المستحق كامل، والسلفة اللي اتخصمت معاه
    const line = (await x.sheet('2026-02')).log.rows.find((l: J) => l.id === r.body.ids[0]);
    expect((await x.post(`${D}/pay/${line.id}/cancel`, { rev: line.rev, reason: 'اتسجّل على البنك غلط' })).status).toBe(200);
    expect(await x.entry('worker-payment-reversal', line.id)).toEqual([['2221', 0, 5000, 'w1'], ['1241', 1500, 0, 'w1'], ['1213', 3500, 0, '']]);
    expect([await books(), await four('2026-02'), await owed()]).toEqual([[-5000, 1500], ['5000', '1500', '1500', '3500', '3500'], [[3500], 1500, 0]]);
    await x.settled();
  });

  it('an advance that was already deducted from cannot be cancelled before that payment', async () => {
    const find = async (id: string) => (await x.sheet('2026-01')).log.rows.find((l: J) => l.id === id);
    const taken = await find(advance);
    expect(code(await x.post(`${D}/pay/${advance}/cancel`, { rev: taken.rev, reason: 'السلفة اتسجّلت غلط' }))).toEqual([409, 'ADVANCE_DEDUCTED']);
    const paid = await find(first);
    expect((await x.post(`${D}/pay/${first}/cancel`, { rev: paid.rev, reason: 'نعيد الدفعة' })).status).toBe(200);
    expect([await books(), await four('2026-01')]).toEqual([[-10000, 2000], ['5000', '2000', '2000', '3000', '3000']]);
    expect((await x.post(`${D}/pay/${advance}/cancel`, { rev: taken.rev, reason: 'السلفة اتسجّلت غلط' })).status).toBe(200);
    expect([await books(), await four('2026-01')]).toEqual([[-10000, 0], ['5000', '0', '0', '5000', '5000']]);
    await x.settled();
  });

  it('an expense paid for the person is an advance too, and the same rule protects it', async () => {
    const e = await x.post('/api/v1/expenses', { personKind: 'worker', personId: 'w2', date: '2026-02-05', lines: [{ item: 'أكل', amount: '40' }] });
    expect([e.status, e.body.message]).toEqual([201, undefined]);
    expense = e.body.id;
    expect(await x.entry('expense-advance', e.body.id)).toEqual([['1241', 40, 0, 'w2'], ['1212', 0, 40, '']]);
    expect(await four('2026-02', 'w2')).toEqual(['0', '40', '0', '0', '-40']);
    await x.settled();
  });

  it('an advance from the opening balances is open from the first month, with no cash needed when it covers the due', async () => {
    expect(await four('2026-01', 'w3')).toEqual(['900', '600', '600', '300', '300']);
    // خصم من غير صرف: 600 من المستحق بتقفل السلفة، ومفيش فلوس خرجت
    const cash = await x.available(x.cash), r = await many('2026-01', '2026-01-31', [w('w3', '0', '600')], { treasuryId: undefined });
    expect([r.status, r.body.message, r.body.total, r.body.deducted, await x.available(x.cash)]).toEqual([201, undefined, '0', '600', cash]);
    expect(await x.entry('worker-payment', r.body.ids[0])).toEqual([['2221', 600, 0, 'w3'], ['1241', 0, 600, 'w3']]);
    expect([await books('w3'), await four('2026-01', 'w3')]).toEqual([[-300, 0], ['300', '0', '0', '300', '300']]);
    await x.settled();
  });

  it('equipment money paid above its due is deducted the same way', async () => {
    const q = (amount: string, deduct?: string) => ({ personType: 'equipment', personId: 'q1', amount, ...(deduct === undefined ? {} : { deduct }) });
    expect((await many('2026-01', '2026-01-20', [q('700')], { type: 'advance' })).status).toBe(201);
    expect(await four('2026-01', 'q1')).toEqual(['1000', '700', '700', '300', '300']);
    const r = await many('2026-01', '2026-02-02', [q('800', '200')]);
    expect(await x.entry('worker-payment', r.body.ids[0])).toEqual([['2223', 1000, 0, 'q1'], ['1241', 0, 200, 'q1'], ['1211', 0, 800, '']]);
    expect(await four('2026-01', 'q1')).toEqual(['0', '500', '0', '0', '-500']);
    await x.settled();
  });

  it('the old pay window deducts what the due can no longer cover, so nothing is paid twice', async () => {
    const add = await x.post('/api/sync', { changes: [attended('a9', 'worker', 'w2', '2026-02-20', 1000)] });
    expect(add.status).toBe(200);
    expect(await four('2026-02', 'w2')).toEqual(['1000', '40', '40', '960', '960']);
    const pay = (amount: string) => x.post(`${D}/pay`, { mode: 'pay', personType: 'worker', personId: 'w2', date: '2026-02-25', payKind: 'daily', lines: [{ item: 'دفع يوميات', amount }], treasuryId: x.cash });
    const part = await pay('500');
    expect([part.status, part.body.message, await x.entry('worker-payment', part.body.ids[0])]).toEqual([201, undefined, [['2221', 500, 0, 'w2'], ['1211', 0, 500, '']]]);
    expect(await four('2026-02', 'w2')).toEqual(['500', '40', '40', '460', '460']); // لسه تقدر تقسّطها
    const rest = await pay('460');
    expect(await x.entry('worker-payment', rest.body.ids[0])).toEqual([['2221', 500, 0, 'w2'], ['1241', 0, 40, 'w2'], ['1211', 0, 460, '']]);
    expect(await four('2026-02', 'w2')).toEqual(['0', '0', '0', '0', '0']);
    await x.settled();
    // المصروف اتخصم كله في الدفعة الأخيرة، فإلغاؤه لوحده كان هيسيب المستحق مدفوع من سلفة مش موجودة
    expect(code(await x.post(`/api/v1/expenses/${expense}/cancel`, { reason: 'اتكرر' }))).toEqual([409, 'ADVANCE_DEDUCTED']);
    const line = (await x.sheet('2026-02')).log.rows.find((l: J) => l.id === rest.body.ids[0]);
    expect((await x.post(`${D}/pay/${line.id}/cancel`, { rev: line.rev, reason: 'نعيد الدفعة' })).status).toBe(200);
    expect((await x.post(`/api/v1/expenses/${expense}/cancel`, { reason: 'اتكرر' })).body.code).toBeUndefined();
    await x.accrue('2026-02'); // حضوره اتسجّل بعد اعتماد الشهر
    expect([await books('w2'), await four('2026-02', 'w2')]).toEqual([[-500, 0], ['500', '0', '0', '500', '500']]);
    await x.settled();
  });
});
