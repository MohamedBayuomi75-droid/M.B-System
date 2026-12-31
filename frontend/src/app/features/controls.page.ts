import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { SessionService } from '../core/session.service';
import { ControlsAlertsComponent } from './controls-alerts.component';
import { ControlsApprovalsComponent } from './controls-approvals.component';
import { ControlsSystemComponent } from './controls-system.component';
import { ControlsTaxesComponent } from './controls-taxes.component';

type Tab = 'approvals' | 'taxes' | 'alerts' | 'system';

/** «الضوابط والنظام»: كل تبويب بصلاحيته، والسيرفر بيرفض لوحده لو مفيش صلاحية */
@Component({
  selector: 'app-controls',
  imports: [ControlsApprovalsComponent, ControlsTaxesComponent, ControlsAlertsComponent, ControlsSystemComponent],
  template: `
    <div class="page settings-page" id="controlsPage">
      <div class="page-header"><div><h2 class="page-title">الضوابط والنظام</h2><p class="page-sub">مين بيعتمد إيه، والضرائب، ومدد التنبيهات، وحالة النسخ والترقيم</p></div></div>
      <div class="tk-tabs" id="controlsTabs" role="tablist">
        @for (t of tabs(); track t.id) { <button type="button" class="set-tab" [class.active]="tab() === t.id" [attr.data-panel]="t.id" role="tab" [attr.aria-selected]="tab() === t.id" (click)="go(t.id)">{{ t.label }}</button> }
      </div>
      @switch (tab()) {
        @case ('approvals') { <app-controls-approvals /> }
        @case ('taxes') { <app-controls-taxes /> }
        @case ('alerts') { <app-controls-alerts /> }
        @case ('system') { <app-controls-system /> }
      }
    </div>`,
})
export class ControlsPage {
  private readonly me = inject(SessionService).me;
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly q = toSignal(this.route.queryParamMap, { requireSync: true });
  readonly tabs = computed(() => {
    const m = this.me(), admin = !!m?.permissions.manageUsers, finance = m?.role === 'financeManager';
    return ([['approvals', 'مسارات الاعتماد والحدود', admin], ['taxes', 'الضرائب والاستقطاعات', admin || !!m?.docActions?.approve], ['alerts', 'التنبيهات', admin || finance], ['system', 'حالة النظام والنسخ الاحتياطي', admin]] as [Tab, string, boolean][]).filter((t) => t[2]).map(([id, label]) => ({ id, label }));
  });
  readonly tab = computed<Tab | undefined>(() => (this.tabs().find((t) => t.id === this.q().get('tab')) ?? this.tabs()[0])?.id);
  go(tab: Tab) { void this.router.navigate([], { relativeTo: this.route, queryParams: { tab } }); }
}
