import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { SessionService } from '../core/session.service';

interface Target { id: string; label: string; icon: string; page: string; methods: boolean }
export const PAY_TARGETS: readonly Target[] = [
  { id: 'supplier', label: 'مورد', icon: '🚚', page: 'ledger.payments', methods: true },
  { id: 'subcontractor', label: 'مقاول باطن', icon: '👷', page: 'subcontractors.home', methods: true },
  { id: 'workers', label: 'عامل', icon: '🧱', page: 'workerDues', methods: false },
  { id: 'supervisors', label: 'مشرف', icon: '🧑‍💼', page: 'workerDues', methods: false },
  { id: 'drivers', label: 'سائق', icon: '🚛', page: 'workerDues', methods: false },
  { id: 'employees', label: 'موظف', icon: '💼', page: 'workerDues', methods: false },
  { id: 'equipment', label: 'معدة / سيارة مؤجرة', icon: '🚜', page: 'workerDues', methods: false },
];
const METHODS = ['نقدي', 'تحويل بنكي', 'شيك'] as const;

/**
 * «+ سند صرف»: الدفع لمين وبأي طريقة، وبعدها نافذة الدفع الحالية لنوع الطرف (دفعة تحت الحساب أو سلفة أو شيك زي ما هي).
 * اختيار وتوجيه بس: مفيش مستند ولا قيد بيتعمل هنا، والصلاحيات من السيرفر.
 */
@Component({
  selector: 'app-pay-chooser',
  template: `
    <div class="modal-overlay" id="payChooser">
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="payChooserTitle">
        <div class="modal-header"><h3 id="payChooserTitle">سند صرف جديد</h3><button type="button" class="modal-close" aria-label="إغلاق" (click)="closed.emit()">×</button></div>
        <div class="modal-body">
          <h4 class="pc-h">الدفع لمين؟</h4>
          <div class="pc-grid" id="payWho">
            @for (t of targets; track t.id) { <button type="button" class="btn" [class.btn-primary]="target() === t.id" [class.btn-outline]="target() !== t.id" [attr.data-target]="t.id" [attr.aria-pressed]="target() === t.id" (click)="target.set(t.id); error.set('')"><span aria-hidden="true">{{ t.icon }}</span> {{ t.label }}</button> }
          </div>
          @if (cur(); as c) {
            <h4 class="pc-h">طريقة الدفع</h4>
            @if (c.methods) {
              <div class="pc-grid" id="payMethods">
                @for (m of methods; track m) { <button type="button" class="btn" [class.btn-primary]="method() === m" [class.btn-outline]="method() !== m" [attr.data-method]="m" [attr.aria-pressed]="method() === m" (click)="method.set(m)">{{ m }}</button> }
              </div>
            } @else { <p class="page-sub" style="margin:0;">بتتحدد من الخزنة اللي هتختارها في نافذة الدفع: خزنة = نقدي، وحساب بنك = تحويل.</p> }
            @if (c.id === 'subcontractor') {
              <label class="pc-sub">مقاول الباطن<select id="paySub" class="input" [value]="subId()" (change)="subId.set($any($event.target).value)"><option value="">— اختار المقاول —</option>@for (s of subs(); track s.id) { <option [value]="s.id">{{ s.name }}</option> }</select></label>
            }
          }
          @if (error()) { <div class="err" role="alert" id="payChooserError">{{ error() }}</div> }
        </div>
        <div class="modal-footer"><button type="button" class="btn btn-primary" id="payGo" [disabled]="!cur()" (click)="go()">متابعة</button></div>
      </div>
    </div>`,
  styles: `
    .pc-h { margin: 0 0 8px; }
    .pc-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 16px; }
    .pc-sub { display: grid; gap: 4px; max-width: 360px; }
    @media (max-width: 560px) { .pc-grid { grid-template-columns: repeat(2, 1fr); } }
  `,
})
export class PayChooserComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);
  /** طريقة الدفع المختارة من الأول (من «دفع بديل» لشيك مرتد مثلًا) */
  readonly startMethod = input('');
  readonly closed = output<void>();
  readonly methods = METHODS;
  readonly targets = PAY_TARGETS.filter((t) => this.session.can(t.page, 'add'));
  readonly target = signal(this.targets.length === 1 ? this.targets[0].id : '');
  readonly method = signal<string>(METHODS[0]);
  readonly subId = signal('');
  readonly subs = signal<{ id: string; name: string }[]>([]);
  readonly error = signal('');
  readonly cur = computed(() => this.targets.find((t) => t.id === this.target()) ?? null);

  async ngOnInit() {
    if ((METHODS as readonly string[]).includes(this.startMethod())) this.method.set(this.startMethod());
    if (!this.targets.some((t) => t.id === 'subcontractor')) return;
    try { this.subs.set(await firstValueFrom(this.http.get<{ id: string; name: string }[]>('/api/v1/subcontractors/parties'))); } catch { this.error.set('تعذّر تحميل مقاولي الباطن'); }
  }
  go() {
    const c = this.cur(); if (!c) return;
    if (c.id === 'supplier') void this.router.navigate(['/supplier-payments'], { queryParams: { add: 1, method: this.method() } });
    else if (c.id !== 'subcontractor') void this.router.navigate(['/worker-dues'], { queryParams: { kind: c.id, pay: 1 } });
    else if (!this.subId()) this.error.set('اختار المقاول الأول');
    else void this.router.navigate(['/subcontractors'], { queryParams: { open: this.subId(), tab: 'payments', method: this.method() } });
  }
}
