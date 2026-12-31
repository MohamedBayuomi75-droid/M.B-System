import { describe, expect, it } from 'vitest';
import { setIdentity } from './company-identity';
import { brandHeaderHtml, printDocHtml, reportDocHtml } from './print-doc';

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

describe('brandHeaderHtml', () => {
  it('shows logo, company name and the system name; escapes the name', () => {
    const h = brandHeaderHtml('شركة <b>النور</b>', 'http://x/api/v1/brand/logo', {});
    expect(h).toContain('src="http://x/api/v1/brand/logo"');
    expect(h).toContain('&lt;b&gt;النور&lt;/b&gt;');
    expect(h).not.toContain('<b>النور');
    expect(h).toContain('M.B System');
  });
  it('prints the filled company fields, signatures and footer, escaped, and leaves the empty ones out', () => {
    localStorage.setItem('mb.company', 'شركة النور');
    setIdentity({ companyNameEn: 'Al Nour <Co>', companyCommercialRegister: '12345', companyTaxId: ' ', companyChairman: 'سامي', companyPrintFooter: 'سطر أول' });
    try {
      for (const h of [printDocHtml({ title: 'نموذج', fields: [['أ', 'ب']] }), reportDocHtml({ title: 'كشف', sections: [] })]) {
        expect(h).toContain('Al Nour &lt;Co&gt;'); expect(h).toContain('سجل تجاري'); expect(h).toContain('12345');
        expect(h).toContain('رئيس مجلس الإدارة'); expect(h).toContain('سامي'); expect(h).toContain('سطر أول');
        for (const x of ['رقم ضريبي', 'مدير الشركة', 'هاتف', 'العنوان', 'إيميل']) expect(h).not.toContain(x);
        expect(h.indexOf('سطر أول')).toBeGreaterThan(h.indexOf('سامي'));
      }
      setIdentity({});
      const bare = printDocHtml({ title: 'نموذج', fields: [['أ', 'ب']] });
      expect(bare).not.toContain('class="co"'); expect(bare).not.toContain('co-foot">'); expect(bare).not.toContain('class="sigs');
    } finally { setIdentity({}); localStorage.removeItem('mb.company'); }
  });
  it('is empty without a company name, so the old print layout is unchanged', () => {
    expect(brandHeaderHtml('', 'x')).toBe('');
  });
  it('is placed at the top of both print templates when a company name is saved', () => {
    localStorage.setItem('mb.company', 'شركة النور');
    try {
      const d = printDocHtml({ title: 'نموذج', fields: [['أ', 'ب']] });
      const r = reportDocHtml({ title: 'كشف', sections: [] });
      for (const h of [d, r]) { expect(h).toContain('شركة النور'); expect(h.indexOf('class="brand"')).toBeLessThan(h.indexOf('<h1>')); }
    } finally { localStorage.removeItem('mb.company'); }
  });
});
