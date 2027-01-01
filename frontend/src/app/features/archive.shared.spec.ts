import { expiryOf } from './archive.shared';

describe('archive expiry', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('counts the days left from the day in Cairo, like the server, whatever the time zone of the computer is', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-01T22:30:00Z')); // الساعة 12:30 بعد نص ليل 2 يناير في القاهرة
    expect(expiryOf('2027-01-12', { archiveSoonDays: 30, archiveLaterDays: 60 })).toEqual({ days: 10, state: 'soon' });
    expect(expiryOf('2027-01-01', null)).toEqual({ days: -1, state: 'expired' });
    vi.setSystemTime(new Date('2027-01-01T21:30:00Z')); // قبل نص الليل بنص ساعة
    expect(expiryOf('2027-01-12', null)).toEqual({ days: 11, state: null });
    expect(expiryOf(null, null)).toBeNull();
  });
});
