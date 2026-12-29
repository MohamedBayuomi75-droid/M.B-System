import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { uploadAll } from '../core/document-files';
import { DuesMonth, DuesMonthRow, payMany } from '../core/dues-month';
import { formatMoney } from '../core/money';
import { cash, checkPay, exact, typed } from '../core/pay-check';
import { errorMessage, SessionService } from '../core/session.service';
import { loadTreasuryOptions, TreasuryOption, treasuryText } from '../core/treasury-options';
import { PAY_STYLES } from './pay-styles';
import { RecordFilesComponent } from './record-files.component';

type AddType = 'bonus' | 'penalty' | 'advance';

/** «＋ بدل / خصم / سلفة» على حساب شخص في شهر: البدل والخصم بيغيّروا الباقي بس، والسلفة فلوس بتطلع من الخزنة (بنفس سجلات المستحقات) */
@Component({
  selector: 'app-dues-add',
  imports: [FormsModule, RecordFilesComponent],
  styles: [PAY_STYLES],
  template: `
    <div class="modal-overlay" id="daModal">
      <form class="modal wide" id="daForm" role="dialog" aria-modal="true" aria-labelledby="daTitle" (ngSubmit)="save()">
        <div class="modal-header"><h3 id="daTitle">إضافة على حساب {{ person().name }}</h3><button type="button" class="modal-close" aria-label="إغلاق" [disabled]="busy()" (click)="closed.emit()">×</button></div>
        <div class="modal-body">
          <div class="form-grid">
            <label>النوع * <select class="input" id="daType" name="type" [ngModel]="type()" (ngModelChange)="pick($event)"><option value="bonus">بدل أو مكافأة (بيزود الباقي)</option><option value="penalty">خصم أو جزاء (بيقلل الباقي)</option><option value="advance">سلفة نقدية (فلوس بتطلع من الخزنة)</option></select></label>
            <label>المبلغ * <input class="input" id="daAmount" name="amount" inputmode="decimal" autocomplete="off" [ngModel]="amount()" (ngModelChange)="amount.set($event); error.set('')"></label>
            <label>التاريخ * <input class="input" type="date" id="daDate" name="date" [min]="sheet().from" [attr.max]="type() === 'advance' ? null : sheet().to" [(ngModel)]="date" required></label>
            <label>البيان * <input class="input" id="daItem" name="item" maxlength="120" placeholder="مثال: بدل انتقال" [(ngModel)]="item" (ngModelChange)="error.set('')"></label>
            <label>عن شهر <input class="input" id="daMonth" name="month" disabled [value]="sheet().label"></label>
            @if (type() === 'advance' && treasuries().length) {
              <label>الخزنة / البنك (المتاح) * <select class="input" id="daTreasury" name="treasury" [ngModel]="treasuryId()" (ngModelChange)="treasuryId.set($event); error.set('')"><option value="">اختار الخزنة أو البنك</option>@for (t of treasuries(); track t.id) { <option [value]="t.id">{{ treasuryText(t) }}</option> }</select></label>
            }
          </div>
          @if (type() === 'advance') { <p class="pay-hint">الباقي له في {{ sheet().label }} {{ money(person().payable) }}: السلفة بتتخصم منه الأول، واللي يزيد عنه بيتخصم من مستحقاته الجاية.</p> }
          <label class="gx-f fx-notes">ملاحظات<textarea class="input" id="daNotes" name="notes" rows="3" maxlength="1800" placeholder="اختياري" [(ngModel)]="notes"></textarea></label>
          <app-record-files [collection]="coll()" [files]="files" [canEdit]="canFile()" inputId="daFile" />
          @if (error()) { <div class="pay-bad" role="alert" id="daError">{{ error() }}</div> }
        </div>
        <div class="modal-footer"><button type="submit" class="btn btn-primary" id="daSave" [disabled]="busy()">{{ busy() ? 'جاري الحفظ…' : 'حفظ' }}</button></div>
      </form>
    </div>`,
})
export class DuesAddComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  readonly sheet = input.required<DuesMonth>();
  readonly person = input.required<DuesMonthRow>();
  readonly closed = output<void>();
  readonly saved = output<string>();
  readonly type = signal<AddType>('bonus');
  readonly amount = signal('');
  readonly treasuries = signal<TreasuryOption[]>([]);
  readonly ready = signal(false);
  readonly treasuryId = signal('');
  readonly busy = signal(false);
  readonly error = signal('');
  date = ''; item = ''; notes = '';
  files: File[] = [];
  readonly money = formatMoney; readonly treasuryText = treasuryText;
  /** خصم الموظف له سجل لوحده؛ الباقي كله في سجل الصرف */
  readonly coll = computed(() => (this.type() === 'penalty' && this.person().kind === 'employee' ? 'employeePenalties' : 'workerPayments'));
  readonly canFile = computed(() => (this.coll() === 'workerPayments' ? ['workerDues'] : ['payroll', 'employees']).some((p) => this.session.can(p, 'edit')));

  async ngOnInit() {
    this.date = this.dateFor('bonus');
    this.treasuries.set(await loadTreasuryOptions(this.http));
    if (this.treasuries().length === 1) this.treasuryId.set(this.treasuries()[0].id);
    this.ready.set(true);
  }
  /** البدل والخصم لازم تاريخهم جوه الشهر نفسه عشان يتحسبوا عليه؛ السلفة بتاريخ خروج الفلوس */
  private dateFor(t: AddType): string { const s = this.sheet(); return t === 'advance' ? s.payDate : s.today < s.from ? s.from : s.today > s.to ? s.to : s.today; }
  pick(t: AddType) { this.type.set(t); this.date = this.dateFor(t); this.error.set(''); }

  private problem(): string {
    const s = this.sheet(), t = this.treasuries().find((x) => x.id === this.treasuryId());
    if (!typed(this.amount())) return 'اكتب المبلغ.';
    if (!this.date || this.date < s.from) return `التاريخ لازم يكون من ${s.label}.`;
    if (this.type() !== 'advance' && this.date > s.to) return `التاريخ لازم يكون جوه ${s.label} عشان يتحسب عليه.`;
    if (!this.item.trim()) return 'اكتب البيان.';
    if (this.type() !== 'advance') return '';
    if (!this.ready()) return 'الخزائن لسه بتتحمّل. جرّب تاني بعد لحظة.';
    if (!this.treasuries().length) return '';
    if (!t) return 'اختار الخزنة اللي السلفة هتطلع منها.';
    const short = checkPay([{ key: '', payable: '0', text: this.amount() }], t.available).short;
    return short === null ? '' : `المتاح في ${t.name} ${formatMoney(t.available)}، أقل من المطلوب بـ ${cash(short)}.`;
  }
  async save(): Promise<void> {
    if (this.busy()) return;
    const bad = this.problem(); this.error.set(bad); if (bad) return;
    const p = this.person(), amount = exact(typed(this.amount())!), item = this.item.trim(), notes = this.notes.trim(), type = this.type();
    this.busy.set(true);
    try {
      const r = type === 'advance'
        ? await payMany(this.http, { month: this.sheet().month, date: this.date, type: 'advance', items: [{ personType: p.kind, personId: p.id, amount }], notes: [item, notes].filter(Boolean).join(' — '), ...(this.treasuryId() ? { treasuryId: this.treasuryId() } : {}) })
        : await firstValueFrom(this.http.post<{ ids?: string[]; id?: string }>('/api/v1/dues/pay', { mode: type === 'bonus' ? 'extras' : 'penalty', personType: p.kind, personId: p.id, date: this.date, notes, lines: [{ item, amount }] }, { headers: new HttpHeaders({ 'Idempotency-Key': `dues-add-${crypto.randomUUID()}` }) }));
      const id = r.ids?.[0] ?? (r as { id?: string }).id, warn = id ? await uploadAll(this.http, this.coll(), id, this.files) : '';
      this.saved.emit(warn || `اتسجّل على حساب ${p.name}: ${type === 'bonus' ? 'بدل' : type === 'penalty' ? 'خصم' : 'سلفة'} ${formatMoney(amount)} ج.م`);
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر الحفظ')); }
    finally { this.busy.set(false); }
  }
}
