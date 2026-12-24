import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * 10.2 — القيود اليومية (DEC-0148 د-4/د-5/د-6، Policy D، المواصفات §6.4): المسودة والتحقق، والإرسال لمحرك الاعتمادات (فصل المهام إلزامي)،
 * والمعتمد ≠ المرحّل، والترحيل من المدير المالي ومن شخص تاني وفي فترة مفتوحة والرقم وقته، **والثوابت في القاعدة نفسها**، والقيد العكسي،
 * وميزان المراجعة (متوازن) وكشف الحساب.
 */
describe('10.2 gl journals', () => {
  let t: TestApp;
  let admin: string;
  let acc: { id: string; token: string }; // محاسب (بيعمل القيود)
  let fm: { id: string; token: string }; // مدير مالي (بيعتمد ويرحّل)
  let k = 0;
  const G = '/api/v1/gl';
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `glj-key-${++k}`).send(body);
  const get = async (path: string, tok = admin) => (await t.http().get(path).set(bearer(tok))).body;
  const code: Record<string, string> = {}; const cc: Record<string, string> = {};
  const L = (c: string, debit: string, credit: string, ccCode?: string) => ({ accountId: code[c], costCenterId: ccCode ? cc[ccCode] : undefined, debit, credit });
  const approve = async (j: { approvalRequestId: string }) => { expect((await post(`/api/v1/approvals/requests/${j.approvalRequestId}/approve`, {}, fm.token)).status).toBe(200); };
  /** مسودة ← إرسال ← اعتماد ← ترحيل */
  const postFlow = async (body: Record<string, unknown>) => {
    let j = (await post(`${G}/journals`, body, acc.token)).body;
    j = (await post(`${G}/journals/${j.id}/submit`, { rev: j.rev }, acc.token)).body;
    await approve(j);
    j = await get(`${G}/journals/${j.id}`);
    return (await post(`${G}/journals/${j.id}/post`, { rev: j.rev }, fm.token)).body;
  };

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [{ collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { name: 'مشروع الشروق', code: 'PRJ-001' } }] })).status).toBe(200);
    acc = await newUser(t, admin, 'glj_acc', 'glAccountant');
    fm = await newUser(t, admin, 'glj_fm', 'financeManager');
    await post(`${G}/accounts/load-template`);
    for (const r of (await get(`${G}/accounts`)).rows) code[r.code] = r.id;
    await post(`${G}/cost-centers/sync-projects`);
    for (const r of (await get(`${G}/cost-centers`)).rows) cc[r.code] = r.id;
    await post(`${G}/fiscal-years`, { year: 2027 });
    // مسار الاعتماد: مستوى واحد — المدير المالي (من الإعداد، مفيش افتراضي)
    expect((await post('/api/v1/approvals/config/document-types', { code: 'gl-journal', name: 'قيد يومية', module: 'gl.journals' })).status).toBe(201);
    const wf = await post('/api/v1/approvals/config/workflows', { documentType: 'gl-journal', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: fm.id }] }] });
    expect(wf.status).toBe(201);
    // رصيد للخزينة من سنة سابقة (الترحيل بيرفض سحب أكبر من الرصيد) — وترقيم 2027 يفضل من 1
    await post(`${G}/fiscal-years`, { year: 2026 });
    expect((await postFlow({ date: '2026-01-05', description: 'رصيد الخزينة', lines: [L('1211', '10000', '0'), L('3111', '0', '10000')] })).status).toBe('posted');
    expect((await post('/api/v1/approvals/config/workflows', { documentType: 'gl-journal', allowSelfApproval: true, sodExceptionRef: 'قرار', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: fm.id }] }] })).body.code).toBe('SOD_MANDATORY');
  });
  afterAll(async () => t?.close());

  it('draft: line rules (postable, active, one side, cost center), unbalanced draft allowed but not submitted', async () => {
    const j = (lines: unknown[], date = '2027-01-10') => post(`${G}/journals`, { date, description: 'رأس المال', lines }, acc.token);
    expect((await j([L('1211', '100', '0')])).body.message).toBe('القيد لازم يبقى فيه سطرين على الأقل');
    expect((await j([L('121', '100', '0'), L('3111', '0', '100')])).body.message).toBe('السطر 1: الحساب 121 مش تحليلي (ليه فروع) — اختار حساب من المستوى الأخير');
    expect((await j([L('1211', '100', '100'), L('3111', '0', '100')])).body.message).toBe('السطر 1: اكتب مبلغ في المدين أو الدائن (واحد بس)');
    expect((await j([L('1211', '100', '0'), L('5121', '0', '100')])).body.message).toBe('السطر 2: الحساب 5121 محتاج مركز تكلفة');
    const d = await j([L('1211', '1000', '0'), L('3111', '0', '900')]);
    expect([d.status, d.body.status, d.body.number, d.body.totals.balanced, d.body.totals.difference]).toEqual([201, 'draft', null, false, '100.00']);
    expect((await post(`${G}/journals/${d.body.id}/submit`, { rev: d.body.rev }, acc.token)).body.message).toBe('القيد مش متوازن (مدين 1000.00 ≠ دائن 900.00)');
    const u = await t.http().patch(`${G}/journals/${d.body.id}`).set(bearer(acc.token)).send({ rev: d.body.rev, date: '2027-01-10', description: 'رأس المال', lines: [L('1211', '1000', '0'), L('3111', '0', '1000')] });
    expect([u.status, u.body.totals.balanced, u.body.total]).toEqual([200, true, '1000.00']);
    // الإلغاء للمسودة بسبب، ومن غير رقم
    const x = (await j([L('1211', '5', '0'), L('3111', '0', '5')])).body;
    expect((await post(`${G}/journals/${x.id}/cancel`, { rev: x.rev }, acc.token)).body.message).toBe('اكتب سبب الإلغاء');
    const c = await post(`${G}/journals/${x.id}/cancel`, { rev: x.rev, reason: 'اتكرر' }, acc.token);
    expect([c.body.status, c.body.number]).toEqual(['cancelled', null]);
  });

  it('submit → approve → post: SoD, approved ≠ posted, poster ≠ creator, number at posting, period rules', async () => {
    const outside = (await post(`${G}/journals`, { date: '2028-01-01', lines: [L('1211', '50', '0'), L('3111', '0', '50')] }, acc.token)).body;
    expect((await post(`${G}/journals/${outside.id}/submit`, { rev: outside.rev }, acc.token)).body.message).toBe('مفيش فترة مالية لتاريخ القيد — اعمل السنة المالية الأول');
    let j = (await post(`${G}/journals`, { date: '2027-01-15', description: 'شراء مواد للموقع', lines: [L('5112', '2500', '0', 'PRJ-001'), L('1211', '0', '2500')] }, acc.token)).body;
    j = (await post(`${G}/journals/${j.id}/submit`, { rev: j.rev }, acc.token)).body;
    expect([j.status, j.statusLabel, j.approvalStatus]).toEqual(['submitted', 'في الاعتماد', 'Submitted']);
    expect((await t.http().patch(`${G}/journals/${j.id}`).set(bearer(acc.token)).send({ rev: j.rev, date: '2027-01-15', lines: [L('5112', '1', '0', 'PRJ-001'), L('1211', '0', '1')] })).body.code).toBe('NOT_DRAFT');
    expect((await post(`${G}/journals/${j.id}/post`, { rev: j.rev }, fm.token)).body.message).toBe('القيد «في الاعتماد» — الترحيل للمعتمد بس (المعتمد مش مرحّل)');
    await approve(j);
    j = await get(`${G}/journals/${j.id}`);
    expect([j.status, j.number]).toEqual(['approved', null]);
    // المحاسب ماعندوش صلاحية ترحيل، والمدير المالي بيرحّل
    expect((await post(`${G}/journals/${j.id}/post`, { rev: j.rev }, acc.token)).status).toBe(403);
    const p = await post(`${G}/journals/${j.id}/post`, { rev: j.rev }, fm.token);
    expect([p.status, p.body.status, p.body.number, p.body.postedBy]).toEqual([201, 'posted', 'JV-2027-00001', 'glj_fm']);
    // الترحيل من نفس اللي عمل القيد مرفوض (في الخدمة والقاعدة)
    // فصل المهام: المدير المالي لو عمل القيد، مفيش حد يعتمده غيره في المسار ده ← الإرسال نفسه مرفوض (مفيش اعتماد ذاتي)
    const own = (await post(`${G}/journals`, { date: '2027-01-16', lines: [L('1211', '10', '0'), L('3111', '0', '10')] }, fm.token)).body;
    expect((await post(`${G}/journals/${own.id}/submit`, { rev: own.rev }, fm.token)).body.code).toBe('NO_ELIGIBLE_APPROVERS');
    // الإرجاع من الاعتماد بيرجّع القيد مسودة يتعدّل
    let ret = (await post(`${G}/journals`, { date: '2027-01-17', lines: [L('1211', '10', '0'), L('3111', '0', '10')] }, acc.token)).body;
    ret = (await post(`${G}/journals/${ret.id}/submit`, { rev: ret.rev }, acc.token)).body;
    expect((await post(`/api/v1/approvals/requests/${ret.approvalRequestId}/return`, { comment: 'المستند ناقص' }, fm.token)).status).toBe(200);
    expect((await get(`${G}/journals/${ret.id}`)).status).toBe('draft');
    // فترة مقفولة: مفيش إرسال ولا ترحيل
    let feb = (await post(`${G}/journals`, { date: '2027-02-05', lines: [L('1211', '20', '0'), L('3111', '0', '20')] }, acc.token)).body;
    feb = (await post(`${G}/journals/${feb.id}/submit`, { rev: feb.rev }, acc.token)).body;
    await approve(feb);
    const yr = (await get(`${G}/fiscal-years`)).years[0];
    await post(`${G}/periods/${yr.periods[0].id}/close`, { rev: yr.periods[0].rev }, fm.token);
    const p2 = (await get(`${G}/fiscal-years`)).years[0].periods[1];
    // 10.7: مايتقفلش وفيه قيد معتمد مستني ترحيل
    expect((await post(`${G}/periods/${p2.id}/close`, { rev: p2.rev }, fm.token)).body.code).toBe('PENDING');
    // الحماية في الترحيل نفسه لو الفترة مقفولة (محاكاة مباشرة في القاعدة)
    await t.ds.query(`UPDATE fiscal_periods SET status = 'closed', closed_by = $2, closed_at = now(), row_version = row_version + 1 WHERE id = $1`, [p2.id, fm.id]);
    feb = await get(`${G}/journals/${feb.id}`);
    expect((await post(`${G}/journals/${feb.id}/post`, { rev: feb.rev }, fm.token)).body.message).toBe('الفترة المالية لتاريخ القيد مقفولة');
    const p2c = (await get(`${G}/fiscal-years`)).years[0].periods[1];
    await post(`${G}/periods/${p2c.id}/reopen`, { rev: p2c.rev, reason: 'قيد متأخر' }, fm.token);
    feb = await get(`${G}/journals/${feb.id}`);
    expect((await post(`${G}/journals/${feb.id}/post`, { rev: feb.rev }, fm.token)).body.number).toBe('JV-2027-00002');
  });

  it('database invariants: posted journal and its lines are immutable; unbalanced/closed-period posting refused by the DB itself', async () => {
    const [p] = await t.ds.query(`SELECT id FROM gl_journals WHERE number = 'JV-2027-00001'`);
    await expect(t.ds.query(`UPDATE gl_journals SET description = 'x' WHERE id = $1`, [p.id])).rejects.toThrow(/GL_POSTED_IMMUTABLE/);
    await expect(t.ds.query(`DELETE FROM gl_journals WHERE id = $1`, [p.id])).rejects.toThrow(/GL_POSTED_IMMUTABLE/);
    await expect(t.ds.query(`UPDATE gl_journal_lines SET debit = 1 WHERE journal_id = $1 AND line_no = 1`, [p.id])).rejects.toThrow(/GL_LINES_LOCKED/);
    await expect(t.ds.query(`DELETE FROM gl_journal_lines WHERE journal_id = $1`, [p.id])).rejects.toThrow(/GL_LINES_LOCKED/);
    await expect(t.ds.query(`INSERT INTO gl_journals (id, date, status, created_by) VALUES ('x1', '2027-01-20', 'posted', $1)`, [acc.id])).rejects.toThrow(/GL_INSERT_DRAFT_ONLY/);
    // مسودة مش متوازنة مايتسمحلهاش تترحّل حتى لو حد كتب في القاعدة مباشرة
    const d = (await post(`${G}/journals`, { date: '2027-01-20', lines: [L('1211', '70', '0'), L('3111', '0', '60')] }, acc.token)).body;
    await expect(t.ds.query(`UPDATE gl_journals SET status = 'posted', number = 'JV-X', posted_by = $2, posted_at = now() WHERE id = $1`, [d.id, fm.id])).rejects.toThrow(/GL_UNBALANCED/);
    // حساب عليه سطور مايبقاش أب
    expect((await post(`${G}/accounts`, { code: '12111', name: 'فرع', parentId: code['1211'] }, acc.token)).body.message).toBe('الحساب 1211 عليه قيود — مينفعش يبقى ليه فروع (الترحيل على التحليلي بس)');
    await expect(t.ds.query(`INSERT INTO gl_accounts (id, code, name, parent_id, level, type) VALUES ('z', '12119', 'ز', $1, 5, 'asset')`, [code['1211']])).rejects.toThrow(/GL_PARENT_HAS_LINES|gl_accounts_level_check/);
  });

  it('reversal: linked draft with swapped lines, same cycle, original marked once', async () => {
    const orig = (await get(`${G}/journals?q=JV-2027-00001`)).rows[0];
    expect((await post(`${G}/journals/${orig.id}/reverse`, { date: '2027-03-01', reason: ' ' }, acc.token)).body.message).toBe('اكتب سبب العكس');
    const r = await post(`${G}/journals/${orig.id}/reverse`, { date: '2027-03-01', reason: 'المواد اترجعت' }, acc.token);
    expect([r.status, r.body.status, r.body.reversalOfNumber, r.body.description, r.body.lines.map((l: { accountCode: string; debit: string; credit: string }) => [l.accountCode, l.debit, l.credit])])
      .toEqual([201, 'draft', 'JV-2027-00001', 'عكس JV-2027-00001: المواد اترجعت', [['5112', '0.00', '2500.00'], ['1211', '2500.00', '0.00']]]);
    expect((await post(`${G}/journals/${orig.id}/reverse`, { date: '2027-03-01', reason: 'تاني' }, acc.token)).body.message).toBe('فيه قيد عكسي للقيد ده لسه مفتوح');
    let j = (await post(`${G}/journals/${r.body.id}/submit`, { rev: r.body.rev }, acc.token)).body;
    await approve(j);
    j = await get(`${G}/journals/${j.id}`);
    const p = (await post(`${G}/journals/${j.id}/post`, { rev: j.rev }, fm.token)).body;
    expect(p.number).toBe('JV-2027-00003');
    const o = await get(`${G}/journals/${orig.id}`);
    expect([o.status, o.reversedByNumber]).toEqual(['posted', 'JV-2027-00003']);
    expect((await post(`${G}/journals/${orig.id}/reverse`, { date: '2027-03-02', reason: 'تالت' }, acc.token)).body.message).toBe('القيد ده اتعكس بالفعل');
    expect((await post(`${G}/journals/${p.id}/reverse`, { date: '2027-03-02', reason: 'ن' }, acc.token)).body.message).toBe('مينفعش تعكس قيد عكسي — اعمل قيد جديد');
  });

  it('trial balance balances; account statement with opening and running balance; parent = sum of children; cost center filter', async () => {
    await postFlow({ date: '2027-02-12', description: 'رأس المال', lines: [L('1213', '100000', '0'), L('3111', '0', '100000')] });
    await postFlow({ date: '2027-02-20', description: 'أجور', lines: [L('5121', '3000', '0', 'PRJ-001'), L('1211', '0', '3000')] });
    const tb = await get(`${G}/reports/trial-balance`, acc.token);
    expect([tb.balanced, tb.shadow, tb.totals.debit === tb.totals.credit, tb.totals.closeDebit === tb.totals.closeCredit]).toEqual([true, false, true, true]);
    const row = (c: string) => tb.rows.find((r: { code: string }) => r.code === c);
    expect([row('1213').closeDebit, row('3111').closeCredit, row('5112').closeDebit]).toEqual(['100000.00', '110020.00', '0.00']);
    // الافتتاحي قبل فترة
    const tbm = await get(`${G}/reports/trial-balance?from=2027-03-01&to=2027-03-31`, acc.token);
    expect([tbm.balanced, tbm.rows.find((r: { code: string }) => r.code === '1213').openDebit]).toEqual([true, '100000.00']);
    // كشف حساب الخزينة من 16 يناير: الافتتاحي 10000 − 2500 (JV1)، و+20 (فبراير)، و−3000 (أجور)، و+2500 (عكس JV1)
    const st = await get(`${G}/reports/statement/${code['1211']}?from=2027-01-16`, acc.token);
    expect([st.account.normalSide, st.opening]).toEqual(['debit', '7500.00']);
    expect(st.rows.map((r: { number: string; balance: string }) => [r.number, r.balance])).toEqual([['JV-2027-00002', '7520.00'], ['JV-2027-00005', '4520.00'], ['JV-2027-00003', '7020.00']]);
    expect(st.closing).toBe('7020.00');
    const parent = await get(`${G}/reports/statement/${code['121']}`, acc.token);
    expect([parent.account.includesChildren, parent.closing]).toEqual([true, '107020.00']);
    const byCc = await get(`${G}/reports/trial-balance?costCenterId=${cc['PRJ-001']}`, acc.token);
    expect(byCc.rows.map((r: { code: string }) => r.code)).toEqual(['5112', '5121']);
    // المحاسب مايشوفش تقارير من غير الصلاحية؟ (عنده عرض) — والمخازن مالهاش
    const wh = (await newUser(t, admin, 'glj_wh', 'warehouse')).token;
    expect((await t.http().get(`${G}/reports/trial-balance`).set(bearer(wh))).status).toBe(403);
  });
});
