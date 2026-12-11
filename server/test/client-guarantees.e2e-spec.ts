import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** 13م.6هـ — خطابات ضمان العملاء (بيانات اختبار وهمية بالكامل). */
describe('13م.6هـ client guarantees', () => {
  let t: TestApp;
  let admin: string;
  const u: Record<string, { id: string; token: string }> = {};
  let k = 0;
  const idem = () => ({ 'idempotency-key': `gar-test-${Date.now()}-${++k}` });
  const api = (tok: string) => ({
    post: (p: string, b: object = {}) => t.http().post(p).set(bearer(tok)).set(idem()).send(b),
    patch: (p: string, b: object) => t.http().patch(p).set(bearer(tok)).send(b),
    get: (p: string) => t.http().get(p).set(bearer(tok)),
  });
  const G = '/api/v1/client-guarantees';
  const perm = (add: boolean, edit: boolean) => ({ pages: [{ page: 'clients.guarantees', view: true, add, edit, delete: false }] });
  const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  const mk = (tok: string, o: Record<string, unknown> = {}) => api(tok).post(G, { customerId: 'cu1', projectId: 'p1', type: 'ضمان حسن تنفيذ', amount: '50000.5', issueDate: day(-100), expiryDate: day(200), letterNo: 'L-1', issuer: 'بنك اختبار', ...o });

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    u.acct = await newUser(t, admin, 'ga_acct', 'custom', perm(true, true));
    u.reader = await newUser(t, admin, 'ga_reader', 'custom', { pages: [{ page: 'clients.guarantees', view: true, add: false, edit: false, delete: false }] });
    u.scoped = await newUser(t, admin, 'ga_scoped', 'custom', { ...perm(true, true), projectScope: ['p2'] });
    u.none = await newUser(t, admin, 'ga_none', 'custom', { pages: [] });
    expect((await sync(t, admin, { changes: [
      { collection: 'clients.customers', id: 'cu1', op: 'upsert', baseRev: 0, set: { id: 'cu1', name: 'عميل اختبار' } },
      { collection: 'clients.customers', id: 'cu2', op: 'upsert', baseRev: 0, set: { id: 'cu2', name: 'عميل تاني' } },
      { collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { id: 'p1', name: 'مشروع 1' } },
      { collection: 'projects', id: 'p2', op: 'upsert', baseRev: 0, set: { id: 'p2', name: 'مشروع 2' } },
    ] })).status).toBe(200);
  });
  afterAll(async () => t?.close());

  it('creates with gap-free GR numbers under concurrency, Money 6 decimals, validation', async () => {
    const rs = await Promise.all([1, 2, 3, 4].map(() => mk(u.acct.token)));
    rs.forEach((r) => expect(r.status).toBe(201));
    expect(rs.map((r) => Number(r.body.code.split('-')[2])).sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);
    expect(rs[0].body).toMatchObject({ amount: '50000.500000', status: 'ساري', effectiveStatus: 'ساري' });
    expect(rs[0].body.code).toMatch(/^GR-\d{4}-\d{5}$/);
    expect((await mk(u.acct.token, { customerId: 'nope' })).body.code).toBe('UNKNOWN_CUSTOMER');
    expect((await mk(u.acct.token, { projectId: 'nope' })).body.code).toBe('UNKNOWN_PROJECT');
    expect((await mk(u.acct.token, { amount: 100.5 })).status).toBe(400);
    expect((await mk(u.acct.token, { amount: '0' })).body.code).toBe('BAD_AMOUNT');
    expect((await mk(u.acct.token, { type: 'نوع غلط' })).status).toBe(400);
    expect((await mk(u.acct.token, { expiryDate: day(-200) })).body.code).toBe('BAD_DATES');
    const h = { 'idempotency-key': 'gar-replay-12345678' };
    const b = { customerId: 'cu1', projectId: 'p1', type: 'أخرى', amount: '5', issueDate: day(-1) };
    const r1 = await t.http().post(G).set(bearer(u.acct.token)).set(h).send(b);
    const r2 = await t.http().post(G).set(bearer(u.acct.token)).set(h).send(b);
    expect(r2.body.id).toBe(r1.body.id);
  });

  it('contract link: customer must match, project comes from the contract', async () => {
    const c = (await api(admin).post('/api/v1/client-contracts', { customerId: 'cu1', projectId: 'p1', title: 'عقد ضمان', originalValue: '1000' })).body;
    expect((await mk(u.acct.token, { contractId: c.id, customerId: 'cu2', projectId: undefined })).body.code).toBe('CUSTOMER_MISMATCH');
    const g = await mk(u.acct.token, { contractId: c.id, projectId: undefined });
    expect(g.status).toBe(201);
    expect(g.body).toMatchObject({ contractId: c.id, projectId: 'p1' });
    const l = (await api(u.reader.token).get(`${G}?contractId=${c.id}`)).body;
    expect(l.items.length).toBe(1);
    expect(l.retained).toBe('0.000000');
  });

  it('effective status «منتهي», totals, alerts, renew rules and history', async () => {
    const expired = (await mk(u.acct.token, { amount: '100', issueDate: day(-300), expiryDate: day(-5) })).body;
    expect(expired).toMatchObject({ status: 'ساري', effectiveStatus: 'منتهي' });
    const soon = (await mk(u.acct.token, { amount: '200', expiryDate: day(10) })).body;
    expect(soon.daysLeft).toBeGreaterThanOrEqual(9);
    const all = (await api(u.reader.token).get(G)).body;
    expect(all.totals.expiredCount).toBeGreaterThanOrEqual(1);
    expect(all.totals.soon).toBeGreaterThanOrEqual(1);
    expect((await api(u.reader.token).get(`${G}?status=منتهي`)).body.items.every((x: { effectiveStatus: string }) => x.effectiveStatus === 'منتهي')).toBe(true);
    // تجديد: لازم بعد الحالي
    expect((await api(u.acct.token).post(`${G}/${expired.id}/renew`, { rev: expired.rev, newExpiry: day(-10) })).body.code).toBe('NOT_LATER');
    const rn = await api(u.acct.token).post(`${G}/${expired.id}/renew`, { rev: expired.rev, newExpiry: day(90), letterNo: 'L-2', note: 'تمديد' });
    expect(rn.status).toBe(200);
    expect(rn.body).toMatchObject({ status: 'ساري', effectiveStatus: 'ساري', letterNo: 'L-2' });
    expect(rn.body.renewals.length).toBe(1);
    expect(rn.body.renewals[0]).toMatchObject({ toDate: day(90), letterNo: 'L-2' });
    // rev قديم
    expect((await api(u.acct.token).post(`${G}/${expired.id}/renew`, { rev: expired.rev, newExpiry: day(120) })).body.code).toBe('CONFLICT');
    // قيد التجديد ⇄ ساري
    const s = await api(u.acct.token).post(`${G}/${soon.id}/status`, { rev: soon.rev, status: 'قيد التجديد' });
    expect(s.body.status).toBe('قيد التجديد');
  });

  it('release / seize / cancel are final; seize needs a reason; no delete; numbers kept', async () => {
    const a = (await mk(u.acct.token)).body;
    const rel = await api(u.acct.token).post(`${G}/${a.id}/release`, { rev: a.rev, note: 'انتهى العقد' });
    expect(rel.body).toMatchObject({ status: 'محرَّر', closedNote: 'انتهى العقد' });
    expect((await api(u.acct.token).post(`${G}/${a.id}/renew`, { rev: rel.body.rev, newExpiry: day(300) })).body.code).toBe('NOT_LIVE');
    expect((await api(u.acct.token).patch(`${G}/${a.id}`, { rev: rel.body.rev, notes: 'x' })).body.code).toBe('NOT_LIVE');
    const b = (await mk(u.acct.token)).body;
    expect((await api(u.acct.token).post(`${G}/${b.id}/seize`, { rev: b.rev })).body.code).toBe('REASON_REQUIRED');
    expect((await api(u.acct.token).post(`${G}/${b.id}/seize`, { rev: b.rev, note: 'إخلال بالتنفيذ' })).body.status).toBe('مصادَر');
    const c = (await mk(u.acct.token)).body;
    expect((await api(u.acct.token).post(`${G}/${c.id}/cancel`, { rev: c.rev })).body.code).toBe('REASON_REQUIRED');
    const cn = await api(u.acct.token).post(`${G}/${c.id}/cancel`, { rev: c.rev, reason: 'إدخال خطأ' });
    expect(cn.body).toMatchObject({ status: 'ملغي', cancelReason: 'إدخال خطأ' });
    expect((await api(u.acct.token).post(`${G}/${c.id}/cancel`, { rev: cn.body.rev, reason: 'تاني' })).body.code).toBe('ALREADY_CANCELLED');
    expect((await t.http().delete(`${G}/${c.id}`).set(bearer(admin))).status).toBe(404);
    expect((await t.ds.query(`SELECT status FROM document_numbers WHERE document_id = $1`, [c.id]))[0].status).toBe('cancelled');
    const all = (await api(u.reader.token).get(G)).body;
    expect(Number(all.totals.released)).toBeGreaterThan(0);
    expect(Number(all.totals.seized)).toBeGreaterThan(0);
    // تعديل ضمان ساري بـ rev
    const d = (await mk(u.acct.token)).body;
    const up = await api(u.acct.token).patch(`${G}/${d.id}`, { rev: d.rev, amount: '70000.25', issuer: 'بنك تاني' });
    expect(up.body).toMatchObject({ amount: '70000.250000', issuer: 'بنك تاني' });
    expect((await api(u.acct.token).patch(`${G}/${d.id}`, { rev: d.rev, notes: 'قديم' })).body.code).toBe('CONFLICT');
    expect((await api(u.acct.token).patch(`${G}/${d.id}`, { rev: up.body.rev, expiryDate: day(-500) })).body.code).toBe('BAD_DATES');
  });

  it('403 before 400, view-only, project scope isolation', async () => {
    const bad = { customerId: 5 };
    expect((await api(u.none.token).post(G, bad)).status).toBe(403);
    expect((await api(u.reader.token).post(G, bad)).status).toBe(403);
    expect((await api(u.none.token).get(G)).status).toBe(403);
    expect((await api(u.reader.token).get(G)).status).toBe(200);
    const z = '00000000-0000-4000-8000-000000000000';
    for (const a of ['renew', 'release', 'seize', 'cancel', 'status']) expect((await api(u.reader.token).post(`${G}/${z}/${a}`, {})).status).toBe(403);
    expect((await api(u.reader.token).patch(`${G}/${z}`, {})).status).toBe(403);
    const g = (await mk(u.acct.token)).body;
    expect((await api(u.scoped.token).get(`${G}/${g.id}`)).status).toBe(404);
    expect((await mk(u.scoped.token, { projectId: 'p1' })).status).toBe(403);
    expect((await mk(u.scoped.token, { projectId: 'p2' })).status).toBe(201);
    expect((await api(u.scoped.token).get(G)).body.items.every((x: { projectId: string }) => x.projectId === 'p2')).toBe(true);
  });
});
