import { describe, expect, it } from 'vitest';
import { checkLogoFile, fitInSquare } from './logo-image';

describe('logo image helpers', () => {
  it('accepts PNG/JPG/WebP, refuses SVG and huge files', () => {
    expect(checkLogoFile({ type: 'image/png', size: 1000 })).toBeNull();
    expect(checkLogoFile({ type: 'image/jpeg', size: 1000 })).toBeNull();
    expect(checkLogoFile({ type: 'image/webp', size: 1000 })).toBeNull();
    expect(checkLogoFile({ type: 'image/svg+xml', size: 1000 })).toContain('SVG');
    expect(checkLogoFile({ type: 'image/png', size: 6_000_000 })).toContain('5');
  });
  it('fits a wide image into the square without stretching, centered', () => {
    expect(fitInSquare(943, 706)).toEqual({ x: 0, y: 32, w: 256, h: 192 });
  });
  it('never returns a zero-size box', () => {
    const r = fitInSquare(5000, 1);
    expect(r.w).toBe(256); expect(r.h).toBe(1);
  });
});
