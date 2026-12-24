import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * 10.7 — القوائم المالية وقفل الفترات وإقفال السنة (DEC-0148 د-13): قايمة الدخل (من غير الإقفال) والميزانية (متوازنة بربح السنة اللي ماتقفلش)
 * وربحية كل مركز تكلفة؛ وقيد إقفال السنة (الإيرادات والمصروفات ← الأرباح المرحّلة) بنفس الدورة؛ وديسمبر مايتقفلش من غير قيد إقفال مرحّل ومحدّث.
 */
describe('10.7 financial statements, period close and year-end closing', () => {
  let t: TestApp;
  let admin: string;
  let acc: { id: string; token: string };
  let fm: { id: string; token: string };
  let k = 0;
  const G = '/api/v1/gl';
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `stm-key-${++k}`).send(body);
  const get = async (path: string, tok = admin) => (await t.http().get(path).set(bearer(tok))).body;
  const code: Record<string, string> = {}; const cc: Record<string, string> = {};
  const L = (c: string, debit: string, credit: string, ccCode?: string) => ({ accountId: code[c], costCenterId: ccCode ? cc[ccCode] : undefined, debit, credit });
  const approveAndPost = async (id: string) => {
    let j = await get(`${G}/journals/${id}`);
    j = (await post(`${G}/journals/${id}/submit`, { rev: j.rev }, acc.token)).body;
    expect((await post(`/api/v1/approvals/requests/${j.approvalRequestId}/approve`, {}, fm.token)).status).toBe(200);
    j = await get(`${G}/journals/${id}`);
    return (await post(`${G}/journals/${id}/post`, { rev: j.rev }, fm.token)).body;
  };
  const journal = async (date: string, lines: unknown[]) => approveAndPost((await post(`${G}/journals`, { date, lines }, acc.token)).body.id);
  const period = async (no: number) => (await get(`${G}/fiscal-years`)).years[0].periods[no - 1];

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [{ collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { name: 'مشروع الشروق', code: 'PRJ-001' } }] })).status).toBe(200);
    acc = await newUser(t, admin, 'stm_acc', 'glAccountant');
    fm = await newUser(t, admin, 'stm_fm', 'financeManager');
    await post(`${G}/accounts/load-template`);
    for (const r of (await get(`${G}/accounts`)).rows) code[r.code] = r.id;
    await post(`${G}/cost-centers/sync-projects`);
    for (const r of (await get(`${G}/cost-centers`)).rows) cc[r.code] = r.id;
    await post(`${G}/fiscal-years`, { year: 2027 });
    await post('/api/v1/approvals/config/document-types', { code: 'gl-journal', name: 'قيد يومية', module: 'gl.journals' });
    await post('/api/v1/approvals/config/workflows', { documentType: 'gl-journal', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: fm.id }] }] });
    await journal('2027-01-05', [L('1213', '50000', '0'), L('3111', '0', '50000')]);
    await journal('2027-01-20', [L('1213', '10000', '0'), L('4111', '0', '10000', 'PRJ-001')]);
    await journal('2027-01-25', [L('5121', '3000', '0', 'PRJ-001'), L('6121', '1000', '0', 'ADM'), L('1213', '0', '4000')]);
  });
  afterAll(async () => t?.close());

  it('income statement, balance sheet (balanced with the unclosed profit) and profit by cost center', async () => {
    const s = await get(`${G}/reports/statements?from=2027-01-01&to=2027-12-31`, acc.token);
    expect([s.income.revenue.total, s.income.expenses.total, s.income.netProfit, s.shadow]).toEqual(['10000.00', '4000.00', '6000.00', false]);
    expect(s.income.expenses.groups.map((g: { code: string; total: string }) => [g.code, g.total])).toEqual([['51', '3000.00'], ['61', '1000.00']]);
    const bs = s.balanceSheet;
    expect([bs.assets.total, bs.liabilities.total, bs.equity.total, bs.unclosedProfit, bs.totalLiabilitiesAndEquity, bs.balanced]).toEqual(['56000.00', '0.00', '50000.00', '6000.00', '56000.00', true]);
    expect(s.byCostCenter.map((r: { code: string; profit: string }) => [r.code, r.profit])).toEqual([['ADM', '-1000.00'], ['PRJ-001', '7000.00']]);
    // قايمة دخل مشروع (من غير ميزانية)
    const p = await get(`${G}/reports/statements?from=2027-01-01&to=2027-12-31&costCenterId=${cc['PRJ-001']}`, acc.token);
    expect([p.income.netProfit, p.balanceSheet]).toEqual(['7000.00', null]);
    // تبويب H@rdsoft: إجمالي الربح بعد التكاليف المباشرة، وصافي الربح بعد غير المباشرة
    const pl = p.income.projectLayout;
    expect(pl.grossProfit).toBe((Number(pl.revenue) - Number(pl.direct.total)).toFixed(2));
    expect([pl.netProfit, (Number(pl.direct.total) + Number(pl.indirect.total)).toFixed(2)]).toEqual(['7000.00', p.income.expenses.total]);
  });

  it('period close conditions: pending documents block; December needs a posted and current year-closing entry', async () => {
    const pend = (await post(`${G}/journals`, { date: '2027-01-28', lines: [L('1211', '5', '0'), L('3111', '0', '5')] }, acc.token)).body;
    const sub = (await post(`${G}/journals/${pend.id}/submit`, { rev: pend.rev }, acc.token)).body;
    const jan = await period(1);
    expect((await post(`${G}/periods/${jan.id}/close`, { rev: jan.rev }, fm.token)).body.message).toBe('فيه مستندات في الاعتماد أو معتمدة ومستنية ترحيل في الفترة (1 قيد) — رحّلها أو رجّعها الأول');
    await post(`/api/v1/approvals/requests/${sub.approvalRequestId}/return`, { comment: 'مش محتاجينه' }, fm.token);
    for (let m = 1; m <= 11; m++) { const p = await period(m); expect((await post(`${G}/periods/${p.id}/close`, { rev: p.rev }, fm.token)).status).toBe(201); }
    const dec = await period(12);
    expect((await post(`${G}/periods/${dec.id}/close`, { rev: dec.rev }, fm.token)).body.message).toBe('اعمل ورحّل قيد إقفال سنة 2027 الأول');
  });

  it('year-closing entry: P&L by cost center to retained earnings, same cycle, one active per year; statements after closing', async () => {
    const c = await post(`${G}/fiscal-years/2027/closing-entry`, {}, acc.token);
    expect([c.status, c.body.status, c.body.date, c.body.sourceType]).toEqual([201, 'draft', '2027-12-31', 'year-closing']);
    expect(c.body.lines.map((l: { accountCode: string; costCenterCode: string | null; debit: string; credit: string }) => [l.accountCode, l.costCenterCode, l.debit, l.credit]).sort())
      .toEqual([['3131', null, '0.00', '6000.00'], ['4111', 'PRJ-001', '10000.00', '0.00'], ['5121', 'PRJ-001', '0.00', '3000.00'], ['6121', 'ADM', '0.00', '1000.00']]);
    expect((await post(`${G}/fiscal-years/2027/closing-entry`, {}, acc.token)).body.code).toBe('EXISTS');
    expect((await approveAndPost(c.body.id)).status).toBe('posted');
    const s = await get(`${G}/reports/statements?from=2027-01-01&to=2027-12-31`, acc.token);
    // قايمة الدخل زي ما هي (الإقفال مش داخل)، والميزانية: الربح بقى في الأرباح المرحّلة
    expect([s.income.netProfit, s.balanceSheet.unclosedProfit, s.balanceSheet.equity.total, s.balanceSheet.balanced]).toEqual(['6000.00', '0.00', '56000.00', true]);
  });

  it('a journal posted after the closing makes it stale; reversing it allows a new closing; then December closes', async () => {
    await journal('2027-12-15', [L('1213', '500', '0'), L('4111', '0', '500', 'PRJ-001')]);
    let dec = await period(12);
    expect((await post(`${G}/periods/${dec.id}/close`, { rev: dec.rev }, fm.token)).body.message).toBe('قيد إقفال سنة 2027 مش محدّث (فيه قيود اترحّلت بعده) — اعكسه واعمل واحد جديد');
    const old = (await get(`${G}/journals?q=إقفال`, acc.token)).rows.find((r: { status: string }) => r.status === 'posted');
    const rev = (await post(`${G}/journals/${old.id}/reverse`, { date: '2027-12-31', reason: 'إيراد متأخر' }, acc.token)).body;
    expect((await approveAndPost(rev.id)).status).toBe('posted');
    const c2 = await post(`${G}/fiscal-years/2027/closing-entry`, {}, acc.token);
    expect([c2.status, c2.body.lines.find((l: { accountCode: string }) => l.accountCode === '3131').credit]).toEqual([201, '6500.00']);
    expect((await approveAndPost(c2.body.id)).status).toBe('posted');
    dec = await period(12);
    const r = await post(`${G}/periods/${dec.id}/close`, { rev: dec.rev }, fm.token);
    expect([r.status, r.body.years[0].periods[11].status]).toEqual([201, 'closed']);
    const s = await get(`${G}/reports/statements?from=2027-01-01&to=2027-12-31`, acc.token);
    expect([s.income.netProfit, s.balanceSheet.unclosedProfit, s.balanceSheet.balanced]).toEqual(['6500.00', '0.00', true]);
  });
});
