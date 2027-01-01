import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/**
 * دورة الشيكات: وارد تحت التحصيل (اتحصّل/ارتد) وصادر تحت الصرف (اتصرف/ارتد)، وقيودها بقالب لازم يتعتمد، وبيان الشيكات.
 * بيانات اختبار وهمية بس.
 */
describe('cheque cycle: notices, posting, statement', () => {
  let t: TestApp;
  let admin: string;
  let acc: { id: string; token: string };
  let fm: { id: string; token: string };
  let approver: { id: string; token: string };
  let viewer: { id: string; token: string };
  let k = 0;
  const G = '/api/v1/gl';
  const P = '/api/v1/gl/posting';
  const C = '/api/v1/cheques';
  const S = '/api/v1/subcontractors';
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `chq-key-${++k}`).send(body);
  const get = async (path: string, tok = admin) => (await t.http().get(path).set(bearer(tok))).body;
  const gen = (docType: string, from = '2027-01-01', to = '2027-12-31') => post(`${P}/batches`, { docType, dateFrom: from, dateTo: to }, acc.token);
  const flow = async (batchId: string) => {
    let b = await get(`${P}/batches/${batchId}`);
    b = (await post(`${P}/batches/${batchId}/submit`, { rev: b.rev }, acc.token)).body;
    expect((await post(`/api/v1/approvals/requests/${b.approvalRequestId}/approve`, {}, fm.token)).status).toBe(200);
    b = await get(`${P}/batches/${batchId}`);
    return (await post(`${P}/batches/${batchId}/post`, { rev: b.rev }, fm.token)).body;
  };
  const stored = async (type: string, sourceId: string) => (await t.ds.query(
    `SELECT a.code, l.debit::text AS d, l.credit::text AS c, coalesce(l.party_id, '') AS party
       FROM gl_journal_lines l JOIN gl_accounts a ON a.id = l.account_id JOIN gl_journals j ON j.id = l.journal_id
      WHERE j.source_type = $1 AND j.source_id = $2 AND j.status <> 'cancelled' ORDER BY a.code, l.debit DESC`, [type, sourceId]))
    .map((r: { code: string; d: string; c: string; party: string }) => `${r.code}|${r.d}|${r.c}|${r.party}`);
  const col = (o: Record<string, unknown>) => t.http().post('/api/v1/client-collections').set(bearer(admin)).set('Idempotency-Key', `chq-col-${++k}`).send({ customerId: 'cu1', collectionDate: '2027-02-10', amount: '500', method: 'شيك', refNo: `C-${k}`, ...(o.method ? { treasuryId: bank } : {}), ...o });
  const notice = (tok: string, body: Record<string, unknown>) => post(`${C}/notices`, body, tok);
  const ids: Record<string, string> = {};
  let bank = '';

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      { collection: 'clients.customers', id: 'cu1', op: 'upsert', baseRev: 0, set: { id: 'cu1', name: 'عميل شيكات' } },
      { collection: 'ledger.suppliers', id: 's1', op: 'upsert', baseRev: 0, set: { name: 'مورد شيكات', openingBalance: 0, extraFields: [], attachments: [] } },
      { collection: 'projects', id: 'p1', op: 'upsert', baseRev: 0, set: { id: 'p1', name: 'مشروع شيكات', code: 'PRJ-009' } },
    ] })).status).toBe(200);
    acc = await newUser(t, admin, 'ch_acc', 'glAccountant');
    fm = await newUser(t, admin, 'ch_fm', 'financeManager');
    approver = await newUser(t, admin, 'ch_ap', 'custom', { pages: [] });
    viewer = await newUser(t, admin, 'ch_viewer', 'viewer');
    await post(`${G}/accounts/load-template`);
    await post(`${G}/cost-centers/sync-projects`);
    await post(`${G}/fiscal-years`, { year: 2027 });
    const thisYear = new Date().getFullYear();
    if (thisYear !== 2027) await post(`${G}/fiscal-years`, { year: thisYear });
    for (const [c, n, who, module] of [['gl-posting-batch', 'دفعة ترحيل', fm.id, 'gl.journals'], ['gl-journal', 'قيد يومية', fm.id, 'gl.journals'], ['subcontractor-certificate', 'مستخلص مقاول باطن', approver.id, 'subcontractors.home']]) {
      expect((await post('/api/v1/approvals/config/document-types', { code: c, name: n, module })).status).toBe(201);
      expect((await post('/api/v1/approvals/config/workflows', { documentType: c, levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: who }] }] })).status).toBe(201);
    }
    const accounts: Record<string, string> = {};
    for (const r of (await get(`${G}/accounts`)).rows) accounts[r.code] = r.id;
    // رصيد للخزنة: الدفع بقى مايتعدّاش المتاح (الدفعة 3)
    await t.ds.query(`INSERT INTO gl_journals (id, date, status, source, total, created_by) VALUES ('fund-open', '2027-01-01', 'draft', 'manual', 100000, gen_random_uuid())`);
    await t.ds.query(`INSERT INTO gl_journal_lines (journal_id, line_no, account_id, debit, credit) VALUES ('fund-open', 1, $1, 100000, 0), ('fund-open', 2, $2, 0, 100000)`, [accounts['1213'], accounts['3111']]);
    await t.ds.query(`UPDATE gl_journals SET status = 'posted', number = 'FUND-OPEN', posted_by = gen_random_uuid(), posted_at = now() WHERE id = 'fund-open'`);
    bank = (await post(`${G}/treasuries`, { code: 'BANK-1', name: 'بنك الشيكات', kind: 'bank', accountId: accounts['1213'], bankName: 'بنك', accountNo: '1' }, acc.token)).body.id;
    // مقاول بمستخلص معتمد عشان يتدفعله
    ids.party = (await post(`${S}/parties`, { name: 'مقاول شيكات' })).body.id;
    let c = (await post(`${S}/contracts`, { subcontractorId: ids.party, projectId: 'p1', title: 'عقد', contractDate: '2027-01-01', retentionPct: '10', items: [{ description: 'فواصل', unit: 'م', qty: '50', price: '200' }] })).body;
    c = (await post(`${S}/contracts/${c.id}/status`, { rev: c.rev, status: 'ساري' })).body;
    const cert = (await post(`${S}/certificates`, { contractId: c.id, certDate: '2027-02-10', lines: [{ itemId: c.items[0].id, qty: '10' }] })).body.id;
    const sent = (await post(`${S}/certificates/${cert}/submit`)).body;
    expect((await post(`/api/v1/approvals/requests/${sent.approvalRequestId}/approve`, {}, approver.token)).status).toBe(200);
  });
  afterAll(async () => t?.close());

  it('statement: only cheque collections and cheque payments are pending; a user without the page gets 403 before 400', async () => {
    ids.in1 = (await col({ amount: '500', collectionDate: '2027-02-12' })).body.id;
    ids.in2 = (await col({ amount: '40', collectionDate: '2027-02-13' })).body.id;
    ids.in3 = (await col({ amount: '25', collectionDate: '2027-02-14' })).body.id;
    expect((await col({ amount: '100', method: 'نقدي' })).status).toBe(201); // مش شيك
    expect((await post('/api/v1/supplier-payments', { supplierId: 's1', date: '2027-03-01', direction: 'pay', method: 'شيك', amount: '300', general: true, advance: true, treasuryId: bank, transferRef: 'CHQ-9001', chequeBank: 'بنك مصر', chequeDue: '2027-04-15' })).status).toBe(201);
    expect((await post('/api/v1/supplier-payments', { supplierId: 's1', date: '2027-03-02', direction: 'pay', method: 'نقدي', amount: '77', general: true, advance: true, treasuryId: bank })).status).toBe(201);
    // الشيك لازم له رقم، ومايتكررش لنفس الطرف
    expect((await col({ refNo: '' })).status).toBe(400);
    const dupId = (await col({ refNo: 'DUP-1', chequeBank: 'بنك مصر', chequeDue: '2027-06-01' })).body.id; expect(dupId).toBeTruthy();
    const d1 = await col({ refNo: 'DUP-1' }); expect([1, d1.status]).toEqual([1, 409]);
    expect((await t.http().post(`/api/v1/client-collections/${dupId}/cancel`).set(bearer(admin)).set('Idempotency-Key', 'chq-dup-cancel').send({ reason: 'اختبار تكرار الشيك' })).status).toBe(200);
    const d2 = await post('/api/v1/supplier-payments', { supplierId: 's1', date: '2027-03-01', direction: 'pay', method: 'شيك', amount: '5', general: true, advance: true, treasuryId: bank, transferRef: 'CHQ-9001' }); expect([2, d2.status]).toEqual([2, 409]);
    ids.sup = (await t.ds.query(`SELECT id FROM legacy_records WHERE collection = 'ledger.payments' AND data->>'method' = 'شيك'`))[0].id;
    ids.sub1 = (await post(`${S}/payments`, { subcontractorId: ids.party, kind: 'pay', date: '2027-03-03', amount: '60', method: 'شيك', treasuryId: bank, transferRef: 'SC-1', chequeBank: 'بنك القاهرة', chequeDue: '2027-05-01' })).body.id;
    ids.sub2 = (await post(`${S}/payments`, { subcontractorId: ids.party, kind: 'pay', date: '2027-03-04', amount: '70', method: 'شيك', treasuryId: bank, transferRef: 'SC-2' })).body.id;
    expect((await post(`${S}/payments`, { subcontractorId: ids.party, kind: 'pay', date: '2027-03-03', amount: '1', method: 'شيك', treasuryId: bank, transferRef: 'SC-1' })).status).toBe(409);
    const pin = await get(`${C}/pending?direction=in`, acc.token);
    expect(pin.rows.map((r: { amount: string; partyName: string }) => [r.amount, r.partyName])).toEqual([['500.000000', 'عميل شيكات'], ['40.000000', 'عميل شيكات'], ['25.000000', 'عميل شيكات']]);
    expect(pin.totals).toEqual({ count: 3, amount: '565.000000' });
    expect(pin.rows.every((r: { ref?: string }) => typeof r.ref === 'string')).toBe(true); // رقم الشيك/المرجع بيظهر (فاضي لو مااتكتبش)
    const pout = await get(`${C}/pending?direction=out`, acc.token);
    expect(pout.rows.find((r: { sourceType: string }) => r.sourceType === 'supplier-payment').ref).toBe('CHQ-9001');
    const sp = pout.rows.find((r: { sourceType: string }) => r.sourceType === 'supplier-payment');
    expect([sp.bank, sp.due]).toEqual(['بنك مصر', '2027-04-15']);
    expect(pout.rows.map((r: { sourceType: string; amount: string; partyName: string }) => [r.sourceType, r.amount, r.partyName])).toEqual([['supplier-payment', '300.000000', 'مورد شيكات'], ['subcontractor-payment', '60.000000', 'مقاول شيكات'], ['subcontractor-payment', '70.000000', 'مقاول شيكات']]);
    expect((await t.http().get(`${C}/pending?direction=in`).set(bearer(approver.token))).status).toBe(403);
    expect((await notice(approver.token, { bogus: 1 })).status).toBe(403);
    expect((await t.http().get(`${C}/pending?direction=x`).set(bearer(acc.token))).status).toBe(400);
  });

  it('notice rules: no mixing directions, date not before the cheque, bank required for incoming clearing, one live notice per cheque', async () => {
    const it = (id: string) => ({ sourceType: 'client-collection', sourceId: id });
    expect((await notice(acc.token, { outcome: 'cleared', date: '2027-02-20', treasuryId: bank, items: [it(ids.in1), { sourceType: 'supplier-payment', sourceId: ids.sup }] })).body.code).toBe('MIXED_DIRECTION');
    expect((await notice(acc.token, { outcome: 'cleared', date: '2027-02-20', treasuryId: bank, items: [it(ids.in1), it(ids.in1)] })).body.code).toBe('DUP_ITEM');
    expect((await notice(acc.token, { outcome: 'cleared', date: '2027-02-20', items: [it(ids.in1)] })).body.code).toBe('TREASURY_REQUIRED');
    expect((await notice(acc.token, { outcome: 'cleared', date: '2027-02-01', treasuryId: bank, items: [it(ids.in1)] })).body.code).toBe('BAD_DATE');
    expect((await notice(acc.token, { outcome: 'cleared', date: '2027-02-20', treasuryId: bank, items: [it('00000000-0000-0000-0000-000000000000')] })).body.code).toBe('NOT_PENDING');
    expect((await notice(acc.token, { outcome: 'cleared', date: '2027-02-20', treasuryId: 'nope', items: [it(ids.in1)] })).body.code).toBe('TREASURY_UNKNOWN');
  });

  it('incoming: cleared debits the bank, bounced debits the customer; both credit cheques under collection; leave the statement', async () => {
    for (const d of ['client-collection', 'cheque-settlement']) expect((await post(`${P}/templates/${d}/approve`, { note: 'مراجعة' }, fm.token)).status).toBe(201);
    const a = await notice(acc.token, { outcome: 'cleared', date: '2027-02-20', treasuryId: bank, items: [{ sourceType: 'client-collection', sourceId: ids.in1 }], notes: 'إشعار بنك' });
    expect(a.status).toBe(201);
    expect([a.body.code.startsWith('CHQ-'), a.body.count, a.body.total, a.body.direction]).toEqual([true, 1, '500.000000', 'in']);
    const b = await notice(acc.token, { outcome: 'bounced', date: '2027-02-21', items: [{ sourceType: 'client-collection', sourceId: ids.in2 }] });
    expect(b.status).toBe(201);
    expect((await notice(acc.token, { outcome: 'bounced', date: '2027-02-21', items: [{ sourceType: 'client-collection', sourceId: ids.in2 }] })).body.code).toBe('NOT_PENDING');
    expect((await get(`${C}/pending?direction=in`, acc.token)).rows.map((r: { amount: string }) => r.amount)).toEqual(['25.000000']);
    const rows = (await get(`${C}/notices`, acc.token)).rows;
    expect(rows.map((r: { noticeCode: string; outcome: string; amount: string; partyName: string }) => [r.outcome, r.amount, r.partyName]).sort()).toEqual([['bounced', '40.000000', 'عميل شيكات'], ['cleared', '500.000000', 'عميل شيكات']]);
    // قيد التحصيل الأصلي (شيك ← 1214) ثم إشعارات الشيكات
    const col = await gen('client-collection', '2027-02-01', '2027-02-28');
    expect(col.status).toBe(201);
    expect((await flow(col.body.id)).status).toBe('posted');
    const clearedId = rows.find((r: { outcome: string }) => r.outcome === 'cleared').id;
    const bouncedId = rows.find((r: { outcome: string }) => r.outcome === 'bounced').id;
    expect(await stored('cheque-settlement', clearedId)).toEqual(['1213|500.000000|0.000000|', '1214|0.000000|500.000000|']);
    expect(await stored('cheque-settlement', bouncedId)).toEqual(['1214|0.000000|40.000000|', '1221|40.000000|0.000000|cu1']);
    // الإشعار اترحّل مع حفظه، ومفيش قيد تاني للإشعار نفسه
    expect((await gen('cheque-settlement')).body.code).toBe('NOTHING_TO_POST');
    ids.notice1 = a.body.noticeId;
  });

  it('cancel: the cheque returns to the statement, and a posted notice is reversed with its cancel', async () => {
    const n = (await notice(acc.token, { outcome: 'cleared', date: '2027-02-22', treasuryId: bank, items: [{ sourceType: 'client-collection', sourceId: ids.in3 }] })).body;
    expect((await get(`${C}/pending?direction=in`, acc.token)).rows.length).toBe(0);
    expect((await post(`${C}/notices/${n.noticeId}/cancel`, { reason: 'x' }, acc.token)).status).toBe(400); // سبب أقصر من 3
    expect((await post(`${C}/notices/${n.noticeId}/cancel`, { reason: 'غلط تاريخ' }, approver.token)).status).toBe(403);
    expect((await post(`${C}/notices/${n.noticeId}/cancel`, { reason: 'غلط تاريخ' }, acc.token)).status).toBe(200);
    expect((await post(`${C}/notices/${n.noticeId}/cancel`, { reason: 'تاني' }, acc.token)).body.code).toBe('NOT_CANCELLABLE');
    expect((await get(`${C}/pending?direction=in`, acc.token)).rows.map((r: { amount: string }) => r.amount)).toEqual(['25.000000']);
    const [{ id }] = await t.ds.query(`SELECT id FROM cheque_settlements WHERE notice_id::text = $1`, [ids.notice1]);
    expect((await post(`${C}/notices/${ids.notice1}/cancel`, { reason: 'بعد الترحيل' }, acc.token)).status).toBe(200);
    expect(await stored('cheque-settlement-reversal', id)).toEqual(['1213|0.000000|500.000000|', '1214|500.000000|0.000000|']);
    expect((await notice(acc.token, { outcome: 'cleared', date: '2027-02-22', treasuryId: bank, items: [{ sourceType: 'client-collection', sourceId: ids.in1 }] })).status).toBe(201);
  });

  it('outgoing: cheque payments credit cheques payable until the bank pays; bounced restores the party liability', async () => {
    for (const d of ['supplier-payment', 'subcontractor-payment', 'subcontractor-payment-reversal', 'subcontractor-certificate']) expect((await post(`${P}/templates/${d}/approve`, { note: 'مراجعة' }, fm.token)).status).toBe(201);
    const cert = await gen('subcontractor-certificate');
    expect((await flow(cert.body.id)).status).toBe('posted');
    const sp = await gen('supplier-payment');
    expect([sp.status, sp.body.journalCount]).toEqual([201, 2]); // الشيك + دفعة النقدي
    expect(await stored('supplier-payment', ids.sup)).toEqual(['2211|300.000000|0.000000|s1', '2214|0.000000|300.000000|s1']);
    const sb = await gen('subcontractor-payment');
    expect([sb.status, sb.body.journalCount]).toEqual([201, 2]);
    expect(await stored('subcontractor-payment', ids.sub1)).toEqual([`2212|60.000000|0.000000|${ids.party}`, `2214|0.000000|60.000000|${ids.party}`]);
    expect((await flow(sp.body.id)).status).toBe('posted');
    expect((await flow(sb.body.id)).status).toBe('posted');
    const a = await notice(acc.token, { outcome: 'cleared', date: '2027-03-10', treasuryId: bank, items: [{ sourceType: 'supplier-payment', sourceId: ids.sup }, { sourceType: 'subcontractor-payment', sourceId: ids.sub1 }] });
    expect([a.status, a.body.direction, a.body.total]).toEqual([201, 'out', '360.000000']);
    const b = await notice(acc.token, { outcome: 'bounced', date: '2027-03-11', items: [{ sourceType: 'subcontractor-payment', sourceId: ids.sub2 }] });
    expect(b.status).toBe(201);
    expect((await gen('cheque-settlement')).body.code).toBe('NOTHING_TO_POST');
    const rows = (await get(`${C}/notices`, acc.token)).rows;
    const by = (sourceId: string) => rows.find((r: { sourceId: string }) => r.sourceId === sourceId).id;
    expect(await stored('cheque-settlement', by(ids.sup))).toEqual(['1213|0.000000|300.000000|', '2214|300.000000|0.000000|s1']);
    expect(await stored('cheque-settlement', by(ids.sub1))).toEqual(['1213|0.000000|60.000000|', `2214|60.000000|0.000000|${ids.party}`]);
    expect(await stored('cheque-settlement', by(ids.sub2))).toEqual([`2212|0.000000|70.000000|${ids.party}`, `2214|70.000000|0.000000|${ids.party}`]);
    expect((await get(`${C}/pending?direction=out`, acc.token)).rows.length).toBe(0);
  });

  it('a cheque payment cancelled after posting is reversed against cheques payable (what was actually posted)', async () => {
    const { rev } = (await get(`${S}/payments?subcontractorId=${ids.party}`)).rows?.find((r: { id: string }) => r.id === ids.sub2) ?? (await get(`${S}/payments?subcontractorId=${ids.party}`)).find((r: { id: string }) => r.id === ids.sub2);
    // الشيك مرتد: مديونية المقاول رجعت مع الإشعار، فإلغاء الدفعة قبل الإشعار كان هيرجّعها مرتين
    expect((await post(`${S}/payments/${ids.sub2}/cancel`, { rev, reason: 'تصحيح' })).body.code).toBe('HAS_SETTLEMENT');
    const bounced = (await get(`${C}/notices`, acc.token)).rows.find((r: { sourceId: string }) => r.sourceId === ids.sub2);
    expect((await post(`${C}/notices/${bounced.noticeId}/cancel`, { reason: 'الدفعة نفسها هتتلغي' }, acc.token)).status).toBe(200);
    expect((await post(`${S}/payments/${ids.sub2}/cancel`, { rev, reason: 'تصحيح' })).body.status).toBe('ملغاة');
    expect((await gen('subcontractor-payment-reversal', '2020-01-01', '2099-12-31')).body.code).toBe('NOTHING_TO_POST'); // اترحّل مع الإلغاء
    expect(await stored('subcontractor-payment-reversal', ids.sub2)).toEqual([`2212|0.000000|70.000000|${ids.party}`, `2214|70.000000|0.000000|${ids.party}`]);
  });
  it('alerts: a cheque past its due date is a danger alert linking to the cheques page; one far in the future is not', async () => {
    expect((await post('/api/v1/supplier-payments', { supplierId: 's1', date: '2027-03-05', direction: 'pay', method: 'شيك', amount: '9', general: true, advance: true, treasuryId: bank, transferRef: 'LATE-1', chequeBank: 'بنك مصر', chequeDue: '2020-01-01' })).status).toBe(201);
    const a = await get('/api/v1/alerts');
    const rows = (a.rows as { rule: string; level: string; subject: string; link: { path: string; query: object } }[]).filter((x) => x.rule === 'cheque-due');
    expect(rows.map((x) => [x.level, x.subject.includes('LATE-1'), x.link])).toEqual([['danger', true, { path: '/accounting/treasury', query: { tab: 'cheques' } }]]);
    expect((a.rules as { id: string; available: boolean }[]).find((r) => r.id === 'cheque-due')!.available).toBe(true);
  });
  it('transfers panel: bank-transfer receipts and payments only (read-only), 403 without the page', async () => {
    // التحويلات البنكية: لوحة للقراءة بس (واردة وصادرة) — الشيك والنقدي مايظهروش، والصلاحية 403
    expect((await post('/api/v1/supplier-payments', { supplierId: 's1', date: '2027-03-05', direction: 'pay', method: 'تحويل بنكي', amount: '123', general: true, advance: true, treasuryId: bank, transferRef: 'TRF-1' })).status).toBe(201);
    expect((await col({ amount: '210', method: 'تحويل بنكي', refNo: 'TRF-IN-1', collectionDate: '2027-02-15' })).status).toBe(201);
    const trf = await get(`${C}/transfers`, acc.token);
    expect(trf.rows.map((r: { direction: string; amount: string; ref: string }) => [r.direction, r.amount, r.ref]).sort()).toEqual([['in', '210.000000', 'TRF-IN-1'], ['out', '123.000000', 'TRF-1']]);
    expect(trf.totals).toEqual({ in: '210.000000', out: '123.000000', count: 2 });
    expect((await t.http().get(`${C}/transfers`).set(bearer(approver.token))).status).toBe(403);
  });
});
