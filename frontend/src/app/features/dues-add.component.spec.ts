import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { DuesMonth, DuesMonthRow } from '../core/dues-month';
import { SessionService } from '../core/session.service';
import { DuesAddComponent } from './dues-add.component';

/** «＋ بدل / خصم / سلفة»: بقوايم البنود، والبدل ممكن يتحمّل على مشروع (تكلفة على الشخص، فبتزود الباقي له وتكلفة المشروع مرة واحدة) */
describe('adding a bonus, a deduction or an advance to a person', () => {
  const person = (kind: string) => ({ kind, id: 'p1', code: 'W-1', name: 'علي', departmentId: '', departmentName: '', supervisorId: '', supervisorName: '', gone: false, stopped: false, days: 0, absent: 0, hours: 0, prev: '0', due: '0', extras: '0', advances: '0', penalty: '0', paid: '0', left: '0', gross: '0', advance: '0', deduct: '0', payable: '0' }) as DuesMonthRow;
  const sheet: DuesMonth = { month: '2027-01', label: 'يناير 2027', last: '2027-01', today: '2027-01-20', openingDate: '2027-01-01', editable: true, from: '2027-01-01', to: '2027-01-31', payDate: '2027-01-20', rows: [], log: { rows: [], total: '0' } };
  const ALL = ['workerDues:add', 'workerDues:edit', 'costs:view', 'costs:add'];
  let pools: Record<string, string[]>, asked: string[], http: HttpTestingController;
  const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
  const open = async (kind: string, rights = ALL) => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), { provide: SessionService, useValue: { me: () => ({ docActions: {}, permissions: {} }), can: (p: string, a = 'view') => rights.includes(`${p}:${a}`) } }] });
    http = TestBed.inject(HttpTestingController);
    pools = { paymentItemPool: ['مكافأة', 'بدل مواصلات'], penaltyItemPool: ['تأخير', 'غياب'] }; asked = [];
    const f = TestBed.createComponent(DuesAddComponent), done: string[] = [];
    f.componentRef.setInput('sheet', sheet); f.componentRef.setInput('person', person(kind)); f.componentInstance.saved.subscribe((x) => done.push(x));
    const draw = async () => {
      for (let i = 0; i < 3; i++) {
        f.detectChanges(); await settle();
        for (const r of http.match((q) => q.method === 'GET')) {
          const u = r.request.urlWithParams; asked.push(u);
          if (u === '/api/v1/gl/treasuries/options') r.flush({ rows: [{ id: 't1', code: 'C', name: 'الخزنة', kind: 'cash', kindLabel: '', available: '900.000000' }] });
          else if (u === `/api/v1/dues/pay-options?kind=${kind}`) r.flush({ pools });
          else if (u === '/api/v1/costs/form-options') r.flush({ projects: ['برج النيل', 'فيلا الواحة'] });
          else throw new Error('unexpected ' + u);
        }
        await settle(); await f.whenStable();
      }
      f.detectChanges();
    };
    await draw();
    const el = f.nativeElement as HTMLElement, one = (s: string) => el.querySelector<HTMLInputElement>(s)!;
    const set = async (s: string, v: string) => { const x = one(s); x.value = v; x.dispatchEvent(new Event(x.tagName === 'SELECT' ? 'change' : 'input')); await draw(); };
    const click = async (s: string) => { one(s).click(); await draw(); };
    const values = (s: string) => [...el.querySelectorAll<HTMLOptionElement>(s)].map((x) => x.value);
    const save = async (url: string) => { one('#daSave').click(); await settle(); const r = http.expectOne({ method: 'POST', url }), body = r.request.body as Record<string, unknown>; r.flush({ id: 'x1', ids: ['x1'] }); await draw(); return body; };
    return { el, one, set, click, draw, values, save, done, items: () => values('#daItems option'), text: (s: string) => el.querySelector(s)?.textContent!.trim() ?? '' };
  };
  afterEach(() => http.verify());

  it('offers the saved items of a bonus, and the ones of a deduction when the type changes', async () => {
    const w = await open('worker');
    expect([w.one('#daItem').getAttribute('list'), w.items()]).toEqual(['daItems', ['مكافأة', 'بدل مواصلات']]);
    await w.set('#daType', 'penalty');
    expect(w.items()).toEqual(['تأخير', 'غياب']);
  });

  it('manages the list in place: adds an item and takes one off', async () => {
    const w = await open('worker'); await w.click('#daManage');
    await w.set('#daNewItem', 'بدل خطر'); w.one('#daNewItemSave').click(); await settle();
    let r = http.expectOne({ method: 'PUT', url: '/api/v1/dues/items' });
    expect(r.request.body).toEqual({ pool: 'paymentItemPool', add: ['بدل خطر'], remove: [] });
    pools['paymentItemPool'].push('بدل خطر'); r.flush({}); await w.draw();
    expect([w.items(), w.one('#daNewItem').value]).toEqual([['مكافأة', 'بدل مواصلات', 'بدل خطر'], '']);
    w.one('.da-off[data-item="مكافأة"]').click(); await settle();
    r = http.expectOne({ method: 'PUT', url: '/api/v1/dues/items' });
    expect(r.request.body).toEqual({ pool: 'paymentItemPool', add: [], remove: ['مكافأة'] });
    pools['paymentItemPool'].shift(); r.flush({}); await w.draw();
    expect(w.items()).toEqual(['بدل مواصلات', 'بدل خطر']);
  });

  it('managing the list needs the right to edit the dues', async () => {
    const w = await open('worker', ['workerDues:add']);
    expect([w.one('#daManage'), w.items()]).toEqual([null, ['مكافأة', 'بدل مواصلات']]);
  });

  it('a bonus on no project is saved as before', async () => {
    const w = await open('worker'); await w.set('#daAmount', '150.5'); await w.set('#daItem', 'بدل مواصلات');
    expect(w.values('#daProject option')).toEqual(['', 'برج النيل', 'فيلا الواحة']);
    expect(await w.save('/api/v1/dues/pay')).toEqual({ mode: 'extras', personType: 'worker', personId: 'p1', date: '2027-01-20', notes: '', lines: [{ item: 'بدل مواصلات', amount: '150.50' }] });
    expect(w.done).toEqual(['اتسجّل على حساب علي: بدل 150.50 ج.م']);
  });

  it('a bonus on a project is one cost on the person: his balance and the project both go up by it', async () => {
    const w = await open('driver'); await w.set('#daAmount', '200'); await w.set('#daItem', 'بدل سفر'); await w.set('#daProject', 'برج النيل');
    expect(await w.save('/api/v1/costs')).toEqual({ personKind: 'driver', personId: 'p1', date: '2027-01-20', project: 'برج النيل', notes: '', lines: [{ item: 'بدل سفر', amount: '200.00' }] });
    expect(w.done).toEqual(['اتسجّل على حساب علي: بدل 200.00 ج.م على مشروع برج النيل']);
  });

  it('only a bonus of someone who works on projects can be put on one, and only with the right to add costs', async () => {
    let w = await open('worker'); expect(w.one('#daProject')).not.toBeNull();
    for (const t of ['penalty', 'advance']) { await w.set('#daType', t); expect(w.one('#daProject')).toBeNull(); }
    for (const [kind, rights] of [['employee', ALL], ['equipment', ALL], ['worker', ['workerDues:add', 'workerDues:edit', 'costs:view']]] as [string, string[]][]) {
      http.verify(); TestBed.resetTestingModule(); w = await open(kind, rights);
      expect([kind, w.one('#daProject'), asked.includes('/api/v1/costs/form-options')]).toEqual([kind, null, false]);
    }
  });

  it('the project chosen for a bonus is not sent with a deduction', async () => {
    const w = await open('worker'); await w.set('#daProject', 'برج النيل'); await w.set('#daType', 'penalty'); await w.set('#daAmount', '50'); await w.set('#daItem', 'تأخير');
    expect(await w.save('/api/v1/dues/pay')).toEqual({ mode: 'penalty', personType: 'worker', personId: 'p1', date: '2027-01-20', notes: '', lines: [{ item: 'تأخير', amount: '50.00' }] });
  });
});
