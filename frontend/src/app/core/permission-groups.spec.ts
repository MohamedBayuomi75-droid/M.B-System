import { pageLabel } from './page-labels';
import { permissionGroups } from './permission-groups';

describe('permission groups', () => {
  const keys = ['projects', 'employees', 'gl.posting', 'ledger.categories', 'ledger.payments', 'gl.assets', 'backup', 'something.new'];
  it('puts every page under one section, in the menu order, and loses none', () => {
    const g = permissionGroups(keys);
    expect(g.flatMap((x) => x.keys).sort()).toEqual([...keys].sort());
    expect(g.find((x) => x.id === 'accounts')!.keys).toEqual(expect.arrayContaining(['gl.posting', 'gl.assets']));
    expect(g.find((x) => x.id === 'warehouses')!.keys).toContain('ledger.categories');
  });
  it('searches by page or section name, whatever the hamza', () => {
    expect(permissionGroups(keys, 'الاقتراحات').flatMap((x) => x.keys)).toEqual(['ledger.categories']);
    expect(permissionGroups(keys, 'المشاريع').map((x) => x.id)).toEqual(['projects']);
    expect(permissionGroups(keys, 'مش موجود')).toEqual([]);
  });
});

describe('the rights inside «الذمم والمدفوعات»', () => {
  it('are named after the part of the page they open, not after a page that is gone', () => {
    const accounts = permissionGroups(['workerDues', 'ledger.payments', 'clients.collections']).find((g) => g.id === 'accounts')!;
    expect(accounts.keys.map(pageLabel)).toEqual(['الذمم والمدفوعات: الأفراد والمعدات', 'الذمم والمدفوعات: الموردون', 'الإيرادات']);
  });
});
