import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { DocLink, docLink } from '../core/doc-links';
import { fmtDate } from '../core/legacy-format';
import { formatMoney } from '../core/money';
import { NavService } from '../core/nav.service';
import { rounded } from '../core/pay-check';
import { cancelCall, cancelledText, cancelText, isVoucher, Paper, paperFields, printPaper } from '../core/payment-paper';
import { printDoc } from '../core/print-doc';
import { errorMessage } from '../core/session.service';
import { AttachmentsPanelComponent } from './attachments-panel.component';
import { PAY_LINKS, PAY_STYLES } from './pay-styles';
import { PaymentEditComponent } from './payment-edit.component';

interface OpenInvoice { id: string; invoiceNo: string; date: string; remaining: string }
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());

/**
 * «عرض» من سجل المدفوعات والمقبوضات: ورقة الحركة ومرفقاتها وطباعتها وقيدها، وإلغاؤها بسبب من مسار نوعها الأصلي.
 * المرحّل مابيتعدّلش مكانه: التعديل للدفعة اللي لسه مالهاش قيد، وربط دفعة على الحساب بفاتورة مابيغيّرش قيدها. الأزرار من السيرفر (can) وهو بيفحص تاني.
 */
@Component({
  selector: 'app-payment-view',
  imports: [FormsModule, RouterLink, AttachmentsPanelComponent, PaymentEditComponent],
  styles: [PAY_STYLES, PAY_LINKS, `
    .pv-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px 18px; margin: 0; }
    .pv-grid dt { font-size: 12px; font-weight: 700; color: #6b6555; } .pv-grid dd { margin: 2px 0 0; font-weight: 700; overflow-wrap: anywhere; }
    .pv-sum { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 14px; margin: 0 0 14px; padding: 12px 18px; border: 1px solid #d8cdaf; border-radius: 14px; background: #faf6ea; } .pv-sum b { font-size: 22px; font-variant-numeric: tabular-nums; }
    .pv-tie { display: flex; flex-wrap: wrap; align-items: end; gap: 10px; margin-top: 14px; } .pv-tie label { flex: 1 1 260px; }
    .pv-done { margin: 0 0 12px; padding: 10px 14px; border-radius: 10px; background: #eaf5ec; color: #1d6b34; font-weight: 700; }
    .modal-footer { flex-wrap: wrap; }
    @media (max-width: 640px) { .pv-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  `],
  template: `
    @if (paper(); as p) {
      <div class="modal-overlay" id="pvModal">
        <form class="modal wide" role="dialog" aria-modal="true" aria-labelledby="pvTitle" (ngSubmit)="asking() && cancel(p)">
          <div class="modal-header"><h3 id="pvTitle">{{ asking() ? 'إلغاء ' : '' }}{{ p.row.kindLabel }} {{ p.row.code }}</h3><button type="button" class="modal-close" aria-label="إغلاق" [disabled]="busy()" (click)="closed.emit()">×</button></div>
          <div class="modal-body">
            @if (done()) { <p class="pv-done" role="status" id="pvDone">{{ done() }}</p> }
            @if (editing()) { <app-payment-edit [id]="p.row.sourceId" (closed)="editing.set(false)" (saved)="edited($event)" /> }
            @else {
              <div class="pv-sum"><b id="pvAmount">{{ money(p.total) }} ج.م</b><span>{{ moved(p) }}</span>@if (part()) { <small id="pvPart">منها {{ money(p.row.amount) }} في السطر ده من السجل</small> }</div>
              <dl class="pv-grid" id="pvFields">@for (f of fields(); track $index) { <div><dt>{{ f[0] }}</dt><dd>{{ f[1] }}</dd></div> }</dl>
              @if (asking()) {
                <p class="pay-bad" id="pvCancelText">{{ cancelText(p) }}</p>
                @if (isVoucher(p)) { <div class="form-grid"><label>تاريخ القيد العكسي * <input class="input" type="date" id="pvDate" name="date" [ngModel]="date()" (ngModelChange)="date.set($event)"></label></div> }
                <label class="gx-f fx-notes">سبب الإلغاء *<textarea class="input" id="pvReason" name="reason" rows="3" maxlength="500" [ngModel]="reason()" (ngModelChange)="reason.set($event); error.set('')"></textarea></label>
              } @else {
                <h4 class="pay-h">{{ p.row.state === 'waiting' ? 'البيان' : p.row.direction === 'in' ? 'اتحصّلت على' : 'اتدفعت في' }}</h4>
                <div class="table-wrap"><table class="data-table" id="pvDocs"><thead><tr><th class="no-sort">البيان</th><th class="no-sort">المبلغ</th></tr></thead><tbody>@for (d of p.docs; track $index) { <tr><td>{{ d.label }}&ngsp;@if (linkOf(d.source); as l) { <a [routerLink]="l.path" [queryParams]="l.queryParams ?? null">{{ d.ref }}</a> } @else { <span>{{ d.ref }}</span> }</td><td class="pay-num">{{ money(d.amount) }}</td></tr> }</tbody></table></div>
                @if (p.can.link) {
                  @if (invoices().length) {
                    <div class="pv-tie"><label>الدفعة على الحساب: اربطها بفاتورة <select class="input" id="pvLink" name="link" [ngModel]="invoiceId()" (ngModelChange)="invoiceId.set($event)"><option value="">اختار الفاتورة</option>@for (i of invoices(); track i.id) { <option [value]="i.id">{{ i.invoiceNo }} — الباقي {{ money(i.remaining) }}</option> }</select></label>
                      <button type="button" class="btn btn-outline" id="pvLinkSave" [disabled]="busy() || !invoiceId()" (click)="tie(p)">ربط</button></div>
                    <p class="pay-hint">الربط بيقفل الفاتورة بالدفعة، والمستحق للمورد وقيد الدفعة مابيتغيّروش.</p>
                  } @else if (looked()) { <p class="pay-hint" id="pvNoLink">الدفعة على حساب المورد، ومفيش فاتورة مفتوحة باقيها يكفي المبلغ كله عشان تتربط بيها.</p> }
                }
                @if (p.can.classify) { <p class="pay-hint">الدفعة القديمة دي مش محدد إذا كانت خرجت للمورد ولا دخلت منه:&ngsp;<button type="button" class="btn btn-outline btn-sm" id="pvIsPay" [disabled]="busy()" (click)="classify(p, 'pay')">دفعناها له</button>&ngsp;<button type="button" class="btn btn-outline btn-sm" id="pvIsCollect" [disabled]="busy()" (click)="classify(p, 'collect')">حصّلناها منه</button></p> }
                @if (p.journals.length) {
                  <h4 class="pay-h">القيود</h4>
                  <div class="table-wrap"><table class="data-table" id="pvJournals"><thead><tr><th class="no-sort">القيد</th><th class="no-sort">التاريخ</th><th class="no-sort">الحالة</th></tr></thead><tbody>
                    @for (j of p.journals; track j.id) { <tr><td>@if (canJournals) { <a routerLink="/accounting/journals" [queryParams]="{ open: j.id }">{{ j.number || 'مسودة' }}</a> } @else { {{ j.number || 'مسودة' }} }@if (j.reversal) { (عكسي) }</td><td>{{ fmtDate(j.date) }}</td><td>{{ j.statusLabel }}</td></tr> }
                  </tbody></table></div>
                }
                @if (p.notes) { <h4 class="pay-h">ملاحظات</h4><p id="pvNotes" style="margin:0;white-space:pre-line;">{{ p.notes }}</p> }
                @if (p.files; as f) { <div id="pvFiles" class="rec-docs"><app-attachments [collection]="f.collection" [recordId]="f.recordId" [canEdit]="f.canEdit" /></div> }
              }
              @if (error()) { <div class="pay-bad" role="alert" id="pvError">{{ error() }}</div> }
            }
          </div>
          @if (!editing()) {
            <div class="modal-footer">
              @if (asking()) {
                <button type="button" class="btn btn-outline" id="pvBack" [disabled]="busy()" (click)="asking.set(false)">رجوع</button>
                <button type="submit" class="btn btn-primary" id="pvCancelSave" [disabled]="busy() || !reason().trim() || (isVoucher(p) && !date())">{{ busy() ? 'جاري الإلغاء…' : 'تأكيد الإلغاء' }}</button>
              } @else {
                @if (source(); as l) { <a class="btn btn-outline" id="pvSource" [routerLink]="l.path" [queryParams]="l.queryParams ?? null">فتح المستند في صفحته</a> }
                <button type="button" class="btn btn-outline" id="pvPrint" (click)="print(p)">طباعة</button>
                @if (p.can.edit) { <button type="button" class="btn btn-outline" id="pvEdit" (click)="done.set(''); editing.set(true)">تعديل</button> }
                @if (p.can.cancel) { <button type="button" class="btn btn-outline" id="pvCancel" (click)="ask()">إلغاء الحركة</button> }
              }
            </div>
          }
        </form>
      </div>
    }`,
})
export class PaymentViewComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly nav = inject(NavService);
  readonly type = input.required<string>();
  readonly id = input.required<string>();
  /** زرار «إلغاء» في السطر بيفتح الورقة على السبب على طول */
  readonly cancelling = input(false);
  readonly closed = output<void>();
  /** الحركة اتغيّرت: نص = اتلغت والنافذة تتقفل، وفاضي = لسه مفتوحة والسجل يتحدّث */
  readonly changed = output<string>();
  /** الورقة مافتحتش (صلاحية أو حركة مش موجودة) */
  readonly failed = output<string>();

  readonly money = formatMoney; readonly fmtDate = fmtDate; readonly cancelText = cancelText; readonly isVoucher = isVoucher;
  readonly paper = signal<Paper | null>(null);
  readonly fields = computed(() => { const p = this.paper(); return p ? paperFields(p).filter(([k]) => k !== 'المستند' && k !== 'النوع' && k !== 'الطرف') : []; });
  /** السند على كذا بند، والسطر المفتوح واحد منهم */
  readonly part = computed(() => { const p = this.paper(); return !!p && rounded(p.total) !== rounded(p.row.amount); });
  /** المستني الاعتماد لسه مفيش فلوس اتحركت فيه */
  moved(p: Paper): string { const r = p.row, wait = r.state === 'waiting', who = r.partyName || '—'; return `${r.direction === 'in' ? (wait ? 'هتدخل من' : 'دخلت من') : wait ? 'هتخرج لـ' : 'خرجت لـ'} ${who}${wait ? ' بعد الاعتماد' : ''}`; }
  readonly canJournals = this.nav.canOpen('/accounting/journals');
  /** المستند اللي ليه صفحة لوحده (مصروف، أصل، إيراد، مقاول، قيد) */
  readonly source = computed<DocLink | null>(() => { const r = this.paper()?.row, l = r ? docLink({ ...r, lines: [{ partyType: r.partyType, partyId: r.partyId }] }) : null; return l && !l.pages && this.nav.canFollow(l) ? l : null; });
  /** الفاتورة أو المستخلص في صفحته، لو المستخدم يقدر يفتحها */
  linkOf(d?: { type: string; id: string }): DocLink | null { const l = d ? docLink({ sourceType: d.type, sourceId: d.id }) : null; return l && this.nav.canFollow(l) ? l : null; }
  readonly asking = signal(false);
  readonly editing = signal(false);
  readonly reason = signal('');
  readonly date = signal(today());
  readonly busy = signal(false);
  readonly error = signal('');
  readonly done = signal('');

  async ngOnInit(): Promise<void> {
    try { await this.load(); } catch (err) { this.failed.emit(errorMessage(err, 'تعذّر فتح الحركة')); return; }
    if (this.cancelling() && this.paper()?.can.cancel) this.ask();
  }
  private async load(): Promise<void> {
    this.paper.set(await firstValueFrom(this.http.get<Paper>(`/api/v1/gl/payments-log/${this.type()}/${encodeURIComponent(this.id())}`)));
    const p = this.paper()!; if (p.can.link) void this.loadInvoices(p);
  }
  ask(): void { this.done.set(''); this.error.set(''); this.asking.set(true); }
  async cancel(p: Paper): Promise<void> {
    if (this.busy() || !this.reason().trim()) return;
    const { url, body } = cancelCall(p, this.reason(), this.date());
    if (await this.send(() => firstValueFrom(this.http.post(url, body, { headers: new HttpHeaders({ 'Idempotency-Key': `void-${crypto.randomUUID()}` }) })), 'تعذّر الإلغاء')) this.changed.emit(cancelledText(p));
  }
  print(p: Paper): void { printDoc(printPaper(p)); }

  // ---------------- دفعة المورد: ربطها بفاتورة، وتحديد اتجاه القديمة، وتعديل اللي لسه مالهاش قيد
  readonly invoices = signal<OpenInvoice[]>([]);
  readonly looked = signal(false);
  readonly invoiceId = signal('');
  /** الدفعة بتتربط كلها، فالفاتورة لازم باقيها يكفيها */
  private async loadInvoices(p: Paper): Promise<void> {
    try { const xs = await firstValueFrom(this.http.get<OpenInvoice[]>(`/api/v1/supplier-payments/open-invoices?supplierId=${encodeURIComponent(p.row.partyId)}`)); this.invoices.set(xs.filter((i) => rounded(i.remaining) >= rounded(p.row.amount))); }
    catch { this.invoices.set([]); }
    this.looked.set(true);
  }
  async tie(p: Paper): Promise<void> {
    const inv = this.invoices().find((i) => i.id === this.invoiceId()); if (!inv) return;
    if (await this.send(() => firstValueFrom(this.http.patch(`/api/v1/supplier-payments/${p.row.sourceId}/invoice`, { rev: p.rev, invoiceId: inv.id })), 'تعذّر الربط')) await this.again(`الدفعة اتربطت بالفاتورة ${inv.invoiceNo}`);
  }
  async classify(p: Paper, direction: 'pay' | 'collect'): Promise<void> {
    if (await this.send(() => firstValueFrom(this.http.patch(`/api/v1/supplier-payments/${p.row.sourceId}/direction`, { rev: p.rev, direction })), 'تعذّر الحفظ')) await this.again(direction === 'pay' ? 'اتسجّلت دفعة للمورد' : 'اتسجّلت تحصيل من المورد');
  }
  async edited(text: string): Promise<void> { this.editing.set(false); await this.again(text); }
  private async again(text: string): Promise<void> { this.invoiceId.set(''); await this.load(); this.done.set(text); this.changed.emit(''); }
  private async send(call: () => Promise<unknown>, fallback: string): Promise<boolean> {
    this.busy.set(true); this.error.set('');
    try { await call(); return true; } catch (err) { this.error.set(errorMessage(err, fallback)); return false; } finally { this.busy.set(false); }
  }
}
