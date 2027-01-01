import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { SessionService } from '../core/session.service';
import { CollectStart, CollectWindowComponent } from './collect-window.component';

/** نافذة التحصيل: من عميل بكل الطرق على مستند أو على الحساب أو دفعة مقدمة، واسترداد من مورد أو مقاول أو شخص عليه سلفة */
describe('collect window', () => {
  const doc = (kind: string, partyId: string, ref: string, amount: string, date: string, more: object = {}) => ({ group: 'clients', kind, kindLabel: kind, partyId, partyName: partyId, partyCode: '', project: null, ref, date, amount, age: 1, bucket: 'd30',
    action: { type: 'client-collection', customerId: partyId, certificateId: kind === 'certificate' ? `id-${ref}` : null, revenueInvoiceId: kind === 'revenue' ? `id-${ref}` : null }, ...more });
  const OPEN = [doc('opening', 'c2', '—', '700.000000', '1900-01-01'), doc('certificate', 'c1', 'CC-1', '1000.000000', '2026-10-01'), doc('revenue', 'c1', 'RI-1', '250.500000', '2026-11-01'), doc('bounced', 'c1', 'شيك 77', '40.000000', '2026-12-01'),
    doc('advance-missing', 'c4', '—', '120.000000', '2027-01-01', { action: { type: 'client-collection', customerId: 'c4', certificateId: null, revenueInvoiceId: null, method: 'دفعة مقدمة' } })];
  const lent = (id: string, name: string, personType: string, advance: string, amount: string) => doc(personType, id, `W-${id}`, amount, '2026-12-01', { group: 'advances', partyName: name, partyCode: `W-${id}`, advance, parts: [], action: { type: 'dues-refund', personType, personId: id } });
  const ahead = (type: string, id: string, name: string, amount: string, projectId: string | null) => doc('prepaid', id, 'SCP-1', amount, '2026-12-01', { group: 'prepaid', partyName: name, action: type === 'sub-refund' ? { type, subcontractorId: id, paymentId: 'x' } : { type, supplierId: id, paymentId: 'x' }, projectId });
  // نفس رقم العميل c1 على عامل ومورد: كل نوع بياخد بتاعه بس
  const BACK = [lent('w1', 'عامل أول', 'worker', '600.000000', '250.000000'), lent('w2', 'عامل تاني', 'worker', '400.000000', '0.000000'), lent('m1', 'لودر', 'equipment', '0.000000', '80.000000'), lent('c1', 'عامل برقم عميل', 'worker', '5.000000', '5.000000'),
    ahead('sub-refund', 'b1', 'مقاول أول', '90.000000', 'p1'), ahead('sub-refund', 'b1', 'مقاول أول', '10.000000', 'p1'), ahead('supplier-refund', 'c1', 'مورد برقم عميل', '900.000000', null)];
  let http: HttpTestingController, allowed: string[];
  const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  const open = async (start: CollectStart = {}) => {
    const f = TestBed.createComponent(CollectWindowComponent), saved: string[] = [];
    f.componentRef.setInput('start', start); f.componentInstance.saved.subscribe((x) => saved.push(x));
    const draw = async () => { await settle(); f.detectChanges(); await f.whenStable(); f.detectChanges(); };
    // القوايم بتتحمّل حسب النوع: العميل من صفحة التحصيلات والمفتوح عليه، والمورد من أرصدة الموردين
    const answer = async () => {
      for (let i = 0; i < 3; i++) {
        for (const r of http.match((q) => q.method === 'GET')) {
          const u = r.request.urlWithParams;
          if (u === '/api/v1/gl/treasuries/options') r.flush({ rows: [{ id: 't1', code: 'C', name: 'الخزنة', kind: 'cash', kindLabel: '', available: '10.000000' }, { id: 't2', code: 'B', name: 'البنك', kind: 'bank', kindLabel: '', available: '20.000000' }] });
          else if (u === '/api/v1/client-collections/options') r.flush({ customers: [{ id: 'c1', name: 'شركة النيل' }, { id: 'c2', name: 'الواحة' }, { id: 'c3', name: 'الأفق' }, { id: 'c4', name: 'المدينة' }], projects: [{ id: 'p1', name: 'برج 1' }], certificates: [], treasuries: [] });
          else if (u === '/api/v1/gl/open-items?side=receivable&month=last') r.flush({ month: '2026-12', rows: [...OPEN, ...BACK] });
          else if (u.startsWith('/api/v1/client-collections/closing')) r.flush({ code: 'CC-1', remaining: '1200.000000', withheld: '0', kinds: [{ id: 'write-off', label: 'ديون معدومة', blocked: false, reason: '' }] });
          else if (u === '/api/v1/supplier-payments/balances') r.flush([{ supplierId: 's1', name: 'حديد', balance: '-500.000000' }, { supplierId: 's2', name: 'أسمنت', balance: '300.000000' }]);
          else throw new Error('unexpected ' + u);
        }
        await draw();
      }
    };
    f.detectChanges(); await answer();
    const el = f.nativeElement as HTMLElement, input = (id: string) => el.querySelector<HTMLInputElement>(id)!;
    const text = (id: string) => el.querySelector(id)?.textContent!.replace(/\s+/g, ' ').trim() ?? '';
    const type = async (id: string, v: string) => { const x = input(id); x.value = v; x.dispatchEvent(new Event('input')); await answer(); };
    const pick = async (id: string, v: string) => { const x = el.querySelector<HTMLSelectElement>(id)!; x.value = v; if (x.value !== v) throw new Error(`no option ${v} in ${id}`); x.dispatchEvent(new Event('change')); await answer(); };
    const options = (id: string) => [...el.querySelectorAll(`${id} option`)].map((o) => o.textContent!.replace(/\s+/g, ' ').trim());
    const save = async (url: string, reply: object = { id: 'x1' }) => { input('#cwSave').click(); await settle(); const r = http.expectOne({ method: 'POST', url }), body = r.request.body as Record<string, unknown>; r.flush(reply); await draw(); return body; };
    return { f, el, saved, input, text, type, pick, options, save, value: (id: string) => input(id)?.value, why: () => text('#cwWhy') };
  };
  beforeEach(() => {
    allowed = ['clients.collections', 'ledger.payments', 'subcontractors.home', 'workerDues'];
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), { provide: SessionService, useValue: { me: () => ({ docActions: {} }), can: (p: string) => allowed.includes(p) } }] });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('from the row of a client it starts on the oldest document with what is really open on it, and saves by cash', async () => {
    const w = await open({ kind: 'client', party: 'c1' });
    expect(w.options('#cwDoc')).toEqual(['CC-1 — الباقي 1,000.00', 'RI-1 — الباقي 250.50', 'على الحساب (من غير مستند)', 'دفعة مقدمة على شغل جاي']);
    expect([w.value('#cwDoc'), w.value('#cwAmount'), w.text('#cwDueLine')]).toEqual(['id-CC-1', '1000.00', 'المفتوح عليه كله: 1,290.50.']);
    // المستخلص نفسه باقيه 1200، بس العميل دافع 200 على الحساب: المقترح هو اللي عليه فعلًا
    expect(w.text('#cwHint')).toBe('الباقي على CC-1 نفسه 1,200.00، منهم 200.00 العميل دافعهم على الحساب قبل كده.');
    expect(w.why()).toBe('');
    const today = w.value('#cwDate'), body = await w.save('/api/v1/client-collections');
    expect(body).toEqual({ customerId: 'c1', certificateId: 'id-CC-1', collectionDate: today, amount: '1000.00', method: 'نقدي', treasuryId: 't1' });
    expect(w.saved).toEqual(['اتسجّل تحصيل 1,000.00 ج.م من شركة النيل في الخزنة']);
  });

  it('starts on the document it was opened from', async () => {
    const w = await open({ kind: 'client', party: 'c1', revenueInvoiceId: 'id-RI-1' });
    expect([w.value('#cwDoc'), w.value('#cwAmount')]).toEqual(['id-RI-1', '250.50']);
    expect(await w.save('/api/v1/client-collections')).toMatchObject({ revenueInvoiceId: 'id-RI-1', amount: '250.50' });
  });

  it('a cheque asks for its number, takes no treasury, and carries its bank and due date', async () => {
    const w = await open({ kind: 'client', party: 'c1', method: 'شيك' });
    expect([w.value('#cwMethod'), w.el.querySelector('#cwTreasury'), w.why()]).toEqual(['شيك', null, 'اكتب رقم الشيك']);
    await w.type('#cwRef', ' 1234 '); await w.type('#cwBank', 'بنك مصر'); await w.type('#cwDue', '2027-03-01');
    const { collectionDate, ...body } = await w.save('/api/v1/client-collections');
    expect(collectionDate).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(body).toEqual({ customerId: 'c1', certificateId: 'id-CC-1', amount: '1000.00', method: 'شيك', refNo: '1234', chequeBank: 'بنك مصر', chequeDue: '2027-03-01' });
    expect(w.saved).toEqual(['اتسجّل شيك 1234 بمبلغ 1,000.00 ج.م من شركة النيل، ومستني التحصيل من البنك']);
  });

  it('a transfer goes to a bank, cash goes to a safe', async () => {
    const w = await open({ kind: 'client', party: 'c1' });
    expect(w.options('#cwTreasury')).toEqual(['اختار…', 'الخزنة — المتاح 10.00']);
    await w.pick('#cwMethod', 'تحويل بنكي');
    expect(w.options('#cwTreasury')).toEqual(['اختار…', 'البنك — المتاح 20.00']);
    expect(await w.save('/api/v1/client-collections')).toMatchObject({ method: 'تحويل بنكي', treasuryId: 't2' });
  });

  it('without a document: the opening balance is collected on account, and more than the debt is said before saving', async () => {
    const w = await open({ kind: 'client', party: 'c2' });
    expect([w.value('#cwDoc'), w.value('#cwAmount'), w.text('#cwHint')]).toEqual(['account', '700.00', 'التحصيل هيتسجّل على حساب العميل، وبيقفل الأقدم الأول.']);
    await w.type('#cwAmount', '900');
    expect(w.text('#cwHint')).toBe('المفتوح عليه 700.00 بس: الزيادة 200.00 هتتسجّل رصيد له عندنا، وتتخصم من مستخلصاته الجاية.');
    await w.pick('#cwProject', 'p1');
    const { collectionDate, ...body } = await w.save('/api/v1/client-collections');
    expect(body).toEqual({ customerId: 'c2', projectId: 'p1', amount: '900.00', method: 'نقدي', treasuryId: 't1' });
  });

  it('an advance on coming work is a kind of its own, and cannot come by cheque', async () => {
    const w = await open({ kind: 'client', party: 'c3', method: 'شيك' });
    await w.pick('#cwDoc', 'advance'); await w.type('#cwAmount', '5000');
    expect([w.options('#cwMethod'), w.value('#cwMethod')]).toEqual([['نقدي', 'تحويل بنكي'], 'نقدي']);
    expect(w.text('#cwHint')).toBe('الدفعة المقدمة بتتسجّل التزام للعميل لحد ما تتخصم من مستخلصاته.');
    const { collectionDate, ...body } = await w.save('/api/v1/client-collections');
    expect(body).toEqual({ customerId: 'c3', amount: '5000.00', method: 'دفعة مقدمة', treasuryId: 't1' });
  });

  it('less than the certificate can close the difference on a chosen account, more than it is refused before sending', async () => {
    const w = await open({ kind: 'client', party: 'c1' });
    await w.type('#cwAmount', '1200.01');
    expect(w.why()).toBe('المبلغ أكبر من الباقي على CC-1 (1,200.00)');
    await w.type('#cwAmount', '1150'); await w.pick('#cdMode', 'close');
    expect(w.why()).toBe('اختار الفرق هيتقفل على إيه');
    await w.pick('#cdKind', 'write-off');
    expect(await w.save('/api/v1/client-collections')).toMatchObject({ amount: '1150.00', differenceKind: 'write-off', difference: '50.00' });
  });

  it('money back from a supplier is recorded on their account, with a word on what they hold for us', async () => {
    const w = await open({ kind: 'supplier', party: 's1' });
    expect([w.value('#cwKind'), w.el.querySelector('#cwDoc'), w.options('#cwMethod'), w.value('#cwAmount')]).toEqual(['supplier', null, ['نقدي', 'تحويل بنكي'], '500.00']);
    expect(w.text('#cwDueLine')).toBe('لينا عنده 500.00 تحت الحساب.');
    await w.type('#cwAmount', '600');
    expect(w.text('#cwHint')).toBe('المبلغ أكبر من اللي لينا عنده: 100.00 هتتسجّل مستحقة للمورد.');
    const { date, ...body } = await w.save('/api/v1/supplier-payments');
    expect(date).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(body).toEqual({ supplierId: 's1', direction: 'collect', general: true, method: 'نقدي', amount: '600.00', transferRef: '', treasuryId: 't1' });
    expect(w.saved).toEqual(['اتسجّل استرداد 600.00 ج.م من حديد في الخزنة']);
  });

  it('a supplier we owe holds nothing for us: no amount is proposed', async () => {
    const w = await open({ kind: 'supplier', party: 's2' });
    expect([w.value('#cwAmount'), w.text('#cwDueLine'), w.why()]).toEqual(['', 'له عندنا 300.00، والمبلغ اللي هيرجّعه بيزوّد المستحق له.', 'اكتب المبلغ']);
  });

  it('a person gives back what is over his dues; more is possible up to the whole advance, and no further', async () => {
    const w = await open({ kind: 'worker', party: 'w1' });
    expect([w.value('#cwKind'), w.options('#cwParty'), w.options('#cwMethod')]).toEqual(['worker', ['اختار من القايمة', 'عامل أول — عليه سلفة 600.00', 'عامل تاني — عليه سلفة 400.00', 'عامل برقم عميل — عليه سلفة 5.00'], ['نقدي', 'تحويل بنكي']]);
    expect([w.value('#cwAmount'), w.text('#cwDueLine')]).toEqual(['250.00', 'رصيد السلفة 600.00: مستحقاته هتغطّي منه 350.00، والباقي عليه 250.00. ينفع يرجّع لحد 600.00.']);
    await w.type('#cwAmount', '600.01');
    expect(w.why()).toBe('أكتر مبلغ ينفع يرجّعه 600.00');
    await w.type('#cwAmount', '600'); await w.type('#cwNotes', 'رجّع السلفة');
    const { date, ...body } = await w.save('/api/v1/dues/refunds', { ids: ['r1'], total: '600.00' });
    expect(date).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(body).toEqual({ personType: 'worker', personId: 'w1', amount: '600.00', method: 'نقدي', treasuryId: 't1', notes: 'رجّع السلفة' });
    expect(w.saved).toEqual(['اتسجّل استرداد 600.00 ج.م من عامل أول في الخزنة']);
  });

  it('an advance the dues already cover may still come back whole, by bank transfer', async () => {
    const w = await open({ kind: 'worker', party: 'w2', method: 'تحويل بنكي' });
    expect([w.value('#cwAmount'), w.text('#cwDueLine')]).toEqual(['400.00', 'رصيد السلفة 400.00: مستحقاته هتغطّيه بالكامل، ولو رجّعه دلوقتي مش هيتخصم منه حاجة.']);
    await w.type('#cwRef', 'TR-9');
    const { date, ...body } = await w.save('/api/v1/dues/refunds', { ids: ['r1', 'r2'] });
    expect(body).toEqual({ personType: 'worker', personId: 'w2', amount: '400.00', method: 'تحويل بنكي', treasuryId: 't2', reference: 'TR-9' });
  });

  it('a machine paid more than its rent gives back the difference', async () => {
    const w = await open({ kind: 'equipment' });
    expect(w.options('#cwParty')).toEqual(['اختار من القايمة', 'لودر — عليه 80.00 زيادة']);
    await w.pick('#cwParty', 'm1');
    expect([w.value('#cwAmount'), w.text('#cwDueLine')]).toEqual(['80.00', 'واخد 80.00 زيادة عن مستحقه.']);
  });

  it('a subcontractor gives back what was paid ahead, on the same project', async () => {
    const w = await open({ kind: 'subcontractor', party: 'b1' });
    expect([w.options('#cwParty'), w.value('#cwAmount'), w.text('#cwDueLine')]).toEqual([['اختار من القايمة', 'مقاول أول — لينا عنده 100.00'], '100.00', 'لينا عنده 100.00، وبتتخصم من مستخلصه الجاي لو مااستردتهاش.']);
    await w.type('#cwAmount', '100.01');
    expect(w.why()).toBe('أكتر مبلغ ينفع يرجّعه 100.00');
    await w.type('#cwAmount', '60'); await w.pick('#cwMethod', 'تحويل بنكي'); await w.type('#cwRef', 'TR-1');
    const { date, ...body } = await w.save('/api/v1/subcontractors/payments');
    expect(body).toEqual({ subcontractorId: 'b1', kind: 'refund', amount: '60.00', method: 'تحويل بنكي', treasuryId: 't2', transferRef: 'TR-1', projectId: 'p1' });
    expect(w.saved).toEqual(['اتسجّل استرداد 60.00 ج.م من مقاول أول في البنك']);
  });

  it('nobody to collect from is said in words', async () => {
    const w = await open({ kind: 'driver' });
    expect([w.options('#cwParty'), w.why()]).toEqual([['مفيش حد من النوع ده عليه فلوس'], 'اختار الاسم']);
  });

  it('a client who took an advance deduction before paying it is collected as an advance', async () => {
    const w = await open({ kind: 'client', party: 'c4' });
    expect([w.value('#cwDoc'), w.value('#cwAmount')]).toEqual(['advance', '120.00']);
    expect(await w.save('/api/v1/client-collections')).toMatchObject({ customerId: 'c4', amount: '120.00', method: 'دفعة مقدمة' });
  });

  it('shows only what the user may record', async () => {
    allowed = ['clients.collections'];
    expect((await open()).el.querySelector('#cwKind')).toBeNull();
    allowed = ['clients.collections', 'workerDues'];
    expect((await open()).options('#cwKind')).toEqual(['عميل', 'موظف (استرداد سلفة)', 'عامل (استرداد سلفة)', 'مشرف (استرداد سلفة)', 'سائق (استرداد سلفة)', 'معدة مؤجرة (استرداد زيادة)']);
  });

  it('a user of supplier payments only gets the supplier side', async () => {
    allowed = ['ledger.payments'];
    const w = await open({ kind: 'client', party: 'c1' });
    expect([w.el.querySelector('#cwKind'), w.options('#cwParty')]).toEqual([null, ['اختار من القايمة', 'حديد — لينا عنده 500.00', 'أسمنت — له 300.00']]);
  });

  it('keeps the words of the server when it refuses, and stays open', async () => {
    const w = await open({ kind: 'client', party: 'c2' });
    w.input('#cwSave').click(); await settle();
    http.expectOne('/api/v1/client-collections').flush({ statusCode: 409, code: 'PERIOD_CLOSED', message: 'الفترة مقفولة' }, { status: 409, statusText: 'Conflict' });
    await settle(); w.f.detectChanges();
    expect([w.text('#cwError'), w.saved]).toEqual(['الفترة مقفولة', []]);
  });
});
