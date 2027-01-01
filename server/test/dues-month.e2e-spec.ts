import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';
import { cutoverModule } from '../src/cutover/module-cutover';
import { WORKER_PAYMENTS } from '../src/cutover/parties-cutover';

/**
 * مستحقات الشهر والدفع المجمّع: الصرف بيتحسب على شهره (مرتب مارس اللي اتدفع في أبريل بيقفل مارس)، والباقي من الشهور اللي قبله في عمود لوحده،
 * والدفع لكذا شخص مرة واحدة (الكل أو ولا حاجة)، والزيادة عن الباقي هي بس اللي بتتسجّل سلفة وبتتخصم من اللي جاي.
 */
type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const D = '/api/v1/dues';
let k = 0;
const up = (collection: string, id: string, set: J) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
const day = (id: string, kind: 'worker' | 'supervisor' | 'driver', pid: string, date: string, dayWage: number) =>
  up('workerAttendance', id, { personKind: kind, personType: kind, personId: pid, workerId: kind === 'worker' ? pid : '', date, status: 'present', days: 1, dayWage, deduction: 0, notes: '' });
const PAY = (id: string, set: J) => up('workerPayments', id, { type: 'pay', scope: 'self', notes: '', ...set });
const who = (personType: string, personId: string, amount: string) => ({ personType, personId, amount });
const clients = (t: () => TestApp, admin: () => string) => {
  const get = (path: string, tok = admin()) => t().http().get(path).set(bearer(tok));
  const post = (path: string, body: J = {}, tok = admin()) => t().http().post(path).set(bearer(tok)).set('Idempotency-Key', `dm-key-${++k}-xx`).send(body);
  const sheet = async (month: string) => (await get(`${D}/month?month=${month}`).expect(200)).body as J;
  const row = async (month: string, id: string) => (await sheet(month)).rows.find((r: J) => r.id === id) as J;
  /** باقي سابق، المستحق، بدلات، سلف، خصم، المدفوع، الباقي */
  const nums = async (month: string, id: string) => { const r = await row(month, id); return [r.prev, r.due, r.extras, r.advances, r.penalty, r.paid, r.left]; };
  const saved = async () => Number((await t().ds.query(`SELECT count(*)::int AS n FROM legacy_records WHERE collection = 'workerPayments' AND deleted_at IS NULL`))[0].n);
  const rec = async (id: string) => (await t().ds.query(`SELECT data FROM legacy_records WHERE collection = 'workerPayments' AND id = $1`, [id]))[0].data as J;
  const code = (r: { status: number; body: J }) => [r.status, r.body.code];
  return { get, post, sheet, row, nums, saved, rec, code };
};

describe('dues of a month, and paying several people at once', () => {
  let t: TestApp;
  let admin: string;
  const { get, post, sheet, row, nums, saved, rec, code } = clients(() => t, () => admin);
  const many = (month: string, date: string, items: J[], extra: J = {}, tok?: string) => post(`${D}/pay-many`, { month, date, items, ...extra }, tok);
  let batch: J;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      up('supervisors', 's1', { code: 'SUP-1', name: 'سامي المشرف', status: 'active', dailyWage: 400, departmentId: '__core_supervisors__' }),
      up('workers', 'w1', { code: 'WRK-1', name: 'عامل أول', status: 'active', dailyWage: 200, supervisorId: 's1', departmentId: '__core_workers_temp__', project: 'برج 1' }),
      up('workers', 'w2', { code: 'WRK-2', name: 'بدر العامل', status: 'active', dailyWage: 100, supervisorId: 's1' }),
      up('workers', 'w3', { code: 'WRK-3', name: 'عامل سايب الشغل', status: 'inactive', dailyWage: 100 }),
      up('workers', 'w4', { code: 'WRK-4', name: 'عامل من غير حضور', status: 'active', dailyWage: 100 }),
      up('drivers', 'd1', { code: 'DRV-1', name: 'أحمد السواق', status: 'active', dailyWage: 250 }),
      up('employees', 'e1', { code: 'EMP-1', name: 'منى المحاسبة', status: 'active', salary: 6000, hireDate: '2025-01-01' }),
      up('employees', 'e2', { code: 'EMP-2', name: 'هاني المهندس', status: 'active', salary: 5000, hireDate: '2025-01-01' }),
      up('equipment', 'q1', { code: 'EQ-1', name: 'لودر مؤجر', status: 'active', supervisorId: 's1', dailyCost: 1000 }),
      up('equipment', 'q2', { code: 'EQ-2', name: 'هراس متباع', status: 'sold', dailyCost: 1000 }),
      day('a1', 'worker', 'w1', '2026-03-10', 200), day('a2', 'worker', 'w1', '2026-03-11', 200), day('a3', 'worker', 'w1', '2026-03-12', 200),
      day('a4', 'worker', 'w1', '2026-04-05', 200), day('a5', 'worker', 'w1', '2026-04-06', 200), day('a6', 'worker', 'w2', '2026-04-07', 100),
      day('b1', 'supervisor', 's1', '2026-03-10', 400), day('c1', 'driver', 'd1', '2026-03-10', 250),
      up('attendance', 'ea1', { employeeId: 'e1', date: '2026-03-10', status: 'present' }),
      up('equipmentDaily', 'ed1', { equipmentId: 'q1', date: '2026-03-02', days: 1, hours: 8 }),
      PAY('p1', { personType: 'worker', personId: 'w1', workerId: 'w1', type: 'bonus', date: '2026-03-20', amount: 100, payCategory: 'مكافأة', payKind: 'bonus', status: 'accrued' }),
      PAY('p2', { personType: 'worker', personId: 'w1', workerId: 'w1', type: 'penalty', date: '2026-03-21', amount: 50, payCategory: 'تأخير', payKind: 'penalty' }),
      up('expenses', 'x1', { personKind: 'worker', personId: 'w1', date: '2026-03-22', amount: 40, item: 'أكل' }),
      PAY('p3', { personType: 'worker', personId: 'w1', workerId: 'w1', date: '2026-03-25', amount: 300, payCategory: 'دفع يوميات', payKind: 'daily' }),
      PAY('p4', { personType: 'driver', personId: 'd1', workerId: '', date: '2026-03-26', amount: 50, payCategory: 'سلفة', payKind: 'daily', isAdvance: true }),
      up('employeePenalties', 'n1', { employeeId: 'e1', date: '2026-03-11', amount: 150, reason: 'غياب', type: 'penalty' }),
    ] })).status).toBe(200);
  });
  afterAll(async () => t?.close());

  it('shows each part of the month in its own column, and what was left before it', async () => {
    expect(await nums('2026-03', 'w1')).toEqual(['0', '600', '100', '40', '50', '300', '310']);
    expect(await nums('2026-03', 's1')).toEqual(['0', '400', '0', '0', '0', '0', '400']); // المشرف بأرقامه هو، من غير عماله
    expect(await nums('2026-03', 'd1')).toEqual(['0', '250', '0', '50', '0', '0', '200']);
    expect(await nums('2026-03', 'e1')).toEqual(['0', '6000', '0', '0', '150', '0', '5850']);
    expect(await nums('2026-03', 'q1')).toEqual(['0', '1000', '0', '0', '0', '0', '1000']);
    expect(await nums('2026-04', 'w1')).toEqual(['310', '400', '0', '0', '0', '0', '710']);
    expect(await nums('2026-04', 'e1')).toEqual(['5850', '6000', '0', '0', '0', '0', '11850']);
    expect(await nums('2026-04', 'e2')).toEqual(['0', '5000', '0', '0', '0', '0', '5000']); // مارس مالوش أي سجل ليه، فمابيتفترضش عليه مرتب
    const s = await sheet('2026-03');
    expect([s.month, s.label, s.editable, s.openingDate]).toEqual(['2026-03', 'مارس 2026', true, '']);
    expect(s.cards).toEqual({ due: '13350', advances: '90', penalty: '200', paid: '300', left: '12760', ahead: '0' }); // 13250 مستحق + 100 مكافأة
    const w1 = s.rows.find((r: J) => r.id === 'w1');
    expect([w1.kind, w1.code, w1.name, w1.supervisorName, w1.project, w1.days, w1.payable]).toEqual(['worker', 'WRK-1', 'عامل أول', 'سامي المشرف', 'برج 1', 3, '310']);
    const q1 = s.rows.find((r: J) => r.id === 'q1');
    expect([q1.days, q1.hours, q1.project]).toEqual([1, 8, '']);
    // اللي ساب الشغل أو اتباع من غير أي رقم مابيظهرش؛ واللي شغّال بيظهر حتى لو صفر
    expect(s.rows.map((r: J) => r.id).sort()).toEqual(['d1', 'e1', 'e2', 'q1', 's1', 'w1', 'w2', 'w4']);
  });

  it('a payment made next month closes the month it was for', async () => {
    const r = await many('2026-03', '2026-04-02', [who('worker', 'w1', '310'), who('employee', 'e1', '5850'), who('supervisor', 's1', '400')], { reference: 'TR-1', notes: 'قبض مارس' });
    expect([r.status, r.body.message]).toEqual([201, undefined]);
    batch = r.body;
    expect([batch.people, batch.total, batch.advance, batch.ids.length]).toEqual([3, '6560', '0', 3]);
    expect(await nums('2026-03', 'w1')).toEqual(['0', '600', '100', '40', '50', '610', '0']);
    expect(await nums('2026-04', 'w1')).toEqual(['0', '400', '0', '0', '0', '0', '400']);
    expect([(await nums('2026-03', 'e1'))[6], await nums('2026-04', 'e1')]).toEqual(['0', ['0', '6000', '0', '0', '0', '0', '6000']]);
    expect(await nums('2026-05', 'e1')).toEqual(['0', '6000', '0', '0', '0', '0', '6000']); // دفعة مارس اللي اتدفعت في أبريل مافتحتش مرتب أبريل
    expect((await row('2026-04', 's1')).left).toBe('0');
    const recs = await Promise.all(batch.ids.map(rec));
    expect(recs.map((x) => [x.personType, x.personId, x.workerId, x.amount, x.date, x.forMonth, x.payCategory, x.isAdvance ?? false, x.transferRef, x.notes])).toEqual([
      ['worker', 'w1', 'w1', 310, '2026-04-02', '2026-03', 'مستحقات مارس 2026', false, 'TR-1', 'قبض مارس'],
      ['employee', 'e1', '', 5850, '2026-04-02', '2026-03', 'مستحقات مارس 2026', false, 'TR-1', 'قبض مارس'],
      ['supervisor', 's1', '', 400, '2026-04-02', '2026-03', 'مستحقات مارس 2026', false, 'TR-1', 'قبض مارس']]);
    expect(new Set(recs.map((x) => x.batchId))).toEqual(new Set([batch.batchId]));
    // سجل الشهر: دفعة أبريل بتاعت مارس بتظهر في مارس بس، ومرفقات العملية كلها على أول سجل فيها
    const log = (await sheet('2026-03')).log;
    expect(log.rows.filter((x: J) => x.batchId === batch.batchId).map((x: J) => [x.personId, x.type, x.date, x.amount, x.reference, x.files]).sort()).toEqual([
      ['e1', 'pay', '2026-04-02', '5850', 'TR-1', batch.ids[0]], ['s1', 'pay', '2026-04-02', '400', 'TR-1', batch.ids[0]], ['w1', 'pay', '2026-04-02', '310', 'TR-1', batch.ids[0]]]);
    expect(log.total).toBe('6910'); // 6560 + 300 + 50 سلفة
    expect((await sheet('2026-04')).log.rows).toEqual([]);
    // الرصيد الإجمالي في جدول المستحقات: نفس الفلوس اتخصمت مرة واحدة
    expect((await get(`${D}/table?tab=workers`)).body.rows.find((x: J) => x.id === 'w1').bal).toBe('400');
  });

  it('above what is left only the excess is an advance, and the coming months pay it back', async () => {
    const before = await saved();
    const over = await many('2026-04', '2026-04-20', [who('worker', 'w2', '150')]);
    expect([...code(over), over.body.people]).toEqual([409, 'OVER_BALANCE', [{ personType: 'worker', personId: 'w2', name: 'بدر العامل', payable: '100', excess: '50' }]]);
    expect(await saved()).toBe(before);
    const r = await many('2026-04', '2026-04-20', [who('worker', 'w2', '150')], { advance: true });
    expect([r.status, r.body.total, r.body.advance, r.body.ids.length]).toEqual([201, '150', '50', 2]);
    const recs = await Promise.all(r.body.ids.map(rec));
    expect(recs.map((x) => [x.amount, x.isAdvance ?? false, x.payCategory, x.forMonth, !!x.advanceApprovedBy])).toEqual([[100, false, 'مستحقات أبريل 2026', '2026-04', false], [50, true, 'سلفة', '2026-04', true]]);
    expect(await nums('2026-04', 'w2')).toEqual(['0', '100', '0', '50', '0', '100', '-50']);
    expect((await row('2026-04', 'w2')).payable).toBe('0');
    expect((await sheet('2026-04')).cards.ahead).toBe('50');
    expect((await sync(t, admin, { changes: [day('a7', 'worker', 'w2', '2026-05-03', 100)] })).status).toBe(200);
    expect([await nums('2026-05', 'w2'), (await row('2026-05', 'w2')).payable]).toEqual([['-50', '100', '0', '0', '0', '0', '50'], '50']);
  });

  it('an advance taken later is deducted from what can still be paid for an older month', async () => {
    const adv = await many('2026-05', '2026-05-05', [who('worker', 'w1', '100')], { type: 'advance' });
    expect([adv.status, adv.body.message]).toEqual([201, undefined]);
    // السلفة دايمًا على حساب السلف حتى لو ليه مستحق، لحد ما تتخصم في دفعة
    expect([adv.body.ids.length, (await rec(adv.body.ids[0])).payCategory, (await rec(adv.body.ids[0])).isAdvance]).toEqual([1, 'سلفة', true]);
    expect(await nums('2026-05', 'w1')).toEqual(['400', '0', '0', '100', '0', '0', '300']);
    const april = await row('2026-04', 'w1');
    expect([april.left, april.gross, april.advance, april.deduct, april.payable]).toEqual(['400', '400', '100', '100', '300']);
    const over = await many('2026-04', '2026-05-06', [who('worker', 'w1', '400')]);
    expect([...code(over), over.body.people[0].payable]).toEqual([409, 'OVER_BALANCE', '300']);
    expect((await many('2026-04', '2026-05-06', [who('worker', 'w1', '300')])).status).toBe(201);
    expect([(await row('2026-04', 'w1')).payable, (await row('2026-05', 'w1')).left]).toEqual(['0', '0']);
  });

  it('all or nobody: one wrong line stops the whole batch', async () => {
    const before = await saved();
    const ok = who('employee', 'e2', '10');
    expect(code(await many('2026-04', '2026-04-20', [ok, who('worker', 'nobody', '10')]))).toEqual([400, 'VALIDATION']);
    expect(code(await many('2026-04', '2026-04-20', [ok, who('employee', 'e2', '20')]))).toEqual([400, 'VALIDATION']);
    expect(code(await many('2026-04', '2026-04-20', [ok, who('employee', 'e1', '0')]))).toEqual([400, 'VALIDATION']);
    for (const items of [[], [who('employee', 'e2', '-5')], [who('employee', 'e2', '10.555')], [who('client', 'e2', '5')]]) expect((await many('2026-04', '2026-04-20', items)).status).toBe(400);
    expect(code(await many('2026-05', '2026-04-30', [ok]))).toEqual([400, 'MONTH_AFTER_DATE']);
    expect((await many('2026-04', '2026-04-31', [ok])).status).toBe(400);
    expect((await many('2026-4', '2026-04-20', [ok])).status).toBe(400);
    expect(code(await many('2999-01', '2999-01-05', [ok]))).toEqual([400, 'MONTH_AHEAD']);
    expect((await get(`${D}/month?month=2999-01`)).body.code).toBe('MONTH_AHEAD');
    expect((await get(`${D}/month?month=2026-13`)).status).toBe(400);
    await t.ds.query(`INSERT INTO party_deactivations (kind, entity_id, reason, deactivated_by) VALUES ('employee', 'e2', 'اختبار', 'test')`);
    expect(code(await many('2026-04', '2026-04-20', [who('employee', 'e1', '10'), ok]))).toEqual([409, 'PARTY_INACTIVE']);
    expect((await row('2026-04', 'e2')).stopped).toBe(true);
    await t.ds.query(`UPDATE party_deactivations SET reactivated_at = now(), reactivated_by = 'test', reactivate_reason = 'اختبار' WHERE entity_id = 'e2'`);
    expect(await saved()).toBe(before);
  });

  it('permission first, then the data', async () => {
    const none = (await newUser(t, admin, 'dm_none', 'custom', { editData: true, pages: [{ page: 'workerAttendance', view: true, add: true, edit: true, delete: false }] })).token;
    const viewer = (await newUser(t, admin, 'dm_view', 'custom', { editData: true, pages: [{ page: 'workerDues', view: true, add: false, edit: false, delete: false }] })).token;
    expect((await get(`${D}/month?month=bad`, none)).status).toBe(403);
    expect((await get(`${D}/month?month=2026-03`, viewer)).status).toBe(200);
    for (const tok of [none, viewer]) expect((await many('bad', 'bad', [], {}, tok)).status).toBe(403);
  });

  it('a cancelled payment goes back to what is left, and stays in the log with its reason', async () => {
    const mine = (await sheet('2026-03')).log.rows.find((x: J) => x.id === batch.ids[0]);
    expect((await post(`${D}/pay/${mine.id}/cancel`, { rev: mine.rev, reason: 'المبلغ اتسلّم لحد تاني' })).status).toBe(200);
    expect((await row('2026-03', 'w1')).left).toBe('310');
    const log = (await sheet('2026-03')).log;
    const gone = log.rows.find((x: J) => x.id === batch.ids[0]);
    expect([gone.cancelled, gone.reason, gone.amount]).toEqual([true, 'المبلغ اتسلّم لحد تاني', '310']);
    expect(log.total).toBe('6600');
  });

  it('the same sheet after payments move to their own table', async () => {
    // الملغي قبل النقل بيفضل في الأرشيف القديم؛ المقارنة على الساري، وبعدها إلغاء من الجدول الجديد
    const strip = (s: J) => ({ ...s, log: { ...s.log, rows: s.log.rows.filter((x: J) => !x.cancelled).map(({ rev, ...x }: J) => (void rev, x)) } });
    const before = await Promise.all(['2026-03', '2026-04', '2026-05'].map(async (x) => strip(await sheet(x))));
    await cutoverModule(t.ds, WORKER_PAYMENTS, 'test', 'execute');
    expect(await Promise.all(['2026-03', '2026-04', '2026-05'].map(async (x) => strip(await sheet(x))))).toEqual(before);
    const r = await many('2026-03', '2026-04-03', [who('worker', 'w1', '310')]);
    expect([r.status, (await row('2026-03', 'w1')).left, (await rec(r.body.ids[0])).forMonth]).toEqual([201, '0', '2026-03']);
    await t.ds.query(`UPDATE worker_payments SET created_at = created_at - interval '40 days' WHERE id = $1`, [r.body.ids[0]]);
    const mine = (await sheet('2026-03')).log.rows.find((x: J) => x.id === r.body.ids[0]);
    expect((await post(`${D}/pay/${mine.id}/cancel`, { rev: mine.rev, reason: 'اتسجّل مرتين' })).status).toBe(200);
    const gone = (await sheet('2026-03')).log.rows.find((x: J) => x.id === mine.id);
    expect([gone.cancelled, gone.reason, gone.cancelledAt]).toEqual([true, 'اتسجّل مرتين', new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date())]);
    expect((await row('2026-03', 'w1')).left).toBe('310');
  });
});

describe('dues of a month after the opening balances are posted', () => {
  let t: TestApp;
  let admin: string;
  let acc: { id: string; token: string };
  let fm: { id: string; token: string };
  let cash = '', bank = '', paid: J;
  const { get, post, row, sheet, nums, saved, code } = clients(() => t, () => admin);
  const G = '/api/v1/gl', O = `${G}/opening`;
  const many = (month: string, date: string, items: J[], extra: J = {}) => post(`${D}/pay-many`, { month, date, items, treasuryId: cash, ...extra });
  const available = async (id: string) => Number((await get(`${G}/treasuries/options`)).body.rows.find((x: J) => x.id === id).available);
  /** قيود السجل: الحساب، والمدين، والدائن */
  const entry = async (id: string) => (await t.ds.query(`SELECT a.code, l.debit::float AS d, l.credit::float AS c FROM gl_journals j JOIN gl_journal_lines l ON l.journal_id = j.id JOIN gl_accounts a ON a.id = l.account_id
    WHERE j.source_type = 'worker-payment' AND j.source_id = $1 AND j.status = 'posted' ORDER BY l.line_no`, [id])).map((x: J) => [x.code, x.d, x.c]);

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      up('workers', 'w1', { code: 'WRK-1', name: 'عامل من الملف', status: 'active', dailyWage: 200 }), up('workers', 'w3', { code: 'WRK-3', name: 'عامل عليه سلفة', status: 'active', dailyWage: 200 }),
      up('employees', 'e1', { code: 'EMP-1', name: 'موظف', status: 'active', salary: 6000 }), up('equipment', 'q1', { code: 'EQ-1', name: 'لودر مؤجر', status: 'active', dailyCost: 1000 }),
      day('a0', 'worker', 'w1', '2025-12-15', 200), PAY('p0', { personType: 'worker', personId: 'w1', workerId: 'w1', date: '2025-12-20', amount: 70, payCategory: 'دفع يوميات', payKind: 'daily' }),
      day('a1', 'worker', 'w1', '2026-01-10', 200), day('a2', 'worker', 'w1', '2026-02-03', 200),
      // اتسجّلت على ديسمبر واتدفعت بعد القطع: بتخصم من رصيد أول المدة في شهر القطع
      PAY('p1', { personType: 'worker', personId: 'w1', workerId: 'w1', date: '2026-01-02', amount: 100, payCategory: 'مستحقات ديسمبر 2025', payKind: 'daily', forMonth: '2025-12' }),
    ] })).status).toBe(200);
    acc = await newUser(t, admin, 'dmo_acc', 'glAccountant');
    fm = await newUser(t, admin, 'dmo_fm', 'financeManager');
    await post(`${G}/accounts/load-template`);
    await post(`${G}/cost-centers/sync-projects`);
    // سنة النهارده كمان: إلغاء الدفعة بيترحّل بتاريخ يوم الإلغاء
    for (const year of new Set([2026, Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date()).slice(0, 4))])) await post(`${G}/fiscal-years`, { year });
    await post('/api/v1/approvals/config/document-types', { code: 'gl-opening', name: 'الأرصدة الافتتاحية', module: 'gl.journals' });
    await post('/api/v1/approvals/config/workflows', { documentType: 'gl-opening', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: fm.id }] }] });
    for (const r of (await get(`${G}/posting/templates`)).body.rows) await post(`${G}/posting/templates/${r.docType}/approve`, {}, fm.token);
    const id = Object.fromEntries((await get(`${G}/accounts`)).body.rows.map((r: J) => [r.code, r.id])) as Record<string, string>;
    cash = (await post(`${G}/treasuries`, { code: 'CASH-1', name: 'الخزنة الرئيسية', kind: 'cash', accountId: id['1211'] })).body.id;
    bank = (await post(`${G}/treasuries`, { code: 'BANK-1', name: 'البنك الأهلي', kind: 'bank', accountId: id['1213'] })).body.id;
    const set = (await post(O, { asOf: '2026-01-01' }, acc.token)).body;
    const L = (accountCode: string, debit: string, credit: string, partyType?: string, partyRef?: string) => ({ accountCode, debit, credit, partyType, partyRef });
    const put = await t.http().put(`${O}/${set.id}/lines`).set(bearer(acc.token)).send({ rev: (await get(`${O}/${set.id}`, acc.token)).body.rev, lines: [
      L('2221', '0', '600', 'worker', 'w1'), L('1241', '150', '0', 'worker', 'w3'), L('2222', '0', '6000', 'employee', 'e1'), L('2223', '0', '900.5', 'equipment', 'q1'), L('1211', '20000', '0'), L('1213', '1000', '0'), L('3151', '0', '13649.5')] });
    expect([put.status, put.body.message]).toEqual([200, undefined]);
    const sent = (await post(`${O}/${set.id}/submit`, { rev: put.body.rev, acceptDifferences: true, reason: 'أرصدة الأشخاص من كشف ديسمبر' }, acc.token)).body;
    await post(`/api/v1/approvals/requests/${sent.approvalRequestId}/approve`, {}, fm.token);
    expect((await post(`${O}/${set.id}/post`, { rev: (await get(`${O}/${set.id}`, acc.token)).body.rev }, fm.token)).body.status).toBe('posted');
  });
  afterAll(async () => t?.close());

  it('the opening balance is what was left before the cut-off month', async () => {
    expect(await nums('2026-01', 'w1')).toEqual(['600', '200', '0', '0', '0', '100', '700']);
    expect(await nums('2026-01', 'w3')).toEqual(['-150', '0', '0', '0', '0', '0', '-150']);
    expect(await nums('2026-01', 'e1')).toEqual(['6000', '6000', '0', '0', '0', '0', '12000']);
    expect(await nums('2026-01', 'q1')).toEqual(['900.5', '0', '0', '0', '0', '0', '900.5']);
    expect([await nums('2026-02', 'w1'), await nums('2026-02', 'e1')]).toEqual([['700', '200', '0', '0', '0', '0', '900'], ['12000', '6000', '0', '0', '0', '0', '18000']]);
  });

  it('months before the cut-off are for viewing only', async () => {
    const s = await sheet('2025-12');
    expect([s.editable, s.openingDate, s.rows.find((x: J) => x.id === 'w1').left]).toEqual([false, '2026-01-01', '130']);
    const r = await many('2025-12', '2026-01-05', [who('worker', 'w1', '100')]);
    expect([...code(r), r.body.message]).toEqual([400, 'BEFORE_OPENING', 'شهر ديسمبر 2025 قبل تاريخ الأرصدة الافتتاحية (1/1/2026) — الباقي منه محسوب في «باقي سابق» في يناير 2026، فادفعه من هناك']);
  });

  it('one treasury pays everyone, and each person gets their own journal', async () => {
    const start = await available(cash);
    expect(code(await many('2026-01', '2026-02-02', [who('worker', 'w1', '700')], { treasuryId: undefined }))).toEqual([400, 'TREASURY_REQUIRED']);
    const r = await many('2026-01', '2026-02-02', [who('worker', 'w1', '700'), who('employee', 'e1', '12000'), who('equipment', 'q1', '900.5')], { reference: 'TR-9' });
    expect([r.status, r.body.message, r.body.total]).toEqual([201, undefined, '13600.5']);
    paid = r.body;
    expect(await Promise.all(paid.ids.map(entry))).toEqual([[['2221', 700, 0], ['1211', 0, 700]], [['2222', 12000, 0], ['1211', 0, 12000]], [['2223', 900.5, 0], ['1211', 0, 900.5]]]);
    expect(start - (await available(cash))).toBe(13600.5);
    expect([(await row('2026-01', 'w1')).left, (await row('2026-01', 'e1')).left, (await row('2026-01', 'q1')).left]).toEqual(['0', '0', '0']);
    expect([await nums('2026-02', 'w1'), await nums('2026-02', 'e1')]).toEqual([['0', '200', '0', '0', '0', '0', '200'], ['0', '6000', '0', '0', '0', '0', '6000']]);
    const line = (await sheet('2026-01')).log.rows.find((x: J) => x.id === paid.ids[1]);
    expect([line.treasury, line.method, line.item]).toEqual(['الخزنة الرئيسية', 'نقدي', 'مستحقات يناير 2026']);
    // سجل المدفوعات العام: شهر الدفعة ورقم التحويل ظاهرين
    const all = (await get(`${G}/payments-log?part=dues&from=2026-02-02&to=2026-02-02`)).body.rows;
    expect(all.find((x: J) => x.sourceId === paid.ids[1]).ref).toBe('مستحقات يناير 2026 — TR-9');
  });

  it('the treasury covers the whole batch or nobody is paid', async () => {
    const before = await saved();
    const r = await many('2026-02', '2026-03-01', [who('worker', 'w1', '200'), who('employee', 'e1', '6000')], { treasuryId: bank });
    expect(code(r)).toEqual([409, 'INSUFFICIENT_FUNDS']);
    expect([await saved(), await available(bank)]).toEqual([before, 1000]);
  });

  it('the advance part is a debt on the person, not a paid due', async () => {
    const r = await many('2026-02', '2026-02-10', [who('worker', 'w1', '250'), who('worker', 'w3', '500')], { type: 'advance' });
    expect([r.status, r.body.advance]).toEqual([201, '750']);
    expect(await Promise.all(r.body.ids.map(entry))).toEqual([[['1241', 250, 0], ['1211', 0, 250]], [['1241', 500, 0], ['1211', 0, 500]]]);
    expect([await nums('2026-02', 'w1'), await nums('2026-02', 'w3')]).toEqual([['0', '200', '0', '250', '0', '0', '-50'], ['-150', '0', '0', '500', '0', '0', '-650']]);
    const all = (await get(`${G}/payments-log?part=dues&from=2026-02-10&to=2026-02-10`)).body.rows;
    expect(all.map((x: J) => x.kind)).toEqual(['advance', 'advance']);
  });

  it('cancelling one of a batch reverses its journal only, and the batch keeps its files', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    const up1 = await t.http().post(`/api/attachments?collection=workerPayments&recordId=${paid.ids[0]}`).set(bearer(admin)).attach('file', png, 'transfer.png');
    expect(up1.status).toBe(201);
    const log = async () => (await sheet('2026-01')).log.rows.filter((x: J) => x.batchId === paid.batchId).sort((a: J, b: J) => paid.ids.indexOf(a.id) - paid.ids.indexOf(b.id));
    expect((await log()).map((x: J) => [x.files, x.filesCount])).toEqual(paid.ids.map(() => [paid.ids[0], 1]));
    const start = await available(cash);
    const first = (await log())[0];
    expect((await post(`${D}/pay/${first.id}/cancel`, { rev: first.rev, reason: 'مبلغ غلط' })).status).toBe(200);
    expect((await available(cash)) - start).toBe(700);
    expect((await row('2026-01', 'w1')).left).toBe('700');
    // الإيصال بتاع التلاتة: فضل على اللي لسه شغّال من نفس العملية
    expect((await log()).slice(1).map((x: J) => [x.files, x.filesCount])).toEqual([[paid.ids[1], 1], [paid.ids[1], 1]]);
    expect((await get(`/api/attachments?collection=workerPayments&recordId=${paid.ids[1]}`)).body.map((x: J) => x.filename)).toEqual(['transfer.png']);
  });

  it('open items: one line per person with its ages inside, and what people owe apart', async () => {
    const s = (await get(`${G}/open-items?side=payable&asOf=2026-03-31`)).body;
    const e1 = s.rows.filter((r: J) => r.partyId === 'e1');
    expect(e1.map((r: J) => [r.amount, r.bucket, r.date, r.parts])).toEqual([['12000.000000', 'd60', '2026-02-28', [{ bucket: 'd60', overdue: true, date: '2026-02-28', amount: '6000.000000' }, { bucket: 'd30', overdue: false, date: '2026-03-31', amount: '6000.000000' }]]]);
    expect(s.rows.filter((r: J) => r.partyId === 'w1')).toHaveLength(1);
    const lent = (await get(`${G}/open-items?side=receivable&asOf=2026-03-31`)).body.rows.filter((r: J) => r.group === 'advances' && Number(r.amount) > 0);
    expect(lent.map((r: J) => [r.partyId, r.amount])).toEqual([['w3', '650.000000']]);
    // الإجمالي والأعمار زي ما كانت بالظبط: كل جزء في شريحته
    const parts = s.rows.flatMap((r: J) => r.parts ?? [r]);
    const sum = (b?: string) => parts.filter((p: J) => !b || p.bucket === b).reduce((a: number, p: J) => a + Number(p.amount), 0);
    expect([Number(s.totals.total), Number(s.totals.d30), Number(s.totals.d60), Number(s.overdue)]).toEqual([sum(), sum('d30'), sum('d60'), parts.filter((p: J) => p.overdue).reduce((a: number, p: J) => a + Number(p.amount), 0)]);
  });
});
