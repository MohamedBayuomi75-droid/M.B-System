import { cash, checkPay, deductOf, divide, exact, feeOf, gapOf, mostDeduct, netOf, payExtra, rounded, spread, typed } from './pay-check';

/** أرقام نافذة الدفع قبل الحفظ: بأعداد صحيحة من غير كسور عائمة، والسيرفر هو الحكم */
describe('pay window numbers', () => {
  it('reads the amount as people type it, and refuses what cannot be paid', () => {
    expect([typed('7000'), typed('٧٠٠٠٫٥'), typed(' 1,200.50 ')].map((n) => exact(n!))).toEqual(['7000.00', '7000.50', '1200.50']);
    expect([typed(''), typed('abc'), typed('-5'), typed('1.234'), typed('1.2.3')]).toEqual([null, null, null, null, null]);
  });
  it('keeps every digit of a document balance, so it can be settled in full', () => {
    expect(exact(typed('1172.8415', 6)!)).toBe('1172.8415');
    expect(typed('1.1234567', 6)).toBeNull();
  });
  it('shows money the way the rest of the program does', () => {
    expect(cash(typed('1234567.5')!)).toBe('1,234,567.50');
    expect(cash(-typed('20')!)).toBe('\u2066-20.00\u2069');
  });
  it('treats less than half a piaster as nothing left', () => {
    expect([rounded('0.003333'), rounded('-0.004'), rounded('0.005'), rounded('333.336667')].map(exact)).toEqual(['0.00', '0.00', '0.01', '333.34']);
  });
  it('sums the batch exactly and splits what is above each balance', () => {
    const r = checkPay([{ key: 'a', payable: '0.1', text: '0.1' }, { key: 'b', payable: '0.2', text: '0.20' }, { key: 'c', payable: '6500', text: '7000' }], '20000');
    expect([exact(r.total), r.bad, [...r.over].map(([k, n]) => [k, exact(n)]), exact(r.after!), r.short]).toEqual(['7000.30', [], [['c', '500.00']], '12999.70', null]);
  });
  it('knows when the treasury is not enough, and by how much', () => {
    const r = checkPay([{ key: 'a', payable: '100.1', text: '100.1' }], '100');
    expect([exact(r.after!), exact(r.short!)]).toEqual(['-0.10', '0.10']);
    expect(checkPay([{ key: 'a', payable: '5', text: '5' }], null).after).toBeNull();
  });
  it('points at a zero or an unreadable amount', () => {
    expect(checkPay([{ key: 'a', payable: '5', text: '0' }, { key: 'b', payable: '5', text: '' }, { key: 'c', payable: '5', text: '5' }], null).bad).toEqual(['a', 'b']);
  });
  it('takes only the chosen part of the advance, never more than the advance or the due', () => {
    const p = { gross: '5000', advance: '2000.5' }, small = { gross: '300', advance: '2000' };
    expect([mostDeduct(p), mostDeduct(small)].map(exact)).toEqual(['2000.50', '300.00']);
    expect([deductOf(p, '500'), deductOf(p, ''), deductOf(p, '0.00'), deductOf(p, '٢٠٠٠٫٥')].map((n) => exact(n!))).toEqual(['500.00', '0.00', '0.00', '2000.50']);
    expect([deductOf(p, '2000.51'), deductOf(small, '300.01'), deductOf(p, 'x'), deductOf(p, '-1')]).toEqual([null, null, null, null]);
    expect([netOf(p, '500'), netOf(p, ''), netOf(small, '300')].map(exact)).toEqual(['4500.00', '5000.00', '0.00']);
  });
  it('accepts a zero amount only when the advance covers the due', () => {
    const r = checkPay([{ key: 'a', payable: '0', text: '0.00', zero: true }, { key: 'b', payable: '100', text: '0.00' }, { key: 'c', payable: '100', text: '100' }], '100');
    expect([r.bad, exact(r.total), r.short]).toEqual([['b'], '100.00', null]);
  });
  it('counts the bank fee with the money that leaves the bank', () => {
    const r = checkPay([{ key: 'a', payable: '100', text: '100' }], '110', feeOf('15.25')!);
    expect([exact(r.total), exact(r.after!), exact(r.short!)]).toEqual(['100.00', '-5.25', '5.25']);
    expect([feeOf(''), feeOf('x')]).toEqual([0n, null]);
  });
  it('finds what a collection leaves open on the document', () => {
    expect([gapOf('1000.55', '900'), gapOf('1000', '1000'), gapOf('1000', '1200')].map((n) => exact(n!))).toEqual(['100.55', '0.00', '0.00']);
    expect([gapOf('1000', ''), gapOf('1000', '0'), gapOf('1000', 'x')]).toEqual([null, null, null]);
  });
  it('says what is special about a payment in the lists: a bounced cheque and the bank fee', () => {
    expect(payExtra({ bouncedOn: '2027-02-08', bankFee: '15.5' })).toBe('الشيك ارتدّ 8/2/2027 · عمولة 15.50');
    expect([payExtra({ chequeBounced: '2027-02-08' }), payExtra({ bankFee: '0.000000', bouncedOn: null }), payExtra({})]).toEqual(['الشيك ارتدّ 8/2/2027', '', '']);
  });
  it('divides one amount over people by what each is owed: exact to the piastre, and nobody gets more than their due', () => {
    const due = (...xs: string[]) => xs.map((x) => typed(x)!), by = (total: string, xs: bigint[]) => divide(typed(total)!, xs)?.map(exact) ?? null;
    expect(by('3000', due('1000', '2000', '3000'))).toEqual(['500.00', '1000.00', '1500.00']);
    // 100 على 3 متساويين: القرش اللي بيفضل بيروح للأول، والمجموع 100 بالظبط
    expect(by('100', due('50', '50', '50'))).toEqual(['33.34', '33.33', '33.33']);
    expect(by('6000', due('1000', '2000', '3000'))).toEqual(['1000.00', '2000.00', '3000.00']);
    expect(by('0.05', due('0.01', '1000'))).toEqual(['0.00', '0.05']);
    expect([by('6000.01', due('1000', '2000', '3000')), by('0', due('5')), by('5', [])]).toEqual([null, null, null]);
  });
  it('spreads a supplier payment over invoices', () => {
    const inv = (id: string, amount: string, checked = true) => ({ id, amount, checked, remaining: '1000' });
    expect(spread('1500', [inv('1', '1000'), inv('2', '500'), inv('3', '9', false)])).toEqual({ sum: 1500000000n, rest: 0n, bad: false });
    expect(exact(spread('2000', [inv('1', '1000')]).rest)).toBe('1000.00');
    expect(exact(spread('900', [inv('1', '1000')]).rest)).toBe('-100.00');
    expect([spread('900', [inv('1', 'x')]).bad, spread('900', [inv('1', '1000.01')]).bad]).toEqual([true, true]);
  });
});
