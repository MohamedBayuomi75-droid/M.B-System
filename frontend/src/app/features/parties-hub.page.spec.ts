import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting, TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { SessionService } from '../core/session.service';
import { PartiesHubPage } from './parties-hub.page';

/** الصفحة الموحّدة: 3 تبويبات، شهر واحد، والدفع والتحصيل نوافذ في مكانها */
describe('parties hub', () => {
  const zero = { total: '0', d30: '0', d60: '0', d90: '0', over: '0' }, row = { partyCode: '', projectId: null, project: null, date: '2026-12-05', dueDate: null, age: 26, bucket: 'd30', overdue: false };
  const supplier = { ...row, group: 'suppliers', kind: 'supplier', kindLabel: 'مورد', partyId: 's1', partyName: 'حديد', ref: 'F-1', amount: '900.000000', action: { type: 'supplier-payment', supplierId: 's1', invoiceId: 'i1' } };
  const client = { ...row, group: 'clients', kind: 'certificate', kindLabel: 'مستخلص', partyId: 'c1', partyName: 'شركة النيل', ref: 'CC-1', amount: '700.000000', action: { type: 'client-collection', customerId: 'c1', certificateId: 'k1' } };
  const ahead = { ...row, group: 'prepaid', kind: 'prepaid', kindLabel: 'دفعة مقدمة', partyId: 's2', partyName: 'أسمنت', ref: 'SP-9', amount: '300.000000', action: { type: 'supplier-refund', supplierId: 's2', paymentId: 'pay9' } };
  const PAGES: Record<string, string[]> = { clients: ['clients.collections'], retention: ['clients.collections'], clientAdvances: ['clients.collections'], suppliers: ['ledger.payments'], prepaid: ['ledger.payments'], people: ['workerDues'], advances: ['workerDues'], subs: [], assets: [], expenses: [] };
  const SIDES = { receivable: ['clients', 'retention', 'advances', 'prepaid'], payable: ['suppliers', 'subs', 'assets', 'expenses', 'people', 'clientAdvances'] };
  let http: HttpTestingController, allowed: string[], asked: string[], people: object[], readOnly: boolean;
  const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
  const reply = (r: TestRequest) => {
    const u = r.request.urlWithParams; asked.push(u);
    const q = new URLSearchParams(u.split('?')[1] ?? ''), month = (q.get('month') ?? 'last') === 'last' ? '2027-01' : q.get('month')!;
    if (u.startsWith('/api/v1/gl/open-items/standing')) r.flush({ month, last: '2027-01', label: month, asOf: `${month}-28`, receivable: { total: '700.000000', held: '0' }, payable: { total: '900.000000', held: '0' }, net: '-200.000000', cheques: { in: { count: 0, total: '0' }, out: { count: 0, total: '0' } }, waiting: { count: 1, in: '0', out: '50.000000' } });
    else if (u.startsWith('/api/v1/gl/open-items')) {
      const side = q.get('side') as 'payable' | 'receivable', groups = SIDES[side].filter((g) => allowed.includes('gl.reports') || PAGES[g].some((p) => allowed.includes(p))), rows = (side === 'payable' ? [supplier] : [client, ahead]).filter((x) => groups.includes(x.group));
      r.flush({ side, month, last: '2027-01', label: month, asOf: `${month}-28`, ageAt: `${month}-28`, groups, rows, totals: { ...zero, total: '900' }, overdue: '0', held: [], heldTotal: '0', projects: [] });
    }
    else if (u === '/api/v1/gl/payments-log/supplier-payment/pay9') r.flush({ row: { part: 'suppliers', kind: 'supplier', kindLabel: 'دفعة لمورد', direction: 'out', sourceType: 'supplier-payment', sourceId: 'pay9', sourceParentId: null, code: 'SP-9', date: '2026-12-05', partyType: 'supplier', partyId: 's2', partyName: 'أسمنت', method: 'نقدي', treasuryName: 'الخزنة', ref: '', amount: '300.000000', fee: '0', state: '', reason: '', cancelledAt: '', cancel: false },
      total: '300.000000', deducted: '', docs: [], extra: [], notes: '', chequeBank: '', chequeDue: '', projectName: '', rev: 1, createdBy: '', createdAt: '', journals: [], can: { cancel: false, link: true, edit: false, classify: false }, files: null });
    else if (u.startsWith('/api/v1/supplier-payments/open-invoices')) r.flush([{ id: 'i7', invoiceNo: 'F-7', date: '2027-01-01', netInvoice: 500, remaining: '500.000000' }]);
    else if (u.startsWith('/api/v1/dues/pay-options')) r.flush({ pools: {} });
    else if (u === '/api/v1/costs/form-options') r.flush({ projects: [] });
    else if (u.startsWith('/api/v1/dues/month')) r.flush({ month, label: month, last: '2027-01', today: '2026-12-31', openingDate: '2027-01-01', editable: true, from: `${month}-01`, to: `${month}-28`, payDate: `${month}-28`, rows: people, log: { rows: [], total: '0' } });
    else if (u.startsWith('/api/v1/gl/payments-log')) r.flush({ rows: [], count: 0, page: 1, pages: 1, totals: { in: '0', out: '0', net: '0', pendingIn: '0', pendingOut: '0', fees: '0' }, parts: [], treasuries: [], projects: [] });
    else if (u === '/api/v1/gl/treasuries/options') r.flush({ rows: [{ id: 't1', code: 'C', name: 'الخزنة', kind: 'cash', kindLabel: '', available: '99999.000000' }] });
    else if (u === '/api/v1/client-collections/options') r.flush({ customers: [{ id: 'c1', name: 'شركة النيل' }], projects: [], certificates: [], treasuries: [] });
    else if (u.startsWith('/api/v1/client-collections/closing')) r.flush({ code: 'CC-1', remaining: '700.000000', withheld: '0', kinds: [] });
    else if (u === '/api/v1/supplier-payments/balances') r.flush([{ supplierId: 's1', name: 'حديد', balance: '900.000000' }]);
    else if (u === '/api/v1/supplier-payments/due/s1') r.flush({ supplierId: 's1', name: 'حديد', net: '900.000000', onAccount: '0', docs: [{ kind: 'supplier', invoiceId: 'i1', ref: 'F-1', date: '2026-12-05', dueDate: null, amount: '900.000000', remaining: '900.000000' }] });
    else throw new Error('unexpected ' + r.request.method + ' ' + u);
  };
  const at = async (url: string) => {
    const h = await RouterTestingHarness.create();
    const draw = async () => { for (let i = 0; i < 4; i++) { await settle(); h.detectChanges(); http.match((q) => q.method === 'GET').forEach(reply); await settle(); await h.fixture.whenStable(); h.detectChanges(); } };
    await h.navigateByUrl(url, PartiesHubPage); await draw();
    const el = h.routeNativeElement as HTMLElement, one = (s: string) => el.querySelector<HTMLElement>(s);
    const text = (s: string) => one(s)?.textContent!.replace(/\s+/g, ' ').trim() ?? '';
    const click = async (s: string) => { const x = one(s); if (!x) throw new Error('missing ' + s); x.click(); await draw(); };
    return { h, el, one, text, click, draw, tabs: () => [...el.querySelectorAll('[role=tab]')].map((x) => `${x.id}${x.getAttribute('aria-selected') === 'true' ? '*' : ''}`), url: () => decodeURIComponent(TestBed.inject(Router).url) };
  };
  beforeEach(() => {
    allowed = ['gl.reports', 'ledger.payments', 'clients.collections', 'workerDues']; asked = []; people = []; readOnly = false;
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: 'receivables', component: PartiesHubPage }, { path: '**', children: [] }]), provideHttpClient(), provideHttpClientTesting(), { provide: SessionService, useValue: { me: () => ({ docActions: {}, permissions: {} }), can: (p: string, a = 'view') => allowed.includes(p) && (a === 'view' || !readOnly) } }] });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('has three tabs, and opens on what we owe', async () => {
    const w = await at('/receivables');
    expect([w.tabs(), w.text('#oiOut'), w.text('#oiIn'), w.text('#oiLog')]).toEqual([['oiOut*', 'oiIn', 'oiLog'], 'علينا', 'لنا', 'سجل المدفوعات والمقبوضات']);
    expect(w.text('#oiTable [data-party="supplier:s1"] .oi-left')).toBe('900.00');
  });

  it('an old link to the month sheet opens it inside «علينا»', async () => {
    const w = await at('/receivables?tab=month');
    expect([w.tabs()[0], w.one('#oiTypes [data-type=people]')!.getAttribute('aria-pressed'), !!w.one('app-dues-month')]).toEqual(['oiOut*', 'true', true]);
  });

  it('a link can open the window of an addition or a deduction on one person, for who may record it', async () => {
    const worker = { kind: 'worker', id: 'w1', code: 'W-1', name: 'عامل أول', departmentId: '', departmentName: '', supervisorId: '', supervisorName: '', project: '', gone: false, stopped: false, days: 3, absent: 0, hours: 0, prev: '0', due: '900', extras: '0', advances: '0', penalty: '0', paid: '0', left: '900', gross: '900', deduct: '0', payable: '900' };
    people = [worker];
    const link = '/receivables?tab=payable&type=people&only=worker&person=worker:w1';
    const a = await at(`${link}&add=1`); expect([!!a.one('app-dues-add'), !!a.one('app-person-month')]).toEqual([true, false]);
    await a.h.navigateByUrl(link); await a.draw(); expect([!!a.one('app-dues-add'), !!a.one('app-person-month')]).toEqual([false, true]);
  });
  it('and who only sees the sheet gets the account of that person instead', async () => {
    people = [{ kind: 'worker', id: 'w1', code: 'W-1', name: 'عامل أول', departmentId: '', departmentName: '', supervisorId: '', supervisorName: '', project: '', gone: false, stopped: false, days: 3, absent: 0, hours: 0, prev: '0', due: '900', extras: '0', advances: '0', penalty: '0', paid: '0', left: '900', gross: '900', deduct: '0', payable: '900' }];
    readOnly = true;
    const a = await at('/receivables?tab=payable&type=people&only=worker&person=worker:w1&add=1');
    expect([!!a.one('app-dues-add'), !!a.one('app-person-month')]).toEqual([false, true]);
  });

  it('the chosen kind stays in the address, so a refresh or a shared link opens the same thing', async () => {
    const w = await at('/receivables');
    await w.click('#oiTypes [data-type=people]');
    expect([w.url(), !!w.one('app-dues-month')]).toEqual(['/receivables?tab=payable&type=people', true]);
    await w.click('#oiTypes [data-type=all]');
    expect([w.url(), !!w.one('#oiTable')]).toEqual(['/receivables?tab=payable', true]);
    await w.click('#oiIn'); await w.click('#oiTypes [data-type=prepaid]');
    expect([w.url(), w.tabs(), !!w.one('[data-party="supplierBack:s2"]'), !!w.one('[data-party="client:c1"]')]).toEqual(['/receivables?tab=receivable&type=prepaid', ['oiOut', 'oiIn*', 'oiLog'], true, false]);
  });

  it('the strip on top stays over the three tabs, and its numbers open what they are made of', async () => {
    const w = await at('/receivables');
    expect([w.text('#stIn b'), w.text('#stOut b'), w.text('#stNet')]).toEqual(['700.00', '900.00', 'الصافي 200.00 علينا أكتر من اللي لنا']);
    await w.click('#stIn'); expect(w.url()).toBe('/receivables?tab=receivable');
    asked = []; await w.click('#stWaiting');
    expect([w.url(), !!w.one('#standing'), new URLSearchParams(asked.find((u) => u.includes('payments-log'))!.split('?')[1]).get('status')]).toEqual(['/receivables?tab=log&status=waiting', true, 'waiting']);
  });

  it('money paid ahead is tied to an invoice from its own paper, without leaving the page', async () => {
    const w = await at('/receivables?tab=receivable&type=prepaid');
    await w.click('[data-party="supplierBack:s2"] .oi-name'); await w.click('#piTable .pi-do');
    expect([w.one('#piModal'), w.text('#pvTitle'), !!w.one('#pvLink')]).toEqual([null, 'دفعة لمورد SP-9', true]);
    asked = []; const pick = w.one('#pvLink') as HTMLSelectElement; pick.value = 'i7'; pick.dispatchEvent(new Event('change')); await w.draw();
    w.one('#pvLinkSave')!.click(); await settle();
    http.expectOne({ method: 'PATCH', url: '/api/v1/supplier-payments/pay9/invoice' }).flush({}); await w.draw();
    // أرقام الصفحة وشريطها بيتقروا تاني
    expect(asked.filter((u) => u.includes('open-items')).sort()).toEqual(['/api/v1/gl/open-items/standing?month=2027-01', '/api/v1/gl/open-items?side=receivable&month=2027-01']);
  });

  it('one month for both sides', async () => {
    const w = await at('/receivables');
    await w.click('#oiPrev'); asked = [];
    await w.click('#oiIn');
    expect(asked).toEqual(['/api/v1/gl/open-items?side=receivable&month=2026-12']); // والشريط فوق على نفس الشهر أصلًا
    expect(w.text('#oiMonth')).toBe('ديسمبر 2026');
  });

  it('every tab, button and window follows the user\'s own pages', async () => {
    allowed = ['clients.collections'];
    const w = await at('/receivables?pay=1&kind=supplier');
    // اللي شغله التحصيل بيبدأ من «لنا»؛ و«علينا» عنده الدفعات المقدمة من العملاء بس
    expect([w.tabs(), !!w.one('#btnNewPay'), !!w.one('#btnNewReceipt'), !!w.one('#pwModal')]).toEqual([['oiOut', 'oiIn*', 'oiLog'], false, true, false]);
  });
  it('who only sees the treasuries gets the log alone', async () => {
    allowed = ['gl.treasury'];
    const w = await at('/receivables?tab=payable');
    expect([w.tabs(), !!w.one('app-payments-log'), !!w.one('#btnNewPay'), !!w.one('#btnNewReceipt')]).toEqual([['oiLog*'], true, false, false]);
  });

  it('pays from the row in place, then says it and reads the numbers again', async () => {
    const w = await at('/receivables');
    await w.click('#oiTable .oi-pay');
    expect([(w.one('#pwParty') as HTMLSelectElement).value, (w.one('#pwAmount') as HTMLInputElement).value]).toEqual(['s1', '900.00']);
    asked = []; w.one('#pwSave')!.click(); await settle();
    http.expectOne({ method: 'POST', url: '/api/v1/supplier-payments' }).flush({ id: 'p1' }); await w.draw();
    expect([w.one('#pwModal'), w.text('#payDone').includes('900.00'), asked.sort()]).toEqual([null, true, ['/api/v1/gl/open-items/standing?month=2027-01', '/api/v1/gl/open-items?side=payable&month=2027-01']]);
  });

  it('collects from the header, the row, or a link, always in place', async () => {
    const w = await at('/receivables?tab=receivable&collect=1&kind=client&method=شيك');
    expect([w.one('#cwMethod') && (w.one('#cwMethod') as HTMLSelectElement).value, (w.one('#cwParty') as HTMLSelectElement).value]).toEqual(['شيك', '']);
    await w.click('#cwModal .modal-close');
    expect([w.one('#cwModal'), w.url()]).toEqual([null, '/receivables?tab=receivable']);
    await w.click('#oiTable .oi-pay');
    expect([(w.one('#cwParty') as HTMLSelectElement).value, (w.one('#cwAmount') as HTMLInputElement).value]).toEqual(['c1', '700.00']);
    await w.click('#cwModal .modal-close'); await w.click('#btnNewReceipt');
    expect((w.one('#cwParty') as HTMLSelectElement).value).toBe('');
  });

  it('the log starts on the filters of the link', async () => {
    await at('/receivables?tab=log&part=suppliers&party=supplier:s1&from=2026-11-01&to=2026-11-30&status=pending');
    const logs = asked.filter((u) => u.includes('payments-log')), q = new URLSearchParams(logs[0].split('?')[1]);
    expect([logs.length, q.get('part'), q.get('party'), q.get('from'), q.get('to'), q.get('status')]).toEqual([1, 'suppliers', 'supplier:s1', '2026-11-01', '2026-11-30', 'pending']);
  });
});
