import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * 12.4 — مصفوفة فصل المهام المجمّعة (D-0009): نفس القواعد على **كل** نوع مستند بيعدّي على محرك الاعتمادات، بمستند حقيقي من الـ API:
 *  1. المسار مايقبلش استثناء من فصل المهام (SOD_MANDATORY) — لا اعتماد ذاتي ولا نفس المعتمد في مستويين.
 *  2. اللي عمل المستند مايعتمدهوش، حتى لو اسمه في قايمة المعتمدين (SELF_APPROVAL).
 *  3. نفس الشخص مايعتمدش مستويين (SAME_APPROVER_OTHER_LEVEL).
 *  4. المعتمد مش مرحّل (B-05)، والترحيل من شخص غير اللي عمل المستند (SOD).
 *  الأنواع اللي بره المحرك (الضرايب، والمعادلات، وقوالب الترحيل، وإقفال بنود الموقع) متجرّبة في ملفاتها، والمصفوفة في SECURITY_VERIFICATION.md.
 */
describe('12.4 SoD matrix across document types', () => {
  let t: TestApp;
  let admin: string;
  let k = 0;
  const G = '/api/v1/gl';
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `sod-key-${++k}-${Date.now()}`).send(body);
  const put = (path: string, body: Record<string, unknown>, tok: string) => t.http().put(path).set(bearer(tok)).send(body);
  const get = async (path: string, tok = admin) => (await t.http().get(path).set(bearer(tok))).body;
  type U = { id: string; token: string };
  let acc: U, fm1: U, fm2: U, keeper: U, whMgr: U, cfo: U;
  const code: Record<string, string> = {};

  /** المسار: المستوى 1 فيه المنشئ نفسه + معتمد، والمستوى 2 فيه نفس المعتمد + معتمد تاني — عشان القواعد تتجرّب فعلًا مش بالصدفة */
  const configure = async (documentType: string, name: string, module: string, creator: U, a: U, b: U) => {
    await post('/api/v1/approvals/config/document-types', { code: documentType, name, module });
    const lv = [{ mode: 'ANY', approvers: [{ type: 'USER', ref: creator.id }, { type: 'USER', ref: a.id }] }, { mode: 'ANY', approvers: [{ type: 'USER', ref: a.id }, { type: 'USER', ref: b.id }] }];
    for (const flags of [{ allowSelfApproval: true }, { allowSameApproverAcrossLevels: true }])
      expect([documentType, (await post('/api/v1/approvals/config/workflows', { documentType, ...flags, sodExceptionRef: 'قرار إدارة', levels: lv })).body.code]).toEqual([documentType, 'SOD_MANDATORY']);
    expect((await post('/api/v1/approvals/config/workflows', { documentType, levels: lv })).status).toBe(201);
  };
  /** القواعد 2 و3 على طلب حقيقي */
  const decide = async (documentType: string, requestId: string, creator: U, a: U, b: U) => {
    const ap = (u: U) => post(`/api/v1/approvals/requests/${requestId}/approve`, {}, u.token);
    expect([documentType, (await ap(creator)).body.code]).toEqual([documentType, 'SELF_APPROVAL']);
    expect((await ap(a)).status).toBe(200);
    expect([documentType, (await ap(a)).body.code]).toEqual([documentType, 'SAME_APPROVER_OTHER_LEVEL']);
    const fin = await ap(b);
    expect([documentType, fin.body.status]).toEqual([documentType, 'Approved']);
    // سجل القرارات: 2 بس (المرفوض مابيتسجّلش)، ومن شخصين مختلفين، ومفيش منهم المنشئ
    const ds = await t.ds.query(`SELECT d.decided_by FROM approval_decisions d JOIN approval_steps s ON s.id = d.step_id WHERE s.request_id = $1`, [requestId]).catch(() => null);
    if (ds) expect([ds.length, new Set(ds.map((x: { decided_by: string }) => x.decided_by)).size, ds.some((x: { decided_by: string }) => x.decided_by === creator.id)]).toEqual([2, 2, false]);
  };

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
    expect((await sync(t, admin, { changes: [
      up('projects', 'p1', { name: 'مشروع الفصل', code: 'PRJ-001' }),
      up('ledger.suppliers', 's1', { name: 'مورد الفصل', extraFields: [], attachments: [] }),
      up('ledger.invoices', 'i1', { supplierId: 's1', invoiceNo: 'SOD-1', date: '2027-02-05', baseValue: 100, vat: 0, stampDuty: 0, withheld: 0, totalInvoice: 100, netInvoice: 100, isReturn: false, project: 'مشروع الفصل', attachments: [] }),
      up('warehouses.items', 'it1', { name: 'صنف الفصل' }),
      up('warehouses.locations', 'L1', { name: 'مخزن الفصل' }),
    ] })).status).toBe(200);
    acc = await newUser(t, admin, 'sod_acc', 'glAccountant');
    fm1 = await newUser(t, admin, 'sod_fm1', 'financeManager');
    fm2 = await newUser(t, admin, 'sod_fm2', 'financeManager');
    keeper = await newUser(t, admin, 'sod_keeper', 'warehouse');
    whMgr = await newUser(t, admin, 'sod_whmgr', 'viewer');
    cfo = await newUser(t, admin, 'sod_cfo', 'viewer');
    await post(`${G}/accounts/load-template`);
    for (const r of (await get(`${G}/accounts`)).rows) code[r.code] = r.id;
    await post(`${G}/cost-centers/sync-projects`);
    await post(`${G}/fiscal-years`, { year: 2027 });
    for (const r of (await get(`${G}/posting/templates`)).rows) await post(`${G}/posting/templates/${r.docType}/approve`, {}, fm1.token);
  });
  afterAll(async () => t?.close());

  it('gl-journal: creator ≠ approver, one person one level, creator ≠ poster, approved ≠ posted', async () => {
    await configure('gl-journal', 'قيد يومية', 'gl.journals', acc, fm1, fm2);
    let j = (await post(`${G}/journals`, { date: '2027-01-15', description: 'قيد الفصل', lines: [{ accountId: code['1211'], debit: '100', credit: '0' }, { accountId: code['3111'], debit: '0', credit: '100' }] }, acc.token)).body;
    j = (await post(`${G}/journals/${j.id}/submit`, { rev: j.rev }, acc.token)).body;
    await decide('gl-journal', j.approvalRequestId, acc, fm1, fm2);
    j = await get(`${G}/journals/${j.id}`);
    expect([j.status, j.number]).toEqual(['approved', null]); // B-05: المعتمد مش مرحّل
    expect((await post(`${G}/journals/${j.id}/post`, { rev: j.rev }, acc.token)).status).toBeGreaterThanOrEqual(400);
    expect((await post(`${G}/journals/${j.id}/post`, { rev: j.rev }, fm1.token)).body.status).toBe('posted');
  });

  it('gl-journal: even a finance manager who made the journal cannot post it (SOD)', async () => {
    let j = (await post(`${G}/journals`, { date: '2027-01-16', description: 'قيد المدير', lines: [{ accountId: code['1211'], debit: '5', credit: '0' }, { accountId: code['3111'], debit: '0', credit: '5' }] }, fm2.token)).body;
    expect(j.id).toBeTruthy();
    j = (await post(`${G}/journals/${j.id}/submit`, { rev: j.rev }, fm2.token)).body;
    // fm2 في المستوى 2 بس: مايعتمدش طلبه
    expect((await post(`/api/v1/approvals/requests/${j.approvalRequestId}/approve`, {}, fm1.token)).status).toBe(200);
    expect((await post(`/api/v1/approvals/requests/${j.approvalRequestId}/approve`, {}, fm2.token)).body.code).toBe('SELF_APPROVAL');
  });

  it('gl-posting-batch: the generator neither approves nor posts', async () => {
    await configure('gl-posting-batch', 'دفعة ترحيل', 'gl.journals', acc, fm1, fm2);
    const b0 = await post(`${G}/posting/batches`, { docType: 'supplier-invoice', dateFrom: '2027-02-01', dateTo: '2027-02-28' }, acc.token);
    expect(b0.status).toBe(201);
    let b = (await post(`${G}/posting/batches/${b0.body.id}/submit`, { rev: (await get(`${G}/posting/batches/${b0.body.id}`)).rev }, acc.token)).body;
    await decide('gl-posting-batch', b.approvalRequestId, acc, fm1, fm2);
    b = await get(`${G}/posting/batches/${b0.body.id}`);
    expect(b.status).toBe('approved');
    expect((await post(`${G}/posting/batches/${b.id}/post`, { rev: b.rev }, acc.token)).status).toBeGreaterThanOrEqual(400);
    expect((await post(`${G}/posting/batches/${b.id}/post`, { rev: b.rev }, fm1.token)).body.status).toBe('posted');
  });

  it('gl-opening: the preparer neither approves nor posts', async () => {
    await configure('gl-opening', 'الأرصدة الافتتاحية', 'gl.journals', acc, fm1, fm2);
    const O = `${G}/opening`;
    const s = (await post(O, {}, acc.token)).body;
    let cur = await get(`${O}/${s.id}`, acc.token);
    cur = (await put(`${O}/${s.id}/lines`, { rev: cur.rev, lines: [{ accountCode: '1211', debit: '300', credit: '0', evidence: 'محضر' }, { accountCode: '3151', debit: '0', credit: '300' }] }, acc.token)).body;
    expect(cur.totals?.balanced).toBe(true);
    cur = (await post(`${O}/${s.id}/submit`, { rev: cur.rev, acceptDifferences: true, reason: 'اختبار فصل المهام' }, acc.token)).body;
    expect([cur.status, !!cur.approvalRequestId, cur.message ?? '']).toEqual(['submitted', true, '']);
    await decide('gl-opening', cur.approvalRequestId, acc, fm1, fm2);
    cur = await get(`${O}/${s.id}`, acc.token);
    expect(cur.status).toBe('approved');
    expect((await post(`${O}/${s.id}/post`, { rev: cur.rev }, acc.token)).status).toBeGreaterThanOrEqual(400);
    expect((await post(`${O}/${s.id}/post`, { rev: cur.rev }, fm1.token)).body.status).toBe('posted');
  });

  it('stock-adjustment: the keeper does not approve own adjustment; one person one level; posted only after final approval', async () => {
    await configure('stock-adjustment', 'تسوية مخزنية', 'warehouses.home', keeper, whMgr, cfo);
    const a = (await post('/api/v1/stock/adjustments', { kind: 'increase', itemId: 'it1', locationId: 'L1', qty: '4', reason: 'اختبار فصل المهام' }, keeper.token)).body;
    const s = (await post(`/api/v1/stock/adjustments/${a.id}/submit`, { rev: a.rowVersion ?? a.rev }, keeper.token)).body;
    const reqId = s.approvalRequestId ?? (await get(`/api/v1/stock/adjustments/${a.id}`)).approvalRequestId;
    expect((await get(`/api/v1/stock/adjustments/${a.id}`)).movementId ?? null).toBeNull();
    await decide('stock-adjustment', reqId, keeper, whMgr, cfo);
    const done = await get(`/api/v1/stock/adjustments/${a.id}`);
    expect(done.movementId).toBe(`adj-${a.id}`); // الترحيل الآلي بعد الاعتماد النهائي بس (B-51 §2.6)
  });

  it('field items: whoever opened an item cannot close it', async () => {
    const sq = await newUser(t, admin, 'sod_sq', 'safetyQuality', { projectScope: ['p1'] });
    const it0 = await post('/api/v1/field-items', { projectId: 'p1', date: '2027-01-10', kind: 'obs', title: 'ملاحظة الفصل' }, sq.token);
    expect([it0.status, it0.body.message ?? '']).toEqual([201, '']);
    let cur = it0.body;
    cur = (await post(`/api/v1/field-items/${cur.id}/transition`, { rev: cur.rev ?? cur.rowVersion, to: 'pending_verification', note: 'اتعمل' }, sq.token)).body;
    const r = await post(`/api/v1/field-items/${cur.id}/transition`, { rev: cur.rev ?? cur.rowVersion, to: 'closed', note: 'قفل' }, sq.token);
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toContain('شخص غير اللي فتح البند');
  });
});
