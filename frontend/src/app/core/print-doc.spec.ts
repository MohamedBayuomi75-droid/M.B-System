import { describe, expect, it } from 'vitest';
import { printDocHtml, reportDocHtml } from './print-doc';

describe('printDocHtml', () => {
  it('escapes all values (no raw HTML from data)', () => {
    const h = printDocHtml({ title: '<b>x</b>', fields: [['اسم', '<img src=x onerror=alert(1)>'], ['فاضي', '']], signatures: ['المدير'] });
    expect(h).not.toContain('<img'); expect(h).not.toContain('<b>x');
    expect(h).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(h).toContain('<td>—</td>');
    expect(h).toContain('المدير');
  });
});

describe('reportDocHtml', () => {
  it('prints sections as tables and escapes every cell', () => {
    const h = reportDocHtml({ title: 'كشف', subtitle: 'الفترة', sections: [{ title: 'العمال', head: ['الاسم'], rows: [['<img src=x>']], foot: ['1'] }, { title: 'فاضي', head: ['أ', 'ب'], rows: [] }] });
    expect(h).not.toContain('<img');
    expect(h).toContain('&lt;img src=x&gt;');
    expect(h).toContain('<th>الاسم</th>');
    expect(h).toContain('colspan="2"');
  });
});
