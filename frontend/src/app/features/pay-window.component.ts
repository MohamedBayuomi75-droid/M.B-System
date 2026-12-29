import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { uploadAll } from '../core/document-files';
import { DuesMonth, loadDuesMonth, monthName, payMany, personKind, shiftMonth } from '../core/dues-month';
import { fmtDate } from '../core/legacy-format';
import { formatMoney } from '../core/money';
import { amountOf, cash, exact, spread, typed } from '../core/pay-check';
import { errorMessage, SessionService } from '../core/session.service';
import { loadTreasuryOptions, TreasuryOption, treasuryText } from '../core/treasury-options';
import { PAY_CARDS, PAY_STYLES } from './pay-styles';
import { RecordFilesComponent } from './record-files.component';

export type PayKind = 'supplier' | 'subcontractor' | 'employee' | 'worker' | 'supervisor' | 'driver' | 'equipment' | 'asset' | 'expense';
/** الأطراف اللي بيتدفع لها، وصلاحية كل واحد من صفحته */
export const PAY_KINDS: readonly { id: PayKind; label: string; page: string; files: string }[] = [
  { id: 'supplier', label: 'مورد', page: 'ledger.payments', files: 'ledger.payments' },
  { id: 'subcontractor', label: 'مقاول باطن', page: 'subcontractors.home', files: 'subcontractor-payments' },
  { id: 'employee', label: 'موظف', page: 'workerDues', files: 'workerPayments' },
  { id: 'worker', label: 'عامل', page: 'workerDues', files: 'workerPayments' },
  { id: 'supervisor', label: 'مشرف', page: 'workerDues', files: 'workerPayments' },
  { id: 'driver', label: 'سائق', page: 'workerDues', files: 'workerPayments' },
  { id: 'equipment', label: 'معدة مؤجرة', page: 'workerDues', files: 'workerPayments' },
  { id: 'asset', label: 'مورد أصل ثابت (آجل)', page: 'gl.assets', files: 'fixed-assets' },
  { id: 'expense', label: 'مصروف آجل', page: 'expenses', files: 'general-expenses' },
];
/** الأنواع اللي المستخدم يقدر يدفع لها فعلًا (بنفس شرط السيرفر): سداد المصروف الآجل بإجراء «دفع»، والباقي بصلاحية الإضافة في صفحته */
export const payKinds = (s: SessionService) => PAY_KINDS.filter((k) => (k.id === 'expense' ? s.can(k.page) && !!s.me()?.docActions?.pay : s.can(k.page, 'add')));
const PEOPLE = new Set<string>(['employee', 'worker', 'supervisor', 'driver', 'equipment']);
/** سند مفتوح من «علينا» (gl/open-items) */
export interface PayStart { kind?: PayKind; party?: string; invoiceId?: string; projectId?: string; amount?: string; method?: string }
interface OpenAction { type: string; supplierId?: string; assetId?: string | null; expenseId?: string }
interface OpenRow { partyId: string; partyName: string; ref: string; amount: string; available?: string; action: OpenAction }
interface Party { id: string; name: string; /** المستحق له دلوقتي؛ null = مش ظاهر للمستخدم */ due: string | null; held?: string | null; /** سلفة عليه أكتر من حقه */ owes?: string; row?: OpenRow }
interface Invoice { id: string; invoiceNo: string; date: string; remaining: string; checked: boolean; amount: string }
type Move = 'due' | 'advance' | 'retention';
const METHODS = ['نقدي', 'تحويل بنكي', 'شيك'] as const;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());

/**
 * سند الصرف: نافذة واحدة لكل الأطراف. بتسجّل المستند الأصلي نفسه لكل نوع (دفعة مورد، دفعة مقاول باطن، صرف مستحقات، سداد مصروف أو أصل)
 * بقيوده وقواعده زي ما هي؛ الفحوص هنا تنبيه، والسيرفر هو الحكم. النافذة مابتتقفلش وهي بتحفظ: الدفع كان هيتسجّل والجدول مايتحدّثش، فيتدفع مرتين.
 */
@Component({
  selector: 'app-pay-window',
  imports: [FormsModule, RecordFilesComponent],
  styles: [PAY_STYLES, PAY_CARDS],
  template: `
    <div class="modal-overlay" id="pwModal">
      <form class="modal wide" id="pwForm" role="dialog" aria-modal="true" aria-labelledby="pwTitle" (ngSubmit)="save()">
        <div class="modal-header"><h3 id="pwTitle">{{ only() === 'supplier' ? 'دفعة مورد' : 'سند صرف' }}</h3><button type="button" class="modal-close" aria-label="إغلاق" [disabled]="busy()" (click)="closed.emit()">×</button></div>
        <div class="modal-body">
          <div class="form-grid">
            @if (kinds.length > 1 && !only()) { <label>نوع الطرف * <select class="input" id="pwKind" name="kind" [ngModel]="kind()" (ngModelChange)="pickKind($event)"><option value="">الدفع لمين؟</option>@for (k of kinds; track k.id) { <option [value]="k.id">{{ k.label }}</option> }</select></label> }
            <label>{{ kind() === 'expense' ? 'المصروف' : kind() === 'asset' ? 'المورد والأصل' : 'الاسم' }} * <select class="input" id="pwParty" name="party" [disabled]="!kind() || loading()" [ngModel]="partyId()" (ngModelChange)="pickParty($event)"><option value="">{{ !kind() ? 'اختار نوع الطرف الأول' : loading() ? 'جاري التحميل…' : parties().length ? 'اختار من القايمة' : isPerson() || kind() === 'supplier' || kind() === 'subcontractor' ? 'مفيش حد متسجّل من النوع ده' : 'مفيش حاجة باقي عليها فلوس' }}</option>@for (p of parties(); track p.id) { <option [value]="p.id">{{ p.name }}{{ dueText(p) }}</option> }</select></label>
            <label>نوع الحركة <select class="input" id="pwMove" name="move" [disabled]="moves().length < 2" [ngModel]="move()" (ngModelChange)="pickMove($event)">@for (m of moves(); track m.id) { <option [value]="m.id">{{ m.label }}</option> }</select></label>
            @if (isPerson()) { <label>عن شهر <select class="input" id="pwMonth" name="month" [ngModel]="month()" (ngModelChange)="pickMonth($event)">@for (m of months(); track m) { <option [value]="m">{{ monthName(m) }}</option> }</select></label> }
            <label>تاريخ الدفع * <input class="input" type="date" id="pwDate" name="date" [ngModel]="date()" (ngModelChange)="date.set($event)" required></label>
            <label>المبلغ * <input class="input" id="pwAmount" name="amount" inputmode="decimal" autocomplete="off" [ngModel]="amount()" (ngModelChange)="typeAmount($event)" (blur)="tidy()"></label>
            <label>طريقة الدفع <select class="input" id="pwMethod" name="method" [ngModel]="method()" (ngModelChange)="pickMethod($event)">@for (m of methods(); track m) { <option [value]="m">{{ m }}</option> }</select></label>
            @if (treasuries().length) { <label>{{ method() === 'نقدي' ? 'الخزنة (المتاح)' : 'البنك (المتاح)' }} * <select class="input" id="pwTreasury" name="treasury" [ngModel]="treasuryId()" (ngModelChange)="treasuryId.set($event)"><option value="">{{ choices().length ? 'اختار…' : method() === 'نقدي' ? 'مفيش خزنة متعرّفة' : 'مفيش حساب بنك متعرّف' }}</option>@for (t of choices(); track t.id) { <option [value]="t.id">{{ treasuryText(t) }}</option> }</select></label> }
            @if (hasRef()) { <label>{{ method() === 'شيك' ? 'رقم الشيك *' : 'رقم التحويل أو الإيصال' }} <input class="input" id="pwRef" name="ref" maxlength="120" autocomplete="off" [placeholder]="method() === 'شيك' ? '' : 'اختياري'" [ngModel]="reference()" (ngModelChange)="reference.set($event)"></label> }
            @if (method() === 'شيك') {
              <label>البنك المسحوب عليه <input class="input" id="pwBank" name="bank" maxlength="120" placeholder="اختياري" [(ngModel)]="chequeBank"></label>
              <label>تاريخ استحقاق الشيك <input class="input" type="date" id="pwDue" name="due" [(ngModel)]="chequeDue"></label>
            }
            @if (kind() === 'subcontractor' && projects().length) { <label>المشروع <select class="input" id="pwProject" name="project" [ngModel]="projectId()" (ngModelChange)="projectId.set($event)"><option value="">من غير مشروع</option>@for (p of projects(); track p.id) { <option [value]="p.id">{{ p.name }}</option> }</select></label> }
          </div>
          @if (party(); as p) { <p class="pay-hint" id="pwDueLine">{{ dueLine(p) }}</p> }
          @if (method() === 'شيك') { <p class="pay-hint">الشيك بيظهر في صفحة الشيكات «صادرة تحت الصرف» لحد ما البنك يصرفه.</p> }

          @if (kind() === 'supplier' && move() === 'due' && partyId()) {
            <h4 class="pay-h">الفواتير اللي بتتسدد</h4>
            @if (invoices().length) {
              <div class="table-wrap pay-rows"><table class="data-table pay-cards" id="pwInvoices">
                <thead><tr><th class="no-sort"></th><th class="no-sort">الفاتورة</th><th class="no-sort">التاريخ</th><th class="no-sort">الباقي منها</th><th class="no-sort">هيتدفع عليها</th></tr></thead>
                <tbody>@for (i of invoices(); track i.id) { <tr [attr.data-invid]="i.id"><td class="pay-pick"><input type="checkbox" class="pw-inv" [attr.aria-label]="'سداد فاتورة ' + i.invoiceNo" [checked]="i.checked" (change)="check(i, $any($event.target).checked); $event.stopPropagation()"></td><td class="pay-top"><strong>{{ i.invoiceNo || '—' }}</strong></td><td>{{ fmtDate(i.date) }}</td><td class="pay-num">{{ money(i.remaining) }}</td>
                  <td class="pay-full">@if (i.checked) { <input class="input pay-amt pw-inv-amt" inputmode="decimal" autocomplete="off" [attr.aria-label]="'المبلغ على فاتورة ' + i.invoiceNo" [name]="'inv-' + i.id" [ngModel]="i.amount" (ngModelChange)="typeInvoice(i, $event)"> } @else { — }</td></tr> }</tbody>
              </table></div>
            } @else { <p class="pay-hint" id="pwNoInvoices">مفيش فواتير عليها باقي للمورد ده. الدفعة هتتسجّل على الحساب.</p> }
          }

          @if (total(); as n) {
            <div class="pay-sum" id="pwSum">
              <div><small>المبلغ</small><b id="pwTotal">{{ cash(n) }}</b></div>
              <div><small>{{ afterParty().label }}</small><b [class.pay-warn]="afterParty().warn">{{ afterParty().text }}</b></div>
              <div><small>{{ treasury() ? 'المتاح في ' + treasury()!.name + ' بعد الدفع' : 'المتاح بعد الدفع' }}</small><b [class.pay-warn]="!!short()">{{ after() === null ? '—' : cash(after()!) }}</b></div>
            </div>
          }
          @if (note(); as t) { <p class="pay-hint" id="pwHint">{{ t }}</p> }
          @if (short(); as s) { <div class="pay-bad" role="alert" id="pwShort">المتاح في {{ treasury()?.name }} {{ money(treasury()?.available) }}، أقل من المطلوب بـ {{ cash(s) }}. اختار غيرها أو قلّل المبلغ.</div> }
          @if (overLimit(); as t) { <div class="pay-bad" role="alert" id="pwLimit">{{ t }}</div> }
          @if (excess(); as x) { @if (move() === 'due') { <label class="pay-adv"><input type="checkbox" id="pwAdvance" name="advance" [ngModel]="advance()" (ngModelChange)="advance.set($event)"> <span>سجّل الزيادة سلفة على {{ party()?.name }} ({{ cash(x) }})، وتتخصم من مستحقاته الجاية.</span></label> } }
          <label class="gx-f fx-notes">ملاحظات<textarea class="input" id="pwNotes" name="notes" rows="3" [attr.maxlength]="kind() === 'expense' ? 1000 : 2000" placeholder="اختياري" [(ngModel)]="notes"></textarea></label>
          @if (canFile()) { <app-record-files [collection]="filesOn()" [files]="files" [canEdit]="true" inputId="pwFile" /> }
          @if (error()) { <div class="pay-bad" role="alert" id="pwError">{{ error() }}</div> }
        </div>
        <div class="modal-footer">
          @if (why(); as w) { <small class="pay-why" id="pwWhy">{{ w }}</small> }
          <button type="submit" class="btn btn-primary" id="pwSave" [disabled]="busy() || !!why()">{{ busy() ? 'جاري الحفظ…' : total() ? 'دفع ' + cash(total()!) + ' ج.م' : 'دفع' }}</button>
        </div>
      </form>
    </div>`,
})
export class PayWindowComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  /** نوع طرف واحد بس (من صفحته): النوع مابيظهرش */
  readonly only = input<PayKind | ''>('');
  readonly start = input<PayStart>({});
  readonly closed = output<void>();
  readonly saved = output<string>();
  readonly kinds = payKinds(this.session);
  readonly fmtDate = fmtDate; readonly money = formatMoney; readonly cash = cash; readonly monthName = monthName; readonly treasuryText = treasuryText;

  readonly kind = signal<PayKind | ''>('');
  readonly partyId = signal('');
  readonly move = signal<Move>('due');
  readonly date = signal(today());
  readonly amount = signal('');
  readonly method = signal<string>(METHODS[0]);
  readonly treasuryId = signal('');
  readonly reference = signal('');
  readonly projectId = signal('');
  readonly month = signal('');
  readonly advance = signal(false);
  readonly invoices = signal<Invoice[]>([]);
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  chequeBank = ''; chequeDue = ''; notes = '';
  files: File[] = [];
  /** المبلغ المكتوب باليد مابيتغيّرش لوحده مع اختيار الفواتير */
  private typed = false;

  // ---------------- القوايم (كل واحدة بتتحمّل أول ما نوعها يتختار)
  private readonly treasuryRows = signal<TreasuryOption[]>([]);
  /** الخزائن وصلت: قبل كده الحفظ مستني، عشان مايتسجّلش دفع من غير خزنة */
  private readonly ready = signal(false);
  /** المصروف الآجل بيتسدد من حساب الخزنة نفسه (options المصروفات)، والباقي من الخزنة */
  private readonly expenseRows = signal<TreasuryOption[]>([]);
  private readonly suppliers = signal<Party[]>([]);
  private readonly subs = signal<Party[]>([]);
  private readonly open = signal<OpenRow[] | null>(null);
  private readonly sheet = signal<DuesMonth | null>(null);
  private readonly contracts = signal<{ subcontractorId: string; projectId: string }[]>([]);
  private readonly projectNames = signal<Map<string, string>>(new Map());

  readonly isPerson = computed(() => PEOPLE.has(this.kind()));
  readonly parties = computed<Party[]>(() => {
    const k = this.kind(), rows = this.open() ?? [];
    if (k === 'supplier') return this.suppliers().map((s) => ({ ...s, due: this.dueOf(s.id) }));
    if (k === 'subcontractor') return this.subs();
    if (k === 'asset') return rows.filter((r) => r.action.type === 'asset-payment').map((r) => ({ id: r.action.assetId || `sup:${r.action.supplierId}`, name: [r.partyName, r.ref === '—' ? 'رصيد افتتاحي' : r.ref].join(' — '), due: r.available ?? r.amount, row: r }));
    if (k === 'expense') return rows.filter((r) => r.action.type === 'expense-payment').map((r) => ({ id: String(r.action.expenseId), name: [r.ref, r.partyName].join(' — '), due: r.amount, row: r }));
    return (this.sheet()?.rows ?? []).filter((r) => r.kind === k && !r.stopped && (!r.gone || amountOf(r.payable) > 0n)).map((r) => ({ id: r.id, name: r.code ? `${r.name} (${r.code})` : r.name, due: r.payable, ...(r.left.startsWith('-') ? { owes: r.left.slice(1) } : {}) }));
  });
  private dueOf(supplierId: string): string | null { const o = this.open(); return o ? exact(o.filter((r) => r.action.type === 'supplier-payment' && r.action.supplierId === supplierId).reduce((a, r) => a + amountOf(r.amount), 0n)) : null; }
  readonly party = computed(() => this.parties().find((p) => p.id === this.partyId()) ?? null);
  readonly projects = computed(() => [...new Set(this.contracts().filter((c) => c.subcontractorId === this.partyId()).map((c) => c.projectId))].map((id) => ({ id, name: this.projectNames().get(id) ?? id })));
  readonly moves = computed<{ id: Move; label: string }[]>(() => {
    const due = { id: 'due' as const, label: 'سداد مستحق' };
    if (this.kind() === 'supplier') return [due, { id: 'advance', label: 'دفعة مقدمة (على الحساب)' }];
    if (this.kind() === 'subcontractor') return [due, { id: 'retention', label: 'رد محتجز' }];
    return this.isPerson() ? [due, { id: 'advance', label: 'سلفة' }] : [due];
  });
  readonly methods = computed<readonly string[]>(() => (this.kind() === 'supplier' || this.kind() === 'subcontractor' || !this.kind() ? METHODS : METHODS.slice(0, 2)));
  readonly months = computed(() => {
    const s = this.sheet(); if (!s) return this.month() ? [this.month()] : [];
    const first = s.openingDate.slice(0, 7), out: string[] = [];
    for (let m = s.last, i = 0; i < 12 && m >= first; i++, m = shiftMonth(m, -1)) out.push(m);
    return out;
  });
  readonly treasuries = computed(() => (this.kind() === 'expense' ? this.expenseRows() : this.treasuryRows()));
  /** نقدي = خزنة أو عهدة موقع؛ والتحويل والشيك من حساب بنك */
  readonly choices = computed(() => this.treasuries().filter((t) => (t.kind === 'bank') === (this.method() !== METHODS[0])));
  readonly hasRef = computed(() => this.kind() !== 'expense' || this.method() !== METHODS[0]);
  readonly treasury = computed(() => this.choices().find((t) => t.id === this.treasuryId()) ?? null);

  // ---------------- الأرقام
  /** الأشخاص بالقرش، والمستندات بكل خانات رصيدها عشان تتقفل بالكامل */
  readonly total = computed(() => typed(this.amount(), this.isPerson() ? 2 : 6));
  readonly split = computed(() => (this.kind() === 'supplier' && this.move() === 'due' ? spread(this.amount(), this.invoices()) : null));
  readonly after = computed(() => { const t = this.treasury(), n = this.total(); return !t || n === null || t.available === null ? null : amountOf(t.available) - n; });
  /** الشيك مابيخصمش من البنك غير وقت صرفه، فالمتاح مابيوقفوش */
  readonly short = computed(() => { const a = this.after(); return a !== null && a < 0n && this.method() !== 'شيك' ? -a : null; });
  /** الزيادة عن مستحق الشخص: سلفة */
  readonly excess = computed(() => { const p = this.party(), n = this.total(); if (!this.isPerson() || !p || n === null) return null; const x = n - amountOf(p.due); return x > 0n ? x : null; });
  private readonly limit = computed(() => { const p = this.party(), k = this.kind(); if (!p || this.isPerson() || k === 'supplier') return null; return this.move() === 'retention' ? p.held ?? null : p.due; });
  readonly overLimit = computed(() => { const l = this.limit(), n = this.total(); return l !== null && n !== null && n > amountOf(l) ? `المبلغ أكبر من ${this.move() === 'retention' ? 'المحتجز له' : 'الباقي'} (${formatMoney(l)}).` : ''; });
  readonly afterParty = computed<{ label: string; text: string; warn: boolean }>(() => {
    const p = this.party(), n = this.total() ?? 0n, due = this.move() === 'retention' ? p?.held : p?.due, label = this.move() === 'retention' ? 'المحتجز بعد الدفع' : p?.row ? 'الباقي بعد الدفع' : 'الباقي له بعد الدفع';
    if (!p || due === null || due === undefined) return { label, text: '—', warn: false };
    const d = amountOf(due) - n;
    if (d >= 0n) return { label, text: cash(d), warn: false };
    return this.kind() === 'supplier' ? { label: 'تحت الحساب عنده بعد الدفع', text: cash(-d), warn: false } : this.isPerson() ? { label: 'سلفة عليه بعد الدفع', text: cash(-d), warn: true } : { label, text: cash(d), warn: true };
  });
  readonly note = computed(() => {
    const s = this.split(); if (!s || !this.total() || !this.partyId() || !this.invoices().length) return '';
    if (s.rest < 0n) return '';
    return s.sum === 0n ? 'مااخترتش فاتورة، فالدفعة هتتسجّل على حساب المورد وتتخصم من الأقدم.' : s.rest > 0n ? `${cash(s.rest)} من غير فاتورة، وهيتسجّلوا على حساب المورد.` : 'المبلغ متوزّع بالكامل على الفواتير.';
  });
  dueText(p: Party): string { return p.due && amountOf(p.due) > 0n ? ` — ${this.kind() === 'expense' || this.kind() === 'asset' ? 'الباقي' : 'له'} ${formatMoney(p.due)}` : ''; }
  dueLine(p: Party): string {
    const k = this.kind(), due = p.due === null ? '' : formatMoney(p.due);
    if (this.isPerson()) { const m = monthName(this.month()); if (p.owes) return `مالوش باقي لحد ${m}، وعليه سلفة ${formatMoney(p.owes)}${this.move() === 'advance' ? '. السلفة الجديدة بتتضاف عليها، والاتنين بيتخصموا' : ' بتتخصم'} من مستحقاته الجاية.`; return this.move() === 'advance' ? `الباقي له لحد ${m}: ${due}. السلفة بتتخصم منه الأول، واللي يزيد عنه بيتخصم من مستحقاته الجاية.` : `الباقي له لحد ${m}: ${due}. الدفع هيتحسب على ${m} حتى لو تاريخه في شهر تاني.`; }
    if (k === 'subcontractor') return p.due === null ? 'رصيده مش ظاهر ليك لأن له مشروعات مش من صلاحياتك.' : `المستحق له: ${due} · المحتجز: ${formatMoney(p.held ?? '0')}`;
    if (k === 'asset') return `الباقي من ثمنه: ${due}. السداد بيتسجّل بانتظار الاعتماد من مستخدم تاني، وبعد الاعتماد بيترحّل القيد.`;
    return `${k === 'expense' ? 'الباقي من المصروف' : 'المستحق له'}: ${due || '—'}`;
  }

  // ---------------- الاختيارات
  async ngOnInit() {
    const s = this.start(), kind = this.only() || this.kinds.find((k) => k.id === s.kind)?.id || (this.kinds.length === 1 ? this.kinds[0].id : '');
    void loadTreasuryOptions(this.http).then((t) => { this.treasuryRows.set(t); this.ready.set(true); this.preselect(); });
    if (kind) await this.pickKind(kind);
    if (s.method && this.methods().includes(s.method)) this.pickMethod(s.method);
    if (!s.party || this.error()) return;
    if (!this.parties().some((p) => p.id === s.party)) { this.error.set('الطرف ده موقوف، أو مابقاش له رصيد مفتوح. اختار من القايمة.'); return; }
    await this.pickParty(s.party);
    if (s.projectId && this.projects().some((p) => p.id === s.projectId)) this.projectId.set(s.projectId);
    const inv = this.invoices().find((i) => i.id === s.invoiceId);
    if (inv) this.check(inv, true); else if (s.amount) this.amount.set(exact(amountOf(s.amount)));
  }
  private get<T>(url: string): Promise<T> { return firstValueFrom(this.http.get<T>(url)); }
  async pickKind(k: PayKind | ''): Promise<void> {
    this.kind.set(k); this.partyId.set(''); this.move.set('due'); this.invoices.set([]); this.amount.set(''); this.typed = false; this.advance.set(false); this.error.set('');
    if (!this.methods().includes(this.method())) this.method.set(METHODS[0]);
    this.treasuryId.set(''); this.preselect();
    if (!k) return;
    this.loading.set(true);
    try {
      const jobs: Promise<unknown>[] = [];
      if (['supplier', 'asset', 'expense'].includes(k) && !this.open()) jobs.push(this.get<{ rows: OpenRow[] }>('/api/v1/gl/open-items?side=payable').then((d) => this.open.set(d.rows)));
      if (k === 'supplier' && !this.suppliers().length) jobs.push(this.get<{ supplierId: string; name: string }[]>('/api/v1/supplier-payments/balances').then((d) => this.suppliers.set(d.map((x) => ({ id: x.supplierId, name: x.name, due: null }))))); // نفس صلاحية الدفعات، مش الفواتير
      if (k === 'subcontractor' && !this.subs().length) jobs.push(this.loadSubs());
      if (k === 'expense' && !this.expenseRows().length) jobs.push(this.get<{ treasuries: { accountId: string; name: string; kind: string; available: string | null }[] }>('/api/v1/general-expenses/options').then((o) => this.expenseRows.set(o.treasuries.map((t) => ({ id: t.accountId, code: '', name: t.name, kind: t.kind, kindLabel: '', available: t.available })))));
      if (PEOPLE.has(k) && !this.sheet()) jobs.push(this.loadSheet());
      await Promise.all(jobs); this.preselect();
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر تحميل القايمة')); }
    finally { this.loading.set(false); }
  }
  private async loadSubs() {
    const [rows, contracts, o] = await Promise.all([this.get<{ id: string; name: string; active?: boolean; due: string | null; retentionDue: string | null }[]>('/api/v1/subcontractors/parties'), this.get<{ subcontractorId: string; projectId: string }[]>('/api/v1/subcontractors/contracts'), this.get<{ projects: { id: string; name: string }[] }>('/api/v1/subcontractors/options')]);
    this.subs.set(rows.map((r) => ({ id: r.id, name: r.name, due: r.due, held: r.retentionDue }))); this.contracts.set(contracts); this.projectNames.set(new Map(o.projects.map((p) => [p.id, p.name])));
  }
  private async loadSheet(month = '') { const d = await loadDuesMonth(this.http, month); this.sheet.set(d); this.month.set(d.month); if (d.payDate > this.date()) this.date.set(d.payDate); }
  /** لو مفيش غير خزنة أو بنك واحد ينفع، بيتختار لوحده */
  private preselect() { const c = this.choices(); if (!c.some((t) => t.id === this.treasuryId())) this.treasuryId.set(c.length === 1 ? c[0].id : ''); }
  pickMethod(m: string) { this.method.set(m); this.preselect(); }
  async pickParty(id: string): Promise<void> {
    this.partyId.set(id); this.invoices.set([]); this.projectId.set(''); this.typed = false; this.amount.set(''); this.advance.set(false); this.error.set('');
    if (!id) return;
    if (this.kind() !== 'supplier') { this.fill(); return; }
    try {
      const list = await firstValueFrom(this.http.get<{ id: string; invoiceNo: string; date: string; remaining: string }[]>('/api/v1/supplier-payments/open-invoices', { params: { supplierId: id } }));
      if (this.partyId() === id) this.invoices.set([...list].sort((a, b) => a.date.localeCompare(b.date)).map((i) => ({ ...i, checked: false, amount: '' })));
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر تحميل الفواتير')); }
  }
  pickMove(m: Move) { this.move.set(m); this.advance.set(false); this.typed = false; this.amount.set(''); this.invoices.update((xs) => xs.map((i) => ({ ...i, checked: false, amount: '' }))); this.fill(); }
  async pickMonth(m: string): Promise<void> {
    this.error.set('');
    try { await this.loadSheet(m); if (!this.typed) this.fill(); } catch (err) { this.error.set(errorMessage(err, 'تعذّر تحميل مستحقات الشهر')); }
  }
  /** المبلغ المقترح: المستحق كله (والمحتجز كله لرد المحتجز)؛ السلفة والدفعة المقدمة بتتكتب باليد */
  private fill() {
    const p = this.party(), v = this.move() === 'advance' || this.kind() === 'supplier' ? null : this.move() === 'retention' ? p?.held : p?.due;
    this.amount.set(v && amountOf(v) > 0n ? exact(amountOf(v)) : '');
  }
  typeAmount(v: string) { this.amount.set(v); this.typed = !!String(v ?? '').trim(); this.advance.set(false); this.error.set(''); }
  tidy() { const n = this.total(); if (n !== null) this.amount.set(exact(n)); }
  private follow() { if (!this.typed) { const s = spread('0', this.invoices()).sum; this.amount.set(s ? exact(s) : ''); } }
  check(i: Invoice, on: boolean) {
    // المبلغ مكتوب: الفاتورة بتاخد اللي فاضل منه؛ وإلا بتاخد باقيها كله والمبلغ بيمشي وراها
    const rest = this.typed ? spread(this.amount(), this.invoices()).rest : amountOf(i.remaining), full = amountOf(i.remaining), take = rest > 0n && rest < full ? rest : full;
    this.invoices.update((xs) => xs.map((x) => (x.id === i.id ? { ...x, checked: on, amount: on ? exact(take) : '' } : x))); this.follow();
  }
  typeInvoice(i: Invoice, v: string) { this.invoices.update((xs) => xs.map((x) => (x.id === i.id ? { ...x, amount: v } : x))); this.follow(); }

  /** أول حاجة ناقصة قبل الحفظ */
  why(): string {
    const s = this.split();
    if (!this.kind()) return 'اختار نوع الطرف';
    if (!this.partyId()) return this.kind() === 'expense' ? 'اختار المصروف' : 'اختار الاسم';
    if (!this.total()) return 'اكتب المبلغ';
    if (!this.date()) return 'اكتب تاريخ الدفع';
    if (this.isPerson() && this.date().slice(0, 7) < this.month()) return `تاريخ الدفع قبل شهر ${monthName(this.month())}`;
    if (!this.ready()) return 'جاري تحميل الخزائن…';
    if (this.treasuries().length && !this.treasury()) return this.method() === METHODS[0] ? 'اختار الخزنة' : 'اختار البنك';
    if (this.method() === 'شيك' && !this.reference().trim()) return 'اكتب رقم الشيك';
    if (this.short()) return 'المتاح مش كفاية';
    if (this.overLimit()) return 'المبلغ أكبر من الباقي';
    if (s?.bad) return 'راجع المبالغ اللي على الفواتير';
    if (s && s.rest < 0n) return `اللي على الفواتير أكبر من المبلغ بـ ${cash(-s.rest)}`;
    return this.excess() && this.move() === 'due' && !this.advance() ? 'وافق على تسجيل الزيادة سلفة أو قلّل المبلغ' : '';
  }
  readonly filesOn = computed(() => PAY_KINDS.find((k) => k.id === this.kind())?.files ?? '');
  /** الرصيد الافتتاحي لأصل مالوش سجل يتعلّق عليه ملف */
  canFile(): boolean { const k = PAY_KINDS.find((x) => x.id === this.kind()); return !!k && this.session.can(k.page, 'edit') && !this.partyId().startsWith('sup:'); }

  private async send(): Promise<{ owner: string }> {
    const k = this.kind(), id = this.partyId(), amount = exact(this.total()!), date = this.date(), method = this.method(), treasuryId = this.treasury()?.id, notes = this.notes.trim(), ref = this.hasRef() ? this.reference().trim() : '';
    const opt = { ...(notes ? { notes } : {}), ...(treasuryId ? { treasuryId } : {}) }, cheque = method === 'شيك' ? { ...(this.chequeBank.trim() ? { chequeBank: this.chequeBank.trim() } : {}), ...(this.chequeDue ? { chequeDue: this.chequeDue } : {}) } : {};
    if (this.isPerson()) {
      const r = await payMany(this.http, { month: this.month(), date, items: [{ personType: k, personId: id, amount }], ...opt, ...(ref ? { reference: ref } : {}), ...(this.move() === 'advance' ? { type: 'advance' } : {}), ...(this.advance() ? { advance: true } : {}) });
      return { owner: r.ids[0] };
    }
    const post = async (url: string, body: unknown) => String((await firstValueFrom(this.http.post<{ id?: string }>(url, body, { headers: new HttpHeaders({ 'Idempotency-Key': `pay-${crypto.randomUUID()}` }) }))).id ?? '');
    if (k === 'supplier') {
      const allocations = this.invoices().filter((i) => i.checked).map((i) => ({ invoiceId: i.id, amount: exact(typed(i.amount, 6)!) }));
      return { owner: await post('/api/v1/supplier-payments', { supplierId: id, date, direction: 'pay', method, amount, transferRef: ref, ...cheque, ...opt, ...(allocations.length ? { allocations } : { general: true }) }) };
    }
    if (k === 'subcontractor') return { owner: await post('/api/v1/subcontractors/payments', { subcontractorId: id, kind: this.move() === 'retention' ? 'retention' : 'pay', date, amount, method, ...(this.projectId() ? { projectId: this.projectId() } : {}), ...(ref ? { transferRef: ref } : {}), ...cheque, ...opt }) };
    if (k === 'expense') {
      const t = this.treasury();
      await post(`/api/v1/general-expenses/${encodeURIComponent(id)}/payments`, { payDate: date, amount, payMethod: method !== METHODS[0] ? 'bank' : t?.kind === 'custody' ? 'sites' : 'cash', ...(t ? { payAccountId: t.id } : {}), ...(ref ? { reference: ref } : {}), ...(notes ? { notes } : {}) });
      return { owner: id };
    }
    const supplierId = this.party()?.row?.action.supplierId;
    await post('/api/v1/fixed-assets/payments', { ...(id.startsWith('sup:') ? { supplierId } : { assetId: id }), date, amount, ...(ref ? { reference: ref } : {}), ...opt });
    return { owner: id.startsWith('sup:') ? '' : id };
  }
  async save(): Promise<void> {
    if (this.busy() || this.why()) return;
    this.busy.set(true); this.error.set('');
    try {
      const { owner } = await this.send(), warn = owner && this.canFile() ? await uploadAll(this.http, this.filesOn(), owner, this.files) : '';
      const t = this.treasury(), money = `${cash(this.total()!)} ج.م`, name = this.party()?.name ?? personKind(this.kind());
      this.saved.emit(warn || (this.kind() === 'asset' ? `اتسجّل سداد ${name}: ${money}، وبانتظار الاعتماد من مستخدم تاني` : `اتسجّل دفع ${name}: ${money}${t ? ` من ${t.name}` : ''}`));
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر الحفظ')); }
    finally { this.busy.set(false); }
  }
}
