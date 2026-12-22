import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { SessionService } from '../core/session.service';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
type Target = { id: string; label: string; icon: string; page: string; methods: boolean };
const TARGETS: readonly Target[] = [
  { id: 'supplier', label: 'مورد', icon: '🚚', page: 'ledger.payments', methods: true },
  { id: 'subcontractor', label: 'مقاول باطن', icon: '👷', page: 'subcontractors.home', methods: true },
  { id: 'workers', label: 'عامل', icon: '🧱', page: 'workerDues', methods: false },
  { id: 'supervisors', label: 'مشرف', icon: '🧑‍💼', page: 'workerDues', methods: false },
  { id: 'drivers', label: 'سواق', icon: '🚛', page: 'workerDues', methods: false },
  { id: 'employees', label: 'موظف', icon: '💼', page: 'workerDues', methods: false },
  { id: 'equipment', label: 'معدة / سيارة مؤجرة', icon: '🚜', page: 'workerDues', methods: false },
];

/**
 * دفع جديد (لوحة جوه «الخزاين والبنوك»، بديل صفحة «الدفعات»): تختار تدفع لمين وبأي طريقة (نقدي / تحويل بنكي / شيك) وتكمّل في نافذة الدفع الخاصة بنوع الطرف.
 * العمال والموظفين والمعدات: طريقة الدفع بتتحدد من الخزنة اللي بتختارها (خزنة = نقدي، حساب بنك = تحويل).
 * القيد والتقارير زي ما هي — الصلاحيات من السيرفر.
 */
@Component({
  selector: 'app-gl-pay',
  imports: [FormsModule, RouterLink],
  template: `
    <div class="page" id="payNewPage">
      <div style="margin-bottom:14px;"><a class="page-back" routerLink="/hub/banks" style="font-size:12.5px;color:var(--ink-soft);text-decoration:none;">→ الخزاين والبنوك</a>
        <h2 class="page-title" style="margin:0;">💸 دفع جديد</h2>
        <p class="page-sub" style="margin:4px 0 0;">اختار تدفع لمين وبأي طريقة — نقدي أو تحويل بنكي أو شيك</p></div>
      <div class="card" style="padding:14px;margin-bottom:14px;">
        <h3 style="margin:0 0 8px;">1) الدفع لمين؟</h3>
        <div class="hrh-grid" id="payTargets">
          @for (t of targets(); track t.id) {
            <button type="button" class="hrh-card pay-target" style="text-align:right;cursor:pointer;" [style.outline]="target() === t.id ? '2px solid var(--brand,#14342b)' : null" [attr.data-target]="t.id" (click)="pick(t)">
              <div class="hrh-top"><span class="hrh-ico">{{ t.icon }}</span><div><div class="hrh-lbl">{{ t.label }}</div></div></div>
            </button>
          } @empty { <p>مفيش أنواع دفع متاحة لصلاحياتك.</p> }
        </div>
      </div>
      @if (cur(); as c) {
        <div class="card" style="padding:14px;">
          <h3 style="margin:0 0 8px;">2) طريقة الدفع</h3>
          @if (c.methods) {
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;" id="payMethods">
              @for (m of methods; track m) { <label class="btn btn-outline btn-sm" [style.background]="method() === m ? 'var(--brand,#14342b)' : null" [style.color]="method() === m ? '#fff' : null"><input type="radio" name="payMethod" style="display:none" [value]="m" [ngModel]="method()" (ngModelChange)="method.set($event)">{{ m }}</label> }
            </div>
          } @else { <p class="page-sub">الدفع للعمال والموظفين والمعدات بيتحدد فيه الخزنة (خزنة = نقدي، حساب بنك = تحويل). هتختارها في نافذة الدفع.</p> }
          @if (c.id === 'subcontractor') {
            <div class="field" style="max-width:360px;margin-bottom:10px;"><label>المقاول</label>
              <select id="paySub" class="input" [ngModel]="subId()" (ngModelChange)="subId.set($event)"><option value="">— اختار المقاول —</option>@for (s of subs(); track s.id) { <option [value]="s.id">{{ s.name }}</option> }</select></div>
          }
          @if (error()) { <div class="err" role="alert" id="payError">{{ error() }}</div> }
          <button type="button" class="btn btn-primary" id="payGo" (click)="go()">متابعة ←</button>
        </div>
      }
    </div>`,
})
export class GlPayPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly methods = ['نقدي', 'تحويل بنكي', 'شيك'];
  readonly target = signal('');
  readonly method = signal('نقدي');
  readonly subId = signal('');
  readonly subs = signal<P[]>([]);
  readonly error = signal('');
  readonly targets = computed(() => TARGETS.filter((t) => this.session.can(t.page, 'add')));
  readonly cur = computed(() => TARGETS.find((t) => t.id === this.target()) ?? null);

  async ngOnInit() {
    const m = this.route.snapshot.queryParamMap.get('method'); if (m && this.methods.includes(m)) this.method.set(m);
    if (this.session.can('subcontractors.home', 'view')) { try { this.subs.set(await firstValueFrom(this.http.get<P[]>('/api/v1/subcontractors/parties'))); } catch { this.subs.set([]); } }
  }
  pick(t: Target) { this.target.set(t.id); this.error.set(''); }
  go() {
    const c = this.cur(); if (!c) return;
    this.error.set('');
    if (c.id === 'supplier') { void this.router.navigate(['/supplier-payments'], { queryParams: { add: 1, method: this.method() } }); return; }
    if (c.id === 'subcontractor') {
      if (!this.subId()) { this.error.set('اختار المقاول الأول'); return; }
      void this.router.navigate(['/subcontractors'], { queryParams: { open: this.subId(), tab: 'payments', method: this.method() } }); return;
    }
    void this.router.navigate(['/worker-dues'], { queryParams: { kind: c.id, pay: 1 } });
  }
}
