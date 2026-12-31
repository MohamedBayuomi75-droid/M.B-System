import { docSoonDays, THRESHOLD_DEFAULTS, thresholdsOf } from './alert-periods';

describe('alert periods', () => {
  it('falls back to the safe defaults for missing and out-of-range values', () => {
    expect(thresholdsOf({})).toEqual(THRESHOLD_DEFAULTS);
    expect(thresholdsOf(null)).toEqual(THRESHOLD_DEFAULTS);
    expect(thresholdsOf({ alertGuaranteeSoonDays: 0, alertChequeSoonDays: 'x', alertSoonDays: null }).guaranteeSoonDays).toBe(30);
    expect(docSoonDays({ alertSoonDays: 45 })).toBe(45);
  });
  it('the early archive notice is never shorter than the near one', () => {
    expect(thresholdsOf({ alertArchiveSoonDays: 90 })).toMatchObject({ archiveSoonDays: 90, archiveLaterDays: 90 });
  });
});
