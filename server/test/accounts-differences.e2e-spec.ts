import { dropEntry, newUser, sync } from './app';
import { attended, D, G, J, liveLedger, LiveLedger, P, up } from './live-ledger';
import { monthEnd } from '../src/gl/accruals';

/**
 * ليه كروت المحاسبة (من القيود المرحّلة) غير «الذمم والمدفوعات» (من المستندات نفسها): كل سبب بمبلغه تحت كارته، والمجموع = رقم الذمم بالظبط.
 * وشاشة المطابقة بتقول الفرق منه قد إيه من قبل تاريخ الأرصدة الافتتاحية. والقيد اليدوي اللي بيكمّل الافتتاحي بقى جزء منه في كل شاشة. بيانات صناعية بس.
 */
describe('why the accounts cards differ from the receivables page', () => {
  const H = `${G}/accounts-home/differences`, E = '/api/v1/general-expenses', OPENING = '2026-01-01';
  let x: LiveLedger, day = '', month = '', nextMonth = '', costCenter = '', maker = '';
  const ok = async (r: Promise<{ status: number; body: J }>) => { const b = await r; expect([[200, 201].includes(b.status), b.body.message]).toEqual([true, undefined]); return b.body; };
  const invoice = (id: string, supplierId: string, date: string, base: number, vat = 0) =>
    up('ledger.invoices', id, { supplierId, project: 'برج النيل', invoiceNo: id.toUpperCase(), date, baseValue: base, vat, stampDuty: 0, withheld: 0, totalInvoice: base + vat, netInvoice: base + vat, isReturn: false, attachments: [] });
  const save = async (...changes: J[]) => { const r = await sync(x.t, x.admin, { changes }); expect([r.status, r.body.conflicts]).toEqual([200, []]); };
  const n = (v: string) => Number(v);
  const cells = (r: J) => [n(r.cash), n(r.receivable), n(r.payable), n(r.month)];
  /** { السبب: [النقدية، لنا، علينا، نتيجة الشهر] } — ومعاه إن الأسباب بتوصّل من رقم الكروت لرقم الذمم من غير باقي */
  const why = async (): Promise<Record<string, number[]>> => {
    const d = await ok(x.get(H)), home = await ok(x.get(`${G}/accounts-home`)), page = await ok(x.get(`${G}/open-items/standing`));
    expect(cells(d.ledger)).toEqual([n(home.cash), n(home.receivable), n(home.payable), n(home.month.net)]);
    expect([n(d.total.receivable), n(d.total.payable)]).toEqual([n(page.receivable.total), n(page.payable.total)]);
    for (const i of [0, 1, 2, 3]) expect([d.ledger, ...d.rows].reduce((a: number, r: J) => a + cells(r)[i], 0)).toBeCloseTo(cells(d.total)[i], 6);
    return Object.fromEntries(d.rows.map((r: J) => [r.key, cells(r)]));
  };
  /** مصروف عام معتمد: اللي بيعمله غير اللي بيعتمده */
  const expense = async (total: string, more: J) => {
    let g = await ok(x.post(E, { expenseDate: day, description: 'إيجار المقر', accountId: x.account['6124'], docType: 'none', lines: [{ description: 'إيجار', quantity: '1', unitPrice: total }], ...more }, maker));
    g = await ok(x.post(`${E}/${g.id}/submit`, { rev: g.rev }, maker));
    return ok(x.post(`${E}/${g.id}/approve`, { rev: g.rev }));
  };
  const note = async (key: string) => (await ok(x.get(H))).rows.find((r: J) => r.key === key)?.note;
  const recon = async (id: string) => { const r = await ok(x.get(`${P}/reconciliation?asOf=${day}`)); return [...r.suppliers.rows, ...r.customers.rows, ...r.people.rows].find((y: J) => y.partyId === id); };

  beforeAll(async () => {
    x = await liveLedger([
      up('projects', 'p1', { name: 'برج النيل', code: 'PRJ-001' }),
      up('ledger.suppliers', 'sp1', { name: 'مورد فاتورته القديمة ناقصة' }), up('ledger.suppliers', 'sp2', { name: 'مورد رصيده في الافتتاحي' }), up('ledger.suppliers', 'sp3', { name: 'مورد واخد مقدم' }),
      up('clients.customers', 'cu1', { name: 'عميل رصيده القديم ناقص', openingBalance: '700' }),
      up('workers', 'w1', { code: 'WRK-1', name: 'عامل الشهر', status: 'active', dailyWage: 5000, project: 'برج النيل' }), up('workers', 'w2', { code: 'WRK-2', name: 'عامل قديم', status: 'active', dailyWage: 100, project: 'برج النيل' }),
      invoice('old1', 'sp1', '2025-12-10', 1000), invoice('old2', 'sp2', '2025-12-12', 500),
      up('warehouses.locations', 'l1', { name: 'المخزن الرئيسي' }), up('warehouses.items', 'it1', { name: 'أسمنت', unit: 'شيكارة' }),
      up('warehouses.movements', 'mv-old', { type: 'in', itemId: 'it1', qty: 10, locationId: 'l1', unitCost: 50, date: '2025-12-20' }),
    ], [{ account: '2211', credit: '500', party: ['supplier', 'sp2'] }]);
    day = x.today(); month = day.slice(0, 7);
    nextMonth = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 5)).toISOString().slice(0, 10);
    await x.post(`${G}/fiscal-years`, { year: Number(nextMonth.slice(0, 4)) }); // مفتوحة بالفعل لو نفس السنة
    await ok(x.post('/api/v1/approvals/config/document-types', { code: 'gl-journal', name: 'قيد يومية', module: 'gl.journals' }));
    await ok(x.post('/api/v1/approvals/config/workflows', { documentType: 'gl-journal', levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: x.fm.id }] }] }));
    costCenter = (await x.get(`${G}/cost-centers`)).body.rows.find((r: J) => r.code === 'PRJ-001').id;
    maker = (await newUser(x.t, x.admin, 'dif_maker', 'admin')).token;
  });
  afterAll(async () => x?.close());

  it('403 for whoever cannot see the accounting reports', async () => {
    const other = (await newUser(x.t, x.admin, 'dif_out', 'warehouse')).token;
    expect((await x.get(H, other)).status).toBe(403);
  });

  it('balances from before the opening that the opening entry does not hold', async () => {
    expect(await why()).toEqual({ opening: [0, 700, 1000, 0] });
    expect(await note('opening')).toBe('1 عميل، 1 مورد');
    // المطابقة: الفرق كله من قبل تاريخ القطع، ولسه «فيه فروق» لحد ما يتكمّل
    expect([await recon('sp1'), await recon('cu1'), await recon('sp2')]).toMatchObject([{ unexplained: '1000.00', beforeOpening: '1000.00', ok: false }, { unexplained: '700.00', beforeOpening: '700.00', ok: false }, { unexplained: '0.00', beforeOpening: '0.00', ok: true }]);
  });

  it('what people earned this month waits for the month accrual, and counts on the month result', async () => {
    await save(attended('a1', 'worker', 'w1', `${month}-01`, 5000));
    expect(await why()).toEqual({ opening: [0, 700, 1000, 0], accruals: [0, 0, 5000, -5000] });
  });

  it('accounts that have no place there, and what one party owes and is owed', async () => {
    await save(invoice('new1', 'sp1', day, 1000, 140));
    expect((await why()).accounts).toEqual([0, -140, 0, 0]);
    expect(await note('accounts')).toBe('ضريبة القيمة المضافة على المشتريات');
    await ok(x.post('/api/v1/supplier-payments', { supplierId: 'sp3', date: day, direction: 'pay', method: 'نقدي', treasuryId: x.cash, amount: '400', general: true, advance: true }));
    expect((await why()).offset).toEqual([0, 400, 400, 0]);
    await ok(x.post(`${D}/pay-many`, { month, date: day, items: [{ personType: 'worker', personId: 'w1', amount: '2000' }], type: 'advance', treasuryId: x.cash }));
    expect((await why()).offset).toEqual([0, 400 - 2000, 400 - 2000, 0]);
  });

  it('an approved document without an entry, with its kind and count, on every card it moves', async () => {
    await dropEntry(x.t, 'supplier-invoice', 'new1');
    await dropEntry(x.t, 'supplier-payment', (await x.t.ds.query(`SELECT source_id FROM gl_journals WHERE source_type = 'supplier-payment'`))[0].source_id);
    const d = await why();
    expect(d.documents).toEqual([-400, 0, 1140 - 400, -1000]);
    expect(d.accounts).toBeUndefined(); // قيد الضريبة نفسه مش في الدفتر
    expect(await note('documents')).toBe('فاتورة مورد: 1، دفعة مورد: 1');
  });

  it('an entry dated after the month, an entry by hand on a party, and a credit expense with its own paper', async () => {
    const before = await why();
    await save(invoice('next1', 'sp2', nextMonth, 300));
    let d = await why();
    expect([d.later, d.documents, d.opening]).toEqual([[0, 0, -300, 0], before.documents, before.opening]);
    await expense('800', { payMethod: 'credit', creditAccountId: x.account['2242'], partyName: 'مالك المقر' });
    expect(await why()).toEqual(d); // المصروف الآجل في الدفتر وفي الذمم بنفس الرقم
    await x.journal(day, 'تسوية يدوية', [{ account: '1211', debit: '80' }, { account: '2211', credit: '50', party: ['supplier', 'sp2'] }, { account: '2242', credit: '30' }]);
    d = await why();
    expect(d.manual).toEqual([0, 0, -80, 0]);
    expect(await recon('sp2')).toMatchObject({ unexplained: '-50.00', beforeOpening: '0.00', manual: '-50.00', ok: false });
  });

  it('instalments of an expense paid ahead wait for their month like the wages: the coming months are not documents without an entry', async () => {
    const before = await why(), waiting = async () => (await ok(x.get(`${G}/accounts-home`))).unposted.count, count = await waiting();
    await expense('300', { payMethod: 'cash', payAccountId: x.account['1211'], prepaidMonths: 3, prepaidFrom: `${month}-01` });
    const d = await why();
    expect([d.accruals, d.documents, d.accounts]).toEqual([[0, 0, 5000, before.accruals[3] - 100], before.documents, [0, -300, 0, 0]]);
    expect(await waiting()).toBe(count + (day === monthEnd(month) ? 1 : 0)); // القسط بتاريخ آخر الشهر
  });

  it('whoever sees some projects only gets the cards alone: his page is a part, so there is nothing to compare', async () => {
    const d = await ok(x.get(H, (await newUser(x.t, x.admin, 'dif_part', 'financeManager', { projectScope: ['p1'] })).token));
    expect([d.rows, d.total]).toEqual([[], d.ledger]);
  });

  it('a document changed after its entry has no reason here: it says so, and the total is still the page', async () => {
    const [cur] = await x.t.ds.query(`SELECT rev FROM legacy_records WHERE collection = 'ledger.invoices' AND id = 'next1'`);
    await save(invoice('edit1', 'sp2', day, 600));
    await x.t.ds.query(`UPDATE records SET data = data || '{"netInvoice": 650, "totalInvoice": 650}'::jsonb WHERE collection = 'ledger.invoices' AND id = 'edit1'`);
    await x.t.ds.query(`INSERT INTO changes (collection, record_id, op, rev, fields, diff) VALUES ('ledger.invoices', 'edit1', 'update', $1, '{netInvoice}', '{}')`, [cur.rev + 50]); // الكاش بيتجدد مع سطر التغيير
    expect((await why()).rest).toEqual([0, 0, 50, 0]);
  });

  describe('an entry by hand that completes the opening is part of it everywhere', () => {
    it('the missing balances are closed: no reason left for them, and the page numbers stay as they are', async () => {
      const page = async () => { const s = await ok(x.get(`${G}/open-items/standing`)); return [s.receivable.total, s.payable.total]; }, before = await page();
      await x.journal(OPENING, 'تكملة الأرصدة الافتتاحية', [{ account: '3151', debit: '1000' }, { account: '2211', credit: '1000', party: ['supplier', 'sp1'] }]);
      await x.journal(OPENING, 'تكملة الأرصدة الافتتاحية', [{ account: '1221', debit: '700', party: ['customer', 'cu1'] }, { account: '3151', credit: '700' }]);
      expect((await why()).opening).toBeUndefined();
      expect(await page()).toEqual(before);
      expect([await recon('cu1'), await recon('sp1')]).toMatchObject([{ subledger: '700.00', ledger: '700.00', unexplained: '0.00', ok: true }, { beforeOpening: '0.00', ok: true }]);
    });

    it('a person: it is the balance he starts with, in the dues and in the receivables page', async () => {
      const entry = await x.journal(OPENING, 'تكملة الأرصدة الافتتاحية', [{ account: '3151', debit: '250' }, { account: '2221', credit: '250', party: ['worker', 'w2'] }]);
      const owed = async () => (await ok(x.get(`${G}/open-items?side=payable&month=${month}`))).rows.filter((r: J) => r.partyId === 'w2').map((r: J) => n(r.amount));
      expect(await owed()).toEqual([250]);
      expect(await recon('w2')).toMatchObject({ subledger: '250.00', ledger: '250.00', ok: true });
      expect((await why()).manual).toEqual([0, 0, -80, 0]);
      // عكسه بتاريخ النهارده بيشيله من كل مكان: مش قيد يدوي على الطرف، ولا رصيد فاضل عنده
      await x.undo(entry, day);
      expect([await owed(), await recon('w2'), (await why()).manual]).toEqual([[], undefined, [0, 0, -80, 0]]);
    });

    it('an asset bought on credit before the opening is owed once, not twice', async () => {
      await x.t.ds.query(`INSERT INTO fixed_assets (code, name, category, acquire_date, cost, life_months, depreciation_from, cost_center_id, fund, supplier_id, status, created_by)
        VALUES ('FA-OLD', 'خلاطة قديمة', 'equipment', '2025-11-01', 900, 60, '2026-01', $1, 'credit', 'sp3', 'نشط', gen_random_uuid())`, [costCenter]);
      const assets = async () => (await ok(x.get(`${G}/open-items?side=payable&month=${month}`))).rows.filter((r: J) => r.group === 'assets').map((r: J) => n(r.amount));
      expect([await assets(), (await why()).opening]).toEqual([[900], [0, 0, 900, 0]]);
      await x.journal(OPENING, 'تكملة الأرصدة الافتتاحية', [{ account: '3151', debit: '900' }, { account: '2216', credit: '900', party: ['supplier', 'sp3'] }]);
      expect([await assets(), (await why()).opening]).toEqual([[900], undefined]);
    });

    it('a credit expense from before the opening: what the entry does not hold is missing, and paying it posts like any other', async () => {
      const [old] = await x.t.ds.query(`INSERT INTO general_expenses (code, status, expense_date, description, account_id, cost_center_id, pay_method, credit_account_id, total, created_by, approved_by, approved_at)
        VALUES ('GX-OLD', 'معتمد', '2025-12-20', 'إيجار قديم', $1, $2, 'credit', $3, 450, gen_random_uuid(), gen_random_uuid(), now()) RETURNING id, row_version`, [x.account['6124'], costCenter, x.account['2242']]);
      expect([(await why()).opening, await note('opening')]).toEqual([[0, 0, 450, 0], 'مصروفات آجلة']);
      const paid = await ok(x.post(`${E}/${old.id}/payments`, { payDate: day, amount: '150', payMethod: 'cash', payAccountId: x.account['1211'], method: 'نقدي' }));
      expect(await x.entry('expense-payment', paid.payments.rows[0].id)).toEqual([['2242', 150, 0, ''], ['1211', 0, 150, '']]);
      expect((await why()).opening).toEqual([0, 0, 450, 0]);
      await x.journal(OPENING, 'تكملة الأرصدة الافتتاحية', [{ account: '3151', debit: '450' }, { account: '2242', credit: '450' }]);
      const d = await why();
      expect([d.opening, d.manual]).toEqual([undefined, [0, 0, -80, 0]]);
    });

    it('the stock we started with: the reconciliation says how much of its difference is from before the opening', async () => {
      const stock = async () => (await ok(x.get(`${P}/reconciliation?asOf=${day}`))).stock;
      expect(await stock()).toMatchObject({ valuation: '500.00', ledger: '0.00', beforeOpening: '500.00', unexplained: '500.00', ok: false });
      await x.journal(OPENING, 'تكملة الأرصدة الافتتاحية', [{ account: '1231', debit: '500' }, { account: '3151', credit: '500' }]);
      expect(await stock()).toMatchObject({ ledger: '500.00', beforeOpening: '0.00', unexplained: '0.00', ok: true });
      // قيد يدوي على الحساب مش من قبل تاريخ القطع
      await x.journal(day, 'قيد يدوي على المخزون', [{ account: '1231', debit: '30' }, { account: '3111', credit: '30' }]);
      expect(await stock()).toMatchObject({ beforeOpening: '0.00', unexplained: '-30.00', ok: false });
    });

    it('cash in it is what we started with, not money that came in', async () => {
      const flow = async () => { const f = await ok(x.get(`${G}/reports/cash-flow?from=${OPENING}&to=2026-01-31`)); return [n(f.opening), n(f.closing)]; }, [opening, closing] = await flow();
      await x.journal(OPENING, 'تكملة الأرصدة الافتتاحية', [{ account: '1211', debit: '60' }, { account: '3151', credit: '60' }]);
      expect(await flow()).toEqual([opening + 60, closing + 60]);
    });
  });
});
