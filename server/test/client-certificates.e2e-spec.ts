import { adminToken, bearer, createTestApp, newUser, onOneConnection, sync, TestApp } from './app';
import { AutoPostingService } from '../src/gl/auto-posting.service';

/** 13م.6ج — مستخلصات العملاء F-03 (بيانات اختبار وهمية بالكامل). */
describe('13م.6ج client certificates (F-03)', () => {
  let t: TestApp;
  let admin: string;
  const u: Record<string, { id: string; token: string }> = {};
  let k = 0;
  const idem = () => ({ 'idempotency-key': `cert-test-${Date.now()}-${++k}` });
  const api = (tok: string) => ({
    post: (p: string, b: object = {}) => t.http().post(p).set(bearer(tok)).set(idem()).send(b),
    patch: (p: string, b: object) => t.http().patch(p).set(bearer(tok)).send(b),
    get: (p: string) => t.http().get(p).set(bearer(tok)),
  });
  const C = '/api/v1/client-certificates';
  const perm = (add: boolean, edit: boolean) => ({ pages: [{ page: 'clients.invoices', view: true, add, edit, delete: false }] });
  let contract: string;

  const mkContract = async (projectId = 'p1') => (await api(admin).post('/api/v1/client-contracts', { customerId: 'cu1', projectId, title: 'عقد مستخلصات', originalValue: '1000000', retentionPct: '10' })).body.id as string;
  const mk = (tok: string, o: Record<string, unknown> = {}) => api(tok).post(C, { contractId: contract, certDate: '2026-03-01', currentWorks: '100000', ...o });
  const approve = async (cert: { approvalRequestId: string }) => api(u.approver.token).post(`/api/v1/approvals/requests/${cert.approvalRequestId}/approve`).expect(200);

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    u.acct = await newUser(t, admin, 'ce_acct', 'custom', perm(true, true));
    u.approver = await newUser(t, admin, 'ce_approver', 'custom', perm(false, false));
    u.reader = await newUser(t, admin, 'ce_reader', 'custom', { pages: [{ page: 'clients.invoices', view: true, add: false, edit: false, delete: false }] });
    u.scoped = await newUser(t, admin, 'ce_scoped', 'custom', { ...perm(true, true), projectScope: ['p2'] });
    u.none = await newUser(t, admin, 'ce_none', 'custom', { pages: [] });
    expect((await sync(t, admin, { changes: [
      { collection: 'clients.customers', id: 'cu1', op: 'upsert', baseRev: 0, set: { id: 'cu1', name: 'عميل اختبار' } },
      { collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { id: 'p1', name: 'مشروع 1' } },
      { collection: 'projects', id: 'p2', op: 'upsert', baseRev: 0, set: { id: 'p2', name: 'مشروع 2' } },
    ] })).status).toBe(200);
    await api(admin).post('/api/v1/approvals/config/document-types', { code: 'client-certificate', name: 'مستخلص عميل', module: 'clients.invoices' }).expect(201);
    contract = await mkContract();
  });
  afterAll(async () => t?.close());

  it('F-03: first certificate numbers (6 decimals), tax flag, unapproved until reviewed', async () => {
    const r = await mk(u.acct.token, { currentWorks: '100000.10', extras: '0.20', excluded: '0.05', deductions: '1000', advanceDeduct: '2000', withholdingPct: '3', vatPct: '14' });
    expect(r.status).toBe(201);
    // gross = 100000.25 ; retention 10% = 10000.025 ; wht 3% = 3000.0075
    // net = 100000.25 - 10000.025 - 3000.0075 - 2000 - 1000 = 84000.2175 ; vat = 14% × 100000.25 = 14000.035
    expect(r.body).toMatchObject({ status: 'مسودة', cumulativeGross: '100000.250000', retentionAmount: '10000.025000', withholdingAmount: '3000.007500', cumulativeNet: '84000.217500',
      periodDue: '84000.217500', vatAmount: '14000.035000', payable: '98000.252500', taxUnapproved: true, certNo: 1, prevCumulativeGross: '0.000000' });
    expect(r.body.code).toMatch(/^CC-\d{4}-\d{5}$/);
    const plain = await mk(u.acct.token, { currentWorks: '10' });
    expect(plain.body.taxUnapproved).toBe(false);
  });

  it('labor office and insurance deductions reduce the net separately from other deductions', async () => {
    const c = await mkContract();
    const r = await mk(u.acct.token, { contractId: c, currentWorks: '40000', retentionPct: '0', deductions: '100', laborOfficeDeduction: '400', insuranceDeduction: '800' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ deductions: '100.000000', laborOfficeDeduction: '400.000000', insuranceDeduction: '800.000000', cumulativeNet: '38700.000000', payable: '38700.000000' });
    expect((await mk(u.acct.token, { contractId: c, currentWorks: '10', laborOfficeDeduction: '-1' })).status).toBe(400);
  });

  it('numbers are gap-free under concurrency', async () => {
    const c = await mkContract();
    const rs = await Promise.all([1, 2, 3, 4].map(() => api(u.acct.token).post(C, { contractId: c, certDate: '2026-03-01', currentWorks: '1' })));
    rs.forEach((r) => expect(r.status).toBe(201));
    expect(rs.map((r) => r.body.certNo).sort()).toEqual([1, 2, 3, 4]);
    const codes = (await t.ds.query(`SELECT code FROM client_certificates ORDER BY code`)).map((x: { code: string }) => Number(x.code.split('-')[2]));
    expect(codes).toEqual(codes.map((_: number, i: number) => i + 1));
  });

  it('validation: float money, bad pct, unknown contract, idempotency', async () => {
    expect((await mk(u.acct.token, { currentWorks: 100.5 })).status).toBe(400);
    expect((await mk(u.acct.token, { currentWorks: '1.1234567' })).status).toBe(400);
    expect((await mk(u.acct.token, { vatPct: '101' })).status).toBe(400);
    expect((await mk(u.acct.token, { contractId: '00000000-0000-4000-8000-000000000000' })).status).toBe(404);
    expect((await mk(u.acct.token, { advanceDeduct: '999999999' })).body.code).toBe('NEGATIVE_PERIOD');
    const h = { 'idempotency-key': 'cert-replay-12345678' };
    const b = { contractId: contract, certDate: '2026-03-01', currentWorks: '5' };
    const r1 = await t.http().post(C).set(bearer(u.acct.token)).set(h).send(b);
    const r2 = await t.http().post(C).set(bearer(u.acct.token)).set(h).send(b);
    expect(r2.body.id).toBe(r1.body.id);
    expect((await t.http().post(C).set(bearer(u.acct.token)).send(b)).status).toBe(400);
  });

  it('approval flow, SoD, immutability, cumulative second certificate, stale previous, events, cancel rules', async () => {
    const c = await mkContract();
    const mine = (o: Record<string, unknown> = {}) => api(u.acct.token).post(C, { contractId: c, certDate: '2026-03-01', ...o });
    const c1 = (await mine({ currentWorks: '100000' })).body;
    const c1b = (await mine({ currentWorks: '999' })).body; // مسودة تانية على نفس السابق (فاضي)
    expect((await api(u.acct.token).post(`${C}/${c1.id}/submit`)).body.code).toBe('NO_WORKFLOW');
    expect((await api(admin).post('/api/v1/approvals/config/workflows', { documentType: 'client-certificate', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: u.acct.id }, { type: 'USER', ref: u.approver.id }] }] })).status).toBe(201);
    const s1 = (await api(u.acct.token).post(`${C}/${c1.id}/submit`)).body;
    expect(s1.status).toBe('قيد الاعتماد');
    expect((await api(u.acct.token).post(`${C}/${c1b.id}/submit`)).body.code).toBe('ALREADY_IN_REVIEW');
    expect((await api(u.acct.token).patch(`${C}/${c1.id}`, { rev: s1.rev, currentWorks: '1' })).body.code).toBe('IMMUTABLE');
    expect((await api(u.acct.token).post(`/api/v1/approvals/requests/${s1.approvalRequestId}/approve`)).body.code).toBe('SELF_APPROVAL');
    await approve(s1);
    const a1 = (await api(u.reader.token).get(`${C}/${c1.id}`)).body;
    expect(a1).toMatchObject({ status: 'معتمد', cumulativeNet: '90000.000000', periodDue: '90000.000000' });
    // المسودة التانية سابقها قديم → STALE_PREVIOUS لحد ما تتحدّث
    expect((await api(u.acct.token).post(`${C}/${c1b.id}/submit`)).body.code).toBe('STALE_PREVIOUS');
    const c1bFresh = (await api(u.acct.token).patch(`${C}/${c1b.id}`, { rev: c1b.rev })).body;
    expect(c1bFresh).toMatchObject({ prevCumulativeGross: '100000.000000', cumulativeGross: '100999.000000', cumulativeNet: '90899.100000', periodDue: '899.100000' });
    // مستخلص ثاني تراكمي: السابق 100000 → +50000
    const c2 = (await mine({ currentWorks: '50000', deductions: '1000' })).body;
    expect(c2).toMatchObject({ certNo: 3, prevCumulativeGross: '100000.000000', prevCumulativeNet: '90000.000000', cumulativeGross: '150000.000000', retentionAmount: '15000.000000', cumulativeNet: '134000.000000', periodDue: '44000.000000' });
    // الأحداث
    const ev = await t.ds.query(`SELECT event_type FROM integration_events WHERE aggregate_type = 'client-certificate' AND aggregate_id = $1`, [c1.id]);
    expect(ev.map((e: { event_type: string }) => e.event_type)).toEqual(['client-certificate.approved']);
    // إلغاء المعتمد: لازم سبب، وآخر مستخلص حي بس
    expect((await api(u.acct.token).post(`${C}/${c1.id}/cancel`, { rev: a1.rev })).body.code).toBe('REASON_REQUIRED');
    expect((await api(u.acct.token).post(`${C}/${c1b.id}/cancel`, { rev: c1bFresh.rev, reason: 'مسودة زيادة' })).body.status).toBe('ملغي');
    expect((await api(u.acct.token).post(`${C}/${c2.id}/cancel`, { rev: c2.rev, reason: 'غلط' })).body.status).toBe('ملغي');
    const cn = await api(u.acct.token).post(`${C}/${c1.id}/cancel`, { rev: a1.rev, reason: 'تصحيح' });
    expect(cn.body.status).toBe('ملغي');
    const ev2 = await t.ds.query(`SELECT event_type FROM integration_events WHERE aggregate_type = 'client-certificate' AND aggregate_id = $1`, [c1.id]);
    expect(ev2.map((e: { event_type: string }) => e.event_type).sort()).toEqual(['client-certificate.approved', 'client-certificate.cancelled']);
    // الرقم محفوظ بحالة ملغي (مفيش مسح)
    const n = await t.ds.query(`SELECT status FROM document_numbers WHERE document_id = $1`, [c1.id]);
    expect(n[0].status).toBe('cancelled');
  });

  it('collected certificate cannot be cancelled; rev conflict on update', async () => {
    const c = await mkContract();
    const x = (await api(u.acct.token).post(C, { contractId: c, certDate: '2026-03-01', currentWorks: '10' })).body;
    expect((await api(u.acct.token).patch(`${C}/${x.id}`, { rev: x.rev + 5, currentWorks: '20' })).body.code).toBe('CONFLICT');
    await t.ds.query(`UPDATE client_certificates SET collected = 5, status = 'محصّل جزئياً' WHERE id = $1`, [x.id]);
    expect((await api(u.acct.token).post(`${C}/${x.id}/cancel`, { rev: 1, reason: 'x1' })).body.code).toBe('COLLECTED');
  });

  it('403 before 400, view-only, scope and read isolation', async () => {
    const bad = { contractId: 'not-a-uuid' };
    expect((await api(u.none.token).post(C, bad)).status).toBe(403);
    expect((await api(u.reader.token).post(C, bad)).status).toBe(403);
    expect((await api(u.none.token).get(C)).status).toBe(403);
    expect((await api(u.reader.token).get(C)).status).toBe(200);
    expect((await api(u.reader.token).post(`${C}/00000000-0000-4000-8000-000000000000/submit`)).status).toBe(403);
    expect((await api(u.reader.token).post(`${C}/00000000-0000-4000-8000-000000000000/cancel`, {})).status).toBe(403);
    // نطاق المشروع: scoped (p2) مايشوفش عقد p1
    expect((await mk(u.scoped.token)).status).toBe(404);
    const list = (await api(u.scoped.token).get(C)).body;
    expect(list.length).toBe(0);
    const opts = (await api(u.scoped.token).get(`${C}/options`)).body;
    expect(opts.contracts.length).toBe(0);
  });

  it('a certificate, its edit, its approval and its cancellation are each saved on one connection', async () => {
    const c = await mkContract(); let id = '';
    await onOneConnection(t, async (_, ok) => {
      const made = await ok(mk(u.acct.token, { contractId: c })); id = made.id;
      await ok(api(u.acct.token).patch(`${C}/${id}`, { rev: made.rev, currentWorks: '200', withholdingPct: '1' }));
      await ok(approve(await ok(api(u.acct.token).post(`${C}/${id}/submit`))));
      const done = await ok(api(u.reader.token).get(`${C}/${id}`)); expect([done.status, done.payable]).toEqual(['معتمد', '178.000000']);
      await ok(api(u.acct.token).post(`${C}/${id}/cancel`, { rev: done.rev, reason: 'تجربة' }));
    });
    // سطر التدقيق بيتكتب مرة واحدة بعد ما الاعتماد يتحفظ
    expect(await t.ds.query(`SELECT username, details FROM audit_log WHERE action = 'client-certificate.approved' AND entity_id = $1`, [id])).toEqual([{ username: 'ce_approver', details: { payable: '178.000000' } }]);
  });

  it('when the posting fails the certificate is not approved, and the audit log does not say it was', async () => {
    const x = (await mk(u.acct.token, { contractId: await mkContract() })).body, sent = (await api(u.acct.token).post(`${C}/${x.id}/submit`)).body;
    jest.spyOn(t.app.get(AutoPostingService), 'post').mockRejectedValueOnce(new Error('posting failed'));
    expect((await api(u.approver.token).post(`/api/v1/approvals/requests/${sent.approvalRequestId}/approve`)).status).toBe(500);
    expect((await api(u.reader.token).get(`${C}/${x.id}`)).body.status).toBe('قيد الاعتماد');
    expect(await t.ds.query(`SELECT action FROM audit_log WHERE action = 'client-certificate.approved' AND entity_id = $1`, [x.id])).toEqual([]);
  });
});
