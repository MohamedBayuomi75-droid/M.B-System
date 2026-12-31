import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * سلف الأشخاص: السلفة بتتصرف من عهدة الموقع على حساب السلف وبتفضل مفتوحة، وقيد الاستحقاق بيسجّل أجر الأيام والمستحق كاملين
 * (من 2026-12-30 الخصم وقت الصرف بالمبلغ المختار، بدل ما الاستحقاق يقفلها كلها — advance-instalments). بيانات صناعية بس.
 */
describe('person advances in the ledger', () => {
  let t: TestApp;
  let admin: string;
  let acc: { id: string; token: string };
  let fm: { id: string; token: string };
  let k = 0;
  const G = '/api/v1/gl';
  const P = '/api/v1/gl/posting';
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `rec-key-${++k}`).send(body);
  const get = async (path: string, tok = admin) => (await t.http().get(path).set(bearer(tok))).body;
  const gen = (docType: string, dateFrom = '2027-01-01', dateTo = '2027-01-31') => post(`${P}/batches`, { docType, dateFrom, dateTo }, acc.token);
  const flow = async (batchId: string) => {
    let b = await get(`${P}/batches/${batchId}`);
    b = (await post(`${P}/batches/${batchId}/submit`, { rev: b.rev }, acc.token)).body;
    expect((await post(`/api/v1/approvals/requests/${b.approvalRequestId}/approve`, {}, fm.token)).status).toBe(200);
    b = await get(`${P}/batches/${batchId}`);
    return (await post(`${P}/batches/${batchId}/post`, { rev: b.rev }, fm.token)).body;
  };
  const recon = (asOf = '2027-01-31') => get(`${P}/reconciliation?asOf=${asOf}`, acc.token);
  const pick = (rows: { partyId: string }[], id: string) => rows.find((r) => r.partyId === id) as Record<string, string | boolean>;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
    expect((await sync(t, admin, { changes: [
      up('projects', 'p1', { name: 'مشروع الشروق', code: 'PRJ-001' }),
      up('workers', 'w1', { name: 'عامل', code: 'WRK-001', dailyWage: 1500, department: 'company' }),
      up('workerAttendance', 'a1', { workerId: 'w1', personId: 'w1', date: '2027-01-10', status: 'present', project: 'مشروع الشروق' }),
      up('expenses', 'adv1', { personKind: 'worker', personId: 'w1', date: '2027-01-09', project: 'مشروع الشروق', amount: 100 }),
      up('expenses', 'eq1', { personKind: 'equipment', personId: 'e1', date: '2027-01-09', amount: 40 }),
    ] })).status).toBe(200);
    acc = await newUser(t, admin, 'adv_acc', 'glAccountant');
    fm = await newUser(t, admin, 'adv_fm', 'financeManager');
    await post(`${G}/accounts/load-template`);
    await post(`${G}/cost-centers/sync-projects`);
    await post(`${G}/fiscal-years`, { year: 2027 });
    for (const [c, n] of [['gl-posting-batch', 'دفعة ترحيل'], ['gl-journal', 'قيد يومية']]) {
      await post('/api/v1/approvals/config/document-types', { code: c, name: n, module: 'gl.journals' });
      await post('/api/v1/approvals/config/workflows', { documentType: c, levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: fm.id }] }] });
    }
    for (const r of (await get(`${P}/templates`)).rows) expect((await post(`${P}/templates/${r.docType}/approve`, {}, fm.token)).status).toBe(201);
  });
  afterAll(async () => t?.close());

  const lines = async (docType: string) => {
    const g = await gen(docType);
    expect([g.status, g.body.journalCount]).toEqual([201, 1]);
    const j = await get(`${G}/journals/${g.body.journals[0].id}`);
    return { batch: g.body.id as string, lines: j.lines.map((l: { accountCode: string; debit: string; credit: string }) => [l.accountCode, l.debit, l.credit]) };
  };

  it('books the advance out of site cash and leaves it open; the wage is accrued in full and the balance is the net', async () => {
    const before = await recon();
    expect([pick(before.people.rows, 'w1').subledger, before.reconciled]).toEqual(['1400.00', true]);
    const a = await lines('expense-advance');
    expect(a.lines).toEqual([['1241', '100.00', '0.00'], ['1212', '0.00', '100.00']]);
    const l = await lines('labor-accrual');
    expect(l.lines).toEqual([['5121', '1500.00', '0.00'], ['2221', '0.00', '1500.00']]);
    for (const b of [a.batch, l.batch]) expect((await flow(b)).status).toBe('posted');
    const w = pick((await recon()).people.rows, 'w1');
    expect([w.subledger, w.ledger, w.unexplained]).toEqual(['1400.00', '1400.00', '0.00']);
  });
});
