import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** مستخلصات العملاء × محرك الضرائب: ق.م بتيجي من النسبة المعتمدة، واليدوي يفضل «غير معتمد» (بيانات اختبار وهمية). */
describe('client certificates use approved tax rates', () => {
  let t: TestApp; let admin: string; let approver: { id: string; token: string };
  let k = 0;
  const idem = () => ({ 'idempotency-key': `cert-tax-${Date.now()}-${++k}` });
  const TX = '/api/v1/finance/taxes';
  const C = '/api/v1/client-certificates';
  const post = (tok: string, p: string, b: object = {}) => t.http().post(p).set(bearer(tok)).set(idem()).send(b);
  const version = (o: Record<string, unknown>) => ({ method: 'PERCENT', rate: '14', base: 'NET_OF_DISCOUNT', appliesTo: ['client-certificate'], bearer: 'COUNTERPARTY', collector: 'COUNTERPARTY_CHARGES',
    effectiveFrom: '2025-07-18', legalRef: 'مرجع اختباري', changeReason: 'اختبار', ...o });
  const approved = async (code: string, name: string, body: Record<string, unknown>, category = 'VAT') => {
    await t.http().post(`${TX}/codes`).set(bearer(admin)).send({ code, name, category }).expect(201);
    const d = (await t.http().post(`${TX}/codes/${code}/versions`).set(bearer(admin)).send(body).expect(201)).body;
    await t.http().post(`${TX}/versions/${d.id}/submit`).set(bearer(admin)).expect(200);
    await t.http().post(`${TX}/versions/${d.id}/approve`).set(bearer(approver.token)).send({ note: 'ok' }).expect(200);
  };
  const contract = async (startDate?: string) => (await post(admin, '/api/v1/client-contracts', { customerId: 'cu1', projectId: 'p1', title: 'عقد ضرائب', originalValue: '1000000', retentionPct: '10', ...(startDate ? { startDate } : {}) }).expect(201)).body.id as string;
  const cert = (contractId: string, o: Record<string, unknown> = {}) => post(admin, C, { contractId, certDate: '2026-03-01', currentWorks: '100000', ...o });

  beforeAll(async () => {
    t = await createTestApp(); admin = await adminToken(t);
    approver = await newUser(t, admin, 'cert_tax_approver', 'viewer');
    await t.http().put(`/api/users/${approver.id}/doc-actions`).set(bearer(admin)).send({ approve: true }).expect(200);
    approver.token = (await t.http().post('/api/auth/login').set('x-forwarded-for', '10.9.9.8').send({ username: 'cert_tax_approver', password: 'Data#User#2026' })).body.accessToken;
    expect((await sync(t, admin, { changes: [
      { collection: 'clients.customers', id: 'cu1', op: 'upsert', baseRev: 0, set: { id: 'cu1', name: 'عميل اختبار' } },
      { collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { id: 'p1', name: 'مشروع 1' } },
    ] })).status).toBe(200);
    await post(admin, '/api/v1/approvals/config/document-types', { code: 'client-certificate', name: 'مستخلص عميل', module: 'clients.invoices' }).expect(201);
  });
  afterAll(async () => t?.close());

  it('without approved rates the VAT stays manual (zero by default), as before', async () => {
    const c = await contract('2026-01-10');
    const r = await cert(c).expect(201);
    expect(r.body).toMatchObject({ vatPct: '0.000000', vatAmount: '0.000000', taxUnapproved: false });
  });

  it('new contract: VAT defaults to the approved 14%, not flagged unapproved; manual different rate is flagged', async () => {
    await approved('VAT-CONSTR-NEW', 'ق.م مقاولات جديدة', version({ conditions: { contractDateFrom: '2025-07-18' } }));
    await approved('VAT-CONSTR-TRANS', 'ق.م مقاولات قديمة', version({ baseRatio: '36', base: 'CONTRACT_VALUE', conditions: { contractDateTo: '2025-07-17' } }));
    const fresh = await contract('2026-01-10');
    const prev = (await t.http().get(`${C}/preview/${fresh}?date=2026-03-01`).set(bearer(admin)).expect(200)).body;
    expect(prev).toMatchObject({ engineVatCode: 'VAT-CONSTR-NEW', engineVatPct: '14.000000' });
    const r = await cert(fresh).expect(201);
    expect(r.body).toMatchObject({ vatPct: '14.000000', vatAmount: '14000.000000', taxUnapproved: false });
    const manual = await cert(fresh, { vatPct: '10' }).expect(201);
    expect(manual.body).toMatchObject({ vatPct: '10.000000', taxUnapproved: true });
  });

  it('withholding is only a suggestion: engine pct is shown, applying it is not flagged, a different manual rate is, omitting it stays zero', async () => {
    await t.http().post(`${TX}/codes`).set(bearer(admin)).send({ code: 'WHT-CONTR-RECV', name: 'خصم عميل', category: 'WHT' }).expect(201);
    const d = (await t.http().post(`${TX}/codes/WHT-CONTR-RECV/versions`).set(bearer(admin)).send(version({ rate: '1', effectiveFrom: '2019-01-01', bearer: 'COMPANY' })).expect(201)).body;
    await t.http().post(`${TX}/versions/${d.id}/submit`).set(bearer(admin)).expect(200);
    await t.http().post(`${TX}/versions/${d.id}/approve`).set(bearer(approver.token)).send({ note: 'ok' }).expect(200);
    const c = await contract('2026-01-10');
    expect((await t.http().get(`${C}/preview/${c}?date=2026-03-01`).set(bearer(admin)).expect(200)).body).toMatchObject({ engineWhtCode: 'WHT-CONTR-RECV', engineWhtPct: '1.000000' });
    expect((await cert(c).expect(201)).body).toMatchObject({ withholdingPct: '0.000000', withholdingAmount: '0.000000' });
    expect((await cert(c, { withholdingPct: '1' }).expect(201)).body).toMatchObject({ withholdingAmount: '1000.000000', taxUnapproved: false });
    expect((await cert(c, { withholdingPct: '2', vatPct: '14' }).expect(201)).body.taxUnapproved).toBe(true);
  });
  it('old contract: 14% on 36% = 5.04% effective; explicit zero stays zero; unknown contract date stays manual', async () => {
    const old = await contract('2025-01-10');
    const r = await cert(old).expect(201);
    expect(r.body).toMatchObject({ vatPct: '5.040000', vatAmount: '5040.000000', taxUnapproved: false });
    expect((await cert(old, { vatPct: '0' }).expect(201)).body).toMatchObject({ vatPct: '0.000000', taxUnapproved: false });
    const noDate = await contract();
    expect((await cert(noDate).expect(201)).body).toMatchObject({ vatPct: '0.000000', taxUnapproved: false });
  });

  it('any approved slice can be picked by name: 0% exempt and another withholding rate are offered and not flagged', async () => {
    await approved('T-EXEMPT', 'مقاولات معفاة', version({ rate: '0', effectiveFrom: '2019-01-01' }));
    await approved('T-WHT-3', 'خصم اختباري', version({ rate: '3', effectiveFrom: '2019-01-01' }), 'WHT');
    const c = await contract('2026-01-10');
    const p = (await t.http().get(`${C}/preview/${c}?date=2026-03-01`).set(bearer(admin)).expect(200)).body;
    expect(p.vatOptions).toContainEqual({ code: 'T-EXEMPT', name: 'مقاولات معفاة', pct: '0.000000' });
    expect(p.whtOptions).toContainEqual({ code: 'T-WHT-3', name: 'خصم اختباري', pct: '3.000000' });
    expect(p).toMatchObject({ engineVatCode: 'VAT-CONSTR-NEW', engineVatPct: '14.000000' }); // المقترح التلقائي زي ما هو
    expect((await cert(c, { vatPct: '0', withholdingPct: '3' }).expect(201)).body).toMatchObject({ vatAmount: '0.000000', withholdingAmount: '3000.000000', taxUnapproved: false });
    expect((await cert(c, { vatPct: '0', withholdingPct: '4' }).expect(201)).body.taxUnapproved).toBe(true);
  });
});
