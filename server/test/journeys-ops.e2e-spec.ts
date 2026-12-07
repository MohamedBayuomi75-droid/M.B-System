import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';
import { png } from '../src/files/file-fixtures.spec-helper';

/**
 * 12.2 — رحلات التشغيل (DEC-0152 د-1):
 *  - **من المخزن للموقع:** صنف بحد أدنى ← استلام ← تحويل لمخزن الموقع ← تسوية نقص بالاعتماد (رفض، ثم إرجاع للتعديل، ثم اعتماد) ← ترحيل آلي بعد آخر اعتماد
 *    ← الرصيد ← مؤشر المخزون K-12 والتنبيه وتقرير المخازن بنفس الرقم.
 *  - **السلامة:** حادث ← إجراء تصحيحي ← تنفيذ ← تحقق من مستخدم تاني ← قفل الإجراء ثم الحادث ← المؤشر K-17 والتقرير.
 *  ومسارات الفشل: التحويل فوق الرصيد، والاعتماد من المنشئ، والترحيل قبل الاعتماد أو من المعتمد، وقفل الحادث وإجراءه مفتوح.
 */
describe('12.2 journeys: stock to site, and safety corrective action', () => {
  let t: TestApp;
  let admin: string;
  const u: Record<string, { id: string; token: string }> = {};
  let k = 0;
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `ops-key-${++k}`).send(body);
  const get = async (path: string, tok = admin) => { const r = await t.http().get(path).set(bearer(tok)); expect([path, r.status]).toEqual([path, 200]); return r.body; };
  const kpis = async (qs = '') => Object.fromEntries((await get(`/api/v1/kpis${qs}`)).kpis.map((x: { kpiId: string }) => [x.kpiId, x]));
  const evidence = (id: string) => t.http().post(`/api/attachments?collection=safety.items&recordId=${id}`).set(bearer(u.sq.token)).attach('file', png(), 'دليل.png');
  const W = '/api/v1/warehouses', A = '/api/v1/stock/adjustments', F = '/api/v1/field-items', R = '/api/v1/approvals/requests';

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    u.keeper = await newUser(t, admin, 'ops_keeper', 'warehouse');
    for (const n of ['whMgr', 'cfo', 'poster']) u[n] = await newUser(t, admin, `ops_${n}`, 'viewer');
    await t.http().put(`/api/users/${u.poster.id}/doc-actions`).set(bearer(admin)).send({ post: true }).expect(200);
    u.poster.token = (await t.http().post('/api/auth/login').set('x-forwarded-for', '10.8.8.8').send({ username: 'ops_poster', password: 'Data#User#2026' })).body.accessToken;
    expect((await sync(t, admin, { changes: [{ collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { name: 'مشروع الشروق', code: 'PRJ-001', status: 'active' } }] })).status).toBe(200);
    u.sq = await newUser(t, admin, 'ops_sq', 'safetyQuality', { projectScope: ['p1'] });
    await post('/api/v1/approvals/config/document-types', { code: 'stock-adjustment', name: 'تسوية مخزنية', module: 'warehouses.home' }).expect(201);
    await post('/api/v1/approvals/config/workflows', { documentType: 'stock-adjustment', levels: [
      { mode: 'ANY', approvers: [{ type: 'USER', ref: u.whMgr.id }] }, { mode: 'ANY', approvers: [{ type: 'USER', ref: u.cfo.id }] }] }).expect(201);
  });
  afterAll(async () => t?.close());

  it('stock: receipt → transfer → approved adjustment → balance = K-12 = alert = report', async () => {
    const keeper = u.keeper.token;
    const main = (await post(`${W}/locations`, { name: 'المخزن الرئيسي' }, keeper)).body;
    const site = (await post(`${W}/locations`, { name: 'مخزن موقع الشروق' }, keeper)).body;
    const item = (await post(`${W}/items`, { name: 'أسمنت (شيكارة)', unit: 'شيكارة', minQty: '10' }, keeper)).body;
    // الاستلام من الشاشة الحالية (مفيش API استلام لسه — مكانه موديول المشتريات المؤجل)
    expect((await sync(t, keeper, { changes: [{ collection: 'warehouses.movements', id: 'rcv-1', op: 'upsert', baseRev: 0, set: { id: 'rcv-1', type: 'in', itemId: item.id, qty: 12, locationId: main.id, unitCost: 90, date: '2026-12-01' } }] })).body.applied).toHaveLength(1);
    expect((await post(`${W}/transfers`, { itemId: item.id, fromLocationId: main.id, toLocationId: site.id, qty: '13' }, keeper)).status).toBe(409);
    expect((await post(`${W}/transfers`, { itemId: item.id, fromLocationId: main.id, toLocationId: site.id, qty: '8' }, keeper)).status).toBe(201);
    const bal = async (loc: string) => Number((await t.ds.query(`SELECT wh_balance($1, $2)::text AS b`, [item.id, loc]))[0].b);
    expect([await bal(main.id), await bal(site.id)]).toEqual([4, 8]);

    // تسوية عجز 5 في مخزن الموقع: رفض ← تسوية جديدة ← إرجاع ← تعديل ← اعتماد بمستويين ← ترحيل
    const adj = (qty: string) => post(A, { kind: 'deficit', itemId: item.id, locationId: site.id, qty, reason: 'عجز في الجرد (اختبار)' }, keeper);
    const a1 = (await adj('5')).body;
    const s1 = (await post(`${A}/${a1.id}/submit`, {}, keeper)).body;
    const rj = await post(`${R}/${s1.approvalRequestId}/reject`, { comment: 'مفيش محضر' }, u.whMgr.token); 
    expect(rj.status).toBe(200);
    expect((await get(`${A}/${a1.id}`)).status).toBe('rejected');
    expect((await post(`${A}/${a1.id}/post`, {}, u.poster.token)).body.code).toBe('NOT_APPROVED');
    expect(await bal(site.id)).toBe(8); // الرفض مالوش أثر على الرصيد

    const a2 = (await adj('6')).body;
    let s2 = (await post(`${A}/${a2.id}/submit`, {}, keeper)).body;
    expect((await post(`${R}/${s2.approvalRequestId}/return`, { comment: 'الكمية 5 مش 6' }, u.whMgr.token)).status).toBe(200);
    const back = await get(`${A}/${a2.id}`);
    expect(back.status).toBe('returned');
    expect((await t.http().patch(`${A}/${a2.id}`).set(bearer(keeper)).send({ rowVersion: back.rowVersion, qty: '5' })).status).toBe(200);
    s2 = (await post(`${A}/${a2.id}/submit`, {}, keeper)).body;
    expect((await post(`${R}/${s2.approvalRequestId}/approve`, {}, keeper)).status).toBe(403); // المنشئ مش في المسار
    // الطلب في صندوق المعتمد وتقرير الاعتمادات (K-20) — وعند المعتمد التاني لسه مش دوره
    const pend = async (tok: string) => (await get('/api/v1/reports/approvals', tok));
    expect([(await pend(u.whMgr.token)).totals.pending, (await pend(u.cfo.token)).totals.pending]).toEqual([1, 0]);
    expect((await get('/api/v1/approvals/inbox', u.whMgr.token)).map((r: { id: string; cycle: number }) => [r.id, r.cycle])).toEqual([[s2.approvalRequestId, 2]]); // الدورة التانية بعد الإرجاع
    expect((await post(`${R}/${s2.approvalRequestId}/approve`, {}, u.whMgr.token)).status).toBe(200);
    expect([(await pend(u.whMgr.token)).totals.pending, (await pend(u.cfo.token)).totals.pending]).toEqual([0, 1]); // انتقل للمستوى التاني
    expect((await post(`${R}/${s2.approvalRequestId}/approve`, {}, u.cfo.token)).status).toBe(200);
    expect((await pend(u.cfo.token)).totals.pending).toBe(0);
    // B-51 §2.6: الترحيل آلي بعد آخر اعتماد (حركة بتعدّي على قيد B-50)، ومفيش ترحيل يدوي تاني
    const done = await get(`${A}/${a2.id}`);
    expect([done.status, done.movementId, done.postError]).toEqual(['posted', `adj-${a2.id}`, null]);
    expect((await post(`${A}/${a2.id}/post`, {}, u.poster.token)).status).toBe(409);
    expect([await bal(main.id), await bal(site.id)]).toEqual([4, 3]);

    // الإجمالي 7 < الحد الأدنى 10: المؤشر والتنبيه والتقرير بنفس الرقم
    const K = await kpis('?from=2026-12-01&to=2099-12-31');
    expect(K['K-12'].values).toMatchObject({ items: 1, belowMin: 1 });
    const alerts = await get('/api/v1/alerts');
    const al = alerts.rows.find((x: { key: string }) => x.key === `stock-min:${item.id}`);
    expect(alerts.rules.find((r: { id: string }) => r.id === 'stock-min').count).toBe(1);
    expect(al).toMatchObject({ rule: 'stock-min', level: 'warn', value: 7 });
    // التحويل والتسوية بتاريخ النهارده (السيرفر)، فالفترة واسعة: من أول الاستلام لبعيد
    const rep = await get('/api/v1/reports/warehouses?from=2026-12-01&to=2099-12-31');
    const row = rep.rows.find((x: { id: string }) => x.id === item.id);
    expect(row).toMatchObject({ opening: 0, in: 12, adjOut: 5, closing: 7, qty: 7, belowMin: true, shortage: 3 }); // التحويل الداخلي مالوش أثر على الإجمالي
    const siteRow = (await get(`/api/v1/reports/warehouses?from=2026-12-01&to=2099-12-31&locationId=${site.id}`)).rows.find((x: { id: string }) => x.id === item.id);
    expect(siteRow).toMatchObject({ opening: 0, trIn: 8, adjOut: 5, closing: 3 });
    expect(rep.totals.belowMin).toBe(1);
  });

  it('safety: incident → corrective action → verified by another user → closed; K-17 and the report follow', async () => {
    const base = { projectId: 'p1', date: '2027-03-10' };
    const before = (await kpis('?from=2027-03-01&to=2027-03-31'))['K-17'].values;
    let inc = (await post(F, { ...base, kind: 'incident', title: 'سقوط مواد', details: { incidentType: 'near_miss', investigation: { directCause: 'تخزين على الحافة', rootCause: 'مفيش منطقة تخزين' } } })).body;
    let car = (await post(F, { ...base, kind: 'car', title: 'تحديد منطقة تخزين', ownerId: u.sq.id, dueDate: '2027-03-20', sourceKind: 'incident', sourceId: inc.id,
      details: { actionType: 'corrective', rootCause: 'مفيش منطقة تخزين', action: 'تخطيط منطقة تخزين بعيد عن الحواف' } })).body;
    expect(car.number).toBeTruthy();
    inc = await get(`${F}/${inc.id}`);
    expect((await post(`${F}/${inc.id}/transition`, { to: 'pending_verification', rev: inc.rev })).status).toBe(201);
    expect((await evidence(inc.id)).status).toBe(201);
    inc = await get(`${F}/${inc.id}`);
    expect((await post(`${F}/${inc.id}/transition`, { to: 'closed', rev: inc.rev, note: 'ن' }, u.sq.token)).body.message).toBe('فيه 1 إجراء تصحيحي مربوط لسه مفتوح');
    expect((await evidence(car.id)).status).toBe(201);
    car = await get(`${F}/${car.id}`);
    car = (await post(`${F}/${car.id}/transition`, { to: 'pending_verification', rev: car.rev })).body;
    const v = (await post(`${F}/${car.id}/verify`, { result: 'effective', rev: car.rev, note: 'مفيش مواد على الحواف بعد أسبوع' }, u.sq.token)).body;
    expect((await post(`${F}/${car.id}/transition`, { to: 'closed', rev: v.rev, note: 'اتأكدنا' }, u.sq.token)).body.status).toBe('closed');
    inc = await get(`${F}/${inc.id}`);
    expect((await post(`${F}/${inc.id}/transition`, { to: 'closed', rev: inc.rev, note: 'كل الإجراءات اتقفلت' }, u.sq.token)).body.status).toBe('closed');

    const after = (await kpis('?from=2027-03-01&to=2027-03-31'))['K-17'].values;
    expect([after.total - before.total, after.closed - before.closed, after.open]).toEqual([2, 2, before.open]);
    const rep = await get('/api/v1/field-items/report?from=2027-03-01&to=2027-03-31');
    expect(rep.totals).toMatchObject({ total: after.total, closed: after.closed });
  });
});
