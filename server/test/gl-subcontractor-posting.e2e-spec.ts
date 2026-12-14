import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * ترحيل مستخلص مقاول الباطن (وعكس الملغي) وأثره على تكلفة المشروع. بيانات اختبار وهمية بس.
 */
describe('posting and project cost: subcontractor certificates', () => {
  let t: TestApp;
  let admin: string;
  let acc: { id: string; token: string };
  let fm: { id: string; token: string };
  let approver: { id: string; token: string };
  let k = 0;
  const G = '/api/v1/gl';
  const P = '/api/v1/gl/posting';
  const S = '/api/v1/subcontractors';
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `cs-key-${++k}`).send(body);
  const get = async (path: string, tok = admin) => (await t.http().get(path).set(bearer(tok))).body;
  const gen = (docType: string, from = '2027-01-01', to = '2027-12-31') => post(`${P}/batches`, { docType, dateFrom: from, dateTo: to }, acc.token);
  const flow = async (batchId: string) => {
    let b = await get(`${P}/batches/${batchId}`);
    b = (await post(`${P}/batches/${batchId}/submit`, { rev: b.rev }, acc.token)).body;
    expect((await post(`/api/v1/approvals/requests/${b.approvalRequestId}/approve`, {}, fm.token)).status).toBe(200);
    b = await get(`${P}/batches/${batchId}`);
    return (await post(`${P}/batches/${batchId}/post`, { rev: b.rev }, fm.token)).body;
  };
  /** سطور المصدر المخزّنة بـ 6 خانات: الحساب | مدين | دائن | هل على مركز المشروع | الطرف */
  const stored = async (type: string, sourceId: string) => (await t.ds.query(
    `SELECT a.code, l.debit::text AS d, l.credit::text AS c, coalesce(cc.project_id, '') AS pr, coalesce(l.party_id, '') AS party
       FROM gl_journal_lines l JOIN gl_accounts a ON a.id = l.account_id JOIN gl_journals j ON j.id = l.journal_id LEFT JOIN cost_centers cc ON cc.id = l.cost_center_id
      WHERE j.source_type = $1 AND j.source_id = $2 AND j.status <> 'cancelled' ORDER BY a.code, l.debit DESC`, [type, sourceId]))
    .map((r: { code: string; d: string; c: string; pr: string; party: string }) => `${r.code}|${r.d}|${r.c}|${r.pr}|${r.party}`);
  const ids: Record<string, string> = {};

  const cost = async () => (await get('/api/v1/project-cost')).rows.find((r: { name: string }) => r.name === 'مشروع اختبار')?.new.costs ?? '0';

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [{ collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { id: 'p1', name: 'مشروع اختبار', code: 'PRJ-001' } }] })).status).toBe(200);
    acc = await newUser(t, admin, 'sp_acc', 'glAccountant');
    fm = await newUser(t, admin, 'sp_fm', 'financeManager');
    approver = await newUser(t, admin, 'sp_ap', 'custom', { pages: [] });
    await post(`${G}/accounts/load-template`);
    await post(`${G}/cost-centers/sync-projects`);
    await post(`${G}/fiscal-years`, { year: 2027 });
    const thisYear = new Date().getFullYear();
    if (thisYear !== 2027) await post(`${G}/fiscal-years`, { year: thisYear });
    for (const [c, n, who, module] of [['gl-posting-batch', 'دفعة ترحيل', fm.id, 'gl.journals'], ['gl-journal', 'قيد يومية', fm.id, 'gl.journals'], ['subcontractor-certificate', 'مستخلص مقاول باطن', approver.id, 'subcontractors.home']]) {
      expect((await post('/api/v1/approvals/config/document-types', { code: c, name: n, module })).status).toBe(201);
      expect((await post('/api/v1/approvals/config/workflows', { documentType: c, levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: who }] }] })).status).toBe(201);
    }
    const party = (await post(`${S}/parties`, { name: 'مقاول ترحيل' })).body.id;
    let c = (await post(`${S}/contracts`, { subcontractorId: party, projectId: 'p1', title: 'عقد', contractDate: '2027-01-01', retentionPct: '10', items: [{ description: 'فواصل', unit: 'م', qty: '50', price: '200' }] })).body;
    c = (await post(`${S}/contracts/${c.id}/status`, { rev: c.rev, status: 'ساري' })).body;
    ids.cert = (await post(`${S}/certificates`, { contractId: c.id, certDate: '2027-02-10', lines: [{ itemId: c.items[0].id, qty: '10' }], withholdingPct: '1', vatPct: '14' })).body.id;
    ids.party = party;
    const sent = (await post(`${S}/certificates/${ids.cert}/submit`)).body;
    expect((await post(`/api/v1/approvals/requests/${sent.approvalRequestId}/approve`, {}, approver.token)).status).toBe(200);
    for (const d of ['subcontractor-certificate', 'subcontractor-certificate-reversal']) expect((await post(`${P}/templates/${d}/approve`, { note: 'مراجعة' }, fm.token)).status).toBe(201);
  });
  afterAll(async () => t?.close());

  it('approved certificate: balanced journal on the project and works in project cost', async () => {
    const g = await gen('subcontractor-certificate');
    expect([g.status, g.body.journalCount]).toEqual([201, 1]);
    expect(await stored('subcontractor-certificate', ids.cert)).toEqual([
      '1247|280.000000|0.000000||',
      '2212|0.000000|2060.000000||',
      '2213|0.000000|200.000000||',
      '2232|0.000000|20.000000||',
      '5141|2000.000000|0.000000|p1|',
    ]);
    expect((await flow(g.body.id)).status).toBe('posted');
    expect(await cost()).toBe('2000');
  });

  it('payment and retention release: treasury credit, no project cost; cancelled payment reversed', async () => {
    for (const d of ['subcontractor-payment', 'subcontractor-payment-reversal']) expect((await post(`${P}/templates/${d}/approve`, { note: 'مراجعة' }, fm.token)).status).toBe(201);
    const pay = (await post(`${S}/payments`, { subcontractorId: ids.party, kind: 'pay', date: '2027-03-01', amount: '60', method: 'نقدي' })).body;
    const ret = (await post(`${S}/payments`, { subcontractorId: ids.party, kind: 'retention', date: '2027-03-02', amount: '50', method: 'نقدي' })).body;
    const g = await gen('subcontractor-payment');
    expect([g.status, g.body.journalCount]).toEqual([201, 2]);
    expect(await stored('subcontractor-payment', pay.id)).toEqual(['1211|0.000000|60.000000||', '2212|60.000000|0.000000||']);
    expect(await stored('subcontractor-payment', ret.id)).toEqual(['1211|0.000000|50.000000||', '2213|50.000000|0.000000||']);
    expect((await flow(g.body.id)).status).toBe('posted');
    expect(await cost()).toBe('2000');
    for (const x of [pay, ret]) expect((await post(`${S}/payments/${x.id}/cancel`, { rev: x.rev, reason: 'تصحيح' })).body.status).toBe('ملغاة');
    const rev = await gen('subcontractor-payment-reversal', '2020-01-01', '2099-12-31');
    expect([rev.status, rev.body.journalCount]).toEqual([201, 2]);
    expect(await stored('subcontractor-payment-reversal', pay.id)).toEqual(['1211|60.000000|0.000000||', '2212|0.000000|60.000000||']);
  });

  it('cancelled after posting: reversed by a new journal and removed from project cost', async () => {
    const { rev } = await get(`${S}/certificates/${ids.cert}`);
    expect((await post(`${S}/certificates/${ids.cert}/cancel`, { rev, reason: 'تصحيح' })).body.status).toBe('ملغي');
    const g = await gen('subcontractor-certificate-reversal', '2020-01-01', '2099-12-31');
    expect([g.status, g.body.journalCount]).toEqual([201, 1]);
    expect((await stored('subcontractor-certificate-reversal', ids.cert)).find((l: string) => l.startsWith('5141'))).toBe('5141|0.000000|2000.000000|p1|');
    expect(await cost()).toBe('0');
  });
});
