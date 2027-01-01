import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { SessionService } from '../core/session.service';
import { OpenItemsComponent } from './open-items.page';

/** «علينا» و«لنا»: كل فئات الالتزامات والحقوق بشهر واحد، سطر واحد لكل جهة أو مستند مستند، والدفع والتحصيل والاسترداد من السطر نفسه */
describe('open items', () => {
  type Row = Record<string, unknown>;
  const doc = (group: string, kind: string, partyId: string, partyName: string, ref: string, amount: string, age: number, bucket: string, action: object, more: Row = {}): Row => ({ group, kind, kindLabel: kind, partyId, partyName, partyCode: `K-${partyId}`, projectId: null, project: null, ref, date: '2026-10-01', dueDate: null, amount, age, bucket, overdue: false, action, ...more });
  const invoice = (id: string, name: string, ref: string, amount: string, age: number, bucket: string, more: Row = {}) => doc('suppliers', 'supplier', id, name, ref, amount, age, bucket, { type: 'supplier-payment', supplierId: id, invoiceId: `i-${ref}` }, { kindLabel: 'فاتورة مورد', ...more });
  const worker = doc('people', 'worker', 'w1', 'عامل أول', 'W-1', '900.000000', 61, 'd90', { type: 'dues', personType: 'worker', personId: 'w1' }, { parts: [{ bucket: 'd90', amount: '600.000000' }, { bucket: 'd30', amount: '300.000000' }] });
  const sub = (type: string, ref: string, amount: string, age: number, bucket: string, more: Row = {}) => doc('subs', 'sub', 'b1', 'مقاول أول', ref, amount, age, bucket, { type, subcontractorId: 'b1', projectId: 'p1' }, { project: 'p1', ...more });
  const PAYABLE = [invoice('s1', 'مصنع الحديد', 'F-1', '100.000000', 107, 'over', { project: 'p1' }), invoice('s2', 'أسمنت', 'C-1', '80.000000', 80, 'd90', { project: 'p2' }), worker, invoice('s1', 'مصنع الحديد', 'F-2', '50.250000', 40, 'd60')];
  const P_GROUPS = ['suppliers', 'subs', 'assets', 'expenses', 'people', 'clientAdvances'], R_GROUPS = ['clients', 'retention', 'advances', 'prepaid'];
  const sums = (rows: Row[]) => { const t: Record<string, number> = { total: 0, d30: 0, d60: 0, d90: 0, over: 0 }; for (const r of rows) for (const p of (r['parts'] as Row[]) ?? [r]) { t['total'] += Number(p['amount']); t[String(p['bucket'])] += Number(p['amount']); } return Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v.toFixed(6)])); };
  const reply = (rows: Row[], more: Row = {}) => { const held = (more['held'] as Row[]) ?? []; return { side: 'payable', month: '2027-01', last: '2027-01', label: 'يناير 2027', asOf: '2027-01-31', ageAt: '2027-01-05', groups: more['side'] === 'receivable' ? R_GROUPS : P_GROUPS, rows, totals: sums(rows), overdue: '0.000000', held, heldTotal: held.reduce((a, h) => a + Number(h['amount']), 0).toFixed(6), projects: [{ id: 'p1', name: 'برج النيل' }, { id: 'p2', name: 'مول الواحة' }], ...more }; };

  let http: HttpTestingController, allowed: string[];
  const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
  const asked = (side: string, month: string) => http.expectOne(`/api/v1/gl/open-items?side=${side}&month=${month}`);
  const open = async (data: ReturnType<typeof reply>, set: Record<string, unknown> = {}) => {
    const f = TestBed.createComponent(OpenItemsComponent), pays: unknown[] = [], collects: unknown[] = [], views: unknown[] = [];
    for (const [k, v] of Object.entries({ side: data.side, ...set })) f.componentRef.setInput(k, v);
    f.componentInstance.pay.subscribe((x) => pays.push(x)); f.componentInstance.collect.subscribe((x) => collects.push(x)); f.componentInstance.view.subscribe((x) => views.push(x));
    const draw = async () => { await settle(); f.detectChanges(); await f.whenStable(); f.detectChanges(); };
    f.detectChanges(); asked(data.side, 'last').flush(data); await draw();
    const el = f.nativeElement as HTMLElement, clean = (x: Element) => x.textContent!.replace(/\s+/g, ' ').trim();
    const all = (sel: string) => [...el.querySelectorAll(sel)].map(clean);
    const rows = (table = '#oiTable') => [...el.querySelectorAll(`${table} tbody tr[data-party]`)].map((r) => [...r.children].map(clean));
    const click = async (sel: string, i = 0) => { el.querySelectorAll<HTMLElement>(sel)[i].click(); await draw(); };
    const type = async (sel: string, v: string) => { const x = el.querySelector<HTMLInputElement | HTMLSelectElement>(sel)!; x.value = v; x.dispatchEvent(new Event(x instanceof HTMLSelectElement ? 'change' : 'input')); await draw(); };
    return { f, el, pays, collects, views, draw, all, rows, click, type, text: (sel: string) => all(sel)[0] ?? '', cards: () => all('#oiCards .num') };
  };
  beforeEach(() => {
    allowed = ['ledger.payments', 'ledger.suppliers', 'workerDues', 'clients.collections', 'clients.accounts', 'subcontractors.home', 'expenses', 'gl.assets'];
    TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(), { provide: SessionService, useValue: { me: () => ({ docActions: { pay: true }, permissions: {} }), can: (p: string) => allowed.includes(p) } }] });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('one row for each party: what is open, the oldest amount, what is due and what is held', async () => {
    const w = await open(reply([...PAYABLE, sub('sub-payment', 'SC-1', '1800.000000', 20, 'd30')], { held: [sub('sub-retention', 'SC-1', '200.000000', 20, 'd30', { kind: 'retention' })] }));
    expect(w.all('#oiTable th')).toEqual(['الجهة', 'النوع', 'المفتوح', 'أقدم مبلغ', 'المستحق', 'محتجز ضمان', 'الإجمالي', '']);
    expect(w.rows()).toEqual([['مصنع الحديد', 'مورد', 'فاتورتين', '107 يوم', '150.25', '—', '150.25', 'دفع'], ['أسمنت', 'مورد', 'C-1', '80 يوم', '80.00', '—', '80.00', 'دفع'], ['عامل أول', 'عامل', 'يناير 2027', '61-90 يوم', '900.00', '—', '900.00', 'دفع'], ['مقاول أول', 'مقاول باطن', 'SC-1', '20 يوم', '1,800.00', '200.00', '2,000.00', 'دفع']]);
    expect(w.all('#oiCards .lbl')).toEqual(['الإجمالي', '0-30 يوم', '31-60 يوم', '61-90 يوم', 'أكتر من 90 يوم', 'محتجز ضمان']);
    expect(w.cards()).toEqual(['3,130.25', '2,100.00', '50.25', '680.00', '100.00', '200.00']);
  });

  it('every kind of liability has its button, even with nothing in it', async () => {
    const w = await open(reply(PAYABLE));
    expect(w.all('#oiTypes button')).toEqual(['الكل 3', 'الموردون (2211) 2', 'مقاولو الباطن (2212، 2213) 0', 'أصول ثابتة آجلة (2216) 0', 'مصروفات وتكاليف آجلة 0', 'الأفراد والمعدات المؤجرة 1', 'دفعات مقدمة من العملاء (2241) 0']);
    await w.click('[data-type="suppliers"]');
    // المورد مالوش محتجز: عمود واحد للباقي
    expect([w.all('#oiTable th'), w.rows().map((r) => [r[0], r[4]]), w.cards()]).toEqual([['الجهة', 'النوع', 'المفتوح', 'أقدم مبلغ', 'الباقي', ''], [['مصنع الحديد', '150.25'], ['أسمنت', '80.00']], ['230.25', '0.00', '50.25', '80.00', '100.00']]);
    await w.click('[data-type="assets"]');
    expect([w.rows(), w.text('#oiTable tbody'), w.cards()[0]]).toEqual([[], 'مفيش مبالغ مفتوحة من النوع ده.', '0.00']);
  });

  it('a chosen age keeps only what falls in it; the search narrows the rows and the cards together', async () => {
    const w = await open(reply(PAYABLE));
    await w.click('[data-bucket="d60"]');
    expect([w.all('#oiTable th')[4], w.rows()]).toEqual(['الباقي', [['مصنع الحديد', 'مورد', 'F-2', '40 يوم', '50.25', 'دفع']]]);
    expect(w.cards()[0]).toBe('1,130.25');
    await w.click('[data-bucket="d90"]');
    expect(w.rows().map((r) => [r[0], r[4]])).toEqual([['أسمنت', '80.00'], ['عامل أول', '600.00']]);
    await w.click('#oiCards button');
    for (const q of ['c-1', 'k-s2', 'أسمنت']) { await w.type('#oiQ', q); expect([q, w.rows().map((r) => r[0])]).toEqual([q, ['أسمنت']]); }
    expect(w.cards().slice(0, 5)).toEqual(['80.00', '0.00', '0.00', '80.00', '0.00']);
    await w.type('#oiQ', 'مش موجود');
    expect([w.rows(), w.text('#oiTable tbody')]).toEqual([[], 'مفيش حاجة بالبحث أو الفلتر ده.']);
  });

  it('by project: only its documents, and the money with no project is said, not lost', async () => {
    const w = await open(reply(PAYABLE));
    expect(w.all('#oiProject option')).toEqual(['كل المشروعات', 'برج النيل', 'مول الواحة']);
    await w.type('#oiProject', 'p1');
    expect([w.rows().map((r) => [r[0], r[2], r[6]]), w.cards()[0]]).toEqual([[['مصنع الحديد', 'F-1', '100.00']], '100.00']);
    // عامل أول 900 وفاتورة F-2 من غير مشروع
    expect(w.text('#oiLoose')).toBe('950.25 مالهاش مشروع متسجّل، فمش ظاهرة مع الفلتر ده.');
    await w.type('#oiProject', '');
    expect([w.rows().length, w.el.querySelector('#oiLoose')]).toEqual([3, null]);
  });

  it('document by document, oldest first, each one with its project and its own button', async () => {
    const w = await open(reply([...PAYABLE, sub('sub-payment', 'SC-1', '1800.000000', 20, 'd30')], { held: [sub('sub-retention', 'SC-1', '200.000000', 20, 'd30', { kind: 'retention' })] }));
    await w.click('#oiByDoc');
    expect(w.all('#oiDocs th')).toEqual(['الجهة', 'النوع', 'المستند', 'التاريخ', 'العمر', 'المشروع', 'الباقي', '']);
    expect(w.rows('#oiDocs')).toEqual([
      ['مصنع الحديد', 'فاتورة مورد', 'F-1', '1/10/2026', '107 يوم', 'برج النيل', '100.00', 'دفع'], ['أسمنت', 'فاتورة مورد', 'C-1', '1/10/2026', '80 يوم', 'مول الواحة', '80.00', 'دفع'],
      ['عامل أول', 'worker', 'باقي مستحقاته', '—', '61-90 يوم', '—', '600.00', 'دفع'], ['عامل أول', 'worker', 'باقي مستحقاته', '—', '0-30 يوم', '—', '300.00', 'دفع'], ['مصنع الحديد', 'فاتورة مورد', 'F-2', '1/10/2026', '40 يوم', '—', '50.25', 'دفع'],
      ['مقاول أول', 'sub', 'SC-1', '1/10/2026', '20 يوم', 'برج النيل', '1,800.00', 'دفع'], ['مقاول أول', 'محتجز ضمان أعمال', 'SC-1', '1/10/2026', '20 يوم', 'برج النيل', '200.00', 'رد المحتجز']]);
    await w.type('#oiQ', 'f-2');
    expect(w.rows('#oiDocs').map((r) => r[2])).toEqual(['F-2']);
    await w.click('#oiDocs .oi-pay');
    expect(w.pays).toEqual([{ kind: 'supplier', party: 's1', invoiceId: 'i-F-2' }]);
    await w.click('#oiByParty');
    expect([w.el.querySelector('#oiDocs'), w.rows().map((r) => r[0])]).toEqual([null, ['مصنع الحديد']]);
  });

  it('pays a supplier everything really owed to them, or one invoice from their window', async () => {
    const w = await open(reply(PAYABLE));
    await w.click('[data-party="supplier:s1"] .oi-pay');
    expect(w.pays).toEqual([{ kind: 'supplier', party: 's1', all: true }]);
    await w.click('[data-party="supplier:s1"] .oi-name');
    expect(w.text('#piTitle')).toBe('مصنع الحديد — المفتوح له عندنا');
    expect([...w.el.querySelectorAll('#piTable tbody tr')].map((r) => [r.children[0], r.children[3], r.children[4]].map((x) => x.textContent!.trim()))).toEqual([['F-1', '107 يوم', '100.00'], ['F-2', '40 يوم', '50.25']]);
    expect(w.text('#piTotal')).toBe('150.25');
    await w.click('#piTable .pi-do', 1);
    expect(w.pays[1]).toEqual({ kind: 'supplier', party: 's1', invoiceId: 'i-F-2' });
    expect(w.el.querySelector('#piModal')).toBeNull();
  });

  it('a person is paid from the pay window by name, a creditor with several documents picks one first', async () => {
    const expense = (id: string, ref: string) => doc('expenses', 'expense', id, 'مكتب الشحن', ref, '70.000000', 5, 'd30', { type: 'expense-payment', expenseId: id });
    const w = await open(reply([worker, expense('x1', 'GX-1'), expense('x2', 'GX-2'), sub('sub-payment', 'SC-1', '10.000000', 3, 'd30')]));
    await w.click('[data-party="worker:w1"] .oi-pay');
    await w.click('[data-party="sub:b1"] .oi-pay');
    expect(w.pays).toEqual([{ kind: 'worker', party: 'w1' }, { kind: 'subcontractor', party: 'b1', projectId: 'p1' }]);
    await w.click('[data-party="expense:مكتب الشحن"] .oi-pay');
    expect([w.pays.length, w.el.querySelectorAll('#piTable .pi-do').length]).toEqual([2, 2]);
    await w.click('#piTable .pi-do', 1);
    expect(w.pays[2]).toEqual({ kind: 'expense', party: 'x2' });
  });

  it('a subcontractor: the window splits what may be paid now from what is held, and each has its own button', async () => {
    const w = await open(reply([sub('sub-payment', 'SC-1', '1800.000000', 20, 'd30')], { held: [sub('sub-retention', 'SC-1', '200.000000', 20, 'd30', { kind: 'retention' })] }), { type: 'subs' });
    await w.click('.oi-name');
    expect([...w.el.querySelectorAll('#piTable tbody tr')].map((r) => [r.children[1], r.children[4], r.children[5]].map((x) => x.textContent!.trim()))).toEqual([['sub', '1,800.00', 'دفع'], ['محتجز ضمان أعمال', '200.00', 'رد المحتجز']]);
    expect([w.text('#piTotal'), w.text('#piSplit')]).toEqual(['2,000.00', 'منهم 1,800.00 مستحق دلوقتي، و200.00 محتجز ضمان أعمال.']);
    await w.click('#piTable .pi-do', 1);
    expect(w.pays).toEqual([{ kind: 'subcontractor', party: 'b1', move: 'retention', amount: '200.000000', projectId: 'p1' }]);
    // اللي فاضل له محتجز بس: زرار السطر هو رد المحتجز
    const only = await open(reply([], { held: [sub('sub-retention', 'SC-1', '200.000000', 20, 'd30', { kind: 'retention' })] }));
    expect(only.rows()).toEqual([['مقاول أول', 'مقاول باطن', 'SC-1', '20 يوم', '—', '200.00', '200.00', 'رد المحتجز']]);
    await only.click('.oi-pay');
    expect(only.pays).toEqual([{ kind: 'subcontractor', party: 'b1', move: 'retention', projectId: 'p1' }]);
  });

  it('an asset payment waiting for approval is shown under the balance and cannot be paid again', async () => {
    const w = await open(reply([doc('assets', 'asset', 's9', 'وكيل المعدات', 'FA-1 حفار', '5000.000000', 20, 'd30', { type: 'asset-payment', assetId: 'a1', supplierId: null }, { pending: '5000.000000', available: '0.000000' })]), { type: 'assets' });
    expect(w.rows()).toEqual([['وكيل المعدات', 'مورد أصل ثابت', 'FA-1 حفار', '20 يوم', '5,000.00 منه 5,000.00 بانتظار الاعتماد', '']]);
  });

  const cert = (ref: string, amount: string, age: number, bucket: string) => doc('clients', 'certificate', 'c1', 'شركة النيل', ref, amount, age, bucket, { type: 'client-collection', customerId: 'c1', certificateId: `id-${ref}`, revenueInvoiceId: null }, { kindLabel: 'مستخلص عميل', project: 'p1' });
  const kept = (id: string, name: string, ref: string, amount: string, age: number) => doc('retention', 'retention', id, name, ref, amount, age, age > 90 ? 'over' : 'd60', { type: 'retention', customerId: id, certificateId: `id-${ref}` }, { kindLabel: 'محتجز ضمان أعمال' });
  const lent = (id: string, name: string, personType: string, advance: string, amount: string) => doc('advances', personType, id, name, `W-${id}`, amount, 5, 'd30', { type: 'dues-refund', personType, personId: id }, { advance, kindLabel: 'سلفة', parts: Number(amount) ? [{ bucket: 'd30', amount }] : [] });
  const ahead = (type: string, id: string, name: string, ref: string, amount: string, paymentId: string | null) => doc('prepaid', 'prepaid', id, name, ref, amount, 12, 'd30', { type, ...(type === 'supplier-refund' ? { supplierId: id } : { subcontractorId: id }), paymentId }, { kindLabel: 'دفعة مقدمة' });
  const OURS = () => reply([cert('CC-1', '1000.000000', 107, 'over'), cert('CC-2', '500.000000', 40, 'd60'), lent('w1', 'عامل أول', 'worker', '600.000000', '250.000000'), lent('e1', 'موظف أول', 'employee', '400.000000', '0.000000'), ahead('supplier-refund', 's1', 'مصنع الحديد', 'SP-9', '700.000000', 'pay9'), ahead('sub-refund', 'b1', 'مقاول أول', 'SCP-1', '90.000000', 'sp1')],
    { side: 'receivable', held: [kept('c1', 'شركة النيل', 'CC-2', '300.000000', 40), kept('c2', 'الواحة', 'CC-7', '190.000000', 200)] });

  it('«لنا» covers every right: clients with what they hold, people we lent, and money paid ahead', async () => {
    const w = await open(OURS());
    expect(w.all('#oiTypes button')).toEqual(['الكل 5', 'العملاء — مستخلصات وفواتير توريد 2', 'محتجزات وتأمينات عند العملاء 2', 'سُلف العاملين المفتوحة (1241، 1242) 2', 'دفعات مقدمة لموردين ومقاولين 2']);
    // «الكل»: اللي سلفته أقل من مستحقاته مش مدين، فمش هنا
    expect(w.rows()).toEqual([['شركة النيل', 'عميل', 'مستخلصين', '107 يوم', '1,500.00', '300.00', '1,800.00', 'تحصيل'], ['عامل أول', 'عامل', 'سلفة مفتوحة', '0-30 يوم', '250.00', '—', '250.00', 'استرداد'], ['مصنع الحديد', 'مورد', 'SP-9', '12 يوم', '700.00', '—', '700.00', 'استرداد'],
      ['مقاول أول', 'مقاول باطن', 'SCP-1', '12 يوم', '90.00', '—', '90.00', 'استرداد'], ['الواحة', 'عميل', 'CC-7', '200 يوم', '—', '190.00', '190.00', '']]);
    expect(w.cards()).toEqual(['3,030.00', '1,040.00', '500.00', '0.00', '1,000.00', '490.00']);
    for (const i of [0, 1, 2, 3]) await w.click('.oi-pay', i);
    expect(w.collects).toEqual([{ kind: 'client', party: 'c1' }, { kind: 'worker', party: 'w1' }, { kind: 'supplier', party: 's1' }, { kind: 'subcontractor', party: 'b1' }]);
  });

  it('the money held by clients is a filter of its own, with its ages and how it comes back', async () => {
    const w = await open(OURS(), { type: 'retention' });
    expect([w.all('#oiTable th'), w.rows()]).toEqual([['الجهة', 'النوع', 'المفتوح', 'أقدم مبلغ', 'المحتجز', ''], [['شركة النيل', 'عميل', 'CC-2', '40 يوم', '300.00', ''], ['الواحة', 'عميل', 'CC-7', '200 يوم', '190.00', '']]]);
    expect([w.all('#oiCards .lbl').length, w.cards()]).toEqual([5, ['490.00', '0.00', '300.00', '0.00', '190.00']]);
    await w.click('.oi-name');
    expect([w.text('#piTitle'), w.text('#piHint')]).toEqual(['شركة النيل — المفتوح لنا عنده', 'المحتجز بيرجع بمستخلص ختامي نسبة الاحتجاز فيه صفر: بيدخل ساعتها في المستحق على العميل، وبيتحصّل زي أي مستخلص.']);
    // ونفس الفلوس عمود في «العملاء»
    await w.click('#piClose'); await w.click('[data-type="clients"]');
    expect(w.rows()).toEqual([['شركة النيل', 'عميل', 'مستخلصين', '107 يوم', '1,500.00', '300.00', '1,800.00', 'تحصيل'], ['الواحة', 'عميل', 'CC-7', '200 يوم', '—', '190.00', '190.00', '']]);
    await w.click('[data-bucket="held"]');
    expect([w.all('#oiTable th')[4], w.rows().map((r) => [r[0], r[4], r[5]])]).toEqual(['المحتجز', [['شركة النيل', '300.00', ''], ['الواحة', '190.00', '']]]);
  });

  it('the advances: the balance, what their dues will cover and what is left on them, and taking it back', async () => {
    const w = await open(OURS(), { type: 'advances' });
    expect(w.all('#oiLent th')).toEqual(['الاسم', 'النوع', 'رصيد السلفة', 'هتتخصم من مستحقاته', 'الباقي عليه', '']);
    expect(w.rows('#oiLent')).toEqual([['عامل أول', 'عامل', '600.00', '350.00', '250.00', 'استرداد'], ['موظف أول', 'موظف', '400.00', '400.00', '—', 'استرداد']]);
    expect([w.all('#oiCards .lbl'), w.cards()]).toEqual([['رصيد السلف', 'هتتخصم من المستحقات', 'الباقي عليهم'], ['1,000.00', '750.00', '250.00']]);
    expect([w.el.querySelector('#oiByDoc'), w.el.querySelector('#oiTable')]).toEqual([null, null]);
    await w.type('#oiQ', 'موظف');
    await w.click('.oi-pay');
    expect([w.rows('#oiLent').length, w.collects]).toEqual([1, [{ kind: 'employee', party: 'e1' }]]);
  });

  it('a prepaid supplier: the payment is refunded, or tied to an invoice from its own paper', async () => {
    const w = await open(OURS(), { type: 'prepaid' });
    await w.click('[data-party="supplierBack:s1"] .oi-name');
    expect([w.text('#piTitle'), w.all('#piTable .pi-do'), w.text('#piHint')]).toEqual(['مصنع الحديد — المفتوح لنا عنده', ['ربط بفاتورة'], 'بتتخصم لوحدها من فواتيره الجاية، و«ربط بفاتورة» بيقفل بيها فاتورة بعينها.']);
    await w.click('#piTable .pi-do');
    expect([w.views, w.el.querySelector('#piModal')]).toEqual([[{ type: 'supplier-payment', id: 'pay9' }], null]);
    await w.click('[data-party="subBack:b1"] .oi-name');
    expect([w.all('#piTable .pi-do'), w.text('#piHint')]).toEqual([[], 'بتتخصم لوحدها من مستخلصه الجاي.']);
  });

  it('«علينا» also shows what clients paid us ahead, with nothing to pay', async () => {
    const w = await open(reply([doc('clientAdvances', 'client-advance', 'c1', 'شركة النيل', 'COL-1', '400.000000', 30, 'd30', { type: 'client-credit', customerId: 'c1' }, { kindLabel: 'دفعة مقدمة من عميل' })]), { type: 'clientAdvances' });
    expect(w.rows()).toEqual([['شركة النيل', 'عميل', 'COL-1', '30 يوم', '400.00', '']]);
    await w.click('.oi-name');
    expect(w.text('#piHint')).toBe('بتتخصم لوحدها من مستخلصاته الجاية.');
  });

  it('collects on one certificate from the window of the client', async () => {
    const w = await open(OURS());
    await w.click('.oi-name');
    await w.click('#piTable .pi-do', 1);
    expect([w.collects, w.pays]).toEqual([[{ kind: 'client', party: 'c1', certificateId: 'id-CC-2' }], []]);
  });

  it('one month for everything: the end of the period is written, and an older month never shows the numbers of another', async () => {
    const w = await open(reply(PAYABLE));
    expect([w.text('#oiMonth'), w.text('#oiUntil'), w.el.querySelector<HTMLButtonElement>('#oiNext')!.disabled]).toEqual(['يناير 2027', 'محسوب لحد 31/1/2027، والأعمار لحد النهارده', true]);
    await w.click('#oiPrev');
    expect([w.text('#oiMonth'), w.rows(), w.text('#oiTypes button')]).toEqual(['ديسمبر 2026', [], 'الكل …']);
    const slow = asked('payable', '2026-12');
    await w.click('#oiPrev');
    const fast = asked('payable', '2026-11');
    fast.flush(reply([PAYABLE[1]], { month: '2026-11', label: 'نوفمبر 2026', asOf: '2026-11-30', ageAt: '2026-11-30' })); await w.draw();
    if (!slow.cancelled) slow.flush(reply(PAYABLE, { month: '2026-12' }));
    await w.draw();
    expect([w.text('#oiMonth'), w.rows().map((r) => r[0]), w.text('#oiUntil')]).toEqual(['نوفمبر 2026', ['أسمنت'], 'محسوب لحد 30/11/2026']);
    expect(w.text('#oiPast')).toContain('الدفع والتحصيل بيتحسبوا على المستحق دلوقتي');
    expect(w.f.componentInstance.month()).toBe('2026-11');
  });

  const sheet = { month: '2027-01', label: 'يناير 2027', last: '2027-01', today: '2027-01-05', openingDate: '2026-12-01', editable: true, from: '2027-01-01', to: '2027-01-31', payDate: '2027-01-05', rows: [], log: { rows: [], total: '0' } };
  it('going back before the other side has answered keeps the numbers on the screen: the late answer is dropped', async () => {
    const w = await open(reply(PAYABLE));
    w.f.componentRef.setInput('side', 'receivable'); await w.draw();
    const late = asked('receivable', '2027-01');
    w.f.componentRef.setInput('side', 'payable'); await w.draw(); // نفس الأرقام لسه موجودة: مفيش طلب جديد
    expect(w.rows().map((r) => r[0])).toEqual(['مصنع الحديد', 'أسمنت', 'عامل أول']);
    late.flush(reply([], { side: 'receivable' })); await w.draw();
    expect(w.rows().map((r) => r[0])).toEqual(['مصنع الحديد', 'أسمنت', 'عامل أول']);
  });

  it('coming back to a month before the one just left has answered keeps its rows, in the table and in the month sheet', async () => {
    const row = { kind: 'worker', id: 'w1', code: 'W-1', name: 'عامل أول', departmentId: '', departmentName: '', supervisorId: '', supervisorName: '', project: '', gone: false, stopped: false, days: 3, absent: 0, hours: 0, prev: '0', due: '900', extras: '0', advances: '0', penalty: '0', paid: '0', left: '900', gross: '900', advance: '0', deduct: '0', payable: '900' };
    const w = await open(reply(PAYABLE));
    await w.click('[data-type="people"]'); http.expectOne('/api/v1/dues/month?month=2027-01').flush({ ...sheet, rows: [row] }); await w.draw();
    await w.click('#oiPrev');
    const table = asked('payable', '2026-12'), people = http.expectOne('/api/v1/dues/month?month=2026-12');
    await w.click('#oiNext');
    people.flush({ ...sheet, month: '2026-12', rows: [] }); table.flush(reply([], { month: '2026-12' })); await w.draw();
    expect([w.text('#oiMonth'), w.all('#dmTable tbody tr .dm-link').length]).toEqual(['يناير 2027', 1]);
    await w.click('[data-type="all"]');
    expect(w.rows().map((r) => r[0])).toEqual(['مصنع الحديد', 'أسمنت', 'عامل أول']);
  });

  it('«الأفراد والمعدات المؤجرة» opens the month sheet of the same month, and only for who may see it', async () => {
    const w = await open(reply(PAYABLE));
    await w.click('[data-type="people"]');
    http.expectOne('/api/v1/dues/month?month=2027-01').flush(sheet);
    await w.draw();
    expect([w.el.querySelector('app-dues-month') !== null, w.el.querySelector('#oiTable'), w.el.querySelector('#oiQ'), w.el.querySelector('#oiByDoc')]).toEqual([true, null, null, null]);
    expect(w.f.componentInstance.type()).toBe('people');
  });

  it('who sees one kind only goes straight to it, with no buttons to choose from', async () => {
    allowed = ['workerDues'];
    const w = await open(reply([worker], { groups: ['people'] }));
    http.expectOne('/api/v1/dues/month?month=2027-01').flush(sheet); await w.draw();
    expect([w.el.querySelector('app-dues-month') !== null, w.el.querySelector('#oiTypes')]).toEqual([true, null]);
    const ours = await open(reply([lent('e1', 'موظف أول', 'employee', '400.000000', '0.000000')], { side: 'receivable', groups: ['advances'] }));
    expect([ours.rows('#oiLent').map((r) => r[0]), ours.el.querySelector('#oiTypes')]).toEqual([['موظف أول'], null]);
  });

  it('who sees the reports but not the dues page gets the plain rows for people', async () => {
    allowed = ['gl.reports'];
    const w = await open(reply(PAYABLE), { type: 'people' });
    expect(w.rows()).toEqual([['عامل أول', 'عامل', 'يناير 2027', '61-90 يوم', '900.00', '']]);
    await w.click('.oi-name');
    expect([...w.el.querySelectorAll('#piTable tbody tr')].map((r) => [r.children[3], r.children[4]].map((x) => x.textContent!.trim()))).toEqual([['61-90 يوم', '600.00'], ['0-30 يوم', '300.00']]);
  });

  it('the printed and exported table is the one on the screen', async () => {
    const w = await open(reply(PAYABLE, { held: [sub('sub-retention', 'SC-1', '200.000000', 20, 'd30', { kind: 'retention' })] })), spec = () => w.f.componentInstance.toolsSpec();
    expect([spec().title, spec().head, spec().rows.length, spec().rows[0], spec().rows[3]]).toEqual(['الذمم — علينا — يناير 2027', ['الجهة', 'الكود', 'النوع', 'المفتوح', 'أقدم مبلغ', 'المستحق', 'محتجز ضمان', 'الإجمالي'], 4, ['مصنع الحديد', 'K-s1', 'مورد', 'فاتورتين', '107 يوم', '150.25', '0.00', '150.25'], ['مقاول أول', 'K-b1', 'مقاول باطن', 'SC-1', '20 يوم', '0.00', '200.00', '200.00']]);
    await w.click('#oiByDoc');
    expect([spec().head, spec().rows[0]]).toEqual([['الجهة', 'الكود', 'النوع', 'المستند', 'التاريخ', 'العمر', 'المشروع', 'الباقي'], ['مصنع الحديد', 'K-s1', 'فاتورة مورد', 'F-1', '2026-10-01', '107 يوم', 'برج النيل', '100.000000']]);
  });
});
