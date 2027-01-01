import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting, TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { SessionService } from '../core/session.service';
import { LogStart, PaymentsLogComponent } from './payments-log.component';

/** السجل الواحد: عرض الحركة ومرفقاتها وطباعتها، وإلغاؤها بسبب، والملغية لوحدها */
describe('payments log', () => {
  const L = '/api/v1/gl/payments-log';
  const row = (id: string, more: object = {}) => ({ part: 'suppliers', kind: 'supplier', kindLabel: 'دفعة لمورد', direction: 'out', sourceType: 'supplier-payment', sourceId: id, sourceParentId: null, code: `PV-${id}`, date: '2027-01-05', partyType: 'supplier', partyId: 's1', partyName: 'حديد', method: 'نقدي', treasuryName: 'الخزنة',
    ref: '', amount: '1000.000000', fee: '0.000000', state: '', reason: '', cancelledAt: '', cancel: true, ...more });
  const paper = (r: object, more: object = {}) => ({ row: r, total: '1000.000000', deducted: '', docs: [{ label: 'على الحساب', ref: '', amount: '1000.000000' }], extra: [], notes: '', chequeBank: '', chequeDue: '', projectName: '', rev: 4, createdBy: 'منى', createdAt: '2027-01-05', journals: [], can: { cancel: true, link: false, edit: false, classify: false }, files: null, ...more });
  let http: HttpTestingController, papers: Record<string, object>, rows: object[], asked: URLSearchParams[], allowed: string[], parts: { id: string; label: string }[], places: { treasuries: object[]; projects: object[] };
  const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
  const reply = (r: TestRequest) => {
    const u = r.request.urlWithParams, id = u.split('/').at(-1)!;
    if (u === L || u.startsWith(`${L}?`)) { asked.push(new URLSearchParams(u.split('?')[1] ?? '')); r.flush({ rows, count: rows.length, page: 1, pages: 1, totals: { in: '0', out: '1000', net: '-1000', pendingIn: '0', pendingOut: '0', fees: '0' }, parts, ...places }); }
    else if (u.startsWith(`${L}/`)) { const p = papers[id]; if (p) r.flush(p); else r.flush({ statusCode: 403, message: '🔒 ماعندكش صلاحية على سجل المدفوعات والمقبوضات' }, { status: 403, statusText: 'Forbidden' }); }
    else if (u.startsWith('/api/v1/supplier-payments/open-invoices')) r.flush([{ id: 'i1', invoiceNo: 'F-1', date: '2027-01-01', netInvoice: 3000, remaining: '3000.000000' }, { id: 'i2', invoiceNo: 'F-2', date: '2027-01-02', netInvoice: 500, remaining: '500.000000' }]);
    else if (u.startsWith('/api/v1/attachments')) r.flush([]);
    else throw new Error('unexpected ' + r.request.method + ' ' + u);
  };
  const open = async (start: LogStart = {}) => {
    const f = TestBed.createComponent(PaymentsLogComponent);
    f.componentRef.setInput('start', start);
    const draw = async () => { for (let i = 0; i < 4; i++) { f.detectChanges(); await settle(); http.match((q) => q.method === 'GET').forEach(reply); await settle(); await f.whenStable(); } f.detectChanges(); };
    await draw();
    const el = f.nativeElement as HTMLElement, one = (s: string) => el.querySelector<HTMLElement>(s), text = (s: string) => one(s)?.textContent!.replace(/\s+/g, ' ').trim() ?? '';
    const click = async (s: string) => { const x = one(s); if (!x) throw new Error('missing ' + s); x.click(); await draw(); };
    const set = async (s: string, v: string) => { const x = one(s) as HTMLInputElement; if (!x) throw new Error('missing ' + s); x.value = v; x.dispatchEvent(new Event(x.tagName === 'SELECT' ? 'change' : 'input')); await draw(); };
    return { f, el, one, text, click, set, draw, last: () => Object.fromEntries(asked.at(-1)!) };
  };
  beforeEach(() => {
    rows = [row('p1'), row('p2', { cancel: false })]; papers = { p1: paper(row('p1')) }; asked = []; parts = [{ id: 'suppliers', label: 'الموردون' }, { id: 'dues', label: 'الأفراد والمعدات' }]; places = { treasuries: [{ id: 't1', name: 'الخزنة' }, { id: 't2', name: 'بنك مصر' }], projects: [{ id: 'pr1', name: 'برج النيل' }] }; allowed = ['ledger.payments', 'gl.journals', 'expenses'];
    TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(), { provide: SessionService, useValue: { me: () => ({ docActions: {}, permissions: {} }), can: (p: string) => allowed.includes(p) } }] });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('starts on the filters of the link, shows the chosen party, and lets it go', async () => {
    const w = await open({ part: 'suppliers', party: 'supplier:s1', from: '2027-01-01', to: '2027-01-31', method: 'شيك' });
    expect(w.last()).toEqual({ part: 'suppliers', party: 'supplier:s1', from: '2027-01-01', to: '2027-01-31', method: 'شيك', page: '1' });
    expect(w.text('#plParty')).toBe('حركات حديد بس ×');
    await w.click('#plPartyClear');
    expect([w.last()['party'], w.one('#plParty')]).toEqual([undefined, null]);
  });

  const options = (w: { el: HTMLElement }, s: string) => [...w.el.querySelectorAll<HTMLOptionElement>(`${s} option`)].map((o) => o.textContent!.trim());
  it('one list for the kind of party: the parts the user may see, and each kind of person alone', async () => {
    const w = await open();
    expect(options(w, '#plPart')).toEqual(['كل الجهات', 'الموردون', 'الأفراد والمعدات', 'الموظفون', 'العمال', 'المشرفون', 'السائقون', 'المعدات المؤجرة']);
    await w.set('#plPart', 'dues:worker'); expect([w.last()['part'], w.last()['partyType']]).toEqual(['dues', 'worker']);
    await w.set('#plPart', 'suppliers'); expect([w.last()['part'], w.last()['partyType']]).toEqual(['suppliers', undefined]);
    await w.set('#plPart', ''); expect([w.last()['part'], w.last()['partyType']]).toEqual([undefined, undefined]);
  });
  it('a user with one part and no people has nothing to choose, and a link can start on one kind of person', async () => {
    parts = [{ id: 'suppliers', label: 'الموردون' }]; expect((await open()).one('#plPart')).toBeNull();
    parts = [{ id: 'dues', label: 'الأفراد والمعدات' }];
    const w = await open({ part: 'dues', partyType: 'driver' });
    expect([w.last()['partyType'], (w.one('#plPart') as HTMLSelectElement).value]).toEqual(['driver', 'dues:driver']);
  });

  it('treasury and project: a choice stays in its list even when the filtered log no longer mentions the others', async () => {
    const w = await open();
    expect([options(w, '#plTreasury'), options(w, '#plProject')]).toEqual([['كل الخزن والبنوك', 'الخزنة', 'بنك مصر'], ['كل المشروعات', 'برج النيل']]);
    places = { treasuries: [{ id: 't2', name: 'بنك مصر' }], projects: [{ id: 'pr2', name: 'مول الواحة' }] };
    await w.set('#plTreasury', 't2');
    expect([w.last()['treasury'], options(w, '#plTreasury'), options(w, '#plProject')]).toEqual(['t2', ['كل الخزن والبنوك', 'الخزنة', 'بنك مصر'], ['كل المشروعات', 'برج النيل', 'مول الواحة']]);
    await w.set('#plProject', 'pr2'); expect([w.last()['treasury'], w.last()['project']]).toEqual(['t2', 'pr2']);
  });

  it('papers still waiting for approval are a list of their own: not money yet, and approved on their own page', async () => {
    rows = [row('g1', { part: 'expenses', kind: 'expense', kindLabel: 'مصروف', sourceType: 'expense-item', code: 'GX-9', state: 'waiting', cancel: false })];
    papers = { g1: paper(rows[0], { can: { cancel: false, link: false, edit: false, classify: false } }) };
    const w = await open({ status: 'waiting' });
    expect([options(w, '#plStatus'), w.last()['status'], w.one('#plCards'), w.text('#plNote'), w.text('[data-id=g1] .badge')]).toEqual([
      ['السارية', 'شيكات لسه ما اتصرفتش', 'شيكات مرتدة', 'بانتظار الاعتماد', 'الملغية'], 'waiting', null, 'مستند واحد بانتظار الاعتماد، برّه كل الإجماليات لحد ما يتعتمد من صفحته: «عرض» وبعدها «فتح المستند في صفحته».', 'بانتظار الاعتماد']);
    await w.click('[data-id=g1] .pl-view');
    expect([w.text('.pv-sum span'), w.one('#pvSource')?.getAttribute('href'), w.one('#pvCancel')]).toEqual(['هتخرج لـ حديد بعد الاعتماد', '/expenses?open=g1', null]);
  });

  it('bounced cheques come back without totals, because nothing was paid', async () => {
    const w = await open(); rows = [row('p7', { method: 'شيك', state: 'bounced' }), row('p8', { method: 'شيك', state: 'bounced' })];
    await w.set('#plStatus', 'bounced');
    expect([w.last()['status'], w.one('#plCards'), w.text('#plNote')]).toEqual(['bounced', null, 'شيكين مرتدين، برّه كل الإجماليات.']);
  });

  it('every row opens its paper, and only the ones the user may cancel have the button', async () => {
    const w = await open();
    expect([w.el.querySelectorAll('.pl-view').length, w.el.querySelectorAll('.pl-cancel').length]).toEqual([2, 1]);
    await w.click('[data-id=p1] .pl-view');
    expect([w.text('#pvTitle'), w.text('#pvAmount'), w.text('#pvDocs tbody tr')]).toEqual(['دفعة لمورد PV-p1', '1,000.00 ج.م', 'على الحساب 1,000.00']);
    await w.click('#pvModal .modal-close');
    expect(w.one('#pvModal')).toBeNull();
  });

  it('cancels only with a reason, says so, and reads the log again', async () => {
    const w = await open();
    await w.click('[data-id=p1] .pl-cancel');
    expect([w.text('#pvCancelText'), (w.one('#pvCancelSave') as HTMLButtonElement).disabled]).toEqual(['المبلغ 1,000.00 هيرجع لـ الخزنة، والمستحق لـ حديد هيزيد بنفس المبلغ.', true]);
    await w.set('#pvReason', 'مكررة');
    const before = asked.length; w.one('#pvCancelSave')!.click(); await settle();
    const r = http.expectOne({ method: 'POST', url: '/api/v1/supplier-payments/p1/cancel' });
    expect([r.request.body, !!r.request.headers.get('Idempotency-Key')]).toEqual([{ rev: 4, reason: 'مكررة' }, true]);
    r.flush({}); await w.draw();
    expect([w.one('#pvModal'), w.text('#plDone'), asked.length - before]).toEqual([null, 'اتلغت الحركة PV-p1: دفعة لمورد 1,000.00 — حديد', 1]);
  });

  it('a refusal of the server is shown in the window, and nothing is lost', async () => {
    const w = await open();
    await w.click('[data-id=p1] .pl-cancel'); await w.set('#pvReason', 'مكررة');
    w.one('#pvCancelSave')!.click(); await settle();
    http.expectOne('/api/v1/supplier-payments/p1/cancel').flush({ statusCode: 409, message: 'الشيك عليه إشعار بنك' }, { status: 409, statusText: 'Conflict' }); await w.draw();
    expect([w.text('#pvError'), (w.one('#pvReason') as HTMLTextAreaElement).value]).toEqual(['الشيك عليه إشعار بنك', 'مكررة']);
  });

  it('a voucher asks for the date of its reversal', async () => {
    rows = [row('v1', { sourceType: 'voucher', part: 'vouchers', kindLabel: 'سند صرف' })]; papers = { v1: paper(rows[0]) };
    const w = await open();
    await w.click('.pl-cancel'); await w.set('#pvReason', 'غلط'); await w.set('#pvDate', '2027-01-20');
    w.one('#pvCancelSave')!.click(); await settle();
    const r = http.expectOne('/api/v1/gl/journals/v1/reverse'); expect(r.request.body).toEqual({ date: '2027-01-20', reason: 'غلط' });
    r.flush({}); await w.draw();
    expect(w.text('#plDone')).toBe('اتعمل قيد عكسي للسند PV-v1، ومستني الاعتماد من «القيود اليومية»');
  });

  it('cancelled papers are a list of their own, with the reason and no totals', async () => {
    const w = await open(); rows = [row('p9', { state: 'cancelled', reason: 'مكررة', cancelledAt: '2027-01-07', cancel: false })];
    await w.set('#plStatus', 'cancelled');
    expect([w.last()['status'], w.one('#plCards'), w.text('#plNote'), w.text('[data-id=p9]').includes('ملغية يوم 7/1/2027 — مكررة')]).toEqual(['cancelled', null, 'حركة ملغية واحدة، برّه كل الإجماليات.', true]);
  });

  it('an on-account payment is tied to an invoice that can hold all of it, nothing else about it changes', async () => {
    papers['p1'] = paper(rows[0], { can: { cancel: false, link: true, edit: false, classify: false } });
    const w = await open();
    await w.click('[data-id=p1] .pl-view');
    expect([...w.el.querySelectorAll('#pvLink option')].map((o) => o.textContent!.trim())).toEqual(['اختار الفاتورة', 'F-1 — الباقي 3,000.00']);
    await w.set('#pvLink', 'i1'); w.one('#pvLinkSave')!.click(); await settle();
    const r = http.expectOne({ method: 'PATCH', url: '/api/v1/supplier-payments/p1/invoice' }); expect(r.request.body).toEqual({ rev: 4, invoiceId: 'i1' });
    papers['p1'] = paper(rows[0], { docs: [{ label: 'فاتورة', ref: 'F-1', amount: '1000.000000' }] }); r.flush({}); await w.draw();
    expect([w.text('#pvDone'), w.text('#pvDocs tbody tr'), w.one('#pvLink')]).toEqual(['الدفعة اتربطت بالفاتورة F-1', 'فاتورة F-11,000.00', null]);
  });

  it('the invoice a payment settled opens from its paper, for whoever may open invoices', async () => {
    papers['p1'] = paper(rows[0], { docs: [{ label: 'فاتورة', ref: 'F-1', amount: '600.000000', source: { type: 'supplier-invoice', id: 'i1' } }, { label: 'على الحساب', ref: '', amount: '400.000000' }] });
    const links = async () => { const w = await open(); await w.click('[data-id=p1] .pl-view'); return [w.text('#pvDocs tbody tr'), [...w.el.querySelectorAll('#pvDocs tbody a')].map((a) => [a.textContent!.trim(), a.getAttribute('href')])]; };
    expect(await links()).toEqual(['فاتورة F-1600.00', []]);
    allowed.push('ledger.invoices');
    expect(await links()).toEqual(['فاتورة F-1600.00', [['F-1', '/supplier-invoices?open=i1']]]);
  });

  it('there is no edit on a posted payment, and an old one without a direction can only be told apart', async () => {
    papers['p1'] = paper(rows[0], { journals: [{ id: 'j1', number: 'JV-1', date: '2027-01-05', status: 'posted', statusLabel: 'مرحّل', reversal: false }], can: { cancel: true, link: false, edit: false, classify: true } });
    const w = await open(); await w.click('[data-id=p1] .pl-view');
    expect([w.one('#pvEdit'), w.text('#pvJournals tbody tr')]).toEqual([null, 'JV-15/1/2027مرحّل']);
    await w.click('#pvIsPay');
    const r = http.expectOne({ method: 'PATCH', url: '/api/v1/supplier-payments/p1/direction' }); expect(r.request.body).toEqual({ rev: 4, direction: 'pay' });
    r.flush({}); await w.draw();
  });

  it('a link straight to one movement opens it, and says so when the user may not see it', async () => {
    const w = await open({ show: 'supplier-payment:p1' }); expect(w.text('#pvTitle')).toBe('دفعة لمورد PV-p1');
    const v = await open({ show: 'worker-payment:hidden' });
    expect([v.one('#pvModal'), v.text('#plError')]).toEqual([null, '🔒 ماعندكش صلاحية على سجل المدفوعات والمقبوضات']);
  });
});
