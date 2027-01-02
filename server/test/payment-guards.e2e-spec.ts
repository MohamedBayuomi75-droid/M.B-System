import { adminToken, bearer, createTestApp, dropEntry, newUser, onOneConnection, sync, TestApp } from './app';

/**
 * الدفعة 3.7 — فحص الرصيد على القيد اليدوي ومسار المزامنة، و«الطرف الموقوف» على باقي الدفعات،
 * وحسابات المراقبة برّه «حساب الالتزام»، وصلاحيات صفحتي الإيرادات والذمم لأصحاب الشغل اليومي.
 */
describe('payment guards and operational access', () => {
  let t: TestApp;
  let admin: string;
  let acc: { id: string; token: string };
  let fm: { id: string; token: string };
  let k = 0;
  const G = '/api/v1/gl';
  const code: Record<string, string> = {}; const cc: Record<string, string> = {};
  let cash = '', bank = '', sub = '';
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `pgd-key-${++k}`).send(body);
  const get = (path: string, tok = admin) => t.http().get(path).set(bearer(tok));
  const up = (collection: string, id: string, set: Record<string, unknown>, baseRev = 0) => ({ collection, id, op: 'upsert', baseRev, set: { id, ...set } });
  const code2 = (r: { status: number; body: { code?: string } }) => [r.status, r.body.code];
  const stop = (kind: string, id: string) => t.ds.query(`INSERT INTO party_deactivations (kind, entity_id, reason, deactivated_by) VALUES ($1, $2, 'اختبار', 'test')`, [kind, id]);
  const resume = (kind: string, id: string) => t.ds.query(`UPDATE party_deactivations SET reactivated_at = now(), reactivated_by = 'test', reactivate_reason = 'اختبار' WHERE kind = $1 AND entity_id = $2`, [kind, id]);
  const manual = async (lines: { account: string; debit?: string; credit?: string }[]) => {
    const j = await post(`${G}/journals`, { date: '2027-01-15', description: 'قيد يدوي', lines: lines.map((l) => ({ accountId: code[l.account], debit: l.debit ?? '0', credit: l.credit ?? '0' })) }, acc.token);
    expect([j.status, j.body.message]).toEqual([201, undefined]);
    const s = (await post(`${G}/journals/${j.body.id}/submit`, { rev: j.body.rev }, acc.token)).body;
    expect((await post(`/api/v1/approvals/requests/${s.approvalRequestId}/approve`, {}, fm.token)).status).toBe(200);
    const cur = (await get(`${G}/journals/${j.body.id}`)).body;
    return post(`${G}/journals/${j.body.id}/post`, { rev: cur.rev }, fm.token);
  };

  beforeAll(async () => {
    t = await createTestApp();
    admin = await adminToken(t);
    expect((await sync(t, admin, { changes: [
      up('projects', 'p1', { name: 'مشروع أ', code: 'PRJ-1' }), up('projects', 'p2', { name: 'مشروع ب', code: 'PRJ-2' }),
      up('clients.customers', 'cu1', { name: 'عميل' }),
      up('ledger.suppliers', 's1', { name: 'مورد', openingBalance: 900, extraFields: [], attachments: [] }),
      up('workers', 'w1', { name: 'عامل', code: 'WRK-1', dailyWage: 200, department: 'company' }),
      up('workerAttendance', 'a1', { personKind: 'worker', personType: 'worker', personId: 'w1', workerId: 'w1', date: '2026-12-01', days: 1, dayWage: 5000, deduction: 0, notes: '', status: 'present' }),
    ] })).status).toBe(200);
    acc = await newUser(t, admin, 'pgd_acc', 'glAccountant');
    fm = await newUser(t, admin, 'pgd_fm', 'financeManager');
    await post(`${G}/accounts/load-template`);
    for (const r of (await get(`${G}/accounts`)).body.rows) code[r.code] = r.id;
    await post(`${G}/cost-centers/sync-projects`);
    for (const r of (await get(`${G}/cost-centers`)).body.rows) cc[r.code] = r.id;
    await post(`${G}/fiscal-years`, { year: 2027 });
    for (const [c, n] of [['gl-journal', 'قيد يومية']]) {
      expect((await post('/api/v1/approvals/config/document-types', { code: c, name: n, module: 'gl.journals' })).status).toBe(201);
      expect((await post('/api/v1/approvals/config/workflows', { documentType: c, levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: fm.id }] }] })).status).toBe(201);
    }
    cash = (await post(`${G}/treasuries`, { code: 'CASH-1', name: 'الخزنة', kind: 'cash', accountId: code['1211'] })).body.id;
    bank = (await post(`${G}/treasuries`, { code: 'BANK-1', name: 'البنك', kind: 'bank', accountId: code['1213'] })).body.id;
    sub = (await post('/api/v1/subcontractors/parties', { name: 'مقاول باطن' })).body.id;
  });
  afterAll(async () => t?.close());

  it('manual journal: posting cannot take a treasury below zero', async () => {
    expect((await manual([{ account: '1211', debit: '1000' }, { account: '3111', credit: '1000' }])).status).toBe(201);
    expect(code2(await manual([{ account: '3111', debit: '1000.01' }, { account: '1211', credit: '1000.01' }]))).toEqual([409, 'INSUFFICIENT_FUNDS']);
    // نفس الحساب مدين ودائن في القيد: الصافي هو اللي بيتفحص
    expect((await manual([{ account: '1211', debit: '900' }, { account: '3111', debit: '300' }, { account: '1211', credit: '1200' }])).status).toBe(201);
    expect(code2(await manual([{ account: '3111', debit: '5' }, { account: '1212', credit: '5' }]))).toEqual([409, 'INSUFFICIENT_FUNDS']);
  });

  it('old sync path: payments follow the same treasury, balance and stopped-party rules', async () => {
    const pay = (id: string, set: Record<string, unknown> = {}) => sync(t, admin, { changes: [up('ledger.payments', id, { supplierId: 's1', date: '2027-01-16', direction: 'pay', method: 'نقدي', amount: 100, invoiceId: '', treasuryId: cash, ...set })] });
    const due = (id: string, set: Record<string, unknown> = {}) => sync(t, admin, { changes: [up('workerPayments', id, { personType: 'worker', personId: 'w1', workerId: 'w1', type: 'pay', date: '2027-01-16', amount: 50, payKind: 'daily', treasuryId: cash, ...set })] });
    expect(code2(await pay('y1', { treasuryId: undefined }))).toEqual([400, 'TREASURY_REQUIRED']);
    expect(code2(await pay('y2', { amount: 700.01 }))).toEqual([409, 'INSUFFICIENT_FUNDS']);
    expect(code2(await due('y3', { amount: 701 }))).toEqual([409, 'INSUFFICIENT_FUNDS']);
    await stop('supplier', 's1'); await stop('worker', 'w1');
    expect(code2(await pay('y4'))).toEqual([409, 'PARTY_INACTIVE']);
    expect(code2(await due('y5'))).toEqual([409, 'PARTY_INACTIVE']);
    await resume('supplier', 's1'); await resume('worker', 'w1');
    expect((await pay('ok1')).status).toBe(200);
    // اللي قيدها اترحّل مابتتعدّلش، والقديمة اللي من غير قيد بتتعدّل: الزيادة بس هي اللي محتاجة رصيد (الباقي 600)
    expect(code2(await sync(t, admin, { changes: [{ collection: 'ledger.payments', id: 'ok1', op: 'upsert', baseRev: 1, set: { amount: 90 } }] }))).toEqual([409, 'POSTED']);
    await dropEntry(t, 'supplier-payment', 'ok1');
    const rev = async () => (await t.ds.query(`SELECT rev FROM legacy_records WHERE collection = 'ledger.payments' AND id = 'ok1'`))[0].rev as number;
    expect(code2(await sync(t, admin, { changes: [{ collection: 'ledger.payments', id: 'ok1', op: 'upsert', baseRev: await rev(), set: { amount: 700.5 } }] }))).toEqual([409, 'INSUFFICIENT_FUNDS']);
    expect((await sync(t, admin, { changes: [{ collection: 'ledger.payments', id: 'ok1', op: 'upsert', baseRev: await rev(), set: { amount: 150 } }] })).status).toBe(200);
    // خصم وإضافة مستحقة: مش حركة نقدية، فمش محتاجين خزنة
    expect((await due('pen1', { type: 'penalty', payKind: 'penalty', treasuryId: undefined })).status).toBe(200);
  });

  it('stopped party: dues payout, supplier payment edit and subcontractor payment are refused', async () => {
    const p = await post('/api/v1/supplier-payments', { supplierId: 's1', date: '2027-01-17', direction: 'pay', method: 'نقدي', amount: '10', general: true, treasuryId: cash });
    await stop('supplier', 's1'); await stop('worker', 'w1');
    expect(code2(await t.http().patch(`/api/v1/supplier-payments/${p.body.id}`).set(bearer(admin)).send({ rev: p.body.rev, supplierId: 's1', date: '2027-01-17', direction: 'pay', method: 'نقدي', amount: '9' }))).toEqual([409, 'PARTY_INACTIVE']);
    expect(code2(await post('/api/v1/dues/pay', { mode: 'pay', personType: 'worker', personId: 'w1', date: '2027-01-17', payKind: 'daily', lines: [{ amount: '10' }], treasuryId: cash }))).toEqual([409, 'PARTY_INACTIVE']);
    await resume('supplier', 's1'); await resume('worker', 'w1');
    await t.ds.query(`UPDATE subcontractors SET active = false WHERE id::text = $1`, [sub]);
    expect(code2(await post('/api/v1/subcontractors/payments', { subcontractorId: sub, kind: 'pay', date: '2027-01-17', amount: '10', method: 'نقدي', treasuryId: cash }))).toEqual([409, 'PARTY_INACTIVE']);
  });

  it('credit expense: party control accounts are neither offered nor accepted as the liability account', async () => {
    const codes = (await get('/api/v1/general-expenses/options')).body.creditAccounts.map((a: { code: string }) => a.code);
    expect(['2211', '2212', '2213', '2221', '2222', '2223', '2241'].filter((c) => codes.includes(c))).toEqual([]);
    expect(codes).toContain('2242');
    const r = await post('/api/v1/general-expenses', { expenseDate: '2027-01-18', description: 'مصروف آجل', accountId: code['6122'], payMethod: 'credit', creditAccountId: code['2211'], docType: 'none', lines: [{ description: 'بند', quantity: '1', unitPrice: '10' }] });
    expect([r.status, r.body.message]).toEqual([400, expect.stringContaining('حساب الالتزام')]);
  });

  it('treasury choices carry the available balance only for people who record money', async () => {
    const clerk = await newUser(t, admin, 'pgd_pay', 'custom', { pages: [{ page: 'ledger.payments', view: true, add: true, edit: false, delete: false }] });
    const outsider = await newUser(t, admin, 'pgd_out', 'custom', { pages: [{ page: 'ledger.payments', view: true, add: false, edit: false, delete: false }] });
    const of = async (tok: string) => (await get(`${G}/treasuries/options`, tok)).body.rows.find((r: { id: string }) => r.id === cash).available;
    expect([await of(clerk.token), await of(outsider.token)]).toEqual(['540.000000', null]);
    expect(bank).toBeTruthy();
  });

  it('revenue and receivables open for the people who see them in the menu, limited to their own work', async () => {
    const page = (p: string) => ({ page: p, view: true, add: false, edit: false, delete: false });
    const coll = await newUser(t, admin, 'pgd_coll', 'custom', { pages: [page('clients.collections')] });
    const supp = await newUser(t, admin, 'pgd_supp', 'custom', { pages: [page('ledger.payments')] });
    const none = await newUser(t, admin, 'pgd_none', 'custom', { pages: [page('warehouses.home')] });
    expect((await get(`${G}/revenue/summary`, coll.token)).status).toBe(200);
    expect((await get('/api/v1/revenue-invoices', coll.token)).status).toBe(200);
    expect((await get(`${G}/open-items?side=receivable`, coll.token)).status).toBe(200);
    expect((await get(`${G}/open-items?side=payable`, coll.token)).body.groups).toEqual(['clientAdvances']);
    const pay = await get(`${G}/open-items?side=payable`, supp.token);
    expect([pay.status, [...new Set(pay.body.rows.map((r: { kind: string }) => r.kind))]]).toEqual([200, ['opening']]);
    expect((await get(`${G}/open-items?side=receivable`, supp.token)).body.groups).toEqual(['prepaid']);
    const all = await get(`${G}/open-items?side=payable`);
    expect(all.body.rows.some((r: { kind: string }) => r.kind === 'worker')).toBe(true);
    for (const url of [`${G}/revenue/summary`, `${G}/open-items?side=payable`, `${G}/open-items?side=bad`, '/api/v1/revenue-invoices']) expect([url, (await get(url, none.token)).status]).toEqual([url, 403]);
    // محدود النطاق بيشوف مشروعاته بس
    const scoped = await newUser(t, admin, 'pgd_scope', 'custom', { pages: [page('clients.collections')], projectScope: ['p2'] });
    expect((await get(`${G}/revenue/summary`, scoped.token)).body.projects).toEqual([{ id: 'p2', name: 'مشروع ب' }]);
  });

  it('every payment, edit and cancellation is saved on one connection: it never asks for a second one while the others wait', async () => {
    await t.ds.query(`UPDATE subcontractors SET active = true WHERE id::text = $1`, [sub]);
    const d = { date: '2027-01-18', method: 'نقدي', treasuryId: cash }, reason = 'اختبار', SP = '/api/v1/supplier-payments', SC = '/api/v1/subcontractors/payments', CC = '/api/v1/client-collections';
    const patch = (path: string, body: Record<string, unknown>) => t.http().patch(path).set(bearer(admin)).set('Idempotency-Key', `pgd-key-${++k}`).send(body);
    await onOneConnection(t, async (send) => {
      const ok = async (r: Parameters<typeof send>[0], status = 201) => { const x = await send(r); expect([x.status, x.body.message]).toEqual([status, undefined]); return x.body; };
      // مسار المزامنة القديم
      await ok(sync(t, admin, { changes: [up('ledger.invoices', 'iv1', { supplierId: 's1', invoiceNo: 'F-1', date: '2027-01-02', netInvoice: 50, totalInvoice: 50 })] }), 200);
      await ok(sync(t, admin, { changes: [up('ledger.payments', 'one1', { ...d, supplierId: 's1', direction: 'pay', amount: 5, invoiceId: '' })] }), 200);
      await ok(sync(t, admin, { changes: [up('workerPayments', 'one2', { ...d, personType: 'worker', personId: 'w1', workerId: 'w1', type: 'pay', amount: 5, payKind: 'daily' })] }), 200);
      // المورد: دفعة بشيك، وتعديلها (قديمة من غير قيد)، وربطها بفاتورة، وإلغاؤها
      const cheque = { supplierId: 's1', date: d.date, direction: 'pay', method: 'شيك', amount: '5', chequeDue: '2027-02-01' };
      let p = await ok(post(SP, { ...cheque, general: true, treasuryId: bank, transferRef: 'CH-1' }));
      await dropEntry(t, 'supplier-payment', p.id);
      p = await ok(patch(`${SP}/${p.id}`, { ...cheque, rev: p.rev, transferRef: 'CH-2' }), 200);
      p = await ok(patch(`${SP}/${p.id}/invoice`, { rev: p.rev, invoiceId: 'iv1' }), 200);
      await ok(post(`${SP}/${p.id}/cancel`, { rev: p.rev, reason }), 200);
      // الأفراد: سلفة واستردادها، ودفعة وإلغاؤها
      const people = { month: '2027-01', items: [{ personType: 'worker', personId: 'w1', amount: '5' }] };
      await ok(post('/api/v1/dues/pay-many', { ...d, ...people, type: 'advance' }));
      await ok(post('/api/v1/dues/refunds', { ...d, personType: 'worker', personId: 'w1', amount: '5' }));
      const wage = await ok(post('/api/v1/dues/pay-many', { ...d, ...people }));
      await ok(post(`/api/v1/dues/pay/${wage.ids[0]}/cancel`, { rev: 1, reason }), 200);
      // المقاول: دفعة مقدمة واستردادها وإلغاؤه
      await ok(post(SC, { ...d, subcontractorId: sub, kind: 'pay', amount: '5', advance: true }));
      const back = await ok(post(SC, { ...d, subcontractorId: sub, kind: 'refund', amount: '5' }));
      await ok(post(`${SC}/${back.id}/cancel`, { rev: back.rev, reason }), 200);
      // شيك للمقاول ارتدّ، وإلغاء إشعار الارتداد
      const paper = await ok(post(SC, { subcontractorId: sub, kind: 'pay', date: d.date, amount: '5', method: 'شيك', treasuryId: bank, transferRef: 'CH-3', chequeDue: '2027-02-01', advance: true }));
      const bounce = await ok(post('/api/v1/cheques/notices', { outcome: 'bounced', date: d.date, items: [{ sourceType: 'subcontractor-payment', sourceId: paper.id }] }));
      await ok(post(`/api/v1/cheques/notices/${bounce.noticeId}/cancel`, { reason }), 200);
      // العميل: تحصيل وإلغاؤه
      const got = await ok(post(CC, { customerId: 'cu1', collectionDate: d.date, amount: '5', method: d.method, treasuryId: cash }));
      await ok(post(`${CC}/${got.id}/cancel`, { reason }), 200);
    });
  });
});
