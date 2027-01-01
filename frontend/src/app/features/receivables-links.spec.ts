import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Type } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { SessionService } from '../core/session.service';
import { BanksHubPage } from './banks-hub.page';
import { DashboardTablesComponent } from './dashboard-tables';
import { ExpensesPage } from './expenses.page';
import { VIEWS } from './dashboard.page';
import { GlChequesPage } from './gl-cheques.page';
import { PositionPage } from './position.page';
import { RevenuePage } from './revenue.page';
import { SupplierStatementPage } from './supplier-statement.page';

/** كل زرار أو رابط كان بيفتح صفحة من التلاتة اللي اتشالوا بيفتح «الذمم والمدفوعات» على نفس الحاجة، وللي يقدر يعملها بس */
describe('buttons that used to open the removed pages', () => {
  let http: HttpTestingController, allowed: string[];
  const settle = async (f: { detectChanges(): void; whenStable(): Promise<unknown> }) => { for (let i = 0; i < 3; i++) { for (let k = 0; k < 6; k++) await Promise.resolve(); f.detectChanges(); await f.whenStable(); } };
  const href = (root: HTMLElement, sel: string): string | null => { const a = root.querySelector(sel); return a && decodeURIComponent(a.getAttribute('href') ?? ''); };
  const NONE = { rows: [], totals: { count: 0, amount: '0' } };
  const answer = (body: Record<string, unknown>) => http.match((r) => r.method === 'GET').forEach((r) => r.flush((body[r.request.url] ?? NONE) as object));
  const open = async <T>(page: Type<T>, body: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}): Promise<{ f: ComponentFixture<T>; el: HTMLElement }> => {
    const f = TestBed.createComponent(page); for (const [k, v] of Object.entries(inputs)) f.componentRef.setInput(k, v);
    f.detectChanges(); for (let i = 0; i < 3; i++) { answer(body); await settle(f); }
    return { f, el: f.nativeElement as HTMLElement };
  };
  beforeEach(() => {
    allowed = ['gl.treasury', 'gl.treasury:add', 'clients.collections', 'clients.collections:add', 'clients.accounts', 'ledger.payments', 'ledger.payments:add', 'ledger.suppliers'];
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: 'banks', component: BanksHubPage }, { path: 'statement', component: SupplierStatementPage }]), provideHttpClient(), provideHttpClientTesting(),
      { provide: SessionService, useValue: { me: () => ({ docActions: {}, permissions: {} }), can: (p: string, a = 'view') => allowed.includes(a === 'view' ? p : `${p}:${a}`) } }] });
    http = TestBed.inject(HttpTestingController);
  });

  it('the dashboard card of what is left for the people opens their month sheet', () => {
    const v = VIEWS['K-14']({ total: '5', workers: '5', supervisors: '0', drivers: '0' });
    expect([v.path, v.qp({} as never)]).toEqual(['/receivables', { tab: 'payable', type: 'people' }]);
  });

  it('the supplier tables of the dashboard open the open balances and the log, and a payment opens its own paper', async () => {
    const { el } = await open(DashboardTablesComponent, {
      '/api/v1/reports/suppliers': { rows: [{ supplierId: 's1', name: 'حديد', lastActivity: '2027-01-01', balance: '900', aging: { d0_30: '900', d31_60: '0', d61_90: '0', d90p: '0' } }] },
      '/api/v1/supplier-payments': { rows: [{ id: 'p1', date: '2027-01-01', supplierName: 'حديد', invoiceNo: 'F-1', method: 'نقدي', amount: '100' }] },
    }, { tab: 'sup', stamp: '1' });
    expect([href(el, '[data-table=balances] h3 a'), href(el, '[data-table=payments] h3 a'), href(el, '[data-table=payments] tbody a'), href(el, '[data-table=invoices] h3 a')])
      .toEqual(['/receivables?tab=payable&type=suppliers', '/receivables?tab=log&part=suppliers', '/receivables?tab=log&show=supplier-payment:p1', '/supplier-invoices']);
  });

  const SUMMARY = { '/api/v1/gl/revenue/summary': { totals: { due: '0', collected: '0', outstanding: '0', unposted: '0' }, cards: [], rows: [], projects: [], changeOrders: [] } };
  const revenue = async () => { const { f, el } = await open(RevenuePage, SUMMARY); el.querySelector<HTMLElement>('#rvAdd')!.click(); await settle(f); return (box: string) => [...el.querySelectorAll(`${box} a`)].map((a) => [a.textContent!.trim(), decodeURIComponent(a.getAttribute('href')!)]); };
  it('the revenue page: the collections open in the log, and a new one in the collection window', async () => {
    const links = await revenue();
    expect(links('.rv-links')).toEqual([['التحصيلات', '/receivables?tab=log&part=collections'], ['حسابات العملاء', '/client-accounts']]);
    expect(links('#rvAddMenu')).toEqual([['تحصيل من عميل', '/receivables?tab=receivable&collect=1&kind=client']]);
  });
  it('who only reads the collections is not offered to record one', async () => {
    allowed = ['clients.collections']; const links = await revenue();
    expect([links('.rv-links').map((x) => x[0]), links('#rvAddMenu')]).toEqual([['التحصيلات'], []]);
  });

  const BOUNCED = { '/api/v1/cheques/notices': { rows: [
    { id: 'n1', noticeCode: 'CHN-1', direction: 'in', outcome: 'bounced', status: 'مسجّل', sourceCode: 'RC-1', partyType: 'customer', partyId: 'c1', partyName: 'شركة النيل', date: '2027-01-01', amount: '100' },
    { id: 'n2', noticeCode: 'CHN-2', direction: 'out', outcome: 'bounced', status: 'مسجّل', sourceCode: 'SP-1', partyType: 'supplier', partyId: 's1', partyName: 'حديد', date: '2027-01-01', amount: '50' }] } };
  it('a cheque that came back is collected again from the same client', async () => {
    const { el } = await open(GlChequesPage, BOUNCED);
    expect([href(el, '.chq-recollect'), href(el, '.chq-repay')]).toEqual(['/receivables?tab=receivable&collect=1&kind=client&party=c1&method=تحويل بنكي', '/receivables?pay=1&method=تحويل بنكي']);
  });
  it('and only by who may collect or pay', async () => {
    allowed = ['gl.treasury', 'gl.treasury:add']; const { el } = await open(GlChequesPage, BOUNCED);
    expect([el.querySelectorAll('#chqBounced tbody tr').length, href(el, '.chq-recollect'), href(el, '.chq-repay')]).toEqual([2, null, null]);
  });

  const SALARIES = { accountId: 'a1', code: '6101', name: 'رواتب', guide: { locked: true, screen: 'الذمم والمدفوعات (لنا وعلينا)', path: '/receivables', query: { tab: 'payable', type: 'people' }, pages: ['workerDues'], note: 'بتتحسب لوحدها.' } };
  const salaries = async () => {
    const f = TestBed.createComponent(ExpensesPage); f.detectChanges();
    const opening = f.componentInstance.gxOpen(null); http.match('/api/v1/general-expenses/options').forEach((r) => r.flush({ items: [SALARIES], costCenters: [], payMethods: [{ code: 'bank', label: 'بنك' }], treasuries: [], creditAccounts: [], docTypes: [], people: [] })); await opening;
    f.componentInstance.gxf.update((x: object) => ({ ...x, accountId: 'a1' })); await settle(f);
    return f.nativeElement as HTMLElement;
  };
  it('an expense item that is paid from the dues opens the people there', async () => {
    allowed = ['expenses', 'workerDues']; const el = await salaries();
    expect(href(el, '#gxLocked a')).toBe('/receivables?tab=payable&type=people');
  });
  it('and only says it to who cannot see the people', async () => {
    allowed = ['expenses', 'ledger.payments']; const el = await salaries();
    expect([el.querySelector('#gxLocked')!.textContent!.includes('بتتحسب لوحدها.'), href(el, '#gxLocked a')]).toEqual([true, null]);
  });

  it('a card of the financial position opens its own part of the page', async () => {
    const card = { key: 'cash', name: 'سلف وعُهد', path: '/receivables', query: { tab: 'receivable', type: 'advances' }, amount: '5', lines: [] };
    const { el } = await open(PositionPage, { '/api/v1/gl/position/summary': { groups: [{ side: 'have', name: 'معاك', total: '5', cards: [card] }], net: '5', balanced: true } });
    expect(href(el, '#fpOpen')).toBe('/receivables?tab=receivable&type=advances');
  });

  const at = async <T>(url: string, page: Type<T>, body: Record<string, unknown> = {}) => {
    const h = await RouterTestingHarness.create(); await h.navigateByUrl(url, page);
    const f = { detectChanges: () => h.detectChanges(), whenStable: () => h.fixture.whenStable() };
    for (let i = 0; i < 3; i++) { answer(body); await settle(f); }
    return h.routeNativeElement as HTMLElement;
  };
  it('a new incoming cheque opens the collection window on a cheque', async () => {
    expect(href(await at('/banks?tab=cheques', BanksHubPage), '#chqAddIn')).toBe('/receivables?tab=receivable&collect=1&kind=client&method=شيك');
  });

  it('the supplier statement: the payments with no direction are reviewed in the log of that supplier', async () => {
    const statement = { supplier: { id: 's1', name: 'حديد', taxId: '' }, from: '', to: '', opening: '0', closing: '0', lines: [], unclassified: [{ id: 'p9', date: '2026-11-01', amount: '70', paymentNo: 9 }], legacyBalance: '0', difference: '0', differs: false, reasons: {} };
    const el = await at('/statement?supplierId=s1', SupplierStatementPage, { '/api/v1/supplier-invoices/options': { suppliers: [{ id: 's1', name: 'حديد' }] }, '/api/v1/supplier-payments/statement/s1': statement });
    expect(href(el, '#stUnclassified a')).toBe('/receivables?tab=log&part=suppliers&party=supplier:s1');
  });
});
