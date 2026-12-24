import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * 10.6 — الأرصدة الافتتاحية (DEC-0148 د-10، Policy F): النموذج بأرصدة البرنامج يوم قبل التاريخ، والسطور من الملف بالأكواد (والطرف إلزامي على حسابات المراقبة)،
 * والمطابقة بالبرنامج (الفروق محتاجة قبول صريح بسبب)، والتوازن، والاعتماد، والقيد الافتتاحي (المدير المالي، غير اللي جهّزها)؛
 * وبعد الترحيل: اللي قبل التاريخ مغطّى (مابيتولّدش، والمطابقة متطابقة).
 */
describe('10.6 opening balances', () => {
  let t: TestApp;
  let admin: string;
  let acc: { id: string; token: string };
  let fm: { id: string; token: string };
  let k = 0;
  const G = '/api/v1/gl';
  const O = '/api/v1/gl/opening';
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `opn-key-${++k}`).send(body);
  const get = async (path: string, tok = admin) => (await t.http().get(path).set(bearer(tok))).body;
  const put = (path: string, body: Record<string, unknown>, tok: string) => t.http().put(path).set(bearer(tok)).send(body);
  const L = (accountCode: string, debit: string, credit: string, partyType = '', partyRef = '', evidence = '') => ({ accountCode, debit, credit, partyType: partyType || undefined, partyRef: partyRef || undefined, evidence });
  let setId = '';

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    const up = (collection: string, id: string, set: Record<string, unknown>) => ({ collection, id, op: 'upsert', baseRev: 0, set: { id, ...set } });
    expect((await sync(t, admin, { changes: [
      up('ledger.suppliers', 's1', { name: 'مورد الحديد', openingBalance: 250, extraFields: [], attachments: [] }),
      up('ledger.invoices', 'i0', { supplierId: 's1', invoiceNo: 'OLD-1', date: '2026-12-10', baseValue: 1000, vat: 140, stampDuty: 0, withheld: 10, totalInvoice: 1140, netInvoice: 1130, isReturn: false, attachments: [] }),
      up('ledger.payments', 'p0', { supplierId: 's1', date: '2026-12-20', direction: 'pay', method: 'نقدي', amount: 500, invoiceId: 'i0', paymentNo: 1 }),
      up('ledger.invoices', 'i1', { supplierId: 's1', invoiceNo: 'NEW-1', date: '2027-01-05', baseValue: 100, vat: 14, stampDuty: 0, withheld: 1, totalInvoice: 114, netInvoice: 113, isReturn: false, attachments: [] }),
      up('workers', 'w1', { name: 'عامل أول', code: 'WRK-001', dailyWage: 200, department: 'company' }),
      up('workerAttendance', 'a0', { workerId: 'w1', personId: 'w1', date: '2026-12-15', status: 'present', project: '' }),
      up('workerPayments', 'wp0', { personType: 'worker', personId: 'w1', workerId: 'w1', type: 'pay', date: '2026-12-20', amount: 100, payKind: 'daily' }),
    ] })).status).toBe(200);
    acc = await newUser(t, admin, 'opn_acc', 'glAccountant');
    fm = await newUser(t, admin, 'opn_fm', 'financeManager');
    await post(`${G}/accounts/load-template`);
    await post(`${G}/cost-centers/sync-projects`);
    await post(`${G}/fiscal-years`, { year: 2027 });
    for (const [c, n] of [['gl-opening', 'الأرصدة الافتتاحية'], ['gl-posting-batch', 'دفعة ترحيل']]) {
      await post('/api/v1/approvals/config/document-types', { code: c, name: n, module: 'gl.journals' });
      await post('/api/v1/approvals/config/workflows', { documentType: c, levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: fm.id }] }] });
    }
    for (const r of (await get('/api/v1/gl/posting/templates')).rows) await post(`/api/v1/gl/posting/templates/${r.docType}/approve`, {}, fm.token);
  });
  afterAll(async () => t?.close());

  it('one active set per date; template from the program balances on the day before', async () => {
    const c = await post(O, {}, acc.token);
    expect([c.status, c.body.asOf, c.body.status, c.body.check]).toEqual([201, '2027-01-01', 'draft', null]);
    setId = c.body.id;
    expect((await post(O, {}, acc.token)).body.message).toBe('فيه مجموعة افتتاحية شغّالة لتاريخ 2027-01-01 بالفعل');
    const tp = await get(`${O}/${setId}/template`, acc.token);
    // المورد: 250 + 1130 − 500 = 880 دائن على 2211؛ العامل: يوم × 200 − 100 = 100 دائن على 2221
    expect(tp.rows.map((r: Record<string, string>) => [r.accountCode, r.partyType, r.partyRef, r.debit, r.credit])).toEqual([['2211', 'supplier', 's1', '', '880.00'], ['2221', 'worker', 'w1', '', '100.00']]);
  });

  it('lines from the file: codes resolved, party required on control accounts and must match the account', async () => {
    const cur = await get(`${O}/${setId}`, acc.token);
    const set = (lines: unknown[]) => put(`${O}/${setId}/lines`, { rev: cur.rev, lines }, acc.token);
    expect((await set([L('9999', '1', '0')])).body.message).toBe('الصف 2: الحساب «9999» مش موجود في الدليل');
    expect((await set([L('2211', '0', '880')])).body.message).toBe('الصف 2: الحساب 2211 حساب مراقبة — اكتب الطرف');
    expect((await set([L('2221', '0', '880', 'supplier', 's1')])).body.message).toBe('الصف 2: الحساب 2221 مش حساب مراقبة لـ مورد');
    expect((await set([L('2211', '0', '880', 'supplier', 'مورد مش موجود')])).body.message).toBe('الصف 2: مورد «مورد مش موجود» مش موجود');
    // الطرف بالاسم أو الكود بيتعرف؛ والصفوف الفاضية بتتشال
    const ok = await set([L('2211', '0', '800', 'supplier', 'مورد الحديد', 'كشف حساب المورد'), L('2221', '0', '100', 'worker', 'WRK-001'), L('1211', '1500', '0', '', '', 'محضر جرد الخزينة'), L('1213', '', ''), L('3151', '0', '600')]);
    expect([ok.status, ok.body.lines.length, ok.body.totals.balanced]).toEqual([200, 4, true]);
    expect([ok.body.check.differences, ok.body.check.rows.find((r: { partyId: string }) => r.partyId === 's1').difference]).toEqual([1, '-80.00']);
  });

  it('submit: balanced; differences need explicit acceptance with a reason; then approve and post by another person', async () => {
    let cur = await get(`${O}/${setId}`, acc.token);
    expect((await post(`${O}/${setId}/submit`, { rev: cur.rev }, acc.token)).body.code).toBe('DIFFERENCES');
    // نصلّح الفرق (المورد = 880، والوسيط 520)
    cur = (await put(`${O}/${setId}/lines`, { rev: cur.rev, lines: [L('2211', '0', '880', 'supplier', 's1'), L('2221', '0', '100', 'worker', 'w1'), L('1211', '1500', '0'), L('3151', '0', '500')] }, acc.token)).body;
    expect([cur.totals.balanced, cur.totals.difference]).toEqual([false, '20.00']);
    expect((await post(`${O}/${setId}/submit`, { rev: cur.rev }, acc.token)).body.code).toBe('UNBALANCED');
    cur = (await put(`${O}/${setId}/lines`, { rev: cur.rev, lines: [L('2211', '0', '880', 'supplier', 's1'), L('2221', '0', '100', 'worker', 'w1'), L('1211', '1500', '0'), L('3151', '0', '520')] }, acc.token)).body;
    expect([cur.totals.balanced, cur.check.differences]).toEqual([true, 0]);
    cur = (await post(`${O}/${setId}/submit`, { rev: cur.rev }, acc.token)).body;
    expect(cur.status).toBe('submitted');
    await expect(t.ds.query(`DELETE FROM gl_opening_lines WHERE set_id = $1`, [setId])).rejects.toThrow(/GL_OPENING_LOCKED/);
    expect((await post(`/api/v1/approvals/requests/${cur.approvalRequestId}/approve`, {}, fm.token)).status).toBe(200);
    cur = await get(`${O}/${setId}`, acc.token);
    expect((await post(`${O}/${setId}/post`, { rev: cur.rev }, acc.token)).status).toBe(403);
    const p = await post(`${O}/${setId}/post`, { rev: cur.rev }, fm.token);
    expect([p.status, p.body.status]).toEqual([201, 'posted']);
    const j = await get(`${G}/journals/${p.body.journalId}`);
    expect([j.number, j.status, j.date, j.totals.debit]).toEqual(['JV-2027-00001', 'posted', '2027-01-01', '1500.00']);
    const parties = await t.ds.query(`SELECT party_type, party_id FROM gl_journal_lines WHERE journal_id = $1 AND party_type IS NOT NULL ORDER BY line_no`, [j.id]);
    expect(parties).toEqual([{ party_type: 'supplier', party_id: 's1' }, { party_type: 'worker', party_id: 'w1' }]);
  });

  it('after posting: documents before the date are covered (no generation; reconciliation matches with no opening item)', async () => {
    expect((await post('/api/v1/gl/posting/batches', { docType: 'supplier-invoice', dateFrom: '2026-12-01', dateTo: '2027-01-31' }, acc.token)).body.code).toBe('BEFORE_OPENING');
    // افتتاحي بتاريخ جاي: شاشة القوالب بتقول الترحيل بيبدأ إمتى
    expect((await get('/api/v1/gl/posting/batches', acc.token)).pending.startsOn).toBe(new Date().toISOString().slice(0, 10) < '2027-01-01' ? '2027-01-01' : null);
    const r = await get('/api/v1/gl/posting/reconciliation?asOf=2027-01-31', acc.token);
    const s1 = r.suppliers.rows.find((x: { partyId: string }) => x.partyId === 's1');
    // 880 (افتتاحي في الأستاذ) + 113 (فاتورة يناير مش مترحّلة) = 993
    expect([s1.subledger, s1.ledger, s1.opening, s1.unposted, s1.unexplained]).toEqual(['993.00', '880.00', '0.00', '113.00', '0.00']);
    const w1 = r.people.rows.find((x: { partyId: string }) => x.partyId === 'w1');
    expect([w1.subledger, w1.ledger, w1.unposted, w1.unexplained]).toEqual(['100.00', '100.00', '0.00', '0.00']);
    expect(r.reconciled).toBe(true);
    // الميزان متوازن والخزينة 1500
    const tb = await get(`${G}/reports/trial-balance`, acc.token);
    expect([tb.balanced, tb.rows.find((x: { code: string }) => x.code === '1211').closeDebit]).toEqual([true, '1500.00']);
  });
});
