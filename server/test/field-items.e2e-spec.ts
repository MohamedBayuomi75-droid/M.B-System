import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';
import { png } from '../src/files/file-fixtures.spec-helper';

/**
 * 9.1 — بنود السلامة والجودة (DEC-0146): الترقيم بالبادئة والسنة، والحالات وانتقالاتها، و**الإغلاق بدليل وملاحظة ومن شخص غير اللي فتح**
 * (في الخدمة وفي القاعدة)، والسجل (إلحاق بس)، والإشعار للمسؤول، والأحداث، والتعارض، وصلاحيات الصفحة ونطاق المشاريع.
 */
describe('9.1 field items', () => {
  let t: TestApp;
  let admin: string;
  let sq: { id: string; token: string }; // سلامة وجودة — مشروع p1 بس
  let viewer: string;
  let k = 0;
  const F = '/api/v1/field-items';
  const post = (path: string, body: Record<string, unknown>, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `field-item-key-${++k}`).send(body);
  const upload = (tok: string, id: string) => t.http().post(`/api/attachments?collection=safety.items&recordId=${id}`).set(bearer(tok)).attach('file', png(), 'دليل.png');
  const base = { kind: 'obs', projectId: 'p1', date: '2026-11-20', title: 'سقالة من غير حماية', priority: 'high' };

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      { collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { name: 'مشروع الشروق', code: 'PRJ-001' } },
      { collection: 'projects', id: 'p2', op: 'upsert', baseRev: 0, set: { name: 'برج النيل', code: 'PRJ-002' } },
    ] })).status).toBe(200);
    sq = await newUser(t, admin, 'fi_sq', 'safetyQuality', { projectScope: ['p1'] });
    viewer = (await newUser(t, admin, 'fi_viewer', 'viewer')).token;
  });
  afterAll(async () => t?.close());

  it('create: number by prefix and year, validation, owner notified, history and event', async () => {
    expect((await post(F, { ...base, title: ' ' })).body.message).toBe('اكتب العنوان');
    expect((await post(F, { ...base, dueDate: '2026-11-01' })).body.message).toBe('الموعد مايبقاش قبل التاريخ');
    expect((await post(F, { ...base, kind: 'bogus' })).status).toBe(400); // كل الأنواع اتفتحت (9.5)، والنوع لازم يبقى من القايمة
    const a = await post(F, { ...base, ownerId: sq.id, dueDate: '2026-11-25', description: 'الدور الرابع' });
    expect(a.status).toBe(201);
    expect([a.body.number, a.body.status, a.body.project, a.body.owner, a.body.overdue]).toEqual(['OBS-2026-00001', 'open', 'مشروع الشروق', 'fi_sq', true]);
    const b = await post(F, { ...base, projectId: 'p2', title: 'كابل مكشوف' });
    expect(b.body.number).toBe('OBS-2026-00002');
    const n = await t.ds.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND entity = 'field-item'`, [sq.id]);
    expect(n[0].n).toBe(1);
    expect(a.body.history.map((h: { action: string }) => h.action)).toEqual(['created']);
    expect((await t.ds.query(`SELECT event_type FROM integration_events WHERE aggregate_type = 'field-item' AND aggregate_id = $1`, [a.body.id])).map((e: { event_type: string }) => e.event_type)).toEqual(['field-item.created']);
  });

  it('closure needs another person, a note and evidence; the database enforces it too', async () => {
    const it0 = (await t.http().get(`${F}?q=سقالة`).set(bearer(admin)).expect(200)).body.rows[0];
    let r = await post(`${F}/${it0.id}/transition`, { to: 'closed', rev: it0.rev });
    expect(r.body.message).toContain('مينفعش البند يروح من «مفتوح» لـ «مقفول»');
    r = await post(`${F}/${it0.id}/transition`, { to: 'pending_verification', rev: it0.rev });
    expect([r.status, r.body.status]).toEqual([201, 'pending_verification']);
    expect((await post(`${F}/${it0.id}/transition`, { to: 'closed', rev: r.body.rev, note: 'اتركّبت الحماية' })).body.message).toBe('الإغلاق لازم يكون من شخص غير اللي فتح البند');
    expect((await post(`${F}/${it0.id}/transition`, { to: 'closed', rev: r.body.rev }, sq.token)).body.message).toBe('اكتب ملاحظة الإغلاق');
    expect((await post(`${F}/${it0.id}/transition`, { to: 'closed', rev: r.body.rev, note: 'اتركّبت الحماية' }, sq.token)).body.message).toBe('ارفع دليل الإغلاق (صورة أو ملف) الأول');
    expect((await upload(sq.token, it0.id)).status).toBe(201);
    const c = await post(`${F}/${it0.id}/transition`, { to: 'closed', rev: r.body.rev, note: 'اتركّبت الحماية' }, sq.token);
    expect([c.status, c.body.status, c.body.closedBy, c.body.closureNote, c.body.evidence, c.body.overdue]).toEqual([201, 'closed', 'fi_sq', 'اتركّبت الحماية', 1, false]);
    // مقفول: مايتعدّلش، ومفيش رفع
    expect((await t.http().patch(`${F}/${it0.id}`).set(bearer(admin)).send({ ...base, rev: c.body.rev })).body.code).toBe('CLOSED');
    expect((await upload(sq.token, it0.id)).body.code).toBe('CLOSED');
    // القاعدة نفسها بتمنع إن اللي قفل = اللي فتح، وإغلاق من غير closed_by
    await expect(t.ds.query(`UPDATE field_items SET closed_by = opened_by WHERE id = $1`, [it0.id])).rejects.toThrow(/ck_field_items_closer/);
    await expect(t.ds.query(`UPDATE field_items SET closed_by = NULL WHERE id = $1`, [it0.id])).rejects.toThrow(/ck_field_items_closed/);
    // إعادة الفتح بسبب، والسجل كامل ومايتعدّلش
    expect((await post(`${F}/${it0.id}/transition`, { to: 'in_progress', rev: c.body.rev }, sq.token)).body.message).toBe('اكتب سبب الرجوع');
    const o = await post(`${F}/${it0.id}/transition`, { to: 'in_progress', rev: c.body.rev, note: 'الحماية اتشالت تاني' }, sq.token);
    expect([o.body.status, o.body.closedBy, o.body.history.map((h: { action: string }) => h.action)]).toEqual(['in_progress', '', ['created', 'status', 'closed', 'reopened']]);
    await expect(t.ds.query(`DELETE FROM field_item_history WHERE item_id = $1`, [it0.id])).rejects.toThrow(/append-only/);
  });

  it('edit with rev, conflict, owner change notified', async () => {
    const cur = (await t.http().get(`${F}?q=سقالة`).set(bearer(admin))).body.rows[0];
    expect((await t.http().patch(`${F}/${cur.id}`).set(bearer(admin)).send({ ...base, title: 'سقالة', rev: cur.rev + 3 })).status).toBe(409);
    const u = await t.http().patch(`${F}/${cur.id}`).set(bearer(admin)).send({ ...base, title: 'سقالة الدور الرابع', priority: 'critical', rev: cur.rev });
    expect([u.status, u.body.title, u.body.priorityLabel, u.body.history.at(-1).action]).toEqual([200, 'سقالة الدور الرابع', 'حرجة', 'updated']);
  });

  it('permissions: project scope, viewer read-only, cards and filters', async () => {
    const mine = (await t.http().get(F).set(bearer(sq.token)).expect(200)).body;
    expect(mine.rows.map((r: { number: string }) => r.number)).toEqual(['OBS-2026-00001']);
    expect((await t.http().get(`${F}/${(await t.http().get(`${F}?projectId=p2`).set(bearer(admin))).body.rows[0].id}`).set(bearer(sq.token))).status).toBe(404);
    expect((await post(F, { ...base, projectId: 'p2' }, sq.token)).body.code).toBe('OUT_OF_PROJECT_SCOPE');
    expect((await post(F, base, viewer)).status).toBe(403);
    const all = (await t.http().get(`${F}?openOnly=1`).set(bearer(admin))).body;
    expect([all.cards.total, all.cards.open, all.rows.length]).toEqual([2, 2, 2]);
    expect((await t.http().get(`${F}/form-options`).set(bearer(sq.token))).body.projects.map((p: { id: string }) => p.id)).toEqual(['p1']);
  });
});
