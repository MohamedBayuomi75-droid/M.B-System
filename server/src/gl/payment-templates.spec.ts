import { Money } from '../common/money';
import { Built, PostCtx, templateOf } from './posting-templates';

/** الدفعة 4: تقسيط السلفة، والشيك لكل الأطراف، وعمولة التحويل، وفرق التحصيل. بيانات صناعية بس */
const ctx = { ccByProjectName: () => null, ccByProjectId: (id: string) => (id === 'p1' ? 'CC-1' : null), adminCc: 'ADM', equipmentCc: 'EQ', treasuryAccount: (id: string | null | undefined) => (id === 'gone' ? null : `TR-${id ?? 'main'}`) } as unknown as PostCtx;
const built = (docType: string, d: Record<string, unknown>): Built => {
  const r = templateOf(docType)!.build({ date: '2027-02-10', ...d }, ctx);
  if ('skip' in r) throw new Error(`skipped: ${r.skip}`);
  return r;
};
/** [الحساب، مدين، دائن، مركز التكلفة، الطرف] */
const lines = (docType: string, d: Record<string, unknown>) => built(docType, d).lines.map((l) => [l.key ?? l.accountId, l.debit?.toFixed(2) ?? '', l.credit?.toFixed(2) ?? '', l.cc ?? '', l.party ? `${l.party.type}:${l.party.id}` : '']);
const balanced = (docType: string, d: Record<string, unknown>) => { const r = built(docType, d); const sum = (f: 'debit' | 'credit') => Money.sum(r.lines.map((l) => (l[f] ?? Money.zero()).toFixed())).toFixed(); expect(sum('debit')).toBe(sum('credit')); };

describe('paying a person: advance instalment, cheque, bank fee', () => {
  const pay = (x: Record<string, unknown>) => ({ type: 'pay', personType: 'worker', personId: 'w1', treasuryId: 'cash', payCategory: 'مستحقات', ...x });

  it('closes only the deducted part of the advance, and the treasury pays the net', () => {
    expect(lines('worker-payment', pay({ amount: 4500, advanceDeduction: 500 }))).toEqual([
      ['payroll.workers_payable', '5000.00', '', '', 'worker:w1'], ['advances.workers', '', '500.00', '', 'worker:w1'], ['TR-cash', '', '4500.00', '', '']]);
    expect(lines('worker-payment', pay({ personType: 'employee', personId: 'e1', amount: 100, advanceDeduction: 25 })).map((l) => l[0])).toEqual(['payroll.employees_payable', 'advances.employees', 'TR-cash']);
  });
  it('settles an advance against the dues with no cash at all', () => {
    expect(lines('worker-payment', pay({ amount: 0, advanceDeduction: 300, treasuryId: undefined }))).toEqual([['payroll.workers_payable', '300.00', '', '', 'worker:w1'], ['advances.workers', '', '300.00', '', 'worker:w1']]);
    expect(templateOf('worker-payment')!.build(pay({ amount: 0, date: '2027-02-10' }), ctx)).toHaveProperty('skip');
  });
  it('gives a new advance on the advances account and never deducts from it', () => {
    expect(lines('worker-payment', pay({ amount: 700, isAdvance: true, advanceDeduction: 100 }))).toEqual([['advances.workers', '700.00', '', '', 'worker:w1'], ['TR-cash', '', '700.00', '', '']]);
  });
  it.each([['worker', 'payroll.workers_payable'], ['driver', 'payroll.workers_payable'], ['supervisor', 'payroll.workers_payable'], ['employee', 'payroll.employees_payable'], ['equipment', 'payroll.equipment_payable']])('a cheque to a %s waits on the cheques account', (personType, key) => {
    expect(lines('worker-payment', pay({ personType, personId: 'x', amount: 900, method: 'شيك', treasuryId: 'bank' }))).toEqual([[key, '900.00', '', '', `${personType}:x`], ['cheques.payable', '', '900.00', '', `${personType}:x`]]);
  });
  it('books the bank fee as its own two lines, on admin', () => {
    expect(lines('worker-payment', pay({ amount: 1000, treasuryId: 'bank', method: 'تحويل بنكي', bankFee: '12.5' }))).toEqual([
      ['payroll.workers_payable', '1000.00', '', '', 'worker:w1'], ['TR-bank', '', '1000.00', '', ''], ['expense.bank_charges', '12.50', '', 'ADM', ''], ['TR-bank', '', '12.50', '', '']]);
    balanced('worker-payment', pay({ amount: 1000, advanceDeduction: 40, treasuryId: 'bank', bankFee: '12.5' }));
  });
});

describe('money that comes back', () => {
  const back = (x: Record<string, unknown>) => ({ type: 'refund', personId: 'x', treasuryId: 'cash', amount: 300, ...x });
  it.each([['worker', 'advances.workers', 'payroll.workers_payable'], ['driver', 'advances.workers', 'payroll.workers_payable'], ['supervisor', 'advances.workers', 'payroll.workers_payable'], ['employee', 'advances.employees', 'payroll.employees_payable'], ['equipment', '', 'payroll.equipment_payable']])('from a %s: closes the advance, or what was paid over the dues', (personType, advance, dues) => {
    if (advance) expect(lines('worker-refund', back({ personType, isAdvance: true }))).toEqual([['TR-cash', '300.00', '', '', ''], [advance, '', '300.00', '', `${personType}:x`]]);
    expect(lines('worker-refund', back({ personType }))).toEqual([['TR-cash', '300.00', '', '', ''], [dues, '', '300.00', '', `${personType}:x`]]);
  });
  it('a payment is never read as a refund, nor a refund as a payment', () => {
    const build = (docType: string, type: string) => templateOf(docType)!.build({ ...back({ personType: 'worker' }), date: '2027-02-10', type }, ctx);
    expect([build('worker-payment', 'refund'), build('worker-refund', 'pay')]).toEqual([{ skip: expect.any(String) }, { skip: expect.any(String) }]);
  });
  it('from a subcontractor, and its reversal', () => {
    const d = { id: 'x', code: 'SCP-1', kind: 'refund', party: 'مقاول', partyId: 'c1', amount: '200', treasuryId: 'bank' };
    expect(lines('subcontractor-payment', d)).toEqual([['ap.subcontractors', '', '200.00', '', 'subcontractor:c1'], ['TR-bank', '200.00', '', '', '']]);
    expect(lines('subcontractor-payment-reversal', d)).toEqual([['ap.subcontractors', '200.00', '', '', 'subcontractor:c1'], ['TR-bank', '', '200.00', '', '']]);
  });
});

describe('the same cheque and fee rules on every other payment', () => {
  it('supplier', () => {
    const d = { direction: 'pay', supplierId: 's1', internalNo: 'P-1', amount: 200, treasuryId: 'bank' };
    expect(lines('supplier-payment', { ...d, method: 'تحويل بنكي', bankFee: 3 })).toEqual([['ap.control', '200.00', '', '', 'supplier:s1'], ['TR-bank', '', '200.00', '', ''], ['expense.bank_charges', '3.00', '', 'ADM', ''], ['TR-bank', '', '3.00', '', '']]);
    expect(lines('supplier-payment', { ...d, method: 'شيك' })).toEqual([['ap.control', '200.00', '', '', 'supplier:s1'], ['cheques.payable', '', '200.00', '', 'supplier:s1']]);
  });
  it('subcontractor, and its reversal takes the fee back too', () => {
    const d = { id: 'x', code: 'SCP-1', party: 'مقاول', partyId: 'c1', amount: '200', treasuryId: 'bank', method: 'تحويل بنكي', bankFee: '3', origVersion: 4 };
    expect(lines('subcontractor-payment', d)).toEqual([['ap.subcontractors', '200.00', '', '', 'subcontractor:c1'], ['TR-bank', '', '200.00', '', ''], ['expense.bank_charges', '3.00', '', 'ADM', ''], ['TR-bank', '', '3.00', '', '']]);
    expect(lines('subcontractor-payment-reversal', d)).toEqual([['ap.subcontractors', '', '200.00', '', 'subcontractor:c1'], ['TR-bank', '200.00', '', '', ''], ['expense.bank_charges', '', '3.00', 'ADM', ''], ['TR-bank', '3.00', '', '', '']]);
  });
  it('asset supplier (2216)', () => {
    const d = { code: 'AP-1', supplierId: 's1', supplierName: 'مورد', amount: '900', treasuryId: 'bank' };
    expect(lines('asset-payment', { ...d, method: 'شيك' })).toEqual([['ap.assets', '900.00', '', '', 'supplier:s1'], ['cheques.payable', '', '900.00', '', 'supplier:s1']]);
    expect(lines('asset-payment', { ...d, method: 'تحويل بنكي', bankFee: '5' })).toEqual([['ap.assets', '900.00', '', '', 'supplier:s1'], ['TR-bank', '', '900.00', '', ''], ['expense.bank_charges', '5.00', '', 'ADM', ''], ['TR-bank', '', '5.00', '', '']]);
    expect(lines('asset-payment', d)).toHaveLength(2);
  });
  it('credit expense', () => {
    const d = { liabilityAccountId: 'LIAB', description: 'إيجار', amount: '400', payMethod: 'bank', payAccountId: 'ACC-BANK' };
    expect(lines('expense-payment', { ...d, method: 'شيك' })).toEqual([['LIAB', '400.00', '', '', ''], ['cheques.payable', '', '400.00', '', '']]);
    expect(lines('expense-payment', { ...d, method: 'تحويل بنكي', bankFee: '4' })).toEqual([['LIAB', '400.00', '', '', ''], ['ACC-BANK', '', '400.00', '', ''], ['expense.bank_charges', '4.00', '', 'ADM', ''], ['ACC-BANK', '', '4.00', '', '']]);
  });
});

describe('outgoing cheque notice for every party', () => {
  const notice = (x: Record<string, unknown>) => ({ direction: 'out', code: 'CHQ-1', sourceCode: 'x', amount: '900', treasuryId: 'bank', partyName: 'طرف', ...x });
  it.each([
    ['worker-payment', { partyType: 'worker', partyId: 'w1' }, 'payroll.workers_payable', 'worker:w1'],
    ['worker-payment', { partyType: 'driver', partyId: 'd1' }, 'payroll.workers_payable', 'driver:d1'],
    ['worker-payment', { partyType: 'employee', partyId: 'e1' }, 'payroll.employees_payable', 'employee:e1'],
    ['worker-payment', { partyType: 'equipment', partyId: 'q1' }, 'payroll.equipment_payable', 'equipment:q1'],
    ['worker-payment', { partyType: 'worker', partyId: 'w1', isAdvance: true }, 'advances.workers', 'worker:w1'],
    ['worker-payment', { partyType: 'employee', partyId: 'e1', isAdvance: true }, 'advances.employees', 'employee:e1'],
    ['asset-payment', { partyType: 'supplier', partyId: 's1' }, 'ap.assets', 'supplier:s1'],
    ['supplier-payment', { partyType: 'supplier', partyId: 's1' }, 'ap.control', 'supplier:s1'],
    ['subcontractor-payment', { partyType: 'subcontractor', partyId: 'c1', payKind: 'retention' }, 'ap.retention', 'subcontractor:c1'],
  ])('%s %j', (sourceType, x, key, party) => {
    expect(lines('cheque-settlement', notice({ sourceType, ...x, outcome: 'bounced' }))).toEqual([['cheques.payable', '900.00', '', '', party], [key, '', '900.00', '', party]]);
    expect(lines('cheque-settlement', notice({ sourceType, ...x, outcome: 'cleared' }))).toEqual([['cheques.payable', '900.00', '', '', party], ['TR-bank', '', '900.00', '', '']]);
  });
  it('a credit expense goes back on the liability account chosen on the expense', () => {
    expect(lines('cheque-settlement', notice({ sourceType: 'expense-payment', outcome: 'bounced', liabilityAccountId: 'LIAB' }))).toEqual([['cheques.payable', '900.00', '', '', ''], ['LIAB', '', '900.00', '', '']]);
    expect(templateOf('cheque-settlement')!.build({ date: '2027-02-10', ...notice({ sourceType: 'expense-payment', outcome: 'bounced' }) }, ctx)).toHaveProperty('skip');
  });
});

describe('closing the collection difference', () => {
  const col = (x: Record<string, unknown>) => ({ id: 'c', code: 'COL-1', customerId: 'k1', status: 'مسجّل', method: 'تحويل بنكي', treasuryId: 'bank', amount: '980', projectId: 'p1', ...x });
  it.each([['stamps', 'cost.certificate_stamps', 'CC-1'], ['bank', 'expense.bank_charges', 'ADM'], ['discount', 'expense.discount_allowed', 'ADM'], ['withholding', 'tax.wht_receivable', '']])('%s', (difference, key, cc) => {
    expect(lines('client-collection', col({ differenceKind: difference, difference: '20' }))).toEqual([['TR-bank', '980.00', '', '', ''], [key, '20.00', '', cc, ''], ['ar.control', '', '1000.00', '', 'customer:k1']]);
    expect(lines('client-collection-reversal', col({ differenceKind: difference, difference: '20', status: 'ملغي' }))).toEqual([['TR-bank', '', '980.00', '', ''], [key, '', '20.00', cc, ''], ['ar.control', '1000.00', '', '', 'customer:k1']]);
  });
  it('without a difference the entry is what it always was, and an unknown kind is never guessed', () => {
    expect(lines('client-collection', col({}))).toEqual([['TR-bank', '980.00', '', '', ''], ['ar.control', '', '980.00', '', 'customer:k1']]);
    expect(templateOf('client-collection')!.build({ date: '2027-02-10', ...col({ differenceKind: 'other', difference: '20' }) }, ctx)).toHaveProperty('skip');
  });
});

describe('the monthly accrual leaves the advance open for the payment to deduct', () => {
  const d = (advances: string) => ({ kind: 'worker', personId: 'w1', name: 'عامل', month: '2027-01', net: Money.of('1500').minus(advances), base: Money.of('1500'), extras: Money.zero(), deductions: Money.of(advances), advances: Money.of(advances), byProject: new Map([['', Money.of('1500')]]), costsByProject: new Map() });
  it.each(['100', '2000'])('advance %s', (a) => {
    expect(lines('labor-accrual', d(a))).toEqual([['cost.labor', '1500.00', '', 'ADM', ''], ['payroll.workers_payable', '', '1500.00', '', 'worker:w1']]);
  });
});

it('every changed entry is a new version, so it is approved again before anything posts', () => {
  expect(['labor-accrual', 'worker-payment', 'supplier-payment', 'subcontractor-payment', 'subcontractor-payment-reversal', 'cheque-settlement', 'asset-payment', 'expense-payment', 'client-collection', 'client-collection-reversal'].map((t) => [t, templateOf(t)!.version]))
    .toEqual([['labor-accrual', 4], ['worker-payment', 3], ['supplier-payment', 4], ['subcontractor-payment', 5], ['subcontractor-payment-reversal', 5], ['cheque-settlement', 3], ['asset-payment', 2], ['expense-payment', 2], ['client-collection', 3], ['client-collection-reversal', 3]]);
});
