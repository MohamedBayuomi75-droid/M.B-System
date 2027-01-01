import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { DuesMonth, DuesMonthRow } from '../core/dues-month';
import { SessionService } from '../core/session.service';
import { PayPeopleComponent } from './pay-people.component';

/** «توزيع على عمال المشرف»: مبلغ واحد بيتقسم على اللي في القايمة بنسبة الباقي لكل واحد، قبل الحفظ وقدام المستخدم */
describe('dividing one amount over the people in the list', () => {
  const row = (id: string, name: string, payable: string, more: Partial<DuesMonthRow> = {}) => ({ kind: 'worker', id, code: '', name, departmentId: '', departmentName: '', supervisorId: 's1', supervisorName: 'سيد', gone: false, stopped: false, days: 0, absent: 0, hours: 0, prev: '0', due: payable, extras: '0', advances: '0', penalty: '0', paid: '0', left: payable, gross: payable, advance: '0', deduct: '0', payable, ...more }) as DuesMonthRow;
  let http: HttpTestingController;
  const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
  const open = async (rows: DuesMonthRow[]) => {
    const f = TestBed.createComponent(PayPeopleComponent), done: string[] = [];
    const sheet: DuesMonth = { month: '2027-01', label: 'يناير 2027', last: '2027-01', today: '2027-01-31', openingDate: '2027-01-01', editable: true, from: '2027-01-01', to: '2027-01-31', payDate: '2027-01-31', rows, log: { rows: [], total: '0' } };
    f.componentRef.setInput('sheet', sheet); f.componentRef.setInput('start', new Map(rows.map((r) => [`${r.kind}:${r.id}`, '']))); f.componentInstance.saved.subscribe((x) => done.push(x));
    f.detectChanges(); http.expectOne('/api/v1/gl/treasuries/options').flush({ rows: [{ id: 't1', code: 'C', name: 'الخزنة', kind: 'cash', kindLabel: '', available: '99999.000000' }] });
    const draw = async () => { await settle(); f.detectChanges(); await f.whenStable(); f.detectChanges(); };
    await draw();
    const el = f.nativeElement as HTMLElement, one = (s: string) => el.querySelector<HTMLInputElement>(s)!;
    const set = async (s: string, v: string) => { const x = one(s); x.value = v; x.dispatchEvent(new Event('input')); await draw(); };
    const click = async (s: string) => { one(s).click(); await draw(); };
    return { el, one, set, click, draw, done, amounts: () => [...el.querySelectorAll<HTMLInputElement>('.pay-net')].map((x) => x.value), text: (s: string) => el.querySelector(s)?.textContent!.trim() ?? '' };
  };
  beforeEach(() => { TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), { provide: SessionService, useValue: { me: () => ({ docActions: {}, permissions: {} }), can: () => true } }] }); http = TestBed.inject(HttpTestingController); });
  afterEach(() => http.verify());

  it('gives each one his share of the amount, and that is what gets paid', async () => {
    const w = await open([row('a', 'علي', '1000'), row('b', 'حسن', '2000'), row('c', 'سعد', '3000')]);
    expect(w.amounts()).toEqual(['1000.00', '2000.00', '3000.00']);
    await w.set('#ppSplit', '3,000'); await w.click('#ppSplitGo');
    expect([w.amounts(), w.text('#ppTotal'), w.one('#ppSplitBad')]).toEqual([['500.00', '1000.00', '1500.00'], '3,000.00', null]);
    w.one('#ppSave').click(); await settle();
    const r = http.expectOne('/api/v1/dues/pay-many');
    expect(r.request.body.items).toEqual([{ personType: 'worker', personId: 'a', amount: '500.00' }, { personType: 'worker', personId: 'b', amount: '1000.00' }, { personType: 'worker', personId: 'c', amount: '1500.00' }]);
    r.flush({ ids: ['1', '2', '3'], people: 3, total: '3000.00', advance: '0', deducted: '0', bankFee: '0' }); await w.draw();
    expect(w.done).toEqual(['اتدفع لـ 3 أشخاص: 3,000.00 ج.م من الخزنة يوم 31/1/2027']);
  });

  it('refuses more than what they are all owed and leaves the amounts as they were', async () => {
    const w = await open([row('a', 'علي', '1000'), row('b', 'حسن', '2000')]);
    await w.set('#ppSplit', '3000.01'); await w.click('#ppSplitGo');
    expect([w.text('#ppSplitBad'), w.amounts()]).toEqual(['المبلغ أكبر من الباقي لهم كلهم (3,000.00). قلّله، أو اكتب الزيادة قدام صاحبها عشان تتسجّل سلفة.', ['1000.00', '2000.00']]);
    await w.set('#ppSplit', 'x'); await w.click('#ppSplitGo');
    expect(w.text('#ppSplitBad')).toBe('اكتب المبلغ اللي هيتوزّع.');
    await w.set('#ppSplit', '300'); expect(w.one('#ppSplitBad')).toBeNull();
  });

  it('shares by what is left after the advance taken off each one', async () => {
    const w = await open([row('a', 'علي', '600', { gross: '1000', advance: '400', deduct: '400' }), row('b', 'حسن', '1400', { gross: '1400' })]);
    await w.set('#ppSplit', '1000'); await w.click('#ppSplitGo');
    expect(w.amounts()).toEqual(['300.00', '700.00']);
    await w.set('.pay-cut', '0'); await w.click('#ppSplitGo');
    expect(w.amounts()).toEqual(['416.67', '583.33']);
  });

  it('is not there for one person', async () => {
    const w = await open([row('a', 'علي', '1000')]);
    expect(w.one('#ppSplit')).toBeNull();
  });
});
