import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { PaymentEditComponent } from './payment-edit.component';

/** تعديل دفعة مورد لسه مالهاش قيد (المرحّلة مابيتفتحش لها تعديل أصلًا، والسيرفر بيرفضه) */
describe('editing a supplier payment that has no entry yet', () => {
  const SP = '/api/v1/supplier-payments';
  const saved = { id: 'p1', rev: 7, supplierId: 's1', date: '2026-12-01', direction: 'pay', method: 'نقدي', amount: 250.5, invoiceId: 'i1', transferRef: '', chequeBank: '', chequeDue: '', notes: 'قديمة', extraFields: [{ label: 'أمر شراء', value: 'PO-9' }] };
  let http: HttpTestingController;
  const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
  const open = async () => {
    const f = TestBed.createComponent(PaymentEditComponent), done: string[] = [];
    f.componentRef.setInput('id', 'p1'); f.componentInstance.saved.subscribe((x) => done.push(x));
    const draw = async () => {
      for (let i = 0; i < 3; i++) {
        f.detectChanges(); await settle();
        for (const r of http.match((q) => q.method === 'GET')) {
          const u = r.request.urlWithParams;
          if (u === `${SP}/p1`) r.flush(saved);
          else if (u === `${SP}/balances`) r.flush([{ supplierId: 's1', name: 'حديد', balance: '0' }, { supplierId: 's2', name: 'أسمنت', balance: '0' }]);
          else if (u === `${SP}/open-invoices?supplierId=s1&keep=p1`) r.flush([{ id: 'i1', invoiceNo: 'F-1', date: '2026-11-01', remaining: '900.000000' }]);
          else if (u === `${SP}/open-invoices?supplierId=s2&keep=p1`) r.flush([]);
          else throw new Error('unexpected ' + u);
        }
        await settle(); await f.whenStable();
      }
      f.detectChanges();
    };
    await draw();
    const el = f.nativeElement as HTMLElement, one = (s: string) => el.querySelector<HTMLInputElement>(s)!;
    const set = async (s: string, v: string) => { const x = one(s); x.value = v; x.dispatchEvent(new Event(x.tagName === 'SELECT' ? 'change' : 'input')); await draw(); };
    const send = async () => { one('#peSave').click(); await settle(); return http.expectOne({ method: 'PATCH', url: `${SP}/p1` }); };
    return { one, set, send, draw, done, text: (s: string) => el.querySelector(s)?.textContent!.trim() ?? '' };
  };
  beforeEach(() => { TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] }); http = TestBed.inject(HttpTestingController); });
  afterEach(() => http.verify());

  it('starts on what is saved, sends only what may change, and keeps the extra fields', async () => {
    const w = await open();
    expect(['#peParty', '#peDate', '#peAmount', '#peMethod', '#peInvoice', '#peNotes'].map((s) => w.one(s).value)).toEqual(['s1', '2026-12-01', '250.50', 'نقدي', 'i1', 'قديمة']);
    await w.set('#peAmount', '300'); await w.set('#peNotes', 'بعد التصحيح');
    const r = await w.send();
    expect(r.request.body).toEqual({ rev: 7, supplierId: 's1', date: '2026-12-01', direction: 'pay', method: 'نقدي', amount: '300.00', invoiceId: 'i1', transferRef: '', notes: 'بعد التصحيح', extraFields: [{ label: 'أمر شراء', value: 'PO-9' }] });
    r.flush({}); await w.draw();
    expect(w.done).toEqual(['اتعدّلت الدفعة']);
  });

  it('another supplier drops the invoice of the first one', async () => {
    const w = await open(); await w.set('#peParty', 's2');
    expect(w.one('#peInvoice').value).toBe('');
    const r = await w.send(); expect([r.request.body.supplierId, r.request.body.invoiceId]).toEqual(['s2', '']); r.flush({}); await w.draw();
  });

  it('a cheque needs its number', async () => {
    const w = await open(); await w.set('#peMethod', 'شيك');
    expect([w.text('#peWhy'), w.one('#peSave').disabled]).toEqual(['اكتب رقم الشيك', true]);
    await w.set('#peRef', '77'); await w.set('#peBank', 'بنك مصر');
    const r = await w.send(); expect(r.request.body).toMatchObject({ method: 'شيك', transferRef: '77', chequeBank: 'بنك مصر', chequeDue: '' }); r.flush({}); await w.draw();
  });

  it('more than what is owed waits for an explicit advance', async () => {
    const w = await open(); await w.set('#peInvoice', ''); await w.set('#peAmount', '5000');
    (await w.send()).flush({ statusCode: 409, code: 'OVER_BALANCE', message: 'المبلغ أكبر من المستحق للمورد' }, { status: 409, statusText: 'Conflict' }); await w.draw();
    expect([w.text('#peError'), w.text('#peWhy')]).toEqual(['المبلغ أكبر من المستحق للمورد', 'وافق على تسجيل الزيادة دفعة مقدمة أو قلّل المبلغ']);
    w.one('#peAdvance').click(); await w.draw();
    const r = await w.send(); expect(r.request.body).toMatchObject({ amount: '5000.00', invoiceId: '', advance: true }); r.flush({}); await w.draw();
  });
});
