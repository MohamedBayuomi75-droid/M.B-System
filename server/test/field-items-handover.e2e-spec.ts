import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';
import { png } from '../src/files/file-fixtures.spec-helper';

/**
 * 9.5 — محاضر الاستلام (DEC-0146 د-1، د-5): النوع (ابتدائي / نهائي) والحاضرين والنتيجة، وكل ملاحظة بند متابعة بيتقفل بدليل،
 * والمحضر مايتقفلش وملاحظاته مفتوحة؛ والتحذير على خطوات التسليم في مسار المشروع (تحذير مش منع) في نطاق المشاريع.
 */
describe('9.5 handover records and the project-path warning', () => {
  let t: TestApp;
  let admin: string;
  let sq: { id: string; token: string };
  let k = 0;
  const F = '/api/v1/field-items';
  const post = (path: string, body: Record<string, unknown>, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `handover-key-${++k}`).send(body);
  const upload = (tok: string, id: string) => t.http().post(`/api/attachments?collection=safety.items&recordId=${id}`).set(bearer(tok)).attach('file', png(), 'دليل.png');
  const get = async (id: string) => (await t.http().get(`${F}/${id}`).set(bearer(admin))).body;
  const check = (step: string, tok = admin, projectId = 'p1') => t.http().get(`${F}/handover-check?projectId=${projectId}&step=${step}`).set(bearer(tok));
  const base = { projectId: 'p1', date: '2026-11-26' };
  const close = async (id: string) => {
    let c = await get(id);
    if (c.status !== 'pending_verification') c = (await post(`${F}/${id}/transition`, { to: 'pending_verification', rev: c.rev })).body;
    expect((await upload(sq.token, id)).status).toBe(201);
    return post(`${F}/${id}/transition`, { to: 'closed', rev: c.rev, note: 'اتصلحت' }, sq.token);
  };

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      { collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { name: 'مشروع الشروق', code: 'PRJ-001' } },
      { collection: 'projects', id: 'p2', op: 'upsert', baseRev: 0, set: { name: 'برج النيل', code: 'PRJ-002' } },
    ] })).status).toBe(200);
    sq = await newUser(t, admin, 'ho_sq', 'safetyQuality', { projectScope: ['p1'] });
  });
  afterAll(async () => t?.close());

  it('record: type, result rules, each remark opens a follow-up once, closes after them', async () => {
    expect((await check('prelim_hand')).body.warning).toBe('مفيش محضر استلام الابتدائي مسجّل للمشروع');
    const ho = (details: Record<string, unknown>) => post(F, { ...base, kind: 'handover', title: 'الاستلام الابتدائي', ownerId: sq.id, dueDate: '2026-12-10', details });
    expect((await ho({})).body.message).toBe('اختار نوع الاستلام (ابتدائي ولا نهائي)');
    expect((await ho({ handoverType: 'preliminary', result: 'accepted_with_remarks' })).body.message).toBe('الاستلام بملاحظات لازم يبقى فيه ملاحظة واحدة على الأقل');
    const a = await ho({ handoverType: 'preliminary', attendees: 'المالك، والاستشاري، والمقاول' });
    expect([a.status, a.body.number, a.body.children]).toEqual([201, 'HO-2026-00001', []]);
    expect((await check('prelim_hand')).body.warning).toBe('محضر الاستلام الابتدائي (HO-2026-00001) لسه من غير نتيجة');
    expect((await post(`${F}/${a.body.id}/transition`, { to: 'pending_verification', rev: a.body.rev })).body.message).toBe('سجّل نتيجة الاستلام الأول');
    const u = await t.http().patch(`${F}/${a.body.id}`).set(bearer(admin)).send({ ...base, kind: 'handover', title: 'الاستلام الابتدائي', ownerId: sq.id, dueDate: '2026-12-10', rev: a.body.rev,
      details: { handoverType: 'preliminary', attendees: 'المالك، والاستشاري، والمقاول', result: 'accepted_with_remarks', remarks: [{ text: 'تشطيب الدرج', severity: 'major' }, { text: 'دهان باب المدخل', severity: 'minor' }, { text: ' ' }] } });
    expect([u.status, u.body.details.major, u.body.children.map((c: { title: string; kind: string }) => [c.kind, c.title])]).toEqual([200, 1, [['obs', 'تشطيب الدرج'], ['obs', 'دهان باب المدخل']]]);
    const major = await get(u.body.children[0].id);
    expect([major.priority, major.sourceKind, major.sourceNumber, major.owner, major.dueDate]).toEqual(['high', 'handover', 'HO-2026-00001', 'ho_sq', '2026-12-10']);
    // نفس الملاحظات مابتتفتحش تاني
    const u2 = await t.http().patch(`${F}/${a.body.id}`).set(bearer(admin)).send({ ...base, kind: 'handover', title: 'محضر الاستلام الابتدائي', ownerId: sq.id, dueDate: '2026-12-10', rev: u.body.rev,
      details: { ...u.body.details, remarks: u.body.details.remarks.map((x: Record<string, unknown>) => ({ text: x.text, severity: x.severity })) } });
    expect(u2.body.children.length).toBe(2);
    // التحذير: ملاحظة مهمة مفتوحة
    const c1 = (await check('prelim_hand')).body;
    expect([c1.warning, c1.openRemarks, c1.record.number]).toEqual(['فيه 1 ملاحظة مهمة من محضر الاستلام الابتدائي (HO-2026-00001) لسه مفتوحة', { major: 1, minor: 1 }, 'HO-2026-00001']);
    // المحضر مايتقفلش والملاحظات مفتوحة
    let h = (await post(`${F}/${a.body.id}/transition`, { to: 'pending_verification', rev: u2.body.rev })).body;
    expect((await upload(sq.token, a.body.id)).status).toBe(201);
    expect((await post(`${F}/${a.body.id}/transition`, { to: 'closed', rev: h.rev, note: 'ن' }, sq.token)).body.message).toBe('فيه 2 ملاحظة من المحضر لسه مفتوحة');
    expect((await close(major.id)).body.status).toBe('closed');
    // المهمة اتقفلت: مفيش تحذير (البسيطة لسه مفتوحة)
    const c2 = (await check('prelim_hand')).body;
    expect([c2.warning, c2.openRemarks]).toEqual([null, { major: 0, minor: 1 }]);
    expect((await close(u.body.children[1].id)).body.status).toBe('closed');
    h = await get(a.body.id);
    expect((await post(`${F}/${a.body.id}/transition`, { to: 'closed', rev: h.rev, note: 'كل الملاحظات اتقفلت' }, sq.token)).body.status).toBe('closed');
  });

  it('final step: rejected record warns; scope and permissions', async () => {
    const f = await post(F, { ...base, kind: 'handover', title: 'الاستلام النهائي', details: { handoverType: 'final', result: 'rejected', remarks: [{ text: 'تسريب في السطح', severity: 'major' }] } });
    expect(f.status).toBe(201);
    expect((await check('final_hand')).body.warning).toBe('محضر الاستلام النهائي (HO-2026-00002) نتيجته «مرفوض»');
    expect((await check('final_hand', sq.token)).status).toBe(200);
    expect((await check('final_hand', sq.token, 'p2')).status).toBe(404);
    expect((await check('other_step')).status).toBe(400);
    const acc = (await newUser(t, admin, 'ho_viewer', 'viewer')).token; // المشاريع للعرض
    expect((await check('prelim_hand', acc)).body.warning).toBe(null);
  });
});
