import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { fmtDate } from '../core/legacy-format';
import { loadTreasuryOptions, TreasuryOption, treasuryText } from '../core/treasury-options';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';

import { formatMoney } from '../core/money';
import { PAYABLE_PAGES, RECEIVABLE_PAGES } from '../core/page-routes';
import { errorMessage, SessionService } from '../core/session.service';
import { uploadAll } from '../core/document-files';
import { RecordFilesComponent } from './record-files.component';

type Side = 'receivable' | 'payable';
interface Action { type: string; customerId?: string; certificateId?: string | null; revenueInvoiceId?: string | null; supplierId?: string; invoiceId?: string | null; subcontractorId?: string; projectId?: string | null; expenseId?: string; assetId?: string | null; personType?: string; personId?: string }
interface Row { kind: string; kindLabel: string; partyName: string; ref: string; date: string; dueDate: string | null; amount: string; age: number; bucket: string; overdue: boolean; action: Action; /** سداد مسجّل وبانتظار الاعتماد (شراء الأصول) */ pending?: string; /** المتبقي ناقص المنتظر */ available?: string }
interface Buckets { total: string; d30: string; d60: string; d90: string; over: string }
interface Data { asOf: string; rows: Row[]; totals: Buckets; overdue: string; held: { partyName: string; amount: string }[]; heldTotal: string }
type Treasury = Pick<TreasuryOption, 'id' | 'name' | 'kind' | 'available'>;

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());

/** «الذمم»: اللي لينا واللي علينا في مكان واحد بأعماره، و«تحصيل/سداد الآن» بيعمل المستند الأصلي نفسه (مفيش تسجيل تاني) */
@Component({
  selector: 'app-open-items',
  imports: [FormsModule, RecordFilesComponent],
  template: `
    <div class="page">
      <h2 class="page-title" style="margin:0;">الذمم</h2>
      <p class="page-sub" style="margin:4px 0 12px;">اللي لينا عند الناس واللي علينا، بعمره</p>
      <div class="oi-row">
        @if (sides.receivable) { <button type="button" id="oiIn" class="btn btn-sm" [class.btn-primary]="side() === 'receivable'" [class.btn-outline]="side() !== 'receivable'" (click)="show('receivable')">لينا</button> }
        @if (sides.payable) { <button type="button" id="oiOut" class="btn btn-sm" [class.btn-primary]="side() === 'payable'" [class.btn-outline]="side() !== 'payable'" (click)="show('payable')">علينا</button> }
        <label>حتى تاريخ <input class="input" type="date" id="oiAsOf" [(ngModel)]="asOf" (ngModelChange)="load()"></label>
      </div>
      @if (error()) { <div class="alert alert-error" role="alert">{{ error() }}</div> }
      @if (done()) { <p class="oi-done" role="status">{{ done() }}</p> }
      @if (data(); as d) {
        <div class="oi-grid">
          <button type="button" class="stat-card oi-card" [class.on]="!bucket()" (click)="bucket.set('')"><div class="num" id="oiTotal">{{ money(d.totals.total) }}</div><div class="lbl">الإجمالي</div></button>
          @for (b of buckets; track b.id) {
            <button type="button" class="stat-card oi-card" [attr.data-bucket]="b.id" [class.on]="bucket() === b.id" (click)="bucket.set(b.id)"><div class="num">{{ money(d.totals[b.id]) }}</div><div class="lbl">{{ b.label }}</div></button>
          }
          <div class="stat-card oi-late"><div class="num" id="oiOverdue">{{ money(d.overdue) }}</div><div class="lbl">متأخر</div></div>
        </div>
        <div class="table-wrap">
          <table class="table" id="oiTable">
            <thead><tr><th>الجهة</th><th>النوع</th><th>المستند</th><th>التاريخ</th><th>الاستحقاق</th><th>العمر (يوم)</th><th>المتبقي</th><th></th></tr></thead>
            <tbody>
              @for (r of rows(); track $index) {
                <tr [class.oi-overdue]="r.overdue">
                  <td>{{ r.partyName }}</td><td>{{ r.kindLabel }}</td><td>{{ r.ref }}</td><td>{{ r.date === '1900-01-01' ? '—' : fmtDate(r.date) }}</td><td>{{ fmtDate(r.dueDate || '') || '—' }}</td>
                  <td>{{ r.date === '1900-01-01' ? '—' : r.age }}</td><td>{{ money(r.amount) }}@if (waiting(r)) { <div class="oi-wait">منه {{ money(r.pending!) }} بانتظار الاعتماد</div> }</td>
                  <td>@if (canPay(r)) { <button type="button" class="btn btn-outline btn-sm oi-pay" (click)="open(r)">{{ side() === 'receivable' ? 'تحصيل الآن' : 'سداد الآن' }}</button> }</td>
                </tr>
              } @empty { <tr><td colspan="8" style="text-align:center;padding:24px;">مفيش مبالغ مفتوحة.</td></tr> }
            </tbody>
          </table>
        </div>
        @if (d.held.length) {
          <p class="page-sub" id="oiHeld">محتجز مقاولي الباطن (مش مستحق دلوقتي، وبيترد من شاشة مقاولي الباطن): {{ money(d.heldTotal) }}</p>
        }
      }
      @if (row(); as r) {
        <div class="modal-overlay" id="oiModal" (click)="row.set(null)">
          <form class="modal" id="oiForm" role="dialog" aria-modal="true" (click)="$event.stopPropagation()" (ngSubmit)="save()">
            <div class="modal-header"><h3>{{ side() === 'receivable' ? 'تحصيل' : 'سداد' }} — {{ r.partyName }}</h3><button type="button" class="modal-close" aria-label="إغلاق" (click)="row.set(null)">×</button></div>
            <div class="modal-body">
              <p class="page-sub" style="margin:0 0 12px;">{{ r.kindLabel }} {{ r.ref }} — المتبقي {{ money(r.amount) }}</p>
              <div class="form-grid">
                <label>المبلغ <input class="input" id="oiAmount" name="amount" inputmode="decimal" [(ngModel)]="f.amount" required></label>
                <label>التاريخ <input class="input" type="date" id="oiDate" name="date" [(ngModel)]="f.date" required></label>
                @if (r.action.type === 'expense-payment') {
                  <label>طريقة الدفع <select class="input" id="oiMethod" name="method" [(ngModel)]="f.method" (ngModelChange)="f.treasuryId = ''"><option value="cash">نقدي</option><option value="sites">عهدة موقع</option><option value="bank">بنك</option></select></label>
                } @else if (r.action.type === 'asset-payment') {
                  <label>رقم التحويل / الإيصال <input class="input" id="oiRef" name="ref" [(ngModel)]="f.reference"></label>
                } @else if (r.action.type !== 'dues') {
                  <label>طريقة الدفع <select class="input" id="oiMethod" name="method" [(ngModel)]="f.method"><option>نقدي</option><option>تحويل بنكي</option>@if (r.action.type !== 'client-collection') { <option>أخرى</option> }</select></label>
                }
                @if (choices().length) {
                  <label>الخزنة / البنك <select class="input" id="oiTreasury" name="treasury" [(ngModel)]="f.treasuryId"><option value="">اختار…</option>@for (t of choices(); track t.id) { <option [value]="t.id">{{ treasuryText(t) }}</option> }</select></label>
                }
              </div>
              <label class="gx-f fx-notes">ملاحظات<textarea class="input" id="oiNotes" name="notes" rows="4" placeholder="اختياري" [(ngModel)]="f.notes"></textarea></label>
              @if (filesOn(r); as c) { <app-record-files [collection]="c" [files]="files" [canEdit]="true" inputId="oiFile" /> }
              <p class="page-sub" style="margin:12px 0 0;">{{ r.action.type === 'asset-payment' ? 'السداد بيتسجّل بانتظار الاعتماد من مستخدم تاني، وبعد الاعتماد بيترحّل القيد (2216).' : 'الشيكات تتسجل من شاشة المستند نفسه.' }}</p>
              @if (formError()) { <div class="alert alert-error" role="alert">{{ formError() }}</div> }
            </div>
            <div class="modal-footer"><button type="button" class="btn btn-outline" (click)="row.set(null)">إلغاء</button><button type="submit" class="btn btn-primary" id="oiSave" [disabled]="busy()">حفظ</button></div>
          </form>
        </div>
      }
    </div>`,
  styles: `
    .oi-row { display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-bottom:10px; }
    .oi-done { margin:0 0 12px; padding:8px 12px; border-radius:8px; background:#eaf5ec; color:#1d6b34; }
    .oi-row label { display:flex; gap:6px; align-items:center; }
    .oi-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(130px,1fr)); gap:10px; margin-bottom:12px; }
    .oi-card { cursor:pointer; font:inherit; color:inherit; text-align:start; }
    .oi-card.on { outline:2px solid var(--accent, #2563eb); }
    .oi-late .num { color:var(--debt, #b42318); }
    .oi-overdue td { background:rgba(180,35,24,.07); }
    .oi-wait { font-size:12px; color:#8f5b00; }
  `,
})
export class OpenItemsPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);

  readonly buckets = [{ id: 'd30', label: '0-30 يوم' }, { id: 'd60', label: '31-60 يوم' }, { id: 'd90', label: '61-90 يوم' }, { id: 'over', label: 'أكتر من 90' }] as const;
  /** كل واحد بيشوف الجزء اللي صفحاته عنده (السيرفر بيفرض نفس القاعدة) */
  readonly sides = { receivable: RECEIVABLE_PAGES.some((p) => this.session.can(p)), payable: PAYABLE_PAGES.some((p) => this.session.can(p)) };
  readonly side = signal<Side>(this.sides.receivable ? 'receivable' : 'payable');
  readonly fmtDate = fmtDate; readonly treasuryText = treasuryText;
  readonly data = signal<Data | null>(null);
  readonly bucket = signal('');
  readonly error = signal('');
  readonly done = signal('');
  readonly row = signal<Row | null>(null);
  readonly formError = signal('');
  readonly busy = signal(false);
  private readonly treasuries = signal<Treasury[]>([]);
  private readonly expenseAccounts = signal<Treasury[]>([]);
  asOf = today();
  f = { amount: '', date: today(), method: 'نقدي', treasuryId: '', reference: '', notes: '' };
  /** ملفات السداد: بتترفع بعد الحفظ على المستند نفسه */
  files: File[] = [];
  /** مجموعة المرفقات حسب نوع السداد؛ فاضي = مفيش سجل يتعلّق عليه أو مفيش صلاحية تعديل */
  filesOn(r: Row): string {
    const m: Record<string, [string, string]> = { 'client-collection': ['client-collections', 'clients.collections'], 'supplier-payment': ['ledger.payments', 'ledger.payments'], 'sub-payment': ['subcontractor-payments', 'subcontractors.home'], 'expense-payment': ['general-expenses', 'expenses'], 'asset-payment': ['fixed-assets', 'gl.assets'], dues: ['workerPayments', 'workerDues'] };
    const x = m[r.action.type];
    return x && !(r.action.type === 'asset-payment' && !r.action.assetId) && this.session.can(x[1], 'edit') ? x[0] : '';
  }

  readonly rows = computed(() => (this.data()?.rows ?? []).filter((r) => !this.bucket() || r.bucket === this.bucket()));

  private idem() { return { headers: new HttpHeaders({ 'Idempotency-Key': `oi-${crypto.randomUUID()}` }) }; }

  ngOnInit(): void { void this.load(); }

  money(v: string): string { return formatMoney(v); }

  show(side: Side): void { this.side.set(side); this.bucket.set(''); this.done.set(''); void this.load(); }

  private seq = 0;
  async load(): Promise<void> {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    try {
      const d = await firstValueFrom(this.http.get<Data>(`/api/v1/gl/open-items?side=${this.side()}&asOf=${this.asOf}`));
      if (my !== this.seq) return;
      this.data.set(d);
      this.error.set('');
    } catch (err) { if (my !== this.seq) return; this.data.set(null); this.error.set(errorMessage(err, 'تعذّر تحميل الذمم')); }
  }

  canPay(r: Row): boolean {
    const page: Record<string, string> = { 'client-collection': 'clients.collections', 'supplier-payment': 'ledger.payments', 'sub-payment': 'subcontractors.home', 'expense-payment': 'expenses', 'asset-payment': 'gl.assets', dues: 'workerDues' };
    return this.session.can(page[r.action.type] ?? '', 'add') && !/^0*(\.0*)?$/.test(this.left(r));
  }
  waiting(r: Row): boolean { return !!r.pending && !/^0*(\.0*)?$/.test(r.pending); }
  private left(r: Row): string { return r.available ?? r.amount; }

  choices(): Treasury[] {
    if (this.row()?.action.type !== 'expense-payment') return this.treasuries();
    const kind = this.f.method === 'bank' ? 'bank' : this.f.method === 'sites' ? 'custody' : 'cash';
    return this.expenseAccounts().filter((t) => t.kind === kind);
  }

  async open(r: Row): Promise<void> {
    this.done.set(''); this.formError.set('');
    this.f = { amount: this.left(r).replace(/\.?0+$/, ''), date: today(), method: r.action.type === 'expense-payment' ? 'cash' : 'نقدي', treasuryId: '', reference: '', notes: '' };
    this.files = [];
    this.row.set(r);
    // لو الصلاحية مش مسموحة القايمة بتفضل فاضية، والسيرفر هو اللي بيقرر
    try {
      if (r.action.type === 'expense-payment') {
        const o = await firstValueFrom(this.http.get<{ treasuries: { accountId: string; name: string; kind: string; available: string | null }[] }>('/api/v1/general-expenses/options'));
        this.expenseAccounts.set(o.treasuries.map((t) => ({ id: t.accountId, name: t.name, kind: t.kind, available: t.available })));
      } else {
        this.treasuries.set(await loadTreasuryOptions(this.http));
        if (this.treasuries().length === 1) this.f.treasuryId = this.treasuries()[0].id;
      }
    } catch { this.expenseAccounts.set([]); }
  }

  async save(): Promise<void> {
    const r = this.row();
    if (!r || this.busy()) return;
    const a = r.action, amount = String(this.f.amount).trim(), date = this.f.date, method = this.f.method, treasuryId = this.f.treasuryId || undefined;
    let url = '', body: Record<string, unknown> = {};
    if (a.type === 'client-collection') {
      url = '/api/v1/client-collections';
      body = { customerId: a.customerId, certificateId: a.certificateId ?? undefined, revenueInvoiceId: a.revenueInvoiceId ?? undefined, collectionDate: date, amount, method, treasuryId };
    } else if (a.type === 'supplier-payment') {
      url = '/api/v1/supplier-payments';
      body = { supplierId: a.supplierId, date, direction: 'pay', method, amount, treasuryId, ...(a.invoiceId ? { allocations: [{ invoiceId: a.invoiceId, amount }] } : { general: true }) };
    } else if (a.type === 'sub-payment') {
      url = '/api/v1/subcontractors/payments';
      body = { subcontractorId: a.subcontractorId, kind: 'pay', date, amount, method, projectId: a.projectId ?? undefined, treasuryId };
    } else if (a.type === 'expense-payment') {
      url = `/api/v1/general-expenses/${encodeURIComponent(a.expenseId ?? '')}/payments`;
      body = { payDate: date, amount, payMethod: method, payAccountId: treasuryId };
    } else if (a.type === 'asset-payment') {
      url = '/api/v1/fixed-assets/payments';
      body = { ...(a.assetId ? { assetId: a.assetId } : { supplierId: a.supplierId }), date, amount, treasuryId, reference: this.f.reference.trim() || undefined };
    } else {
      url = '/api/v1/dues/pay';
      body = { mode: 'pay', personType: a.personType, personId: a.personId, payKind: 'daily', date, lines: [{ amount }], treasuryId };
    }
    if (this.f.notes.trim()) body['notes'] = this.f.notes.trim();
    this.busy.set(true);
    try {
      const x = await firstValueFrom(this.http.post<{ id?: string; ids?: string[] }>(url, body, this.idem()));
      const coll = this.filesOn(r), owner = a.type === 'expense-payment' ? a.expenseId : a.type === 'asset-payment' ? a.assetId : x.ids?.[0] ?? x.id;
      const warn = coll && owner ? await uploadAll(this.http, coll, owner, this.files) : '';
      this.row.set(null);
      this.done.set(warn || (this.side() === 'receivable' ? 'اتسجّل التحصيل' : a.type === 'asset-payment' ? 'اتسجّل السداد وبانتظار الاعتماد من مستخدم تاني' : 'اتسجّل السداد'));
      await this.load();
    } catch (err) { this.formError.set(errorMessage(err, 'تعذّر الحفظ')); }
    finally { this.busy.set(false); }
  }
}
