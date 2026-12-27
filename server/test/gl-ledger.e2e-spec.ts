import { png } from '../src/files/file-fixtures.spec-helper';
import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** الدفعة 4 — الطرف على حسابات المراقبة ومرفقات القيد، ودفتر الأستاذ المستقل، ومستويات الميزان، ومقارنة القوائم، والتدفقات النقدية */
describe('general ledger: parties, ledger, trial balance levels, comparison and cash flow', () => {
  let t: TestApp;
  let admin: string;
  let acc: { id: string; token: string }, fm: { id: string; token: string }, rep: { id: string; token: string };
  let k = 0;
  const G = '/api/v1/gl';
  const code: Record<string, string> = {}; const cc: Record<string, string> = {};
  let sub = '';
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `ldg-key-${++k}`).send(body);
  const get = (path: string, tok = acc.token) => t.http().get(path).set(bearer(tok));
  const L = (a: string, debit: string, credit: string, o: { cc?: string; party?: [string, string] } = {}) => ({ accountId: code[a], debit, credit, costCenterId: o.cc ? cc[o.cc] : undefined, partyType: o.party?.[0], partyId: o.party?.[1] });
  const draft = (date: string, lines: unknown[], description = 'قيد') => post(`${G}/journals`, { date, description, lines }, acc.token);
  const journal = async (date: string, lines: unknown[], description = 'قيد') => {
    const d = await draft(date, lines, description);
    expect([d.status, d.body.message]).toEqual([201, undefined]);
    const s = (await post(`${G}/journals/${d.body.id}/submit`, { rev: d.body.rev }, acc.token)).body;
    expect((await post(`/api/v1/approvals/requests/${s.approvalRequestId}/approve`, {}, fm.token)).status).toBe(200);
    const cur = (await get(`${G}/journals/${d.body.id}`)).body;
    const p = await post(`${G}/journals/${d.body.id}/post`, { rev: cur.rev }, fm.token);
    expect([p.status, p.body.message]).toEqual([201, undefined]);
    return p.body;
  };
  const code2 = (r: { status: number; body: { code?: string } }) => [r.status, r.body.code];

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
    expect((await sync(t, admin, { changes: [
      up('projects', 'p1', { name: 'مشروع أ', code: 'PRJ-1' }), up('clients.customers', 'cu1', { name: 'عميل الأول' }),
      up('ledger.suppliers', 's1', { name: 'مورد الأول', extraFields: [], attachments: [] }), up('workers', 'w1', { name: 'عامل', code: 'WRK-1' }),
    ] })).status).toBe(200);
    acc = await newUser(t, admin, 'ldg_acc', 'glAccountant');
    fm = await newUser(t, admin, 'ldg_fm', 'financeManager');
    rep = await newUser(t, admin, 'ldg_rep', 'custom', { pages: [{ page: 'gl.reports', view: true, add: false, edit: false, delete: false }] });
    await post(`${G}/accounts/load-template`);
    for (const r of (await get(`${G}/accounts`)).body.rows) code[r.code] = r.id;
    await post(`${G}/cost-centers/sync-projects`);
    for (const r of (await get(`${G}/cost-centers`)).body.rows) cc[r.code] = r.id;
    for (const year of [2026, 2027]) await post(`${G}/fiscal-years`, { year });
    await post('/api/v1/approvals/config/document-types', { code: 'gl-journal', name: 'قيد يومية', module: 'gl.journals' });
    await post('/api/v1/approvals/config/workflows', { documentType: 'gl-journal', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: fm.id }] }] });
    sub = (await post('/api/v1/subcontractors/parties', { name: 'مقاول الباطن الأول' })).body.id;
  });
  afterAll(async () => t?.close());

  it('control accounts need a party of the right kind in manual journals and vouchers', async () => {
    const of = async (lines: unknown[]) => { const r = await draft('2027-01-10', lines); return [r.status, r.body.code, r.body.message]; };
    expect(await of([L('1221', '100', '0'), L('4111', '0', '100', { cc: 'PRJ-1' })])).toEqual([400, 'PARTY_REQUIRED', 'السطر 1: الحساب 1221 حساب مراقبة — لازم تختار الطرف (عميل)']);
    expect(await of([L('2211', '100', '0', { party: ['customer', 'cu1'] }), L('1211', '0', '100')])).toEqual([400, 'PARTY_REQUIRED', 'السطر 1: الحساب 2211 محتاج مورد']);
    expect(await of([L('2212', '100', '0', { party: ['subcontractor', 'nope'] }), L('1211', '0', '100')])).toEqual([400, 'VALIDATION', 'السطر 1: مقاول باطن غير موجود']);
    expect(await of([L('6121', '100', '0', { cc: 'ADM', party: ['supplier', 's1'] }), L('1211', '0', '100')])).toEqual([400, 'VALIDATION', 'السطر 1: الحساب 6121 مش حساب مراقبة — شيل الطرف']);
    expect((await of([L('2223', '100', '0'), L('1211', '0', '100')]))[0]).toBe(201); // المعدات اختياري (أجرة مقاول النقل)
    const ok = await draft('2027-01-10', [L('2212', '12.345678', '0', { party: ['subcontractor', sub] }), L('1211', '0', '12.345678')]);
    expect([ok.body.lines[0].partyType, ok.body.lines[0].partyName, ok.body.lines[0].partyLabel, ok.body.lines[0].debit, ok.body.lines[0].debitExact]).toEqual(['subcontractor', 'مقاول الباطن الأول', 'مقاول باطن', '12.35', '12.345678']);
    const cash = (await post(`${G}/treasuries`, { code: 'C1', name: 'الخزنة', kind: 'cash', accountId: code['1211'] })).body.id;
    const v = (o: Record<string, unknown>) => post(`${G}/vouchers`, { type: 'RV', date: '2027-01-11', treasuryId: cash, accountId: code['1221'], amount: '50', description: 'قبض', ...o }, acc.token);
    expect(code2(await v({}))).toEqual([400, 'PARTY_REQUIRED']);
    const rv = await v({ partyType: 'customer', partyId: 'cu1' });
    expect(rv.body.lines.map((l: { accountCode: string; partyName: string }) => [l.accountCode, l.partyName])).toEqual([['1211', ''], ['1221', 'عميل الأول']]);
    // مسودة قديمة من غير طرف (قبل الإلزام): بتقف عند الإرسال
    await t.ds.query(`UPDATE gl_journal_lines SET party_type = NULL, party_id = NULL WHERE journal_id = $1`, [ok.body.id]);
    expect(code2(await post(`${G}/journals/${ok.body.id}/submit`, { rev: ok.body.rev }, acc.token))).toEqual([400, 'PARTY_REQUIRED']);
    const opts = (await get(`${G}/journals/form-options`)).body.accounts.filter((a: { partyTypes: string[] }) => a.partyTypes.length).map((a: { code: string; partyRequired: boolean }) => [a.code, a.partyRequired]);
    expect(opts).toEqual([['1221', true], ['1223', true], ['1241', true], ['1242', true], ['1243', true], ['2211', true], ['2212', true], ['2213', true], ['2216', true], ['2221', true], ['2222', true], ['2223', false], ['2241', true]]);
  });

  it('party lists open for journals or reports, and nobody else', async () => {
    const wh = await newUser(t, admin, 'ldg_wh', 'custom', { pages: [{ page: 'warehouses.home', view: true, add: false, edit: false, delete: false }] });
    expect((await get(`${G}/parties?type=subcontractor`, rep.token)).body.rows.map((r: { name: string }) => r.name)).toEqual(['مقاول الباطن الأول']);
    expect((await get(`${G}/parties?type=supplier`)).body).toEqual({ type: 'supplier', label: 'مورد', rows: [{ id: 's1', code: '', name: 'مورد الأول' }] });
    expect((await get(`${G}/parties?type=bad`)).status).toBe(400);
    for (const p of ['parties?type=bad', 'reports/ledger?partyType=bad', 'reports/cash-flow?from=x', 'reports/trial-balance?level=9', 'reports/statements?compareTo=x']) expect([p, (await get(`${G}/${p}`, wh.token)).status]).toEqual([p, 403]);
  });

  it('journal attachments: reports read, journal editors add, cancelled closed, and the audit tool knows the owner', async () => {
    const j = (await draft('2027-01-12', [L('1211', '5', '0'), L('3111', '0', '5')])).body;
    const upload = (tok: string, id = j.id) => t.http().post(`/api/attachments?collection=gl-journals&recordId=${id}`).set(bearer(tok)).attach('file', png(), 'مستند.png');
    expect((await upload(rep.token)).status).toBe(403);
    expect((await upload(acc.token)).status).toBe(201);
    expect((await get(`/api/attachments/versions?collection=gl-journals&recordId=${j.id}`, rep.token)).body.map((a: { filename: string }) => a.filename)).toEqual(['مستند.png']);
    expect((await upload(acc.token, '00000000-0000-0000-0000-000000000000')).status).toBe(404);
    expect((await post(`${G}/journals/${j.id}/cancel`, { rev: j.rev, reason: 'تجربة' }, acc.token)).status).toBe(201);
    expect(code2(await upload(acc.token))).toEqual([400, 'CANCELLED']);
    const { verifyAttachments } = await import('../src/files/attachments-verify');
    const v = await verifyAttachments(t.ds);
    expect([v.ok, v.problems.unknownOwnerType, v.problems.ownerMissing]).toEqual([true, 0, 0]);
  });

  it('ledger by account, party or cost center: opening, running balance, closing and the way back to the journal', async () => {
    await journal('2026-12-01', [L('1213', '10000', '0'), L('3111', '0', '10000')], 'رأس المال');
    await journal('2026-12-10', [L('5111', '2000', '0', { cc: 'PRJ-1' }), L('2211', '0', '2000', { party: ['supplier', 's1'] })], 'خامات آجلة');
    await journal('2027-01-05', [L('2211', '1500', '0', { party: ['supplier', 's1'] }), L('1213', '0', '1500')], 'سداد مورد');
    await journal('2027-01-06', [L('1213', '4000', '0'), L('4111', '0', '4000', { cc: 'PRJ-1' })], 'مستخلص');
    const by = (r: { opening: string; closing: string; rows: { date: string; balance: string }[] }) => [r.opening, r.rows.map((x) => [x.date, x.balance]), r.closing];
    const party = (await get(`${G}/reports/ledger?partyType=supplier&partyId=s1&from=2027-01-01&to=2027-12-31`, rep.token)).body;
    expect([by(party), party.party.name, party.normalSide]).toEqual([['2000.00', [['2027-01-05', '500.00']], '500.00'], 'مورد الأول', 'credit']);
    const bank = (await get(`${G}/reports/ledger?accountId=${code['1213']}`)).body;
    expect(by(bank)).toEqual(['0.00', [['2026-12-01', '10000.00'], ['2027-01-05', '8500.00'], ['2027-01-06', '12500.00']], '12500.00']);
    expect([bank.rows[1].sourceLabel, bank.rows[1].accountName, bank.account.includesChildren]).toEqual(['', 'البنوك — حسابات جارية', false]);
    // السطر بيوصّل للقيد، وصاحب التقارير بيقدر يفتحه من غير صلاحية القيود
    const one = await get(`${G}/journals/${bank.rows[1].journalId}`, rep.token);
    expect([one.status, one.body.lines[0].partyName]).toEqual([200, 'مورد الأول']);
    expect((await get(`${G}/journals`, rep.token)).status).toBe(403);
    const center = (await get(`${G}/reports/ledger?costCenterId=${cc['PRJ-1']}`)).body;
    expect(by(center)).toEqual(['0.00', [['2026-12-10', '2000.00'], ['2027-01-06', '-2000.00']], '-2000.00']);
    const both = (await get(`${G}/reports/ledger?accountId=${code['22']}&partyType=supplier&partyId=s1`)).body;
    expect([both.closing, both.account.includesChildren]).toEqual(['500.00', true]);
    // نفس الكشف القديم من رابط الحساب
    expect((await get(`${G}/reports/statement/${code['1213']}`)).body.closing).toBe('12500.00');
    expect(code2(await get(`${G}/reports/ledger`))).toEqual([400, 'VALIDATION']);
    expect(code2(await get(`${G}/reports/ledger?partyType=supplier`))).toEqual([400, 'VALIDATION']);
    expect((await get(`${G}/reports/ledger?accountId=nope`)).status).toBe(404);
    expect((await get(`${G}/reports/ledger?partyType=supplier&partyId=nope`)).status).toBe(404);
  });

  it('trial balance: search by code or name, and roll-up from level 1 to 4 with the same movement', async () => {
    const tb = async (qs: string) => (await get(`${G}/reports/trial-balance?${qs}`)).body;
    const all = await tb('');
    const l1 = await tb('level=1'), l3 = await tb('level=3');
    expect(l1.rows.map((r: { code: string; closeDebit: string; closeCredit: string }) => [r.code, r.closeDebit, r.closeCredit])).toEqual([['1', '12500.00', '0.00'], ['2', '0.00', '500.00'], ['3', '0.00', '10000.00'], ['4', '0.00', '4000.00'], ['5', '2000.00', '0.00']]);
    expect(l3.rows.map((r: { code: string }) => r.code)).toEqual(['121', '221', '311', '411', '511']);
    for (const x of [l1, l3, await tb('level=4')]) expect([x.balanced, x.totals.debit, x.totals.credit]).toEqual([true, all.totals.debit, all.totals.credit]);
    const byName = await tb(`q=${encodeURIComponent('الموردين')}`), byCode = await tb('q=12');
    expect([byName.rows.map((r: { code: string }) => r.code), byName.shownTotals.closeCredit, byName.totals.closeCredit]).toEqual([['2211'], '500.00', '14500.00']);
    expect([byCode.rows.map((r: { code: string }) => r.code), all.shownTotals]).toEqual([['1213'], null]);
  });

  it('statements: project gross profit (4 − 5) then net after 6, and a second period next to the first', async () => {
    await journal('2027-01-20', [L('6121', '300', '0', { cc: 'ADM' }), L('1213', '0', '300')], 'إيجار');
    const s = (await get(`${G}/reports/statements?from=2027-01-01&to=2027-12-31&compareFrom=2026-01-01&compareTo=2026-12-31`)).body;
    const c = s.income.companyLayout;
    expect([c.revenue.total, c.costs.total, c.grossProfit, c.expenses.total, c.netProfit]).toEqual(['4000.00', '0.00', '4000.00', '300.00', '3700.00']);
    expect([c.revenue.previous, c.costs.previous, c.previous]).toEqual(['0.00', '2000.00', { grossProfit: '-2000.00', netProfit: '-2000.00' }]);
    expect(c.costs.groups).toEqual([{ code: '51', name: 'تكاليف المشروعات المباشرة', total: '0.00', previous: '2000.00', accounts: [{ code: '5111', name: 'مواد بناء مستهلكة في المشروعات', amount: '0.00', previous: '2000.00' }] }]);
    const b = s.balanceSheet;
    expect([b.assets.total, b.assets.previous, b.balanced, b.previous]).toEqual(['12200.00', '10000.00', true, { asOf: '2026-12-31', unclosedProfit: '-2000.00', totalLiabilitiesAndEquity: '10000.00', balanced: true }]);
    const plain = (await get(`${G}/reports/statements?from=2027-01-01&to=2027-12-31`)).body;
    expect([plain.compare, 'previous' in plain.income.revenue, plain.income.netProfit]).toEqual([null, false, '3700.00']);
    expect((await get(`${G}/reports/statements?compareTo=2026-12-31`)).body.message).toBe('اكتب بداية ونهاية فترة المقارنة');
  });

  it('cash flow: operating, investing and financing add up to the change in cash; transfers are not flows', async () => {
    await journal('2027-02-01', [L('1112', '1000', '0'), L('1213', '0', '1000')], 'معدة');
    await journal('2027-02-02', [L('1211', '500', '0'), L('1213', '0', '500')], 'تحويل بين الخزاين');
    await journal('2027-02-03', [L('5151', '1000', '0', { cc: 'PRJ-1' }), L('1211', '0', '400'), L('2242', '0', '600')], 'نقل: جزء نقدي وجزء مستحق');
    const f = (await get(`${G}/reports/cash-flow?from=2027-01-01&to=2027-12-31&compareFrom=2026-01-01&compareTo=2026-12-31`, rep.token)).body;
    const lines = f.sections.map((s: { key: string; total: string; previous: string; lines: { key: string; amount: string }[] }) => [s.key, s.total, s.previous, s.lines.map((l) => [l.key, l.amount])]);
    expect(lines).toEqual([
      ['operating', '1800.00', '0.00', [['clients', '4000.00'], ['suppliers', '-1500.00'], ['projectCosts', '-400.00'], ['admin', '-300.00']]],
      ['investing', '-1000.00', '0.00', [['assets', '-1000.00']]],
      ['financing', '0.00', '10000.00', [['capital', '0.00']]]]);
    expect([f.opening, f.netChange, f.closing, f.balanced]).toEqual(['10000.00', '800.00', '10800.00', true]);
    expect(f.previous).toEqual({ from: '2026-01-01', to: '2026-12-31', opening: '0.00', netChange: '10000.00', closing: '10000.00', balanced: true });
    expect((await get(`${G}/reports/cash-flow?from=2027-05-01&to=2027-01-01`)).status).toBe(400);
  });
});
