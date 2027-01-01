import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { uploadAll } from '../core/document-files';
import { DuesMonth, DuesMonthRow, payMany, peopleCount, personKey, personKind } from '../core/dues-month';
import { fmtDate } from '../core/legacy-format';
import { formatMoney } from '../core/money';
import { amountOf, cash, checkPay, deductOf, divide, exact, feeOf, mostDeduct, netOf, typed } from '../core/pay-check';
import { errorMessage, SessionService } from '../core/session.service';
import { loadTreasuryOptions, TreasuryOption, treasuryText } from '../core/treasury-options';
import { PAY_CARDS, PAY_STYLES } from './pay-styles';
import { RecordFilesComponent } from './record-files.component';

/** text: المبلغ، وdeduct: «خصم من السلفة الآن» زي ما اتكتبوا. hand: المبلغ مكتوب باليد فمابيمشيش ورا الخصم */
interface Line { key: string; row: DuesMonthRow; text: string; deduct: string; hand: boolean }
const CASH = 'نقدي', TRANSFER = 'تحويل بنكي', METHODS = [CASH, TRANSFER] as const;

/**
 * دفع مستحقات شهر لكذا شخص مرة واحدة من خزنة أو بنك واحد. السيرفر بيحفظهم كلهم أو ولا حد، وكل شخص بسجله وقيده؛
 * والزيادة عن الباقي مابتتحفظش غير بموافقة إنها سلفة. اللي عليه سلفة مفتوحة بيتخصم منها المبلغ المكتوب بس، والباقي بيفضل مفتوح.
 */
@Component({
  selector: 'app-pay-people',
  imports: [FormsModule, RecordFilesComponent],
  styles: [PAY_STYLES, PAY_CARDS, `.pp-split { display: flex; flex-wrap: wrap; align-items: end; gap: 8px 12px; margin: 0 0 12px; } .pp-split label { flex: 0 1 260px; }`],
  template: `
    <div class="modal-overlay" id="ppModal">
      <form class="modal wide" id="ppForm" role="dialog" aria-modal="true" aria-labelledby="ppTitle" (ngSubmit)="save()">
        <div class="modal-header"><h3 id="ppTitle">دفع مستحقات {{ sheet().label }}</h3><button type="button" class="modal-close" aria-label="إغلاق" [disabled]="busy()" (click)="closed.emit()">×</button></div>
        <div class="modal-body">
          <div class="form-grid">
            <label>تاريخ الدفع * <input class="input" type="date" id="ppDate" name="date" [min]="sheet().from" [(ngModel)]="date" required></label>
            @if (treasuries().length) {
              <label>طريقة الدفع <select class="input" id="ppMethod" name="method" [ngModel]="method()" (ngModelChange)="pickMethod($event)">@for (m of methods; track m) { <option [value]="m">{{ m }}</option> }</select></label>
              <label>{{ bank() ? 'البنك (المتاح)' : 'الخزنة (المتاح)' }} * <select class="input" id="ppTreasury" name="treasury" [ngModel]="treasuryId()" (ngModelChange)="treasuryId.set($event)"><option value="">{{ choices().length ? 'اختار…' : bank() ? 'مفيش حساب بنك متعرّف' : 'مفيش خزنة متعرّفة' }}</option>@for (t of choices(); track t.id) { <option [value]="t.id">{{ treasuryText(t) }}</option> }</select></label>
            }
            <label>رقم التحويل أو الإيصال <input class="input" id="ppRef" name="ref" maxlength="120" placeholder="اختياري" [(ngModel)]="reference"></label>
            @if (bank() && treasuries().length) { <label>عمولة بنكية <input class="input" id="ppFee" name="fee" inputmode="decimal" autocomplete="off" placeholder="0.00" [ngModel]="feeText()" (ngModelChange)="feeText.set($event); error.set('')"></label> }
          </div>
          <p class="pay-hint">الدفع هيتحسب على شهر <b>{{ sheet().label }}</b> حتى لو تاريخه في شهر تاني.</p>
          @if (lines().length > 1) {
            <div class="pp-split" style="margin-top:16px;"><label>توزيع مبلغ واحد عليهم <input class="input" id="ppSplit" name="split" inputmode="decimal" autocomplete="off" placeholder="مثال: 5000" [ngModel]="split()" (ngModelChange)="split.set($event); splitBad.set('')" (keydown.enter)="$event.preventDefault(); divideIt()"></label>
              <button type="button" class="btn btn-outline" id="ppSplitGo" (click)="divideIt()">وزّع بنسبة الباقي لكل واحد</button></div>
            @if (splitBad()) { <div class="pay-bad" role="alert" id="ppSplitBad">{{ splitBad() }}</div> }
          }
          <div class="table-wrap pay-rows"><table class="data-table pay-cards" id="ppRows">
            <thead><tr><th class="no-sort">الاسم</th>@if (loans()) { <th class="no-sort">المستحق قبل السلفة</th><th class="no-sort">السلفة المفتوحة</th><th class="no-sort">خصم من السلفة الآن</th> } @else { <th class="no-sort">الباقي له</th> }<th class="no-sort">{{ loans() ? 'صافي المنصرف' : 'هيتدفع' }}</th><th class="no-sort">بعد الدفع</th><th></th></tr></thead>
            <tbody>
              @for (l of lines(); track l.key) {
                <tr [attr.data-key]="l.key">
                  <td class="pay-top"><strong>{{ l.row.name }}</strong>&ngsp;<small>{{ personKind(l.row.kind) }}</small></td>
                  @if (loans()) {
                    <td class="pay-num pay-full">{{ money(l.row.gross) }}</td><td class="pay-num pay-full">{{ some(l.row.advance) ? money(l.row.advance) : '—' }}</td>
                    <td class="pay-full">@if (some(l.row.advance)) { <input class="input pay-amt pay-cut" inputmode="decimal" autocomplete="off" [attr.aria-label]="'خصم من سلفة ' + l.row.name" [name]="'cut-' + l.key" [ngModel]="l.deduct" (ngModelChange)="typeCut(l.key, $event)" (blur)="tidyCut(l.key)"> } @else { — }</td>
                  } @else { <td class="pay-num pay-full">{{ money(l.row.payable) }}</td> }
                  <td class="pay-full"><input class="input pay-amt pay-net" inputmode="decimal" autocomplete="off" [attr.aria-label]="'المبلغ لـ ' + l.row.name" [name]="'amt-' + l.key" [ngModel]="l.text" (ngModelChange)="type(l.key, $event)" (blur)="tidy(l.key)"></td>
                  <td class="pay-num pay-full pay-after">@if (after(l); as a) { @if (a.kind === 'clear') { <span class="dues-paid-badge">✓ خالص</span> } @else if (a.kind === 'over') { <span class="pay-warn">سلفة {{ a.text }}</span> } @else { باقي {{ a.text }} } @if (a.open) { <small class="pay-open">سلفته بعدها {{ a.open }}</small> } }</td>
                  <td class="pay-del"><button type="button" class="pay-x" [attr.aria-label]="'شيل ' + l.row.name" title="شيله من القايمة" (click)="drop(l.key)">×</button></td>
                </tr>
              }
            </tbody>
          </table></div>
          <div class="pay-sum" id="ppSum" [class.pay-four]="loans()">
            <div><small>عدد الأشخاص</small><b>{{ lines().length }}</b></div>
            @if (loans()) { <div><small>خصم من السلف</small><b id="ppCut">{{ cash(cutTotal()) }}</b></div> }
            <div><small>إجمالي الدفع</small><b id="ppTotal">{{ cash(check().total) }}</b></div>
            <div><small>{{ treasury() ? 'المتاح في ' + treasury()!.name + ' بعد الدفع' : 'المتاح بعد الدفع' }}</small><b [class.pay-warn]="check().short !== null">{{ check().after === null ? '—' : cash(check().after!) }}</b></div>
          </div>
          @if (fee(); as x) { @if (check().total) { <p class="pay-hint" id="ppFeeNote">هيخرج من البنك {{ cash(check().total + x) }}: {{ cash(check().total) }} للأشخاص، و{{ cash(x) }} عمولة في حركة لوحدها.</p> } }
          @if (check().short; as s) { <div class="pay-bad" role="alert" id="ppShort">المتاح في {{ treasury()?.name }} {{ money(treasury()?.available) }}، أقل من المطلوب بـ {{ cash(s) }}. اختار خزنة تانية أو قلّل المبالغ.</div> }
          @if (wrong(); as names) { <div class="pay-bad" role="alert" id="ppCutBad">الخصم من سلفة {{ names }}: مايزيدش عن السلفة المفتوحة ولا عن المستحق.</div> }
          @if (check().bad.length) { <div class="pay-bad" role="alert" id="ppZero">فيه شخص مبلغه صفر أو مكتوب غلط. اكتب المبلغ أو شيله من القايمة.</div> }
          @if (overText(); as names) { <label class="pay-adv"><input type="checkbox" id="ppAdvance" name="advance" [ngModel]="advance()" (ngModelChange)="advance.set($event)"> <span>سجّل الزيادة سلفة على {{ names }}، وتتخصم من مستحقاته الجاية.</span></label> }
          <label class="gx-f fx-notes">ملاحظات<textarea class="input" id="ppNotes" name="notes" rows="3" maxlength="2000" placeholder="اختياري" [(ngModel)]="notes"></textarea></label>
          <app-record-files collection="workerPayments" [files]="files" [canEdit]="canFile" inputId="ppFile" />
          @if (error()) { <div class="pay-bad" role="alert" id="ppError">{{ error() }}</div> }
        </div>
        <div class="modal-footer">
          @if (why(); as w) { <small class="pay-why" id="ppWhy">{{ w }}</small> }
          <button type="submit" class="btn btn-primary" id="ppSave" [disabled]="busy() || !!why()">{{ busy() ? 'جاري الحفظ…' : settle() ? 'خصم ' + cash(cutTotal()) + ' من السلف' : 'دفع ' + cash(check().total) + ' ج.م' }}</button>
        </div>
      </form>
    </div>`,
})
export class PayPeopleComponent implements OnInit {
  private readonly http = inject(HttpClient);
  readonly canFile = inject(SessionService).can('workerDues', 'edit');
  readonly sheet = input.required<DuesMonth>();
  /** المفتاح (النوع:المعرّف) والمبلغ المكتوب؛ المبلغ الفاضي = الباقي كله */
  readonly start = input.required<ReadonlyMap<string, string>>();
  readonly closed = output<void>();
  readonly saved = output<string>();
  readonly lines = signal<Line[]>([]);
  readonly treasuries = signal<TreasuryOption[]>([]);
  /** الخزائن وصلت: قبل كده الحفظ مستني، عشان مايتسجّلش دفع من غير خزنة */
  readonly ready = signal(false);
  readonly treasuryId = signal('');
  readonly methods = METHODS;
  readonly method = signal<string>(CASH);
  readonly feeText = signal('');
  readonly advance = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  date = ''; reference = ''; notes = '';
  files: File[] = [];
  readonly money = formatMoney; readonly cash = cash; readonly personKind = personKind; readonly treasuryText = treasuryText;

  readonly bank = computed(() => this.method() === TRANSFER);
  /** نقدي = خزنة أو عهدة موقع؛ والتحويل من حساب بنك */
  readonly choices = computed(() => this.treasuries().filter((t) => (t.kind === 'bank') === this.bank()));
  readonly treasury = computed(() => this.choices().find((t) => t.id === this.treasuryId()) ?? null);
  readonly fee = computed(() => (this.bank() ? feeOf(this.feeText()) : 0n));
  readonly check = computed(() => checkPay(this.lines().map((l) => ({ key: l.key, payable: exact(netOf(l.row, l.deduct)), text: l.text, zero: !!deductOf(l.row, l.deduct) })), this.treasury()?.available, this.fee() ?? 0n));
  /** أعمدة السلفة بتظهر لو حد في القايمة عليه سلفة مفتوحة */
  readonly loans = computed(() => this.lines().some((l) => this.some(l.row.advance)));
  readonly cutTotal = computed(() => this.lines().reduce((a, l) => a + (deductOf(l.row, l.deduct) ?? 0n), 0n));
  readonly wrong = computed(() => this.lines().filter((l) => deductOf(l.row, l.deduct) === null).map((l) => `${l.row.name} (لحد ${cash(mostDeduct(l.row))})`).join(' و'));
  /** كل اللي في القايمة سلفهم مغطّية مستحقاتهم: تسوية من غير فلوس */
  readonly settle = computed(() => !this.check().bad.length && this.check().total === 0n && this.cutTotal() > 0n);
  readonly overText = computed(() => this.lines().filter((l) => this.check().over.has(l.key)).map((l) => `${l.row.name} (${cash(this.check().over.get(l.key)!)})`).join(' و'));

  async ngOnInit() {
    this.date = this.sheet().payDate;
    this.lines.set(this.sheet().rows.filter((r) => this.start().has(personKey(r))).map((row) => { const key = personKey(row); const text = this.start().get(key), net = exact(amountOf(row.payable)); return { key, row, text: text || net, deduct: this.some(row.advance) ? exact(amountOf(row.deduct)) : '', hand: !!text && text !== net }; }));
    this.treasuries.set(await loadTreasuryOptions(this.http));
    this.pickMethod(this.treasuries().length && this.treasuries().every((t) => t.kind === 'bank') ? TRANSFER : CASH);
    this.ready.set(true);
  }
  readonly some = (v: string | null | undefined) => amountOf(v) > 0n;
  /** لو مفيش غير خزنة أو بنك واحد ينفع، بيتختار لوحده */
  pickMethod(m: string) { this.method.set(m); const c = this.choices(); if (!c.some((t) => t.id === this.treasuryId())) this.treasuryId.set(c.length === 1 ? c[0].id : ''); }
  /** أول حاجة ناقصة قبل الحفظ (الزر مقفول لحد ما تكمل) */
  why(): string {
    const c = this.check();
    if (!this.lines().length) return 'مفيش حد في القايمة';
    if (!this.date) return 'اكتب تاريخ الدفع';
    if (this.date.slice(0, 7) < this.sheet().month) return `تاريخ الدفع قبل شهر ${this.sheet().label}`;
    if (this.wrong()) return 'راجع الخصم من السلف';
    if (this.settle()) return '';
    if (!this.ready()) return 'جاري تحميل الخزائن…';
    if (this.treasuries().length && !this.treasury()) return this.bank() ? 'اختار البنك' : 'اختار الخزنة';
    if (c.bad.length) return 'راجع المبالغ';
    if (this.fee() === null) return 'راجع العمولة البنكية';
    if (c.short !== null) return 'المتاح مش كفاية';
    return c.over.size && !this.advance() ? 'وافق على تسجيل الزيادة سلفة أو قلّل المبلغ' : '';
  }
  /** open: اللي هيفضل من سلفته بعد الخصم */
  after(l: Line): { kind: 'clear' | 'over' | 'left'; text: string; open: string } | null {
    const n = typed(l.text), cut = deductOf(l.row, l.deduct); if (n === null || cut === null) return null;
    const d = netOf(l.row, l.deduct) - n, open = amountOf(l.row.advance) - cut;
    return { kind: d === 0n ? 'clear' : d < 0n ? 'over' : 'left', text: cash(d < 0n ? -d : d), open: open > 0n ? cash(open) : '' };
  }
  /** مبلغ واحد على كل اللي في القايمة (زي عمال مشرف): كل واحد بنسبة صافي الباقي له، وبعدها يتعدّل باليد لو لزم */
  readonly split = signal('');
  readonly splitBad = signal('');
  divideIt() {
    const total = typed(this.split()), nets = this.lines().map((l) => netOf(l.row, l.deduct)), parts = total ? divide(total, nets) : null;
    if (!parts) { this.splitBad.set(total ? `المبلغ أكبر من الباقي لهم كلهم (${cash(nets.reduce((a, n) => a + n, 0n))}). قلّله، أو اكتب الزيادة قدام صاحبها عشان تتسجّل سلفة.` : 'اكتب المبلغ اللي هيتوزّع.'); return; }
    this.splitBad.set(''); this.advance.set(false); this.error.set('');
    this.lines.update((xs) => xs.map((l, i) => ({ ...l, text: exact(parts[i]), hand: true })));
  }
  private edit(key: string, f: (l: Line) => Line) { this.lines.update((xs) => xs.map((l) => (l.key === key ? f(l) : l))); }
  type(key: string, text: string) { this.advance.set(false); this.error.set(''); this.edit(key, (l) => ({ ...l, text, hand: !!text.trim() })); }
  /** الصافي بيمشي ورا الخصم لحد ما يتكتب باليد */
  typeCut(key: string, deduct: string) { this.advance.set(false); this.error.set(''); this.edit(key, (l) => ({ ...l, deduct, text: l.hand || deductOf(l.row, deduct) === null ? l.text : exact(netOf(l.row, deduct)) })); }
  tidyCut(key: string) { this.edit(key, (l) => { const c = deductOf(l.row, l.deduct); return c === null ? l : { ...l, deduct: exact(c) }; }); }
  tidy(key: string) { this.lines.update((xs) => xs.map((l) => { const n = l.key === key ? typed(l.text) : null; return n === null ? l : { ...l, text: exact(n) }; })); }
  drop(key: string) { this.advance.set(false); this.lines.update((xs) => xs.filter((l) => l.key !== key)); if (!this.lines().length) this.closed.emit(); }

  async save(): Promise<void> {
    if (this.busy() || this.why()) return;
    this.busy.set(true); this.error.set('');
    try {
      const r = await payMany(this.http, { month: this.sheet().month, date: this.date, items: this.lines().map((l) => ({ personType: l.row.kind, personId: l.row.id, amount: exact(typed(l.text)!), ...(this.some(l.row.advance) ? { deduct: exact(deductOf(l.row, l.deduct)!) } : {}) })),
        ...(!this.settle() && this.treasury() ? { treasuryId: this.treasuryId(), method: this.method(), ...(this.fee() ? { bankFee: exact(this.fee()!) } : {}) } : {}), ...(this.reference.trim() ? { reference: this.reference.trim() } : {}), ...(this.notes.trim() ? { notes: this.notes.trim() } : {}), ...(this.advance() ? { advance: true } : {}) });
      const warn = await uploadAll(this.http, 'workerPayments', r.ids[0], this.files), t = this.treasury();
      const cut = this.cutTotal() ? cash(this.cutTotal()) : '', fee = this.fee() ? ` وعمولة ${cash(this.fee()!)}` : '';
      this.saved.emit(warn || (this.settle() ? `اتخصم ${cut} ج.م من سلف ${peopleCount(r.people)} ونزلت من مستحقاتهم، ومفيش فلوس خرجت` : `اتدفع لـ ${peopleCount(r.people)}: ${formatMoney(r.total)} ج.م${fee}${t ? ` من ${t.name}` : ''} يوم ${fmtDate(this.date)}${cut ? `، واتخصم ${cut} من السلف` : ''}`));
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر الحفظ')); }
    finally { this.busy.set(false); }
  }
}
