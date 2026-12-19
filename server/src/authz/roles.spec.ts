import { effectivePermissions, hasPagePermission } from './effective-permissions';
import { PAGES, ROLE_KEYS, roleTemplates } from './roles';

describe('roles.ts templates', () => {
  const T = roleTemplates();

  it('every role covers every page with all 4 actions', () => {
    for (const r of ROLE_KEYS) for (const p of PAGES) expect(Object.keys(T[r].pages[p]).sort()).toEqual(['add', 'delete', 'edit', 'view']);
  });

  it('payroll records dailies (12.8 user decision): view/add/edit, never delete', () => {
    expect(T.payroll.pages['workerAttendance']).toEqual({ view: true, add: true, edit: true, delete: false });
    expect(T.payroll.pages['attendance'].view).toBe(false);
  });

  it('new web roles: warehouse / ledgerAccountant cannot delete or manage users', () => {
    expect(T.warehouse.pages['warehouses.home']).toEqual({ view: true, add: true, edit: true, delete: false });
    expect(T.warehouse.pages['payroll'].view).toBe(false);
    expect(T.ledgerAccountant.pages['ledger.invoices']).toEqual({ view: true, add: true, edit: true, delete: false });
    expect(T.ledgerAccountant.pages['employees'].view).toBe(false);
    for (const r of ['warehouse', 'ledgerAccountant'] as const) expect(T[r].manageUsers || T[r].deleteData).toBe(false);
  });

  it('projectManager: works on project ops, never payroll/employees/ledger/users, never deletes', () => {
    const pm = T.projectManager;
    expect(pm.pages.workerAttendance).toEqual({ view: true, add: true, edit: true, delete: false });
    expect(pm.pages.projects).toEqual({ view: true, add: false, edit: true, delete: false });
    for (const k of ['payroll', 'employees', 'attendance', 'reports', 'workerDues', 'users', 'backup', 'leaves', 'performance']) expect(pm.pages[k].view).toBe(false);
    for (const k of PAGES.filter((x) => x.startsWith('ledger.'))) expect(pm.pages[k].view).toBe(false);
    expect(Object.values(pm.pages).some((x) => x.delete)).toBe(false);
    expect(pm.manageUsers || pm.deleteData).toBe(false);
  });

  it('hr: no suppliers / clients / general accounting / project costs (user decision 2026-12-13)', () => {
    for (const k of PAGES.filter((x) => x === 'costs' || /^(ledger|clients|warehouses|safety|gl)\./.test(x))) expect(T.hr.pages[k].view).toBe(false);
    expect(T.hr.pages.workers.edit).toBe(true);
  });

  it('templates are fresh copies', () => {
    roleTemplates().admin.pages.dashboard.view = false;
    expect(roleTemplates().admin.pages.dashboard.view).toBe(true);
  });
});

describe('effectivePermissions', () => {
  const base = { canEditData: false, canDeleteData: false, canManageUsers: false };

  it('admin always gets everything regardless of flags/overrides', () => {
    const p = effectivePermissions({ role: 'admin', ...base }, [{ page: 'users', canView: false, canAdd: false, canEdit: false, canDelete: false }]);
    expect(p.manageUsers).toBe(true);
    expect(hasPagePermission(p, 'users', 'delete')).toBe(true);
  });

  it('per-user override beats the role template', () => {
    const p = effectivePermissions({ role: 'viewer', ...base }, [{ page: 'payroll', canView: true, canAdd: true, canEdit: false, canDelete: false }]);
    expect(hasPagePermission(p, 'payroll', 'add')).toBe(true);
    expect(hasPagePermission(p, 'employees', 'add')).toBe(false);
    expect(hasPagePermission(p, 'employees', 'view')).toBe(true);
  });

  it('unknown role → viewer; unknown page → denied (deny by default, D-013)', () => {
    const p = effectivePermissions({ role: 'hacker', ...base });
    expect(hasPagePermission(p, 'employees', 'view')).toBe(true);
    expect(hasPagePermission(p, 'employees', 'edit')).toBe(false);
    expect(hasPagePermission(p, 'not-a-page', 'view')).toBe(false);
  });

  it('custom role sees nothing without overrides', () => {
    const p = effectivePermissions({ role: 'custom', ...base });
    expect(PAGES.some((pg) => hasPagePermission(p, pg, 'view'))).toBe(false);
  });

  it('global flags come from the user columns', () => {
    expect(effectivePermissions({ role: 'hr', canEditData: true, canDeleteData: false, canManageUsers: false }).deleteData).toBe(false);
  });
  it('new GL page keys inherit from their parent page unless the user has an explicit override', () => {
    const subj = { role: 'viewer', canEditData: false, canDeleteData: false, canManageUsers: false };
    const ov = (page: string, canView: boolean) => ({ page, canView, canAdd: false, canEdit: false, canDelete: false });
    // تخصيص قديم على الأم: الجديدة بتورث منه
    const p1 = effectivePermissions(subj, [ov('gl.journals', true), ov('gl.reports', true), ov('gl.periods', true)]);
    for (const k of ['gl.posting', 'gl.opening', 'gl.statements', 'gl.reconciliation']) expect(hasPagePermission(p1, k, 'view')).toBe(true);
    // بوابة التفعيل مش بتتوارث من الفترات: لازم تخصيص صريح
    expect(hasPagePermission(p1, 'gl.activation', 'view')).toBe(false);
    // تخصيص صريح على الجديدة بيغلب الوراثة (تقييد)
    const p2 = effectivePermissions(subj, [ov('gl.journals', true), ov('gl.posting', false)]);
    expect(hasPagePermission(p2, 'gl.opening', 'view')).toBe(true);
    expect(hasPagePermission(p2, 'gl.posting', 'view')).toBe(false);
    // من غير أي صلاحية: ممنوع
    expect(hasPagePermission(effectivePermissions({ ...subj, role: 'hr' }), 'gl.statements', 'view')).toBe(false);
  });
});
