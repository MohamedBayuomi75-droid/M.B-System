import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';
import { png } from '../src/files/file-fixtures.spec-helper';

/**
 * 9.3 — الإجراءات التصحيحية والوقائية (DEC-0146 د-1): مربوطة بمصدر مفتوح في نفس المشروع، بمسؤول وموعد،
 * والتحقق من الفعالية (والإجراء «مستني تحقق») قبل الإغلاق — «مش فعّال» بيرجّعه للتنفيذ؛ والمصدر مايتقفلش وإجراءاته مفتوحة.
 */
describe('9.3 corrective and preventive actions', () => {
  let t: TestApp;
  let admin: string;
  let sq: { id: string; token: string };
  let k = 0;
  const F = '/api/v1/field-items';
  const post = (path: string, body: Record<string, unknown>, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `car-key-${++k}`).send(body);
  const upload = (tok: string, id: string) => t.http().post(`/api/attachments?collection=safety.items&recordId=${id}`).set(bearer(tok)).attach('file', png(), 'دليل.png');
  const get = async (id: string) => (await t.http().get(`${F}/${id}`).set(bearer(admin))).body;
  const base = { projectId: 'p1', date: '2026-11-20' };
  let incident: { id: string; rev: number; number: string };

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      { collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { name: 'مشروع الشروق', code: 'PRJ-001' } },
      { collection: 'projects', id: 'p2', op: 'upsert', baseRev: 0, set: { name: 'برج النيل', code: 'PRJ-002' } },
    ] })).status).toBe(200);
    sq = await newUser(t, admin, 'car_sq', 'safetyQuality', { projectScope: ['p1'] });
    incident = (await post(F, { ...base, kind: 'incident', title: 'سقوط مواد', details: { incidentType: 'near_miss', investigation: { directCause: 'تخزين على الحافة', rootCause: 'مفيش منطقة تخزين محددة' } } })).body;
  });
  afterAll(async () => t?.close());

  it('create: needs an open source in the same project, an owner and a due date', async () => {
    const car = (b: Record<string, unknown>) => post(F, { ...base, kind: 'car', title: 'تحديد منطقة تخزين', ownerId: sq.id, dueDate: '2026-11-30', sourceKind: 'incident', sourceId: incident.id,
      details: { actionType: 'corrective', rootCause: 'مفيش منطقة تخزين محددة', action: 'تخطيط منطقة تخزين بعيد عن الحواف' }, ...b });
    expect((await car({ sourceId: undefined, sourceKind: undefined })).body.message).toBe('اختار مصدر الإجراء (ملاحظة، أو حادث، أو خطر، أو تفتيش)');
    expect((await car({ sourceKind: 'risk' })).body.message).toBe('المصدر غير موجود');
    expect((await car({ projectId: 'p2' })).body.message).toBe('الإجراء لازم يبقى في نفس مشروع المصدر');
    expect((await car({ ownerId: undefined })).body.message).toBe('الإجراء التصحيحي لازم يبقى ليه مسؤول وموعد');
    expect((await car({ details: { actionType: 'x', action: 'ن' } })).body.message).toBe('اختار نوع الإجراء (تصحيحي ولا وقائي)');
    expect((await car({ details: { actionType: 'preventive', action: ' ' } })).body.message).toBe('اكتب الإجراء المطلوب');
    // المصدر للإجراء التصحيحي بس
    expect((await post(F, { ...base, kind: 'obs', title: 'ن', sourceKind: 'incident', sourceId: incident.id })).body.message).toBe('المصدر للإجراء التصحيحي بس');
    const a = await car({});
    expect([a.status, a.body.number, a.body.sourceKind, a.body.sourceNumber, a.body.details.actionType, a.body.details.verification.result]).toEqual([201, 'CAR-2026-00001', 'incident', incident.number, 'corrective', '']);
    // المصدر بيبيّن إجراءاته، والقايمة بتبيّن رقم المصدر
    const inc = await get(incident.id);
    expect(inc.children.map((c: { kind: string; number: string }) => [c.kind, c.number])).toEqual([['car', 'CAR-2026-00001']]);
    const row = (await t.http().get(`${F}?kind=car`).set(bearer(admin))).body.rows[0];
    expect([row.sourceNumber, row.sourceKindLabel]).toEqual([incident.number, 'حادث']);
    const opts = (await t.http().get(`${F}/form-options`).set(bearer(sq.token))).body;
    expect(opts.carSources.find((s: { id: string }) => s.id === incident.id).rootCause).toBe('مفيش منطقة تخزين محددة');
  });

  it('verification: only while pending, "not effective" sends it back and clears on retry; closing needs "effective"', async () => {
    let c = (await t.http().get(`${F}?kind=car`).set(bearer(admin))).body.rows[0];
    expect((await post(`${F}/${c.id}/verify`, { result: 'effective', rev: c.rev, note: 'تمام' }, sq.token)).body.message).toBe('التحقق بيتسجّل والإجراء «مستني تحقق»');
    c = (await post(`${F}/${c.id}/transition`, { to: 'pending_verification', rev: c.rev })).body;
    expect((await upload(sq.token, c.id)).status).toBe(201);
    expect((await post(`${F}/${c.id}/transition`, { to: 'closed', rev: c.rev, note: 'اتنفّذ' }, sq.token)).body.message).toBe('سجّل التحقق من الفعالية الأول');
    expect((await post(`${F}/${c.id}/verify`, { result: 'effective', rev: c.rev, note: ' ' }, sq.token)).body.message).toBe('اكتب إزاي اتأكدت من الفعالية');
    // مش فعّال: بيرجع «قيد التنفيذ»
    let v = await post(`${F}/${c.id}/verify`, { result: 'not_effective', rev: c.rev, note: 'المواد لسه على الحافة' }, sq.token);
    expect([v.status, v.body.status, v.body.details.verification.result, v.body.details.verification.byName]).toEqual([201, 'in_progress', 'not_effective', 'car_sq']);
    // لما يرجع للتحقق تاني، التحقق القديم مايتحسبش
    c = (await post(`${F}/${c.id}/transition`, { to: 'pending_verification', rev: v.body.rev })).body;
    expect(c.details.verification.result).toBe('not_effective');
    expect((await post(`${F}/${c.id}/transition`, { to: 'closed', rev: c.rev, note: 'ن' }, sq.token)).body.message).toBe('الإجراء طلع مش فعّال — رجّعه «قيد التنفيذ» وعدّل الإجراء');
    c = (await post(`${F}/${c.id}/transition`, { to: 'in_progress', rev: c.rev, note: 'هنزوّد حواجز' })).body;
    expect(c.details.verification.result).toBe('');
    c = (await post(`${F}/${c.id}/transition`, { to: 'pending_verification', rev: c.rev })).body;
    // المصدر مايتقفلش والإجراء مفتوح
    let inc = await get(incident.id);
    inc = (await post(`${F}/${inc.id}/transition`, { to: 'pending_verification', rev: inc.rev })).body;
    expect((await upload(sq.token, inc.id)).status).toBe(201);
    expect((await post(`${F}/${inc.id}/transition`, { to: 'closed', rev: inc.rev, note: 'ن' }, sq.token)).body.message).toBe('فيه 1 إجراء تصحيحي مربوط لسه مفتوح');
    v = await post(`${F}/${c.id}/verify`, { result: 'effective', rev: c.rev, note: 'مفيش مواد على الحواف بعد أسبوع' }, sq.token);
    expect([v.body.status, v.body.details.verification.result]).toEqual(['pending_verification', 'effective']);
    const closed = await post(`${F}/${c.id}/transition`, { to: 'closed', rev: v.body.rev, note: 'اتأكدنا' }, sq.token);
    expect([closed.body.status, closed.body.history.map((h: { action: string }) => h.action)]).toEqual(['closed', ['created', 'status', 'verified', 'status', 'status', 'status', 'verified', 'closed']]);
    // التحقق مايتغيّرش من التعديل، والمصدر المقفول مايتفتحلوش إجراء
    expect((await post(`${F}/${inc.id}/transition`, { to: 'closed', rev: inc.rev, note: 'كل الإجراءات اتقفلت' }, sq.token)).body.status).toBe('closed');
    expect((await post(F, { ...base, kind: 'car', title: 'ن', ownerId: sq.id, dueDate: '2026-11-30', sourceKind: 'incident', sourceId: incident.id, details: { actionType: 'preventive', action: 'ن' } })).body.message).toBe('المصدر مقفول — افتحه الأول');
    expect((await post(`${F}/${incident.id}/verify`, { result: 'effective', rev: 1, note: 'ن' })).body.message).toMatch(/حدّث الصفحة|للإجراء التصحيحي بس/);
  });

  it('edit keeps the verification and the source', async () => {
    const src = (await post(F, { ...base, kind: 'risk', title: 'حفر عميق', details: { activity: 'حفر', hazard: 'انهيار', likelihood: 3, impact: 5 } })).body;
    const c = (await post(F, { ...base, kind: 'car', title: 'تدعيم جوانب الحفر', ownerId: sq.id, dueDate: '2026-12-05', sourceKind: 'risk', sourceId: src.id, details: { actionType: 'preventive', action: 'تدعيم' } })).body;
    const p = (await post(`${F}/${c.id}/transition`, { to: 'pending_verification', rev: c.rev })).body;
    const v = (await post(`${F}/${c.id}/verify`, { result: 'effective', rev: p.rev, note: 'اتفحص' }, sq.token)).body;
    const u = await t.http().patch(`${F}/${c.id}`).set(bearer(admin)).send({ ...base, kind: 'car', title: 'تدعيم جوانب الحفر بالخشب', ownerId: sq.id, dueDate: '2026-12-05', rev: v.rev, sourceKind: 'obs', sourceId: 'x', details: { actionType: 'preventive', action: 'تدعيم بالخشب', verification: { result: '' } } });
    expect([u.status, u.body.details.verification.result, u.body.sourceId, u.body.details.action]).toEqual([200, 'effective', src.id, 'تدعيم بالخشب']);
  });
});
