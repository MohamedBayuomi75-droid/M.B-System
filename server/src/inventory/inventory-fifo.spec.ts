import { Money } from '../common/money';
import { fifoStock, issueCost, MoveRow, stockValue } from './inventory-rules';

const mv = (type: string, qty: string, unit_cost: string | null = null, location_id = 'A', to_location_id = ''): MoveRow =>
  ({ type, item_id: 'i', qty, unit_cost, location_id, to_location_id });
const cost = (rows: MoveRow[], qty: string, loc = 'A') => {
  const c = issueCost(fifoStock(rows), 'i', loc, qty, Money.of('0'));
  return [c.value.toFixed(), c.unitCost.toFixed()];
};

describe('FIFO stock costing', () => {
  const two = [mv('in', '1', '1'), mv('in', '10', '100')];
  it('takes the oldest first and spills into the next receipt', () => {
    expect(cost(two, '3')).toEqual(['201.000000', '67.000000']);
  });
  it('earlier issues have already used the oldest layer', () => {
    expect(cost([...two, mv('out', '3')], '1')).toEqual(['100.000000', '100.000000']);
  });
  it('keeps the exact value when the unit cost does not divide', () => {
    expect(cost([mv('in', '1', '1'), mv('in', '2', '2')], '3')).toEqual(['5.000000', '1.666667']);
  });
  it('a transfer carries the oldest cost to the other warehouse', () => {
    const rows = [...two, mv('transfer', '2', null, 'A', 'B')];
    expect(cost(rows, '2', 'B')).toEqual(['101.000000', '50.500000']);
    expect(cost(rows, '1', 'A')).toEqual(['100.000000', '100.000000']);
  });
  it('costless stock takes the last known cost; an older shortage is absorbed by the next receipt', () => {
    expect(cost([mv('in', '1', '7'), mv('adjust_in', '1'), mv('out', '1')], '1')).toEqual(['7.000000', '7.000000']);
    expect(cost([mv('out', '2'), mv('in', '5', '10')], '3')).toEqual(['30.000000', '10.000000']);
  });
  it('values what is left, per warehouse or in total', () => {
    const s = fifoStock([...two, mv('out', '3'), mv('transfer', '2', null, 'A', 'B')]);
    expect(stockValue(s, 'i', null)).toMatchObject({ qty: Money.of('8'), value: Money.of('800') });
    expect(stockValue(s, 'i', 'B').value.toFixed()).toBe('200.000000');
  });
});
