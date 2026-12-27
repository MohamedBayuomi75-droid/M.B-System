import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * رصيد أول المدة للأشخاص: ملف الافتتاحي هو المصدر الوحيد للي قبل تاريخ القطع — بيظهر في المستحقات والذمم وصفحة الشخص، ويتصرف منه، والمطابقة صفر.
 * المرتب بيتحسب من شهر القطع بس (مفيش مرتب ديسمبر مفترض)، والنموذج بيطلّع المبلغ كامل (6 خانات) من غير تقريب.
 */
type Row = Record<string, string>;
describe('opening balances of people', () => {
  let t: TestApp;
  let admin: string;
  let acc: { id: string; token: string };
  let fm: { id: string; token: string };
  let k = 0;
  let setId = '';
  const O = '/api/v1/gl/opening', D = '/api/v1/dues';
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `opp-key-${++k}`).send(body);
  const get = async (path: string, tok = admin) => (await t.http().get(path).set(bearer(tok))).body;
  const L = (accountCode: string, debit: string, credit: string, partyType = '', partyRef = '') => ({ accountCode, debit, credit, partyType: partyType || undefined, partyRef: partyRef || undefined });
  const row = async (tab: string, id: string, q = '') => (await get(`${D}/table?tab=${tab}${q}`)).rows.find((r: Row) => r.id === id);
  /** المرتبات المستحقة من يناير 2027 لحد النهارده (الاختبار بيتشغّل قبل التاريخ وبعده) */
  const [y, m] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date()).split('-').map(Number);
  const months = Math.max(0, (y - 2027) * 12 + m);
  const recon = async (asOf: string) => {
    const r = await get(`/api/v1/gl/posting/reconciliation?asOf=${asOf}`, acc.token);
    return { r, of: (id: string) => { const x = r.people.rows.find((p: Row) => p.partyId === id); return x && [x.subledger, x.ledger, x.unposted, x.unexplained]; } };
  };

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
    expect((await sync(t, admin, { changes: [
      up('ledger.suppliers', 's1', { name: 'مورد الكسور', openingBalance: 1000.125, extraFields: [], attachments: [] }),
      up('supervisors', 'sup1', { name: 'مشرف', code: 'SUP-1', dailyWage: 300 }),
      up('workers', 'w1', { name: 'عامل من الملف', code: 'WRK-1', dailyWage: 200, department: 'company', supervisorId: 'sup1' }),
      up('workers', 'w2', { name: 'عامل قديم مش في الملف', code: 'WRK-2', dailyWage: 200, department: 'company' }),
      up('workers', 'w3', { name: 'عامل عليه سلفة', code: 'WRK-3', dailyWage: 200, department: 'company' }),
      up('drivers', 'd1', { name: 'سواق', code: 'DRV-1', dailyWage: 250 }),
      up('employees', 'e1', { name: 'موظف', code: 'EMP-1', salary: 6000 }),
      up('employees', 'e2', { name: 'موظف عليه سلفة', code: 'EMP-2', salary: 5000 }),
      up('equipment', 'q1', { name: 'لودر مؤجر', code: 'EQ-1', dailyCost: 1000, supervisorId: 'sup1' }),
      up('workerAttendance', 'a0', { workerId: 'w2', personId: 'w2', date: '2026-12-15', status: 'present', project: '' }),
    ] })).status).toBe(200);
    acc = await newUser(t, admin, 'opp_acc', 'glAccountant');
    fm = await newUser(t, admin, 'opp_fm', 'financeManager');
    await post('/api/v1/gl/accounts/load-template');
    await post('/api/v1/gl/cost-centers/sync-projects');
    await post('/api/v1/gl/fiscal-years', { year: 2027 });
    await post('/api/v1/approvals/config/document-types', { code: 'gl-opening', name: 'الأرصدة الافتتاحية', module: 'gl.journals' });
    await post('/api/v1/approvals/config/workflows', { documentType: 'gl-opening', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: fm.id }] }] });
    for (const r of (await get('/api/v1/gl/posting/templates')).rows) await post(`/api/v1/gl/posting/templates/${r.docType}/approve`, {}, fm.token);
  });
  afterAll(async () => t?.close());

  it('template: the exact amount (no rounding) and no assumed December salary', async () => {
    setId = (await post(O, {}, acc.token)).body.id;
    const tp = await get(`${O}/${setId}/template`, acc.token);
    expect(tp.rows.map((r: Row) => [r.accountCode, r.partyRef, r.debit, r.credit])).toEqual([['2211', 's1', '', '1000.125'], ['2221', 'w2', '', '200.00']]);
  });

  it('posts the file balances (w2 deliberately left out: the file is the only source)', async () => {
    let cur = await get(`${O}/${setId}`, acc.token);
    const lines = [L('2211', '0', '1000.125', 'supplier', 's1'), L('2221', '0', '600', 'worker', 'w1'), L('1241', '150', '0', 'worker', 'w3'), L('2221', '0', '400', 'driver', 'd1'), L('2221', '0', '300', 'supervisor', 'sup1'),
      L('2222', '0', '6000', 'employee', 'e1'), L('1242', '1000', '0', 'employee', 'e2'), L('2223', '0', '900.5', 'equipment', 'q1'), L('1211', '50000', '0'), L('3151', '0', '41949.375')];
    const put = await t.http().put(`${O}/${setId}/lines`).set(bearer(acc.token)).send({ rev: cur.rev, lines });
    expect([put.status, put.body.totals]).toEqual([200, { debit: '51150.00', credit: '51150.00', difference: '0.00', balanced: true }]);
    const s1 = put.body.check.rows.find((r: Row) => r.partyId === 's1');
    expect([s1.system, s1.opening, s1.difference, s1.ok]).toEqual(['1000.125', '1000.125', '0.00', true]);
    cur = (await post(`${O}/${setId}/submit`, { rev: put.body.rev, acceptDifferences: true, reason: 'أرصدة الأشخاص من كشف ديسمبر' }, acc.token)).body;
    await post(`/api/v1/approvals/requests/${cur.approvalRequestId}/approve`, {}, fm.token);
    cur = await get(`${O}/${setId}`, acc.token);
    expect((await post(`${O}/${setId}/post`, { rev: cur.rev }, fm.token)).body.status).toBe('posted');
  });

  it('sub-piaster amounts keep the trial balance and the balance sheet balanced', async () => {
    const tb = await get('/api/v1/gl/reports/trial-balance?to=2027-01-31', acc.token);
    expect([tb.balanced, tb.totals.closeDebit === tb.totals.closeCredit]).toEqual([true, true]);
    const bs = (await get('/api/v1/gl/reports/statements?from=2027-01-01&to=2027-01-31', acc.token)).balanceSheet;
    expect([bs.balanced, bs.assets.total === bs.totalLiabilitiesAndEquity]).toEqual([true, true]);
  });

  it('dues show the opening balance in its own column; the period table stays movement only', async () => {
    const tb = await get(`${D}/table?tab=workers`);
    expect([tb.openingDate, tb.cards.opening, tb.cards.bal]).toEqual(['2027-01-01', '450', '450']);
    const pick = (r: Row) => [r.opening, r.due, r.bal];
    expect(pick(await row('workers', 'w1'))).toEqual(['600', '0', '600']);
    expect(pick(await row('workers', 'w2'))).toEqual(['0', '0', '0']); // يوم ديسمبر مغطّى بالملف
    expect(pick(await row('workers', 'w3'))).toEqual(['-150', '0', '-150']);
    expect(pick(await row('drivers', 'd1'))).toEqual(['400', '0', '400']);
    expect(pick(await row('employees', 'e1'))).toEqual(['6000', String(6000 * months), String(6000 + 6000 * months)]);
    expect(pick(await row('employees', 'e2'))).toEqual(['-1000', String(5000 * months), String(5000 * months - 1000)]);
    expect(pick(await row('equipment', 'q1'))).toEqual(['900.5', '0', '900.5']);
    expect(pick(await row('supervisors', 'sup1'))).toEqual(['1800.5', '0', '1800.5']); // المشرف 300 + عامله 600 + معدته 900.5
    const jan = await row('employees', 'e1', '&from=2027-01-01&to=2027-01-31');
    expect([jan.opening, jan.due, jan.bal]).toEqual([undefined, '6000', '6000']);
  });

  it('supervisor statement, person page and open items carry the same balance', async () => {
    const st = await get(`${D}/supervisor-statement/sup1`);
    expect([st.openingDate, st.workers.opening, st.own.opening, st.equipment.opening, st.total.opening, st.total.bal]).toEqual(['2027-01-01', '600', '300', '900.5', '1800.5', '1800.5']);
    expect(st.groups.map((g: { project: string; totals: Row }) => [g.project, g.totals.opening, g.totals.bal])).toEqual([['غير محدد', '600', '600']]);
    const w = (await get('/api/v1/person-page/worker/w1?period=all')).finance;
    expect([w.opening, w.openingDate, w.remaining]).toEqual(['600', '2027-01-01', '600']);
    expect((await get('/api/v1/person-page/worker/w1?period=month')).finance.opening).toBeUndefined();
    const open = await get('/api/v1/gl/open-items?side=payable');
    const of = (id: string) => open.rows.filter((r: Row) => r.partyId === id).map((r: Row) => Number(r.amount));
    expect([of('w1'), of('w3'), of('d1'), of('q1')]).toEqual([[600], [], [400], [900.5]]);
    expect(of('e1').reduce((a: number, b: number) => a + b, 0)).toBe(6000 + 6000 * months);
  });

  it('the opening balance is payable, and nothing above it without an advance', async () => {
    const pay = (personType: string, personId: string, item: string, amount: string) => post(`${D}/pay`, { mode: 'pay', personType, personId, date: '2027-01-05', payKind: 'daily', lines: [{ item, amount }] });
    expect((await pay('worker', 'w1', 'دفع يوميات', '601')).body.code).toBe('OVER_BALANCE');
    expect((await pay('worker', 'w1', 'دفع يوميات', '600')).status).toBe(201);
    expect((await pay('worker', 'w2', 'دفع يوميات', '1')).body.code).toBe('OVER_BALANCE');
    const o = (await get(`${D}/pay-options?kind=employee&id=e1`)).person;
    expect([o.salaryRemaining, o.balance]).toEqual([6000, String(6000 + 6000 * months)]);
    const sal = await post(`${D}/pay`, { mode: 'pay', personType: 'employee', personId: 'e1', date: '2027-01-05', payKind: 'salary', salary: '6000' });
    expect(sal.status).toBe(201);
    expect((await row('employees', 'e1')).bal).toBe(String(6000 * months));
  });

  it('reconciliation is fully explained at the cut-off date, in January and in February', async () => {
    const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
    expect((await sync(t, admin, { changes: [
      up('workerAttendance', 'a1', { workerId: 'w3', personId: 'w3', date: '2027-01-10', status: 'present', project: '' }),
      up('equipmentDaily', 'ed1', { equipmentId: 'q1', date: '2027-01-12', days: 1, hours: 8, project: '' }),
    ] })).status).toBe(200);
    const first = await recon('2027-01-01');
    expect([first.r.reconciled, first.of('w1'), first.of('e2')?.[3]]).toEqual([true, ['600.00', '600.00', '0.00', '0.00'], '0.00']);
    const jan = await recon('2027-01-31');
    expect(jan.of('w1')).toBeUndefined(); // 600 افتتاحي − 600 صرف
    expect(jan.of('w3')).toEqual(['50.00', '-150.00', '200.00', '0.00']);
    expect(jan.of('e1')).toEqual(['6000.00', '0.00', '6000.00', '0.00']); // 6000 افتتاحي − 6000 صرف مترحّل، ومرتب يناير لسه ماترحّلش
    expect(jan.of('e2')).toEqual(['4000.00', '-1000.00', '5000.00', '0.00']);
    expect(jan.of('q1')?.[3]).toBe('0.00');
    expect([jan.r.reconciled, jan.r.unexplainedCount]).toEqual([true, 0]);
    const feb = await recon('2027-02-10');
    expect([feb.of('e2'), feb.r.reconciled]).toEqual([['9000.00', '-1000.00', '10000.00', '0.00'], true]);
  });
});
