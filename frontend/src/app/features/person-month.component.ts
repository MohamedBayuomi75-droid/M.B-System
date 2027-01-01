import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { DuesMonth, DuesMonthMove, DuesMonthRow, moveMore, moveName, settledText, workText } from '../core/dues-month';
import { fmtDate } from '../core/legacy-format';
import { formatMoney } from '../core/money';
import { rounded } from '../core/pay-check';
import { errorMessage, SessionService } from '../core/session.service';
import { PAY_CARDS, PAY_STYLES } from './pay-styles';

/** كشف الشخص لأي فترة: صفحته، وللمشرف كشفه مع عماله ومعداته، وللمعدة تقرير المعدات */
const STATEMENT: Record<string, { page: string; to: (id: string) => string[]; label: string }> = {
  employee: { page: 'employees', to: (id) => ['/person', 'employee', id], label: 'حسابه لأي فترة' },
  worker: { page: 'workers', to: (id) => ['/person', 'worker', id], label: 'حسابه لأي فترة' },
  driver: { page: 'drivers', to: (id) => ['/person', 'driver', id], label: 'حسابه لأي فترة' },
  supervisor: { page: 'workerDues', to: (id) => ['/supervisor-statement', id], label: 'كشفه وعماله لأي فترة' },
  equipment: { page: 'equipment', to: () => ['/reports/equipment'], label: 'تقرير المعدات لأي فترة' },
};

/** «إزاي اتحسب الباقي» لشخص أو معدة في شهر، وحركاته المسجّلة وإلغاء أي حركة منها بسبب. الأرقام كلها من كشف الشهر (dues/month) */
@Component({
  selector: 'app-person-month',
  imports: [FormsModule, RouterLink],
  styles: [PAY_STYLES, PAY_CARDS, `
    .dm-num { font-variant-numeric: tabular-nums; white-space: nowrap; }
    .dm-minus { color: #8e2626 !important; }
    .dm-h { margin: 16px 0 8px; font-size: 14.5px; }
    .dm-more { display: block; font-size: 11.5px; color: #6b6555; font-weight: 500; }
  `],
  template: `
    @let d = sheet(); @let r = person();
    <div class="modal-overlay" id="dmWho">
      <div class="modal wide" role="dialog" aria-modal="true" aria-labelledby="dmWhoTitle">
        <div class="modal-header"><h3 id="dmWhoTitle">{{ r.name }} — {{ d.label }}</h3><button type="button" class="modal-close" aria-label="إغلاق" (click)="closed.emit()">×</button></div>
        <div class="modal-body">
          <div class="table-wrap"><table class="data-table" id="dmWhy">
            <thead><tr><th class="no-sort">إزاي اتحسب الباقي</th><th class="no-sort">المبلغ</th></tr></thead>
            <tbody>
              <tr><td>باقي من شهور قبل كده</td><td class="dm-num">{{ money(r.prev) }}</td></tr>
              <tr><td>مستحق الشهر@if (work() !== '—') { ({{ work() }}) }</td><td class="dm-num">+ {{ money(r.due) }}</td></tr>
              <tr><td>بدلات ومكافآت</td><td class="dm-num">+ {{ money(r.extras) }}</td></tr>
              @if (back(r.advances)) { <tr><td>سلف رجّعها لنا</td><td class="dm-num">+ {{ size(r.advances) }}</td></tr> } @else { <tr><td>سلف أخدها</td><td class="dm-num dm-minus">− {{ money(r.advances) }}</td></tr> }
              <tr><td>خصم وجزاءات</td><td class="dm-num dm-minus">− {{ money(r.penalty) }}</td></tr>
              @if (back(r.paid)) { <tr><td>زيادة رجّعها لنا</td><td class="dm-num">+ {{ size(r.paid) }}</td></tr> } @else { <tr><td>اتدفع له</td><td class="dm-num dm-minus">− {{ money(r.paid) }}</td></tr> }
            </tbody>
            <tfoot><tr><td><strong>{{ under() ? 'سلفة عليه من مستحقاته الجاية' : 'الباقي له' }}</strong></td><td class="dm-num"><strong>{{ money(under() ? r.left.slice(1) : r.left) }}</strong></td></tr></tfoot>
          </table></div>
          @if (settled(); as x) { <p class="pay-hint" id="dmSettled">{{ x }} (دفع أو سلف أو خصومات اتسجّلت على شهور بعده)، {{ some(r.payable) ? 'فاللي يتدفع عنه دلوقتي ' + money(r.payable) : 'فمفيش حاجة تتدفع عنه دلوقتي' }}.</p> }
          @if (some(r.advance)) { <p class="pay-hint" id="dmOpen">السلفة المفتوحة عليه دلوقتي {{ money(r.advance) }}، والمستحق قبلها {{ money(r.gross) }}. وقت الدفع بتختار تخصم منها كام، والباقي بيفضل مفتوح.</p> }
          @if (moves().length) {
            <h4 class="dm-h">الحركات المسجّلة</h4>
            <div class="table-wrap"><table class="data-table pay-cards" id="dmMoves">
              <thead><tr><th class="no-sort">التاريخ</th><th class="no-sort">النوع</th><th class="no-sort">البيان</th><th class="no-sort">المبلغ</th><th class="no-sort">الخزنة / البنك</th><th></th></tr></thead>
              <tbody>@for (x of moves(); track x.src + x.id) { <tr [attr.data-id]="x.id"><td>{{ fmtDate(x.date) }}</td><td class="pay-full"><span>{{ typeName(x) }}&ngsp;@if (more(x); as t) { <small class="dm-more">{{ t }}</small> }</span></td><td>{{ note(x) || '—' }}</td><td class="dm-num">{{ size(x.amount) }}</td><td>{{ x.treasury || '—' }}</td><td class="pay-full">@if (canCancel(x)) { <button type="button" class="btn btn-outline btn-sm dm-cancel" (click)="ask(x)">إلغاء</button> }</td></tr> }</tbody>
            </table></div>
          }
        </div>
        <div class="modal-footer">@if (statement(); as s) { <a class="btn btn-outline" id="dmStatement" [routerLink]="s.to">{{ s.label }}</a> }<button type="button" class="btn btn-outline" (click)="closed.emit()">إغلاق</button></div>
      </div>
    </div>
    @if (cancelling(); as x) {
      <div class="modal-overlay" id="dmCancel">
        <form class="modal" role="dialog" aria-modal="true" aria-labelledby="dmCancelTitle" (ngSubmit)="cancel()">
          <div class="modal-header"><h3 id="dmCancelTitle">إلغاء {{ typeName(x) }} {{ x.name }}</h3><button type="button" class="modal-close" aria-label="إغلاق" [disabled]="busy()" (click)="cancelling.set(null)">×</button></div>
          <div class="modal-body">
            <p style="margin:0;">{{ cancelText(x) }}</p>
            <label class="gx-f fx-notes">سبب الإلغاء *<textarea class="input" id="dmReason" name="reason" rows="3" maxlength="500" [ngModel]="reason()" (ngModelChange)="reason.set($event); error.set('')"></textarea></label>
            @if (error()) { <div class="pay-bad" role="alert" id="dmCancelError">{{ error() }}</div> }
          </div>
          <div class="modal-footer"><button type="button" class="btn btn-outline" [disabled]="busy()" (click)="cancelling.set(null)">رجوع</button><button type="submit" class="btn btn-primary" id="dmCancelSave" [disabled]="busy()">{{ busy() ? 'جاري الإلغاء…' : 'إلغاء ' + typeName(x) }}</button></div>
        </form>
      </div>
    }`,
})
export class PersonMonthComponent {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  readonly sheet = input.required<DuesMonth>();
  readonly person = input.required<DuesMonthRow>();
  readonly closed = output<void>();
  /** حركة اتلغت: الرسالة، والصفحة بتحدّث أرقامها */
  readonly changed = output<string>();
  readonly fmtDate = fmtDate; readonly money = formatMoney; readonly typeName = moveName; readonly more = moveMore;
  readonly some = (v: string) => rounded(v) > 0n;
  /** الراجع لنا بيوصل بالسالب: بيتكتب بقيمته وباسمه */
  readonly back = (v: string) => rounded(v) < 0n; readonly size = (v: string) => formatMoney(v.replace('-', ''));
  readonly work = computed(() => workText(this.person()));
  readonly under = computed(() => rounded(this.person().left) < 0n);
  readonly settled = computed(() => settledText(this.sheet(), this.person()));
  readonly moves = computed(() => { const p = this.person(); return this.sheet().log.rows.filter((x) => !x.cancelled && x.kind === p.kind && x.personId === p.id); });
  readonly statement = computed(() => { const p = this.person(), s = STATEMENT[p.kind]; return this.session.can(s.page) ? { to: s.to(p.id), label: s.label } : null; });
  note(x: DuesMonthMove): string { return [x.item === moveName(x) ? '' : x.item, x.notes].filter(Boolean).join(' — '); }

  // ---------------- الإلغاء بسبب
  readonly cancelling = signal<DuesMonthMove | null>(null);
  readonly reason = signal('');
  readonly error = signal('');
  readonly busy = signal(false);
  /** البدل المحمّل على مشروع سجله في التكاليف، فبيتلغي بصلاحيتها */
  canCancel(x: DuesMonthMove): boolean { return !x.bounced && (x.src === 'pay' || x.src === 'empPen' ? this.session.can('workerDues', 'delete') : x.src === 'cost' && this.session.can('costs', 'delete')); }
  ask(x: DuesMonthMove) { this.reason.set(''); this.error.set(''); this.cancelling.set(x); }
  cancelText(x: DuesMonthMove): string {
    const v = this.size(x.amount);
    if (x.type === 'refund') return `المبلغ ${v} هيخرج تاني من ${x.treasury || 'الخزنة'}، واللي على ${x.name} لنا هيزيد بنفس المبلغ. السجل هيفضل ظاهر ومكتوب عليه ملغي.`;
    if (x.type === 'bonus') return `البدل ${v} هيتشال من حساب ${x.name}، والباقي له هيقل بنفس المبلغ.${x.src === 'cost' ? ' وهيتشال من تكلفة المشروع كمان.' : ''}`;
    if (x.type === 'penalty') return `الخصم ${v} هيتشال من حساب ${x.name}، والباقي له هيزيد بنفس المبلغ.`;
    const back = this.some(x.deducted) ? ` والـ ${formatMoney(x.deducted)} اللي اتخصمت من سلفته هترجع سلفة مفتوحة عليه.` : '', fee = this.some(x.fee) ? ` وعمولة البنك ${formatMoney(x.fee)} المتسجّلة معاه هترجع كمان.` : '', kept = ' السجل هيفضل ظاهر ومكتوب عليه ملغي.';
    if (!this.some(x.amount)) return `الخصم من سلفة ${x.name} هيتلغي: مستحقه هيزيد بـ ${formatMoney(x.deducted)}، والسلفة هتزيد زيّه.${kept}`;
    const gone = x.method === 'شيك' ? `الشيك ${v} هيخرج من الشيكات الصادرة` : `المبلغ ${v} ${x.treasury ? `هيرجع لـ ${x.treasury}` : 'هيتلغي'}`;
    return `${gone}، ${x.type === 'advance' ? `والسلفة اللي على ${x.name} هتقل` : `والباقي لـ ${x.name} هيزيد`} بنفس المبلغ.${back}${fee}${kept}`;
  }
  async cancel(): Promise<void> {
    const x = this.cancelling(), reason = this.reason().trim(); if (!x || this.busy()) return;
    if (reason.length < 3) { this.error.set('اكتب سبب الإلغاء.'); return; }
    this.busy.set(true);
    try {
      const id = encodeURIComponent(x.id);
      await firstValueFrom(this.http.post(x.src === 'cost' ? `/api/v1/costs/${id}/cancel` : `/api/v1/dues/${x.src}/${id}/cancel`, { rev: x.rev, reason }, { headers: new HttpHeaders({ 'Idempotency-Key': `dues-cancel-${crypto.randomUUID()}` }) }));
      this.cancelling.set(null);
      this.changed.emit(x.type === 'refund' ? `اتلغى استرداد ${x.name}، و${this.size(x.amount)} ج.م خرجوا تاني من ${x.treasury || 'الخزنة'}` : x.type === 'pay' || x.type === 'advance' ? `اتلغى صرف ${x.name}${x.treasury && x.method !== 'شيك' && this.some(x.amount) ? `، و${formatMoney(x.amount)} ج.م رجعوا لـ ${x.treasury}` : ''}` : `اتلغى ${moveName(x)} ${x.name}`);
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر الإلغاء')); }
    finally { this.busy.set(false); }
  }
}
