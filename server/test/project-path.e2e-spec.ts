import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** backlog #14: مسار المشروع التفاعلي (الخطوات والمناقصة) — بيانات اختبار */
describe('backlog #14: project path', () => {
  let t: TestApp;
  let admin: string;
  let viewer: string;
  const P = '/api/v1/projects';
  const view = async (tok: string, id: string) => t.http().get(`${P}/${id}/path`).set(bearer(tok));
  const act = async (tok: string, id: string, body: Record<string, unknown>) => {
    const cur = (await view(admin, id)).body;
    return t.http().post(`${P}/${id}/path`).set(bearer(tok)).send({ rev: cur.rev, ...body });
  };
  const step = (b: { stages: { steps: { key: string; status: string }[] }[] }, k: string) => b.stages.flatMap((s) => s.steps).find((x) => x.key === k)!;

  /** مستند لكل خطوة في المشروع (شرط الإتمام) */
  const attachAll = async (id: string) => {
    const v = (await t.http().get(`/api/v1/projects/${id}/path`).set(bearer(admin)).expect(200)).body;
    for (const s of v.stages.flatMap((x: { steps: { key: string }[] }) => x.steps)) {
      await t.http().post(`/api/attachments?collection=project-steps&recordId=${encodeURIComponent(`${id}:${s.key}`)}`).set(bearer(admin)).attach('file', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), 'doc.png').expect(201);
    }
  };

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    viewer = (await newUser(t, admin, 'pp_viewer', 'viewer')).token;
    expect((await sync(t, admin, { changes: [
      { collection: 'projects', id: 'pp1', op: 'upsert', baseRev: 0, set: { id: 'pp1', code: 'PRJ-001', name: 'مشروع المسار', status: 'تجهيز المستندات', budget: 10 } },
      { collection: 'projects', id: 'pp2', op: 'upsert', baseRev: 0, set: { id: 'pp2', code: 'PRJ-002', name: 'مشروع مرفوض', status: 'المناقصة وترسية المشروع' } },
    ] })).status).toBe(200);
    for (const id of ['pp1', 'pp2']) await attachAll(id);
  });
  afterAll(async () => t?.close());

  it('permissions + rev + validation', async () => {
    expect((await view(viewer, 'pp1')).status).toBe(200);
    expect((await act(viewer, 'pp1', { action: 'start', stepKey: 'initial_insurance' })).status).toBe(403);
    expect((await view(admin, 'nope')).status).toBe(404);
    const cur = (await view(admin, 'pp1')).body;
    expect((await t.http().post(`${P}/pp1/path`).set(bearer(admin)).send({ rev: cur.rev + 5, action: 'start', stepKey: 'initial_insurance' })).status).toBe(409);
    expect((await act(admin, 'pp1', { action: 'bogus' })).status).toBe(400);
    expect((await act(admin, 'pp1', { action: 'complete', stepKey: 'zzz' })).body.code).toBe('UNKNOWN_STEP');
  });

  it('gate: cannot enter a later stage while earlier mandatory steps are pending; skip needs a reason', async () => {
    const g = await act(admin, 'pp1', { action: 'start', stepKey: 'guarantee_letter' });
    expect([g.status, g.body.code]).toEqual([400, 'STAGE_GATE']);
    expect((await act(admin, 'pp1', { action: 'skip', stepKey: 'initial_insurance', reason: ' ' })).body.code).toBe('REASON_REQUIRED');
    const s = await act(admin, 'pp1', { action: 'skip', stepKey: 'initial_insurance', reason: 'مش مطلوب' });
    expect(s.status).toBe(201);
    expect(step(s.body, 'initial_insurance').status).toBe('skipped');
    expect(s.body.history[0]).toMatchObject({ action: 'تخطي خطوة', stepKey: 'initial_insurance' });
  });

  it('tender: stance step needs accept; accept completes + advances; reopen goes back', async () => {
    const first = (await view(admin, 'pp2')).body;
    expect(first.stageKey).toBe('tender');
    const stanceKey = first.stages.find((s: { key: string }) => s.key === 'tender').steps.find((x: { stance: boolean }) => x.stance).key;
    const gated = await act(admin, 'pp2', { action: 'complete', stepKey: stanceKey });
    expect(gated.body.code).toBe('STAGE_GATE');
    for (const stageKey of ['study', 'docs']) expect((await act(admin, 'pp2', { action: 'skipStage', stageKey, reason: 'مش مطلوب' })).status).toBe(201);
    const c = await act(admin, 'pp2', { action: 'complete', stepKey: stanceKey });
    expect([c.status, c.body.code]).toEqual([400, 'MISSING_REQUIREMENTS']);
    expect((await act(admin, 'pp2', { action: 'skip', stepKey: stanceKey, reason: 'x' })).body.code).toBe('STANCE_STEP');
    expect((await act(admin, 'pp2', { action: 'reject', stepKey: stanceKey, reason: '' })).body.code).toBe('REASON_REQUIRED');
    const r = await act(admin, 'pp2', { action: 'reject', stepKey: stanceKey, reason: 'سعر أعلى' });
    expect(r.status).toBe(201);
    expect([r.body.tenderStance, r.body.status]).toEqual(['rejected', 'ملغي']);
    expect((await act(admin, 'pp2', { action: 'start', stepKey: 'guarantee_letter' })).body.code).toBe('TENDER_REJECTED');
    const re = await act(admin, 'pp2', { action: 'reopen', stepKey: stanceKey, note: 'اتفتح' });
    expect([re.body.tenderStance, re.body.status]).toEqual(['', 'المناقصة وترسية المشروع']);
    const a = await act(admin, 'pp2', { action: 'accept', stepKey: stanceKey, note: 'تمت الترسية' });
    expect(a.status).toBe(201);
    expect(a.body.tenderStance).toBe('accepted');
    expect(step(a.body, stanceKey).status).toBe('done');
    const p = (await t.http().get(`${P}/pp2`).set(bearer(admin))).body;
    expect(p.pathHistory.length).toBeGreaterThan(2);
  });

  it('step data: dates validated, saved with history', async () => {
    const bad = await act(admin, 'pp1', { action: 'data', stepKey: 'tech_envelopes', data: { startDate: '2026-02-10', endDate: '2026-02-01' } });
    expect(bad.body.code).toBe('BAD_DATES');
    const ok = await act(admin, 'pp1', { action: 'data', stepKey: 'tech_envelopes', data: { dueDate: '2026-03-01', responsible: 'أحمد', notes: 'ن' } });
    expect(ok.status).toBe(201);
    expect(step(ok.body, 'tech_envelopes')).toMatchObject({ dueDate: '2026-03-01', responsible: 'أحمد' });
  });
});
