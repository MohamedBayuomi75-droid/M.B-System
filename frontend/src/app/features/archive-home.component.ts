import { HttpClient } from '@angular/common/http';
import { Component, computed, effect, inject, OnInit, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ARCHIVE_SECTIONS, REGISTER_SECTIONS } from '../core/archive-sections';
import { fmtDate } from '../core/legacy-format';
import { NavService } from '../core/nav.service';
import { SessionService } from '../core/session.service';
import { ArchiveOverview, daysText, DocPage, DOCS_API, ExpirySummary, Folder } from './archive.shared';
import { SECTION_LOOK } from './board-look';
import { Board, BoardsComponent } from './boards.component';
import { DocumentListComponent } from './document-list.component';
import { MbOption, MbSelectComponent } from './mb-select.component';

const FIELDS = ['q', 'section', 'projectId', 'docType', 'from', 'to'] as const;
type Filters = Record<(typeof FIELDS)[number], string>;
/** تبويب الصلاحية: القسم والمدة */
type ExpiryFilters = Record<'state' | 'dept', string>;
const EMPTY: Filters = { q: '', section: '', projectId: '', docType: '', from: '', to: '' };
/** سلال الأرشيف اللي مش جوه السجل المركزي: عددها بيتجمع على كارت السلة */
const BINS = [{ page: 'warehouses.archive', api: '/api/v1/archive-hub/warehouses' }, { page: 'accounts.archive', api: '/api/v1/archive-hub/accounts' }, { page: 'archive', api: '/api/v1/hr-archive' }] as const;

/**
 * لوحة الأرشيف: بحث مركزي واحد في كل المستندات (الفلاتر في الرابط، فالرجوع بيرجّع نفس النتيجة)، وتحته كروت الأقسام بعدد المستندات
 * اللي المستخدم يقدر يفتحها فعلاً. أول ما يتكتب فلتر الكروت بتتبدّل بالنتائج.
 */
@Component({
  selector: 'app-archive-home',
  imports: [FormsModule, BoardsComponent, DocumentListComponent, MbSelectComponent],
  styles: ':host { display: block; }',
  template: `
    <app-boards [icon]="look[0]" heading="الأرشيف" [sub]="look[1]" [boards]="view() === 'expiry' || active() ? null : cards()">
      @if (expiry(); as s) {
        <div class="board-grid tk-secs" id="arcViews" role="tablist" aria-label="الأرشيف">
          <button type="button" role="tab" class="board-card" data-view="sections" [class.on]="view() === 'sections'" [attr.aria-selected]="view() === 'sections'" (click)="show('sections')"><span class="board-card-title">أقسام الأرشيف</span></button>
          <button type="button" role="tab" class="board-card" data-view="expiry" [class.on]="view() === 'expiry'" [attr.aria-selected]="view() === 'expiry'" (click)="show('expiry')"><span class="board-card-title">المستندات القريبة من الانتهاء والمنتهية</span><span class="board-card-meta">{{ s.expired + s.later }}</span></button>
        </div>
      }
      @if (view() === 'expiry') {
        <div class="arc" id="arcExpiry">
          <div class="arc-stats">
            @for (c of expiryCards(); track c.id) {
              <button type="button" class="arc-stat" [attr.data-state]="c.id" [attr.aria-pressed]="x.state === c.id" (click)="x.state = x.state === c.id ? '' : c.id; applyExpiry()"><b>{{ c.count }}</b><span>{{ c.label }}</span></button>
            }
          </div>
          <div class="arc-search">
            <label class="arc-f arc-grow"><span>بحث</span><input type="search" class="input" id="arcExpQ" placeholder="رقم المستند أو اسمه أو صاحبه" [(ngModel)]="f.q" (ngModelChange)="soon()" /></label>
            <label class="arc-f"><span>القسم</span><mb-select inputId="arcExpDept" ariaLabel="القسم" [options]="expiryDepts()" [(ngModel)]="x.dept" (ngModelChange)="applyExpiry()" /></label>
            <label class="arc-f"><span>المدة</span><mb-select inputId="arcExpState" ariaLabel="المدة" [options]="states()" [(ngModel)]="x.state" (ngModelChange)="applyExpiry()" /></label>
          </div>
          <p class="arc-count">«خلال {{ days(s().laterDays) }}» بتشمل اللي هينتهي خلال {{ days(s().soonDays) }}. لما المستند يتجدد: ارفع إصدار أحدث، وبعدها غيّر تاريخ الانتهاء من «تعديل البيانات».</p>
          <app-doc-list [query]="expiryQuery()" empty="مفيش مستندات منتهية أو قريبة من الانتهاء" (changed)="count()" />
        </div>
      } @else {
      <div class="arc arc-search" id="arcSearchBar">
        <label class="arc-f arc-grow"><span>بحث</span><input type="search" class="input" id="arcQ" placeholder="رقم المستند أو اسمه أو صاحبه" [(ngModel)]="f.q" (ngModelChange)="soon()" /></label>
        <label class="arc-f"><span>القسم</span><mb-select inputId="arcSection" ariaLabel="القسم" [options]="sections()" [(ngModel)]="f.section" (ngModelChange)="apply()" /></label>
        @if (projects().length) { <label class="arc-f"><span>المشروع</span><mb-select inputId="arcProject" ariaLabel="المشروع" [options]="projects()" [(ngModel)]="f.projectId" (ngModelChange)="apply()" /></label> }
        <label class="arc-f"><span>النوع</span><mb-select inputId="arcType" ariaLabel="النوع" [options]="types()" [(ngModel)]="f.docType" (ngModelChange)="apply()" /></label>
        <label class="arc-f arc-date"><span>من</span><input type="date" class="input gx-date" id="arcFrom" [attr.data-text]="text(f.from)" [(ngModel)]="f.from" (change)="apply()" /></label>
        <label class="arc-f arc-date"><span>إلى</span><input type="date" class="input gx-date" id="arcTo" [attr.data-text]="text(f.to)" [(ngModel)]="f.to" (change)="apply()" /></label>
        @if (active()) { <button type="button" class="btn btn-outline" id="arcClear" (click)="clear()">مسح البحث</button> }
      </div>
      @if (active(); as a) { <div class="arc" id="arcResults"><app-doc-list [query]="a" empty="مفيش مستندات مطابقة للبحث" (loaded)="onLoaded($event)" (changed)="count()" /></div> }
      }
    </app-boards>`,
})
export class ArchiveHomeComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly nav = inject(NavService);
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.queryParamMap, { requireSync: true });
  readonly look = SECTION_LOOK['archive'];
  readonly overview = signal<ArchiveOverview | null>(null);
  readonly expiry = signal<ExpirySummary | null>(null);
  readonly projects = signal<MbOption[]>([]);
  private readonly docTypes = signal<string[]>([]);
  private readonly bins = BINS.filter((b) => this.session.can(b.page, 'view'));
  private readonly binned = signal<number | null>(null);
  private timer: ReturnType<typeof setTimeout> | undefined;
  f: Filters = { ...EMPTY };
  x: ExpiryFilters = { state: '', dept: '' };
  readonly view = computed<'sections' | 'expiry'>(() => (this.params().get('view') === 'expiry' ? 'expiry' : 'sections'));
  readonly days = daysText;
  readonly s = computed(() => this.expiry() ?? { soonDays: 0, laterDays: 0 });
  readonly states = computed<MbOption[]>(() => [{ value: '', label: 'كل المدد' }, { value: 'expired', label: 'منتهية الصلاحية' }, { value: 'soon', label: `تنتهي خلال ${daysText(this.s().soonDays)}` }, { value: 'later', label: `تنتهي خلال ${daysText(this.s().laterDays)}` }]);
  readonly expiryQuery = computed<Record<string, string>>(() => {
    const p = this.params(), out: Record<string, string> = { expiry: p.get('state') || 'all' };
    if (p.get('dept')) out['section'] = p.get('dept')!;
    if (p.get('q')?.trim()) out['q'] = p.get('q')!.trim();
    return out;
  });
  /** أرقام القسم المختار، أو كل الأقسام */
  readonly expiryCards = computed(() => {
    const s = this.expiry(), dept = this.params().get('dept'), n = dept ? s?.sections.find((v) => v.id === dept) : s;
    return [{ id: 'expired', label: 'منتهية الصلاحية', count: n?.expired ?? 0 }, { id: 'soon', label: `تنتهي خلال ${daysText(this.s().soonDays)}`, count: n?.soon ?? 0 }, { id: 'later', label: `تنتهي خلال ${daysText(this.s().laterDays)}`, count: n?.later ?? 0 }];
  });
  readonly expiryDepts = computed<MbOption[]>(() => [{ value: '', label: 'كل الأقسام' }, ...REGISTER_SECTIONS.flatMap((r) => (this.expiry()?.sections ?? []).filter((v) => v.id === r.id).map((v) => ({ value: v.id, label: r.label, count: v.expired + v.later })))]);

  constructor() {
    // الرابط هو المصدر (التنبيه أو الرجوع بيغيّره والصفحة مفتوحة)؛ وطول ما المستخدم بيكتب ماحدش يكتب فوقه
    effect(() => {
      const p = this.params();
      if (this.timer) return;
      for (const k of FIELDS) if (this.f[k].trim() !== (p.get(k) ?? '')) this.f[k] = p.get(k) ?? '';
      this.x = { state: p.get('state') ?? '', dept: p.get('dept') ?? '' };
    });
  }

  /** الفلاتر المكتوبة في الرابط؛ null = مفيش بحث (الكروت) */
  readonly active = computed<Record<string, string> | null>(() => {
    const p = this.params(), out: Record<string, string> = {};
    for (const k of FIELDS) { const v = p.get(k)?.trim(); if (v) out[k] = v; }
    return Object.keys(out).length ? out : null;
  });
  readonly sections = computed<MbOption[]>(() => { const on = new Map((this.overview()?.sections ?? []).map((s) => [s.id, s.docs])); return [{ value: '', label: 'كل الأقسام' }, ...REGISTER_SECTIONS.filter((s) => on.has(s.id)).map((s) => ({ value: s.id, label: s.label, count: on.get(s.id) }))]; });
  readonly types = computed<MbOption[]>(() => { const cur = this.active()?.['docType']; return [{ value: '', label: 'كل الأنواع' }, ...[...new Set([...this.docTypes(), ...(cur ? [cur] : [])])].map((t) => ({ value: t, label: t }))]; });

  readonly cards = computed<Board[]>(() => {
    const s = this.nav.sections().find((x) => x.id === 'archive'); if (!s) return [];
    const pages = this.nav.pagesOf(s), o = this.overview(), docs = new Map((o?.sections ?? []).map((x) => [x.id, x.docs]));
    const cards = pages.map((p): Board => {
      const own = ARCHIVE_SECTIONS.find((x) => x.key === p.key)!;
      return { key: p.key, label: p.label, path: p.path!, icon: own.icon, sub: own.sub, unit: 'مستند', count: docs.get(own.id) };
    });
    const mine = !!this.session.me()?.permissions.deleteData;
    if (mine || this.bins.length) cards.push({ key: 'archive.trash', label: 'سلة الأرشيف', path: '/archive/trash', icon: '🗑️', sub: 'استرجاع المستندات والمجلدات وملفات الأفراد', unit: 'عنصر', count: o && this.binned() !== null ? o.trash + this.binned()! : undefined });
    return cards;
  });

  ngOnInit() {
    void this.count();
    if (this.session.can('projects', 'view')) void this.soft<{ items: Folder[] }>(`${DOCS_API}/folders?kind=project`).then((r) => { if (r?.items.length) this.projects.set([{ value: '', label: 'كل المشاريع' }, ...r.items.map((x) => ({ value: x.key.slice('project:'.length), label: x.name, count: x.docs }))]); });
  }
  /** الأعداد إضافة للعرض: لو الطلب فشل الكروت بتظهر من غير أرقام */
  private async soft<T>(url: string): Promise<T | null> { try { return await firstValueFrom(this.http.get<T>(url)); } catch { return null; } }
  async count() {
    const [o, x] = await Promise.all([this.soft<ArchiveOverview>(`${DOCS_API}/overview`), this.soft<ExpirySummary>(`${DOCS_API}/expiry`)]);
    if (o) this.overview.set(o); if (x) this.expiry.set(x);
    const n = await Promise.all(this.bins.map((b) => this.soft<{ trash: number }>(b.api)));
    if (n.every(Boolean)) this.binned.set(n.reduce((a, r) => a + r!.trash, 0));
  }
  onLoaded(d: DocPage) { this.docTypes.set(d.docTypes); }
  text(v: string) { return fmtDate(v) || 'يوم/شهر/سنة'; }
  soon() { this.stop(); this.timer = setTimeout(() => (this.view() === 'expiry' ? this.applyExpiry() : this.apply()), 350); }
  private stop() { clearTimeout(this.timer); this.timer = undefined; }
  show(view: 'sections' | 'expiry') { this.stop(); void this.router.navigate([], { relativeTo: this.route, queryParams: view === 'expiry' ? { view } : {} }); }
  applyExpiry() {
    this.stop();
    void this.router.navigate([], { relativeTo: this.route, queryParams: { view: 'expiry', q: this.f.q.trim() || null, state: this.x.state || null, dept: this.x.dept || null }, replaceUrl: true });
  }
  apply() {
    this.stop();
    const queryParams = Object.fromEntries(FIELDS.map((k) => [k, this.f[k].trim() || null]));
    void this.router.navigate([], { relativeTo: this.route, queryParams, replaceUrl: !!this.active() });
  }
  clear() { this.f = { ...EMPTY }; this.docTypes.set([]); this.apply(); }
}
