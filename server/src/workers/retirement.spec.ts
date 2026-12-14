import { retirementDue } from './worker-rules';

describe('retirementDue (نقل من الديسكتوب: شريط سن المعاش)', () => {
  const today = '2026-12-13';
  const names = (list: Record<string, unknown>[], limit?: unknown) => retirementDue(list, today, limit).map((x) => x.name);
  it('counts people at the limit, from birth date or national id', () => {
    expect(names([
      { id: '1', name: 'بلغ', birthDate: '1966-12-13' },
      { id: '2', name: 'لسه', birthDate: '1966-12-14' },
      { id: '3', name: 'من الرقم القومي', nationalId: '26001010100000' },
      { id: '4', name: 'من غير تاريخ' },
    ])).toEqual(['بلغ', 'من الرقم القومي']);
  });
  it('skips resigned, retired and deferred; honours the configured age', () => {
    const b = '1950-01-01';
    expect(names([
      { id: '1', name: 'مستقيل', birthDate: b, status: 'resigned' },
      { id: '2', name: 'معاش', birthDate: b, status: 'retired' },
      { id: '3', name: 'مؤجل', birthDate: b, retireDeferredUntil: '2027-01-01' },
      { id: '4', name: 'انتهى تأجيله', birthDate: b, retireDeferredUntil: '2026-01-01' },
    ])).toEqual(['انتهى تأجيله']);
    expect(names([{ id: '1', name: 'x', birthDate: '1970-01-01' }], 55)).toEqual(['x']);
  });
});
