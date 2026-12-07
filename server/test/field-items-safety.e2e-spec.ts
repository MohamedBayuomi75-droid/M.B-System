import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';
import { png } from '../src/files/file-fixtures.spec-helper';

/**
 * 9.2 — السلامة (DEC-0146 د-1، د-4): الحادث بنوعه ومصابينه والمعدة والتحقيق (مايروحش للتحقق من غير السبب المباشر والجذري)،
 * والخطر بمصفوفة 5×5 (الدرجة والمستوى والأولوية تلقائي، والدرجة بعد الإجراءات مش أعلى من قبلها)، والتفتيش بقايمة الفحص
 * (كل «مش مطابق» بيفتح ملاحظة متابعة مربوطة، والتفتيش مايتقفلش وهي مفتوحة).
 */
describe('9.2 safety: incidents, risks, inspections', () => {
  let t: TestApp;
  let admin: string;
  let sq: { id: string; token: string };
  let k = 0;
  const F = '/api/v1/field-items';
  const post = (path: string, body: Record<string, unknown>, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `safety-key-${++k}`).send(body);
  const upload = (tok: string, id: string) => t.http().post(`/api/attachments?collection=safety.items&recordId=${id}`).set(bearer(tok)).attach('file', png(), 'دليل.png');
  const base = { projectId: 'p1', date: '2026-11-20' };
  const close = async (id: string, by = sq.token) => {
    let cur = (await t.http().get(`${F}/${id}`).set(bearer(admin))).body;
    if (cur.status !== 'pending_verification') cur = (await post(`${F}/${id}/transition`, { to: 'pending_verification', rev: cur.rev }, by)).body;
    expect((await upload(by, id)).status).toBe(201);
    return post(`${F}/${id}/transition`, { to: 'closed', rev: cur.rev, note: 'اتنفّذ' }, by);
  };

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      { collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { name: 'مشروع الشروق', code: 'PRJ-001' } },
      { collection: 'workers', id: 'w1', op: 'upsert', baseRev: 0, set: { name: 'عامل أول', code: 'WRK-001' } },
      { collection: 'equipment', id: 'q1', op: 'upsert', baseRev: 0, set: { name: 'لودر', code: 'EQ-001' } },
    ] })).status).toBe(200);
    sq = await newUser(t, admin, 'safe_sq', 'safetyQuality', { projectScope: ['p1'] });
  });
  afterAll(async () => t?.close());

  it('incident: type rules, injured from workers, investigation required before verification', async () => {
    const inc = (details: Record<string, unknown>) => post(F, { ...base, kind: 'incident', title: 'سقوط عامل', details });
    expect((await inc({})).body.message).toBe('اختار نوع الحادث');
    expect((await inc({ incidentType: 'injury' })).body.message).toBe('حادث الإصابة لازم يبقى فيه مصاب واحد على الأقل');
    expect((await inc({ incidentType: 'equipment_damage' })).body.message).toBe('اختار المعدة اللي اتضررت');
    const a = await inc({ incidentType: 'injury', injuredWorkers: ['w1', 'ghost'], immediateAction: 'إسعاف' });
    expect([a.status, a.body.number, a.body.details.injured, a.body.details.injuredWorkers]).toEqual([201, 'INC-2026-00001', 1, ['w1']]);
    expect((await post(`${F}/${a.body.id}/transition`, { to: 'pending_verification', rev: a.body.rev })).body.message).toBe('اكتب التحقيق (السبب المباشر والسبب الجذري) الأول');
    const u = await t.http().patch(`${F}/${a.body.id}`).set(bearer(admin)).send({ ...base, kind: 'incident', title: 'سقوط عامل', rev: a.body.rev,
      details: { ...a.body.details, investigation: { directCause: 'سقالة من غير حاجز', rootCause: 'مفيش فحص يومي للسقالات', lessons: 'فحص يومي' } } });
    expect([u.status, u.body.details.investigation.rootCause]).toEqual([200, 'مفيش فحص يومي للسقالات']);
    expect((await close(a.body.id)).body.status).toBe('closed');
  });

  it('risk: 5×5 score, level and priority set automatically; residual not above the initial', async () => {
    const risk = (details: Record<string, unknown>) => post(F, { ...base, kind: 'risk', title: 'العمل على ارتفاع', priority: 'low', details });
    expect((await risk({ activity: 'صب سقف', hazard: 'سقوط', likelihood: 6, impact: 3 })).body.message).toBe('الاحتمال والأثر من 1 لـ 5');
    expect((await risk({ activity: 'صب سقف', hazard: 'سقوط', likelihood: 4, impact: 5, residualLikelihood: 2 })).body.message).toBe('اكتب الاحتمال والأثر بعد الإجراءات الاتنين');
    expect((await risk({ activity: 'صب سقف', hazard: 'سقوط', likelihood: 2, impact: 2, residualLikelihood: 3, residualImpact: 3 })).body.message).toBe('الدرجة بعد الإجراءات مينفعش تبقى أعلى من قبلها');
    const r = await risk({ activity: 'صب سقف', hazard: 'سقوط', likelihood: 4, impact: 5, controls: 'حزام أمان', residualLikelihood: 2, residualImpact: 3 });
    expect([r.status, r.body.number, r.body.details.score, r.body.details.level, r.body.priority, r.body.details.residualScore, r.body.details.residualLevel]).toEqual([201, 'RSK-2026-00001', 20, 'critical', 'critical', 6, 'medium']);
    for (const [l, i, lvl] of [[1, 4, 'low'], [1, 5, 'medium'], [3, 3, 'medium'], [2, 5, 'high'], [4, 4, 'high'], [3, 5, 'high'], [5, 4, 'critical']] as const) {
      expect((await risk({ activity: 'ن', hazard: 'خ', likelihood: l, impact: i })).body.details.level).toBe(lvl);
    }
  });

  it('inspection: every “not compliant” opens a linked follow-up; the inspection stays open until they close', async () => {
    const insp = (checklist: Record<string, unknown>[]) => post(F, { ...base, kind: 'inspection', title: 'تفتيش أسبوعي', ownerId: sq.id, dueDate: '2026-11-27', details: { area: 'الدور الرابع', checklist } });
    expect((await insp([])).body.message).toBe('قايمة الفحص فاضية');
    expect((await insp([{ item: 'الخوذ' }])).body.message).toBe('كل بند في قايمة الفحص لازم ياخد نتيجة');
    expect((await insp([{ item: 'الخوذ', result: 'nok' }])).body.message).toBe('اكتب ملاحظة لكل بند «مش مطابق»');
    const i = await insp([{ item: 'الخوذ', result: 'ok' }, { item: 'السقالات', result: 'nok', note: 'حاجز ناقص' }, { item: 'الطفايات', result: 'na' }]);
    expect([i.status, i.body.number, i.body.details.ok, i.body.details.nok, i.body.children.length]).toEqual([201, 'INS-2026-00001', 1, 1, 1]);
    const child = i.body.children[0];
    expect([child.kind, child.title, child.status]).toEqual(['obs', 'السقالات', 'open']);
    const c = (await t.http().get(`${F}/${child.id}`).set(bearer(admin))).body;
    expect([c.sourceKind, c.sourceId, c.owner, c.dueDate, c.description]).toEqual(['inspection', i.body.id, 'safe_sq', '2026-11-27', 'حاجز ناقص']);
    // تعديل التفتيش: نفس البند مايتفتحلوش متابعة تانية، وبند «مش مطابق» جديد بيتفتحله
    const cur = (await t.http().get(`${F}/${i.body.id}`).set(bearer(admin))).body;
    const u = await t.http().patch(`${F}/${i.body.id}`).set(bearer(admin)).send({ ...base, kind: 'inspection', title: 'تفتيش أسبوعي', ownerId: sq.id, dueDate: '2026-11-27', rev: cur.rev,
      details: { area: 'الدور الرابع', checklist: [{ item: 'الخوذ', result: 'nok', note: 'عامل من غير خوذة' }, { item: 'السقالات', result: 'nok', note: 'حاجز ناقص' }, { item: 'الطفايات', result: 'na' }] } });
    expect([u.status, u.body.children.map((x: { title: string }) => x.title)]).toEqual([200, ['السقالات', 'الخوذ']]);
    // مايتقفلش والمتابعة مفتوحة
    let ii = (await post(`${F}/${i.body.id}/transition`, { to: 'pending_verification', rev: u.body.rev }, sq.token)).body;
    expect((await upload(sq.token, i.body.id)).status).toBe(201);
    expect((await post(`${F}/${i.body.id}/transition`, { to: 'closed', rev: ii.rev, note: 'تمام' }, sq.token)).body.message).toBe('فيه 2 بند متابعة من التفتيش لسه مفتوح');
    for (const x of u.body.children) expect((await close(x.id)).body.status).toBe('closed');
    ii = (await t.http().get(`${F}/${i.body.id}`).set(bearer(admin))).body;
    expect((await post(`${F}/${i.body.id}/transition`, { to: 'closed', rev: ii.rev, note: 'كل المتابعات اتقفلت' }, sq.token)).body.status).toBe('closed');
  });
});
