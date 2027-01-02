import { adminToken, bearer, createTestApp, newUser, onOneConnection, sync, TestApp } from './app';

/** مقاولي الباطن (تصميم 2026-12-14) — بيانات اختبار وهمية بالكامل. */
describe('subcontractors (phase 1)', () => {
  let t: TestApp;
  let admin: string;
  const u: Record<string, { id: string; token: string }> = {};
  let k = 0;
  const idem = () => ({ 'idempotency-key': `sub-test-${Date.now()}-${++k}` });
  const api = (tok: string) => ({
    post: (p: string, b: object = {}) => t.http().post(p).set(bearer(tok)).set(idem()).send(b),
    patch: (p: string, b: object) => t.http().patch(p).set(bearer(tok)).send(b),
    get: (p: string) => t.http().get(p).set(bearer(tok)),
  });
  const B = '/api/v1/subcontractors';
  const perm = (add: boolean, edit: boolean) => ({ pages: [{ page: 'subcontractors.home', view: true, add, edit, delete: false }] });
  let party: string;

  const mkContract = async (items = [{ description: 'فواصل', unit: 'م3', qty: '50', price: '200' }], projectId = 'p1') => {
    const c = (await api(admin).post(`${B}/contracts`, { subcontractorId: party, projectId, title: 'عقد فواصل', contractDate: '2027-01-01', retentionPct: '10', items }).expect(201)).body;
    return (await api(admin).post(`${B}/contracts/${c.id}/status`, { rev: c.rev, status: 'ساري' }).expect(200)).body;
  };
  const mk = (c: { id: string; items: { id: string }[] }, qty: string, o: object = {}) =>
    api(u.acct.token).post(`${B}/certificates`, { contractId: c.id, certDate: '2027-02-01', lines: [{ itemId: c.items[0].id, qty }], ...o });
  const approve = async (cert: { id: string }) => {
    const s = (await api(u.acct.token).post(`${B}/certificates/${cert.id}/submit`).expect(200)).body;
    await api(u.approver.token).post(`/api/v1/approvals/requests/${s.approvalRequestId}/approve`).expect(200);
    return (await api(admin).get(`${B}/certificates/${cert.id}`).expect(200)).body;
  };

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    u.acct = await newUser(t, admin, 'sb_acct', 'custom', perm(true, true));
    u.approver = await newUser(t, admin, 'sb_approver', 'custom', perm(false, false));
    u.scoped = await newUser(t, admin, 'sb_scoped', 'custom', { ...perm(true, true), projectScope: ['p2'] });
    u.none = await newUser(t, admin, 'sb_none', 'custom', { pages: [] });
    expect((await sync(t, admin, { changes: [
      { collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { id: 'p1', name: 'مشروع 1' } },
      { collection: 'projects', id: 'p2', op: 'upsert', baseRev: 0, set: { id: 'p2', name: 'مشروع 2' } },
    ] })).status).toBe(200);
    await api(admin).post('/api/v1/approvals/config/document-types', { code: 'subcontractor-certificate', name: 'مستخلص مقاول باطن', module: 'subcontractors.home' }).expect(201);
    await api(admin).post('/api/v1/approvals/config/workflows', { documentType: 'subcontractor-certificate', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: u.approver.id }] }] }).expect(201);
    party = (await api(admin).post(`${B}/parties`, { name: 'مقاول اختبار', specialty: 'فواصل' }).expect(201)).body.id;
  });
  afterAll(async () => t?.close());

  it('403 before validation, unique name, gap-free party code', async () => {
    expect((await api(u.none.token).post(`${B}/parties`, {})).status).toBe(403);
    expect((await api(u.approver.token).post(`${B}/certificates`, {})).status).toBe(403);
    expect((await api(admin).post(`${B}/parties`, { name: ' مقاول اختبار ' })).body.code).toBe('NAME_EXISTS');
    const second = (await api(admin).post(`${B}/parties`, { name: 'مقاول تاني' }).expect(201)).body;
    expect(second.code).toBe('SUB-00002');
  });

  it('quantities: extract math, one open certificate, previous and remaining, never over the contract', async () => {
    const c = await mkContract();
    expect(c.totalValue).toBe('10000.000000');
    const first = (await mk(c, '20', { withholdingPct: '1' }).expect(201)).body;
    expect(first).toMatchObject({ works: '4000.000000', retentionAmount: '400.000000', withholdingAmount: '40.000000', payable: '3560.000000', taxUnapproved: true, status: 'مسودة', certNo: 1 });
    expect(first.code).toMatch(/^SCC-\d{4}-\d{5}$/);
    expect((await mk(c, '1')).body.code).toBe('OPEN_CERTIFICATE');
    expect((await approve(first)).status).toBe('معتمد');
    expect((await mk(c, '30.00001')).body.code).toBe('OVER_CONTRACT');
    const second = (await mk(c, '30').expect(201)).body;
    expect(second.lines[0]).toMatchObject({ previous: '20.00000', qty: '30.00000', remaining: '0.00000' });
    await approve(second);
    const after = (await api(admin).get(`${B}/contracts/${c.id}`).expect(200)).body;
    expect(after.items[0]).toMatchObject({ executed: '50.00000', remaining: '0.00000' });
    expect((await api(admin).patch(`${B}/contracts/${c.id}`, { rev: after.rev, items: [{ description: 'فواصل', unit: 'م3', qty: '80', price: '200' }] })).body.code).toBe('LOCKED');

    // الأقدم ماينفعش يتلغى قبل الأحدث
    const old = (await api(admin).get(`${B}/certificates/${first.id}`)).body;
    expect((await api(u.acct.token).post(`${B}/certificates/${first.id}/cancel`, { rev: old.rev, reason: 'اختبار' })).body.code).toBe('NOT_LATEST');
    const last = (await api(admin).get(`${B}/certificates/${second.id}`)).body;
    expect((await api(u.acct.token).post(`${B}/certificates/${second.id}/cancel`, { rev: last.rev, reason: 'اختبار' }).expect(200)).body.status).toBe('ملغي');

    const row = (await api(admin).get(`${B}/parties`)).body.find((p: { id: string }) => p.id === party);
    expect(row).toMatchObject({ works: '4000.000000', retention: '400.000000', payable: '3560.000000' });
  });

  it('payments and retention release: capped, numbered, cancellable; statement; certificate cancel is blocked by payments', async () => {
    const p = (await api(admin).post(`${B}/parties`, { name: 'مقاول سداد' }).expect(201)).body.id;
    let c = (await api(admin).post(`${B}/contracts`, { subcontractorId: p, projectId: 'p1', title: 'عقد سداد', contractDate: '2027-01-01', retentionPct: '10', items: [{ description: 'دهانات', unit: 'م', qty: '50', price: '200' }] }).expect(201)).body;
    c = (await api(admin).post(`${B}/contracts/${c.id}/status`, { rev: c.rev, status: 'ساري' }).expect(200)).body;
    const cert = await approve((await mk(c, '20').expect(201)).body); // أعمال 4000، محتجز 400، مستحق 3600
    const pay = (o: object) => api(u.acct.token).post(`${B}/payments`, { subcontractorId: p, kind: 'pay', date: '2027-03-01', amount: '1000', method: 'نقدي', ...o });
    expect((await api(u.approver.token).post(`${B}/payments`, {})).status).toBe(403);
    expect((await pay({ amount: '0' })).body.code).toBe('BAD_AMOUNT');
    expect((await pay({ amount: '3600.000001' })).body.code).toBe('OVER_BALANCE');
    const first = (await pay({}).expect(201)).body;
    expect(first).toMatchObject({ kind: 'pay', amount: '1000.000000', status: 'سارية' });
    expect(first.code).toMatch(/^SCP-\d{4}-00001$/);
    expect(first.projectId).toBeNull();
    expect((await pay({ amount: '10', projectId: 'p-other' })).body.code).toBe('PROJECT_NOT_IN_CONTRACTS');
    expect((await pay({ kind: 'retention', amount: '400.01' })).body.code).toBe('OVER_BALANCE');
    expect((await pay({ kind: 'retention', amount: '150', date: '2027-03-05', projectId: 'p1' }).expect(201)).body.projectId).toBe('p1');
    const row = async () => (await api(admin).get(`${B}/parties`)).body.find((x: { id: string }) => x.id === p);
    expect(await row()).toMatchObject({ payable: '3600.000000', paid: '1000.000000', due: '2600.000000', retention: '400.000000', returned: '150.000000', retentionDue: '250.000000' });

    const st = (await api(admin).get(`${B}/parties/${p}/statement`).expect(200)).body;
    expect(st.rows.map((r: { type: string; due: string; retentionDue: string }) => [r.type, r.due, r.retentionDue])).toEqual([
      ['مستخلص', '3600.000000', '400.000000'], ['سداد', '2600.000000', '400.000000'], ['رد محتجز', '2600.000000', '250.000000']]);

    // المستخلص المدفوع منه ماينفعش يتلغى
    const fresh = (await api(admin).get(`${B}/certificates/${cert.id}`)).body;
    expect((await api(u.acct.token).post(`${B}/certificates/${cert.id}/cancel`, { rev: fresh.rev, reason: 'اختبار' })).body.code).toBe('PAID_EXCEEDS');

    // إلغاء بسبب: الرصيد يرجع والدفعة تفضل ظاهرة
    expect((await api(u.acct.token).post(`${B}/payments/${first.id}/cancel`, { rev: first.rev })).body.code).toBe('REASON_REQUIRED');
    expect((await api(u.acct.token).post(`${B}/payments/${first.id}/cancel`, { rev: first.rev, reason: 'غلط' }).expect(200)).body.status).toBe('ملغاة');
    expect(await row()).toMatchObject({ paid: '0.000000', due: '3600.000000' });
    expect((await api(admin).get(`${B}/payments?subcontractorId=${p}`)).body).toHaveLength(2);
    expect((await api(u.scoped.token).get(`${B}/parties/${p}/statement`)).status).toBe(403);
    expect((await api(u.scoped.token).post(`${B}/payments`, { subcontractorId: p, kind: 'pay', date: '2027-03-01', amount: '1' })).status).toBe(403);
  });

  it('materials issued from the warehouse to a subcontractor reduce what he is owed and show in his statement', async () => {
    const p = (await api(admin).post(`${B}/parties`, { name: 'مقاول خامات' }).expect(201)).body.id;
    let c = (await api(admin).post(`${B}/contracts`, { subcontractorId: p, projectId: 'p1', title: 'عقد خامات', contractDate: '2027-01-01', retentionPct: '10', items: [{ description: 'دهانات', unit: 'م', qty: '50', price: '200' }] }).expect(201)).body;
    c = (await api(admin).post(`${B}/contracts/${c.id}/status`, { rev: c.rev, status: 'ساري' }).expect(200)).body;
    await approve((await mk(c, '20').expect(201)).body); // مستحق 3600
    await sync(t, admin, { changes: [
      { collection: 'warehouses.items', id: 'sm1', op: 'upsert', baseRev: 0, set: { id: 'sm1', name: 'دهان' } },
      { collection: 'warehouses.locations', id: 'SL1', op: 'upsert', baseRev: 0, set: { id: 'SL1', name: 'مخزن المقاول' } },
    ] });
    const inv = (path: string, b: object) => api(admin).post(`/api/v1/inventory/${path}`, b);
    expect((await inv('receipts', { itemId: 'sm1', locationId: 'SL1', qty: '10', unitCost: '7.5' })).status).toBe(201);
    const issue = (o: object) => inv('issues', { itemId: 'sm1', locationId: 'SL1', qty: '4', ...o });
    expect((await issue({ subcontractorId: p })).status).toBe(400); // لازم مشروع
    expect((await issue({ subcontractorId: '00000000-0000-4000-8000-000000000000', projectId: 'p1' })).status).toBe(400);
    const ok = await issue({ subcontractorId: p, projectId: 'p1', date: '2027-03-02' });
    expect(ok.status).toBe(201);
    const mv = (await t.ds.query(`SELECT data FROM legacy_records WHERE collection='warehouses.movements' AND id=$1`, [ok.body.id]))[0].data;
    expect(mv).toMatchObject({ subcontractorId: p, projectId: 'p1' });
    expect(mv.project).toBeUndefined(); // مش تكلفة مشروع تانية: قيمتها جوه أعمال المستخلص
    const row = async () => (await api(admin).get(`${B}/parties`)).body.find((x: { id: string }) => x.id === p);
    expect(await row()).toMatchObject({ payable: '3600.000000', materials: '30.000000', due: '3570.000000' });
    const st = (await api(admin).get(`${B}/parties/${p}/statement`).expect(200)).body;
    expect(st.rows.map((r: { type: string; due: string }) => [r.type, r.due])).toEqual([['مستخلص', '3600.000000'], ['خامات مصروفة', '3570.000000']]);
    const pay = (amount: string) => api(admin).post(`${B}/payments`, { subcontractorId: p, kind: 'pay', date: '2027-03-03', amount, method: 'نقدي' });
    expect((await pay('3570.01')).body.code).toBe('OVER_BALANCE');
    expect((await pay('3570')).status).toBe(201);
  });

  it('a certificate, its edit, its approval and its cancellation are each saved on one connection', async () => {
    const c = await mkContract(); let id = '';
    await onOneConnection(t, async (_, ok) => {
      const made = await ok(mk(c, '10')); id = made.id;
      await ok(api(u.acct.token).patch(`${B}/certificates/${id}`, { rev: made.rev, withholdingPct: '1' }));
      const sent = await ok(api(u.acct.token).post(`${B}/certificates/${id}/submit`));
      await ok(api(u.approver.token).post(`/api/v1/approvals/requests/${sent.approvalRequestId}/approve`));
      const done = await ok(api(admin).get(`${B}/certificates/${id}`)); expect([done.status, done.payable]).toEqual(['معتمد', '1780.000000']);
      await ok(api(u.acct.token).post(`${B}/certificates/${id}/cancel`, { rev: done.rev, reason: 'تجربة' }));
    });
    // سطر التدقيق بيتكتب مرة واحدة بعد ما الاعتماد يتحفظ
    expect(await t.ds.query(`SELECT username, details FROM audit_log WHERE action = 'subcontractor-certificate.approved' AND entity_id = $1`, [id])).toEqual([{ username: 'sb_approver', details: { payable: '1780.000000' } }]);
  });

  it('project scope: another project is invisible', async () => {
    const c = await mkContract();
    expect((await api(u.scoped.token).get(`${B}/contracts/${c.id}`)).status).toBe(404);
    expect((await api(u.scoped.token).get(`${B}/contracts`)).body).toEqual([]);
    expect((await api(u.scoped.token).post(`${B}/certificates`, { contractId: c.id, certDate: '2027-02-01', lines: [{ itemId: c.items[0].id, qty: '1' }] })).status).toBe(404);
    expect((await api(u.scoped.token).post(`${B}/contracts`, { subcontractorId: party, projectId: 'p1', title: 'عقد', contractDate: '2027-01-01', items: [{ description: 'x', unit: 'm', qty: '1', price: '1' }] })).status).toBe(404);
  });
});
