import { LEGACY_NAV } from './legacy-nav';
import { HUB_MOVED_KEYS } from './hubs';
import { NAV_SECTIONS, WEB_ONLY_PAGES } from './nav-sections';

describe('web section order', () => {
  const keys = (id: string) => NAV_SECTIONS.find((s) => s.id === id)!.pages.map(([k]) => k);
  it('keeps every page exactly once', () => {
    const all = (xs: typeof LEGACY_NAV) => xs.flatMap((s) => s.pages.map(([k]) => k)).sort();
    // الصفحات اللي اتنقلت جوه صفحة رئيسية (hub) مش بتظهر في القايمة الجانبية بس لسه ليها مكان
    expect([...all(NAV_SECTIONS), ...HUB_MOVED_KEYS].sort()).toEqual([...all(LEGACY_NAV), ...WEB_ONLY_PAGES.map(([k]) => k)].sort());
  });
  it('gathers invoices in one section and keeps subcontractors with suppliers', () => {
    expect(keys('invoices')).toEqual(['ledger.invoices', 'ledger.returns', 'ledger.quarterly', 'subcontractors.certificates']);
    expect(keys('suppliers')).toEqual(['ledger.suppliers', 'subcontractors.home']);
    // الدفعات والتقارير والأرشيف والاقتراحات في أماكنها الأصلية
    expect(HUB_MOVED_KEYS).toContain('ledger.payments');
    expect(keys('reports')).toContain('ledger.reports');
    expect(keys('archive')).toContain('ledger.archive');
    expect(keys('settings')).toContain('ledger.categories');
    expect(keys('suppliers')).not.toContain('ledger.invoices');
    expect(keys('clients')).toContain('clients.invoices'); // مستخلصات العملاء مكانها
    expect(NAV_SECTIONS.find((s) => s.id === 'suppliers')!.label).toBe('الموردين ومقاولي الباطن');
  });
  it('merges accounting and accounts in one section, with financial reports under reports', () => {
    expect(NAV_SECTIONS.some((s) => s.id === 'gl')).toBe(false);
    expect(NAV_SECTIONS.find((s) => s.id === 'accounts')!.label).toBe('المحاسبة والحسابات');
    expect(keys('accounts')).toEqual(['expenses', 'costs', 'hub.revenue', 'hub.payments', 'gl.treasury', 'hub.ledger']);
    expect(keys('accounts')).not.toContain('gl.reports');
    expect(keys('accounts')).not.toContain('gl.activation');
    expect(keys('settings')).not.toContain('gl.activation'); // اندمجت مع «الترحيل من المستندات»
    expect(keys('reports')).toEqual(expect.arrayContaining(['gl.reports', 'gl.statements', 'reports.statements', 'costs.all']));
  });
  it('splits equipment from HR and projects from clients, safety before accounts', () => {
    expect(keys('hr')).not.toContain('equipment');
    expect(keys('equipment')).toEqual(['equipment', 'transfers']);
    expect(keys('clients')).not.toContain('projects');
    expect(keys('projects')).toEqual(['projects']);
    const ids = NAV_SECTIONS.map((s) => s.id);
    expect(ids.indexOf('safety')).toBe(ids.indexOf('accounts') - 1);
    expect(NAV_SECTIONS.find((s) => s.id === 'tasks')!.label).toBe('الاعتمادات والمهام');
  });
});
