import { TestBed } from '@angular/core/testing';
import { provideRouter, RedirectFunction, Router, UrlTree } from '@angular/router';
import { routes } from './app.routes';

const pages = routes.find((r) => r.children)!.children!;
/** العنوان اللي الرابط القديم بيوصل له */
const opens = (path: string, queryParams: Record<string, string> = {}): string => {
  const to = pages.find((r) => r.path === path)?.redirectTo as RedirectFunction;
  const url = TestBed.runInInjectionContext(() => to({ queryParams } as never)) as UrlTree;
  return decodeURIComponent(TestBed.inject(Router).serializeUrl(url));
};

describe('the three pages that moved into «الذمم والمدفوعات»', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideRouter([])] }));

  it('have no screen of their own any more', () => {
    expect(pages.filter((r) => ['worker-dues', 'supplier-payments', 'client-collections', 'payroll'].includes(r.path!)).map((r) => [r.path, !!(r.loadComponent || r.component)])).toEqual([['payroll', false], ['worker-dues', false], ['client-collections', false], ['supplier-payments', false]]);
  });
  it('an old address opens the same thing in its new place', () => {
    expect(opens('worker-dues')).toBe('/receivables?tab=payable&type=people');
    expect(opens('payroll')).toBe('/receivables?tab=payable&type=people');
    expect(opens('worker-dues', { kind: 'workers', focus: 'w1' })).toBe('/receivables?tab=payable&type=people&only=worker&person=worker:w1');
    expect(opens('supplier-payments', { supplierId: 's1' })).toBe('/receivables?tab=log&part=suppliers&party=supplier:s1');
    expect(opens('supplier-payments', { open: 'p1' })).toBe('/receivables?tab=log&part=suppliers&show=supplier-payment:p1');
    expect(opens('client-collections')).toBe('/receivables?tab=log&part=collections');
    expect(opens('client-collections', { add: '1', method: 'شيك' })).toBe('/receivables?tab=receivable&collect=1&kind=client&method=شيك');
  });
});
