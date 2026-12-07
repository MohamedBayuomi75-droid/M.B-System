import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';
import { png } from '../src/files/file-fixtures.spec-helper';

/**
 * 9.4 — الجودة (DEC-0146 د-1): طلب الفحص بالبند والموقع والنتيجة (مقبول / بملاحظات / مرفوض)، و«مرفوض» بيفتح «عدم مطابقة» مربوطة مرة واحدة؛
 * وعدم المطابقة بالمواصفة والقرار والتكلفة التقريبية، ومنها إجراء تصحيحي؛ ومفيش تحقق ولا إغلاق من غير النتيجة / القرار، ولا إغلاق والمربوط مفتوح.
 */
describe('9.4 quality: inspection requests and non-conformance', () => {
  let t: TestApp;
  let admin: string;
  let sq: { id: string; token: string };
  let k = 0;
  const F = '/api/v1/field-items';
  const post = (path: string, body: Record<string, unknown>, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `quality-key-${++k}`).send(body);
  const upload = (tok: string, id: string) => t.http().post(`/api/attachments?collection=safety.items&recordId=${id}`).set(bearer(tok)).attach('file', png(), 'دليل.png');
  const get = async (id: string) => (await t.http().get(`${F}/${id}`).set(bearer(admin))).body;
  const base = { projectId: 'p1', date: '2026-11-21' };
  const toPending = async (id: string) => { const c = await get(id); return post(`${F}/${id}/transition`, { to: 'pending_verification', rev: c.rev }); };
  const close = async (id: string) => {
    let c = await get(id);
    if (c.status !== 'pending_verification') c = (await toPending(id)).body;
    expect((await upload(sq.token, id)).status).toBe(201);
    return post(`${F}/${id}/transition`, { to: 'closed', rev: c.rev, note: 'تمام' }, sq.token);
  };

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [{ collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { name: 'مشروع الشروق', code: 'PRJ-001' } }] })).status).toBe(200);
    sq = await newUser(t, admin, 'q_sq', 'safetyQuality', { projectScope: ['p1'] });
  });
  afterAll(async () => t?.close());

  it('inspection request: element and result rules; no verification without a result; accepted closes', async () => {
    const ir = (details: Record<string, unknown>) => post(F, { ...base, kind: 'ir', title: 'فحص حديد سقف الدور الرابع', ownerId: sq.id, dueDate: '2026-11-24', details });
    expect((await ir({ location: 'الدور الرابع' })).body.message).toBe('اكتب البند المطلوب فحصه');
    expect((await ir({ element: 'حديد السقف', result: 'maybe' })).body.message).toBe('نتيجة الفحص غير معروفة');
    expect((await ir({ element: 'حديد السقف', result: 'accepted_with_comments' })).body.message).toBe('اكتب ملاحظات الفحص');
    const a = await ir({ element: 'حديد السقف', location: 'الدور الرابع' });
    expect([a.status, a.body.number, a.body.details.result, a.body.children]).toEqual([201, 'IR-2026-00001', '', []]);
    expect((await toPending(a.body.id)).body.message).toBe('سجّل نتيجة الفحص الأول');
    const u = await t.http().patch(`${F}/${a.body.id}`).set(bearer(admin)).send({ ...base, kind: 'ir', title: 'فحص حديد سقف الدور الرابع', ownerId: sq.id, dueDate: '2026-11-24', rev: a.body.rev,
      details: { element: 'حديد السقف', location: 'الدور الرابع', result: 'accepted' } });
    expect([u.status, u.body.details.result, u.body.children]).toEqual([200, 'accepted', []]);
    expect((await close(a.body.id)).body.status).toBe('closed');
  });

  it('rejected request opens one linked NCR; NCR needs a disposition; CAR from the NCR; closing waits for the linked items', async () => {
    const r = await post(F, { ...base, kind: 'ir', title: 'فحص شدة عمود', priority: 'low', ownerId: sq.id, dueDate: '2026-11-25', details: { element: 'شدة العمود C3', result: 'rejected', resultNote: 'الشدة مش رأسية' } });
    expect([r.status, r.body.number, r.body.children.map((c: { kind: string; number: string }) => [c.kind, c.number])]).toEqual([201, 'IR-2026-00002', [['ncr', 'NCR-2026-00001']]]);
    const ncr = await get(r.body.children[0].id);
    expect([ncr.title, ncr.description, ncr.sourceKind, ncr.sourceNumber, ncr.owner, ncr.dueDate, ncr.priority]).toEqual(['عدم مطابقة: شدة العمود C3', 'الشدة مش رأسية', 'ir', 'IR-2026-00002', 'q_sq', '2026-11-25', 'medium']);
    // التعديل مابيفتحش عدم مطابقة تانية
    const ir = await get(r.body.id);
    const u = await t.http().patch(`${F}/${ir.id}`).set(bearer(admin)).send({ ...base, kind: 'ir', title: 'فحص شدة العمود C3', priority: 'low', ownerId: sq.id, dueDate: '2026-11-25', rev: ir.rev,
      details: { element: 'شدة العمود C3', result: 'rejected', resultNote: 'الشدة مش رأسية — 2 سم' } });
    expect([u.status, u.body.children.length, u.body.details.ncrId]).toEqual([200, 1, ncr.id]);
    // عدم المطابقة: القرار والتكلفة
    const nu = (details: Record<string, unknown>) => t.http().patch(`${F}/${ncr.id}`).set(bearer(admin)).send({ ...base, kind: 'ncr', title: ncr.title, description: ncr.description, priority: 'medium', ownerId: sq.id, dueDate: '2026-11-25', rev: ncr.rev, details });
    expect((await nu({ disposition: 'burn' })).body.message).toBe('القرار غير معروف');
    expect((await nu({ disposition: 'rework', estimatedCost: -5 })).body.message).toBe('التكلفة التقريبية رقم مش سالب');
    expect((await toPending(ncr.id)).body.message).toBe('اختار القرار (إصلاح، أو إعادة تنفيذ، أو قبول كما هو، أو رفض) الأول');
    const n2 = await nu({ spec: 'انحراف رأسي أقصى 5 مم', disposition: 'rework', estimatedCost: 1500 });
    expect([n2.status, n2.body.details.disposition, n2.body.details.estimatedCost]).toEqual([200, 'rework', 1500]);
    // إجراء تصحيحي من عدم المطابقة
    const car = await post(F, { ...base, kind: 'car', title: 'مراجعة الشدات قبل الصب', ownerId: sq.id, dueDate: '2026-11-28', sourceKind: 'ncr', sourceId: ncr.id, details: { actionType: 'preventive', action: 'فحص رأسية كل الشدات' } });
    expect([car.status, car.body.sourceNumber]).toEqual([201, 'NCR-2026-00001']);
    // طلب الفحص مايتقفلش وعدم المطابقة مفتوحة، وهي مش بتتقفل والإجراء مفتوح
    let irr = (await toPending(ir.id)).body;
    expect((await upload(sq.token, ir.id)).status).toBe(201);
    expect((await post(`${F}/${ir.id}/transition`, { to: 'closed', rev: irr.rev, note: 'ن' }, sq.token)).body.message).toBe('فيه 1 عدم مطابقة مربوطة لسه مفتوحة');
    let nn = (await toPending(ncr.id)).body;
    expect((await upload(sq.token, ncr.id)).status).toBe(201);
    expect((await post(`${F}/${ncr.id}/transition`, { to: 'closed', rev: nn.rev, note: 'ن' }, sq.token)).body.message).toBe('فيه 1 إجراء تصحيحي مربوط لسه مفتوح');
    let c = (await toPending(car.body.id)).body;
    c = (await post(`${F}/${c.id}/verify`, { result: 'effective', rev: c.rev, note: 'اتراجعت' }, sq.token)).body;
    expect((await close(c.id)).body.status).toBe('closed');
    nn = await get(ncr.id);
    expect((await post(`${F}/${ncr.id}/transition`, { to: 'closed', rev: nn.rev, note: 'اتعادت الشدة' }, sq.token)).body.status).toBe('closed');
    irr = await get(ir.id);
    expect((await post(`${F}/${ir.id}/transition`, { to: 'closed', rev: irr.rev, note: 'اتقفلت عدم المطابقة' }, sq.token)).body.status).toBe('closed');
  });

  it('a standalone NCR can be registered without a request', async () => {
    const n = await post(F, { ...base, kind: 'ncr', title: 'خرسانة ضعيفة', description: 'مكعبات 7 أيام أقل من المطلوب', details: { spec: 'C30', disposition: '', estimatedCost: '' } });
    expect([n.status, n.body.number, n.body.sourceKind, n.body.details.estimatedCost]).toEqual([201, 'NCR-2026-00002', null, null]);
  });
});
