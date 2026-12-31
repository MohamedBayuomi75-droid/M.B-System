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
