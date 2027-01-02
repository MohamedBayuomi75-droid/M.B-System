import { adminToken, bearer, createTestApp, newUser, sync, TestApp } from './app';

/** الدفعة 5.1: بعد ترحيل الافتتاحي مفيش مستند بيتسجّل أو يتعدّل أو يتلغي بتاريخ قبله، ورصيد بطاقة الطرف مقفول، والمطابقة بتكشف أي فرق */
describe('opening cut-off lock', () => {
  let t: TestApp; let admin: string; let approver: string; let k = 0; let bank = '', cash = '';
  const G = '/api/v1/gl', OD = '2027-01-01', OLD = '2026-12-20', NEW = '2027-01-05';
  const post = (path: string, body: Record<string, unknown> = {}, tok = admin) => t.http().post(path).set(bearer(tok)).set('Idempotency-Key', `ol-key-${++k}`).send(body);
  const get = async (path: string) => (await t.http().get(path).set(bearer(admin))).body;
  const up = (collection: string, id: string, set: Record<string, unknown>, baseRev = 0) => ({ collection, id, op: 'upsert', baseRev, set });
  const revOf = async (collection: string, id: string) => (await t.ds.query(`SELECT rev FROM legacy_records WHERE collection = $1 AND id = $2`, [collection, id]))[0].rev as number;
  const codeOf = (r: { status: number; body: { code?: string; message?: string } }) => [r.status, r.body.code];
  const LOCKED = [400, 'BEFORE_OPENING'];
  const ids: Record<string, string> = {};
  let acc: Record<string, string> = {};

  beforeAll(async () => {
    t = await createTestApp(); admin = await adminToken(t);
    approver = (await newUser(t, admin, 'ol_admin2', 'admin')).token;
    expect((await sync(t, admin, { changes: [up('projects', 'p1', { name: 'برج النيل', code: 'PRJ-001' }), up('ledger.suppliers', 's1', { name: 'مورد', openingBalance: 100, extraFields: [], attachments: [] }), up('clients.customers', 'cu1', { name: 'عميل', openingBalance: 0 }), up('clients.customers', 'cu2', { name: 'عميل ناقص' }),
      up('workers', 'w1', { name: 'عامل', dailyRate: 100 }), up('employees', 'em1', { name: 'موظف', salary: 3000 }), up('equipment', 'e1', { name: 'لودر' }), up('warehouses.items', 'it1', { name: 'أسمنت' }), up('warehouses.locations', 'L1', { name: 'مخزن' }),
      up('ledger.invoices', 'old', { supplierId: 's1', invoiceNo: 'OLD-1', date: OLD, netInvoice: 500, totalInvoice: 500 }), up('ledger.payments', 'oldpay', { supplierId: 's1', date: OLD, direction: 'pay', method: 'نقدي', amount: 50 }),
      up('costs', 'oldcost', { date: OLD, amount: 10, section: 'مواد', projectId: 'p1' }), up('warehouses.movements', 'oldmove', { type: 'in', itemId: 'it1', locationId: 'L1', qty: 100, unitCost: 5, date: OLD })] })).status).toBe(200);
    await post(`${G}/accounts/load-template`); await post(`${G}/expense-items/sync`); await post(`${G}/cost-centers/sync-projects`);
    for (const y of new Set([2027, new Date().getFullYear()])) await post(`${G}/fiscal-years`, { year: y });
    acc = Object.fromEntries((await get(`${G}/accounts`)).rows.map((r: { code: string; id: string }) => [r.code, r.id]));
    bank = (await post(`${G}/treasuries`, { name: 'بنك', kind: 'bank', accountId: acc['1213'], code: 'B1' })).body.id;
    cash = (await post(`${G}/treasuries`, { name: 'خزنة', kind: 'cash', accountId: acc['1211'], code: 'C1' })).body.id;
    // مستندات قديمة اتسجّلت قبل الترحيل، ومن قبل أول سنة مالية: مالهاش قيود
    const contract = (await post('/api/v1/client-contracts', { customerId: 'cu1', projectId: 'p1', title: 'عقد', originalValue: '1000000', retentionPct: '0' })).body.id;
    await post(`/api/v1/client-contracts/${contract}/status`, { status: 'ساري', rev: 1 });
    ids.contract = contract;
    const c = await post('/api/v1/client-certificates', { contractId: contract, certDate: OLD, currentWorks: '1000' }); expect([c.status, c.body.message]).toEqual([201, undefined]); ids.cert = c.body.id;
    ids.coll = (await post('/api/v1/client-collections', { customerId: 'cu1', collectionDate: OLD, amount: '200', method: 'تحويل بنكي', treasuryId: bank })).body.id;
    ids.cheque = (await post('/api/v1/client-collections', { customerId: 'cu1', collectionDate: OLD, amount: '60', method: 'شيك', refNo: 'CH-1', chequeBank: 'بنك مصر', chequeDue: '2027-02-01' })).body.id;
    const inv = (await post('/api/v1/revenue-invoices', { kind: 'supervision', customerId: 'cu1', projectId: 'p1', date: OLD, description: 'إشراف', amount: '700', settlement: 'credit' })).body;
    expect((await post(`/api/v1/revenue-invoices/${inv.id}/approve`, { rev: inv.rev }, approver)).status).toBeLessThan(300); ids.inv = inv.id;
    ids.draft = (await post('/api/v1/revenue-invoices', { kind: 'supervision', customerId: 'cu1', projectId: 'p1', date: OLD, description: 'مسودة', amount: '70', settlement: 'credit' })).body.id;
    const oldInv = (await post('/api/v1/revenue-invoices', { kind: 'supervision', customerId: 'cu2', projectId: 'p1', date: OLD, description: 'مش في الافتتاحي', amount: '900', settlement: 'credit' })).body;
    await post(`/api/v1/revenue-invoices/${oldInv.id}/approve`, { rev: oldInv.rev }, approver);
    const party = (await post('/api/v1/subcontractors/parties', { name: 'مقاول' })).body.id; ids.party = party;
    let sc = (await post('/api/v1/subcontractors/contracts', { subcontractorId: party, projectId: 'p1', title: 'عقد باطن', contractDate: OLD, retentionPct: '0', items: [{ description: 'بند', unit: 'م', qty: '50', price: '10' }] })).body;
    await post(`/api/v1/subcontractors/contracts/${sc.id}/status`, { rev: sc.rev, status: 'ساري' }); sc = await get(`/api/v1/subcontractors/contracts/${sc.id}`);
    ids.sub = sc.id; ids.subItem = sc.items[0].id;
    const gx = (await post('/api/v1/general-expenses', gxBody(OLD))); expect([gx.status, gx.body.message]).toEqual([201, undefined]); ids.gx = gx.body.id;
    const j = await post(`${G}/journals`, journal(OLD)); expect(j.status).toBe(201); ids.journal = j.body.id;
    await post(`${G}/fiscal-years`, { year: 2026 });
    // الافتتاحي: cu1 مغطّى بالكامل، وcu2 مش موجود فيه
    await t.ds.query(`INSERT INTO gl_journals (id, date, status, source, source_type, source_id, total, created_by) VALUES ('ol-open', $1, 'draft', 'opening', 'opening', 'ol-set', 100000, gen_random_uuid())`, [OD]);
    await t.ds.query(`INSERT INTO gl_journal_lines (journal_id, line_no, account_id, debit, credit, party_type, party_id) VALUES ('ol-open', 1, $1, 440, 0, 'customer', 'cu1'), ('ol-open', 2, $2, 50000, 0, NULL, NULL), ('ol-open', 3, $4, 49560, 0, NULL, NULL), ('ol-open', 4, $3, 0, 550, 'supplier', 's1'), ('ol-open', 5, $5, 0, 99450, NULL, NULL)`, [acc['1221'], acc['1211'], acc['2211'], acc['1213'], acc['3111']]);
    await t.ds.query(`UPDATE gl_journals SET status = 'posted', number = 'OL-OPEN', posted_by = gen_random_uuid(), posted_at = now() WHERE id = 'ol-open'`);
    await t.ds.query(`INSERT INTO gl_opening_sets (id, as_of, status, created_by) VALUES ('ol-set', $1, 'posted', gen_random_uuid())`, [OD]);
  });
  afterAll(async () => t?.close());
  const gxBody = (d: string) => ({ expenseDate: d, description: 'نقل', accountId: acc['5151'], projectId: 'p1', payMethod: 'cash', docType: 'receipt', payAccountId: acc['1211'], lines: [{ description: 'نقل', quantity: '1', unit: 'نقلة', unitPrice: '40', discount: '0' }] });
  const journal = (d: string) => ({ date: d, description: 'قيد', lines: [{ accountId: acc['1211'], debit: '5', credit: '0' }, { accountId: acc['3111'], debit: '0', credit: '5' }] });

  it('sync: no new document before the cut-off in any accounting collection; the cut-off day itself is accepted', async () => {
    const rows: [string, Record<string, unknown>][] = [['ledger.invoices', { supplierId: 's1', invoiceNo: 'N', netInvoice: 5, totalInvoice: 5 }], ['ledger.payments', { supplierId: 's1', direction: 'pay', method: 'شيك', amount: 5, treasuryId: bank }], ['costs', { amount: 5, projectId: 'p1' }],
      ['workerPayments', { personType: 'worker', personId: 'w1', type: 'penalty', amount: 5 }], ['expenses', { amount: 5 }], ['supervisorExpenses', { amount: 5 }], ['warehouses.movements', { type: 'in', itemId: 'it1', locationId: 'L1', qty: 1, unitCost: 1 }],
      ['workerAttendance', { workerId: 'w1', status: 'present' }], ['attendance', { employeeId: 'em1', status: 'present' }], ['equipmentDaily', { equipmentId: 'e1', hours: 1 }], ['employeePenalties', { employeeId: 'em1', amount: 5 }]];
    for (const [c, set] of rows) {
      const old = await sync(t, admin, { changes: [up(c, `x-${c}`, { ...set, date: '2026-12-31' })] });
      expect([c, ...codeOf(old)]).toEqual([c, ...LOCKED]);
      expect(old.body.message).toContain('التاريخ قبل تاريخ الأرصدة الافتتاحية (1/1/2027)');
    }
    expect(codeOf(await sync(t, admin, { changes: [up('payroll', 'pr1', { employeeId: 'em1', year: 2026, month: 12, net: 5 })] }))).toEqual(LOCKED);
    const ok = await sync(t, admin, { changes: [up('costs', 'newcost', { date: OD, amount: 5, projectId: 'p1' }), up('workerAttendance', 'newatt', { workerId: 'w1', status: 'present', date: NEW })] });
    expect([ok.status, ok.body.applied.length]).toEqual([200, 2]);
    // المستند الجديد مابيرجعش لتاريخ قديم، واللي قيده اترحّل معاه ثابت من الأول
    expect(codeOf(await sync(t, admin, { changes: [up('workerAttendance', 'newatt', { date: OLD }, 1)] }))).toEqual(LOCKED);
    expect(codeOf(await sync(t, admin, { changes: [up('costs', 'newcost', { date: OLD }, 1)] }))).toEqual([409, 'POSTED']);
  });

  it('sync: an old document is frozen (edit, move forward, delete); attachments and notes stay open', async () => {
    const e = await sync(t, admin, { changes: [up('ledger.invoices', 'old', { netInvoice: 900 }, await revOf('ledger.invoices', 'old'))] });
    expect(codeOf(e)).toEqual(LOCKED); expect(e.body.message).toContain('محسوب جواها');
    expect(codeOf(await sync(t, admin, { changes: [up('costs', 'oldcost', { date: NEW }, await revOf('costs', 'oldcost'))] }))).toEqual(LOCKED);
    for (const [c, id] of [['costs', 'oldcost'], ['warehouses.movements', 'oldmove'], ['ledger.payments', 'oldpay']]) expect([c, ...codeOf(await sync(t, admin, { changes: [{ collection: c, id, op: 'delete', baseRev: await revOf(c, id) }] }))]).toEqual([c, ...LOCKED]);
    expect((await sync(t, admin, { changes: [up('costs', 'oldcost', { notes: 'ملاحظة' }, await revOf('costs', 'oldcost'))] })).status).toBe(200);
  });

  it('every screen refuses an old date: suppliers, stock, customers, subcontractors, expenses, revenue, supply, cheques, journals and vouchers', async () => {
    const tries: [string, string, Record<string, unknown>][] = [
      ['supplier invoice', '/api/v1/supplier-invoices', { supplierId: 's1', invoiceNo: 'S-9', date: OLD, isReturn: false, baseValue: '10' }],
      ['supplier payment', '/api/v1/supplier-payments', { supplierId: 's1', date: OLD, direction: 'pay', method: 'نقدي', amount: '10', general: true, treasuryId: cash }],
      ['stock receipt', '/api/v1/inventory/receipts', { itemId: 'it1', locationId: 'L1', qty: '1', unitCost: '1', date: OLD }],
      ['stock issue', '/api/v1/inventory/issues', { itemId: 'it1', locationId: 'L1', qty: '1', projectId: 'p1', date: OLD }],
      ['cost', '/api/v1/costs', { personKind: 'worker', personId: 'w1', date: OLD, project: 'برج النيل', section: 'مواد', lines: [{ item: 'رمل', amount: '5' }] }],
      ['dues payment', '/api/v1/dues/pay', { mode: 'penalty', personType: 'worker', personId: 'w1', date: OLD, lines: [{ amount: '5' }] }],
      ['certificate', '/api/v1/client-certificates', { contractId: ids.contract, certDate: OLD, currentWorks: '10' }],
      ['collection', '/api/v1/client-collections', { customerId: 'cu1', collectionDate: OLD, amount: '10', method: 'تحويل بنكي', treasuryId: bank }],
      ['revenue invoice', '/api/v1/revenue-invoices', { kind: 'supervision', customerId: 'cu1', projectId: 'p1', date: OLD, description: 'إشراف', amount: '10', settlement: 'credit' }],
      ['supply extract', '/api/v1/supply/extracts', { customerId: 'cu1', projectId: 'p1', date: OLD }],
      ['subcontractor extract', '/api/v1/subcontractors/certificates', { contractId: ids.sub, certDate: OLD, lines: [{ itemId: ids.subItem, qty: '1' }] }],
      ['subcontractor payment', '/api/v1/subcontractors/payments', { subcontractorId: ids.party, kind: 'pay', date: OLD, amount: '10', method: 'نقدي', treasuryId: cash }],
      ['general expense', '/api/v1/general-expenses', gxBody(OLD)],
      ['cheque notice', '/api/v1/cheques/notices', { date: OLD, outcome: 'cleared', treasuryId: bank, items: [{ sourceType: 'client-collection', sourceId: ids.cheque }] }],
      ['cheque deposit', '/api/v1/cheques/deposits', { date: OLD, treasuryId: bank, items: [{ sourceType: 'client-collection', sourceId: ids.cheque }] }],
      ['journal', `${G}/journals`, journal(OLD)],
      ['voucher', `${G}/vouchers`, { type: 'RV', date: OLD, treasuryId: cash, accountId: acc['3111'], amount: '10', description: 'سند' }]];
    for (const [name, path, body] of tries) { const r = await post(path, body); expect([name, r.status, r.body.code, r.body.message]).toEqual([name, 400, 'BEFORE_OPENING', expect.stringContaining('الأرصدة الافتتاحية')]); }
  });

  it('old drafts cannot be approved or sent, and can be moved forward; old approved documents cannot be cancelled', async () => {
    expect(codeOf(await post(`/api/v1/revenue-invoices/${ids.draft}/approve`, { rev: 1 }, approver))).toEqual(LOCKED);
    expect(codeOf(await post(`/api/v1/client-certificates/${ids.cert}/submit`))).toEqual(LOCKED);
    const gx = await get(`/api/v1/general-expenses/${ids.gx}`);
    expect(codeOf(await post(`/api/v1/general-expenses/${ids.gx}/submit`, { rev: gx.rev }))).toEqual(LOCKED);
    const patch = (path: string, body: Record<string, unknown>) => t.http().patch(path).set(bearer(admin)).send(body);
    expect(codeOf(await patch(`/api/v1/general-expenses/${ids.gx}`, { ...gxBody(OLD), rev: gx.rev }))).toEqual(LOCKED);
    expect((await patch(`/api/v1/general-expenses/${ids.gx}`, { ...gxBody(NEW), rev: gx.rev })).status).toBe(200);
    const c = await get(`/api/v1/client-certificates/${ids.cert}`);
    expect(codeOf(await patch(`/api/v1/client-certificates/${ids.cert}`, { rev: c.rev, currentWorks: '5' }))).toEqual(LOCKED);
    expect((await patch(`/api/v1/client-certificates/${ids.cert}`, { rev: c.rev, certDate: NEW })).status).toBe(200);
    const j = await get(`${G}/journals/${ids.journal}`);
    expect(codeOf(await patch(`${G}/journals/${ids.journal}`, { ...journal(OLD), rev: j.rev }))).toEqual(LOCKED);
    const inv = (await get('/api/v1/revenue-invoices')).rows.find((r: { id: string }) => r.id === ids.inv);
    expect(codeOf(await post(`/api/v1/revenue-invoices/${ids.inv}/cancel`, { rev: inv.rev, reason: 'غلط' }))).toEqual(LOCKED);
    expect(codeOf(await post(`/api/v1/client-collections/${ids.coll}/cancel`, { reason: 'غلط' }))).toEqual(LOCKED);
  });

  it('403 still comes before the cut-off message', async () => {
    const u = (await newUser(t, admin, 'ol_none', 'custom')).token;
    expect((await post('/api/v1/client-collections', { customerId: 'cu1', collectionDate: OLD, amount: '10', method: 'نقدي' }, u)).status).toBe(403);
    expect((await sync(t, u, { changes: [up('costs', 'zz', { date: OLD, amount: 5 })] })).status).toBe(403);
  });

  it('the opening balance on supplier and customer cards is locked, on every path; other fields stay editable', async () => {
    const LOCK = [400, 'OPENING_BALANCE_LOCKED'];
    const s = await get('/api/v1/suppliers/s1'), c = await get('/api/v1/customers/cu1');
    const patch = (path: string, body: Record<string, unknown>) => t.http().patch(path).set(bearer(admin)).send(body);
    const r = await patch('/api/v1/suppliers/s1', { rev: s.rev, openingBalance: '101' });
    expect(codeOf(r)).toEqual(LOCK); expect(r.body.message).toContain('مقفولة');
    expect(codeOf(await patch('/api/v1/customers/cu1', { rev: c.rev, openingBalance: '5' }))).toEqual(LOCK);
    expect(codeOf(await sync(t, admin, { changes: [up('ledger.suppliers', 's1', { openingBalance: 0 }, s.rev)] }))).toEqual(LOCK);
    expect(codeOf(await post('/api/v1/suppliers', { name: 'مورد جديد برصيد', openingBalance: '5' }))).toEqual(LOCK);
    expect((await post('/api/v1/suppliers', { name: 'مورد جديد', openingBalance: '0' })).status).toBe(201);
    expect((await patch('/api/v1/suppliers/s1', { rev: s.rev, openingBalance: '100', phone: '0100' })).status).toBe(200);
    expect([(await get('/api/v1/suppliers')).openingLocked, (await get('/api/v1/customers')).openingLocked]).toEqual([OD, OD]);
  });

  it('reconciliation: old documents missing from the opening are an unexplained difference, for customers and subcontractors', async () => {
    const recon = () => get(`${G}/posting/reconciliation?asOf=2027-01-31`);
    const row = (rows: Record<string, unknown>[], id: string) => { const r = rows.find((x) => x.partyId === id); return r ? [r.subledger, r.ledger, r.unexplained, r.ok] : null; };
    let r = await recon();
    expect(row(r.customers.rows, 'cu1')).toEqual(['440.00', '440.00', '0.00', true]); // 700 − 200 − 60، والافتتاحي مغطّيه
    expect(row(r.customers.rows, 'cu2')).toEqual(['900.00', '0.00', '900.00', false]);
    expect(row(r.suppliers.rows, 's1')).toEqual(['550.00', '550.00', '0.00', true]);
    // مستند قديم دخل من ورا القفل (بيانات قديمة): 440 في الدفتر و500 في المستندات
    await t.ds.query(`UPDATE revenue_invoices SET amount = 760 WHERE id = $1`, [ids.inv]);
    await t.ds.query(`INSERT INTO subcontractor_payments (code, subcontractor_id, kind, pay_date, amount, method, created_by) VALUES ('SCP-T-1', $1, 'pay', $2, 75, 'نقدي', gen_random_uuid())`, [ids.party, OLD]);
    r = await recon();
    expect(row(r.customers.rows, 'cu1')).toEqual(['500.00', '440.00', '60.00', false]);
    expect(row(r.subcontractors.rows, ids.party)).toEqual(['-75.00', '0.00', '-75.00', false]);
    expect([r.reconciled, r.customers.summary.unexplainedCount, r.subcontractors.summary.unexplainedCount]).toEqual([false, 2, 1]);
  });
});
