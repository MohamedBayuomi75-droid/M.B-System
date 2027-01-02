import { dropEntry, newUser, sync } from './app';
import { G, J, liveLedger, LiveLedger, up } from './live-ledger';

/**
 * الشيك لباقي الأطراف: مورد على فاتورة، ومقاول باطن (مستحق ومحتجز)، ومورد أصل بالآجل (2216، بفصل المهام)، ومصروف آجل.
 * الارتداد لازم يرجّع المستحق في كل مكان بيتعرض فيه: شاشة الطرف، و«علينا»، وكشف الحساب، والأستاذ. بيانات صناعية بس.
 */
describe('cheques to suppliers, subcontractors, asset suppliers and credit expenses', () => {
  const C = '/api/v1/cheques', SP = '/api/v1/supplier-payments', S = '/api/v1/subcontractors', F = '/api/v1/fixed-assets', E = '/api/v1/general-expenses';
  let x: LiveLedger, maker = '', sub = '', asset: J = {}, expense: J = {}, no = 2000;
  const code = (r: { status: number; body: J }) => [r.status, r.body.code];
  const ok = async (r: Promise<{ status: number; body: J }>) => { const b = await r; expect([[200, 201].includes(b.status), b.body.message]).toEqual([true, undefined]); return b.body; };
  const cheque = () => ({ method: 'شيك', transferRef: String(++no), chequeBank: 'البنك الأهلي', chequeDue: '2026-06-30', treasuryId: x.bank });
  const notice = (outcome: string, date: string, sourceType: string, sourceId: string) => x.post(`${C}/notices`, { outcome, date, items: [{ sourceType, sourceId }] });
  const undo = (n: J) => x.post(`${C}/notices/${n.noticeId}/cancel`, { reason: 'تصحيح الإشعار' });
  const noticeEntry = async (sourceId: string) => x.entry('cheque-settlement', (await x.t.ds.query(`SELECT id::text AS id FROM cheque_settlements WHERE source_id = $1 AND status = 'مسجّل'`, [sourceId]))[0].id);
  const portfolio = async () => (await x.get(`${C}/pending?direction=out`)).body.rows.map((r: J) => [r.sourceType, r.partyType, r.partyName, Number(r.amount), r.ref, r.bank, r.due]);
  /** «علينا» لطرف: [النوع، المبلغ] */
  const owed = async (partyId: string, asOf = '2026-12-31') => (await x.get(`${G}/open-items?side=payable&asOf=${asOf}`)).body.rows.filter((r: J) => r.partyId === partyId).map((r: J) => [r.kind, Number(r.amount)]);
  const logged = async (sourceId: string) => { const r = (await x.get(`${G}/payments-log?method=${encodeURIComponent('شيك')}`)).body.rows.find((l: J) => l.sourceId === sourceId); return r && [r.method, r.state, r.ref]; };

  beforeAll(async () => {
    x = await liveLedger([up('ledger.suppliers', 'sp1', { name: 'مورد الأسمنت' }), up('ledger.suppliers', 'sp2', { name: 'مورد المعدات' })], async (post) => {
      sub = (await post(`${S}/parties`, { name: 'مقاول المباني' })).body.id;
      return [{ account: '2212', credit: '500', party: ['subcontractor', sub] }, { account: '2213', credit: '200', party: ['subcontractor', sub] }];
    });
    const invoice = await sync(x.t, x.admin, { changes: [up('ledger.invoices', 'i1', { supplierId: 'sp1', invoiceNo: 'INV-1', date: '2026-01-05', baseValue: 1000, vat: 140, stampDuty: 0, withheld: 10, totalInvoice: 1140, netInvoice: 1130, isReturn: false, attachments: [] })] });
    expect([invoice.status, invoice.body.conflicts]).toEqual([200, []]);
    maker = (await newUser(x.t, x.admin, 'chq_maker', 'admin')).token;
    const eqp = (await x.get(`${G}/cost-centers`)).body.rows.find((r: J) => r.code === 'EQP').id;
    const a = await ok(x.post(F, { name: 'حفار', category: 'equipment', acquireDate: '2026-01-10', cost: '3000', lifeMonths: 60, costCenterId: eqp, fund: 'credit', supplierId: 'sp2' }, maker));
    asset = await ok(x.post(`${F}/${a.id}/approve`, { rev: a.rev }));
    const admin = (await x.get(`${G}/accounts`)).body.rows.find((r: J) => r.code === '6124').id;
    let g = await ok(x.post(E, { expenseDate: '2026-01-15', description: 'إيجار المقر', accountId: admin, payMethod: 'credit', creditAccountId: x.account['2242'], partyName: 'مالك المقر', docType: 'none', lines: [{ description: 'إيجار', quantity: '1', unitPrice: '800' }] }, maker));
    g = await ok(x.post(`${E}/${g.id}/submit`, { rev: g.rev }, maker));
    expense = await ok(x.post(`${E}/${g.id}/approve`, { rev: g.rev }));
    await x.settled();
  });
  afterAll(async () => x?.close());

  it('supplier: a bounced cheque opens the invoice again in the statement, the payment window and «علينا»', async () => {
    const pay = (extra: J) => x.post(SP, { supplierId: 'sp1', date: '2026-02-01', direction: 'pay', amount: '1130', allocations: [{ invoiceId: 'i1', amount: '1130' }], ...extra });
    const left = async () => (await x.get(`${SP}/open-invoices?supplierId=sp1`)).body.map((i: J) => Number(i.remaining));
    const statement = async () => (await x.get(`${SP}/statement/sp1`)).body;
    const id = (await ok(pay(cheque()))).id;
    expect([await x.entry('supplier-payment', id), await left(), await owed('sp1')]).toEqual([[['2211', 1130, 0, 'sp1'], ['2214', 0, 1130, 'sp1']], [], []]);
    const n = await ok(notice('bounced', '2026-02-20', 'supplier-payment', id));
    expect(await noticeEntry(id)).toEqual([['2214', 1130, 0, 'sp1'], ['2211', 0, 1130, 'sp1']]);
    expect([await left(), await owed('sp1'), await owed('sp1', '2026-02-10')]).toEqual([[1130], [['supplier', 1130]], []]);
    const st = await statement();
    expect(st.lines.map((l: J) => [l.date, l.type, Number(l.debit), Number(l.credit), Number(l.balance)])).toEqual([['2026-01-05', 'invoice', 0, 1130, 1130], ['2026-02-01', 'pay', 1130, 0, 0], ['2026-02-20', 'bounced', 0, 1130, 1130]]);
    expect([Number(st.closing), st.differs]).toEqual([1130, false]);
    // المرتد مش «مدفوع» في أي إجمالي: قايمة الدفعات، وتقرير الموردين، ومجلد المورد
    const list = (await x.get(`${SP}?supplierId=sp1&from=2026-02-01&to=2026-02-28`)).body, report = (await x.get('/api/v1/reports/suppliers?from=2026-02-01&to=2026-02-28')).body.rows.find((r: J) => r.supplierId === 'sp1');
    expect([list.totals, report.payments, Number(report.paid), (await x.get('/api/v1/supplier-archive/sp1')).body.payments.map((p: J) => p.bounced)]).toEqual([{ count: 1, total: 0 }, 1, 0, ['2026-02-20']]);
    await x.settled();
    await x.settled('2026-02-10');
    // إلغاء الإشعار بيقفلها تاني، والارتداد من جديد بيفتحها للدفع بطريقة تانية
    await ok(undo(n));
    expect([await left(), Number((await statement()).closing)]).toEqual([[], 0]);
    await x.settled();
    const again = await ok(notice('bounced', '2026-02-20', 'supplier-payment', id));
    await ok(pay({ date: '2026-02-25', method: 'تحويل بنكي', treasuryId: x.bank }));
    expect([await left(), await owed('sp1')]).toEqual([[], []]);
    expect(code(await undo(again))).toEqual([409, 'PAID_AGAIN']);
    expect(await logged(id)).toEqual(['شيك', 'bounced', '2001']);
    await x.settled();
  });

  it.each([['pay', '500', '2212', 'due', 'opening'], ['retention', '200', '2213', 'retentionDue', '']])('subcontractor (%s): a bounced cheque is owed again and can be paid another way', async (kind, amount, account, field, item) => {
    const n = Number(amount), pay = (extra: J) => x.post(`${S}/payments`, { subcontractorId: sub, kind, date: '2026-02-02', amount, ...extra });
    const party = async () => Number((await x.get(`${S}/parties`)).body.find((p: J) => p.id === sub)[field]);
    const id = (await ok(pay(cheque()))).id;
    expect([await x.entry('subcontractor-payment', id), await party()]).toEqual([[[account, n, 0, sub], ['2214', 0, n, sub]], 0]);
    expect(code(await pay({ method: 'نقدي', treasuryId: x.cash }))).toEqual([422, 'OVER_BALANCE']);
    const b = await ok(notice('bounced', '2026-02-20', 'subcontractor-payment', id));
    expect([await noticeEntry(id), await party()]).toEqual([[['2214', n, 0, sub], [account, 0, n, sub]], n]);
    expect((await owed(sub)).some((r: [string, number]) => r[0] === item && r[1] === n)).toBe(!!item); // المحتجز بيتعرض لوحده
    const st = (await x.get(`${S}/parties/${sub}/statement`)).body, last = st.rows.filter((r: J) => r.type === 'شيك مرتد').at(-1);
    expect([last.date, last.type, Number(last.amount), Number(st[field])]).toEqual(['2026-02-20', 'شيك مرتد', n, n]);
    await x.settled();
    await x.settled('2026-02-10');
    await ok(pay({ date: '2026-02-21', method: 'نقدي', treasuryId: x.cash }));
    expect([await party(), code(await undo(b))]).toEqual([0, [409, 'PAID_AGAIN']]);
    await x.settled();
  });

  it('asset supplier (2216): the cheque waits for someone else, then clears or bounces like any other', async () => {
    const P = `${F}/payments`, pay = (amount: string, extra: J = {}) => x.post(P, { assetId: asset.id, date: '2026-02-03', amount, treasuryId: x.bank, method: 'شيك', reference: String(++no), chequeBank: 'البنك الأهلي', chequeDue: '2026-06-30', ...extra }, maker);
    const act = (p: J, verb: string, tok = x.admin) => x.post(`${P}/${p.id}/${verb}`, { rev: p.rev, reason: 'تصحيح السداد' }, tok);
    const bank = await x.available(x.bank), p = await ok(pay('1200'));
    expect([p.status, p.method, p.chequeBank, p.chequeDue, (await portfolio()).length]).toEqual(['بانتظار الاعتماد', 'شيك', 'البنك الأهلي', '2026-06-30', 0]);
    expect(code(await act(p, 'approve', maker))).toEqual([403, 'SEPARATION_OF_DUTIES']);
    const done = await ok(act(p, 'approve'));
    expect(await x.entry('asset-payment', p.id)).toEqual([['2216', 1200, 0, 'sp2'], ['2214', 0, 1200, 'sp2']]);
    expect([await portfolio(), await x.available(x.bank), await owed('sp2')]).toEqual([[['asset-payment', 'supplier', 'مورد المعدات', 1200, String(no), 'البنك الأهلي', '2026-06-30']], bank, [['asset', 1800]]]);
    // البنك صرفه: الفلوس خرجت من البنك وقتها بس، والسداد مايتلغيش تحت الإشعار
    let n = await ok(notice('cleared', '2026-02-10', 'asset-payment', p.id));
    expect([await noticeEntry(p.id), bank - (await x.available(x.bank))]).toEqual([[['2214', 1200, 0, 'sp2'], ['1213', 0, 1200, '']], 1200]);
    expect(code(await act(done, 'cancel'))).toEqual([409, 'HAS_SETTLEMENT']);
    await ok(undo(n));
    // ارتدّ: المتبقي على الأصل رجع 3000، والأستاذ معاه
    n = await ok(notice('bounced', '2026-02-20', 'asset-payment', p.id));
    expect([await noticeEntry(p.id), await owed('sp2'), await owed('sp2', '2026-02-10'), await x.balance('2216', 'sp2')]).toEqual([[['2214', 1200, 0, 'sp2'], ['2216', 0, 1200, 'sp2']], [['asset', 3000]], [['asset', 1800]], -3000]);
    expect((await x.get(P)).body.rows.find((r: J) => r.id === p.id).bouncedOn).toBe('2026-02-20');
    expect(await logged(p.id)).toEqual(['شيك', 'bounced', String(no)]);
    const cash = await ok(pay('3000', { method: undefined, reference: undefined, chequeBank: undefined, chequeDue: undefined, treasuryId: x.cash, date: '2026-02-21' }));
    await ok(act(cash, 'approve'));
    expect([await owed('sp2'), await x.balance('2216', 'sp2'), code(await undo(n))]).toEqual([[], 0, [409, 'PAID_AGAIN']]);
    await x.settled();
  });

  it('credit expense: same cycle on its own liability account', async () => {
    const pay = (amount: string, extra: J = {}) => x.post(`${E}/${expense.id}/payments`, { payDate: '2026-02-04', amount, payMethod: 'bank', payAccountId: x.account['1213'], method: 'شيك', reference: String(++no), chequeBank: 'البنك الأهلي', chequeDue: '2026-06-30', ...extra });
    const bank = await x.available(x.bank), g = await ok(pay('800')), p = g.payments.rows[0];
    expect([Number(g.payments.remaining), p.method, p.chequeBank, p.chequeDue]).toEqual([0, 'شيك', 'البنك الأهلي', '2026-06-30']);
    expect([await x.entry('expense-payment', p.id), await x.available(x.bank), await owed(expense.id)]).toEqual([[['2242', 800, 0, ''], ['2214', 0, 800, '']], bank, []]);
    expect(await portfolio()).toEqual([['expense-payment', '', 'مالك المقر', 800, String(no), 'البنك الأهلي', '2026-06-30']]);
    let n = await ok(notice('bounced', '2026-02-20', 'expense-payment', p.id));
    expect([await noticeEntry(p.id), await owed(expense.id), await owed(expense.id, '2026-02-10')]).toEqual([[['2214', 800, 0, ''], ['2242', 0, 800, '']], [['expense', 800]], []]);
    const seen = (await x.get(`${E}/${expense.id}`)).body.payments;
    expect([Number(seen.remaining), seen.rows[0].bouncedOn]).toEqual([800, '2026-02-20']);
    expect(code(await x.post(`${E}/${expense.id}/payments/${p.id}/cancel`, { rev: p.rev, reason: 'دفعة غلط' }))).toEqual([409, 'HAS_SETTLEMENT']);
    await ok(undo(n));
    n = await ok(notice('cleared', '2026-02-22', 'expense-payment', p.id));
    expect([await noticeEntry(p.id), bank - (await x.available(x.bank)), await owed(expense.id)]).toEqual([[['2214', 800, 0, ''], ['1213', 0, 800, '']], 800, []]);
    await x.settled();
  });

  it('one cheque number per bank, whoever it was written to', async () => {
    const taken = String(no); // شيك المصروف الآجل
    expect(code(await x.post(SP, { supplierId: 'sp1', date: '2026-03-01', direction: 'pay', amount: '10', general: true, ...cheque(), transferRef: taken }))).toEqual([409, 'DUPLICATE_CHEQUE']);
    expect(code(await x.post(`${F}/payments`, { supplierId: 'sp2', date: '2026-03-01', amount: '10', treasuryId: x.bank, method: 'شيك', reference: taken }, maker))).toEqual([409, 'DUPLICATE_CHEQUE']);
    expect(code(await x.post(SP, { supplierId: 'sp1', date: '2026-03-01', direction: 'pay', amount: '10', general: true, ...cheque(), treasuryId: x.cash }))).toEqual([400, 'CHEQUE_NEEDS_BANK']);
  });

  it('cash flow: a cashed cheque falls on the line of what it paid for', async () => {
    const lines = async (day: string) => (await x.get(`${G}/reports/cash-flow?from=${day}&to=${day}`)).body.sections.flatMap((s: J) => s.lines).map((l: J) => [l.key, Number(l.amount)]);
    expect(await lines('2026-02-22')).toEqual([['admin', -800]]);
    // شيك مورد أصل: على «شراء وبيع أصول ثابتة» مش على الموردين
    const a = await ok(x.post(F, { name: 'مولّد', category: 'equipment', acquireDate: '2026-02-01', cost: '900', lifeMonths: 60, costCenterId: asset.costCenterId, fund: 'credit', supplierId: 'sp2' }, maker));
    await ok(x.post(`${F}/${a.id}/approve`, { rev: a.rev }));
    const p = await ok(x.post(`${F}/payments`, { assetId: a.id, date: '2026-02-24', amount: '900', treasuryId: x.bank, method: 'شيك', reference: String(++no) }, maker));
    await ok(x.post(`${F}/payments/${p.id}/approve`, { rev: p.rev }));
    await ok(notice('cleared', '2026-02-28', 'asset-payment', p.id));
    expect(await lines('2026-02-28')).toEqual([['assets', -900]]);
    await x.settled();
  });

  it('a notice without an entry is explained, not a difference', async () => {
    const id = (await ok(x.post(SP, { supplierId: 'sp1', date: '2026-03-02', direction: 'pay', amount: '70', general: true, advance: true, ...cheque() }))).id;
    await ok(notice('bounced', '2026-03-05', 'supplier-payment', id));
    await dropEntry(x.t, 'cheque-settlement', (await x.t.ds.query(`SELECT id FROM cheque_settlements WHERE source_id = $1`, [id]))[0].id);
    const row = (await x.get(`${G}/posting/reconciliation?asOf=${x.today()}`)).body.suppliers.rows.find((r: J) => r.partyId === 'sp1');
    expect([row.unposted, row.unexplained]).toEqual(['70.00', '0.00']);
  });
});
