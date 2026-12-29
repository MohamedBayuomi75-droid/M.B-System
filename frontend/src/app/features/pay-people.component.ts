import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { uploadAll } from '../core/document-files';
import { DuesMonth, DuesMonthRow, payMany, peopleCount, personKey, personKind } from '../core/dues-month';
import { fmtDate } from '../core/legacy-format';
import { formatMoney } from '../core/money';
import { amountOf, cash, checkPay, exact, typed } from '../core/pay-check';
import { errorMessage, SessionService } from '../core/session.service';
import { loadTreasuryOptions, TreasuryOption, treasuryText } from '../core/treasury-options';
import { PAY_CARDS, PAY_STYLES } from './pay-styles';
import { RecordFilesComponent } from './record-files.component';

interface Line { key: string; row: DuesMonthRow; text: string }

/**
 * دفع مستحقات شهر لكذا شخص مرة واحدة من خزنة أو بنك واحد. السيرفر بيحفظهم كلهم أو ولا حد، وكل شخص بسجله وقيده؛
 * والزيادة عن الباقي مابتتحفظش غير بموافقة إنها سلفة.
 */
@Component({
  selector: 'app-pay-people',
  imports: [FormsModule, RecordFilesComponent],
  styles: [PAY_STYLES, PAY_CARDS],
  template: `
    <div class="modal-overlay" id="ppModal">
      <form class="modal wide" id="ppForm" role="dialog" aria-modal="true" aria-labelledby="ppTitle" (ngSubmit)="save()">
        <div class="modal-header"><h3 id="ppTitle">دفع مستحقات {{ sheet().label }}</h3><button type="button" class="modal-close" aria-label="إغلاق" [disabled]="busy()" (click)="closed.emit()">×</button></div>
        <div class="modal-body">
          <div class="form-grid">
            <label>تاريخ الدفع * <input class="input" type="date" id="ppDate" name="date" [min]="sheet().from" [(ngModel)]="date" required></label>
            @if (treasuries().length) {
              <label>الخزنة / البنك (المتاح) * <select class="input" id="ppTreasury" name="treasury" [ngModel]="treasuryId()" (ngModelChange)="treasuryId.set($event)"><option value="">اختار الخزنة أو البنك</option>@for (t of treasuries(); track t.id) { <option [value]="t.id">{{ treasuryText(t) }}</option> }</select></label>
            }
            <label>رقم التحويل أو الإيصال <input class="input" id="ppRef" name="ref" maxlength="120" placeholder="اختياري" [(ngModel)]="reference"></label>
          </div>
          <p class="pay-hint">الدفع هيتحسب على شهر <b>{{ sheet().label }}</b> حتى لو تاريخه في شهر تاني.</p>
          <div class="table-wrap pay-rows"><table class="data-table pay-cards" id="ppRows">
            <thead><tr><th class="no-sort">الاسم</th><th class="no-sort">الباقي له</th><th class="no-sort">هيتدفع</th><th class="no-sort">بعد الدفع</th><th></th></tr></thead>
            <tbody>
              @for (l of lines(); track l.key) {
                <tr [attr.data-key]="l.key">
                  <td class="pay-top"><strong>{{ l.row.name }}</strong>&ngsp;<small>{{ personKind(l.row.kind) }}</small></td>
                  <td class="pay-num pay-full">{{ money(l.row.payable) }}</td>
                  <td class="pay-full"><input class="input pay-amt" inputmode="decimal" autocomplete="off" [attr.aria-label]="'المبلغ لـ ' + l.row.name" [name]="'amt-' + l.key" [ngModel]="l.text" (ngModelChange)="type(l.key, $event)" (blur)="tidy(l.key)"></td>
                  <td class="pay-num pay-full pay-after">@if (after(l); as a) { @if (a.kind === 'clear') { <span class="dues-paid-badge">✓ خالص</span> } @else if (a.kind === 'over') { <span class="pay-warn">سلفة {{ a.text }}</span> } @else { باقي {{ a.text }} } }</td>
                  <td class="pay-del"><button type="button" class="pay-x" [attr.aria-label]="'شيل ' + l.row.name" title="شيله من القايمة" (click)="drop(l.key)">×</button></td>
                </tr>
              }
            </tbody>
          </table></div>
          <div class="pay-sum" id="ppSum">
            <div><small>عدد الأشخاص</small><b>{{ lines().length }}</b></div>
            <div><small>إجمالي الدفع</small><b id="ppTotal">{{ cash(check().total) }}</b></div>
            <div><small>{{ treasury() ? 'المتاح في ' + treasury()!.name + ' بعد الدفع' : 'المتاح بعد الدفع' }}</small><b [class.pay-warn]="check().short !== null">{{ check().after === null ? '—' : cash(check().after!) }}</b></div>
          </div>
          @if (check().short; as s) { <div class="pay-bad" role="alert" id="ppShort">المتاح في {{ treasury()?.name }} {{ money(treasury()?.available) }}، أقل من المطلوب بـ {{ cash(s) }}. اختار خزنة تانية أو قلّل المبالغ.</div> }
          @if (check().bad.length) { <div class="pay-bad" role="alert" id="ppZero">فيه شخص مبلغه صفر أو مكتوب غلط. اكتب المبلغ أو شيله من القايمة.</div> }
          @if (overText(); as names) { <label class="pay-adv"><input type="checkbox" id="ppAdvance" name="advance" [ngModel]="advance()" (ngModelChange)="advance.set($event)"> <span>سجّل الزيادة سلفة على {{ names }}، وتتخصم من مستحقاته الجاية.</span></label> }
          <label class="gx-f fx-notes">ملاحظات<textarea class="input" id="ppNotes" name="notes" rows="3" maxlength="2000" placeholder="اختياري" [(ngModel)]="notes"></textarea></label>
          <app-record-files collection="workerPayments" [files]="files" [canEdit]="canFile" inputId="ppFile" />
          @if (error()) { <div class="pay-bad" role="alert" id="ppError">{{ error() }}</div> }
        </div>
        <div class="modal-footer">
          @if (why(); as w) { <small class="pay-why" id="ppWhy">{{ w }}</small> }
          <button type="submit" class="btn btn-primary" id="ppSave" [disabled]="busy() || !!why()">{{ busy() ? 'جاري الحفظ…' : 'دفع ' + cash(check().total) + ' ج.م' }}</button>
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
  readonly advance = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  date = ''; reference = ''; notes = '';
  files: File[] = [];
  readonly money = formatMoney; readonly cash = cash; readonly personKind = personKind; readonly treasuryText = treasuryText;

  readonly treasury = computed(() => this.treasuries().find((t) => t.id === this.treasuryId()) ?? null);
  readonly check = computed(() => checkPay(this.lines().map((l) => ({ key: l.key, payable: l.row.payable, text: l.text })), this.treasury()?.available));
  readonly overText = computed(() => this.lines().filter((l) => this.check().over.has(l.key)).map((l) => `${l.row.name} (${cash(this.check().over.get(l.key)!)})`).join(' و'));

  async ngOnInit() {
    this.date = this.sheet().payDate;
    this.lines.set(this.sheet().rows.filter((r) => this.start().has(personKey(r))).map((row) => { const key = personKey(row); return { key, row, text: this.start().get(key) || exact(amountOf(row.payable)) }; }));
    this.treasuries.set(await loadTreasuryOptions(this.http));
    if (this.treasuries().length === 1) this.treasuryId.set(this.treasuries()[0].id);
    this.ready.set(true);
  }
  /** أول حاجة ناقصة قبل الحفظ (الزر مقفول لحد ما تكمل) */
  why(): string {
    const c = this.check();
    if (!this.lines().length) return 'مفيش حد في القايمة';
    if (!this.date) return 'اكتب تاريخ الدفع';
    if (this.date.slice(0, 7) < this.sheet().month) return `تاريخ الدفع قبل شهر ${this.sheet().label}`;
    if (!this.ready()) return 'جاري تحميل الخزائن…';
    if (this.treasuries().length && !this.treasuryId()) return 'اختار الخزنة أو البنك';
    if (c.bad.length) return 'راجع المبالغ';
    if (c.short !== null) return 'المتاح مش كفاية';
    return c.over.size && !this.advance() ? 'وافق على تسجيل الزيادة سلفة أو قلّل المبلغ' : '';
  }
  after(l: Line): { kind: 'clear' | 'over' | 'left'; text: string } | null {
    const n = typed(l.text); if (n === null) return null;
    const d = amountOf(l.row.payable) - n;
    return { kind: d === 0n ? 'clear' : d < 0n ? 'over' : 'left', text: cash(d < 0n ? -d : d) };
  }
  type(key: string, text: string) { this.advance.set(false); this.error.set(''); this.lines.update((xs) => xs.map((l) => (l.key === key ? { ...l, text } : l))); }
  tidy(key: string) { this.lines.update((xs) => xs.map((l) => { const n = l.key === key ? typed(l.text) : null; return n === null ? l : { ...l, text: exact(n) }; })); }
  drop(key: string) { this.advance.set(false); this.lines.update((xs) => xs.filter((l) => l.key !== key)); if (!this.lines().length) this.closed.emit(); }

  async save(): Promise<void> {
    if (this.busy() || this.why()) return;
    this.busy.set(true); this.error.set('');
    try {
      const r = await payMany(this.http, { month: this.sheet().month, date: this.date, items: this.lines().map((l) => ({ personType: l.row.kind, personId: l.row.id, amount: exact(typed(l.text)!) })),
        ...(this.treasuryId() ? { treasuryId: this.treasuryId() } : {}), ...(this.reference.trim() ? { reference: this.reference.trim() } : {}), ...(this.notes.trim() ? { notes: this.notes.trim() } : {}), ...(this.advance() ? { advance: true } : {}) });
      const warn = await uploadAll(this.http, 'workerPayments', r.ids[0], this.files), t = this.treasury();
      this.saved.emit(warn || `اتدفع لـ ${peopleCount(r.people)}: ${formatMoney(r.total)} ج.م${t ? ` من ${t.name}` : ''} يوم ${fmtDate(this.date)}`);
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر الحفظ')); }
    finally { this.busy.set(false); }
  }
}
