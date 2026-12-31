import { newUser, sync } from './app';
import { attended, D, G, J, liveLedger, LiveLedger, up } from './live-ledger';

/**
 * الشيك للأشخاص والمعدات: الإصدار بيقفل مستحق الشخص على «أوراق الدفع» والبنك مابيتلمسش، والصرف بيخصم من البنك،
 * والارتداد أو إلغاء الدفعة بيرجّع المستحق لصاحبه — والمطابقة صفر بعد كل خطوة، وفي أي تاريخ قبلها. بيانات صناعية بس.
 */
describe('cheques to people and rented equipment', () => {
  const C = '/api/v1/cheques', W = 'worker-payment';
  let x: LiveLedger, no = 1000, salary = '';
  const code = (r: { status: number; body: J }) => [r.status, r.body.code];
  const pay = (personType: string, personId: string, date: string, amount: string, extra: J = {}, item: J = {}) => x.post(`${D}/pay-many`,
    { month: '2026-01', date, items: [{ personType, personId, amount, ...item }], treasuryId: x.bank, method: 'شيك', reference: String(++no), chequeBank: 'البنك الأهلي', chequeDue: '2026-06-30', ...extra });
  const paid = async (r: Promise<{ status: number; body: J }>) => { const b = await r; expect([b.status, b.body.message]).toEqual([201, undefined]); return b.body.ids[0] as string; };
  const notice = (outcome: string, date: string, sourceId: string) => x.post(`${C}/notices`, { outcome, date, items: [{ sourceType: W, sourceId }] });
  const noticed = async (outcome: string, date: string, sourceId: string) => { const r = await notice(outcome, date, sourceId); expect([r.status, r.body.message]).toEqual([201, undefined]); return r.body.noticeId as string; };
  const undo = async (noticeId: string) => expect((await x.post(`${C}/notices/${noticeId}/cancel`, { reason: 'تصحيح الإشعار' })).status).toBe(200);
  const noticeEntry = async (sourceId: string) => x.entry('cheque-settlement', (await x.t.ds.query(`SELECT id::text AS id FROM cheque_settlements WHERE source_id = $1 AND status = 'مسجّل'`, [sourceId]))[0].id);
  const portfolio = async () => (await x.get(`${C}/pending?direction=out`)).body.rows.map((r: J) => [r.sourceType, r.partyType, r.partyName, Number(r.amount), r.ref, r.bank, r.due]);
  /** «علينا» للشخص عن يناير: مرتب الموظف بيستحق كل شهر، فالشهور اللي بعده (لحد آخر السنة) بتتشال */
  const later: Record<string, number> = { e1: 66000, e2: 55000 };
  const owed = async (id: string) => (await x.get(`${G}/open-items?side=payable&asOf=2026-12-31`)).body.rows.filter((r: J) => r.partyId === id).reduce((s: number, r: J) => s + Number(r.amount), 0) - (later[id] ?? 0);
  const cancelPay = async (id: string) => x.post(`${D}/pay/${id}/cancel`, { rev: (await x.t.ds.query(`SELECT rev FROM legacy_records WHERE collection = 'workerPayments' AND id = $1`, [id]))[0].rev, reason: 'دفعة غلط' });
  const left = async (id: string) => (await x.row('2026-01', id)).left;

  beforeAll(async () => {
    x = await liveLedger([
      up('employees', 'e1', { code: 'EMP-1', name: 'منى المحاسبة', status: 'active', salary: 6000, hireDate: '2025-01-01' }), up('employees', 'e2', { code: 'EMP-2', name: 'هاني المهندس', status: 'active', salary: 5000, hireDate: '2025-01-01' }),
      up('workers', 'w1', { code: 'WRK-1', name: 'عامل', status: 'active', dailyWage: 500 }), up('drivers', 'd1', { code: 'DRV-1', name: 'سواق', status: 'active', dailyWage: 700 }),
      up('supervisors', 'sv1', { code: 'SUP-1', name: 'مشرف', status: 'active', dailyWage: 900 }), up('equipment', 'q1', { code: 'EQ-1', name: 'لودر مؤجر', status: 'active', dailyCost: 1000 }),
      attended('a1', 'worker', 'w1', '2026-01-10', 500), attended('a2', 'driver', 'd1', '2026-01-10', 700), attended('a3', 'supervisor', 'sv1', '2026-01-10', 900),
      up('equipmentDaily', 'ed1', { equipmentId: 'q1', date: '2026-01-12', days: 1, hours: 8 }),
    ]);
    await x.accrue('2026-01');
  });
  afterAll(async () => x?.close());

  it('issuing: the salary leaves «ما علينا» for cheques payable, and the bank is untouched', async () => {
    const bank = await x.available(x.bank);
    salary = await paid(pay('employee', 'e1', '2026-02-01', '6000'));
    expect(await x.entry(W, salary)).toEqual([['2222', 6000, 0, 'e1'], ['2214', 0, 6000, 'e1']]);
    expect(await portfolio()).toEqual([[W, 'employee', 'منى المحاسبة', 6000, '1001', 'البنك الأهلي', '2026-06-30']]);
    expect([await x.available(x.bank), await left('e1'), await owed('e1')]).toEqual([bank, '0', 0]);
    const line = (await x.sheet('2026-01')).log.rows.find((l: J) => l.id === salary);
    expect([line.method, line.bounced]).toEqual(['شيك', '']);
    await x.settled();
  });

  it('the bank pays it: only then the money leaves the bank, and the payment cannot be cancelled under its notice', async () => {
    const bank = await x.available(x.bank), id = await noticed('cleared', '2026-02-10', salary);
    expect(await noticeEntry(salary)).toEqual([['2214', 6000, 0, 'e1'], ['1213', 0, 6000, '']]);
    expect([bank - (await x.available(x.bank)), await portfolio(), await left('e1')]).toEqual([6000, [], '0']);
    expect(code(await cancelPay(salary))).toEqual([409, 'HAS_SETTLEMENT']);
    await x.settled();
    await undo(id);
    expect([await x.available(x.bank), (await portfolio()).length]).toEqual([bank, 1]);
    await x.settled();
  });

  it('it bounces: the salary is owed again from that day, and can be paid another way', async () => {
    const bank = await x.available(x.bank);
    let id = await noticed('bounced', '2026-02-20', salary);
    expect(await noticeEntry(salary)).toEqual([['2214', 6000, 0, 'e1'], ['2222', 0, 6000, 'e1']]);
    expect([await x.available(x.bank), await portfolio(), await left('e1'), await owed('e1')]).toEqual([bank, [], '6000', 6000]);
    const log = (await x.sheet('2026-01')).log;
    expect([log.rows.find((l: J) => l.id === salary).bounced, log.total]).toEqual(['2026-02-20', '0']);
    await x.settled();
    await x.settled('2026-02-10'); // قبل الارتداد: الدفعة قايمة في الناحيتين
    expect(code(await cancelPay(salary))).toEqual([409, 'HAS_SETTLEMENT']);
    // إلغاء إشعار الارتداد بيرجّع الشيك تحت الصرف، والمستحق يتقفل تاني
    await undo(id);
    expect([await left('e1'), await owed('e1'), (await portfolio()).length]).toEqual(['0', 0, 1]);
    await x.settled();
    id = await noticed('bounced', '2026-02-20', salary);
    await paid(pay('employee', 'e1', '2026-02-25', '6000', { method: 'تحويل بنكي', chequeBank: undefined, chequeDue: undefined }));
    expect([bank - (await x.available(x.bank)), await left('e1'), await owed('e1')]).toEqual([6000, '0', 0]);
    await x.settled();
    // المستحق اتدفع بطريقة تانية: إلغاء الارتداد كان هيخلّيه مدفوع مرتين
    expect(code(await x.post(`${C}/notices/${id}/cancel`, { reason: 'محاولة' }))).toEqual([409, 'PAID_AGAIN']);
  });

  it('cancelling a cheque nobody cashed gives the due back', async () => {
    const id = await paid(pay('employee', 'e2', '2026-02-01', '5000'));
    expect(await owed('e2')).toBe(0);
    expect((await cancelPay(id)).status).toBe(200);
    expect(await x.entry('worker-payment-reversal', id)).toEqual([['2222', 0, 5000, 'e2'], ['2214', 5000, 0, 'e2']]);
    expect([await left('e2'), await owed('e2'), await portfolio()]).toEqual(['5000', 5000, []]);
    await x.settled();
  });

  it.each([['worker', 'w1', '2221', 500], ['driver', 'd1', '2221', 700], ['supervisor', 'sv1', '2221', 900], ['equipment', 'q1', '2223', 1000]])('%s: issue, bounce, issue again and cash', async (kind, id, account, amount) => {
    const bank = await x.available(x.bank), first = await paid(pay(kind, id, '2026-02-02', String(amount)));
    expect(await x.entry(W, first)).toEqual([[account, amount, 0, id], ['2214', 0, amount, id]]);
    await x.settled();
    await noticed('bounced', '2026-02-12', first);
    expect(await noticeEntry(first)).toEqual([['2214', amount, 0, id], [account, 0, amount, id]]);
    expect([await left(id), await owed(id)]).toEqual([String(amount), amount]);
    await x.settled();
    const again = await paid(pay(kind, id, '2026-02-13', String(amount)));
    await noticed('cleared', '2026-02-14', again);
    expect([bank - (await x.available(x.bank)), await left(id), await owed(id)]).toEqual([amount, '0', 0]);
    await x.settled();
  });

  it('an advance by cheque, and a cheque with an instalment: what bounces is what the cheque carried', async () => {
    const adv = await paid(pay('employee', 'e2', '2026-02-03', '1200', { type: 'advance' }));
    expect(await x.entry(W, adv)).toEqual([['1242', 1200, 0, 'e2'], ['2214', 0, 1200, 'e2']]);
    await x.settled();
    const part = await paid(pay('employee', 'e2', '2026-02-05', '4500', {}, { deduct: '500' }));
    expect(await x.entry(W, part)).toEqual([['2222', 5000, 0, 'e2'], ['1242', 0, 500, 'e2'], ['2214', 0, 4500, 'e2']]);
    await x.settled();
    await noticed('bounced', '2026-02-15', part); // القسط اتخصم خلاص، والصافي بس اللي رجع
    expect(await noticeEntry(part)).toEqual([['2214', 4500, 0, 'e2'], ['2222', 0, 4500, 'e2']]);
    expect([await x.balance('2222', 'e2'), await x.balance('1242', 'e2'), (await x.row('2026-01', 'e2')).gross]).toEqual([-4500, 700, '4500']);
    await x.settled();
    await noticed('bounced', '2026-02-16', adv); // السلفة نفسها ارتدّت: مابقاش عليه غير اللي اتخصم من غير ما ياخده
    expect(await noticeEntry(adv)).toEqual([['2214', 1200, 0, 'e2'], ['1242', 0, 1200, 'e2']]);
    expect([await x.balance('2222', 'e2'), await x.balance('1242', 'e2'), await left('e2')]).toEqual([-4500, -500, '5000']);
    await x.settled();
  });

  it('needs a number, a bank, one person at a time, and a number not used on this bank before', async () => {
    const two = { items: [{ personType: 'employee', personId: 'e2', amount: '10' }, { personType: 'worker', personId: 'w1', amount: '10' }] };
    expect(code(await pay('employee', 'e2', '2026-02-20', '10', { reference: ' ' }))).toEqual([400, 'VALIDATION']);
    expect(code(await pay('employee', 'e2', '2026-02-20', '10', { treasuryId: x.cash }))).toEqual([400, 'CHEQUE_NEEDS_BANK']);
    expect(code(await pay('employee', 'e2', '2026-02-20', '10', two))).toEqual([400, 'CHEQUE_ONE_PERSON']);
    expect(code(await pay('employee', 'e2', '2026-02-20', '10', { reference: '1001' }))).toEqual([409, 'DUPLICATE_CHEQUE']);
    const id = await paid(pay('employee', 'e2', '2026-02-20', '5000'));
    expect(code(await x.post(`${C}/notices`, { outcome: 'cleared', date: '2026-02-19', items: [{ sourceType: W, sourceId: id }] }))).toEqual([400, 'BAD_DATE']);
    expect(code(await notice('cleared', '2026-02-21', 'nope'))).toEqual([409, 'NOT_PENDING']);
  });

  it('the payments log and the bank page know the cheque and its state', async () => {
    const rows = (await x.get(`${G}/payments-log?part=dues&method=${encodeURIComponent('شيك')}`)).body.rows as J[];
    const of = (id: string) => rows.find((r) => r.sourceId === id)!;
    expect([of(salary).method, of(salary).state]).toEqual(['شيك', 'bounced']);
    expect(of(salary).ref).toContain('1001');
    const own = (await x.get('/api/v1/person-page/employee/e1?period=custom&from=2026-01-01&to=2026-12-31')).body.finance.payments as J[];
    expect(own.find((p) => p.id === salary)!.item).toContain('شيك مرتد');
    expect(rows.filter((r) => r.state === 'pending').length).toBe(1);
    // صفحة الخزائن من غير صلاحية المستحقات: بتشوف الشيكات (شغلها)، ومابتشوفش تحويلات المرتبات
    const keeper = (await newUser(x.t, x.admin, 'chq_keeper', 'custom', { pages: [{ page: 'gl.treasury', view: true, add: false, edit: false, delete: false }] })).token;
    const seen = (await x.get(`${G}/payments-log?part=dues`, keeper)).body.rows as J[];
    expect([seen.length > 0, [...new Set(seen.map((r) => r.method))]]).toEqual([true, ['شيك']]);
    expect((await x.get(`${C}/transfers`)).body.rows.filter((r: J) => r.sourceType === W)).toEqual([]);
  });

  it('nobody writes the cheque state by hand', async () => {
    const [{ rev }] = await x.t.ds.query(`SELECT rev FROM legacy_records WHERE collection = 'workerPayments' AND id = $1`, [salary]);
    for (const set of [{ chequeBounced: '' }, { advanceDeduction: 5 }]) {
      const r = await sync(x.t, x.admin, { changes: [{ collection: 'workerPayments', id: salary, op: 'upsert', baseRev: rev, set }] });
      expect([Object.keys(set)[0], r.status]).toEqual([Object.keys(set)[0], 409]); // المرحَّل ثابت
      const fresh = await sync(x.t, x.admin, { changes: [up('workerPayments', `hand-${Object.keys(set)[0]}`, { type: 'pay', personType: 'worker', personId: 'w1', workerId: 'w1', date: '2026-02-20', amount: 1, treasuryId: x.cash, ...set })] });
      expect([Object.keys(set)[0], fresh.status, fresh.body.code]).toEqual([Object.keys(set)[0], 400, 'SERVER_FIELD']);
    }
  });
});
