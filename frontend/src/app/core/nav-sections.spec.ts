import { LEGACY_NAV } from './legacy-nav';
import { HUB_MOVED_KEYS, hubOfPage } from './hubs';
import { NAV_SECTIONS, WEB_ONLY_PAGES } from './nav-sections';

describe('web section order', () => {
  const keys = (id: string) => NAV_SECTIONS.find((s) => s.id === id)!.pages.map(([k]) => k);
  it('keeps every page exactly once', () => {
    const all = (xs: typeof LEGACY_NAV) => xs.flatMap((s) => s.pages.map(([k]) => k)).sort();
    // الصفحات اللي اتنقلت جوه صفحة رئيسية (hub) مش بتظهر في القايمة الجانبية بس لسه ليها مكان
    expect([...all(NAV_SECTIONS), ...HUB_MOVED_KEYS].sort()).toEqual([...all(LEGACY_NAV), ...WEB_ONLY_PAGES.map(([k]) => k)].sort());
  });
  it('puts suppliers, invoices and warehouses in one section, and subcontractors in their own', () => {
    expect(keys('warehouses')).toEqual(['ledger.suppliers', 'ledger.invoices', 'warehouses.home', 'ledger.returns', 'ledger.quarterly', 'ledger.categories']);
    expect(keys('reports')).toContain('warehouses.reports'); // التقارير في قسم التقارير بس
    expect(keys('subcontractors')).toEqual(['subcontractors.home', 'subcontractors.certificates']);
    expect(NAV_SECTIONS.some((s) => s.id === 'invoices' || s.id === 'suppliers')).toBe(false);
    // الدفعات والتقارير والأرشيف والاقتراحات في أماكنها الأصلية
    expect(['ledger.payments', 'workerDues', 'clients.collections'].map(hubOfPage)).toEqual(['gl.openItems', 'gl.openItems', 'gl.openItems']); // التلات صفحات القديمة بقت جوه «الذمم والمدفوعات»
    expect(keys('reports')).toContain('ledger.reports');
    expect(keys('archive')).toEqual(['company.docs', 'archive.projects', 'archive.supply', 'archive.equipment', 'archive.subcontractors', 'archive.safety', 'clients.archive', 'archive', 'accounts.archive']);
    expect(HUB_MOVED_KEYS).toEqual(expect.arrayContaining(['ledger.archive', 'warehouses.archive'])); // جوه «أرشيف المخازن والموردين»
    expect(keys('clients')).toContain('clients.invoices'); // مستخلصات العملاء مكانها
    expect(NAV_SECTIONS.find((s) => s.id === 'warehouses')!.label).toBe('المخازن والموردون');
  });
  it('merges accounting and accounts in one section, with financial reports under reports', () => {
    expect(NAV_SECTIONS.some((s) => s.id === 'gl')).toBe(false);
    expect(NAV_SECTIONS.find((s) => s.id === 'accounts')!.label).toBe('المحاسبة والحسابات');
    expect(keys('accounts')).toEqual(['expenses', 'costs', 'hub.revenue', 'gl.openItems', 'gl.treasury', 'hub.assets', 'gl.journals', 'gl.accounts', 'gl.costCenters', 'gl.periods', 'gl.opening', 'gl.reconciliation', 'gl.posting']);
    expect(keys('accounts')).not.toContain('gl.reports');
    expect(keys('accounts')).not.toContain('gl.activation');
    expect(WEB_ONLY_PAGES.map(([k]) => k)).not.toContain('gl.activation'); // الدفتر مفعّل دايماً: مفيش بوابة تفعيل في القايمة
    expect(keys('settings')).toEqual(['backup', 'users']); // ومعاهم «الضوابط والنظام» (EXTRA_PAGES)
    expect(HUB_MOVED_KEYS).not.toContain('gl.posting');
    expect(keys('reports').slice(0, 2)).toEqual(['gl.statements', 'gl.reports']); // القوائم المالية أول حاجة في التقارير (والمركز المالي جواها)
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
