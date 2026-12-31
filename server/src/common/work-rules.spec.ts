import { historyOf, withChange, workDaysAt } from './work-rules';

describe('work rules with an effective date', () => {
  it('without history the stored value (or 26) is used for every day', () => {
    expect(workDaysAt({}, '2026-05-01')).toBe(26);
    expect(workDaysAt({ workDaysPerMonth: 30 }, '2020-01-01')).toBe(30);
    expect(workDaysAt(null, undefined)).toBe(26);
  });
  it('a change starts on its own day and never before it', () => {
    const s = { workDaysPerMonth: 26, workDaysPerMonthHistory: [{ from: '2027-05-01', value: 25 }, { from: '2027-02-01', value: 30 }] };
    expect(workDaysAt(s, '2027-01-31')).toBe(26);
    expect(workDaysAt(s, '2027-02-01')).toBe(30);
    expect(workDaysAt(s, '2027-04-30')).toBe(30);
    expect(workDaysAt(s, '2027-05-01')).toBe(25);
  });
  it('the same day replaces the earlier entry, and broken rows are ignored', () => {
    const s = { workDaysPerMonthHistory: [{ from: 'bad', value: 1 }, { from: '2027-02-01', value: 30 }] };
    expect(historyOf(s, 'workDaysPerMonth')).toHaveLength(1);
    expect(withChange(s, 'workDaysPerMonth', '2027-02-01', 28)).toEqual([{ from: '2027-02-01', value: 28 }]);
  });
});
