import { newUser, sync } from './app';
import { G, J, liveLedger, LiveLedger, up } from './live-ledger';

/**
 * «عمولة بنكية» مع التحويل: مصروف على 6124 (الإدارة العامة)، وبتخرج من نفس البنك في سطر لوحده زي ما بتظهر في كشف البنك،
 * والرصيد المتاح لازم يكفي المبلغ والعمولة، والإلغاء بيعكس الاتنين. بيانات صناعية بس.
 */
describe('bank fee on a transfer, whoever is paid', () => {
  const S = '/api/v1/subcontractors', F = '/api/v1/fixed-assets', E = '/api/v1/general-expenses', SP = '/api/v1/supplier-payments', D = '/api/v1/dues';
  let x: LiveLedger, maker = '', sub = '', asset: J = {}, expense: J = {}, adminCenter = '';
  const code = (r: { status: number; body: J }) => [r.status, r.body.code];
  const ok = async (r: Promise<{ status: number; body: J }>) => { const b = await r; expect([[200, 201].includes(b.status), b.body.message]).toEqual([true, undefined]); return b.body; };
  const rev = async (id: string) => (await x.t.ds.query(`SELECT rev FROM legacy_records WHERE collection = 'workerPayments' AND id = $1`, [id]))[0].rev;
  type Terms = { method?: string; ref?: string; fee?: string; treasury?: string };
  interface Party { type: string; liability: [string, string]; pay(t: Terms): Promise<{ status: number; body: J }>; id(b: J): string; cancel(b: J): Promise<{ status: number; body: J }> }
  const parties: Record<string, Party> = {
    employee: { type: 'worker-payment', liability: ['2222', 'e1'], id: (b) => b.ids[0],
      pay: (t) => x.post(`${D}/pay-many`, { month: '2026-01', date: '2026-02-01', items: [{ personType: 'employee', personId: 'e1', amount: '400' }], treasuryId: t.treasury ?? x.bank, method: t.method, reference: t.ref, bankFee: t.fee }),
      cancel: async (b) => x.post(`${D}/pay/${b.ids[0]}/cancel`, { rev: await rev(b.ids[0]), reason: 'دفعة غلط' }) },
    supplier: { type: 'supplier-payment', liability: ['2211', 'sp1'], id: (b) => b.id,
      pay: (t) => x.post(SP, { supplierId: 'sp1', date: '2026-02-01', direction: 'pay', amount: '400', allocations: [{ invoiceId: 'i1', amount: '400' }], treasuryId: t.treasury ?? x.bank, method: t.method, transferRef: t.ref, bankFee: t.fee }),
      cancel: (b) => x.post(`${SP}/${b.id}/cancel`, { rev: b.rev, reason: 'دفعة غلط' }) },
    subcontractor: { type: 'subcontractor-payment', liability: ['2212', ''], id: (b) => b.id,
      pay: (t) => x.post(`${S}/payments`, { subcontractorId: sub, kind: 'pay', date: '2026-02-01', amount: '400', treasuryId: t.treasury ?? x.bank, method: t.method, transferRef: t.ref, bankFee: t.fee }),
      cancel: (b) => x.post(`${S}/payments/${b.id}/cancel`, { rev: b.rev, reason: 'دفعة غلط' }) },
    'credit expense': { type: 'expense-payment', liability: ['2242', ''], id: (b) => b.payments.rows.at(-1).id,
      pay: (t) => x.post(`${E}/${expense.id}/payments`, { payDate: '2026-02-01', amount: '400', payMethod: t.treasury === x.cash ? 'cash' : 'bank', payAccountId: x.account[t.treasury === x.cash ? '1211' : '1213'], method: t.method, reference: t.ref, bankFee: t.fee }),
      cancel: (b) => x.post(`${E}/${expense.id}/payments/${b.payments.rows.at(-1).id}/cancel`, { rev: b.payments.rows.at(-1).rev, reason: 'دفعة غلط' }) },
  };
  const NAMES = Object.keys(parties);
  /** سطور البنك زي ما كشف الحساب في الدفتر بيعرضها: [التاريخ، مدين، دائن] */
  const bankLines = async (from: string) => (await x.get(`${G}/reports/statement/${x.account['1213']}?from=${from}&to=2026-02-28`)).body.rows.map((l: J) => [l.date, Number(l.debit), Number(l.credit)]);

  beforeAll(async () => {
    x = await liveLedger([
      up('ledger.suppliers', 'sp1', { name: 'مورد الأسمنت' }), up('ledger.suppliers', 'sp2', { name: 'مورد المعدات' }),
      up('employees', 'e1', { code: 'EMP-1', name: 'منى المحاسبة', status: 'active', salary: 6000, hireDate: '2025-01-01' }), up('employees', 'e2', { code: 'EMP-2', name: 'هاني المهندس', status: 'active', salary: 5000, hireDate: '2025-01-01' }),
    ], async (post) => {
      sub = (await post(`${S}/parties`, { name: 'مقاول المباني' })).body.id;
      return [{ account: '2212', credit: '500', party: ['subcontractor', sub] }];
    });
    const invoice = (id: string, no: string, net: number) => up('ledger.invoices', id, { supplierId: 'sp1', invoiceNo: no, date: '2026-01-05', baseValue: net, vat: 0, stampDuty: 0, withheld: 0, totalInvoice: net, netInvoice: net, isReturn: false, attachments: [] });
    expect((await sync(x.t, x.admin, { changes: [invoice('i1', 'INV-1', 1000), invoice('i2', 'INV-2', 300)] })).body.conflicts).toEqual([]);
    await x.accrue('2026-01');
    maker = (await newUser(x.t, x.admin, 'fee_maker', 'admin')).token;
    const centers = (await x.get(`${G}/cost-centers`)).body.rows;
    adminCenter = centers.find((r: J) => r.kind === 'admin').id;
    const a = await ok(x.post(F, { name: 'حفار', category: 'equipment', acquireDate: '2026-01-10', cost: '3000', lifeMonths: 60, costCenterId: centers.find((r: J) => r.code === 'EQP').id, fund: 'credit', supplierId: 'sp2' }, maker));
    asset = await ok(x.post(`${F}/${a.id}/approve`, { rev: a.rev }));
    let g = await ok(x.post(E, { expenseDate: '2026-01-15', description: 'إيجار المقر', accountId: x.account['6124'], payMethod: 'credit', creditAccountId: x.account['2242'], partyName: 'مالك المقر', docType: 'none', lines: [{ description: 'إيجار', quantity: '1', unitPrice: '800' }] }, maker));
    g = await ok(x.post(`${E}/${g.id}/submit`, { rev: g.rev }, maker));
    expense = await ok(x.post(`${E}/${g.id}/approve`, { rev: g.rev }));
    parties.subcontractor.liability[1] = sub;
    await x.settled();
  });
  afterAll(async () => x?.close());

  it.each(NAMES)('%s: two bank lines in one entry, the fee on the administration center, and both reversed together', async (name) => {
    const p = parties[name], before = await x.available(x.bank), expenseBefore = await x.balance('6124');
    const body = await ok(p.pay({ method: 'تحويل بنكي', ref: 'TR-1', fee: '15.50' })), id = p.id(body), [account, party] = p.liability;
    expect(await x.entry(p.type, id)).toEqual([[account, 400, 0, party], ['1213', 0, 400, ''], ['6124', 15.5, 0, ''], ['1213', 0, 15.5, '']]);
    const [fee] = await x.t.ds.query(`SELECT l.cost_center_id FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id WHERE j.source_type = $1 AND j.source_id = $2 AND l.account_id = $3 AND l.debit > 0`, [p.type, id, x.account['6124']]);
    expect(fee.cost_center_id).toBe(adminCenter);
    expect([before - (await x.available(x.bank)), (await x.balance('6124')) - expenseBefore]).toEqual([415.5, 15.5]);
    await x.settled();
    await ok(p.cancel(body));
    expect(await x.entry(`${p.type}-reversal`, id)).toEqual(expect.arrayContaining([[account, 0, 400, party], ['1213', 400, 0, ''], ['6124', 0, 15.5, ''], ['1213', 15.5, 0, '']]));
    expect([await x.available(x.bank), await x.balance('6124')]).toEqual([before, expenseBefore]);
    await x.settled();
  });

  it('asset supplier: the fee waits with the payment and posts when someone else approves it', async () => {
    const before = await x.available(x.bank), p = await ok(x.post(`${F}/payments`, { assetId: asset.id, date: '2026-02-01', amount: '1000', treasuryId: x.bank, method: 'تحويل بنكي', reference: 'TR-2', bankFee: '20' }, maker));
    expect([Number(p.bankFee), await x.entry('asset-payment', p.id)]).toEqual([20, []]);
    const done = await ok(x.post(`${F}/payments/${p.id}/approve`, { rev: p.rev }));
    expect(await x.entry('asset-payment', p.id)).toEqual([['2216', 1000, 0, 'sp2'], ['1213', 0, 1000, ''], ['6124', 20, 0, ''], ['1213', 0, 20, '']]);
    expect(before - (await x.available(x.bank))).toBe(1020);
    await x.settled();
    await ok(x.post(`${F}/payments/${p.id}/cancel`, { rev: done.rev, reason: 'سداد غلط' }));
    expect(await x.available(x.bank)).toBe(before);
    await x.settled();
  });

  it('one operation, one fee: paying many people or many invoices charges it once', async () => {
    const people = (await ok(x.post(`${D}/pay-many`, { month: '2026-01', date: '2026-02-03', items: [{ personType: 'employee', personId: 'e1', amount: '100' }, { personType: 'employee', personId: 'e2', amount: '200' }], treasuryId: x.bank, method: 'تحويل بنكي', reference: 'TR-3', bankFee: '7' }))).ids as string[];
    expect((await Promise.all(people.map((id) => x.entry('worker-payment', id)))).map((e) => e.filter((l) => l[0] === '6124').length)).toEqual([1, 0]);
    const batch = await ok(x.post(SP, { supplierId: 'sp1', date: '2026-02-04', direction: 'pay', amount: '500', allocations: [{ invoiceId: 'i1', amount: '300' }, { invoiceId: 'i2', amount: '200' }], method: 'تحويل بنكي', transferRef: 'TR-4', treasuryId: x.bank, bankFee: '9' }));
    // كشف البنك في الدفتر: كل حركة بسطرها، والعمولة سطر لوحدها
    expect(await bankLines('2026-02-03')).toEqual([['2026-02-03', 0, 100], ['2026-02-03', 0, 7], ['2026-02-03', 0, 200], ['2026-02-04', 0, 300], ['2026-02-04', 0, 9], ['2026-02-04', 0, 200]]);
    // سجل المدفوعات: العمولة ظاهرة جنب الدفعة اللي شالتها، ومجموعها لوحده
    const log = (await x.get(`${G}/payments-log?direction=out&from=2026-02-03&to=2026-02-04`)).body;
    expect([log.rows.map((r: J) => [r.date, Number(r.amount), Number(r.fee)]).sort(), Number(log.totals.out), Number(log.totals.fees)]).toEqual([[['2026-02-03', 100, 7], ['2026-02-03', 200, 0], ['2026-02-04', 200, 0], ['2026-02-04', 300, 9]], 800, 16]);
    await x.settled();
    await ok(x.post(`${SP}/${batch.id}/cancel`, { rev: batch.rev, reason: 'دفعة غلط' }));
    expect(await x.balance('6124')).toBe(800 + 7);
    await x.settled();
  });

  it.each(NAMES)('%s: a fee without a bank transfer is refused, and nothing is saved', async (name) => {
    const count = async () => (await x.t.ds.query(`SELECT count(*)::int AS n FROM gl_journals`))[0].n, before = await count();
    for (const t of [{ method: 'نقدي', treasury: x.cash }, { method: 'تحويل بنكي', treasury: x.cash }, { method: 'شيك', ref: '900' }]) expect(code(await parties[name].pay({ ...t, fee: '5' }))).toEqual([400, 'FEE_NEEDS_TRANSFER']);
    expect(await count()).toBe(before);
  });

  it('the bank must cover the amount and its fee together', async () => {
    // دفعة مقدمة لمورد تاني بتسيب في البنك قد المبلغ بالظبط
    await ok(x.post(SP, { supplierId: 'sp2', date: '2026-02-05', direction: 'pay', general: true, advance: true, amount: String((await x.available(x.bank)) - 400), method: 'تحويل بنكي', treasuryId: x.bank }));
    expect(await x.available(x.bank)).toBe(400);
    for (const name of NAMES) expect([name, ...code(await parties[name].pay({ method: 'تحويل بنكي', ref: 'TR-9', fee: '0.01' }))]).toEqual([name, 409, 'INSUFFICIENT_FUNDS']);
    expect(code(await x.post(`${F}/payments`, { assetId: asset.id, date: '2026-02-06', amount: '400', treasuryId: x.bank, method: 'تحويل بنكي', bankFee: '0.01' }, maker))).toEqual([409, 'INSUFFICIENT_FUNDS']);
    await ok(parties.supplier.pay({ method: 'تحويل بنكي', ref: 'TR-9' }));
    expect(await x.available(x.bank)).toBe(0);
    await x.settled();
  });
});
