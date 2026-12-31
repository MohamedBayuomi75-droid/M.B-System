import { Component, HostListener, computed, inject, signal, effect } from '@angular/core';
import { focusRow } from '../core/doc-links';
import { LegacyToast } from './legacy-toast';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { BrandService } from '../core/brand.service';
import { identityLine, identitySignatures } from '../core/company-identity';
import { downloadShortcutInstaller } from '../core/desktop-shortcut';
import { LegacyNavSection } from '../core/legacy-nav';
import { NavService } from '../core/nav.service';
import { SessionService } from '../core/session.service';
import { UiEnhancer } from '../core/ui-enhancer.service';
import { AskHostComponent } from './ask-host.component';
import { GlobalSearchComponent } from './global-search.component';
import { NotificationsBellComponent } from './notifications-bell.component';

const ROLE_LABEL: Record<string, string> = { admin: 'مدير', hr: 'موارد بشرية', payroll: 'رواتب' };

/**
 * الهيكل بنفس شكل الواجهة القديمة (DEC-0093 أ — renderer/core/app.js render() وmodules.js renderNav()):
 * الترويسة (اللوجو والاسم والمستخدم وأدوات العرض)، وصف الأقسام، والكلاسات نفسها من legacy-skin.css.
 * - القسم اللي فيه أكتر من صفحة بيفتح لوحاته (section-boards.page)، زي برنامج الديسكتوب — مفيش صف تاني بأسماء الصفحات.
 * - الشاشات المطابقة (route data: skin = 'legacy') بتلبس كلاسات الواجهة القديمة (.lx)، وباقي صفحات Angular زي ما هي.
 */
@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, NotificationsBellComponent, GlobalSearchComponent, AskHostComponent],
  template: `
    <div class="lx-root" [class]="'lx-root ' + bodyClass()" [class.density-compact]="density() === 0" [class.density-wide]="density() === 2">
      <div class="lx"><div class="app shell-head">
        <div class="top">
          <div class="brand">
            <img class="mark-logo" [src]="brand.logoUrl()" alt="" style="width:52px;height:52px" />
            <div><h1>{{ brand.company() || 'M.B System' }}</h1><p>{{ brand.company() ? 'M.B System' : 'نظام إدارة شركات المقاولات' }}</p></div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <app-global-search />
            <app-notifications-bell />
            <div class="user-menu" (click)="$event.stopPropagation()">
              <button type="button" class="offline-badge um-pill" id="whoami" [attr.aria-expanded]="menuOpen()" (click)="menuOpen.set(!menuOpen())">👤 {{ me()?.name }} — {{ roleLabel() }} <span class="um-caret">▾</span></button>
              @if (menuOpen()) {
                <div class="um-panel" role="menu">
                  <div class="um-density" title="كثافة العرض">
                    <button type="button" class="vc-btn" [class.active]="density() === 0" (click)="setDensity(0)">مضغوط</button>
                    <button type="button" class="vc-btn" [class.active]="density() === 1" (click)="setDensity(1)">عادي</button>
                    <button type="button" class="vc-btn" [class.active]="density() === 2" (click)="setDensity(2)">واسع</button>
                  </div>
                  <button type="button" class="btn btn-outline btn-sm um-money" id="compactMoneyBtn" [class.active]="ui.compactMoney()" [attr.aria-pressed]="ui.compactMoney()" title="عرض المبالغ في كروت الأرقام: كاملة (6 خانات) أو مختصرة (خانتين)" (click)="ui.setCompact(!ui.compactMoney())">مبالغ مختصرة</button>
                  <button type="button" class="btn btn-outline btn-sm" id="installIconBtn" (click)="installIcon(); menuOpen.set(false)" title="ينزّل ملف صغير؛ شغّله مرة واحدة علشان يظهر اختصار M.B System بلوجو الشركة على سطح المكتب">⬇ أيقونة سطح المكتب</button>
                  <button type="button" class="btn btn-outline btn-sm" id="logoutBtn" (click)="logout()">خروج</button>
                </div>
              }
            </div>
          </div>
        </div>
        <div id="nav">
          <nav class="nav nav-sections">
            @for (s of sections(); track s.id) {
              @let l = sectionLink(s);
              @if (l.path) { <a class="nav-btn" [class.active]="s.id === current()?.id" [routerLink]="l.path" [attr.data-page]="l.key" [attr.data-section]="s.id">@if (s.id === 'general') {<svg class="nav-screen" width="22" height="22" viewBox="0 0 48 48" aria-hidden="true" style="vertical-align:-5px;margin-inline-end:6px"><rect x="2" y="5" width="44" height="33" rx="6" fill="#fff" stroke="#D97757" stroke-width="2.5"/><path d="M2 12a7 7 0 0 1 7-7h30a7 7 0 0 1 7 7v2H2Z" fill="#D97757"/><rect x="7" y="18" width="15" height="7" rx="2" fill="#f5c4b3"/><rect x="7" y="28" width="15" height="6" rx="2" fill="#eda100"/><circle cx="34" cy="26" r="7" fill="none" stroke="#f1ebe2" stroke-width="5"/><path d="M34 19a7 7 0 1 1-6.6 9.3" fill="none" stroke="#1baf7a" stroke-width="5"/><path d="M16 44h16" stroke="#D97757" stroke-width="3" stroke-linecap="round"/></svg>مركز المتابعة} @else {{{ s.label }}}</a> }
            }
          </nav>
        </div>
      </div></div>
      <div [class.lx]="skin()"><div class="app shell-body" [style.zoom]="zoom()">
        @if (brand.company()) {
          <div class="print-brand" aria-hidden="true"><img [src]="brand.logoUrl()" alt="" /><div><b>{{ brand.company() }}</b><span dir="ltr">{{ brand.print().companyNameEn || 'M.B System' }}</span></div>
            @if (coLine().length) { <div class="print-co">@for (x of coLine(); track x.label) { <span>{{ x.label }}: <bdi [attr.dir]="x.ltr ? 'ltr' : null">{{ x.value }}</bdi></span> }</div> }</div>
        }
        <router-outlet />
        @if (brand.company() && (coSigs().length || brand.print().companyPrintFooter)) {
          <div class="print-foot" aria-hidden="true">
            @if (coSigs().length) { <div class="print-sigs">@for (s of coSigs(); track s.title) { <div>{{ s.title }}<b>{{ s.name }}</b></div> }</div> }
            @if (brand.print().companyPrintFooter; as f) { <p>{{ f }}</p> }
          </div>
        }
        <app-ask-host />
      </div></div>
    </div>`,
  styles: [`
    .print-brand, .print-foot { display: none; }
    @media print {
      .print-brand { display: flex; align-items: center; gap: 10px; margin: 0 0 8px; padding-bottom: 6px; border-bottom: 2px solid #999; }
      .print-brand img { width: 44px; height: 44px; object-fit: contain; }
      .print-brand b { display: block; font-size: 17px; }
      .print-brand span { display: block; font-size: 11px; color: #555; }
      .print-co { margin-inline-start: auto; max-width: 55%; }
      .print-foot { display: block; break-inside: avoid; }
      .print-sigs { display: flex; gap: 24px; margin-top: 32px; }
      .print-sigs > div { flex: 1; text-align: center; font-size: 13px; padding-bottom: 34px; border-bottom: 1px solid #000; margin: 0 8%; }
      .print-sigs b { display: block; margin-top: 4px; }
      .print-foot p { margin: 18px 0 0; padding-top: 6px; border-top: 1px solid #999; text-align: center; font-size: 11px; color: #444; white-space: pre-line; }
    }
    .shell-head { padding-bottom: 0; }
    .shell-body { padding-top: 6px; }
    :host ::ng-deep .lx-root { min-height: 100vh; }
  `],
})
export class ShellComponent {
  readonly brand = inject(BrandService);
  readonly coLine = computed(() => identityLine(this.brand.print()));
  readonly coSigs = computed(() => identitySignatures(this.brand.print()));
  installIcon() { downloadShortcutInstaller(); }
  readonly menuOpen = signal(false);
  @HostListener('document:click') closeMenu() { if (this.menuOpen()) this.menuOpen.set(false); }
  constructor() {
    this.ui.start(); void this.brand.refresh();
    // «المستند الأصلي» من القيد: ?focus=<id> بيعلّم على صف المستند في صفحته
    effect(() => { this.leaf(); const id = this.route.snapshot.queryParamMap.get('focus'); if (id) void this.focus(id); });
  }
  private async focus(id: string) {
    const url = this.router.url;
    if (!(await focusRow(id, () => this.router.url === url))) new LegacyToast().show('المستند مش ظاهر في أول القايمة. دوّر عليه بالبحث أو التاريخ', 5000);
  }
  private readonly session = inject(SessionService);
  readonly ui = inject(UiEnhancer);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly me = this.session.me;
  private readonly nav = inject(NavService);
  readonly roleLabel = computed(() => ROLE_LABEL[this.me()?.role ?? ''] ?? 'مستخدم');

  // الصفحة الحالية (route data: page / skin) — بتتحدّث مع كل تنقّل
  private readonly leaf = toSignal(this.router.events.pipe(filter((e) => e instanceof NavigationEnd), map(() => this.deepest())), { initialValue: this.deepest() });
  readonly url = computed(() => this.leaf().url);
  readonly skin = computed(() => this.leaf().skin === 'legacy');
  /** كلاس الـ body اللي الواجهة القديمة بتحطه للقسم (مثلًا module-ledger لصفحات دفتر الموردين — app.js:231) */
  readonly bodyClass = computed(() => this.leaf().bodyClass ?? '');

  private deepest() {
    let r = this.route.snapshot; while (r.firstChild) r = r.firstChild;
    return { url: '/' + r.pathFromRoot.flatMap((x) => x.url.map((u) => u.path)).filter(Boolean).join('/'), page: r.data['page'] as string | undefined, skin: r.data['skin'] as string | undefined, bodyClass: r.data['bodyClass'] as string | undefined };
  }
  readonly sections = this.nav.sections;
  /** القسم الحالي: لوحات القسم نفسه، أو القسم اللي فيه الصفحة المفتوحة */
  readonly current = computed(() => {
    const url = this.url(); const page = this.leaf().page;
    if (url.startsWith('/section/')) return this.sections().find((s) => url === '/section/' + s.id);
    if (url.startsWith('/archive/')) return this.sections().find((s) => s.id === 'archive');
    if (page === 'hrHome' || page === 'personDetail') return this.sections().find((s) => s.id === 'hr');
    const has = (f: (p: { key: string; path?: string }) => boolean) => this.sections().find((s) => this.nav.pagesOf(s).some(f));
    return has((p) => !!p.path && p.path === url) ?? has((p) => !!page && p.key === page) ?? has((p) => !!page && p.key === this.nav.hubKeyOf(page));
  });
  sectionLink(s: LegacyNavSection) { return this.nav.sectionLink(s); }

  // أدوات العرض: نفس مفاتيح التخزين بتاعة الواجهة القديمة (uiDensity / uiZoom)، فالإعداد واحد في الواجهتين
  readonly density = signal(this.readNum('uiDensity', 1, (n) => n === 0 || n === 1 || n === 2));
  readonly zoom = signal(this.readNum('uiZoom', 1, (n) => n >= 0.5 && n <= 1.4));
  readonly zoomPct = computed(() => Math.round(this.zoom() * 100));
  setDensity(n: number) { this.density.set(n); this.store('uiDensity', n); }
  setZoom(z: number) { const v = Math.min(1.4, Math.max(0.5, Math.round(z * 10) / 10)); this.zoom.set(v); this.store('uiZoom', v); }
  private readNum(k: string, d: number, okFn: (n: number) => boolean) { try { const n = parseFloat(localStorage.getItem(k) ?? ''); return Number.isFinite(n) && okFn(n) ? n : d; } catch { return d; } }
  private store(k: string, v: number) { try { localStorage.setItem(k, String(v)); } catch { /* تخزين المتصفح مقفول: الإعداد للجلسة دي بس */ } }

  async logout() { await this.session.logout(); await this.router.navigateByUrl('/login'); }
}
