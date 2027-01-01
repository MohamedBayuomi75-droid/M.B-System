import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DuesMonth, DuesMonthMove, DuesMonthRow } from '../core/dues-month';
import { SessionService } from '../core/session.service';
import { DuesMonthComponent } from './dues-month.component';
import { PersonMonthComponent } from './person-month.component';

const person = (more: Partial<DuesMonthRow> = {}): DuesMonthRow => ({ kind: 'worker', id: 'w1', code: 'W-1', name: 'عامل أول', departmentId: '', departmentName: '', supervisorId: '', supervisorName: '', project: '', gone: false, stopped: false, days: 3, absent: 0, hours: 0, prev: '0', due: '900', extras: '0', advances: '0', penalty: '0', paid: '0', left: '900', gross: '900', advance: '0', deduct: '0', payable: '900', ...more });
const move = (id: string, more: Partial<DuesMonthMove> = {}): DuesMonthMove => ({ id, rev: 2, src: 'pay', type: 'pay', kind: 'worker', personId: 'w1', name: 'عامل أول', date: '2027-01-05', amount: '100', item: '', notes: '', reference: '', treasury: 'الخزنة', method: '', bounced: '', deducted: '0', fee: '0', batchId: '', files: '', filesCount: 0, cancelled: false, reason: '', cancelledAt: '', ...more });
const sheet = (rows: DuesMonthRow[], moves: DuesMonthMove[] = []): DuesMonth => ({ month: '2027-01', label: 'يناير 2027', last: '2027-01', today: '2027-01-10', openingDate: '2027-01-01', editable: true, from: '2027-01-01', to: '2027-01-31', payDate: '2027-01-10', rows, log: { rows: moves, total: '0' } });

let http: HttpTestingController, allowed: string[];
const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
beforeEach(() => {
  allowed = ['workerDues'];
  TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(), { provide: SessionService, useValue: { me: () => ({ permissions: {} }), can: (p: string) => allowed.includes(p) } }] });
  http = TestBed.inject(HttpTestingController);
});
afterEach(() => http.verify());

/** «إزاي اتحسب الباقي»: كل بند بكلامه، واللي رجّعه الشخص من سلفته مش «سلفة بالسالب» */
describe('person in the month', () => {
  const open = async (r: DuesMonthRow, moves: DuesMonthMove[] = []) => {
    const f = TestBed.createComponent(PersonMonthComponent), changed: string[] = [];
    f.componentRef.setInput('sheet', sheet([r], moves)); f.componentRef.setInput('person', r); f.componentInstance.changed.subscribe((x) => changed.push(x));
    const draw = async () => { await settle(); f.detectChanges(); await f.whenStable(); f.detectChanges(); };
    await draw();
    const el = f.nativeElement as HTMLElement, text = (s: string) => el.querySelector(s)?.textContent!.replace(/\s+/g, ' ').trim() ?? '', rows = (s: string) => [...el.querySelectorAll(`${s} tr`)].map((t) => [...t.children].map((c) => c.textContent!.replace(/\s+/g, ' ').trim()));
    return { f, el, changed, draw, text, rows, click: async (s: string) => { el.querySelector<HTMLElement>(s)!.click(); await draw(); } };
  };

  it('an advance he gave back adds to what is left for him, and is written as such', async () => {
    const w = await open(person({ advances: '-500', paid: '-80', left: '1480' }), [move('r1', { type: 'refund', amount: '-500', item: 'استرداد سلفة' }), move('r2', { type: 'refund', amount: '-80', item: 'استرداد زيادة' }), move('p1')]);
    expect(w.rows('#dmWhy tbody').slice(3)).toEqual([['سلف رجّعها لنا', '+ 500.00'], ['خصم وجزاءات', '− 0.00'], ['زيادة رجّعها لنا', '+ 80.00']]);
    expect(w.rows('#dmMoves tbody').map((r) => r.slice(1, 4))).toEqual([['استرداد دخلت لنا', 'استرداد سلفة', '500.00'], ['استرداد دخلت لنا', 'استرداد زيادة', '80.00'], ['صرف', '—', '100.00']]);
  });

  it('cancelling a refund takes the money out again and opens the advance again', async () => {
    const w = await open(person({ advances: '-500' }), [move('r1', { type: 'refund', amount: '-500', item: 'استرداد سلفة' })]);
    await w.click('.dm-cancel');
    expect([w.text('#dmCancelTitle'), w.text('#dmCancel p')]).toEqual(['إلغاء استرداد عامل أول', 'المبلغ 500.00 هيخرج تاني من الخزنة، واللي على عامل أول لنا هيزيد بنفس المبلغ. السجل هيفضل ظاهر ومكتوب عليه ملغي.']);
    const t = w.el.querySelector<HTMLTextAreaElement>('#dmReason')!; t.value = 'مسجّل مرتين'; t.dispatchEvent(new Event('input')); await w.draw();
    w.el.querySelector<HTMLElement>('#dmCancelSave')!.click(); await settle();
    const r = http.expectOne('/api/v1/dues/pay/r1/cancel'); expect(r.request.body).toEqual({ rev: 2, reason: 'مسجّل مرتين' });
    r.flush({}); await w.draw();
    expect(w.changed).toEqual(['اتلغى استرداد عامل أول، و500.00 ج.م خرجوا تاني من الخزنة']);
  });
});

/** كشف الشهر: فلتر المشروع مع باقي الفلاتر */
describe('month sheet', () => {
  it('can be narrowed to the people of one project, with its numbers', async () => {
    const f = TestBed.createComponent(DuesMonthComponent); f.componentRef.setInput('month', '2027-01'); f.detectChanges();
    http.expectOne('/api/v1/dues/month?month=2027-01').flush(sheet([person({ project: 'برج النيل' }), person({ id: 'w2', name: 'عامل تاني', project: 'مول الواحة', due: '300', left: '300', gross: '300', payable: '300' }), person({ id: 'w3', name: 'من غير مشروع' })]));
    const draw = async () => { await settle(); f.detectChanges(); await f.whenStable(); f.detectChanges(); }; await draw();
    const el = f.nativeElement as HTMLElement, pick = el.querySelector<HTMLSelectElement>('#dmProject')!, names = () => [...el.querySelectorAll('#dmTable tbody strong')].map((x) => x.textContent!.trim()).filter((x) => !/\d/.test(x));
    expect([...pick.options].map((o) => o.textContent!.trim())).toEqual(['كل المشروعات', 'برج النيل', 'مول الواحة']);
    pick.value = 'مول الواحة'; pick.dispatchEvent(new Event('change')); await draw();
    expect([names(), el.querySelector('#dmLeft')!.textContent!.replace(/\s+/g, ' ').trim()]).toEqual([['عامل تاني'], '300.00']);
  });
});
