import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** «تفاصيل المشروع»: دفتر حركات مجموعه = تكلفة الداشبورد بالظبط، والأشخاص بتاريخ انضمامهم، والسلف برّه التكلفة. بيانات صناعية. */
describe('project details API', () => {
  let t: TestApp;
  let admin: string;
  const URL = '/api/v1/project-cost/details';
  const P = 'مشروع الشروق';
  const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
  const get = async (id = 'pA', q = '', tok = admin) => (await t.http().get(`${URL}/${id}${q}`).set(bearer(tok)).expect(200)).body;
  const sumOf = (rows: { amount: string }[]) => Math.round(rows.reduce((a, r) => a + Number(r.amount), 0) * 1e6) / 1e6;

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      up('projects', 'pA', { code: 'PRJ-001', name: P, status: 'active', budget: 1000, value: 5000 }),
      up('workers', 'w1', { code: 'WRK-001', name: 'عامل أول', status: 'active', dailyWage: 300 }),
      up('workers', 'w2', { code: 'WRK-002', name: 'عامل متعين', status: 'active', dailyWage: 100, project: P, projectSince: '2026-02-01' }),
      up('supervisors', 's1', { code: 'SUP-001', name: 'سامي المشرف', status: 'active', dailyWage: 400 }),
      up('employees', 'e1', { code: 'EMP-001', name: 'مهندس سيد', status: 'active', project: P, position: 'مهندس موقع', projectSince: '2026-01-10' }),
      up('equipment', 'q1', { code: 'EQ-001', name: 'لودر', status: 'active', dailyCost: 1000 }),
      up('equipmentDaily', 'ed1', { equipmentId: 'q1', date: '2026-03-02', days: 1, project: P }),
      up('workerAttendance', 'a1', { personType: 'worker', personId: 'w1', workerId: 'w1', date: '2026-03-01', status: 'present', days: 1.5, dayWage: 300, project: P, deduction: 0 }),
      up('workerAttendance', 'a2', { personType: 'worker', personId: 'w1', workerId: 'w1', date: '2026-04-01', status: 'present', days: 1, dayWage: 300, project: P, deduction: 0 }),
      up('workerAttendance', 'a3', { personType: 'supervisor', personId: 's1', supervisorId: 's1', workerId: '', date: '2026-03-01', status: 'present', days: 1, dayWage: 400, project: P, deduction: 0 }),
      up('expenses', 'x1', { date: '2026-03-07', project: P, lines: [{ item: 'شاي', amount: 40 }, { item: 'مياه', amount: 60 }] }),
      up('expenses', 'x2', { date: '2026-03-08', project: P, personKind: 'worker', personId: 'w1', amount: 50, notes: 'سلفة' }),
      up('ledger.suppliers', 'sp1', { name: 'مورد' }),
      up('ledger.invoices', 'i1', { supplierId: 'sp1', invoiceNo: 'F-1', date: '2026-03-12', project: P, baseValue: 100, vat: 14, stampDuty: 0, totalInvoice: 114, withheld: 4, netInvoice: 110, isReturn: false }),
      up('costs', 'c1', { personKind: 'worker', personId: 'w1', date: '2026-03-03', amount: 75, item: 'مواصلات', project: P, section: '', notes: '', extraFields: [] }),
    ] })).status).toBe(200);
  });
  afterAll(async () => t?.close());

  it('ledger adds up to the dashboard cost, and advances stay outside it', async () => {
    const d = await get();
    const report = (await t.http().get('/api/v1/reports/projects?projectId=pA').set(bearer(admin)).expect(200)).body.rows[0];
    expect(d.can.costs).toBe(true);
    expect(sumOf(d.ledger)).toBe(Number(d.totals.total));
    expect(sumOf(d.ledger)).toBe(Number(report.costTotal));
    expect(sumOf(d.ledger.filter((r: { type: string }) => r.type === 'labor'))).toBe(Number(d.totals.labor));
    expect([...new Set(d.ledger.map((r: { type: string }) => r.type))].sort()).toEqual(['cost', 'equip', 'expense', 'labor', 'supplier']);
    expect(d.advances.map((r: { amount: string; who: string }) => [r.who, r.amount])).toEqual([['عامل أول', '50']]);
    expect([d.project.name, d.project.code]).toEqual([P, 'PRJ-001']);
    expect([d.collected, d.netCollected]).toEqual(['0', '-' + report.costTotal.replace(/\.?0+$/, '')]);
  });

  it('people with join dates, engineers and equipment', async () => {
    const d = await get();
    expect(d.people.map((p: { kind: string; name: string; join: string; current: boolean; days: number }) => [p.kind, p.name, p.join, p.current, p.days])).toEqual([
      ['worker', 'عامل متعين', '2026-02-01', true, 0], ['supervisor', 'سامي المشرف', '2026-03-01', false, 1], ['worker', 'عامل أول', '2026-03-01', false, 2.5],
    ]);
    const w1 = d.people[2];
    expect([w1.leave, w1.labor, w1.costs, w1.advances]).toEqual(['2026-04-01', '750', '75', '50']);
    expect(d.engineers.map((e: { name: string; since: string }) => [e.name, e.since])).toEqual([['مهندس سيد', '2026-01-10']]);
    expect(d.equipment.map((e: { name: string; join: string; days: number; cost: string }) => [e.name, e.join, e.days, e.cost])).toEqual([['لودر', '2026-03-02', 1, '1000']]);
  });

  it('period filter', async () => {
    const d = await get('pA', '?from=2026-04-01&to=2026-04-30');
    expect(d.ledger.map((r: { date: string; amount: string }) => [r.date, r.amount])).toEqual([['2026-04-01', '300']]);
    expect(d.totals.total).toBe('300');
    expect(d.advances).toEqual([]);
  });

  it('403 before 404/400; no amounts without the costs page', async () => {
    const stranger = (await newUser(t, admin, 'det_stranger', 'custom', { editData: true, pages: [{ page: 'ledger.suppliers', view: true, add: false, edit: false, delete: false }] })).token;
    expect((await t.http().get(`${URL}/none?from=bad`).set(bearer(stranger))).status).toBe(403);
    expect((await t.http().get(`${URL}/none`).set(bearer(admin))).status).toBe(404);
    expect((await t.http().get(`${URL}/pA?from=bad`).set(bearer(admin))).status).toBe(400);
    const pm = (await newUser(t, admin, 'det_pm', 'custom', { editData: true, pages: [{ page: 'projects', view: true, add: false, edit: false, delete: false }] })).token;
    const d = await get('pA', '', pm);
    expect([d.can.costs, d.ledger, d.totals, d.advances, d.collected]).toEqual([false, null, null, null, null]);
    for (const p of d.people) expect([p.labor, p.costs, p.advances]).toEqual([null, null, null]);
    for (const e of d.equipment) expect(e.cost).toBeNull();
  });

  it('step comments: many, soft delete and restore, and they satisfy a required note', async () => {
    const path = '/api/v1/projects/pA/path';
    const view = async () => (await t.http().get(path).set(bearer(admin)).expect(200)).body;
    const act = async (body: Record<string, unknown>) => t.http().post(path).set(bearer(admin)).send({ rev: (await view()).rev, ...body });
    const step = async () => (await view()).stages.flatMap((x: { steps: { key: string }[] }) => x.steps).find((x: { key: string }) => x.key === 'boq');
    expect((await act({ action: 'comment', stepKey: 'boq', note: '  ' })).body.code).toBe('TEXT_REQUIRED');
    expect((await act({ action: 'comment', stepKey: 'boq', note: 'أول' })).status).toBe(201);
    await act({ action: 'comment', stepKey: 'boq', note: 'تاني' });
    const [first] = (await step()).comments;
    expect((await act({ action: 'deleteComment', stepKey: 'boq', commentId: first.id })).status).toBe(201);
    expect((await step()).comments.map((c: { text: string; deletedAt?: string }) => [c.text, !!c.deletedAt])).toEqual([['أول', true], ['تاني', false]]);
    expect((await act({ action: 'deleteComment', stepKey: 'boq', commentId: first.id })).body.code).toBe('UNKNOWN_COMMENT');
    await act({ action: 'restoreComment', stepKey: 'boq', commentId: first.id });
    expect((await step()).comments[0].deletedAt).toBe('');
    expect((await view()).history.map((h: { action: string }) => h.action)).toEqual(expect.arrayContaining(['إضافة تعليق', 'حذف تعليق', 'استرجاع تعليق']));
  });

  it('step attachments: counted on the step, guarded by project permissions', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const url = (rec: string) => `/api/attachments?collection=project-steps&recordId=${encodeURIComponent(rec)}`;
    const upload = (tok: string, rec: string) => t.http().post(url(rec)).set(bearer(tok)).attach('file', png, 'محضر.png');
    expect((await upload(admin, 'pA:boq')).status).toBe(201);
    const d = (await t.http().get('/api/v1/projects/pA/path').set(bearer(admin)).expect(200)).body;
    expect(d.stages.flatMap((x: { steps: { key: string; files: number }[] }) => x.steps).filter((x: { files: number }) => x.files).map((x: { key: string; files: number }) => [x.key, x.files])).toEqual([['boq', 1]]);
    expect(d.employees.map((e: { name: string }) => e.name)).toEqual(['مهندس سيد']);
    const viewer = (await newUser(t, admin, 'det_view', 'custom', { editData: true, pages: [{ page: 'projects', view: true, add: false, edit: false, delete: false }] })).token;
    expect((await t.http().get(url('pA:boq')).set(bearer(viewer))).body).toHaveLength(1);
    expect((await upload(viewer, 'pA:boq')).status).toBe(403);
    expect((await t.http().get('/api/v1/projects/pA/path').set(bearer(viewer))).body.employees).toEqual([]);
    const stranger = (await newUser(t, admin, 'det_no', 'custom', { editData: true, pages: [{ page: 'ledger.suppliers', view: true, add: false, edit: false, delete: false }] })).token;
    expect((await t.http().get(url('none:boq')).set(bearer(stranger))).status).toBe(403);
    expect((await upload(admin, 'none:boq')).status).toBe(404);
    expect((await upload(admin, 'pA')).status).toBe(404);
  });

  it('advance never gets stuck: accepting the tender before the committee steps', async () => {
    expect((await sync(t, admin, { changes: [up('projects', 'pS', { code: 'PRJ-009', name: 'مشروع الوقوف', status: 'المناقصة وترسية المشروع' })] })).status).toBe(200);
    await attachAll('pS');
    const path = '/api/v1/projects/pS/path';
    const view = async () => (await t.http().get(path).set(bearer(admin)).expect(200)).body;
    const act = async (body: Record<string, unknown>) => (await t.http().post(path).set(bearer(admin)).send({ rev: (await view()).rev, ...body }).expect(201)).body;
    await act({ action: 'skipStage', stageKey: 'study', reason: 'تجربة' });
    await act({ action: 'skipStage', stageKey: 'docs', reason: 'تجربة' });
    await act({ action: 'start', stepKey: 'project_stance' });
    const accepted = await act({ action: 'accept', stepKey: 'project_stance' });
    expect(accepted.stepKey).toBe('tech_committee'); // المؤشر يقف على المطلوب مش على خطوة خلصت
    expect((await act({ action: 'advance' })).stepKey).toBe('fin_committee');
    expect((await act({ action: 'advance' })).stepKey).toBe('guarantee_letter');
    // مؤشر واقف على خطوة منتهية (بيانات منقولة): «إتمام الخطوة الحالية» ينفّذ أول خطوة ناقصة
    await act({ action: 'start', stepKey: 'project_stance' });
    const moved = await act({ action: 'advance' });
    expect(moved.stepKey).toBe('insurance_policy');
    expect(moved.stages[3].steps[0].status).toBe('done');
  });

  it('what is needed now, and a passed due date marks the step late', async () => {
    expect((await sync(t, admin, { changes: [up('projects', 'pN', { code: 'PRJ-010', name: 'مشروع المطلوب', status: 'الدراسة والتخطيط' })] })).status).toBe(200);
    const path = '/api/v1/projects/pN/path';
    const view = async () => (await t.http().get(path).set(bearer(admin)).expect(200)).body;
    const act = async (body: Record<string, unknown>) => (await t.http().post(path).set(bearer(admin)).send({ rev: (await view()).rev, ...body }).expect(201)).body;
    const first = await view();
    expect([first.needs.nextStage, first.needs.missing, first.needs.before.map((x: { key: string }) => x.key)]).toEqual(['تجهيز المستندات', ['مستند: محضر حصر الأعمال'], ['boq', 'buy_tender_book']]);
    await attachAll('pN');
    const late = await act({ action: 'data', stepKey: 'boq', data: { dueDate: '2026-01-01' } });
    expect(late.stages[0].steps[1]).toMatchObject({ key: 'boq', status: 'late', dueDate: '2026-01-01' });
    await act({ action: 'complete', stepKey: 'boq' });
    expect((await view()).needs.before.map((x: { key: string }) => x.key)).toEqual(['buy_tender_book']);
  });

  const pathOf = (id: string) => {
    const path = `/api/v1/projects/${id}/path`;
    const view = async () => (await t.http().get(path).set(bearer(admin)).expect(200)).body;
    const act = async (body: Record<string, unknown>) => t.http().post(path).set(bearer(admin)).send({ rev: (await view()).rev, ...body });
    return { view, act };
  };
  /** مستند لكل خطوة في المشروع (شرط الإتمام) */
  const attachAll = async (id: string) => {
    const v = (await t.http().get(`/api/v1/projects/${id}/path`).set(bearer(admin)).expect(200)).body;
    for (const s of v.stages.flatMap((x: { steps: { key: string }[] }) => x.steps)) {
      await t.http().post(`/api/attachments?collection=project-steps&recordId=${encodeURIComponent(`${id}:${s.key}`)}`).set(bearer(admin)).attach('file', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), 'doc.png').expect(201);
    }
  };
  const mk = async (id: string, status: string, docs = true) => { expect((await sync(t, admin, { changes: [up('projects', id, { code: `PRJ-${id}`, name: `مشروع ${id}`, status })] })).status).toBe(200); if (docs) await attachAll(id); };

  it('a current stage locked by earlier steps says so instead of "ready"', async () => {
    await mk('b1', 'التنفيذ والمتابعة');
    const p = pathOf('b1');
    const v = await p.view();
    expect(v.needs.blocked.map((x: { stageKey: string; count: number }) => [x.stageKey, x.count])).toEqual([['study', 3], ['docs', 3], ['tender', 3], ['contracting', 6]]);
    expect((await p.act({ action: 'advance' })).body.code).toBe('STAGE_GATE');
  });

  it('a project cancelled or paused by hand stays so when the path changes', async () => {
    for (const [id, status] of [['b2', 'ملغي'], ['b3', 'paused']]) {
      await mk(id, status);
      const p = pathOf(id);
      expect((await p.act({ action: 'complete', stepKey: 'boq' })).status).toBe(201);
      expect((await t.http().get(`/api/v1/projects/${id}`).set(bearer(admin))).body.status).toBe(status);
    }
  });

  it('a path step with a responsible person shows in their «مهامي» until it is settled', async () => {
    const [me] = await t.ds.query(`SELECT name, username FROM users WHERE username = 'admin'`);
    const name = me.name || me.username;
    await mk('b5', 'الدراسة والتخطيط');
    await mk('b6', 'ملغي');
    for (const id of ['b5', 'b6']) await pathOf(id).act({ action: 'data', stepKey: 'boq', data: { responsible: name, dueDate: '2026-01-01' } });
    const tasks = async (tok: string) => (await t.http().get('/api/v1/my-tasks').set(bearer(tok)).expect(200)).body.assigned.filter((x: { kind: string }) => x.kind === 'خطوة مسار');
    const mine = await tasks(admin);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ id: 'b5:boq', title: 'المقايسة — مشروع b5', assignedTo: name, stage: 'متأخرة — ميعادها 2026-01-01', path: '/projects/b5', mine: true });
    await pathOf('b5').act({ action: 'complete', stepKey: 'boq' });
    expect(await tasks(admin)).toHaveLength(0);
  });

  it('no step is finished without a document: complete, advance and accept are refused until one is uploaded', async () => {
    expect((await sync(t, admin, { changes: [up('projects', 'd1', { code: 'PRJ-D1', name: 'مشروع المستند', status: 'الدراسة والتخطيط' })] })).status).toBe(200);
    const p = pathOf('d1');
    for (const body of [{ action: 'complete', stepKey: 'boq' }, { action: 'advance' }]) {
      const r = await p.act(body);
      expect([r.status, r.body.code, r.body.missing]).toEqual([400, 'MISSING_REQUIREMENTS', [body.action === 'advance' ? 'مستند: محضر حصر الأعمال' : 'مستند: المقايسة']]);
    }
    expect((await p.view()).needs.missing).toEqual(['مستند: محضر حصر الأعمال']);
    expect((await p.act({ action: 'skip', stepKey: 'boq', reason: 'مش مطلوبة' })).status).toBe(201);
    await t.http().post(`/api/attachments?collection=project-steps&recordId=${encodeURIComponent('d1:survey_works')}`).set(bearer(admin)).attach('file', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), 'doc.png').expect(201);
    expect((await p.act({ action: 'complete', stepKey: 'survey_works' })).status).toBe(201);
  });

  const SS = '/api/v1/projects/step-settings';
  const putSteps = async (steps: Record<string, { days?: number; responsible?: string }>) => t.http().put(SS).set(bearer(admin))
    .send({ rev: (await t.http().get(SS).set(bearer(admin)).expect(200)).body.rev, steps: Object.entries(steps).map(([key, v]) => ({ key, ...v })) }).expect(200);

  it('the admin sets each step\'s duration and default responsible once; the responsible is told when the turn comes', async () => {
    const eng = await newUser(t, admin, 'step_eng', 'viewer', { name: 'مهندس المسار' });
    const [{ name, id }] = await t.ds.query(`SELECT name, id FROM users WHERE username = 'step_eng'`);
    const first = (await t.http().get(SS).set(bearer(admin)).expect(200)).body;
    expect(first.stages[0].steps[1]).toMatchObject({ key: 'boq', label: 'المقايسة', days: 0, responsible: '' });
    await t.http().put(SS).set(bearer(eng.token)).send({ rev: -1, steps: 'x' }).expect(403);
    await t.http().put(SS).set(bearer(admin)).send({ rev: first.rev, steps: [{ key: 'boq', days: -1 }] }).expect(400);
    await putSteps({ survey_works: { responsible: name }, boq: { days: 4, responsible: name } });
    await t.http().put(SS).set(bearer(admin)).send({ rev: first.rev, steps: [] }).expect(409);
    await mk('s1', 'الدراسة والتخطيط');
    const p = pathOf('s1');
    expect((await p.view()).stages[0].steps[0]).toMatchObject({ responsible: name });
    const notes = async () => (await t.ds.query(`SELECT title FROM notifications WHERE user_id = $1 AND entity = 'projects' AND entity_id = 's1' ORDER BY id`, [id])).map((x: { title: string }) => x.title);
    const after = (await p.act({ action: 'complete', stepKey: 'survey_works' })).body;
    expect(after.stages[0].steps[1]).toMatchObject({ responsible: name, dueDays: 4 });
    expect(Date.parse(after.stages[0].steps[1].dueDate) - Date.parse(after.stages[0].steps[1].startDate)).toBe(4 * 86400000);
    expect(await notes()).toEqual(['خطوة مسار عليك: المقايسة']);
    await p.act({ action: 'comment', stepKey: 'boq', note: 'x' });
    expect(await notes()).toHaveLength(1);
    await putSteps({ survey_works: {}, boq: {} });
  });

  it('only the manager finishes a step: others submit its document, the manager approves or returns it', async () => {
    const eng = await newUser(t, admin, 'appr_eng', 'custom', { name: 'مهندس الاعتماد', editData: true, pages: [{ page: 'projects', view: true, add: false, edit: true, delete: false }] });
    await mk('m1', 'الدراسة والتخطيط');
    const p = pathOf('m1');
    const mine = async (body: Record<string, unknown>) => t.http().post('/api/v1/projects/m1/path').set(bearer(eng.token)).send({ rev: (await p.view()).rev, ...body });
    const boq = (b: { stages: { steps: Record<string, unknown>[] }[] }) => b.stages[0].steps[1];
    const sent = (await mine({ action: 'complete', stepKey: 'boq' })).body;
    expect(boq(sent)).toMatchObject({ status: 'review', submittedBy: 'مهندس الاعتماد', endDate: '' });
    expect(sent.canApprove).toBe(false);
    expect((await mine({ action: 'complete', stepKey: 'boq' })).body.code).toBe('ALREADY_SUBMITTED');
    for (const action of ['approve', 'returnDoc']) expect((await mine({ action, stepKey: 'boq', reason: 'x' })).status).toBe(403);
    const told = async (user: string) => (await t.ds.query(`SELECT n.title FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.username = $1 AND n.entity_id = 'm1' ORDER BY n.id`, [user])).map((x: { title: string }) => x.title);
    expect(await told('admin')).toEqual(['مستند مستني اعتمادك: المقايسة']);
    expect((await p.act({ action: 'returnDoc', stepKey: 'boq', reason: ' ' })).body.code).toBe('REASON_REQUIRED');
    expect(boq((await p.act({ action: 'returnDoc', stepKey: 'boq', reason: 'الملف غلط' })).body)).toMatchObject({ status: 'in_progress', returnReason: 'الملف غلط' });
    await mine({ action: 'complete', stepKey: 'boq' });
    expect(boq((await p.act({ action: 'approve', stepKey: 'boq' })).body)).toMatchObject({ status: 'done', returnReason: '' });
    expect(await told('appr_eng')).toEqual(['رجّع المدير مستند: المقايسة', 'اتعتمد مستند: المقايسة']);
  });

  it('skipping a step needs the manager too: others submit the skip with its reason, the manager approves or returns it', async () => {
    const eng = await newUser(t, admin, 'skip_eng', 'custom', { name: 'مهندس التخطي', editData: true, pages: [{ page: 'projects', view: true, add: false, edit: true, delete: false }] });
    await mk('k1', 'الدراسة والتخطيط', false);
    const p = pathOf('k1');
    const mine = async (body: Record<string, unknown>) => t.http().post('/api/v1/projects/k1/path').set(bearer(eng.token)).send({ rev: (await p.view()).rev, ...body });
    const step = (b: { stages: { steps: Record<string, unknown>[] }[] }, i: number) => b.stages[0].steps[i];
    expect((await mine({ action: 'skip', stepKey: 'boq', reason: ' ' })).body.code).toBe('REASON_REQUIRED');
    const sent = (await mine({ action: 'skip', stepKey: 'boq', reason: 'مش مطلوبة' })).body;
    expect(step(sent, 1)).toMatchObject({ status: 'review', pendingSkip: true, skipReason: 'مش مطلوبة', submittedBy: 'مهندس التخطي' });
    expect((await mine({ action: 'skip', stepKey: 'boq', reason: 'تاني' })).body.code).toBe('ALREADY_SUBMITTED');
    const told = async (user: string) => (await t.ds.query(`SELECT n.title FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.username = $1 AND n.entity_id = 'k1' ORDER BY n.id`, [user])).map((x: { title: string }) => x.title);
    expect(await told('admin')).toEqual(['تخطي مستني اعتمادك: المقايسة']);
    expect(step((await p.act({ action: 'returnDoc', stepKey: 'boq', reason: 'مطلوبة' })).body, 1)).toMatchObject({ status: 'in_progress', pendingSkip: false, skipReason: '', returnReason: 'مطلوبة' });
    await mine({ action: 'skip', stepKey: 'boq', reason: 'مش مطلوبة' });
    expect(step((await p.act({ action: 'approve', stepKey: 'boq' })).body, 1)).toMatchObject({ status: 'skipped', pendingSkip: false, skipReason: 'مش مطلوبة' });
    expect(await told('skip_eng')).toEqual(['رجّع المدير تخطي: المقايسة', 'اتعتمد تخطي: المقايسة']);
    // المدير بيتخطى مباشرة
    expect(step((await p.act({ action: 'skip', stepKey: 'survey_works', reason: 'مباشر' })).body, 0).status).toBe('skipped');
    // تخطي مرحلة بواسطة غير المدير: كل خطوة مستنية
    const stage = (await mine({ action: 'skipStage', stageKey: 'docs', reason: 'مرحلة مش مطلوبة' })).body;
    expect(stage.stages[1].steps.map((x: { status: string }) => x.status)).toEqual(['review', 'review', 'review']);
    // اعتماد المرحلة كلها مرة واحدة
    expect((await mine({ action: 'approve', stageKey: 'docs' })).status).toBe(403);
    expect((await p.act({ action: 'approve', stageKey: 'study' })).body.code).toBe('NOTHING_TO_APPROVE');
    const all = (await p.act({ action: 'approve', stageKey: 'docs' })).body;
    expect(all.stages[1].steps.map((x: { status: string }) => x.status)).toEqual(['skipped', 'skipped', 'skipped']);
    expect((await told('skip_eng')).slice(2)).toEqual(['اتعتمد تخطي: التأمين الابتدائي', 'اتعتمد تخطي: تجهيز المظاريف الفنية', 'اتعتمد تخطي: تجهيز المظاريف المالية']);
  });

  it('accepting the tender by a non-manager waits for the manager too', async () => {
    const eng = await newUser(t, admin, 'appr_eng2', 'custom', { name: 'مهندس تاني', editData: true, pages: [{ page: 'projects', view: true, add: false, edit: true, delete: false }] });
    await mk('m2', 'المناقصة وترسية المشروع');
    const p = pathOf('m2');
    for (const stageKey of ['study', 'docs']) await p.act({ action: 'skipStage', stageKey, reason: 'تجربة' });
    const sent = (await t.http().post('/api/v1/projects/m2/path').set(bearer(eng.token)).send({ rev: (await p.view()).rev, action: 'accept', stepKey: 'project_stance' })).body;
    expect([sent.tenderStance, sent.stages[2].steps[2].status]).toEqual(['', 'review']);
    const ok = (await p.act({ action: 'approve', stepKey: 'project_stance' })).body;
    expect([ok.tenderStance, ok.stages[2].steps[2].status]).toEqual(['accepted', 'done']);
  });

  it('the project lists every step document in one place', async () => {
    await mk('a1', 'الدراسة والتخطيط', false);
    await t.http().post(`/api/attachments?collection=project-steps&recordId=${encodeURIComponent('a1:boq')}`).set(bearer(admin)).attach('file', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), 'مقايسة.png').expect(201);
    const v = await pathOf('a1').view();
    expect(v.documents).toEqual([expect.objectContaining({ stepKey: 'boq', stepLabel: 'المقايسة', filename: 'مقايسة.png' })]);
  });

  it('each step names its document and gets a due date from its duration', async () => {
    await mk('h1', 'الدراسة والتخطيط', false);
    await putSteps({ boq: { days: 7 }, buy_tender_book: { days: 3 } });
    const p = pathOf('h1');
    const boq = async () => (await p.view()).stages[0].steps[1];
    expect(await boq()).toMatchObject({ docName: 'المقايسة', dueDays: 7, dueDate: '' });
    expect((await p.act({ action: 'complete', stepKey: 'boq' })).body.missing).toEqual(['مستند: المقايسة']);
    await p.act({ action: 'data', stepKey: 'boq', data: { startDate: '2026-03-01' } });
    expect((await boq()).dueDate).toBe('2026-03-08');
    // تغيير البداية يحرّك الميعاد المحسوب، والميعاد المكتوب بالإيد يفضل
    await p.act({ action: 'data', stepKey: 'boq', data: { startDate: '2026-03-10', dueDate: '2026-03-08' } });
    expect((await boq()).dueDate).toBe('2026-03-17');
    await p.act({ action: 'data', stepKey: 'boq', data: { dueDate: '2026-05-01' } });
    await p.act({ action: 'data', stepKey: 'boq', data: { startDate: '2026-03-12', dueDate: '2026-05-01' } });
    expect((await boq()).dueDate).toBe('2026-05-01');
    const started = (await p.act({ action: 'start', stepKey: 'buy_tender_book' })).body.stages[0].steps[2];
    expect(Date.parse(started.dueDate) - Date.parse(started.startDate)).toBe(3 * 86400000);
  });

  it('reopening a step clears the end dates of everything it resets', async () => {
    await mk('b4', 'الدراسة والتخطيط');
    const p = pathOf('b4');
    for (const k of ['survey_works', 'boq']) await p.act({ action: 'complete', stepKey: k });
    await p.act({ action: 'reopen', stepKey: 'survey_works' });
    const steps = (await p.view()).stages[0].steps;
    expect(steps.map((x: { endDate: string }) => x.endDate)).toEqual(['', '', '']);
  });
});
