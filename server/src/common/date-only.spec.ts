import { dateOnly } from './date-only';

describe('dateOnly', () => {
  it('keeps the calendar day of a local-midnight Date regardless of timezone', () => {
    expect(dateOnly(new Date(2026, 2, 1))).toBe('2026-03-01'); // 1 مارس بالتوقيت المحلي (pg بيرجّع date كده)
    expect(dateOnly(new Date(2026, 11, 31))).toBe('2026-12-31');
  });
  it('passes strings and nulls through', () => {
    expect(dateOnly('2026-03-01T00:00:00.000Z')).toBe('2026-03-01');
    expect(dateOnly(null)).toBeNull();
    expect(dateOnly(undefined)).toBeNull();
  });
});
