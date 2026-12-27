import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { SessionService } from '../core/session.service';
import { ClientGuaranteesComponent } from './client-guarantees.page';
import { PageToolsComponent, ToolsSpec } from './client-tools';
import { FixedAssetsComponent } from './fixed-assets.component';
import { ReceivedGuaranteesComponent } from './received-guarantees.component';

type TabId = 'assets' | 'issued' | 'received';
interface AddButton { id: string; label: string }
const TABS: { id: TabId; page: string; label: string; add: AddButton }[] = [
  { id: 'assets', page: 'gl.assets', label: 'سجل الأصول الثابتة والإهلاك', add: { id: 'btnNewAsset', label: '+ أصل ثابت' } },
  { id: 'issued', page: 'clients.guarantees', label: 'خطابات الضمان والتأمين الابتدائي (الصادرة منا)', add: { id: 'btnNewGar', label: '+ خطاب ضمان' } },
  { id: 'received', page: 'clients.guarantees', label: 'خطابات الضمان الواردة (لصالحنا)', add: { id: 'btnNewRg', label: '+ خطاب وارد' } },
];

/** الشاشة السادسة في لوحة المحاسبة: 3 تبويبات، وكل تبويب بيظهر بصلاحية صفحته. /client-guarantees بيفتح نفس الشاشة على الخطابات الصادرة */
@Component({
  selector: 'app-assets-hub',
  imports: [RouterLink, PageToolsComponent, FixedAssetsComponent, ClientGuaranteesComponent, ReceivedGuaranteesComponent],
  styles: [`.ah-tabs { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }`],
  template: `
    <div class="page" id="assetsHub">
      <div class="page-header" id="assetsHeader">
        <div><a class="page-back" routerLink="/section/accounts" style="font-size:12.5px;color:var(--ink-soft);text-decoration:none;">→ المحاسبة والحسابات</a>
          <h2 class="page-title" style="margin:0;">🛡️ الأصول الثابتة وخطابات الضمان</h2><p class="page-sub" style="margin:4px 0 0;">الأصول وإهلاكها الشهري، وخطابات الضمان الصادرة والواردة</p></div>
        <div class="page-header-actions btn-row">
          @if (add(); as b) { <app-page-tools [spec]="spec()" /><button type="button" class="btn btn-primary btn-sm" [id]="b.id" [disabled]="!view()?.canAdd()" (click)="view()?.openNew()">{{ b.label }}</button> }
        </div>
      </div>
      <div class="ah-tabs" role="tablist">
        @for (t of tabs; track t.id) { <button type="button" role="tab" class="btn btn-sm" [id]="'assetsTab-' + t.id" [attr.aria-selected]="tab() === t.id" [class.btn-primary]="tab() === t.id" [class.btn-outline]="tab() !== t.id" (click)="show(t.id)">{{ t.label }}</button> }
      </div>
      @switch (tab()) {
        @case ('assets') { <app-fixed-assets /> }
        @case ('issued') { <app-client-guarantees /> }
        @case ('received') { <app-received-guarantees /> }
      }
    </div>`,
})
export class AssetsHubPage {
  private readonly session = inject(SessionService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly tabs = TABS.filter((t) => this.session.can(t.page, 'view'));
  private readonly picked = signal<string>(this.route.snapshot.queryParamMap.get('tab') || this.route.snapshot.data['tab'] || 'assets');
  readonly tab = computed(() => (this.tabs.find((t) => t.id === this.picked()) ?? this.tabs[0])?.id);
  /** زرار الإضافة والتصدير في الهيدر بيشتغلوا على التبويب المفتوح */
  private readonly assets = viewChild(FixedAssetsComponent); private readonly issued = viewChild(ClientGuaranteesComponent); private readonly received = viewChild(ReceivedGuaranteesComponent);
  readonly view = computed(() => this.assets() ?? this.issued() ?? this.received());
  readonly add = computed(() => this.tabs.find((t) => t.id === this.tab())?.add);
  readonly spec = computed<ToolsSpec | null>(() => this.view()?.toolsSpec() ?? null);
  show(id: TabId) { this.picked.set(id); void this.router.navigate(['/accounting/assets'], { queryParams: { tab: id }, replaceUrl: true }); }
}
