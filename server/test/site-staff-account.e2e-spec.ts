import { attended, D, J, liveLedger, LiveLedger, up } from './live-ledger';

/** رواتب المشرفين والسائقين على حسابهم (5122) والعمال على 5121: بنفس مركز تكلفة المشروع، والبدل والخصم على نفس الحساب. بيانات صناعية بس. */
describe('supervisors and drivers are paid from their own account (5122)', () => {
  const MONTH = '2026-01', extra = (id: string, kind: string, personId: string, set: J) => up('workerPayments', id, { personType: kind, personId, workerId: kind === 'worker' ? personId : '', scope: 'self', date: `${MONTH}-20`, notes: '', ...set });
  let x: LiveLedger;
  const onProject = (r: ReturnType<typeof attended>) => ({ ...r, set: { ...r.set, projectId: 'p1', project: 'برج النيل' } });
  /** مركز تكلفة كل سطر على الحساب ده */
  const centers = async (code: string): Promise<[string, number][]> => (await x.t.ds.query(
    `SELECT c.kind, sum(l.debit - l.credit)::float AS n FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id JOIN gl_accounts a ON a.id = l.account_id JOIN cost_centers c ON c.id = l.cost_center_id
     WHERE j.source_type = 'labor-accrual' AND a.code = $1 GROUP BY c.kind ORDER BY c.kind`, [code])).map((r: J) => [r.kind, r.n]);

  beforeAll(async () => {
    x = await liveLedger([
      up('projects', 'p1', { name: 'برج النيل', code: 'PRJ-001' }), up('workers', 'w1', { code: 'WRK-1', name: 'عامل', status: 'active', dailyWage: 200 }),
      up('supervisors', 's1', { code: 'SUP-1', name: 'مشرف', status: 'active', dailyWage: 400 }), up('drivers', 'd1', { code: 'DRV-1', name: 'سواق', status: 'active', dailyWage: 250 }),
      onProject(attended('a1', 'worker', 'w1', `${MONTH}-10`, 200)), onProject(attended('b1', 'supervisor', 's1', `${MONTH}-10`, 400)), onProject(attended('c1', 'driver', 'd1', `${MONTH}-10`, 250)),
      extra('p1', 'supervisor', 's1', { type: 'bonus', amount: 50, payCategory: 'مكافأة', payKind: 'bonus', status: 'accrued' }), extra('p2', 'driver', 'd1', { type: 'penalty', amount: 30, payCategory: 'تأخير', payKind: 'penalty' }),
    ]);
    await x.accrue(MONTH);
  });
  afterAll(async () => x?.close());

  it('the month entry: 5122 for the supervisor and the driver, 5121 for the worker only', async () => {
    const lines = async (key: string) => (await x.entry('labor-accrual', `${key}:${MONTH}`)).reduce((m, [code, d, c]) => m.set(code, (m.get(code) ?? 0) + d - c), new Map<string, number>());
    expect([...(await lines('supervisor:s1'))]).toEqual([['5122', 450], ['2221', -450]]);
    expect([...(await lines('driver:d1'))]).toEqual([['5122', 220], ['2221', -220]]);
    expect([...(await lines('worker:w1'))]).toEqual([['5121', 200], ['2221', -200]]);
    expect([await x.balance('5122'), await x.balance('5121')]).toEqual([670, 200]);
    await x.settled();
  });

  it('project days stay on the project cost center', async () => {
    expect([(await centers('5122')).find(([kind]) => kind === 'project'), await centers('5121')]).toEqual([['project', 650], [['project', 200]]]);
  });

  it('paying them does not touch the cost accounts, and cancelling brings the due back', async () => {
    const r = await x.post(`${D}/pay-many`, { month: MONTH, date: '2026-02-02', treasuryId: x.cash, items: [{ personType: 'supervisor', personId: 's1', amount: '450' }, { personType: 'driver', personId: 'd1', amount: '220' }] });
    expect([r.status, r.body.message]).toEqual([201, undefined]);
    expect([await x.balance('5122'), await x.balance('2221', 's1'), await x.balance('2221', 'd1')]).toEqual([670, 0, 0]);
    await x.settled();
    const paid = (await x.sheet(MONTH)).log.rows.filter((l: J) => r.body.ids.includes(l.id));
    for (const l of paid) expect((await x.post(`${D}/pay/${l.id}/cancel`, { rev: l.rev, reason: 'اتسجّل غلط' })).status).toBe(200);
    expect([await x.balance('5122'), await x.balance('2221', 's1'), await x.balance('2221', 'd1')]).toEqual([670, -450, -220]);
    await x.settled();
  });
});
