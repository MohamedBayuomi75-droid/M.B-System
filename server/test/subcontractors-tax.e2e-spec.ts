import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** مستخلص مقاول الباطن × محرك الضرائب (بيانات اختبار وهمية). */
describe('subcontractor certificates use approved tax rates', () => {
  let t: TestApp; let admin: string; let approver: { id: string; token: string }; let acct: { id: string; token: string };
  let k = 0; let party: string;
  const idem = () => ({ 'idempotency-key': `sub-tax-${Date.now()}-${++k}` });
  const B = '/api/v1/subcontractors'; const TX = '/api/v1/finance/taxes';
  const post = (tok: string, p: string, b: object = {}) => t.http().post(p).set(bearer(tok)).set(idem()).send(b);
  const approved = async (code: string, category: string, body: Record<string, unknown>) => {
    await t.http().post(`${TX}/codes`).set(bearer(admin)).send({ code, name: code, category }).expect(201);
    const d = (await t.http().post(`${TX}/codes/${code}/versions`).set(bearer(admin)).send({ method: 'PERCENT', rate: '14', base: 'NET_OF_DISCOUNT', appliesTo: ['subcontractor-certificate'], bearer: 'COUNTERPARTY',
      collector: 'COUNTERPARTY_CHARGES', effectiveFrom: '2025-07-18', legalRef: 'مرجع اختباري', changeReason: 'اختبار', ...body }).expect(201)).body;
    await t.http().post(`${TX}/versions/${d.id}/submit`).set(bearer(admin)).expect(200);
    await t.http().post(`${TX}/versions/${d.id}/approve`).set(bearer(approver.token)).send({ note: 'ok' }).expect(200);
  };
  const contract = async (contractDate: string) => {
    const c = (await post(admin, `${B}/contracts`, { subcontractorId: party, projectId: 'p1', title: 'عقد', contractDate, retentionPct: '10', items: [{ description: 'فواصل', unit: 'م3', qty: '50', price: '2000' }] }).expect(201)).body;
    return (await post(admin, `${B}/contracts/${c.id}/status`, { rev: c.rev, status: 'ساري' }).expect(200)).body;
  };
  const mk = (c: { id: string; items: { id: string }[] }, o: object = {}) => post(acct.token, `${B}/certificates`, { contractId: c.id, certDate: '2026-03-01', lines: [{ itemId: c.items[0].id, qty: '50' }], ...o });

  beforeAll(async () => {
    t = await createTestApp(); admin = await adminToken(t);
    approver = await newUser(t, admin, 'sub_tax_approver', 'viewer');
    await t.http().put(`/api/users/${approver.id}/doc-actions`).set(bearer(admin)).send({ approve: true }).expect(200);
    approver.token = (await t.http().post('/api/auth/login').set('x-forwarded-for', '10.9.9.6').send({ username: 'sub_tax_approver', password: 'Data#User#2026' })).body.accessToken;
    acct = await newUser(t, admin, 'sub_tax_acct', 'custom', { pages: [{ page: 'subcontractors.home', view: true, add: true, edit: true, delete: false }] });
    expect((await sync(t, admin, { changes: [{ collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { id: 'p1', name: 'مشروع 1' } }] })).status).toBe(200);
    party = (await post(admin, `${B}/parties`, { name: 'مقاول ضرائب', specialty: 'فواصل' }).expect(201)).body.id;
  });
  afterAll(async () => t?.close());

  it('without approved rates VAT stays manual: omitted = 0, manual = unapproved', async () => {
    const c = await contract('2026-01-10');
    expect((await mk(c).expect(201)).body).toMatchObject({ vatPct: '0.000000', taxUnapproved: false });
    expect((await mk(await contract('2026-01-10'), { vatPct: '14' }).expect(201)).body).toMatchObject({ vatPct: '14.000000', taxUnapproved: true });
  });

  it('new contract takes 14% from the engine; old contract 5.04%; withholding suggested but manual stays unapproved when different', async () => {
    await approved('VAT-CONSTR-NEW', 'VAT', { conditions: { contractDateFrom: '2025-07-18' } });
    await approved('VAT-CONSTR-TRANS', 'VAT', { baseRatio: '36', base: 'CONTRACT_VALUE', conditions: { contractDateTo: '2025-07-17' } });
    await approved('WHT-CONTR', 'WHT', { rate: '1', effectiveFrom: '2019-01-01', bearer: 'COMPANY' });
    const fresh = await contract('2026-01-10');
    expect((await t.http().get(`${B}/contracts/${fresh.id}/tax-suggestion?date=2026-03-01`).set(bearer(acct.token)).expect(200)).body).toMatchObject({ vatPct: '14.000000', vatCode: 'VAT-CONSTR-NEW', whtPct: '1.000000', whtCode: 'WHT-CONTR' });
    const r = (await mk(fresh, { withholdingPct: '1' }).expect(201)).body;
    expect(r).toMatchObject({ vatPct: '14.000000', vatAmount: '14000.000000', withholdingAmount: '1000.000000', taxUnapproved: false });
    expect((await mk(await contract('2026-01-10'), { withholdingPct: '3' }).expect(201)).body.taxUnapproved).toBe(true);
    const old = await contract('2025-01-10');
    expect((await mk(old).expect(201)).body).toMatchObject({ vatPct: '5.040000', vatAmount: '5040.000000', taxUnapproved: false });
  });

  it('suggestion: bad date is 400; a user without access is 403 first', async () => {
    const c = await contract('2026-01-10');
    expect((await t.http().get(`${B}/contracts/${c.id}/tax-suggestion?date=bad`).set(bearer(acct.token))).status).toBe(400);
    const none = await newUser(t, admin, 'sub_tax_none', 'custom', { pages: [] });
    expect((await t.http().get(`${B}/contracts/${c.id}/tax-suggestion?date=bad`).set(bearer(none.token))).status).toBe(403);
  });
});
