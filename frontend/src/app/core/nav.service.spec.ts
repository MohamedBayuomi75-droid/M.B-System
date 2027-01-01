import { TestBed } from '@angular/core/testing';
import { NavService } from './nav.service';
import { SessionService } from './session.service';

describe('canOpen: a link to a page shows only for who may open it', () => {
  const nav = (...pages: string[]) => {
    TestBed.configureTestingModule({ providers: [{ provide: SessionService, useValue: { me: () => ({}), can: (k: string) => pages.includes(k) } }] });
    return TestBed.inject(NavService);
  };
  it('follows the permission of the page itself, or of any page inside a hub', () => {
    const n = nav('workerDues', 'clients.guarantees', 'subcontractors.home');
    expect(['/receivables', '/accounting/assets', '/subcontractor-certificates', '/accounting/journals', '/fuel-logs'].map((p) => n.canOpen(p))).toEqual([true, true, true, false, false]);
  });
  it('a link into «الذمم والمدفوعات» shows only for who may see that part of it, though the page itself opens for more people', () => {
    const n = nav('workerDues', 'projects'), part = (...pages: string[]) => ({ path: '/receivables', queryParams: { tab: 'log' }, pages });
    expect([n.canOpen('/receivables'), n.canFollow(part('workerDues')), n.canFollow(part('gl.reports', 'workerDues')), n.canFollow(part('ledger.payments', 'ledger.suppliers')), n.canFollow({ path: '/projects' }), n.canFollow({ path: '/suppliers' })]).toEqual([true, true, true, false, true, false]);
  });
  it('the addresses of the removed pages are not pages any more', () => {
    const n = nav('workerDues', 'ledger.payments', 'clients.collections');
    expect(['/worker-dues', '/supplier-payments', '/client-collections'].map((p) => n.canOpen(p))).toEqual([false, false, false]);
  });
  it('opens the fuel screen by the equipment or drivers permission, the way the server does', () => { expect(nav('drivers').canOpen('/fuel-logs')).toBe(true);
  });
  it('uses the nearest page above a path that is not in the menu', () => {
    const n = nav('warehouses.home');
    expect([n.canOpen('/warehouses/supply'), n.canOpen('/warehouses'), n.canOpen('/warehouse-archive'), n.canOpen('/nowhere')]).toEqual([true, true, false, false]);
  });
});
