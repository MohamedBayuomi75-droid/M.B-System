import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Params, provideRouter } from '@angular/router';
import { SessionService } from '../core/session.service';
import { StandingStripComponent } from './standing-strip.component';

/** شريط المركز الكلي فوق التبويبات: لنا وعلينا والصافي والشيكات المعلّقة واللي بانتظار الاعتماد */
describe('standing strip', () => {
  const U = '/api/v1/gl/open-items/standing';
  const data = (more: object = {}) => ({ month: '2027-01', last: '2027-01', label: 'يناير 2027', asOf: '2027-01-31', receivable: { total: '9978500.000000', held: '875000.000000' }, payable: { total: '3965849.750000', held: '0.000000' }, net: '6012650.250000',
    cheques: { in: { count: 2, total: '12000.000000' }, out: { count: 1, total: '5000.500000' } }, waiting: { count: 3, in: '0.000000', out: '7000.000000' }, ...more });
  let http: HttpTestingController, allowed: string[];
  const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  const open = async (reply: object, month = '') => {
    const f = TestBed.createComponent(StandingStripComponent), went: Params[] = [];
    f.componentRef.setInput('month', month); f.componentInstance.go.subscribe((p) => went.push(p));
    const draw = async () => { await settle(); f.detectChanges(); await f.whenStable(); f.detectChanges(); };
    f.detectChanges(); await settle(); http.expectOne(`${U}?month=${month || 'last'}`).flush(reply); await draw();
    const el = f.nativeElement as HTMLElement, text = (s: string) => el.querySelector(s)?.textContent!.replace(/\s+/g, ' ').trim() ?? null;
    return { f, el, went, draw, text, click: (s: string) => el.querySelector<HTMLElement>(s)!.click() };
  };
  beforeEach(() => {
    allowed = ['gl.treasury'];
    TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(), { provide: SessionService, useValue: { me: () => ({ permissions: {} }), can: (p: string) => allowed.includes(p) } }] });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('says what is ours, what is owed, the net, and what is still on its way', async () => {
    const w = await open(data());
    expect(['#stIn', '#stOut', '#stNet', '#stCheques', '#stWaiting'].map(w.text)).toEqual(['إجمالي لنا 9,978,500.00 منه محتجز ضمان 875,000.00', 'إجمالي علينا 3,965,849.75', 'الصافي 6,012,650.25 لصالح الشركة',
      'شيكات معلّقة واردة تحت التحصيل (2) 12,000.00 صادرة تحت الصرف (1) 5,000.50', 'بانتظار الاعتماد 3 حركات مدفوعات 7,000.00']);
    expect(w.text('#stAsOf')).toBe('المركز لحد 31/1/2027');
  });

  it('each number opens what it is made of', async () => {
    const w = await open(data());
    for (const s of ['#stIn', '#stOut', '#stWaiting']) w.click(s);
    expect(w.went).toEqual([{ tab: 'receivable' }, { tab: 'payable' }, { tab: 'log', status: 'waiting' }]);
    expect(w.el.querySelector('#stCheques')!.getAttribute('href')).toBe('/accounting/treasury?tab=cheques');
    // من غير صلاحية الخزائن: الشيكات المعلّقة في السجل نفسه
    allowed = [];
    const v = await open(data()); v.click('#stCheques');
    expect([v.el.querySelector('#stCheques')!.getAttribute('href'), v.went]).toEqual([null, [{ tab: 'log', status: 'pending' }]]);
  });

  it('owing more than is ours is said in words, not with a sign', async () => {
    const w = await open(data({ net: '-1300.000000' }));
    expect(w.text('#stNet')).toBe('الصافي 1,300.00 علينا أكتر من اللي لنا');
    const even = await open(data({ net: '0.000000' }));
    expect(even.text('#stNet')).toBe('الصافي 0.00');
  });

  it('shows only the sides the user may see, and no net of a part', async () => {
    const w = await open(data({ receivable: null, net: null, cheques: { in: { count: 0, total: '0.000000' }, out: { count: 0, total: '0.000000' } }, waiting: { count: 0, in: '0.000000', out: '0.000000' } }));
    expect([w.text('#stIn'), w.text('#stOut'), w.text('#stNet'), w.text('#stCheques'), w.text('#stWaiting'), w.text('#stAsOf')]).toEqual([null, 'إجمالي علينا 3,965,849.75', null, 'شيكات معلّقة مفيش', 'بانتظار الاعتماد مفيش', 'المركز لحد 31/1/2027 (اللي ليك صلاحية عليه بس)']);
  });

  it('follows the month of the page, and never asks twice for the same one', async () => {
    const w = await open(data());
    w.f.componentRef.setInput('month', '2027-01'); await w.draw(); // الصفحة عرفت آخر شهر من التبويب: نفس الأرقام
    http.expectNone(() => true);
    w.f.componentRef.setInput('month', '2026-12'); w.f.detectChanges(); await settle(); w.f.detectChanges();
    expect(w.text('#stIn')).toBe('إجمالي لنا …');
    http.expectOne(`${U}?month=2026-12`).flush(data({ month: '2026-12', asOf: '2026-12-31', receivable: { total: '5.000000', held: '0.000000' } })); await w.draw();
    expect([w.text('#stIn'), w.text('#stAsOf')]).toEqual(['إجمالي لنا 5.00', 'المركز لحد 31/12/2026']);
    void w.f.componentInstance.load(); await settle();
    http.expectOne(`${U}?month=2026-12`).flush(data({ month: '2026-12' })); await w.draw();
    expect(w.text('#stIn')).toContain('9,978,500.00');
  });

  it('a failure is said and does not stop the page', async () => {
    const f = TestBed.createComponent(StandingStripComponent); f.detectChanges(); await settle();
    http.expectOne(`${U}?month=last`).flush({ message: 'السيرفر مشغول' }, { status: 503, statusText: 'busy' }); await settle(); f.detectChanges();
    expect([(f.nativeElement as HTMLElement).querySelector('#stError')!.textContent!.trim(), (f.nativeElement as HTMLElement).querySelector('#stIn')]).toEqual(['السيرفر مشغول', null]);
  });
});
