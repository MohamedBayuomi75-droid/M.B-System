import { describe, expect, it } from 'vitest';
import { shownSlice, sliceLabel } from './tax-slice.component';

const S = (code: string, pct: string, name = code) => ({ code, name, pct });
describe('tax slices', () => {
  it('labels show the rate once, 0% included', () => {
    expect(sliceLabel(S('a', '0.000000', 'معفي'))).toBe('معفي (0%)');
    expect(sliceLabel(S('b', '3.000000', 'خدمات 3%'))).toBe('خدمات 3%');
    expect(sliceLabel(S('c', '3.000000', 'خصم 13%'))).toBe('خصم 13% (3%)');
  });
  it('keeps the picked slice while the typed rate matches, otherwise falls back to the only match or manual', () => {
    const o = [S('x', '0.000000'), S('y', '0.000000'), S('z', '5.000000')];
    expect(shownSlice(o, 'y', '0')).toBe('y');
    expect(shownSlice(o, '', '0')).toBe('');
    expect(shownSlice(o, 'y', '5')).toBe('z');
    expect(shownSlice(o, 'z', '')).toBe('');
    expect(shownSlice(o, 'z', null)).toBe('z');
  });
});
