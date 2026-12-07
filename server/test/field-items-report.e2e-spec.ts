import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';
import { png } from '../src/files/file-fixtures.spec-helper';

/** 9.6 — تقرير المشروع: المفتوح والمستني تحقق والمتأخر والمقفول ومتوسط أيام الإغلاق لكل مشروع ونوع، بالفلاتر ونطاق المشاريع */
describe('9.6 project report', () => {
  let t: TestApp;
  let admin: string;
  let sq: { id: string; token: string };
  let k = 0;
  const F = '/api/v1/field-items';
  const post = (path: string, body: Record<string, unknown>, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `report-key-${++k}`).send(body);
  const report = (qs = '', tok = admin) => t.http().get(`${F}/report${qs}`).set(bearer(tok));

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      { collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { name: 'أ مشروع الشروق', code: 'PRJ-001' } },
      { collection: 'projects', id: 'p2', op: 'upsert', baseRev: 0, set: { name: 'ب برج النيل', code: 'PRJ-002' } },
    ] })).status).toBe(200);
    sq = await newUser(t, admin, 'rep_sq', 'safetyQuality', { projectScope: ['p1'] });
    const obs = (projectId: string, date: string, dueDate = '') => post(F, { kind: 'obs', projectId, date, title: 'ملاحظة', dueDate });
    const a = (await obs('p1', '2026-11-20')).body; // هتتقفل بعد 5 أيام
    await obs('p1', '2026-11-21', '2026-11-22'); // متأخرة
    const c = (await obs('p1', '2026-11-22')).body; // مستني تحقق
    await obs('p2', '2026-10-05');
    await post(F, { kind: 'risk', projectId: 'p1', date: '2026-11-23', title: 'خطر', details: { activity: 'ن', hazard: 'خ', likelihood: 2, impact: 2 } });
    await post(`${F}/${c.id}/transition`, { to: 'pending_verification', rev: c.rev });
    const p = (await post(`${F}/${a.id}/transition`, { to: 'pending_verification', rev: a.rev })).body;
    expect((await t.http().post(`/api/attachments?collection=safety.items&recordId=${a.id}`).set(bearer(sq.token)).attach('file', png(), 'دليل.png')).status).toBe(201);
    expect((await post(`${F}/${a.id}/transition`, { to: 'closed', rev: p.rev, note: 'تمام' }, sq.token)).body.status).toBe('closed');
    await t.ds.query(`UPDATE field_items SET closed_at = '2026-11-25T10:00:00+02:00' WHERE id = $1`, [a.id]);
  });
  afterAll(async () => t?.close());

  it('per project and kind, totals, average closing days', async () => {
    const r = (await report()).body;
    expect(r.rows.map((x: Record<string, unknown>) => [x.project, x.kind, x.total, x.open, x.pending, x.overdue, x.closed, x.avgCloseDays])).toEqual([
      ['أ مشروع الشروق', 'obs', 3, 1, 1, 1, 1, 5],
      ['أ مشروع الشروق', 'risk', 1, 1, 0, 0, 0, null],
      ['ب برج النيل', 'obs', 1, 1, 0, 0, 0, null],
    ]);
    expect(r.byKind.map((x: Record<string, unknown>) => [x.kind, x.total, x.kindLabel])).toEqual([['obs', 4, 'ملاحظة ميدانية'], ['risk', 1, 'خطر']]);
    expect(r.byProject.map((x: Record<string, unknown>) => [x.projectId, x.total])).toEqual([['p1', 4], ['p2', 1]]);
    expect(r.totals).toEqual({ total: 5, open: 3, pending: 1, overdue: 1, closed: 1, avgCloseDays: 5 });
  });

  it('reconciles with the register (cards and list) for every project', async () => {
    const r = (await report()).body;
    for (const p of [...r.byProject, { projectId: '', ...r.totals }]) {
      const l = (await t.http().get(`${F}${p.projectId ? `?projectId=${p.projectId}` : ''}`).set(bearer(admin))).body;
      const c = l.cards;
      expect([p.total, p.open, p.pending, p.overdue, p.closed]).toEqual([l.rows.length, c.open, c.pendingVerification, c.overdue, c.closed]);
    }
    expect(r.rows.reduce((s: number, x: { total: number }) => s + x.total, 0)).toBe(r.totals.total);
  });

  it('filters and scope', async () => {
    expect((await report('?projectId=p2')).body.totals.total).toBe(1);
    expect((await report('?from=2026-11-01&to=2026-11-21')).body.totals.total).toBe(2);
    expect((await report('', sq.token)).body.byProject.map((x: { projectId: string }) => x.projectId)).toEqual(['p1']);
    expect((await report('?from=bad')).status).toBe(400);
    const viewer = (await newUser(t, admin, 'rep_viewer', 'viewer')).token;
    expect((await report('', viewer)).body.totals.total).toBe(5); // العارض بيشوف كل الصفحات للقراءة (زي 9.1)
  });
});
