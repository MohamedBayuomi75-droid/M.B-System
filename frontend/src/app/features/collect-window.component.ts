import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Component, computed, inject, input, OnInit, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { uploadAll } from '../core/document-files';
import { inBucket, lentOf, OpenDoc, partiesOf } from '../core/open-parties';
import { amountOf, cash, exact, typed } from '../core/pay-check';
import { errorMessage, SessionService } from '../core/session.service';
import { loadTreasuryOptions, TreasuryOption, treasuryText } from '../core/treasury-options';
import { CollectionDifferenceComponent } from './collection-difference.component';
import { PAY_STYLES } from './pay-styles';
import { RecordFilesComponent } from './record-files.component';

export type CollectKind = 'client' | 'supplier' | 'subcontractor' | 'employee' | 'worker' | 'supervisor' | 'driver' | 'equipment';
/** اللي النافذة بتبدأ بيه من السطر أو الرابط: العميل (أو اللي هيرجّع لنا فلوس)، والمستند لو التحصيل عليه بعينه */
export interface CollectStart { kind?: CollectKind; party?: string; certificateId?: string; revenueInvoiceId?: string; method?: string }
/** مين اللي بيدفع لنا، وصلاحية كل نوع من صفحته (نفس شرط السيرفر) */
const KINDS: readonly { id: CollectKind; label: string; page: string; files: string }[] = [
  { id: 'client', label: 'عميل', page: 'clients.collections', files: 'client-collections' },
  { id: 'supplier', label: 'مورد (استرداد)', page: 'ledger.payments', files: 'ledger.payments' },
  { id: 'subcontractor', label: 'مقاول باطن (استرداد)', page: 'subcontractors.home', files: 'subcontractor-payments' },
  { id: 'employee', label: 'موظف (استرداد سلفة)', page: 'workerDues', files: 'workerPayments' },
  { id: 'worker', label: 'عامل (استرداد سلفة)', page: 'workerDues', files: 'workerPayments' },
  { id: 'supervisor', label: 'مشرف (استرداد سلفة)', page: 'workerDues', files: 'workerPayments' },
  { id: 'driver', label: 'سائق (استرداد سلفة)', page: 'workerDues', files: 'workerPayments' },
  { id: 'equipment', label: 'معدة مؤجرة (استرداد زيادة)', page: 'workerDues', files: 'workerPayments' },
];
export const collectKinds = (s: SessionService) => KINDS.filter((k) => s.can(k.page, 'add'));
interface Named { id: string; name: string }
/** مقاول أو شخص عليه فلوس لنا: أكتر مبلغ ينفع يرجّعه، والمقترح، وشرحه */
interface Refund extends Named { label: string; max: bigint; start: bigint; line: string; projectId: string }
const METHODS = ['نقدي', 'تحويل بنكي', 'شيك'] as const, [CASH, , CHEQUE] = METHODS;
/** بدل المستند: على الحساب، أو دفعة مقدمة (السيرفر بيسجّلها طريقة لوحدها، التزام للعميل) */
const ACCOUNT = 'account', ADVANCE = 'advance', ADVANCE_METHOD = 'دفعة مقدمة';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());

/**
 * سند القبض: نافذة واحدة لكل فلوس داخلة من الأطراف. التحصيل من عميل نقدي أو تحويل أو شيك، على مستخلص أو فاتورة بعينها أو على الحساب أو دفعة مقدمة،
 * ومعاه إقفال الفرق؛ والاسترداد من مورد أو مقاول باطن، ومن شخص عليه سلفة. بتسجّل المستند الأصلي نفسه بقيوده وقواعده؛ الفحوص هنا تنبيه، والسيرفر هو الحكم.
 */
@Component({
  selector: 'app-collect-window',
  imports: [FormsModule, CollectionDifferenceComponent, RecordFilesComponent],
  styles: [PAY_STYLES],
  template: `
    <div class="modal-overlay" id="cwModal">
      <form class="modal wide" id="cwForm" role="dialog" aria-modal="true" aria-labelledby="cwTitle" (ngSubmit)="save()">
        <div class="modal-header"><h3 id="cwTitle">سند قبض / تحصيل</h3><button type="button" class="modal-close" aria-label="إغلاق" [disabled]="busy()" (click)="closed.emit()">×</button></div>
        <div class="modal-body">
          <div class="form-grid">
            @if (kinds.length > 1) { <label>التحصيل من * <select class="input" id="cwKind" name="kind" [ngModel]="kind()" (ngModelChange)="pickKind($event)">@for (k of kinds; track k.id) { <option [value]="k.id">{{ k.label }}</option> }</select></label> }
            <label>{{ partyName() }} * <select class="input" id="cwParty" name="party" [disabled]="loading()" [ngModel]="partyId()" (ngModelChange)="pickParty($event)"><option value="">{{ loading() ? 'جاري التحميل…' : parties().length ? 'اختار من القايمة' : 'مفيش حد من النوع ده عليه فلوس' }}</option>@for (p of parties(); track p.id) { <option [value]="p.id">{{ p.label }}</option> }</select></label>
            @if (isClient()) { <label>التحصيل على <select class="input" id="cwDoc" name="doc" [disabled]="!partyId()" [ngModel]="docId()" (ngModelChange)="pickDoc($event)">@for (d of docs(); track d.id) { <option [value]="d.id">{{ d.ref }} — الباقي {{ cash(d.open) }}</option> }<option value="account">على الحساب (من غير مستند)</option><option value="advance">دفعة مقدمة على شغل جاي</option></select></label> }
            <label>المبلغ * <input class="input" id="cwAmount" name="amount" inputmode="decimal" autocomplete="off" [ngModel]="amount()" (ngModelChange)="typeAmount($event)" (blur)="tidy()"></label>
            <label>تاريخ التحصيل * <input class="input" type="date" id="cwDate" name="date" [ngModel]="date()" (ngModelChange)="date.set($event)" required></label>
            <label>طريقة الدفع <select class="input" id="cwMethod" name="method" [ngModel]="method()" (ngModelChange)="pickMethod($event)">@for (m of methods(); track m) { <option [value]="m">{{ m }}</option> }</select></label>
            @if (isCheque()) {
              <label>رقم الشيك * <input class="input" id="cwRef" name="ref" maxlength="120" autocomplete="off" [ngModel]="reference()" (ngModelChange)="reference.set($event)"></label>
              <label>البنك المسحوب عليه <input class="input" id="cwBank" name="bank" maxlength="120" placeholder="اختياري" [(ngModel)]="chequeBank"></label>
              <label>تاريخ استحقاق الشيك <input class="input" type="date" id="cwDue" name="due" [(ngModel)]="chequeDue"></label>
            } @else {
              @if (treasuries().length) { <label>{{ method() === 'نقدي' ? 'الخزنة (المتاح)' : 'البنك (المتاح)' }} * <select class="input" id="cwTreasury" name="treasury" [ngModel]="treasuryId()" (ngModelChange)="treasuryId.set($event)"><option value="">{{ choices().length ? 'اختار…' : method() === 'نقدي' ? 'مفيش خزنة متعرّفة' : 'مفيش حساب بنك متعرّف' }}</option>@for (t of choices(); track t.id) { <option [value]="t.id">{{ treasuryText(t) }}</option> }</select></label> }
              <label>رقم التحويل أو الإيصال <input class="input" id="cwRef" name="ref" maxlength="120" autocomplete="off" placeholder="اختياري" [ngModel]="reference()" (ngModelChange)="reference.set($event)"></label>
            }
            @if (isClient() && !doc() && projects().length) { <label>المشروع <select class="input" id="cwProject" name="project" [ngModel]="projectId()" (ngModelChange)="projectId.set($event)"><option value="">من غير مشروع</option>@for (p of projects(); track p.id) { <option [value]="p.id">{{ p.name }}</option> }</select></label> }
          </div>
          @if (dueLine(); as t) { <p class="pay-hint" id="cwDueLine">{{ t }}</p> }
          @if (hint(); as t) { <p class="pay-hint" id="cwHint">{{ t }}</p> }
          @if (isCheque()) { <p class="pay-hint">الشيك بيدخل صفحة الشيكات، ورصيد البنك بيزيد لما يتحصّل.</p> } @else if (!isClient()) { <p class="pay-hint">لو رجّعها بشيك، سجّله هنا بعد ما البنك يحصّله.</p> }
          @if (doc(); as d) { <app-collection-difference [certificateId]="d.certificateId" [revenueInvoiceId]="d.revenueInvoiceId" [amount]="amount()" /> }
          <label class="gx-f fx-notes">ملاحظات<textarea class="input" id="cwNotes" name="notes" rows="3" maxlength="2000" placeholder="اختياري" [(ngModel)]="notes"></textarea></label>
          @if (canFile()) { <app-record-files [collection]="filesOn()" [files]="files" [canEdit]="true" inputId="cwFile" /> }
          @if (error()) { <div class="pay-bad" role="alert" id="cwError">{{ error() }}</div> }
        </div>
        <div class="modal-footer">
          @if (why(); as w) { <small class="pay-why" id="cwWhy">{{ w }}</small> }
          <button type="submit" class="btn btn-primary" id="cwSave" [disabled]="busy() || !!why()">{{ busy() ? 'جاري الحفظ…' : total() ? 'تحصيل ' + cash(total()!) + ' ج.م' : 'تحصيل' }}</button>
        </div>
      </form>
    </div>`,
})
export class CollectWindowComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  readonly start = input<CollectStart>({});
  readonly closed = output<void>();
  readonly saved = output<string>();
  readonly kinds = collectKinds(this.session);
  readonly cash = cash; readonly treasuryText = treasuryText;

  readonly kind = signal<CollectKind>('client');
  readonly isClient = computed(() => this.kind() === 'client');
  readonly partyName = computed(() => ({ client: 'العميل', supplier: 'المورد', subcontractor: 'المقاول' } as Record<string, string>)[this.kind()] ?? 'الاسم');
  readonly partyId = signal('');
  readonly docId = signal(ACCOUNT);
  readonly amount = signal('');
  readonly date = signal(today());
  readonly method = signal<string>(CASH);
  readonly treasuryId = signal('');
  readonly reference = signal('');
  readonly projectId = signal('');
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  chequeBank = ''; chequeDue = ''; notes = '';
  files: File[] = [];
  /** المبلغ المكتوب باليد مابيتغيّرش لوحده مع اختيار المستند */
  private typed = false;

  // ---------------- القوايم (كل نوع بيتحمّل أول ما يتختار)
  readonly treasuries = signal<TreasuryOption[]>([]);
  private readonly ready = signal(false);
  private readonly customers = signal<Named[]>([]);
  readonly projects = signal<Named[]>([]);
  /** «لنا» كلها (gl/open-items): المفتوح على العملاء، والسلف والدفعات المقدمة اللي ينفع ترجع */
  private readonly open = signal<OpenDoc[] | null>(null);
  private readonly suppliers = signal<(Named & { balance: string })[]>([]);
  private readonly diff = viewChild(CollectionDifferenceComponent);

  private readonly owed = computed(() => (this.open() ?? []).filter((d) => d.action.type === 'client-collection'));
  private readonly mine = computed(() => this.owed().filter((d) => d.partyId === this.partyId()));
  private readonly refunds = computed<Refund[]>(() => {
    const k = this.kind(), docs = this.open() ?? [];
    if (k === 'subcontractor') return partiesOf(docs.filter((d) => d.action.type === 'sub-refund')).map((p) => {
      const n = inBucket(p), on = new Set(p.docs.map((d) => d.projectId ?? ''));
      return { id: p.id, name: p.name, label: `${p.name} — لينا عنده ${cash(n)}`, max: n, start: n, line: `لينا عنده ${cash(n)}، وبتتخصم من مستخلصه الجاي لو مااستردتهاش.`, projectId: on.size === 1 ? [...on][0] : '' };
    });
    return lentOf(docs.filter((d) => d.action.type === 'dues-refund' && d.action.personType === k)).map(({ party: p, advance: a, deduct, left }) => ({
      id: p.id, name: p.name, label: a ? `${p.name} — عليه سلفة ${cash(a)}` : `${p.name} — عليه ${cash(left)} زيادة`, max: a > left ? a : left, start: left || a, projectId: '',
      line: !a ? `واخد ${cash(left)} زيادة عن مستحقه.` : left > a ? `عليه ${cash(left)}: سلفة ${cash(a)}، و${cash(left - a)} زيادة عن مستحقه.` : !deduct ? `رصيد السلفة ${cash(a)}، ومالوش مستحقات تغطّي منه حاجة.`
        : left ? `رصيد السلفة ${cash(a)}: مستحقاته هتغطّي منه ${cash(deduct)}، والباقي عليه ${cash(left)}. ينفع يرجّع لحد ${cash(a)}.` : `رصيد السلفة ${cash(a)}: مستحقاته هتغطّيه بالكامل، ولو رجّعه دلوقتي مش هيتخصم منه حاجة.`,
    }));
  });
  private readonly refund = computed(() => this.refunds().find((r) => r.id === this.partyId()) ?? null);
  /** المستخلصات والفواتير المفتوحة، الأقدم الأول؛ والمفتوح بعد خصم اللي العميل دافعه على الحساب (زي «لنا» بالظبط) */
  readonly docs = computed(() => this.mine().flatMap((d) => { const id = d.action.certificateId || d.action.revenueInvoiceId; return id ? [{ id, ref: d.ref, open: amountOf(d.amount), certificateId: d.action.certificateId ?? '', revenueInvoiceId: d.action.revenueInvoiceId ?? '' }] : []; }));
  readonly doc = computed(() => (this.isClient() ? this.docs().find((d) => d.id === this.docId()) ?? null : null));
  readonly isAdvance = computed(() => this.isClient() && this.docId() === ADVANCE);
  private owedBy(id: string): bigint { return this.owed().reduce((a, d) => (d.partyId === id ? a + amountOf(d.amount) : a), 0n); }
  /** رصيد المورد: الموجب له عندنا، والسالب لينا عنده */
  private readonly balance = computed(() => amountOf(this.suppliers().find((x) => x.id === this.partyId())?.balance));
  readonly parties = computed<{ id: string; name: string; label: string }[]>(() => (this.isClient()
    ? this.customers().map((c) => { const n = this.owedBy(c.id); return { ...c, label: n > 0n ? `${c.name} — عليه ${cash(n)}` : c.name }; })
    : this.kind() !== 'supplier' ? this.refunds()
    : this.suppliers().map((x) => { const n = amountOf(x.balance); return { ...x, label: n < 0n ? `${x.name} — لينا عنده ${cash(-n)}` : n > 0n ? `${x.name} — له ${cash(n)}` : x.name }; })));
  private readonly party = computed(() => this.parties().find((p) => p.id === this.partyId()) ?? null);

  /** الشيك من العميل بس، وعلى مستند أو على الحساب */
  readonly methods = computed<readonly string[]>(() => (this.isClient() && !this.isAdvance() ? METHODS : METHODS.filter((m) => m !== CHEQUE)));
  readonly isCheque = computed(() => this.method() === CHEQUE);
  readonly choices = computed(() => this.treasuries().filter((t) => (t.kind === 'bank') === (this.method() !== CASH)));
  readonly treasury = computed(() => this.choices().find((t) => t.id === this.treasuryId()) ?? null);

  readonly total = computed(() => typed(this.amount(), 6));
  readonly dueLine = computed(() => {
    if (!this.partyId()) return '';
    if (this.isClient()) { const n = this.owedBy(this.partyId()); return n > 0n ? `المفتوح عليه كله: ${cash(n)}.` : 'مفيش مبالغ مفتوحة عليه.'; }
    if (this.kind() !== 'supplier') return this.refund()?.line ?? '';
    const n = this.balance();
    return n < 0n ? `لينا عنده ${cash(-n)} تحت الحساب.` : n > 0n ? `له عندنا ${cash(n)}، والمبلغ اللي هيرجّعه بيزوّد المستحق له.` : 'رصيده صفر: المبلغ اللي هيرجّعه هيتسجّل مستحق له.';
  });
  readonly hint = computed(() => {
    const n = this.total() ?? 0n, d = this.doc();
    if (!this.partyId()) return '';
    if (this.kind() !== 'client' && this.kind() !== 'supplier') return '';
    if (!this.isClient()) { const ours = -this.balance(); return ours > 0n && n > ours ? `المبلغ أكبر من اللي لينا عنده: ${cash(n - ours)} هتتسجّل مستحقة للمورد.` : ''; }
    if (this.isAdvance()) return 'الدفعة المقدمة بتتسجّل التزام للعميل لحد ما تتخصم من مستخلصاته.';
    if (d) { const left = amountOf(this.diff()?.doc()?.remaining); return left > d.open ? `الباقي على ${d.ref} نفسه ${cash(left)}، منهم ${cash(left - d.open)} العميل دافعهم على الحساب قبل كده.` : ''; }
    const owed = this.owedBy(this.partyId());
    if (n > owed) return owed > 0n ? `المفتوح عليه ${cash(owed)} بس: الزيادة ${cash(n - owed)} هتتسجّل رصيد له عندنا، وتتخصم من مستخلصاته الجاية.` : 'المبلغ هيتسجّل رصيد له عندنا، ويتخصم من مستخلصاته الجاية.';
    return 'التحصيل هيتسجّل على حساب العميل، وبيقفل الأقدم الأول.';
  });

  async ngOnInit(): Promise<void> {
    const s = this.start(), kind = this.kinds.find((k) => k.id === s.kind) ?? this.kinds[0];
    void loadTreasuryOptions(this.http).then((t) => { this.treasuries.set(t); this.ready.set(true); this.preselect(); });
    if (!kind) return;
    await this.pickKind(kind.id);
    if (s.method && this.methods().includes(s.method)) this.pickMethod(s.method);
    if (!s.party || s.kind !== kind.id || this.error()) return;
    if (!this.parties().some((p) => p.id === s.party)) { this.error.set('الاسم ده مش في القايمة. اختار منها.'); return; }
    this.pickParty(s.party);
    if (s.method === ADVANCE_METHOD) this.pickDoc(ADVANCE);
    const id = s.certificateId || s.revenueInvoiceId; if (id && this.docs().some((d) => d.id === id)) this.pickDoc(id);
  }
  private get<T>(url: string): Promise<T> { return firstValueFrom(this.http.get<T>(url)); }
  async pickKind(k: CollectKind): Promise<void> {
    this.kind.set(k); this.pickParty(''); this.keepMethod();
    const jobs: Promise<void>[] = [];
    if (k === 'supplier') { if (!this.suppliers().length) jobs.push(this.get<{ supplierId: string; name: string; balance: string }[]>('/api/v1/supplier-payments/balances').then((rows) => this.suppliers.set(rows.map((x) => ({ id: x.supplierId, name: x.name, balance: x.balance }))))); }
    else if (!this.open()) jobs.push(this.loadOpen());
    if (k === 'client' && !this.customers().length) jobs.push(this.get<{ customers: Named[]; projects: Named[] }>('/api/v1/client-collections/options').then((o) => { this.customers.set(o.customers); this.projects.set(o.projects); }));
    if (!jobs.length) return;
    this.loading.set(true);
    try { await Promise.all(jobs); } catch (err) { this.error.set(errorMessage(err, 'تعذّر تحميل القايمة')); }
    finally { this.loading.set(false); }
  }
  /** نفس شهر «لنا»: المستند المؤرّخ جوه الشهر المفتوح بيظهر هنا زي ما بيظهر هناك */
  private async loadOpen(): Promise<void> {
    const d = await this.get<{ month?: string; rows: OpenDoc[] }>('/api/v1/gl/open-items?side=receivable&month=last');
    this.open.set(d.rows); if (d.month && d.month > this.date().slice(0, 7)) this.date.set(`${d.month}-01`);
  }
  pickParty(id: string): void {
    this.partyId.set(id); this.projectId.set(''); this.typed = false; this.error.set('');
    // اللي كل المفتوح عليه دفعة مقدمة اتخصمت قبل ما تتحصّل: بتتحصّل دفعة مقدمة
    this.pickDoc(this.docs()[0]?.id ?? (this.isClient() && this.mine().length && this.mine().every((d) => d.action.method === ADVANCE_METHOD) ? ADVANCE : ACCOUNT));
  }
  pickDoc(id: string): void { this.docId.set(id); this.keepMethod(); this.fill(); }
  /** المبلغ المقترح: المفتوح على المستند، واللي من غير مستند (افتتاحي، شيك مرتد) على الحساب، واللي لينا عند المورد */
  private fill(): void {
    if (this.typed) return;
    const rest = (ahead: boolean) => this.mine().reduce((a, d) => (d.action.certificateId || d.action.revenueInvoiceId || (d.action.method === ADVANCE_METHOD) !== ahead ? a : a + amountOf(d.amount)), 0n);
    const n = this.kind() === 'supplier' ? -this.balance() : !this.isClient() ? this.refund()?.start ?? 0n : this.doc() ? this.doc()!.open : rest(this.isAdvance());
    this.amount.set(n > 0n ? exact(n) : '');
  }
  private keepMethod(): void { if (!this.methods().includes(this.method())) this.pickMethod(CASH); }
  pickMethod(m: string): void { this.method.set(m); this.preselect(); }
  /** لو مفيش غير خزنة أو بنك واحد ينفع، بيتختار لوحده */
  private preselect(): void { const c = this.choices(); if (!c.some((t) => t.id === this.treasuryId())) this.treasuryId.set(c.length === 1 ? c[0].id : ''); }
  typeAmount(v: string): void { this.amount.set(v); this.typed = !!String(v ?? '').trim(); this.error.set(''); }
  tidy(): void { const n = this.total(); if (n !== null) this.amount.set(exact(n)); }

  /** أول حاجة ناقصة قبل الحفظ */
  why(): string {
    const d = this.doc(), left = this.diff()?.doc()?.remaining, most = this.refund()?.max;
    if (this.loading()) return 'جاري التحميل…';
    if (!this.partyId()) return `اختار ${this.partyName()}`;
    if (!this.total()) return 'اكتب المبلغ';
    if (!this.date()) return 'اكتب تاريخ التحصيل';
    if (most !== undefined && this.total()! > most) return `أكتر مبلغ ينفع يرجّعه ${cash(most)}`;
    if (d && left !== undefined && this.total()! > amountOf(left)) return `المبلغ أكبر من الباقي على ${d.ref} (${cash(amountOf(left))})`;
    if (this.isCheque()) { if (!this.reference().trim()) return 'اكتب رقم الشيك'; }
    else if (!this.ready()) return 'جاري تحميل الخزائن…';
    else if (this.treasuries().length && !this.treasury()) return this.method() === CASH ? 'اختار الخزنة' : 'اختار البنك';
    return (d && this.diff()?.why()) || '';
  }
  readonly filesOn = computed(() => KINDS.find((k) => k.id === this.kind())!.files);
  canFile(): boolean { return this.session.can(KINDS.find((k) => k.id === this.kind())!.page, 'edit'); }

  private async send(): Promise<{ id?: string }> {
    const amount = exact(this.total()!), notes = this.notes.trim(), ref = this.reference().trim(), method = this.method(), date = this.date(), t = this.isCheque() ? undefined : this.treasury()?.id, d = this.doc();
    const k = this.kind(), post = <T = { id?: string }>(url: string, body: unknown) => firstValueFrom(this.http.post<T>(url, body, { headers: new HttpHeaders({ 'Idempotency-Key': `collect-${crypto.randomUUID()}` }) }));
    const also = { ...(t ? { treasuryId: t } : {}), ...(notes ? { notes } : {}) };
    if (k === 'subcontractor') { const projectId = this.refund()?.projectId; return post('/api/v1/subcontractors/payments', { subcontractorId: this.partyId(), kind: 'refund', date, amount, method, ...(ref ? { transferRef: ref } : {}), ...also, ...(projectId ? { projectId } : {}) }); }
    if (k !== 'client' && k !== 'supplier') return { id: (await post<{ ids: string[] }>('/api/v1/dues/refunds', { personType: k, personId: this.partyId(), date, amount, method, ...(ref ? { reference: ref } : {}), ...also })).ids[0] };
    if (k === 'supplier') return post('/api/v1/supplier-payments', { supplierId: this.partyId(), date, direction: 'collect', general: true, method, amount, transferRef: ref, ...also });
    const on = d ? (d.certificateId ? { certificateId: d.certificateId } : { revenueInvoiceId: d.revenueInvoiceId }) : this.projectId() ? { projectId: this.projectId() } : {};
    const cheque = this.isCheque() ? { ...(this.chequeBank.trim() ? { chequeBank: this.chequeBank.trim() } : {}), ...(this.chequeDue ? { chequeDue: this.chequeDue } : {}) } : {};
    return post('/api/v1/client-collections', { customerId: this.partyId(), ...on, collectionDate: date, amount, method: this.isAdvance() ? ADVANCE_METHOD : method, ...(ref ? { refNo: ref } : {}), ...cheque, ...also, ...(d ? this.diff()?.value() : {}) });
  }
  async save(): Promise<void> {
    if (this.busy() || this.why()) return;
    const money = `${cash(this.total()!)} ج.م`, name = this.party()?.name ?? '', closed = this.doc() ? this.diff()?.text() ?? '' : '', t = this.isCheque() ? null : this.treasury();
    this.busy.set(true); this.error.set('');
    try {
      const { id } = await this.send(), warn = id && this.canFile() ? await uploadAll(this.http, this.filesOn(), id, this.files) : '';
      this.saved.emit(warn || (this.isCheque() ? `اتسجّل شيك ${this.reference().trim()} بمبلغ ${money} من ${name}، ومستني التحصيل من البنك` : `اتسجّل ${this.isClient() ? (this.isAdvance() ? 'دفعة مقدمة' : 'تحصيل') : 'استرداد'} ${money} من ${name}${t ? ` في ${t.name}` : ''}`) + closed);
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر الحفظ')); void this.diff()?.load(); }
    finally { this.busy.set(false); }
  }
}
