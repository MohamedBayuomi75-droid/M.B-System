import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { SessionService } from '../core/session.service';
import { PayStart, PayWindowComponent } from './pay-window.component';

/** «سداد الآن» للمورد: المقترح هو الصافي بعد الدفعات اللي على الحساب، والزيادة بتتسجّل بتأكيد صريح بس */
describe('pay window: supplier', () => {
  const doc = (kind: string, invoiceId: string | null, ref: string, amount: string, remaining = amount) => ({ kind, invoiceId, ref, date: '2027-01-05', dueDate: null, amount, remaining });
  const DUE: Record<string, object> = {
    // فاتورة 3000 ومدفوع 1175.30 على الحساب
    s1: { supplierId: 's1', name: 'حديد', net: '1824.700000', onAccount: '1175.300000', docs: [doc('supplier', 'i1', 'F-1', '1824.700000', '3000.000000')] },
    s2: { supplierId: 's2', name: 'أسمنت', net: '1700.000000', onAccount: '0.000000', docs: [doc('opening', null, '—', '200.000000'), doc('supplier', 'i2', 'F-2', '1000.000000'), doc('supplier', 'i3', 'F-3', '500.000000')] },
    s3: { supplierId: 's3', name: 'سباكة', net: '-50.000000', onAccount: '0.000000', docs: [] },
  };
  let http: HttpTestingController;
  const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  const open = async (start: PayStart) => {
    const f = TestBed.createComponent(PayWindowComponent);
    f.componentRef.setInput('start', start);
    f.detectChanges();
    http.expectOne('/api/v1/gl/treasuries/options').flush({ rows: [{ id: 't1', code: 'C', name: 'الخزنة', kind: 'cash', kindLabel: '', available: '99999999.000000' }] });
    http.expectOne('/api/v1/supplier-payments/balances').flush([{ supplierId: 's1', name: 'حديد', balance: '1824.700000' }, { supplierId: 's2', name: 'أسمنت', balance: '1700.000000' }, { supplierId: 's3', name: 'سباكة', balance: '-50.000000' }]);
    await settle(); f.detectChanges();
    if (start.party) http.expectOne(`/api/v1/supplier-payments/due/${start.party}`).flush(DUE[start.party]!);
    await settle(); f.detectChanges(); await f.whenStable(); f.detectChanges();
    const el = f.nativeElement as HTMLElement, input = (id: string) => el.querySelector<HTMLInputElement>(id)!;
    const type = async (id: string, v: string) => { const x = input(id); x.value = v; x.dispatchEvent(new Event('input')); f.detectChanges(); await f.whenStable(); f.detectChanges(); };
    const save = async () => {
      f.componentInstance.save();
      const req = http.expectOne('/api/v1/supplier-payments'), body = req.request.body as Record<string, unknown>;
      req.flush({ id: 'pay1' }); await settle();
      return { amount: body['amount'], allocations: body['allocations'], general: body['general'], advance: body['advance'] };
    };
    return { f, el, input, type, save, why: () => f.componentInstance.why(), rows: () => [...el.querySelectorAll('#pwInvoices tbody tr')].map((r) => r.textContent!.replace(/\s+/g, ' ').trim()) };
  };
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), { provide: SessionService, useValue: { me: () => ({ docActions: {} }), can: (p: string) => p === 'ledger.payments' } }] });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('opened from the party row, it proposes the net after on-account payments, not the whole invoice', async () => {
    const w = await open({ kind: 'supplier', party: 's1', all: true });
    expect(w.input('#pwAmount').value).toBe('1824.70');
    expect(w.rows()[0]).toContain('1,824.70');
    expect(w.why()).toBe('');
    expect(await w.save()).toEqual({ amount: '1824.70', allocations: [{ invoiceId: 'i1', amount: '1824.70' }], general: undefined, advance: undefined });
  });

  it('the opening balance is part of the net and goes on account, the invoices take their own share', async () => {
    const w = await open({ kind: 'supplier', party: 's2', all: true });
    expect(w.input('#pwAmount').value).toBe('1700.00');
    expect(await w.save()).toEqual({ amount: '1700.00', allocations: [{ invoiceId: 'i2', amount: '1000.00' }, { invoiceId: 'i3', amount: '500.00' }], general: undefined, advance: undefined });
  });

  it('opened from one invoice, it proposes that invoice only', async () => {
    const w = await open({ kind: 'supplier', party: 's2', invoiceId: 'i3' });
    expect(w.input('#pwAmount').value).toBe('500.00');
    expect((await w.save()).allocations).toEqual([{ invoiceId: 'i3', amount: '500.00' }]);
  });

  it('more than the net waits for an explicit advance', async () => {
    const w = await open({ kind: 'supplier', party: 's1', all: true });
    await w.type('#pwAmount', '3000000');
    expect(w.why()).toBe('وافق على تسجيل الزيادة دفعة مقدمة أو قلّل المبلغ');
    expect(w.el.querySelector<HTMLButtonElement>('#pwSave')!.disabled).toBe(true);
    expect(w.el.querySelector('.pay-adv')!.textContent).toContain('2,998,175.30');
    w.input('#pwAdvance').click(); w.f.detectChanges(); await w.f.whenStable(); w.f.detectChanges();
    expect(w.why()).toBe('');
    expect(await w.save()).toEqual({ amount: '3000000.00', allocations: [{ invoiceId: 'i1', amount: '1824.70' }], general: undefined, advance: true });
    // تغيير المبلغ بعد الموافقة بيرجّع السؤال
    await w.type('#pwAmount', '4000000');
    expect(w.why()).toBe('وافق على تسجيل الزيادة دفعة مقدمة أو قلّل المبلغ');
  });

  it('a supplier who already holds money of ours: everything is an advance', async () => {
    const w = await open({ kind: 'supplier', party: 's3' });
    await w.type('#pwAmount', '10');
    expect(w.why()).toBe('وافق على تسجيل الزيادة دفعة مقدمة أو قلّل المبلغ');
    w.f.componentInstance.pickMove('advance'); w.f.detectChanges(); await w.f.whenStable(); w.f.detectChanges();
    await w.type('#pwAmount', '10');
    // «دفعة مقدمة» اختيار صريح في نفسه
    expect(w.why()).toBe('');
    expect(await w.save()).toEqual({ amount: '10.00', allocations: undefined, general: true, advance: true });
  });
});

/** مقاول الباطن: المستحق والمحتجز كل واحد بحدّه، والزيادة عن المستحق دفعة مقدمة بموافقة صريحة بس */
describe('pay window: subcontractor', () => {
  let http: HttpTestingController;
  const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  const open = async (start: PayStart) => {
    const f = TestBed.createComponent(PayWindowComponent), saved: string[] = [];
    f.componentRef.setInput('start', start); f.componentInstance.saved.subscribe((x) => saved.push(x));
    const draw = async () => { await settle(); f.detectChanges(); await f.whenStable(); f.detectChanges(); };
    f.detectChanges();
    http.expectOne('/api/v1/gl/treasuries/options').flush({ rows: [{ id: 't1', code: 'C', name: 'الخزنة', kind: 'cash', kindLabel: '', available: '99999999.000000' }, { id: 't2', code: 'B', name: 'البنك', kind: 'bank', kindLabel: '', available: '99999999.000000' }] });
    http.expectOne('/api/v1/subcontractors/parties').flush([{ id: 'b1', name: 'مقاول أول', due: '1800.000000', retentionDue: '200.000000' }, { id: 'b2', name: 'مقاول مقدم', due: '-500.000000', retentionDue: '0.000000' }]);
    http.expectOne('/api/v1/subcontractors/contracts').flush([{ subcontractorId: 'b1', projectId: 'p1' }, { subcontractorId: 'b1', projectId: 'p2' }]);
    http.expectOne('/api/v1/subcontractors/options').flush({ projects: [{ id: 'p1', name: 'برج 1' }, { id: 'p2', name: 'برج 2' }] });
    await draw(); await draw();
    const el = f.nativeElement as HTMLElement, input = (id: string) => el.querySelector<HTMLInputElement>(id)!;
    const fire = async (id: string, v: string, e: string) => { const x = input(id); x.value = v; x.dispatchEvent(new Event(e)); await draw(); };
    const save = async () => { f.componentInstance.save(); const r = http.expectOne('/api/v1/subcontractors/payments'), { date, ...body } = r.request.body as Record<string, unknown>; r.flush({ id: 'sp1' }); await draw(); return body; };
    return { f, el, input, draw, save, saved, type: (id: string, v: string) => fire(id, v, 'input'), pick: (id: string, v: string) => fire(id, v, 'change'), why: () => f.componentInstance.why(), text: (id: string) => el.querySelector(id)?.textContent!.replace(/\s+/g, ' ').trim() ?? '' };
  };
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), { provide: SessionService, useValue: { me: () => ({ docActions: {} }), can: (p: string) => p === 'subcontractors.home' } }] });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('the amount of the certificate it was opened from, on its project', async () => {
    const w = await open({ kind: 'subcontractor', party: 'b1', amount: '750.000000', projectId: 'p2' });
    expect([w.input('#pwMove').value, w.input('#pwAmount').value, w.input('#pwProject').value, w.why()]).toEqual(['due', '750.00', 'p2', '']);
    expect(await w.save()).toEqual({ subcontractorId: 'b1', kind: 'pay', amount: '750.00', method: 'نقدي', projectId: 'p2', treasuryId: 't1' });
  });

  it('«رد المحتجز» opens on the held money, and never pays more than is held', async () => {
    const w = await open({ kind: 'subcontractor', party: 'b1', move: 'retention' });
    expect([w.input('#pwMove').value, w.input('#pwAmount').value]).toEqual(['retention', '200.00']);
    await w.type('#pwAmount', '200.01');
    expect([w.why(), w.text('#pwLimit'), w.el.querySelector('#pwAdvance')]).toEqual(['المبلغ أكبر من الباقي', 'المبلغ أكبر من المحتجز له (200.00).', null]);
    await w.type('#pwAmount', '150');
    expect(await w.save()).toEqual({ subcontractorId: 'b1', kind: 'retention', amount: '150.00', method: 'نقدي', treasuryId: 't1' });
  });

  it('more than the due waits for an explicit advance, by cheque too', async () => {
    const w = await open({ kind: 'subcontractor', party: 'b1' });
    await w.type('#pwAmount', '2000'); await w.pick('#pwMethod', 'شيك'); await w.type('#pwRef', '77');
    expect([w.why(), w.el.querySelector('#pwLimit'), w.text('.pay-adv')]).toEqual(['وافق على تسجيل الزيادة دفعة مقدمة أو قلّل المبلغ', null, 'سجّل الزيادة دفعة مقدمة على حساب مقاول أول (200.00)، وتتخصم من مستخلصه الجاي.']);
    w.input('#pwAdvance').click(); await w.draw();
    expect(w.why()).toBe('');
    expect(await w.save()).toEqual({ subcontractorId: 'b1', kind: 'pay', amount: '2000.00', method: 'شيك', transferRef: '77', treasuryId: 't2', advance: true });
  });

  it('who already holds money of ours is said so, and nothing is proposed', async () => {
    const w = await open({ kind: 'subcontractor', party: 'b2' });
    expect([w.input('#pwAmount').value, w.text('#pwDueLine')]).toEqual(['', 'مالوش مستحق دلوقتي، وعنده 500.00 تحت الحساب بتتخصم من مستخلصه الجاي. المحتجز: 0.00.']);
    await w.type('#pwAmount', '100');
    expect([w.why(), w.text('.pay-adv').includes('(100.00)'), w.text('#pwSum')]).toEqual(['وافق على تسجيل الزيادة دفعة مقدمة أو قلّل المبلغ', true, 'المبلغ100.00تحت الحساب عنده بعد الدفع600.00المتاح في الخزنة بعد الدفع99,999,899.00']);
  });
});
