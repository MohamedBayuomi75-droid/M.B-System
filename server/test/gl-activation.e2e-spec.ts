import { adminToken, bearer, createTestApp, newUser, TestApp } from './app';

/**
 * 10.8 — بوابة التفعيل (DEC-0148 د-1، د-14): فحوصات الجاهزية من البيانات نفسها؛ وسجل البروفة والموافقة المهنية والتوقيع الكتابي
 * (التوقيع من المدير المالي بنفسه وبعد البروفة)؛ ومفتاح التفعيل للأدمن بس، وبعد ما كل الفحوصات تعدّي؛ والرجوع للظل بسبب؛ والسجل إلحاق بس.
 */
describe('10.8 activation gate', () => {
  let t: TestApp;
  let admin: string;
  let acc: { id: string; token: string };
  let fm: { id: string; token: string };
  let k = 0;
  const G = '/api/v1/gl';
  const A = '/api/v1/gl/activation';
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `act-key-${++k}`).send(body);
  const get = async (path: string, tok = admin) => (await t.http().get(path).set(bearer(tok))).body;
  const failed = (s: { gates: { code: string; ok: boolean }[] }) => s.gates.filter((g) => !g.ok).map((g) => g.code);

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    acc = await newUser(t, admin, 'act_acc', 'glAccountant');
    fm = await newUser(t, admin, 'act_fm', 'financeManager');
    // الدفعة 4: الدفتر بيبدأ مفعّل. البوابة لسه موجودة للإدارة، فبنختبرها من وضع الظل
    expect((await get(`${A}/mode`, acc.token)).mode).toBe('active');
    await t.ds.query(`UPDATE gl_activation_state SET mode = 'shadow'`);
  });
  afterAll(async () => t?.close());

  it('from shadow mode the gates fail; reports say shadow', async () => {
    const s = await get(A, fm.token);
    expect([s.mode, s.shadow, s.ready, s.canActivate, s.canSign]).toEqual(['shadow', true, false, false, true]);
    expect(failed(s)).toEqual(['COA', 'TEMPLATES', 'APPROVALS', 'OPENING', 'REHEARSAL', 'PROFESSIONAL', 'CFO_SIGNOFF']);
    expect((await get(`${A}/mode`, acc.token)).mode).toBe('shadow');
    expect((await get(`${G}/reports/trial-balance`, acc.token)).shadow).toBe(true);
    const r = await post(`${A}/activate`, { rev: s.rev, reason: 'تجربة' });
    expect([r.status, r.body.code, r.body.failed]).toEqual([400, 'GATE', failed(s)]);
  });

  it('records: reference required; the CFO signs personally and only after a rehearsal; the log is append-only', async () => {
    expect((await post(`${A}/records`, { kind: 'rehearsal', reference: 'x' }, acc.token)).status).toBe(403);
    expect((await post(`${A}/records`, { kind: 'rehearsal', reference: '  ' }, fm.token)).body.message).toBe('اكتب مرجع المستند (رقم المحضر / الخطاب / التقرير الموقّع)');
    expect((await post(`${A}/records`, { kind: 'cfo-signoff', reference: 'خطاب 1' }, fm.token)).body.code).toBe('NO_REHEARSAL');
    expect((await post(`${A}/records`, { kind: 'cfo-signoff', reference: 'خطاب 1' })).body.message).toBe('التوقيع الكتابي للمدير المالي بنفسه بس');
    expect((await post(`${A}/records`, { kind: 'rehearsal', reference: 'تقرير البروفة R-1', notes: 'نسخة بيانات تجريبية' }, fm.token)).status).toBe(201);
    expect((await post(`${A}/records`, { kind: 'professional', reference: 'خطاب المستشار الضريبي 7' }, fm.token)).status).toBe(201);
    const s = (await post(`${A}/records`, { kind: 'cfo-signoff', reference: 'إقرار التفعيل الموقّع 2027/1' }, fm.token)).body;
    expect(s.gates.filter((g: { code: string }) => ['REHEARSAL', 'PROFESSIONAL', 'CFO_SIGNOFF'].includes(g.code)).map((g: { ok: boolean }) => g.ok)).toEqual([true, true, true]);
    expect(s.log.map((l: { kind: string; by: string }) => [l.kind, l.by])).toEqual([['rehearsal', 'act_fm'], ['professional', 'act_fm'], ['cfo-signoff', 'act_fm']]);
    await expect(t.ds.query(`DELETE FROM gl_activation_log`)).rejects.toThrow(/append-only/);
    // بروفة جديدة بعد التوقيع ← التوقيع لازم يتجدد
    await post(`${A}/records`, { kind: 'rehearsal', reference: 'تقرير البروفة R-2' }, fm.token);
    expect(failed(await get(A, fm.token))).toContain('CFO_SIGNOFF');
    await post(`${A}/records`, { kind: 'cfo-signoff', reference: 'إقرار التفعيل الموقّع 2027/2' }, fm.token);
  });

  it('setup and opening make the system gates pass; a pending journal blocks', async () => {
    await post(`${G}/accounts/load-template`);
    await post(`${G}/fiscal-years`, { year: 2027 });
    for (const [c, n, m] of [['gl-journal', 'قيد يومية', 'gl.journals'], ['gl-posting-batch', 'دفعة ترحيل', 'gl.journals'], ['gl-opening', 'الأرصدة الافتتاحية', 'gl.journals']]) {
      await post('/api/v1/approvals/config/document-types', { code: c, name: n, module: m });
      await post('/api/v1/approvals/config/workflows', { documentType: c, levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: fm.id }] }] });
    }
    expect(failed(await get(A, fm.token))).toEqual(['TEMPLATES', 'OPENING']);
    for (const r of (await get(`${G}/posting/templates`)).rows) await post(`${G}/posting/templates/${r.docType}/approve`, {}, fm.token);
    // الأرصدة الافتتاحية: خزينة 1000 / رأس مال 1000
    const set = (await post(`${G}/opening`, {}, acc.token)).body;
    let cur = (await t.http().put(`${G}/opening/${set.id}/lines`).set(bearer(acc.token)).send({ rev: set.rev, lines: [{ accountCode: '1211', debit: '1000', credit: '0', evidence: 'محضر جرد' }, { accountCode: '3111', debit: '0', credit: '1000' }] })).body;
    cur = (await post(`${G}/opening/${set.id}/submit`, { rev: cur.rev }, acc.token)).body;
    expect(failed(await get(A, fm.token))).toEqual(['OPENING', 'PENDING']);
    await post(`/api/v1/approvals/requests/${cur.approvalRequestId}/approve`, {}, fm.token);
    cur = await get(`${G}/opening/${set.id}`, acc.token);
    expect((await post(`${G}/opening/${set.id}/post`, { rev: cur.rev }, fm.token)).status).toBe(201);
    const s = await get(A, fm.token);
    expect([failed(s), s.ready]).toEqual([[], true]);
  });

  it('only the admin activates (with a reason and the gate snapshot); reports stop saying shadow; back to shadow with a reason', async () => {
    let s = await get(A, fm.token);
    expect((await post(`${A}/activate`, { rev: s.rev, reason: 'إقرار المدير المالي' }, fm.token)).body.message).toBe('مفتاح التفعيل لمدير النظام بس');
    expect((await post(`${A}/activate`, { rev: s.rev, reason: ' ' })).body.message).toBe('اكتب سبب / مرجع التفعيل');
    expect((await post(`${A}/activate`, { rev: s.rev + 5, reason: 'إقرار' })).status).toBe(409);
    const a = await post(`${A}/activate`, { rev: s.rev, reason: 'إقرار المدير المالي 2027/2' });
    expect([a.status, a.body.mode, a.body.modeLabel, a.body.changedBy]).toEqual([201, 'active', 'مفعّلة', 'مدير النظام']);
    const last = a.body.log[a.body.log.length - 1];
    expect([last.kind, last.reference, last.gates.length, last.gates.every((g: { ok: boolean }) => g.ok)]).toEqual(['activated', 'إقرار المدير المالي 2027/2', 10, true]);
    expect((await get(`${G}/reports/trial-balance`, acc.token)).shadow).toBe(false);
    expect((await get(`${G}/reports/statements?from=2027-01-01&to=2027-12-31`, acc.token)).shadow).toBe(false);
    expect((await post(`${A}/activate`, { rev: a.body.rev, reason: 'تاني' })).body.code).toBe('SAME');
    s = a.body;
    expect((await post(`${A}/deactivate`, { rev: s.rev, reason: '' })).body.message).toBe('اكتب سبب الرجوع لوضع الظل');
    const d = await post(`${A}/deactivate`, { rev: s.rev, reason: 'مراجعة فروق' });
    expect([d.status, d.body.mode, d.body.log.map((l: { kind: string }) => l.kind).slice(-2)]).toEqual([201, 'shadow', ['activated', 'deactivated']]);
    expect((await get(`${G}/reports/trial-balance`, acc.token)).shadow).toBe(true);
  });
});
