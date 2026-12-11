import { describe, expect, it } from 'vitest';
import { printDocHtml } from './print-doc';

describe('printDocHtml', () => {
  it('escapes all values (no raw HTML from data)', () => {
    const h = printDocHtml({ title: '<b>x</b>', fields: [['اسم', '<img src=x onerror=alert(1)>'], ['فاضي', '']], signatures: ['المدير'] });
    expect(h).not.toContain('<img'); expect(h).not.toContain('<b>x');
    expect(h).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(h).toContain('<td>—</td>');
    expect(h).toContain('المدير');
  });
});
