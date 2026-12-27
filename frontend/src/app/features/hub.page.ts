import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { map } from 'rxjs';
import { HUBS } from '../core/hubs';
import { PAGE_ROUTES } from '../core/page-routes';
import { SessionService } from '../core/session.service';
import { BOARD_LOOK } from './board-look';
import { Board, BoardsComponent } from './boards.component';

/** صفحة رئيسية (الإيرادات / المدفوعات / الدفتر العام): لوحات الصفحات اللي تخصها، اللي ليك صلاحية عرضها بس (والسيرفر بيفرضها). */
@Component({
  selector: 'app-hub',
  imports: [BoardsComponent],
  template: `
    <div class="page hr-home" id="hubPage">
      @if (hub(); as h) { <app-boards [icon]="h.icon" [heading]="h.label" [sub]="h.sub" [back]="back" [boards]="cards()" /> }
      @else { <p>الصفحة غير موجودة.</p> }
    </div>`,
})
export class HubPage {
  private readonly route = inject(ActivatedRoute);
  private readonly session = inject(SessionService);
  private readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id'))));
  readonly back = { path: '/section/accounts', label: 'المحاسبة والحسابات' };
  readonly hub = computed(() => HUBS.find((h) => h.id === this.id()));
  readonly cards = computed(() => (this.hub()?.children ?? []).flatMap((c): Board[] => {
    const r = PAGE_ROUTES.find((p) => p.key === c.key);
    if (!r?.path || !this.session.can(r.permission ?? c.key, 'view')) return [];
    if (c.hidden) return [];
    const [icon, sub] = BOARD_LOOK[c.key] ?? ['📄', ''];
    return [{ key: c.key, label: c.label ?? r.label, path: r.path, icon, sub }];
  }));
}
