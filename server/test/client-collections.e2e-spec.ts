import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** 13م.6د — تحصيلات العملاء (بيانات اختبار وهمية بالكامل). */
describe('13م.6د client collections', () => {
  let t: TestApp;
  let admin: string;
  const u: Record<string, { id: string; token: string }> = {};
  let k = 0;
  const idem = () => ({ 'idempotency-key': `col-test-${Date.now()}-${++k}` });
  const api = (tok: string) => ({
    post: (p: string, b: object = {}) => t.http().post(p).set(bearer(tok)).set(idem()).send(b),
    get: (p: string) => t.http().get(p).set(bearer(tok)),
  });
  const R = '/api/v1/client-collections';
  const certPerm = { page: 'clients.invoices', view: true, add: true, edit: true, delete: false };
  const perm = (add: boolean, edit: boolean) => ({ pages: [{ page: 'clients.collections', view: true, add, edit, delete: false }, certPerm] });
  let contract: string;

  /** مستخلص معتمد بصافي 90000 (100000 − 10% احتجاز) */
  const approvedCert = async (works = '100000') => {
    const c = (await api(u.acct.token).post('/api/v1/client-certificates', { contractId: contract, certDate: '2026-03-01', currentWorks: works })).body;
    const s = (await api(u.acct.token).post(`/api/v1/client-certificates/${c.id}/submit`)).body;
    await api(u.approver.token).post(`/api/v1/approvals/requests/${s.approvalRequestId}/approve`).expect(200);
    return (await api(admin).get(`/api/v1/client-certificates/${c.id}`)).body;
  };
  const col = (tok: string, o: Record<string, unknown> = {}) => api(tok).post(R, { customerId: 'cu1', collectionDate: '2026-03-10', amount: '1000', method: 'تحويل بنكي', ...o });

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    u.acct = await newUser(t, admin, 'co_acct', 'custom', perm(true, true));
    u.approver = await newUser(t, admin, 'co_approver', 'custom', { pages: [] });
    u.reader = await newUser(t, admin, 'co_reader', 'custom', { pages: [{ page: 'clients.collections', view: true, add: false, edit: false, delete: false }] });
    u.scoped = await newUser(t, admin, 'co_scoped', 'custom', { ...perm(true, true), projectScope: ['p2'] });
    u.none = await newUser(t, admin, 'co_none', 'custom', { pages: [] });
    expect((await sync(t, admin, { changes: [
      { collection: 'clients.customers', id: 'cu1', op: 'upsert', baseRev: 0, set: { id: 'cu1', name: 'عميل اختبار' } },
      { collection: 'clients.customers', id: 'cu2', op: 'upsert', baseRev: 0, set: { id: 'cu2', name: 'عميل تاني' } },
      { collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { id: 'p1', name: 'مشروع 1' } },
      { collection: 'projects', id: 'p2', op: 'upsert', baseRev: 0, set: { id: 'p2', name: 'مشروع 2' } },
    ] })).status).toBe(200);
    await api(admin).post('/api/v1/approvals/config/document-types', { code: 'client-certificate', name: 'مستخلص', module: 'clients.invoices' }).expect(201);
    await api(admin).post('/api/v1/approvals/config/workflows', { documentType: 'client-certificate', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: u.approver.id }] }] }).expect(201);
    contract = (await api(admin).post('/api/v1/client-contracts', { customerId: 'cu1', projectId: 'p1', title: 'عقد', originalValue: '1000000', retentionPct: '10' })).body.id;
  });
  afterAll(async () => t?.close());

  it('free collection: CR numbering gap-free under concurrency, Money 6 decimals, event posted', async () => {
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => col(u.acct.token, { amount: '10.123456', projectId: 'p1' })));
    rs.forEach((r) => expect(r.status).toBe(201));
    expect(rs.map((r) => Number(r.body.code.split('-')[2])).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
    expect(rs[0].body).toMatchObject({ amount: '10.123456', status: 'مسجّل', certificateId: null });
    expect(rs[0].body.code).toMatch(/^CR-\d{4}-\d{5}$/);
    const ev = await t.ds.query(`SELECT event_type FROM integration_events WHERE aggregate_type = 'client-collection' AND aggregate_id = $1`, [rs[0].body.id]);
    expect(ev.map((e: { event_type: string }) => e.event_type)).toEqual(['client-collection.posted']);
  });

  it('validation: unknown customer, bad money/method, zero amount, idempotency replay', async () => {
    expect((await col(u.acct.token, { customerId: 'nope' })).body.code).toBe('UNKNOWN_CUSTOMER');
    expect((await col(u.acct.token, { projectId: 'nope' })).body.code).toBe('UNKNOWN_PROJECT');
    expect((await col(u.acct.token, { amount: 100.5 })).status).toBe(400);
    expect((await col(u.acct.token, { amount: '1.1234567' })).status).toBe(400);
    expect((await col(u.acct.token, { method: 'بيتكوين' })).status).toBe(400);
    expect((await col(u.acct.token, { amount: '0' })).body.code).toBe('BAD_AMOUNT');
    expect((await col(u.acct.token, { amount: '-5' })).status).toBe(400);
    const h = { 'idempotency-key': 'col-replay-12345678' };
    const b = { customerId: 'cu1', collectionDate: '2026-03-10', amount: '7', method: 'نقدي' };
    const r1 = await t.http().post(R).set(bearer(u.acct.token)).set(h).send(b);
    const r2 = await t.http().post(R).set(bearer(u.acct.token)).set(h).send(b);
    expect(r2.body.id).toBe(r1.body.id);
    expect((await t.http().post(R).set(bearer(u.acct.token)).send(b)).status).toBe(400);
  });

  it('collection against a certificate: remaining, status progression, over-collection refused, cancel restores', async () => {
    const cert = await approvedCert();
    expect(cert).toMatchObject({ status: 'معتمد', payable: '90000.000000', collected: '0.000000' });
    expect((await col(u.acct.token, { certificateId: cert.id, customerId: 'cu2' })).body.code).toBe('CUSTOMER_MISMATCH');
    const c1 = await col(u.acct.token, { certificateId: cert.id, amount: '30000.25' });
    expect(c1.status).toBe(201);
    expect(c1.body.projectId).toBe('p1');
    let g = (await api(admin).get(`/api/v1/client-certificates/${cert.id}`)).body;
    expect(g).toMatchObject({ status: 'محصّل جزئياً', collected: '30000.250000' });
    expect((await col(u.acct.token, { certificateId: cert.id, amount: '60000' })).body.code).toBe('OVER_COLLECTION');
    // تزامن: تحصيلين كل واحد يتسع لوحده بس مش الاتنين (المتبقي 59999.75)
    const race = await Promise.all([col(u.acct.token, { certificateId: cert.id, amount: '40000' }), col(u.acct.token, { certificateId: cert.id, amount: '40000' })]);
    expect(race.map((r) => r.status).sort()).toEqual([201, 422]);
    g = (await api(admin).get(`/api/v1/client-certificates/${cert.id}`)).body;
    expect(g.collected).toBe('70000.250000');
    const last = await col(u.acct.token, { certificateId: cert.id, amount: '19999.75' });
    expect(last.status).toBe(201);
    g = (await api(admin).get(`/api/v1/client-certificates/${cert.id}`)).body;
    expect(g).toMatchObject({ status: 'محصّل', collected: '90000.000000' });
    // مستخلص محصّل بالكامل مايقبلش تحصيل
    expect((await col(u.acct.token, { certificateId: cert.id, amount: '1' })).body.code).toBe('CERT_NOT_OPEN');
    // مستخلص عليه تحصيل مايتلغيش
    expect((await api(u.acct.token).post(`/api/v1/client-certificates/${cert.id}/cancel`, { rev: g.rev, reason: 'تجربة' })).body.code).toBe('COLLECTED');
    // إلغاء تحصيل بسبب بيرجّع المتبقي
    expect((await api(u.acct.token).post(`${R}/${last.body.id}/cancel`, {})).body.code).toBe('REASON_REQUIRED');
    const cn = await api(u.acct.token).post(`${R}/${last.body.id}/cancel`, { reason: 'شيك مرتد' });
    expect(cn.body).toMatchObject({ status: 'ملغي', cancelReason: 'شيك مرتد' });
    g = (await api(admin).get(`/api/v1/client-certificates/${cert.id}`)).body;
    expect(g).toMatchObject({ status: 'محصّل جزئياً', collected: '70000.250000' });
    expect((await api(u.acct.token).post(`${R}/${last.body.id}/cancel`, { reason: 'تاني' })).body.code).toBe('ALREADY_CANCELLED');
    const num = await t.ds.query(`SELECT status FROM document_numbers WHERE document_id = $1`, [last.body.id]);
    expect(num[0].status).toBe('cancelled');
    const ev = await t.ds.query(`SELECT event_type FROM integration_events WHERE aggregate_type = 'client-collection' AND aggregate_id = $1`, [last.body.id]);
    expect(ev.map((e: { event_type: string }) => e.event_type).sort()).toEqual(['client-collection.cancelled', 'client-collection.posted']);
    // الإجمالي في القايمة يستثني الملغي
    const l = (await api(u.reader.token).get(`${R}?certificateId=${cert.id}`)).body;
    expect(l.totalCollected).toBe('70000.250000');
  });

  it('403 before 400, no edit endpoint, project scope isolation', async () => {
    const bad = { customerId: 5 };
    expect((await api(u.none.token).post(R, bad)).status).toBe(403);
    expect((await api(u.reader.token).post(R, bad)).status).toBe(403);
    expect((await api(u.none.token).get(R)).status).toBe(403);
    expect((await api(u.reader.token).get(R)).status).toBe(200);
    expect((await api(u.reader.token).post(`${R}/00000000-0000-4000-8000-000000000000/cancel`, {})).status).toBe(403);
    expect((await t.http().patch(`${R}/00000000-0000-4000-8000-000000000000`).set(bearer(admin)).send({ amount: '1' })).status).toBe(404);
    const cert = await approvedCert('5000');
    expect((await col(u.scoped.token, { certificateId: cert.id })).status).toBe(404); // مشروع p1 خارج نطاقه
    expect((await col(u.scoped.token, { projectId: 'p1' })).status).toBe(403);
    expect((await col(u.scoped.token, { projectId: 'p2' })).status).toBe(201);
    const opts = (await api(u.scoped.token).get(`${R}/options`)).body;
    expect(opts.certificates.length).toBe(0);
    expect((await api(u.scoped.token).get(R)).body.items.every((x: { projectId: string }) => x.projectId === 'p2')).toBe(true);
  });
});
