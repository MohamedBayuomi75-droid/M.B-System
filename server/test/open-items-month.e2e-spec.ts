import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * «علينا» و«لنا» بالشهر: كل الأرقام لحد آخر يوم في الشهر، ورقم الشخص هو نفس رقمه في كشف مستحقات الشهر بالظبط
 * (مرتب مارس اللي اتدفع في أبريل بيقفل مارس في الاتنين).
 */
type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
describe('open balances of a month', () => {
  let t: TestApp;
  let admin: string;
  const O = '/api/v1/gl/open-items';
  const up = (collection: string, id: string, set: J) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const day = (id: string, pid: string, date: string, dayWage: number) => up('workerAttendance', id, { personKind: 'worker', personType: 'worker', personId: pid, workerId: pid, date, status: 'present', days: 1, dayWage, deduction: 0, notes: '' });
  const pay = (id: string, pid: string, date: string, amount: number, set: J = {}) => up('workerPayments', id, { type: 'pay', scope: 'self', notes: '', personType: 'worker', personId: pid, workerId: pid, date, amount, payCategory: 'دفع يوميات', payKind: 'daily', ...set });
  const inv = (id: string, date: string, netInvoice: number) => up('ledger.invoices', id, { supplierId: 'sup1', invoiceNo: id.toUpperCase(), date, netInvoice, totalInvoice: netInvoice });
  const get = (path: string, tok = admin) => t.http().get(path).set(bearer(tok));
  const payable = async (q: string) => (await get(`${O}?side=payable&${q}`).expect(200)).body as J;
  /** «لنا» على الأشخاص: اللي واخد أكتر من مستحقاته */
  const over = async (q: string) => ((await get(`${O}?side=receivable&${q}`).expect(200)).body.rows as J[]).filter((r) => r.group === 'advances' && Number(r.amount) > 0).map((r) => [r.partyId, Number(r.amount)]).sort();
  const of = (d: J, id: string) => d.rows.filter((r: J) => r.partyId === id);

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      up('workers', 'w1', { code: 'WRK-1', name: 'عامل أول', status: 'active', dailyWage: 200 }),
      up('workers', 'w2', { code: 'WRK-2', name: 'بدر العامل', status: 'active', dailyWage: 100 }),
      up('workers', 'w3', { code: 'WRK-3', name: 'عامل واخد زيادة', status: 'active', dailyWage: 100 }),
      up('employees', 'e1', { code: 'EMP-1', name: 'محاسب الموقع', status: 'active', salary: 6000, hireDate: '2025-01-01' }),
      up('attendance', 'ea1', { employeeId: 'e1', date: '2026-02-10', status: 'present' }), up('attendance', 'ea2', { employeeId: 'e1', date: '2026-03-10', status: 'present' }),
      day('a1', 'w1', '2026-03-10', 200), day('a2', 'w1', '2026-03-11', 200), day('a3', 'w1', '2026-04-05', 200),
      day('a4', 'w2', '2026-01-10', 100), day('a5', 'w2', '2026-03-12', 100), day('a6', 'w3', '2026-03-12', 100),
      pay('p1', 'w1', '2026-03-25', 150), pay('p2', 'w1', '2026-04-02', 100, { forMonth: '2026-03' }), pay('p3', 'w3', '2026-03-26', 400),
      up('ledger.suppliers', 'sup1', { name: 'مورد الشهر' }), inv('i1', '2026-03-05', 1000), inv('i2', '2026-04-10', 500),
      up('ledger.payments', 'v1', { supplierId: 'sup1', date: '2026-04-12', direction: 'pay', method: 'نقدي', amount: 300, invoiceId: '' }),
    ] })).status).toBe(200);
  });
  afterAll(async () => t?.close());

  it('a wage of March paid in April closes March, the same as the month sheet', async () => {
    expect([of(await payable('month=2026-03'), 'w1').map((r: J) => r.amount), of(await payable('month=2026-04'), 'w1').map((r: J) => r.amount)]).toEqual([['150.000000'], ['350.000000']]);
    // بالتاريخ كان بيطلع 250، لأن الـ 100 تاريخها في أبريل
    expect(of(await payable('asOf=2026-03-31'), 'w1').map((r: J) => r.amount)).toEqual(['250.000000']);
  });

  it.each(['2026-01', '2026-03', '2026-04'])('every person has the same figure as the month sheet (%s)', async (month) => {
    const sheet = (await get(`/api/v1/dues/month?month=${month}`).expect(200)).body.rows as J[], d = await payable(`month=${month}`);
    const left = sheet.filter((r) => Number(r.left) > 0).map((r) => [r.id, Number(r.left)]), ahead = sheet.filter((r) => Number(r.left) < 0).map((r) => [r.id, -Number(r.left)]);
    expect(d.rows.filter((r: J) => r.action.type === 'dues').map((r: J) => [r.partyId, Number(r.amount)]).sort()).toEqual(left.sort());
    expect(await over(`month=${month}`)).toEqual(ahead.sort());
  });

  it('counts up to the last day of the month, and says which day', async () => {
    const march = await payable('month=2026-03'), april = await payable('month=2026-04');
    expect([march.month, march.label, march.asOf, march.ageAt]).toEqual(['2026-03', 'مارس 2026', '2026-03-31', '2026-03-31']);
    expect([of(march, 'sup1').map((r: J) => r.amount), await over('month=2026-03')]).toEqual([['1000.000000'], [['w3', 300]]]);
    expect(of(april, 'sup1').map((r: J) => r.amount)).toEqual(['700.000000', '500.000000']);
    expect((await get(`${O}?side=receivable&month=2026-03`).expect(200)).body).toMatchObject({ month: '2026-03', asOf: '2026-03-31', ageAt: '2026-03-31' });
  });

  it('splits what a person is owed by its age, oldest first', async () => {
    const [r] = of(await payable('month=2026-03'), 'w2');
    expect([r.amount, r.parts.map((p: J) => [p.bucket, p.amount])]).toEqual(['200.000000', [['d90', '100.000000'], ['d30', '100.000000']]]);
  });

  it('a salary is as old as its own month, also before any opening balance', async () => {
    const ages = async (month: string) => of(await payable(`month=${month}`), 'e1').map((r: J) => [r.amount, r.parts.map((p: J) => [p.bucket, p.amount])]);
    expect(await ages('2026-02')).toEqual([['6000.000000', [['d30', '6000.000000']]]]);
    expect(await ages('2026-03')).toEqual([['12000.000000', [['d60', '6000.000000'], ['d30', '6000.000000']]]]);
  });

  it('the running month counts to its end, and its ages stop at today', async () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date()), d = await payable('month=last');
    expect([d.month, d.last, d.ageAt]).toEqual([today.slice(0, 7), today.slice(0, 7), today]);
    expect(d.asOf.slice(0, 7)).toBe(today.slice(0, 7));
    expect(d.asOf >= today).toBe(true);
  });

  it('permission first, then a month that did not come yet or is written wrong', async () => {
    const none = (await newUser(t, admin, 'oim_none', 'custom')).token;
    for (const m of ['2026-03', '2999-01', 'x']) expect([m, (await get(`${O}?side=payable&month=${m}`, none)).status]).toEqual([m, 403]);
    const ahead = await get(`${O}?side=payable&month=2999-01`);
    expect([ahead.status, ahead.body.code]).toEqual([400, 'MONTH_AHEAD']);
    expect((await get(`${O}?side=payable&month=2026-13`)).status).toBe(400);
  });
});
