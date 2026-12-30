import { HttpClient } from '@angular/common/http';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ARCHIVE_SECTIONS, FOLDER_KIND, FolderKind } from '../core/archive-sections';
import { fmtDate } from '../core/legacy-format';
import { searchKey } from '../core/search-key';
import { errorMessage, SessionService } from '../core/session.service';
import { ArchiveFolderFormComponent, FolderDraft } from './archive-folder-form.component';
import { DOCS_API, Folder, FolderList } from './archive.shared';
import { DocumentListComponent } from './document-list.component';
import { LegacyToast } from './legacy-toast';
import { ListSheet, ListToolsComponent } from './list-tools.component';
import { MbOption, MbSelectComponent } from './mb-select.component';

const SHOW = 60, NO_GROUP = '-';
/** صفحة قسم في الأرشيف: تبويب لكل نوع مجلدات (مورد/مخزن، موظف/عامل…) وتبويب بكل مستندات القسم. المجلدات من بيانات النظام نفسها، ومعاها اللي المستخدم بينشئها */
@Component({
  selector: 'app-archive-section',
  imports: [ArchiveFolderFormComponent, FormsModule, ListToolsComponent, RouterLink, MbSelectComponent, DocumentListComponent],
  template: `
    <div class="page arc" id="arcSectionPage">
      <div class="page-header">
        <div><a class="page-back" routerLink="/section/archive">→ الأرشيف</a><h2 class="page-title">{{ sec.icon }} {{ sec.label }}</h2><p class="page-sub">{{ sec.sub }}</p></div>
        <div class="page-header-actions btn-row">@if (create(); as c) { <button type="button" class="btn btn-primary btn-sm" id="btnFolderAdd" (click)="adding.set({ hub: c.hub, board: c.board, name: '', code: '' })">+ مجلد جديد</button> }</div>
      </div>
      <div class="board-grid tk-tabs" id="arcTabs" role="tablist" [attr.aria-label]="sec.label">
        @for (k of kinds; track k) { <button type="button" role="tab" class="board-card" [attr.data-tab]="k" [class.on]="tab() === k" [attr.aria-selected]="tab() === k" (click)="go(k)"><span class="board-card-title">{{ kindOf[k].label }}</span></button> }
        <button type="button" role="tab" class="board-card" data-tab="docs" [class.on]="tab() === 'docs'" [attr.aria-selected]="tab() === 'docs'" (click)="go('docs')"><span class="board-card-title">كل المستندات</span></button>
      </div>
      @if (tab() !== 'docs' && groups().length) {
        <div class="board-grid tk-secs" id="arcGroups" role="tablist" aria-label="الأقسام">
          @for (g of groups(); track g.id) { <button type="button" role="tab" class="board-card" [attr.data-group]="g.id" [class.on]="group() === g.id" [attr.aria-selected]="group() === g.id" (click)="pick(g.id)"><span class="board-card-title">{{ g.label }}</span><span class="board-card-meta">{{ g.count }}</span></button> }
        </div>
      }
      <div class="arc-search">
        <label class="arc-f arc-grow"><span>بحث</span><input type="search" class="input" id="arcFolderQ" [placeholder]="tab() === 'docs' ? 'رقم المستند أو اسمه أو صاحبه' : 'اسم المجلد أو الكود'" [ngModel]="q()" (ngModelChange)="type($event)" /></label>
        @if (tab() !== 'docs' && sec.id !== 'company') { <label class="arc-f"><span>المحتوى</span><mb-select inputId="arcContent" ariaLabel="المحتوى" [options]="contents" [ngModel]="content()" (ngModelChange)="content.set($event); limit.set(${SHOW})" /></label> }
      </div>
      @if (error()) { <div class="alert alert-danger" id="arcError">{{ error() }}</div> }
      @if (tab() === 'docs') { <app-doc-list [query]="docQuery()" empty="مفيش مستندات في القسم ده" [title]="sec.label" /> }
      @else if (folders()) {
        <div class="arc-bar"><p class="arc-count" id="arcFolderCount">{{ shown().length }} مجلد</p>@if (shown().length) { <app-list-tools [title]="sec.label + ' - ' + tabLabel()" [sheet]="sheet" /> }</div>
        <div class="arc-grid" id="arcFolders">
          @for (f of shown().slice(0, limit()); track f.key) {
            <a class="arc-card" [attr.data-folder]="f.key" [class.arc-empty]="!f.docs && !f.oldFiles" [routerLink]="['/archive/folder', f.key]">
              <span class="hrh-ico" aria-hidden="true">{{ icon() }}</span>
              <span class="arc-name"><b>{{ f.name }}</b><small>{{ note(f) }}</small></span>
              <span class="arc-n"><b>{{ f.docs }}</b><small>مستند</small></span>
            </a>
          } @empty { <p class="arc-none">{{ q() || content() ? 'مفيش مجلدات مطابقة' : create() ? 'مفيش مجلدات لسه. اضغط «+ مجلد جديد» وابدأ' : 'مفيش مجلدات' }}</p> }
        </div>
        @if (shown().length > limit()) { <div class="arc-pager"><button type="button" class="btn btn-outline" id="arcMore" (click)="limit.set(limit() + ${SHOW})">عرض المزيد ({{ shown().length - limit() }})</button></div> }
      } @else if (!error()) { <p>جاري التحميل…</p> }
      @if (adding(); as d) { <app-archive-folder-form [draft]="d" (closed)="adding.set(null)" (saved)="added($event)" /> }
    </div>`,
})
export class ArchiveSectionPage {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly sec = ARCHIVE_SECTIONS.find((s) => s.id === this.route.snapshot.data['section'])!;
  readonly kindOf = FOLDER_KIND;
  readonly kinds = this.sec.kinds.filter((k) => FOLDER_KIND[k].pages.some((p) => this.session.can(p, 'view')));
  readonly contents: MbOption[] = [{ value: '', label: 'كل المجلدات' }, { value: 'has', label: 'فيها مستندات' }, { value: 'none', label: 'فاضية' }];
  private readonly params = toSignal(this.route.queryParamMap, { requireSync: true });
  readonly tab = computed<FolderKind | 'docs'>(() => { const t = this.params().get('tab'); return t === 'docs' ? 'docs' : this.kinds.find((k) => k === t) ?? this.kinds[0] ?? 'docs'; });
  readonly icon = computed(() => { const t = this.tab(); return t === 'docs' ? '📁' : FOLDER_KIND[t].icon; });
  readonly q = signal(''); private readonly docQ = signal(''); readonly content = signal(''); readonly limit = signal(SHOW);
  readonly folders = signal<Folder[] | null>(null); readonly create = signal<FolderList['create']>(null); readonly adding = signal<FolderDraft | null>(null);
  private readonly toast = new LegacyToast();
  /** أقسام الأفراد اللي ليها مجلدات، و«بدون قسم» لو فيه */
  readonly groups = computed(() => {
    const all = this.folders() ?? [], names = [...new Set(all.map((f) => f.group).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ar'));
    if (!names.length) return [];
    const none = all.filter((f) => !f.group).length;
    return [{ id: '', label: 'الكل', count: all.length }, ...names.map((n) => ({ id: n, label: n, count: all.filter((f) => f.group === n).length })), ...(none ? [{ id: NO_GROUP, label: 'بدون قسم', count: none }] : [])];
  });
  readonly group = computed(() => { const g = this.params().get('group') ?? ''; return this.groups().some((x) => x.id === g) ? g : ''; });
  readonly tabLabel = computed(() => { const t = this.tab(); return t === 'docs' ? 'كل المستندات' : FOLDER_KIND[t].label; }); readonly error = signal('');
  readonly docQuery = computed<Record<string, string>>(() => ({ section: this.sec.id, ...(this.docQ().trim() ? { q: this.docQ().trim() } : {}) }));
  readonly shown = computed(() => { const k = searchKey(this.q()), c = this.content(), g = this.group(); return (this.folders() ?? []).filter((f) => (!k || searchKey(`${f.name} ${f.code}`).includes(k)) && (!c || (c === 'has') === f.docs + f.oldFiles > 0) && (!g || (g === NO_GROUP ? !f.group : f.group === g))); });
  private seq = 0; private timer: ReturnType<typeof setTimeout> | undefined;
  constructor() { effect(() => { const t = this.tab(); untracked(() => void this.load(t)); }); }
  note(f: Folder) { return [f.code, f.group, f.oldFiles ? `${f.oldFiles} ملف قديم` : ''].filter(Boolean).join(' · ') || (f.lastDate ? 'آخر مستند ' + fmtDate(f.lastDate) : 'مفيش مستندات لسه'); }
  readonly sheet = (): ListSheet => {
    const people = this.groups().length > 0;
    return { head: ['المجلد', 'الكود', ...(people ? ['القسم'] : []), 'المستندات', 'ملفات قديمة', 'آخر مستند'], numCols: people ? [3, 4] : [2, 3],
      rows: this.shown().map((f) => [f.name, f.code, ...(people ? [f.group || 'بدون قسم'] : []), String(f.docs), String(f.oldFiles), f.lastDate ? fmtDate(f.lastDate) : '']) };
  };

  private async load(tab: FolderKind | 'docs') {
    const my = ++this.seq; this.folders.set(null); this.create.set(null); this.error.set(''); this.limit.set(SHOW);
    if (tab === 'docs') return;
    try { const r = await firstValueFrom(this.http.get<FolderList>(`${DOCS_API}/folders`, { params: { kind: tab } })); if (my === this.seq) { this.folders.set(r.items); this.create.set(r.create); } }
    catch (e) { if (my === this.seq) this.error.set(errorMessage(e, 'تعذر تحميل المجلدات')); }
  }
  type(v: string) { this.q.set(v); this.limit.set(SHOW); clearTimeout(this.timer); this.timer = setTimeout(() => this.docQ.set(v), 350); }
  go(tab: string) { this.type(''); this.docQ.set(''); this.content.set(''); void this.router.navigate([], { relativeTo: this.route, queryParams: { tab: tab === this.kinds[0] ? null : tab } }); }
  pick(group: string) { this.limit.set(SHOW); void this.router.navigate([], { relativeTo: this.route, queryParams: { group: group || null }, queryParamsHandling: 'merge' }); }
  /** المجلد الجديد بيتفتح على طول عشان الرفع فيه */
  added(f: { id: string; name: string }) { this.adding.set(null); this.toast.show(`تم إنشاء «${f.name}»`); void this.router.navigate(['/archive/folder', `${this.tab()}:${f.id}`]); }
}
