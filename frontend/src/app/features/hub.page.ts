import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { HUBS } from '../core/hubs';
import { PAGE_ROUTES } from '../core/page-routes';
import { SessionService } from '../core/session.service';

/** صفحة رئيسية (الإيرادات / المدفوعات / الدفتر العام): لوحات الصفحات اللي تخصها، اللي ليك صلاحية عرضها بس (والسيرفر بيفرضها). */
@Component({
  selector: 'app-hub',
  imports: [RouterLink],
  template: `
    <div class="page hr-home" id="hubPage">
      @if (hub(); as h) {
        <div class="page-header" id="hubHeader" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px;">
          <div><a class="page-back" id="hubBack" routerLink="/section/accounts" style="font-size:12.5px;color:var(--ink-soft);text-decoration:none;">→ المحاسبة والحسابات</a>
            <h2 class="page-title" style="margin:0;">{{ h.icon }} {{ h.label }}</h2><p class="page-sub" style="margin:4px 0 0;">{{ h.sub }}</p></div>
          <div class="page-header-actions btn-row" id="hubHeaderActions"></div>
        </div>
        <div class="hrh-grid">
          @for (c of cards(); track c.key) {
            <a class="hrh-card" style="text-decoration:none;color:inherit;" [routerLink]="c.path" [attr.data-board]="c.key">
              <div class="hrh-top"><span class="hrh-ico">{{ c.icon }}</span><div><div class="hrh-lbl">{{ c.label }}</div>@if (c.ref) { <div class="hrh-sub">مكانها الأصلي في قسم تاني</div> }</div></div>
              <div class="hrh-go">اضغط للدخول ←</div>
            </a>
          } @empty { <p>مفيش صفحات متاحة لصلاحياتك.</p> }
        </div>
      } @else { <p>الصفحة غير موجودة.</p> }
    </div>`,
})
export class HubPage {
  private readonly route = inject(ActivatedRoute);
  private readonly session = inject(SessionService);
  private readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id'))));
  readonly hub = computed(() => HUBS.find((h) => h.id === this.id()));
  readonly cards = computed(() => (this.hub()?.children ?? []).flatMap((c) => {
    const r = PAGE_ROUTES.find((p) => p.key === c.key);
    if (!r?.path || !this.session.can(r.permission ?? c.key, 'view')) return [];
    if (c.hidden) return [];
    return [{ key: c.key, label: c.label ?? r.label, path: r.path, icon: ICONS[c.key] ?? '📄', ref: !!c.ref }];
  }));
}
const ICONS: Record<string, string> = {
  'clients.collections': '📥', 'clients.accounts': '📒', 'clients.invoices': '🧾', 'clients.guarantees': '🛡️', 'ledger.payments': '🚚', workerDues: '💰', 'subcontractors.home': '👷',
  'gl.treasury': '🏦', 'gl.cheques': '🧾', 'gl.transfers': '🔁', 'gl.pay': '💸', 'gl.bankrec': '⚖️', 'gl.accounts': '📚', 'gl.costCenters': '🎯', 'gl.periods': '🗓️', 'gl.opening': '🏁', 'gl.journals': '✍️', 'gl.posting': '🔄', 'gl.reconciliation': '⚖️',
};
