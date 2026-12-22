import { newStockItems } from './inventory-rules';

const items = [{ id: 'a', data: { code: 'ITM-0004', name: 'أسمنت' } }];
let n = 0;
const run = (d: Record<string, unknown>) => newStockItems(d, items, 'ITM-', () => `n${++n}`);

describe('newStockItems', () => {
  it('الكود الداخلي هو الهوية، ومن غير كود بالاسم، والمكرر في نفس الفاتورة مرة واحدة', () => {
    const out = run({ description: 'اسمنت\nرمل\nرمل\nحديد', internalCode: '\n\n\nST-1', unit: 'شكارة\nمتر\nمتر\nطن', quantity: '1\n2\n3\n4', unitPrice: '1\n2\n3\n4' });
    expect(out.map((x) => [x.code, x.internalCode, x.name, x.unit])).toEqual([['ITM-0005', '', 'رمل', 'متر'], ['ITM-0006', 'ST-1', 'حديد', 'طن']]);
  });
  it('من غير رصيد ولا تكلفة', () => {
    expect(run({ description: 'زلط' })[0]).toMatchObject({ unit: 'قطعة', avgCost: 0, lastCost: 0 });
  });
});
