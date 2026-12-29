import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { PAYABLE_PAGES, PAYMENTS_LOG_PAGES, RECEIVABLE_PAGES } from '../core/page-routes';
import { SessionService } from '../core/session.service';
import { PageToolsComponent } from './client-tools';
import { OpenItemsComponent } from './open-items.page';
import { PAY_TARGETS, PayChooserComponent } from './pay-chooser.component';
import { PaymentsLogComponent } from './payments-log.component';

type TabId = 'payable' | 'receivable' | 'log';
const TABS: { id: TabId; btn: string; label: string; pages: readonly string[] }[] = [
  { id: 'payable', btn: 'oiOut', label: 'علينا', pages: PAYABLE_PAGES },
  { id: 'receivable', btn: 'oiIn', label: 'لنا', pages: RECEIVABLE_PAGES },
  { id: 'log', btn: 'oiLog', label: 'سجل المدفوعات والمقبوضات', pages: PAYMENTS_LOG_PAGES },
];

/** الذمم والمدفوعات: علينا ولنا بالأعمار والسداد/التحصيل، وسجل كل المدفوعات والمقبوضات. كل تبويب بيظهر بصلاحيته */
@Component({
  selector: 'app-parties-hub',
  imports: [RouterLink, PageToolsComponent, OpenItemsComponent, PaymentsLogComponent, PayChooserComponent],
  styles: [`.ah-tabs { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }`],
  template: `
    <div class="page" id="partiesHub">
      <div class="page-header" id="partiesHeader">
        <div><a class="page-back" routerLink="/section/accounts" style="font-size:12.5px;color:var(--ink-soft);text-decoration:none;">→ المحاسبة والحسابات</a>
          <h2 class="page-title" style="margin:0;">⚖️ الذمم والمدفوعات (لنا وعلينا)</h2><p class="page-sub" style="margin:4px 0 0;">اللي علينا واللي لنا بأعماره، وكل فلوس دخلت أو خرجت في سجل واحد</p></div>
        <div class="page-header-actions btn-row">
          <app-page-tools [spec]="spec()" [all]="log()?.allRows ?? null" />
          @if (canCollect) { <a class="btn btn-outline btn-sm" id="btnNewReceipt" routerLink="/client-collections" [queryParams]="{ add: 1 }">+ سند قبض / تحصيل</a> }
          @if (canPay) { <button type="button" class="btn btn-primary btn-sm" id="btnNewPay" (click)="paying.set(true)">+ سند صرف</button> }
        </div>
      </div>
      <div class="ah-tabs" role="tablist">
        @for (t of tabs; track t.id) { <button type="button" role="tab" class="btn btn-sm" [id]="t.btn" [attr.aria-selected]="tab() === t.id" [class.btn-primary]="tab() === t.id" [class.btn-outline]="tab() !== t.id" (click)="show(t.id)">{{ t.label }}</button> }
      </div>
      @switch (tab()) {
        @case ('log') { <app-payments-log [startMethod]="method()" /> }
        @case (undefined) {}
        @default { <app-open-items [side]="tab() === 'receivable' ? 'receivable' : 'payable'" /> }
      }
      @if (paying()) { <app-pay-chooser [startMethod]="method()" (closed)="closePay()" /> }
    </div>`,
})
export class PartiesHubPage {
  private readonly session = inject(SessionService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly tabs = TABS.filter((t) => t.pages.some((p) => this.session.can(p)));
  private readonly picked = signal('');
  readonly tab = computed(() => (this.tabs.find((t) => t.id === this.picked()) ?? this.tabs[0])?.id);
  readonly method = signal('');
  readonly paying = signal(false);
  readonly canPay = PAY_TARGETS.some((t) => this.session.can(t.page, 'add'));
  readonly canCollect = this.session.can('clients.collections', 'add');
  readonly log = viewChild(PaymentsLogComponent);
  private readonly items = viewChild(OpenItemsComponent);
  readonly spec = computed(() => (this.log() ?? this.items())?.toolsSpec() ?? null);

  constructor() {
    // الرابط هو اللي بيحدد التبويب، حتى لو الشاشة مفتوحة أصلًا (الروابط القديمة بتتحوّل لهنا)
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((q) => {
      this.picked.set(q.get('tab') ?? '');
      this.method.set(q.get('method') ?? '');
      if (q.get('pay') && this.canPay) this.paying.set(true);
    });
  }
  show(id: TabId) { void this.router.navigate(['/receivables'], { queryParams: { tab: id }, replaceUrl: true }); }
  /** نافذة السند ماتتفتحش تاني لوحدها مع تحديث الصفحة */
  closePay() { this.paying.set(false); if (this.route.snapshot.queryParamMap.has('pay')) void this.router.navigate(['/receivables'], { queryParams: { tab: this.tab() }, replaceUrl: true }); }
}
