import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { formatMoney } from '../core/money';
import { exact, typed } from '../core/pay-check';
import { errorMessage } from '../core/session.service';
import { PAY_STYLES } from './pay-styles';

interface Payment { rev: number; supplierId: string; date: string; direction?: string; method?: string; amount: number; invoiceId?: string; transferRef?: string; chequeBank?: string; chequeDue?: string; notes?: string; extraFields?: { label: string; value: string }[] }
interface OpenInvoice { id: string; invoiceNo: string; remaining: string }
const SP = '/api/v1/supplier-payments', CHEQUE = 'شيك';

/** تعديل دفعة مورد لسه مالهاش قيد محاسبي، جوه نافذة «عرض». المرحّلة تصحيحها بالإلغاء بس، والسيرفر بيرفض تعديلها. الخزنة مابتتغيّرش بالتعديل */
@Component({
  selector: 'app-payment-edit',
  imports: [FormsModule],
  styles: [PAY_STYLES, `.pe-act { display: flex; align-items: center; justify-content: flex-end; gap: 10px; margin-top: 14px; }`],
  template: `
    @if (loaded()) {
      <div class="form-grid" id="peForm">
        <label>المورد * <select class="input" id="peParty" name="peParty" [ngModel]="supplierId()" (ngModelChange)="pickSupplier($event)">@for (s of suppliers(); track s.supplierId) { <option [value]="s.supplierId">{{ s.name }}</option> }</select></label>
        <label>نوع الحركة * <select class="input" id="peDirection" name="peDirection" [ngModel]="direction()" (ngModelChange)="direction.set($event)"><option value="pay">دفعناها للمورد</option><option value="collect">حصّلناها من المورد</option></select></label>
        <label>التاريخ * <input class="input" type="date" id="peDate" name="peDate" [ngModel]="date()" (ngModelChange)="date.set($event)"></label>
        <label>المبلغ * <input class="input" id="peAmount" name="peAmount" inputmode="decimal" autocomplete="off" [ngModel]="amount()" (ngModelChange)="amount.set($event); over.set(false); advance.set(false); error.set('')"></label>
        <label>طريقة الدفع <select class="input" id="peMethod" name="peMethod" [ngModel]="method()" (ngModelChange)="method.set($event)">@for (m of methods(); track m) { <option [value]="m">{{ m }}</option> }</select></label>
        <label>{{ cheque() ? 'رقم الشيك *' : 'رقم التحويل أو الإيصال' }} <input class="input" id="peRef" name="peRef" maxlength="200" autocomplete="off" [ngModel]="reference()" (ngModelChange)="reference.set($event)"></label>
        @if (cheque()) {
          <label>البنك المسحوب عليه <input class="input" id="peBank" name="peBank" maxlength="120" placeholder="اختياري" [ngModel]="bank()" (ngModelChange)="bank.set($event)"></label>
          <label>تاريخ استحقاق الشيك <input class="input" type="date" id="peDue" name="peDue" [ngModel]="due()" (ngModelChange)="due.set($event)"></label>
        }
        <label>الفاتورة <select class="input" id="peInvoice" name="peInvoice" [ngModel]="invoiceId()" (ngModelChange)="invoiceId.set($event)"><option value="">على الحساب (من غير فاتورة)</option>@for (i of invoices(); track i.id) { <option [value]="i.id">{{ i.invoiceNo }} — الباقي {{ money(i.remaining) }}</option> }</select></label>
      </div>
      <label class="gx-f fx-notes">ملاحظات<textarea class="input" id="peNotes" name="peNotes" rows="3" maxlength="2000" placeholder="اختياري" [ngModel]="notes()" (ngModelChange)="notes.set($event)"></textarea></label>
      @if (over()) { <label class="pay-adv"><input type="checkbox" id="peAdvance" name="peAdvance" [ngModel]="advance()" (ngModelChange)="advance.set($event)"> سجّل الزيادة عن المستحق دفعة مقدمة على حساب المورد</label> }
    }
    @if (error()) { <div class="pay-bad" role="alert" id="peError">{{ error() }}</div> }
    <div class="pe-act">
      @if (loaded() && why()) { <small class="pay-why" id="peWhy">{{ why() }}</small> }
      <button type="button" class="btn btn-outline" id="peBack" [disabled]="busy()" (click)="closed.emit()">رجوع</button>
      <button type="button" class="btn btn-primary" id="peSave" [disabled]="busy() || !loaded() || !!why()" (click)="save()">{{ busy() ? 'جاري الحفظ…' : 'حفظ التعديل' }}</button>
    </div>`,
})
export class PaymentEditComponent implements OnInit {
  private readonly http = inject(HttpClient);
  readonly id = input.required<string>();
  readonly closed = output<void>();
  readonly saved = output<string>();
  readonly money = formatMoney;

  private readonly row = signal<Payment | null>(null);
  readonly loaded = computed(() => !!this.row());
  readonly suppliers = signal<{ supplierId: string; name: string }[]>([]);
  readonly invoices = signal<OpenInvoice[]>([]);
  readonly supplierId = signal('');
  readonly direction = signal('pay');
  readonly date = signal('');
  readonly amount = signal('');
  readonly method = signal('نقدي');
  readonly reference = signal('');
  readonly bank = signal('');
  readonly due = signal('');
  readonly invoiceId = signal('');
  readonly notes = signal('');
  readonly over = signal(false);
  readonly advance = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly cheque = computed(() => this.method() === CHEQUE);
  /** طريقة قديمة برّه القايمة بتفضل زي ما هي */
  readonly methods = computed(() => [...new Set(['نقدي', 'تحويل بنكي', CHEQUE, this.row()?.method || 'نقدي'])]);

  readonly why = computed(() => {
    const n = typed(this.amount(), 6);
    if (!this.date()) return 'اكتب التاريخ';
    if (!n) return 'اكتب المبلغ';
    if (this.cheque() && !this.reference().trim()) return 'اكتب رقم الشيك';
    return this.over() && !this.advance() ? 'وافق على تسجيل الزيادة دفعة مقدمة أو قلّل المبلغ' : '';
  });

  async ngOnInit(): Promise<void> {
    try {
      const [p, all] = await Promise.all([firstValueFrom(this.http.get<Payment>(`${SP}/${this.id()}`)), firstValueFrom(this.http.get<{ supplierId: string; name: string }[]>(`${SP}/balances`))]);
      this.suppliers.set(all);
      this.supplierId.set(p.supplierId); this.direction.set(p.direction === 'collect' ? 'collect' : 'pay'); this.date.set(p.date); this.amount.set(exact(typed(String(p.amount), 6) ?? 0n)); this.method.set(p.method || 'نقدي');
      this.reference.set(p.transferRef ?? ''); this.bank.set(p.chequeBank ?? ''); this.due.set(p.chequeDue ?? ''); this.invoiceId.set(p.invoiceId ?? ''); this.notes.set(p.notes ?? '');
      await this.loadInvoices(); this.row.set(p);
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر فتح الدفعة')); }
  }
  /** فواتير المورد المفتوحة، وفاتورة الدفعة نفسها معاهم */
  private async loadInvoices(): Promise<void> { this.invoices.set(await firstValueFrom(this.http.get<OpenInvoice[]>(`${SP}/open-invoices?supplierId=${encodeURIComponent(this.supplierId())}&keep=${encodeURIComponent(this.id())}`))); }
  async pickSupplier(id: string): Promise<void> {
    this.supplierId.set(id); this.invoiceId.set(''); this.over.set(false); this.advance.set(false);
    try { await this.loadInvoices(); } catch (err) { this.invoices.set([]); this.error.set(errorMessage(err, 'تعذّر تحميل الفواتير')); }
  }
  async save(): Promise<void> {
    const p = this.row(); if (!p || this.busy() || this.why()) return;
    this.busy.set(true); this.error.set('');
    try {
      await firstValueFrom(this.http.patch(`${SP}/${this.id()}`, { rev: p.rev, supplierId: this.supplierId(), date: this.date(), direction: this.direction(), method: this.method(), amount: exact(typed(this.amount(), 6)!), invoiceId: this.invoiceId(), transferRef: this.reference().trim(),
        ...(this.cheque() ? { chequeBank: this.bank().trim(), chequeDue: this.due() } : {}), notes: this.notes().trim(), extraFields: p.extraFields ?? [], ...(this.advance() ? { advance: true } : {}) }));
      this.saved.emit('اتعدّلت الدفعة');
    } catch (err) {
      if ((err as HttpErrorResponse)?.error?.code === 'OVER_BALANCE') this.over.set(true);
      this.error.set(errorMessage(err, 'تعذّر الحفظ'));
    } finally { this.busy.set(false); }
  }
}
