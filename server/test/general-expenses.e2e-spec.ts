import { adminToken, bearer, createTestApp, newUser, onOneConnection, sync, TestApp } from './app';

/**
 * مستند المصروف العام (مرحلة ب): بند من الدليل + مركز تكلفة + بنود + طريقة دفع، ودورة مسودة ← إرسال ← اعتماد/رفض/إلغاء،
 * وفصل المهام، وقيود البند (إدخال يدوي، مشروع، حد أقصى، مرفق)، ومعاينة القيد، وتوليد القيد بالقالب بعد اعتماده، ومنع التعديل والإلغاء بعد الترحيل.
 */
describe('general expenses (item document → approval → journal)', () => {
  let t: TestApp;
  let admin: string;
  let creator: string;
  let viewer: string;
  let outsider: string;
  let k = 0;
  const E = '/api/v1/general-expenses';
  const G = '/api/v1/gl';
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `gx-key-${++k}`).send(body);
  const patch = (path: string, body: Record<string, unknown>, tok = admin) => t.http().patch(path).set(bearer(tok)).send(body);
  const get = (path: string, tok = admin) => t.http().get(path).set(bearer(tok));
  let acc: Record<string, { id: string; rev: number }> = {};
  let items: { accountId: string; code: string }[] = [];
  const line = (over: Record<string, unknown> = {}) => ({ description: 'نقل ردم', quantity: '6', unitPrice: '1500', ...over });
  const body = (over: Record<string, unknown> = {}) => ({ expenseDate: '2027-02-01', description: 'نقل ردم من الموقع', accountId: acc['5151'].id, projectId: 'p1', payMethod: 'cash', docType: 'receipt', lines: [line(), line({ description: 'مشال', quantity: '3', unitPrice: '1200', discount: '100' })], ...over });
  const mk = async (over: Record<string, unknown> = {}, tok = creator) => (await post(E, body(over), tok)).body;
  const submit = (d: { id: string; rev: number }, tok = creator) => post(`${E}/${d.id}/submit`, { rev: d.rev }, tok);

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [{ collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { name: 'برج النيل', code: 'PRJ-001' } }] })).status).toBe(200);
    creator = (await newUser(t, admin, 'gx_creator', 'admin')).token;
    viewer = (await newUser(t, admin, 'gx_view', 'viewer')).token;
    outsider = (await newUser(t, admin, 'gx_out', 'warehouse')).token;
    expect((await post(`${G}/accounts/load-template`)).status).toBe(201);
    expect((await post(`${G}/expense-items/sync`)).status).toBe(201);
    expect((await post(`${G}/cost-centers/sync-projects`)).status).toBe(201);
    expect((await post(`${G}/fiscal-years`, { year: 2027 })).status).toBe(201);
    expect((await post(`${G}/fiscal-years`, { year: 2026 })).status).toBe(201);
    const a = (await get(`${G}/accounts`)).body.rows as { id: string; code: string; rev: number }[];
    acc = Object.fromEntries(a.map((r) => [r.code, r]));
    items = (await get(`${E}/options`)).body.items;
    // رصيد افتتاحي للخزنة والبنك: الاعتماد والسداد بقوا مايتعدّوش الرصيد المتاح (الدفعة 2)
    await t.ds.query(`INSERT INTO gl_journals (id, date, status, source, total, created_by) VALUES ('gx-open', '2026-01-01', 'draft', 'manual', 20000000, gen_random_uuid())`);
    await t.ds.query(`INSERT INTO gl_journal_lines (journal_id, line_no, account_id, debit, credit) VALUES ('gx-open', 1, $1, 10000000, 0), ('gx-open', 2, $2, 10000000, 0), ('gx-open', 3, $3, 0, 20000000)`, [acc['1211'].id, acc['1213'].id, acc['3111'].id]);
    await t.ds.query(`UPDATE gl_journals SET status = 'posted', number = 'GX-OPEN', posted_by = gen_random_uuid(), posted_at = now() WHERE id = 'gx-open'`);
  });
  afterAll(async () => t?.close());

  it('403 first, options expose every active leaf expense account and the payable accounts', async () => {
    expect((await get(E, outsider)).status).toBe(403);
    expect((await post(E, {}, outsider)).status).toBe(403);
    expect((await post(E, body(), viewer)).status).toBe(403);
    expect((await get(E, viewer)).status).toBe(200);
    const o = (await get(`${E}/options`)).body;
    expect(items.some((i) => i.code === '5151')).toBe(true);
    for (const fed of ['5121', '5131', '5111', '5141', '6111']) expect(items.find((i) => i.code === fed)).toMatchObject({ guide: { locked: true } });
    expect(items.find((i) => i.code === '5151')).toMatchObject({ guide: null });
    expect(o.creditAccounts.some((c: { code: string }) => c.code === '2242')).toBe(true);
    expect(o.costCenters.some((c: { kind: string }) => c.kind === 'admin')).toBe(true);
  });

  it('draft: server-side totals with Money, validation of the item, payment and lines', async () => {
    const d = await post(E, body(), creator);
    expect([d.status, d.body.status, d.body.total, d.body.code, d.body.accountCode]).toEqual([201, 'مسودة', '12500.000000', null, '5151']);
    expect(d.body.lines.map((l: { total: string }) => l.total)).toEqual(['9000.000000', '3500.000000']);
    expect(d.body.costCenterName).toBe('برج النيل');
    const bad = async (over: Record<string, unknown>) => (await post(E, body(over), creator)).body;
    expect((await bad({ accountId: acc['5'].id })).message).toBe('اختار بند مصروف من الدليل');
    expect((await bad({ payMethod: 'credit' })).message).toBe('الدفع الآجل محتاج حساب الالتزام');
    expect((await bad({ creditAccountId: acc['2242'].id })).message).toBe('حساب الالتزام للدفع الآجل بس');
    expect((await bad({ payMethod: 'credit', creditAccountId: acc['1211'].id })).message).toContain('حساب الالتزام لازم يكون حساب خصوم تحليلي شغّال');
    expect((await bad({ lines: [line({ discount: '99999' })] })).message).toContain('الخصم أكبر');
    expect((await bad({ lines: [line({ quantity: '0' })] })).message).toBe('الكمية لازم تبقى أكبر من صفر');
    expect((await bad({ lines: [line({ quantity: '1', unitPrice: '0' })] })).message).toBe('إجمالي المصروف لازم يبقى أكبر من صفر');
    expect((await bad({ projectId: 'nope' })).message).toBe('المشروع غير موجود');
    expect((await post(E, { ...body(), lines: [] }, creator)).status).toBe(400);
  });

  it('list, cards and tree follow the account code prefixes; custodies show balances', async () => {
    const [cost, adm] = [(await get(`${E}?codes=5`)).body, (await get(`${E}?codes=612,613`)).body];
    expect(cost.rows.length).toBeGreaterThan(0);
    expect(cost.rows.every((r: { accountCode: string }) => r.accountCode.startsWith('5'))).toBe(true);
    expect(cost.cards.count).toBe(cost.total);
    expect(adm.rows.every((r: { accountCode: string }) => /^61[23]/.test(r.accountCode))).toBe(true);
    expect((await get(`${E}?codes=5;drop`)).status).toBe(400);
    expect((await get(`${E}/tree?codes=6`)).status).toBe(200);
    expect((await get(`${E}/custodies`, outsider)).status).toBe(403);
    await t.ds.query(`INSERT INTO treasuries (id, code, name, kind, account_id, custodian, created_by) VALUES ('cst', 'CST', 'عُهدة الموقع', 'custody', $1, 'أحمد', gen_random_uuid()) ON CONFLICT DO NOTHING`, [acc['1212'].id]);
    const c = (await get(`${E}/custodies`)).body.rows.find((r: { accountCode: string }) => r.accountCode === '1212');
    expect(c).toMatchObject({ custodian: 'أحمد' });
    expect([c.balance, c.available].every((v: string) => /^-?\d+\.\d{6}$/.test(v))).toBe(true);
  });

  it('submit: project required for site items, number issued once, then approval with separation of duties', async () => {
    const noProject = await mk({ projectId: undefined });
    expect([(await submit(noProject)).status, (await submit(noProject)).body.code]).toEqual([400, 'PROJECT_REQUIRED']);
    const d = await mk();
    const s = await submit(d);
    expect([s.status, s.body.status, s.body.code]).toEqual([200, 'بانتظار الاعتماد', 'GX-2027-00001']);
    expect((await submit(d)).status).toBe(400);
    expect((await patch(`${E}/${d.id}`, { ...body(), rev: s.body.rev }, creator)).body.code).toBe('NOT_EDITABLE');
    // اللي أرسل مايعتمدش، والمدير (مستخدم تاني) يعتمد
    const own = await post(`${E}/${d.id}/approve`, { rev: s.body.rev }, creator);
    expect([own.status, own.body.code]).toEqual([403, 'SEPARATION_OF_DUTIES']);
    expect((await post(`${E}/${d.id}/approve`, { rev: 1 })).status).toBe(409);
    const ok = await post(`${E}/${d.id}/approve`, { rev: s.body.rev });
    expect([ok.status, ok.body.status, !!ok.body.approvedBy]).toEqual([200, 'معتمد', true]);
    expect((await get(E)).body.cards).toMatchObject({ approved: 1 });
  });

  it('reject needs a reason, the creator fixes and resubmits with the same number', async () => {
    const d = await mk({ description: 'مصروف هيترفض' });
    const s = (await submit(d)).body;
    expect((await post(`${E}/${d.id}/reject`, { rev: s.rev })).status).toBe(400);
    const r = await post(`${E}/${d.id}/reject`, { rev: s.rev, reason: 'الإيصال مش واضح' });
    expect([r.status, r.body.status, r.body.rejectReason]).toEqual([200, 'مرفوض', 'الإيصال مش واضح']);
    const u = await patch(`${E}/${d.id}`, { ...body({ description: 'بعد التصحيح' }), rev: r.body.rev }, creator);
    expect([u.status, u.body.status, u.body.description, u.body.rejectReason]).toEqual([200, 'مسودة', 'بعد التصحيح', null]);
    const again = await submit(u.body);
    expect([again.body.status, again.body.code]).toEqual(['بانتظار الاعتماد', s.code]);
  });

  it('item rules: max amount, attachment required, general (no project) items use the admin cost center', async () => {
    const it5153 = (await get(`${G}/expense-items`)).body.rows.find((r: { code: string }) => r.code === '5153');
    const p = await patch(`${G}/expense-items/${it5153.accountId}`, { rev: it5153.rev, maxAmount: '1000', requiresAttachment: true, requiresProject: false });
    expect(p.status).toBe(200);
    const over = await post(E, body({ accountId: acc['5153'].id }), creator);
    expect([over.status, over.body.code]).toEqual([400, 'OVER_MAX']);
    const small = await mk({ accountId: acc['5153'].id, lines: [line({ quantity: '1', unitPrice: '500' })], projectId: undefined });
    const noFile = await submit(small);
    expect([noFile.status, noFile.body.code]).toEqual([400, 'ATTACHMENT_REQUIRED']);
    const rent = await mk({ accountId: acc['6121'].id, projectId: undefined, description: 'إيجار المقر', lines: [line({ quantity: '1', unitPrice: '25000' })] });
    const s = await submit(rent);
    expect([s.status, s.body.costCenterName]).toEqual([200, 'الإدارة العامة']);
  });

  it('preview: balanced entry per payment method, credit uses the chosen payable account', async () => {
    const cash = await mk();
    const pc = (await get(`${E}/${cash.id}/preview`)).body;
    expect([pc.ok, pc.balanced, pc.lines.map((l: { accountCode: string; debit: string; credit: string }) => [l.accountCode, l.debit, l.credit])]).toEqual([true, true, [['5151', '12500.000000', '0.000000'], ['1211', '0.000000', '12500.000000']]]);
    expect(pc.lines[0].costCenter).toBe('برج النيل');
    const credit = await mk({ payMethod: 'credit', creditAccountId: acc['2242'].id, partyName: 'مكتب النقل' });
    const pk = (await get(`${E}/${credit.id}/preview`)).body;
    expect(pk.lines.map((l: { accountCode: string }) => l.accountCode)).toEqual(['5151', '2242']);
    for (const [m, code] of [['sites', '1212'], ['bank', '1213']]) {
      const d = await mk({ payMethod: m });
      expect((await get(`${E}/${d.id}/preview`)).body.lines[1].accountCode).toBe(code);
    }
  });

  it('posting: template must be approved, approved expense becomes one journal, posted document is frozen', async () => {
    const all = (await get(E, admin)).body.rows as { id: string; status: string; code: string; payMethod: string }[];
    const approved = all.filter((r) => r.status === 'معتمد');
    expect(approved).toHaveLength(1);
    const P = `${G}/posting`;
    const gen = () => post(`${P}/batches`, { docType: 'expense-item', dateFrom: '2027-02-01', dateTo: '2027-02-28' });
    expect((await gen()).body.code).toBe('TEMPLATE_NOT_APPROVED');
    expect((await post(`${P}/templates/expense-item/approve`, { note: 'مراجعة مبدئية' })).status).toBe(201);
    const b = await gen();
    expect([b.status, b.body.journalCount]).toEqual([201, 1]);
    expect((await gen()).body.code).toBe('NOTHING_TO_POST');
    const d = (await get(`${E}/${approved[0].id}`)).body;
    expect(d.journal).not.toBeNull();
    const j = (await get(`${G}/journals/${(await t.ds.query(`SELECT id FROM gl_journals WHERE source_type = 'expense-item'`))[0].id}`)).body;
    expect(j.lines.map((l: { accountCode: string; debit: string; credit: string }) => [l.accountCode, Number(l.debit), Number(l.credit)])).toEqual([['5151', 12500, 0], ['1211', 0, 12500]]);
    const cancel = await post(`${E}/${d.id}/cancel`, { rev: d.rev, reason: 'محاولة إلغاء بعد الترحيل' });
    expect([cancel.status, cancel.body.code]).toEqual([409, 'HAS_JOURNAL']); // لسه جوه دفعة ترحيل مفتوحة
    expect((await patch(`${E}/${d.id}`, { ...body(), rev: d.rev })).body.code).toBe('NOT_EDITABLE');
  });

  it('cancel keeps the number: reason required, numbering has no gaps', async () => {
    const d = await mk({ description: 'هيتلغي' });
    const s = (await submit(d)).body;
    expect((await post(`${E}/${d.id}/cancel`, { rev: s.rev, reason: 'x' }, creator)).status).toBe(400);
    const c = await post(`${E}/${d.id}/cancel`, { rev: s.rev, reason: 'اتكرر بالغلط' }, creator);
    expect([c.status, c.body.status, c.body.cancelReason, c.body.code]).toEqual([200, 'ملغي', 'اتكرر بالغلط', s.code]);
    const n = (await t.ds.query(`SELECT status FROM document_numbers WHERE document_id = $1`, [d.id]))[0];
    expect(n.status).toBe('cancelled');
    const nums = (await t.ds.query(`SELECT count(*)::int AS c, max(number)::int AS m FROM document_numbers WHERE scope = 'general-expense'`))[0];
    expect(nums.c).toBe(nums.m);
    const list = (await get(`${E}?status=${encodeURIComponent('ملغي')}`)).body;
    expect(list.rows.every((r: { status: string }) => r.status === 'ملغي')).toBe(true);
  });

  it('custody: balance check is a warning on sites payment, FIFO shows the oldest unsettled amount', async () => {
    const empty = (await get(`${E}/custody`)).body;
    expect([empty.balance, empty.unsettled, empty.oldestDate]).toEqual(['0.000000', '0.000000', null]);
    expect((await get(`${E}/custody`, outsider)).status).toBe(403);
    const d = await mk({ payMethod: 'sites', description: 'عُهدة موقع' });
    const before = (await get(`${E}/${d.id}`)).body.custody;
    expect([before.enough, before.available]).toEqual([false, '0.000000']);
    // تمويل 20000 في 2026-11-05 ثم صرف 12500 في 2026-11-20 (FIFO): الباقي 7500 من تمويل 01-05
    const sites = acc['1212'].id, cash = acc['1211'].id;
    const jr = async (id: string, no: string, date: string, dr: string, cr: string) => {
      await t.ds.query(`INSERT INTO gl_journals (id, number, date, status, source, total, created_by, posted_by, posted_at) VALUES ($1, NULL, $2, 'draft', 'manual', $3, gen_random_uuid(), NULL, NULL)`, [id, date, dr === '0' ? cr : dr]);
      await t.ds.query(`INSERT INTO gl_journal_lines (journal_id, line_no, account_id, debit, credit) VALUES ($1, 1, $2, $3, $4), ($1, 2, $5, $6, $7)`, [id, sites, dr, cr, cash, cr, dr]);
      await t.ds.query(`UPDATE gl_journals SET status = 'posted', number = $2, posted_by = gen_random_uuid(), posted_at = now() WHERE id = $1`, [id, no]);
    };
    await jr('gx-j-fund', 'GXT-1', '2026-11-05', '20000', '0');
    await jr('gx-j-spend', 'GXT-2', '2026-11-20', '0', '12500');
    const c = (await get(`${E}/custody`)).body;
    expect([c.balance, c.unsettled, c.oldestDate]).toEqual(['7500.000000', '7500.000000', '2026-11-05']);
    expect(c.ageDays).toBeGreaterThan(0);
    const after = (await get(`${E}/${d.id}`)).body.custody;
    expect([after.enough, after.available]).toEqual([false, '7500.000000']);
    const small = await mk({ payMethod: 'sites', lines: [line({ quantity: '1', unitPrice: '500' })] });
    expect((await get(`${E}/${small.id}`)).body.custody.enough).toBe(true);
    expect((await submit(d)).status).toBe(200); // تحذير مش منع
  });

  it('prepaid: schedule closes to the total, entry debits 1246, amortization posts monthly after the original is posted', async () => {
    const bad = await post(E, body({ prepaidMonths: 1 }), creator);
    expect(bad.status).toBe(400);
    const d = await mk({ accountId: acc['6121'].id, projectId: undefined, description: 'إيجار سنة مقدم', lines: [line({ quantity: '1', unitPrice: '10000' })], prepaidMonths: 3, prepaidFrom: '2027-03-10' });
    const full = (await get(`${E}/${d.id}`)).body;
    expect(full.schedule.map((x: { date: string; amount: string }) => [x.date, x.amount])).toEqual([['2027-03-31', '3333.333333'], ['2027-04-30', '3333.333333'], ['2027-05-31', '3333.333334']]);
    expect((await get(`${E}/${d.id}/preview`)).body.lines.map((l: { accountCode: string }) => l.accountCode)).toEqual(['1246', '1211']);
    const s = (await submit(d)).body;
    expect((await post(`${E}/${d.id}/approve`, { rev: s.rev })).status).toBe(200);
    const P = `${G}/posting`;
    expect((await post(`${P}/templates/expense-prepaid/approve`, { note: 'مراجعة مبدئية' })).status).toBe(201);
    // الدفعة 4: قيد المصروف اترحّل مع اعتماده
    const src = (await t.ds.query(`SELECT id FROM gl_journals WHERE source_type = 'expense-item' AND source_id = $1 AND status = 'posted'`, [d.id]))[0].id;
    const lines = await t.ds.query(`SELECT a.code, l.debit::text AS debit FROM gl_journal_lines l JOIN gl_accounts a ON a.id = l.account_id WHERE l.journal_id = $1 ORDER BY l.line_no`, [src]);
    expect(lines[0]).toEqual({ code: '1246', debit: '10000.000000' });
    const am = await post(`${P}/batches`, { docType: 'expense-prepaid', dateFrom: '2027-03-01', dateTo: '2027-04-30' });
    expect([am.status, am.body.journalCount]).toEqual([201, 2]);
    const js = await t.ds.query(`SELECT j.date::text AS date, l.debit::text AS debit FROM gl_journals j JOIN gl_journal_lines l ON l.journal_id = j.id WHERE j.source_type = 'expense-prepaid' AND l.debit > 0 ORDER BY j.date`);
    expect(js).toEqual([{ date: '2027-03-31', debit: '3333.333333' }, { date: '2027-04-30', debit: '3333.333333' }]);
    const rest = await post(`${P}/batches`, { docType: 'expense-prepaid', dateFrom: '2027-03-01', dateTo: '2027-05-31' });
    expect([rest.status, rest.body.journalCount]).toEqual([201, 1]);
    // المصروف المقدم مايتلغيش وله أقساط إطفاء
    const now = (await get(`${E}/${d.id}`)).body;
    expect((await post(`${E}/${d.id}/cancel`, { rev: now.rev, reason: 'غلط' })).body.code).toBe('HAS_AMORTIZATION');
  });

  it('payments: credit expense settles by partial then full payments, numbered, cancellable until posted', async () => {
    const cash = await mk({ description: 'نقدي مش آجل' });
    const cs = (await submit(cash)).body;
    await post(`${E}/${cash.id}/approve`, { rev: cs.rev });
    const pay = (id: string, b: Record<string, unknown>, tok = admin) => post(`${E}/${id}/payments`, { payDate: '2027-03-01', payMethod: 'bank', ...b }, tok);
    expect((await pay(cash.id, { amount: '10' })).body.code).toBe('NOT_CREDIT');
    expect((await pay(cash.id, { amount: '10' }, viewer)).status).toBe(403);
    const d = await mk({ accountId: acc['6121'].id, projectId: undefined, description: 'صيانة آجل', partyName: 'ورشة الصيانة', payMethod: 'credit', creditAccountId: acc['2242'].id, lines: [line({ quantity: '1', unitPrice: '9000' })] });
    expect((await pay(d.id, { amount: '10' })).body.code).toBe('NOT_APPROVED');
    const s = (await submit(d)).body;
    expect((await post(`${E}/${d.id}/approve`, { rev: s.rev })).status).toBe(200);
    expect((await pay(d.id, { amount: '10', payDate: '2000-01-01' })).body.code).toBe('BEFORE_EXPENSE');
    expect((await pay(d.id, { amount: '0' })).status).toBe(400);
    expect((await pay(d.id, { amount: '9000.000001' })).body.code).toBe('OVERPAY');
    const p1 = await pay(d.id, { amount: '4000' });
    expect([p1.status, p1.body.payments.paid, p1.body.payments.remaining, p1.body.payments.rows[0].code]).toEqual([201, '4000.000000', '5000.000000', 'GXP-2027-00001']);
    const p2 = await pay(d.id, { amount: '5000', payMethod: 'cash' });
    expect([p2.body.payments.remaining, p2.body.payments.settled, p2.body.payments.canPay]).toEqual(['0.000000', true, false]);
    expect((await pay(d.id, { amount: '1' })).body.code).toBe('OVERPAY');
    const exp = (await get(`${E}/${d.id}`)).body;
    expect((await post(`${E}/${d.id}/cancel`, { rev: exp.rev, reason: 'محاولة إلغاء' })).body.code).toBe('HAS_PAYMENTS');
    // إلغاء الدفعة الأولى يرجّع المتبقي، والرقم محجوز
    const first = exp.payments.rows[0];
    const cx = await post(`${E}/${d.id}/payments/${first.id}/cancel`, { rev: first.rev, reason: 'مبلغ غلط' });
    expect([cx.status, cx.body.payments.remaining, cx.body.payments.rows[0].status]).toEqual([200, '4000.000000', 'ملغية']);
    expect((await post(`${E}/${d.id}/payments/${first.id}/cancel`, { rev: first.rev, reason: 'تاني' })).body.code).toBe('ALREADY_CANCELLED');
    const p3 = await pay(d.id, { amount: '4000' });
    expect(p3.body.payments.rows.map((r: { code: string }) => r.code)).toEqual(['GXP-2027-00001', 'GXP-2027-00002', 'GXP-2027-00003']);
    // الترحيل: الأصل اترحّل مع اعتماده، والسداد القديم (قبل اعتماد قالبه) بدفعة
    const P = `${G}/posting`;
    expect((await post(`${P}/templates/expense-payment/approve`, { note: 'مراجعة مبدئية' })).status).toBe(201);
    const w = { docType: 'expense-payment', dateFrom: '2027-03-01', dateTo: '2027-03-31' };
    expect(await t.ds.query(`SELECT status FROM gl_journals WHERE source_type = 'expense-item' AND source_id = $1`, [d.id])).toEqual([{ status: 'posted' }]);
    const g = await post(`${P}/batches`, w);
    expect([g.status, g.body.journalCount]).toEqual([201, 2]);
    const rows = await t.ds.query(`SELECT a.code, l.debit::text AS debit, l.credit::text AS credit FROM gl_journals j JOIN gl_journal_lines l ON l.journal_id = j.id JOIN gl_accounts a ON a.id = l.account_id WHERE j.source_type = 'expense-payment' ORDER BY j.date, j.source_id, l.line_no`);
    expect(rows.filter((r: { debit: string }) => Number(r.debit) > 0).every((r: { code: string }) => r.code === '2242')).toBe(true);
    expect(rows.filter((r: { credit: string }) => Number(r.credit) > 0).map((r: { code: string }) => r.code).sort()).toEqual(['1211', '1213']);
  });

  it('mandatory attachment limit: the saved limit really blocks sending an expense without a file; only finance manager / settings holders change it', async () => {
    const acc = await newUser(t, admin, 'gx_thr', 'glAccountant');
    const fm = await newUser(t, admin, 'gx_thr_fm', 'financeManager');
    expect((await post('/api/v1/expenses/settings', { attachThreshold: '1' }, acc.token)).status).toBe(403);
    expect((await post('/api/v1/expenses/settings', { attachThreshold: 'x' }, acc.token)).status).toBe(403); // 403 قبل 400
    expect((await post('/api/v1/expenses/settings', { attachThreshold: '3000' }, fm.token)).status).toBe(201);
    expect((await get(`${E}/options`)).body.attachThreshold).toBe('3000.000000');
    const over = await mk({ description: 'فوق حد المرفق', lines: [line({ quantity: '1', unitPrice: '3000' })] });
    const r = await submit(over);
    expect([r.status, r.body.code]).toEqual([400, 'ATTACHMENT_REQUIRED']);
    const under = await mk({ description: 'تحت حد المرفق', lines: [line({ quantity: '1', unitPrice: '2999.999999' })] });
    expect((await submit(under)).status).toBe(200);
    expect((await post('/api/v1/expenses/settings', { attachThreshold: '0' })).status).toBe(201);
    expect((await submit(over)).status).toBe(200);
  });

  it('approval limit: above the amount only the finance manager (or admin) approves; limit is admin/finance only', async () => {
    const acc1 = await newUser(t, admin, 'gx_acc', 'glAccountant');
    const fm = await newUser(t, admin, 'gx_fm', 'financeManager');
    for (const u of [acc1, fm]) expect((await t.http().put(`/api/users/${u.id}/doc-actions`).set(bearer(admin)).send({ approve: true, reject: true })).status).toBe(200);
    expect((await get(`${E}/options`, acc1.token)).body.canSetLimit).toBe(false);
    expect((await t.http().put(`${E}/approval-limit`).set(bearer(acc1.token)).send({ limit: '5000' })).status).toBe(403);
    expect((await t.http().put(`${E}/approval-limit`).set(bearer(outsider)).send({ limit: '5000' })).status).toBe(403);
    expect((await t.http().put(`${E}/approval-limit`).set(bearer(admin)).send({ limit: '-1' })).status).toBe(400);
    const set = await t.http().put(`${E}/approval-limit`).set(bearer(fm.token)).send({ limit: '5000' });
    expect([set.status, set.body.approvalLimit]).toEqual([200, '5000.000000']);
    expect((await get(`${E}/options`, fm.token)).body).toMatchObject({ approvalLimit: '5000.000000', canSetLimit: true });
    const big = await mk({ description: 'كبير' });
    const bs = (await submit(big)).body;
    const asBig = (await get(`${E}/${big.id}`, acc1.token)).body;
    expect([asBig.can.needsFinanceApproval, asBig.can.approve]).toEqual([true, false]);
    const no = await post(`${E}/${big.id}/approve`, { rev: bs.rev }, acc1.token);
    expect([no.status, no.body.code]).toEqual([403, 'FINANCE_APPROVAL_REQUIRED']);
    const ok = await post(`${E}/${big.id}/approve`, { rev: bs.rev }, fm.token);
    expect([ok.status, ok.body.status]).toEqual([200, 'معتمد']);
    const small = await mk({ description: 'صغير', lines: [line({ quantity: '1', unitPrice: '4999.999999' })] });
    const ss = (await submit(small)).body;
    expect((await get(`${E}/${small.id}`, acc1.token)).body.can).toMatchObject({ needsFinanceApproval: false, approve: true });
    expect((await post(`${E}/${small.id}/approve`, { rev: ss.rev }, acc1.token)).status).toBe(200);
    const edge = await mk({ description: 'على الحد بالظبط', lines: [line({ quantity: '1', unitPrice: '5000' })] });
    const es = (await submit(edge)).body;
    expect((await post(`${E}/${edge.id}/approve`, { rev: es.rev }, acc1.token)).body.code).toBe('FINANCE_APPROVAL_REQUIRED');
    expect((await t.http().put(`${E}/approval-limit`).set(bearer(admin)).send({ limit: '0' })).body.approvalLimit).toBe('0.000000');
    expect((await post(`${E}/${edge.id}/approve`, { rev: es.rev }, acc1.token)).status).toBe(200);
  });

  it('tree: totals roll up the chart of accounts per status, attention filter keeps only what needs action', async () => {
    type N = { code: string; level: number; pending: string; approved: string; draft: string; committed: string; attention: number; count: number; children: N[] };
    const flat = (n: N[]): N[] => n.flatMap((x) => [x, ...flat(x.children)]);
    const W = 'from=2028-03-01&to=2028-03-31';
    const d = { expenseDate: '2028-03-10' };
    const pend = await mk({ ...d, description: 'معلّق' }); expect((await submit(pend)).status).toBe(200);
    const appr = await mk({ ...d, description: 'معتمد' }); const as = (await submit(appr)).body;
    expect((await post(`${E}/${appr.id}/approve`, { rev: as.rev })).status).toBe(200);
    const rent = await mk({ ...d, accountId: acc['6121'].id, projectId: undefined, description: 'إيجار مسودة', lines: [line({ quantity: '1', unitPrice: '25000' })] });
    const gone = await mk({ ...d, description: 'هيتلغي' }); const gs = (await submit(gone)).body;
    expect((await post(`${E}/${gone.id}/cancel`, { rev: gs.rev, reason: 'تجربة' })).status).toBe(200);
    expect((await get(`${E}/tree?${W}`, outsider)).status).toBe(403);
    expect((await get(`${E}/tree?from=bad`)).status).toBe(400);
    expect((await get(`${E}/tree?attention=2`)).status).toBe(400);
    const full = (await get(`${E}/tree?${W}`)).body;
    const nodes = flat(full.roots);
    const n5151 = nodes.find((n) => n.code === '5151')!, n6121 = nodes.find((n) => n.code === '6121')!;
    expect(n5151).toMatchObject({ pending: '12500.000000', approved: '12500.000000', committed: '25000.000000', count: 2, attention: 2 });
    expect(n6121).toMatchObject({ draft: '25000.000000', committed: '0.000000', count: 1, attention: 0 });
    // الأب مجموع أولاده، والإجمالي مجموع الجذور، والملغي مش محسوب
    const root = full.roots.find((r: N) => flat(r.children).some((c) => c.code === '5151'))!;
    expect(root.level).toBe(0);
    expect(full.total).toMatchObject({ pending: '12500.000000', approved: '12500.000000', draft: '25000.000000', committed: '25000.000000', count: 3, attention: 2 });
    expect(nodes.some((n) => n.count === 0)).toBe(false);
    const att = (await get(`${E}/tree?${W}&attention=1`)).body;
    expect(att.attentionOnly).toBe(true);
    expect(att.total).toMatchObject({ draft: '0.000000', committed: '25000.000000', count: 2 });
    expect(flat(att.roots).some((n: N) => n.code === '6121')).toBe(false);
    const lst = (await get(`${E}?${W}&attention=1`)).body;
    expect([lst.total, lst.rows.map((r: { description: string }) => r.description).sort()]).toEqual([2, ['معتمد', 'معلّق']]);
    expect((await get(`${E}?${W}`)).body.total).toBe(4);
    expect(rent.id).toBeTruthy();
  });

  it('allocation: splittable items spread over projects, must be fully allocated before submit, entry debits each project cost center', async () => {
    expect((await sync(t, admin, { changes: [{ collection: 'projects', id: 'p2', op: 'upsert', baseRev: 0, set: { name: 'مدينة الورد', code: 'PRJ-002' } }] })).status).toBe(200);
    expect((await post(`${G}/cost-centers/sync-projects`)).status).toBe(201);
    const split = (over: Record<string, unknown> = {}) => body({ expenseDate: '2028-04-10', projectId: undefined, ...over });
    const al = (p: string, amount: string) => ({ projectId: p, amount });
    const bad = async (over: Record<string, unknown>) => (await post(E, split(over), creator)).body.code;
    expect(await bad({ allocations: [al('p1', '100')], projectId: 'p1' })).toBe('PROJECT_WITH_ALLOCATIONS');
    expect(await bad({ accountId: acc['6121'].id, allocations: [al('p1', '100')] })).toBe('NOT_SPLITTABLE');
    expect(await bad({ allocations: [al('p1', '100'), al('p1', '200')] })).toBe('DUPLICATE_PROJECT');
    expect(await bad({ allocations: [al('p1', '12500.000001')] })).toBe('OVER_ALLOCATED');
    expect(await bad({ allocations: [al('p1', '0')] })).toBe('VALIDATION');
    expect(await bad({ allocations: [al('nope', '100')] })).toBe('VALIDATION');
    const d = await mk(split({ allocations: [al('p1', '7500.5')] }));
    const g1 = (await get(`${E}/${d.id}`)).body;
    expect(g1.allocations).toMatchObject({ allocated: '7500.500000', unallocated: '4999.500000' });
    const miss = await submit(d);
    expect([miss.status, miss.body.code]).toEqual([400, 'ALLOCATION_MISMATCH']);
    const up = await patch(`${E}/${d.id}`, { ...split({ allocations: [al('p1', '7500.5'), al('p2', '4999.5')] }), rev: g1.rev }, creator);
    expect(up.status).toBe(200);
    expect(up.body.allocations).toMatchObject({ allocated: '12500.000000', unallocated: '0.000000' });
    const s = await submit({ id: d.id, rev: up.body.rev }); expect([s.status, s.body.status]).toEqual([200, "بانتظار الاعتماد"]);
    expect((await post(`${E}/${d.id}/approve`, { rev: s.body.rev })).status).toBe(200);
    const pv = (await get(`${E}/${d.id}/preview`)).body;
    expect(pv.balanced).toBe(true);
    const debits = pv.lines.filter((l: { debit: string }) => l.debit !== '0.000000');
    expect(debits.map((l: { accountCode: string; debit: string; costCenter: string }) => [l.accountCode, l.debit])).toEqual([['5151', '7500.500000'], ['5151', '4999.500000']]);
    expect(new Set(debits.map((l: { costCenter: string }) => l.costCenter)).size).toBe(2);
    expect(pv.lines.filter((l: { credit: string }) => l.credit !== '0.000000').map((l: { credit: string }) => l.credit)).toEqual(['12500.000000']);
    // الموزَّع بيبان في شجرة الحسابات بإجماليه
    const tr = (await get(`${E}/tree?from=2028-04-01&to=2028-04-30`)).body;
    expect(tr.total).toMatchObject({ approved: '12500.000000', count: 1 });
  });

  it('extras: yearly item budget warns (not blocks), recurring makes one draft per month, batch is all-or-nothing', async () => {
    const put = (path: string, b: Record<string, unknown>, tok = admin) => t.http().put(path).set(bearer(tok)).send(b);
    const plain = (await newUser(t, admin, 'gx_acc2', 'glAccountant')).token;
    // --- الميزانية
    expect((await put(`${E}/budgets`, { accountId: acc['5151'].id, year: 2030, amount: '10000' }, outsider)).status).toBe(403);
    expect((await put(`${E}/budgets`, { accountId: acc['5151'].id, year: 2030, amount: '10000' }, plain)).status).toBe(403);
    expect((await put(`${E}/budgets`, { accountId: acc['5151'].id, year: 2030, amount: '-1' })).status).toBe(400);
    expect((await put(`${E}/budgets`, { accountId: acc['5100']?.id ?? acc['515'].id, year: 2030, amount: '10' })).status).toBe(400);
    const set = await put(`${E}/budgets`, { accountId: acc['5151'].id, year: 2030, amount: '10000' });
    expect(set.status).toBe(200);
    const big = await mk({ expenseDate: '2030-05-01', description: 'فوق الميزانية' });
    expect((await get(`${E}/${big.id}`)).body.budget).toMatchObject({ year: 2030, budget: '10000.000000', used: '0.000000', after: '12500.000000', remaining: '-2500.000000', over: true });
    const sb = await submit(big); expect(sb.status).toBe(200); // تحذير مش منع
    expect((await get(`${E}/budgets?year=2030`)).body.rows).toEqual([expect.objectContaining({ code: '5151', budget: '10000.000000', used: '12500.000000', remaining: '-2500.000000', over: true })]);
    expect((await get(`${E}/${(await mk({ expenseDate: '2031-01-01' })).id}`)).body.budget).toBeNull();
    expect((await put(`${E}/budgets`, { accountId: acc['5151'].id, year: 2030, amount: '0' })).body.rows).toEqual([]);
    // --- المتكرر
    const rec = { name: 'إيجار المقر', accountId: acc['6121'].id, description: 'إيجار المقر الشهري', amount: '25000', dayOfMonth: 5, payMethod: 'cash' };
    expect((await post(`${E}/recurring`, rec, outsider)).status).toBe(403);
    expect((await post(`${E}/recurring`, { ...rec, dayOfMonth: 31 }, creator)).status).toBe(400);
    expect((await post(`${E}/recurring`, { ...rec, accountId: 'nope' }, creator)).status).toBe(400);
    const mkRec = await post(`${E}/recurring`, rec, creator);
    expect([mkRec.status, mkRec.body.amount, mkRec.body.active]).toEqual([201, '25000.000000', true]);
    const g1 = await post(`${E}/recurring/generate`, { month: '2030-06' }, creator);
    expect([g1.status, g1.body.created.length, g1.body.skipped.length, g1.body.failed.length]).toEqual([200, 1, 0, 0]);
    const draft = (await get(`${E}/${g1.body.created[0].expenseId}`)).body;
    expect([draft.status, draft.expenseDate, draft.total, draft.code]).toEqual(['مسودة', '2030-06-05', '25000.000000', null]);
    // «المصاريف الدورية» للمجموعة 6 بس: قالب على حساب تكاليف مابيظهرش ولا بيتولّد مع المصروفات
    const site = await post(`${E}/recurring`, { ...rec, name: 'إيجار موقع', accountId: acc['5151'].id, projectId: 'p1' }, creator);
    expect(site.status).toBe(201);
    expect((await get(`${E}/recurring?codes=6`)).body.rows.map((r: { accountCode: string }) => r.accountCode)).toEqual(['6121']);
    expect((await get(`${E}/recurring?codes=x`)).status).toBe(400);
    const only6 = await post(`${E}/recurring/generate`, { month: '2030-09', codes: '6' }, creator);
    expect(only6.body.created.map((c: { recurringId: string }) => c.recurringId)).toEqual([mkRec.body.id]);
    expect((await t.http().patch(`${E}/recurring/${site.body.id}`).set(bearer(creator)).send({ active: false })).status).toBe(200);
    const g2 = await post(`${E}/recurring/generate`, { month: '2030-06' }, creator);
    expect([g2.body.created.length, g2.body.skipped.length]).toEqual([0, 1]);
    expect((await post(`${E}/recurring/generate`, { month: '2030-13' }, creator)).status).toBe(400);
    expect((await t.http().patch(`${E}/recurring/${mkRec.body.id}`).set(bearer(creator)).send({ active: false })).body.active).toBe(false);
    expect((await post(`${E}/recurring/generate`, { month: '2030-07' }, creator)).body.created).toEqual([]);
    expect((await get(`${E}/recurring`)).body.rows[0]).toMatchObject({ lastMonth: '2030-09', active: false });
    // --- الدفعة
    const before = (await get(E)).body.total;
    const okItem = (n: number) => body({ expenseDate: '2030-08-01', description: `دفعة ${n}`, projectId: undefined, accountId: acc['6121'].id });
    const badBatch = await post(`${E}/batch`, { items: [okItem(1), { ...okItem(2), accountId: 'nope' }] }, creator);
    expect([badBatch.status, badBatch.body.row]).toEqual([400, 2]);
    expect((await get(E)).body.total).toBe(before);
    expect((await post(`${E}/batch`, { items: [okItem(1)] }, outsider)).status).toBe(403);
    expect((await post(`${E}/batch`, { items: [] }, creator)).status).toBe(400);
    const okBatch = await post(`${E}/batch`, { items: [okItem(1), okItem(2)] }, creator);
    expect([okBatch.status, okBatch.body.created]).toEqual([201, 2]);
    expect((await get(E)).body.total).toBe(before + 2);
  });

  it('a group 6 draft lands on the admin cost center at once; a group 5 draft waits for its project', async () => {
    expect((await mk({ accountId: acc['6121'].id, projectId: undefined })).costCenterName).toBe('الإدارة العامة');
    expect((await mk({ projectId: undefined })).costCenterName).toBeNull();
  });

  it('project scope: neither the project nor its cost center can be charged from outside the scope', async () => {
    const scoped = (await newUser(t, admin, 'gx_scoped', 'custom', { pages: [{ page: 'expenses', view: true, add: true, edit: true, delete: false }], projectScope: ['p2'] })).token;
    const cc = (await get(`${E}/options`)).body.costCenters.find((c: { projectId: string | null }) => c.projectId === 'p1').id;
    for (const over of [{ projectId: 'p1' }, { projectId: undefined, costCenterId: cc }]) {
      const r = await post(E, body(over), scoped);
      expect([r.status, r.body.code]).toEqual([403, 'OUT_OF_PROJECT_SCOPE']);
    }
    // اللي نطاقه مفتوح بيسجّل بمركز التكلفة، والمشروع بيتحدد منه
    expect((await mk({ projectId: undefined, costCenterId: cc })).projectId).toBe('p1');
  });

  it('ledger=1 adds posted group 6 movements without a document (63, 66, payroll) to the list, cards and tree', async () => {
    type Row = { id: string; ledger?: boolean; accountCode: string; total: string; expenseDate: string; journal: { number: string } | null };
    type N = { code: string; ledger: string; committed: string; count: number; children: N[] };
    const flat = (n: N[]): N[] => n.flatMap((x) => [x, ...flat(x.children)]);
    const cc = (await get(`${E}/options`)).body.costCenters.find((c: { kind: string }) => c.kind === 'admin').id;
    const jr = async (id: string, code: string, amount: string, date: string, source: string | null = null, reversalOf: string | null = null) => {
      await t.ds.query(`INSERT INTO gl_journals (id, date, status, source, source_type, source_id, reversal_of, total, created_by, description) VALUES ($1, $2, 'draft', 'manual', $3, $4, $5, $6, gen_random_uuid(), 'قيد تسوية')`, [id, date, source, source && id, reversalOf, amount]);
      const [debit, credit] = reversalOf ? ['3111', code] : [code, '3111'];
      await t.ds.query(`INSERT INTO gl_journal_lines (journal_id, line_no, account_id, cost_center_id, debit, credit) VALUES ($1, 1, $2, $5, $4, 0), ($1, 2, $3, $5, 0, $4)`, [id, acc[debit].id, acc[credit].id, amount, cc]);
      await t.ds.query(`UPDATE gl_journals SET status = 'posted', number = upper($1), posted_by = gen_random_uuid(), posted_at = now() WHERE id = $1`, [id]);
    };
    await jr('lg-dep', '6311', '1500.25', '2026-11-30'); await jr('lg-tax', '6611', '300', '2026-11-28'); await jr('lg-pay', '6111', '7000', '2026-11-25', 'dues-accrual');
    // اللي مستنده ظاهر أصلاً أو إقفال السنة مايتعدّش تاني
    await jr('lg-doc', '6121', '999', '2026-11-20', 'expense-item'); await jr('lg-doc-rev', '6121', '999', '2026-11-21', null, 'lg-doc');
    await jr('lg-amort', '6121', '888', '2026-11-20', 'expense-prepaid'); await jr('lg-close', '6121', '777', '2026-11-20', 'year-closing');
    const office = { accountId: acc['6121'].id, projectId: undefined, expenseDate: '2026-11-26' };
    await mk(office);
    const gone = (await submit(await mk({ ...office, description: 'هيتلغي' }))).body;
    expect((await post(`${E}/${gone.id}/cancel`, { rev: gone.rev, reason: 'تجربة' })).status).toBe(200);
    const back = (await submit(await mk({ ...office, description: 'هيترفض' }))).body;
    expect((await post(`${E}/${back.id}/reject`, { rev: back.rev, reason: 'تجربة' })).status).toBe(200);
    const Q = 'codes=6&from=2026-11-01&to=2026-11-30';

    // الدفتر محتاج صلاحية التقارير المالية فوق صلاحية المصروفات، والرفض قبل فحص المدخلات
    const hr = (await newUser(t, admin, 'gx_hr', 'hr')).token;
    expect((await get(`${E}?${Q}`, hr)).status).toBe(200);
    for (const u of [`${E}?${Q}&ledger=1`, `${E}/tree?${Q}&ledger=1`, `${E}?ledger=1&from=bad`]) expect((await get(u, hr)).status).toBe(403);
    expect((await get(`${E}?${Q}&ledger=2`)).status).toBe(400);

    const docs = (await get(`${E}?${Q}`)).body;
    expect([docs.total, docs.cards.count, docs.cards.sum, docs.rows.some((r: Row) => r.ledger)]).toEqual([3, 1, '12500.000000', false]);
    const all = (await get(`${E}?${Q}&ledger=1`)).body;
    expect([all.total, all.cards.count, all.cards.sum]).toEqual([6, 4, '21300.250000']);
    expect(all.cards).toMatchObject({ ledgerCount: 3, ledgerSum: '8800.250000' });
    expect(all.rows.filter((r: Row) => r.ledger).map((r: Row) => [r.accountCode, r.total, r.journal?.number])).toEqual([['6311', '1500.250000', 'LG-DEP'], ['6611', '300.000000', 'LG-TAX'], ['6111', '7000.000000', 'LG-PAY']]);
    expect(all.rows.map((r: Row) => r.expenseDate)).toEqual(['2026-11-30', '2026-11-28', '2026-11-26', '2026-11-26', '2026-11-26', '2026-11-25']);
    const pages = [(await get(`${E}?${Q}&ledger=1&limit=4`)).body, (await get(`${E}?${Q}&ledger=1&limit=4&offset=4`)).body];
    expect(pages.flatMap((p) => p.rows.map((r: Row) => r.id))).toEqual(all.rows.map((r: Row) => r.id));
    expect((await get(`${E}?${Q.replace('codes=6', 'codes=611')}&ledger=1`)).body.rows.map((r: Row) => r.accountCode)).toEqual(['6111']);
    // فلتر الحالة و«يحتاج انتباه» للسندات بس
    for (const f of ['status=مسودة', 'attention=1']) expect((await get(`${E}?${Q}&ledger=1&${encodeURI(f)}`)).body.cards.ledgerCount).toBe(0);

    const tree = (await get(`${E}/tree?${Q}&ledger=1`)).body;
    const by = Object.fromEntries(flat(tree.roots).map((n) => [n.code, n]));
    expect([by['6311'].ledger, by['63'].ledger, by['66'].ledger, by['611'].ledger, by['6121'].ledger, by['6121'].committed]).toEqual(['1500.250000', '1500.250000', '300.000000', '7000.000000', '0.000000', '0.000000']);
    expect(tree.total).toMatchObject({ ledger: '8800.250000' });
    // الفروع بتفضل ظاهرة حتى لو مفيش حركة في الفترة، من غير حسابات تحليلية فاضية
    const empty = flat((await get(`${E}/tree?codes=6&ledger=1&from=2019-01-01&to=2019-01-31`)).body.roots).map((n) => n.code);
    expect(['61', '62', '63', '64', '65', '66'].every((c) => empty.includes(c))).toBe(true);
    expect(empty.some((c) => c.length > 3 || c.startsWith('5'))).toBe(false);
    expect((await get(`${E}/tree?codes=6&from=2019-01-01&to=2019-01-31`)).body.roots).toEqual([]);
  });

  it('a voucher, its edit, approval, rejection and cancellation, a batch and a recurring expense are each saved on one connection', async () => {
    const center = (await get(`${E}/options`)).body.costCenters.find((c: { projectId: string | null }) => c.projectId === 'p1').id;
    await onOneConnection(t, async (_, ok) => {
      const act = (d: { id: string; rev: number }, verb: string, more: Record<string, unknown> = {}) => ok(post(`${E}/${d.id}/${verb}`, { rev: d.rev, ...more }));
      const d = await ok(post(E, body(), creator));
      const fixed = await ok(patch(`${E}/${d.id}`, { rev: d.rev, ...body({ projectId: undefined, costCenterId: center }) }, creator)); expect(fixed.projectId).toBe('p1');
      await act(await act(await ok(submit(fixed)), 'approve'), 'cancel', { reason: 'تجربة' });
      await act(await ok(submit(await ok(post(E, body(), creator)))), 'reject', { reason: 'تجربة' });
      expect((await ok(post(`${E}/batch`, { items: [body(), body({ accountId: acc['6121'].id, projectId: undefined })] }, creator))).created).toBe(2);
      const r = await ok(post(`${E}/recurring`, { name: 'إيجار مخزن الموقع', accountId: acc['5151'].id, projectId: 'p1', description: 'إيجار المخزن', amount: '10', dayOfMonth: 1, payMethod: 'cash' }, creator));
      expect((await ok(post(`${E}/recurring/generate`, { month: '2027-09', recurringId: r.id }, creator))).created).toHaveLength(1);
    });
  });

  it('paying a credit expense, and cancelling the payment, are each saved on one connection', async () => {
    const d = await mk({ accountId: acc['6121'].id, projectId: undefined, description: 'صيانة صغيرة بالآجل', partyName: 'ورشة', payMethod: 'credit', creditAccountId: acc['2242'].id, lines: [line({ quantity: '1', unitPrice: '10' })] });
    expect((await post(`${E}/${d.id}/approve`, { rev: (await submit(d)).body.rev })).status).toBe(200);
    await onOneConnection(t, async (send) => {
      const p = await send(post(`${E}/${d.id}/payments`, { payDate: '2027-03-01', payMethod: 'cash', amount: '10' })); expect([p.status, p.body.message]).toEqual([201, undefined]);
      const c = await send(post(`${E}/${d.id}/payments/${p.body.payments.rows[0].id}/cancel`, { rev: p.body.payments.rows[0].rev, reason: 'تجربة' })); expect([c.status, c.body.message]).toEqual([200, undefined]);
    });
  });
});
