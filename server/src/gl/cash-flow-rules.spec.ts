import { Money } from '../common/money';
import { allocateCash, cashLineOf } from './cash-flow-rules';

const entry = (code: string, net: string, cash = false, partyType?: string) => ({ accountId: code, code, net: Money.of(net), cash, partyType });
const flat = (list: ReturnType<typeof allocateCash>) => list.map((x) => [x.accountId, x.line, x.amount.toFixed(2)]);

describe('cash flow rules', () => {
  it('each counter account goes to one line: the longest prefix wins, and cheques follow their party', () => {
    expect(['1221', '4111', '2211', '5111', '5141', '2212', '5121', '6111', '6121', '6411', '2231', '1112', '3111', '2111', '5151', '2247', '4214', '5131'].map((c) => [c, cashLineOf(c)])).toEqual([
      ['1221', 'clients'], ['4111', 'clients'], ['2211', 'suppliers'], ['5111', 'suppliers'], ['5141', 'subcontractors'], ['2212', 'subcontractors'], ['5121', 'people'], ['6111', 'people'], ['6121', 'admin'],
      ['6411', 'loans'], ['2231', 'taxes'], ['1112', 'assets'], ['3111', 'capital'], ['2111', 'loans'], ['5151', 'projectCosts'], ['2247', 'other'], ['4214', 'otherIncome'], ['5131', 'equipment']]);
    expect([cashLineOf('2214'), cashLineOf('2214', 'subcontractor'), cashLineOf('1214', 'customer'), cashLineOf('2211', 'customer')]).toEqual(['suppliers', 'subcontractors', 'clients', 'suppliers']);
    // شيك سدّد التزام معروف: بيروح لسطر الالتزام نفسه (شراء أصل، أو مصروف آجل) مش لنوع الطرف
    expect([cashLineOf('2214', 'supplier', '2216'), cashLineOf('2214', null, '2242'), cashLineOf('1213', null, '2216')]).toEqual(['assets', 'admin', cashLineOf('1213')]);
  });

  it('an expense paid partly in cash counts only the cash part, split by size with no rounding loss', () => {
    // تكلفة 1000: 600 نقدي و400 على المورد
    expect(flat(allocateCash([entry('5151', '1000'), entry('1211', '-600', true), entry('2211', '-400')]))).toEqual([['5151', 'projectCosts', '-600.00']]);
    const parts = allocateCash([entry('5151', '1'), entry('6121', '1'), entry('6122', '1'), entry('1211', '-1', true), entry('2211', '-2')]);
    expect(parts.map((x) => x.amount.toFixed())).toEqual(['-0.333333', '-0.333333', '-0.333334']);
  });

  it('a transfer between treasuries is not a flow; a receipt is positive and its reversal negative', () => {
    expect(allocateCash([entry('1213', '500', true), entry('1211', '-500', true)])).toEqual([]);
    expect(flat(allocateCash([entry('1211', '700', true), entry('1221', '-700')]))).toEqual([['1221', 'clients', '700.00']]);
    expect(flat(allocateCash([entry('1211', '-700', true), entry('1221', '700')]))).toEqual([['1221', 'clients', '-700.00']]);
  });
});
