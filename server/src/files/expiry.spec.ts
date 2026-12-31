import { daysLeft, expiryState, expiryText, inExpiryFilter } from './expiry';

describe('document expiry', () => {
  const today = '2027-01-31';
  it('counts whole days, across months and leap years', () => {
    expect([daysLeft('2027-01-30', today), daysLeft(today, today), daysLeft('2027-03-02', today), daysLeft('2028-03-01', '2028-02-28')]).toEqual([-1, 0, 30, 2]);
  });
  it('the last valid day is not expired, and the limits are inclusive', () => {
    const at = (d: string | null) => expiryState(d, today);
    expect([at(null), at('2027-01-30'), at(today), at('2027-03-02'), at('2027-03-03'), at('2027-04-01'), at('2027-04-02')]).toEqual([null, 'expired', 'soon', 'soon', 'later', 'later', null]);
  });
  it('the periods come from the settings', () => {
    const p = { archiveSoonDays: 10, archiveLaterDays: 20 };
    expect(['2027-02-10', '2027-02-11', '2027-02-20', '2027-02-21'].map((d) => expiryState(d, today, p))).toEqual(['soon', 'later', 'later', null]);
  });
  it('says the days in plain Arabic', () => {
    expect([-11, -2, -1, 0, 1, 3, 30].map(expiryText)).toEqual(['انتهى من 11 يوم', 'انتهى من يومين', 'انتهى من يوم', 'ينتهي النهاردة', 'باقي يوم', 'باقي 3 أيام', 'باقي 30 يوم']);
  });
  it('within 60 days includes within 30, and expired stands alone', () => {
    expect((['expired', 'soon', 'later', null] as const).map((s) => [inExpiryFilter(s, 'expired'), inExpiryFilter(s, 'soon'), inExpiryFilter(s, 'later'), inExpiryFilter(s, 'all')]))
      .toEqual([[true, false, false, true], [false, true, true, true], [false, false, true, true], [false, false, false, false]]);
  });
});
