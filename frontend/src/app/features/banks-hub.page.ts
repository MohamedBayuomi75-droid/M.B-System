import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { SessionService } from '../core/session.service';
import { PageToolsComponent } from './client-tools';
import { GlBankrecPage } from './gl-bankrec.page';
import { GlChequesPage } from './gl-cheques.page';
import { GlTreasuryPage } from './gl-treasury.page';

type TabId = 'balances' | 'cheques' | 'bankrec';
const TABS: { id: TabId; label: string }[] = [
  { id: 'balances', label: 'الأرصدة والتحويلات الداخلية' },
  { id: 'cheques', label: 'حافظة الشيكات' },
  { id: 'bankrec', label: 'المطابقة البنكية' },
];

/** الخزائن والبنوك والشيكات في شاشة واحدة بـ 3 تبويبات (كلهم بصلاحية «الخزائن والبنوك»). الروابط القديمة للشيكات والمطابقة بتفتح تبويبها */
@Component({
  selector: 'app-banks-hub',
  imports: [RouterLink, PageToolsComponent, GlTreasuryPage, GlChequesPage, GlBankrecPage],
  styles: [`.ah-tabs { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }`],
  template: `
    <div class="page" id="banksHub">
      <div class="page-header" id="banksHeader">
        <div><a class="page-back" routerLink="/section/accounts" style="font-size:12.5px;color:var(--ink-soft);text-decoration:none;">→ المحاسبة والحسابات</a>
          <h2 class="page-title" style="margin:0;">🏦 الخزائن والبنوك والشيكات</h2><p class="page-sub" style="margin:4px 0 0;">أرصدة الخزائن والبنوك وتحويلاتها، والشيكات الواردة والصادرة، ومطابقة كشف البنك</p></div>
        <div class="page-header-actions btn-row">
          <app-page-tools [spec]="spec()" />
          @if (tab() === 'cheques' && canPay) { <a class="btn btn-outline btn-sm" id="chqAddOut" routerLink="/supplier-payments" [queryParams]="{ add: 1, method: 'شيك' }">+ شيك صادر (دفعة مورد)</a> }
          @if (tab() === 'cheques' && canCollect) { <a class="btn btn-primary btn-sm" id="chqAddIn" routerLink="/client-collections" [queryParams]="{ add: 1, method: 'شيك' }">+ شيك وارد (تحصيل عميل)</a> }
          @if (tab() === 'balances' && canAdd) { <button type="button" class="btn btn-primary btn-sm" id="btnAddTreasury" (click)="balances()?.openTreasury(null)">+ خزنة / بنك / عُهدة</button> }
        </div>
      </div>
      <div class="ah-tabs" role="tablist">
        @for (t of tabs; track t.id) { <button type="button" role="tab" class="btn btn-sm" [id]="'banksTab-' + t.id" [attr.aria-selected]="tab() === t.id" [class.btn-primary]="tab() === t.id" [class.btn-outline]="tab() !== t.id" (click)="show(t.id)">{{ t.label }}</button> }
      </div>
      @switch (tab()) {
        @case ('balances') { <app-gl-treasury /> }
        @case ('cheques') { <app-gl-cheques /> }
        @case ('bankrec') { <app-gl-bankrec /> }
      }
    </div>`,
})
export class BanksHubPage {
  private readonly session = inject(SessionService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly tabs = TABS;
  readonly tab = signal<TabId>('balances');
  readonly canAdd = this.session.can('gl.treasury', 'add');
  /** الشيك بيتسجّل مع التحصيل أو الدفعة، فالزرار بصلاحية المستند نفسه */
  readonly canCollect = this.session.can('clients.collections', 'add');
  readonly canPay = this.session.can('ledger.payments', 'add');
  readonly balances = viewChild(GlTreasuryPage);
  private readonly cheques = viewChild(GlChequesPage); private readonly rec = viewChild(GlBankrecPage);
  readonly spec = computed(() => (this.balances() ?? this.cheques() ?? this.rec())?.toolsSpec() ?? null);

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((q) => this.tab.set(TABS.find((t) => t.id === q.get('tab'))?.id ?? 'balances'));
  }
  show(id: TabId) { void this.router.navigate(['/accounting/treasury'], { queryParams: { tab: id }, replaceUrl: true }); }
}
