import { adminToken, bearer, createTestApp, newUser, TestApp } from './app';

/** اقتراح ق.م على فاتورة المورد من النسبة المعتمدة (بيانات اختبار وهمية). */
describe('supplier invoice VAT suggestion from approved rates', () => {
  let t: TestApp; let admin: string; let approver: { id: string; token: string };
  const TX = '/api/v1/finance/taxes';
  const sug = (tok: string, q: string) => t.http().get(`/api/v1/supplier-invoices/tax-suggestion?${q}`).set(bearer(tok));

  beforeAll(async () => {
    t = await createTestApp(); admin = await adminToken(t);
    approver = await newUser(t, admin, 'inv_tax_approver', 'viewer');
    await t.http().put(`/api/users/${approver.id}/doc-actions`).set(bearer(admin)).send({ approve: true }).expect(200);
    approver.token = (await t.http().post('/api/auth/login').set('x-forwarded-for', '10.9.9.7').send({ username: 'inv_tax_approver', password: 'Data#User#2026' })).body.accessToken;
  });
  afterAll(async () => t?.close());

  it('null without an approved rate, then 14% on the net after discount once approved', async () => {
    expect((await sug(admin, 'date=2026-03-01&baseValue=1000&discountRate=10').expect(200)).body).toEqual({ vat: null, withheld: null });
    await t.http().post(`${TX}/codes`).set(bearer(admin)).send({ code: 'VAT-STD', name: 'ق.م', category: 'VAT' }).expect(201);
    const d = (await t.http().post(`${TX}/codes/VAT-STD/versions`).set(bearer(admin)).send({ method: 'PERCENT', rate: '14', base: 'NET_OF_DISCOUNT', appliesTo: ['supplier-invoice'], bearer: 'COUNTERPARTY',
      collector: 'COUNTERPARTY_CHARGES', effectiveFrom: '2016-09-03', legalRef: 'مرجع اختباري', changeReason: 'اختبار' }).expect(201)).body;
    await t.http().post(`${TX}/versions/${d.id}/submit`).set(bearer(admin)).expect(200);
    await t.http().post(`${TX}/versions/${d.id}/approve`).set(bearer(approver.token)).send({ note: 'ok' }).expect(200);
    const r = (await sug(admin, 'date=2026-03-01&baseValue=1000&discountRate=10').expect(200)).body;
    expect(r.vat).toMatchObject({ code: 'VAT-STD', amount: '126.000000' });
    expect((await sug(admin, 'date=2026-03-01&baseValue=1000').expect(200)).body.vat.amount).toBe('140.000000');
    expect((await sug(admin, 'date=2010-01-01&baseValue=1000').expect(200)).body).toEqual({ vat: null, withheld: null });
    // الخصم تحت الحساب حسب النوع: خدمات 3% بحد أدنى 300، وتوريدات من غير نسبة معتمدة = null
    await t.http().post(`${TX}/codes`).set(bearer(admin)).send({ code: 'WHT-SERV', name: 'خصم خدمات', category: 'WHT' }).expect(201);
    const w = (await t.http().post(`${TX}/codes/WHT-SERV/versions`).set(bearer(admin)).send({ method: 'PERCENT', rate: '3', base: 'NET_OF_DISCOUNT', minBase: '300', appliesTo: ['supplier-invoice'], bearer: 'COUNTERPARTY',
      collector: 'COMPANY_WITHHOLDS', effectiveFrom: '2019-01-01', legalRef: 'مرجع اختباري', changeReason: 'اختبار' }).expect(201)).body;
    await t.http().post(`${TX}/versions/${w.id}/submit`).set(bearer(admin)).expect(200);
    await t.http().post(`${TX}/versions/${w.id}/approve`).set(bearer(approver.token)).send({ note: 'ok' }).expect(200);
    expect((await sug(admin, 'date=2026-03-01&baseValue=1000&kind=service').expect(200)).body.withheld).toMatchObject({ code: 'WHT-SERV', amount: '30.000000' });
    expect((await sug(admin, 'date=2026-03-01&baseValue=1000&kind=goods').expect(200)).body.withheld).toBeNull();
    expect((await sug(admin, 'date=2026-03-01&baseValue=200&kind=service').expect(200)).body.withheld).toBeNull(); // أقل من الحد الأدنى 300
  });

  it('bad input is 400 and a user without invoice access is 403 first', async () => {
    expect((await sug(admin, 'date=bad&baseValue=1000')).status).toBe(400);
    expect((await sug(admin, 'date=2026-03-01&baseValue=1e9')).status).toBe(400);
    const none = await newUser(t, admin, 'inv_tax_none', 'custom', { pages: [] });
    expect((await sug(none.token, 'date=bad&baseValue=x')).status).toBe(403);
  });
});
