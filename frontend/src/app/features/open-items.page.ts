import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Component, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { DuesMonth, loadDuesMonth, peopleCount, personKey } from '../core/dues-month';
import { fmtDate } from '../core/legacy-format';
import { amountOf, cash, exact, rounded } from '../core/pay-check';
import { loadTreasuryOptions, TreasuryOption, treasuryText } from '../core/treasury-options';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { formatMoney } from '../core/money';
import { errorMessage, SessionService } from '../core/session.service';
import { uploadAll } from '../core/document-files';
import type { ToolsSpec } from './client-tools';
import { CollectionDifferenceComponent } from './collection-difference.component';
import { PayPeopleComponent } from './pay-people.component';
import { PAY_CARDS } from './pay-styles';
import { PayKind, payKinds, PayStart } from './pay-window.component';
import { RecordFilesComponent } from './record-files.component';

type Side = 'receivable' | 'payable';
interface Action { type: string; customerId?: string; certificateId?: string | null; revenueInvoiceId?: string | null; supplierId?: string; invoiceId?: string | null; subcontractorId?: string; projectId?: string | null; expenseId?: string; assetId?: string | null; personType?: string; personId?: string }
interface Row { kind: string; kindLabel: string; partyName: string; ref: string; date: string; dueDate: string | null; amount: string; age: number; bucket: string; overdue: boolean; action: Action; /** سداد مسجّل وبانتظار الاعتماد (شراء الأصول) */ pending?: string; /** المتبقي ناقص المنتظر */ available?: string; /** الشخص سطر واحد، وأعمار رصيده هنا (الأقدم الأول) */ parts?: { bucket: string; overdue: boolean; amount: string }[] }
interface Buckets { total: string; d30: string; d60: string; d90: string; over: string }
interface Data { asOf: string; rows: Row[]; totals: Buckets; overdue: string; held: { partyName: string; amount: string }[]; heldTotal: string; advances: { total: string; count: number } }
/** أنواع الأطراف في «علينا»: كل نوع بيظهر لو عليه مبالغ مفتوحة */
const TYPES: { id: string; label: string; has: (a: Action) => boolean }[] = [
  { id: 'supplier', label: 'الموردون', has: (a) => a.type === 'supplier-payment' },
  { id: 'asset', label: 'شراء الأصول الثابتة', has: (a) => a.type === 'asset-payment' },
  { id: 'sub', label: 'مقاولو الباطن', has: (a) => a.type === 'sub-payment' },
  { id: 'salary', label: 'رواتب الموظفين', has: (a) => a.type === 'dues' && a.personType === 'employee' },
  { id: 'labor', label: 'أجور العمال والمشرفين والسائقين', has: (a) => a.type === 'dues' && ['worker', 'supervisor', 'driver'].includes(a.personType ?? '') },
  { id: 'equipment', label: 'المعدات المؤجرة', has: (a) => a.type === 'dues' && a.personType === 'equipment' },
  { id: 'expense', label: 'المصروفات الآجلة', has: (a) => a.type === 'expense-payment' },
];
const typeOf = (r: Row) => TYPES.find((t) => t.has(r.action))?.id ?? '';
type Treasury = Pick<TreasuryOption, 'id' | 'name' | 'kind' | 'available'>;

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());

/**
 * تبويب «علينا» أو «لنا» في الذمم والمدفوعات: المفتوح بأعماره. «سداد الآن» بيفتح نافذة الصرف الموحّدة (في الصفحة نفسها)،
 * والأشخاص والمعدات بيتعلّم على أكتر من واحد ويتدفع لهم مرة واحدة، و«تحصيل الآن» بيسجّل التحصيل نفسه (مفيش تسجيل تاني).
 */
@Component({
  selector: 'app-open-items',
  imports: [FormsModule, RouterLink, RecordFilesComponent, PayPeopleComponent, CollectionDifferenceComponent],
  template: `
      <div class="oi-row">
        <label>حتى تاريخ <input class="input" type="date" id="oiAsOf" [(ngModel)]="asOf" (ngModelChange)="load()"></label>
        @if (side() === 'payable' && canDues) { <a class="btn btn-outline btn-sm" id="oiDues" routerLink="/worker-dues">مستحقات الأفراد والمعدات</a> }
      </div>
      @if (error()) { <div class="alert alert-error" role="alert">{{ error() }}</div> }
      @if (done()) { <p class="oi-done" role="status">{{ done() }}</p> }
      @if (data(); as d) {
        @if (types().length > 2) {
          <div class="oi-types no-print" id="oiTypes" role="group" aria-label="نوع الطرف">
            @for (t of types(); track t.id) { <button type="button" class="btn btn-sm" [attr.data-type]="t.id || 'all'" [class.btn-primary]="type() === t.id" [class.btn-outline]="type() !== t.id" [attr.aria-pressed]="type() === t.id" (click)="type.set(t.id)">{{ t.label }} <span>{{ t.count }}</span></button> }
          </div>
        }
        <div class="oi-grid" id="oiCards">
          <button type="button" class="stat-card oi-card" [class.on]="!bucket()" (click)="bucket.set('')"><div class="num" id="oiTotal">{{ money(totals().total) }}</div><div class="lbl">الإجمالي</div></button>
          @for (b of buckets; track b.id) {
            <button type="button" class="stat-card oi-card" [attr.data-bucket]="b.id" [class.on]="bucket() === b.id" (click)="bucket.set(b.id)"><div class="num">{{ money(totals()[b.id]) }}</div><div class="lbl">{{ b.label }}</div></button>
          }
          <div class="stat-card oi-late"><div class="num" id="oiOverdue">{{ money(totals().overdue) }}</div><div class="lbl">متأخر</div></div>
        </div>
        @if (people().length) { <label class="pay-all no-print"><input type="checkbox" id="oiAllCards" [checked]="allOn()" (change)="pickAll($any($event.target).checked); $event.stopPropagation()"> علّم على كل الأشخاص ({{ people().length }})</label> }
        <div class="table-wrap">
          <table class="table pay-cards" id="oiTable">
            <thead><tr>@if (people().length) { <th class="oi-ck no-print"><input type="checkbox" id="oiAll" aria-label="علّم على كل الأشخاص" [checked]="allOn()" (change)="pickAll($any($event.target).checked); $event.stopPropagation()"></th> }<th>الجهة</th><th>النوع</th><th>المستند</th><th>التاريخ</th><th>الاستحقاق</th><th>العمر (يوم)</th><th>المتبقي</th><th></th></tr></thead>
            <tbody>
              @for (r of rows(); track $index) {
                <tr [class.oi-overdue]="r.overdue" [class.oi-on]="picked().has(group(r))">
                  @if (people().length) { <td class="oi-ck pay-pick no-print">@if (group(r); as k) { <input type="checkbox" [attr.data-ck]="k" [attr.aria-label]="'علّم على ' + r.partyName" [checked]="picked().has(k)" (change)="pick(k, $any($event.target).checked); $event.stopPropagation()"> }</td> }
                  <td class="pay-top">{{ r.partyName }}</td><td>{{ r.kindLabel }}</td><td>{{ r.ref }}</td><td>{{ r.date === '1900-01-01' ? '—' : fmtDate(r.date) }}</td><td>{{ fmtDate(r.dueDate || '') || '—' }}</td>
                  <td>{{ r.date === '1900-01-01' ? '—' : r.age }}</td><td class="oi-left">{{ money(shown(r)) }}@if (ages(r); as a) { <div class="oi-ages">{{ a }}</div> }@if (waiting(r)) { <div class="oi-wait">منه {{ money(r.pending!) }} بانتظار الاعتماد</div> }</td>
                  <td class="pay-full">@if (canPay(r)) { <button type="button" class="btn btn-outline btn-sm oi-pay" (click)="act(r)">{{ side() === 'receivable' ? 'تحصيل الآن' : 'سداد الآن' }}</button> }</td>
                </tr>
              } @empty { <tr><td class="pay-full" [attr.colspan]="people().length ? 9 : 8" style="text-align:center;padding:24px;">مفيش مبالغ مفتوحة.</td></tr> }
            </tbody>
          </table>
        </div>
        @if (ahead(); as n) { <p class="page-sub" id="oiAhead">غير سلف مقدّمة على {{ peopleCount(n) }} بإجمالي {{ money(d.advances.total) }}، بتتخصم من مستحقاتهم الجاية.</p> }
        @if (d.held.length) {
          <p class="page-sub" id="oiHeld">محتجز مقاولي الباطن (مش مستحق دلوقتي، وبيترد من سند صرف نوعه «رد محتجز»): {{ money(d.heldTotal) }}</p>
        }
      }
      @if (picked().size && !sheet()) {
        <div class="oi-room no-print"></div>
        <div class="oi-bar no-print" id="oiBar" role="status">
          <span>اتعلّم على <b>{{ picked().size }}</b> — الإجمالي <b id="oiPicked">{{ pickedTotal() }}</b></span>
          <button type="button" class="btn btn-outline" id="oiClear" (click)="picked.set(none)">مسح التحديد</button><button type="button" class="btn btn-gold" id="oiPayPicked" [disabled]="busy()" (click)="payPicked()">💵 سداد المحدد</button>
        </div>
      }
      @if (sheet(); as s) { <app-pay-people [sheet]="s" [start]="start()" (closed)="sheet.set(null)" (saved)="sheet.set(null); picked.set(none); saved($event)" /> }
      @if (row(); as r) {
        <div class="modal-overlay" id="oiModal">
          <form class="modal" id="oiForm" role="dialog" aria-modal="true" (click)="$event.stopPropagation()" (ngSubmit)="save()">
            <div class="modal-header"><h3>تحصيل — {{ r.partyName }}</h3><button type="button" class="modal-close" aria-label="إغلاق" (click)="row.set(null)">×</button></div>
            <div class="modal-body">
              <p class="page-sub" style="margin:0 0 12px;">{{ r.kindLabel }} {{ r.ref }} — المتبقي {{ money(r.amount) }}</p>
              <div class="form-grid">
                <label>المبلغ <input class="input" id="oiAmount" name="amount" inputmode="decimal" [(ngModel)]="f.amount" required></label>
                <label>التاريخ <input class="input" type="date" id="oiDate" name="date" [(ngModel)]="f.date" required></label>
                <label>طريقة الدفع <select class="input" id="oiMethod" name="method" [(ngModel)]="f.method"><option>نقدي</option><option>تحويل بنكي</option></select></label>
                @if (treasuries().length) {
                  <label>الخزنة / البنك <select class="input" id="oiTreasury" name="treasury" [(ngModel)]="f.treasuryId"><option value="">اختار…</option>@for (t of treasuries(); track t.id) { <option [value]="t.id">{{ treasuryText(t) }}</option> }</select></label>
                }
              </div>
              <app-collection-difference [certificateId]="r.action.certificateId" [revenueInvoiceId]="r.action.revenueInvoiceId" [amount]="f.amount" />
              <label class="gx-f fx-notes">ملاحظات<textarea class="input" id="oiNotes" name="notes" rows="4" placeholder="اختياري" [(ngModel)]="f.notes"></textarea></label>
              @if (canFile) { <app-record-files collection="client-collections" [files]="files" [canEdit]="true" inputId="oiFile" /> }
              <p class="page-sub" style="margin:12px 0 0;">لو العميل دفع بشيك، سجّله من «+ سند قبض / تحصيل» عشان يدخل حافظة الشيكات.</p>
              @if (formError()) { <div class="alert alert-error" role="alert">{{ formError() }}</div> }
            </div>
            <div class="modal-footer"><button type="submit" class="btn btn-primary" id="oiSave" [disabled]="busy()">حفظ</button></div>
          </form>
        </div>
      }`,
  styles: [PAY_CARDS, `
    .oi-row { display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-bottom:10px; }
    .oi-done { margin:0 0 12px; padding:8px 12px; border-radius:8px; background:#eaf5ec; color:#1d6b34; }
    .oi-row label { display:flex; gap:6px; align-items:center; white-space:nowrap; }
    .oi-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(130px,1fr)); gap:10px; margin-bottom:12px; }
    /* الـ 6 كروت في صف واحد على الكمبيوتر، وعلى الأصغر القاعدة المشتركة (3+3) */
    @media screen and (min-width: 1151px) { #oiCards .stat-card { --k: 6; } }
    .oi-card { cursor:pointer; font:inherit; color:inherit; text-align:start; }
    .oi-card.on { outline:2px solid var(--accent, #2563eb); }
    .oi-late .num { color:var(--debt, #b42318); }
    .oi-overdue td { background:rgba(180,35,24,.07); }
    .oi-wait { font-size:12px; color:#8f5b00; }
    .oi-ages { font-size:11.5px; color:#6b6555; }
    .oi-types { display:flex; flex-wrap:wrap; gap:8px; margin-bottom:12px; }
    .oi-types .btn-primary { background:#2b2620 !important; border-color:#2b2620 !important; color:#fff !important; }
    .oi-types span { opacity:.7; font-weight:600; margin-inline-start:2px; }
    .oi-ck { width:40px; text-align:center; }
    .oi-ck input { width:19px; height:19px; accent-color:#8a6a1c; cursor:pointer; }
    .oi-bar { position:fixed; bottom:18px; left:50%; transform:translateX(-50%); z-index:40; display:flex; align-items:center; gap:12px; max-width:calc(100vw - 24px); box-sizing:border-box; padding:10px 14px 10px 10px; border-radius:18px; background:#2b2620; color:#fff; font-size:15px; box-shadow:0 14px 34px rgba(43,38,32,.35); }
    .oi-bar b { font-variant-numeric:tabular-nums; color:#f3dda0; }
    .oi-bar span { padding-inline:8px; white-space:nowrap; }
    .oi-bar .btn { min-height:42px; padding:0 20px; border-radius:12px; font-weight:700; white-space:nowrap; }
    .oi-bar .btn-outline { border:1px solid #6b6048 !important; background:none !important; color:#fff !important; }
    .oi-bar .btn-gold { border:0; background:#e0b84c; color:#2b2620; }
    .oi-bar .btn-gold:hover { background:#ecc862; }
    .oi-room { height:84px; }
    @media (max-width:640px) { .oi-bar { left:12px; right:12px; transform:none; flex-wrap:wrap; justify-content:center; } .oi-bar .btn { flex:1; } .oi-bar span { width:100%; text-align:center; } .oi-room { height:140px; } }
    #oiTable tr.oi-on td { background:#f5ebc8 !important; }
    @media screen and (max-width:1000px) { #oiTable tr.oi-overdue { background:#fdf4f2; } #oiTable tr.oi-on { background:#f5ebc8; border-color:#b08a2e; } #oiTable .pay-top { font-weight:700; } #oiTable .oi-left { flex-wrap:wrap; font-weight:700; } #oiTable .oi-left div { flex-basis:100%; font-weight:500; } }
  `],
})
export class OpenItemsComponent {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);

  readonly buckets = [{ id: 'd30', label: '0-30 يوم' }, { id: 'd60', label: '31-60 يوم' }, { id: 'd90', label: '61-90 يوم' }, { id: 'over', label: 'أكتر من 90' }] as const;
  readonly side = input.required<Side>();
  /** «سداد الآن»: الصفحة بتفتح نافذة الصرف الموحّدة على السطر ده */
  readonly pay = output<PayStart>();
  readonly canDues = this.session.can('workerDues');
  readonly canFile = this.session.can('clients.collections', 'edit');
  readonly fmtDate = fmtDate; readonly treasuryText = treasuryText; readonly peopleCount = peopleCount;
  readonly data = signal<Data | null>(null);
  readonly bucket = signal('');
  readonly type = signal('');
  readonly error = signal('');
  readonly done = signal('');
  readonly row = signal<Row | null>(null);
  readonly formError = signal('');
  readonly busy = signal(false);
  readonly treasuries = signal<Treasury[]>([]);
  private readonly diff = viewChild(CollectionDifferenceComponent);
  asOf = today();
  f = { amount: '', date: today(), method: 'نقدي', treasuryId: '', notes: '' };
  /** ملفات التحصيل: بتترفع بعد الحفظ على المستند نفسه */
  files: File[] = [];

  /** كسر أقل من نص قرش في رصيد شخص مش مستحق حاجة */
  private readonly live = computed(() => (this.data()?.rows ?? []).filter((r) => !r.parts || rounded(r.amount) > 0n));
  private readonly ofType = computed(() => this.live().filter((r) => !this.type() || typeOf(r) === this.type()));
  readonly rows = computed(() => this.ofType().filter((r) => !this.bucket() || (r.parts ?? [r]).some((p) => p.bucket === this.bucket())));
  /** «الكل» وبعده الأنواع اللي عليها مبالغ مفتوحة؛ «لنا» كلها عملاء */
  readonly types = computed(() => { const all = this.live(); return this.side() === 'receivable' ? [] : [{ id: '', label: 'الكل', count: all.length }, ...TYPES.map((t) => ({ id: t.id, label: t.label, count: all.filter((r) => t.has(r.action)).length })).filter((t) => t.count)]; });
  /** إجماليات السيرفر، ومع اختيار نوع واحد مجموع سطوره */
  readonly totals = computed<Buckets & { overdue: string }>(() => {
    const d = this.data(); if (d && !this.type()) return { ...d.totals, overdue: d.overdue };
    const t: Record<string, bigint> = { total: 0n, d30: 0n, d60: 0n, d90: 0n, over: 0n, overdue: 0n };
    for (const p of this.ofType().flatMap((r) => r.parts ?? [r])) { const n = amountOf(p.amount); t['total'] += n; t[p.bucket] += n; if (p.overdue) t['overdue'] += n; }
    return Object.fromEntries(Object.entries(t).map(([k, n]) => [k, exact(n)])) as unknown as Buckets & { overdue: string };
  });
  /** مع اختيار شريحة عمر: الجزء اللي فيها بس من رصيد الشخص */
  shown(r: Row): string { const b = this.bucket(); return b && r.parts ? exact(r.parts.filter((p) => p.bucket === b).reduce((a, p) => a + amountOf(p.amount), 0n)) : r.amount; }
  ages(r: Row): string { return !this.bucket() && (r.parts?.length ?? 0) > 1 ? r.parts!.map((p) => `${this.money(p.amount)} من ${this.buckets.find((b) => b.id === p.bucket)?.label ?? ''}`).join(' · ') : ''; }
  /** الأشخاص اللي واخدين أكتر من حقهم: مش في الجدول، فبيتذكروا تحته */
  ahead(): number { return ['', 'salary', 'labor', 'equipment'].includes(this.type()) ? this.data()?.advances?.count ?? 0 : 0; }

  // ---------------- سداد كذا شخص مرة واحدة
  readonly none: ReadonlySet<string> = new Set();
  readonly picked = signal<ReadonlySet<string>>(this.none);
  readonly sheet = signal<DuesMonth | null>(null);
  readonly start = signal<ReadonlyMap<string, string>>(new Map());
  private readonly canGroup = this.session.can('workerDues', 'add');
  /** مفتاح الشخص أو المعدة؛ فاضي للأطراف اللي بتتسدد من نافذة الصرف */
  group(r: Row): string { return this.canGroup && r.action.type === 'dues' ? `${r.action.personType}:${r.action.personId}` : ''; }
  readonly people = computed(() => this.rows().filter((r) => this.group(r)));
  readonly allOn = computed(() => this.people().length > 0 && this.people().every((r) => this.picked().has(this.group(r))));
  readonly pickedTotal = computed(() => cash((this.data()?.rows ?? []).filter((r) => this.picked().has(this.group(r))).reduce((a, r) => a + amountOf(r.amount), 0n)));
  pick(key: string, on: boolean) { this.done.set(''); this.picked.update((s) => { const x = new Set(s); if (on) x.add(key); else x.delete(key); return x; }); }
  pickAll(on: boolean) { this.done.set(''); this.picked.update((s) => { const x = new Set(s); for (const r of this.people()) { if (on) x.add(this.group(r)); else x.delete(this.group(r)); } return x; }); }
  /** نفس نافذة «مستحقات الشهر»: المبلغ المقترح هو اللي ظاهر هنا، ومش أكتر من اللي ينفع يتدفع في كشف آخر شهر */
  async payPicked(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true); this.error.set('');
    try {
      const s = await loadDuesMonth(this.http), can = new Map(s.rows.filter((r) => !r.stopped && amountOf(r.payable) > 0n).map((r) => [personKey(r), amountOf(r.payable)]));
      const rows = (this.data()?.rows ?? []).filter((r) => this.picked().has(this.group(r))), names = rows.filter((r) => !can.has(this.group(r))).map((r) => r.partyName);
      if (names.length) this.error.set(`مش هينفع يتدفع دلوقتي لـ ${names.join(' و')}: موقوف، أو مالوش باقي في ${s.label}.`);
      const start = new Map(rows.filter((r) => can.has(this.group(r))).map((r) => { const k = this.group(r), here = rounded(r.amount), most = can.get(k)!; return [k, exact(here > 0n && here < most ? here : most)] as const; }));
      if (start.size) { this.start.set(start); this.sheet.set(s); }
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر تحميل مستحقات الشهر')); }
    finally { this.busy.set(false); }
  }
  /** بعد السداد: الرسالة والأرقام الجديدة */
  async saved(text: string): Promise<void> { await this.load(); this.done.set(text); }

  private idem() { return { headers: new HttpHeaders({ 'Idempotency-Key': `oi-${crypto.randomUUID()}` }) }; }

  constructor() {
    effect(() => { this.side(); untracked(() => { this.bucket.set(''); this.type.set(''); this.picked.set(this.none); this.done.set(''); void this.load(); }); });
  }

  money(v: string): string { return formatMoney(v); }

  toolsSpec(): ToolsSpec {
    const side = this.side() === 'receivable' ? 'لنا' : 'علينا';
    return { title: `الذمم — ${side}`, file: `الذمم-${side}.xlsx`, numCols: [5, 6], head: ['الجهة', 'النوع', 'المستند', 'التاريخ', 'الاستحقاق', 'العمر (يوم)', 'المتبقي'],
      rows: this.rows().map((r) => { const old = r.date === '1900-01-01'; return [r.partyName, r.kindLabel, r.ref, old ? '' : r.date, r.dueDate, old ? '' : r.age, this.shown(r)]; }) };
  }

  private seq = 0;
  async load(): Promise<void> {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    try {
      const d = await firstValueFrom(this.http.get<Data>(`/api/v1/gl/open-items?side=${this.side()}&asOf=${this.asOf}`));
      if (my !== this.seq) return;
      this.data.set(d);
      if (!d.rows.some((r) => typeOf(r) === this.type())) this.type.set('');
      this.picked.update((s) => new Set(d.rows.map((r) => this.group(r)).filter((k) => k && s.has(k))));
      this.error.set('');
    } catch (err) { if (my !== this.seq) return; this.data.set(null); this.error.set(errorMessage(err, 'تعذّر تحميل الذمم')); }
  }

  /** زر السطر بنفس شرط نافذة الصرف (والسيرفر) لكل نوع؛ والتحصيل بصلاحيته */
  private readonly payable = new Set<string>(payKinds(this.session).map((k) => k.id));
  canPay(r: Row): boolean {
    const kind: Record<string, string> = { 'supplier-payment': 'supplier', 'sub-payment': 'subcontractor', 'expense-payment': 'expense', 'asset-payment': 'asset', dues: r.action.personType ?? '' };
    return (r.action.type === 'client-collection' ? this.session.can('clients.collections', 'add') : this.payable.has(kind[r.action.type] ?? '')) && !/^0*(\.0*)?$/.test(this.left(r));
  }
  waiting(r: Row): boolean { return !!r.pending && !/^0*(\.0*)?$/.test(r.pending); }
  private left(r: Row): string { return r.available ?? r.amount; }

  /** سداد: نافذة الصرف الموحّدة · تحصيل: النافذة هنا */
  act(r: Row): void {
    if (this.side() === 'receivable') { void this.open(r); return; }
    const a = r.action, amount = this.left(r), of = (kind: PayKind, party: unknown, more: PayStart = {}) => this.pay.emit({ kind, party: String(party ?? ''), amount, ...more });
    this.done.set('');
    if (a.type === 'supplier-payment') of('supplier', a.supplierId, a.invoiceId ? { invoiceId: a.invoiceId } : {});
    else if (a.type === 'sub-payment') of('subcontractor', a.subcontractorId, a.projectId ? { projectId: a.projectId } : {});
    else if (a.type === 'expense-payment') of('expense', a.expenseId);
    else if (a.type === 'asset-payment') of('asset', a.assetId || `sup:${a.supplierId}`);
    else of(a.personType as PayKind, a.personId, { amount: '' });
  }

  async open(r: Row): Promise<void> {
    this.done.set(''); this.formError.set('');
    this.f = { amount: exact(amountOf(this.left(r))), date: today(), method: 'نقدي', treasuryId: '', notes: '' };
    this.files = [];
    this.row.set(r);
    this.treasuries.set(await loadTreasuryOptions(this.http));
    if (this.treasuries().length === 1) this.f.treasuryId = this.treasuries()[0].id;
  }

  async save(): Promise<void> {
    const r = this.row();
    if (!r || this.busy()) return;
    const a = r.action, notes = this.f.notes.trim(), d = this.diff(), miss = d?.why();
    if (miss) { this.formError.set(miss); return; }
    const closed = d?.text() ?? '';
    this.busy.set(true);
    try {
      const x = await firstValueFrom(this.http.post<{ id?: string }>('/api/v1/client-collections', { customerId: a.customerId, certificateId: a.certificateId ?? undefined, revenueInvoiceId: a.revenueInvoiceId ?? undefined, collectionDate: this.f.date,
        amount: String(this.f.amount).trim(), method: this.f.method, treasuryId: this.f.treasuryId || undefined, ...(notes ? { notes } : {}), ...d?.value() }, this.idem()));
      const warn = this.canFile && x.id ? await uploadAll(this.http, 'client-collections', x.id, this.files) : '';
      this.row.set(null);
      await this.saved(warn || `اتسجّل التحصيل${closed}`);
    } catch (err) { this.formError.set(errorMessage(err, 'تعذّر الحفظ')); void d?.load(); }
    finally { this.busy.set(false); }
  }
}
