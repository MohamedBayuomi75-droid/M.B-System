import { APPROVAL_PATHS, rangeGaps } from './approval-paths';
import { SOD_MANDATORY_TYPES } from './approvals.service';

describe('approval paths', () => {
  it('lists the eight paths, and every mandatory separation type is one of them', () => {
    expect(APPROVAL_PATHS).toHaveLength(8);
    expect([...SOD_MANDATORY_TYPES].filter((t) => !APPROVAL_PATHS.some((p) => p.code === t))).toEqual([]);
  });
  it('finds the amounts that no path covers', () => {
    expect(rangeGaps([{ from: null, to: null }])).toEqual([]);
    expect(rangeGaps([{ from: null, to: '1000.000000' }, { from: '1000.000001', to: null }])).toEqual([]);
    expect(rangeGaps([{ from: '2000.000000', to: null }, { from: null, to: '1000.000000' }])).toEqual([{ from: '1000.000001', to: '1999.999999' }]);
    expect(rangeGaps([{ from: null, to: '50.000000' }])).toEqual([{ from: '50.000001', to: null }]);
    expect(rangeGaps([])).toEqual([{ from: '0.000000', to: null }]);
  });
});
