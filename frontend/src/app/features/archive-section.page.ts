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
import { DOCS_API, Folder } from './archive.shared';
import { DocumentListComponent } from './document-list.component';
import { MbOption, MbSelectComponent } from './mb-select.component';

const SHOW = 60;
/** صفحة قسم في الأرشيف: تبويب لكل نوع مجلدات (مورد/مخزن، معدة/سائق) وتبويب بكل مستندات القسم. المجلدات من بيانات النظام نفسها */
@Component({
  selector: 'app-archive-section',
  imports: [FormsModule, RouterLink, MbSelectComponent, DocumentListComponent],
  template: `
    <div class="page arc" id="arcSectionPage">
      <div class="page-header">
        <div><a class="page-back" routerLink="/section/archive">→ الأرشيف</a><h2 class="page-title">{{ sec.icon }} {{ sec.label }}</h2><p class="page-sub">{{ sec.sub }}</p></div>
        <div class="page-header-actions btn-row">@for (l of links; track l.path) { <a class="btn btn-outline btn-sm" [routerLink]="l.path">{{ l.label }}</a> }</div>
      </div>
      <div class="arc-tabs" role="tablist">
        @for (k of kinds; track k) { <button type="button" role="tab" class="btn btn-sm" [attr.data-tab]="k" [attr.aria-selected]="tab() === k" [class.btn-primary]="tab() === k" [class.btn-outline]="tab() !== k" (click)="go(k)">{{ kindOf[k].label }}</button> }
        <button type="button" role="tab" class="btn btn-sm" data-tab="docs" [attr.aria-selected]="tab() === 'docs'" [class.btn-primary]="tab() === 'docs'" [class.btn-outline]="tab() !== 'docs'" (click)="go('docs')">كل المستندات</button>
      </div>
      <div class="arc-search">
        <label class="arc-f arc-grow"><span>بحث</span><input type="search" class="input" id="arcFolderQ" [placeholder]="tab() === 'docs' ? 'رقم المستند أو اسمه أو صاحبه' : 'اسم المجلد أو الكود'" [ngModel]="q()" (ngModelChange)="type($event)" /></label>
        @if (tab() !== 'docs' && sec.id !== 'company') { <label class="arc-f"><span>المحتوى</span><mb-select inputId="arcContent" ariaLabel="المحتوى" [options]="contents" [ngModel]="content()" (ngModelChange)="content.set($event); limit.set(${SHOW})" /></label> }
      </div>
      @if (error()) { <div class="alert alert-danger" id="arcError">{{ error() }}</div> }
      @if (tab() === 'docs') { <app-doc-list [query]="docQuery()" empty="مفيش مستندات في القسم ده" /> }
      @else if (folders()) {
        <p class="arc-count" id="arcFolderCount">{{ shown().length }} مجلد</p>
        <div class="arc-grid" id="arcFolders">
          @for (f of shown().slice(0, limit()); track f.key) {
            <a class="arc-card" [attr.data-folder]="f.key" [class.arc-empty]="!f.docs" [routerLink]="['/archive/folder', f.key]">
              <span class="hrh-ico" aria-hidden="true">{{ icon() }}</span>
              <span class="arc-name"><b>{{ f.name }}</b><small>{{ f.code || (f.lastDate ? 'آخر مستند ' + date(f.lastDate) : 'مفيش مستندات لسه') }}</small></span>
              <span class="arc-n"><b>{{ f.docs }}</b><small>مستند</small></span>
            </a>
          } @empty { <p class="arc-none">{{ q() || content() ? 'مفيش مجلدات مطابقة' : 'مفيش مجلدات' }}</p> }
        </div>
        @if (shown().length > limit()) { <div class="arc-pager"><button type="button" class="btn btn-outline" id="arcMore" (click)="limit.set(limit() + ${SHOW})">عرض المزيد ({{ shown().length - limit() }})</button></div> }
      } @else if (!error()) { <p>جاري التحميل…</p> }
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
  /** صفحات الأرشيف الأقدم في نفس القسم */
  readonly links = this.sec.id !== 'supply' ? [] : [{ key: 'ledger.archive', label: 'أرشيف الموردين', path: '/supplier-archive' }, { key: 'warehouses.archive', label: 'أرشيف المخازن', path: '/warehouse-archive' }].filter((l) => this.session.can(l.key, 'view'));
  readonly contents: MbOption[] = [{ value: '', label: 'كل المجلدات' }, { value: 'has', label: 'فيها مستندات' }, { value: 'none', label: 'فاضية' }];
  private readonly params = toSignal(this.route.queryParamMap, { requireSync: true });
  readonly tab = computed<FolderKind | 'docs'>(() => { const t = this.params().get('tab'); return t === 'docs' ? 'docs' : this.kinds.find((k) => k === t) ?? this.kinds[0] ?? 'docs'; });
  readonly icon = computed(() => { const t = this.tab(); return t === 'docs' ? '📁' : FOLDER_KIND[t].icon; });
  readonly q = signal(''); private readonly docQ = signal(''); readonly content = signal(''); readonly limit = signal(SHOW);
  readonly folders = signal<Folder[] | null>(null); readonly error = signal('');
  readonly docQuery = computed<Record<string, string>>(() => ({ section: this.sec.id, ...(this.docQ().trim() ? { q: this.docQ().trim() } : {}) }));
  readonly shown = computed(() => { const k = searchKey(this.q()), c = this.content(); return (this.folders() ?? []).filter((f) => (!k || searchKey(`${f.name} ${f.code}`).includes(k)) && (!c || (c === 'has') === f.docs > 0)); });
  private seq = 0; private timer: ReturnType<typeof setTimeout> | undefined;
  constructor() { effect(() => { const t = this.tab(); untracked(() => void this.load(t)); }); }
  date(v: string) { return fmtDate(v); }

  private async load(tab: FolderKind | 'docs') {
    const my = ++this.seq; this.folders.set(null); this.error.set(''); this.limit.set(SHOW);
    if (tab === 'docs') return;
    try { const r = await firstValueFrom(this.http.get<{ items: Folder[] }>(`${DOCS_API}/folders`, { params: { kind: tab } })); if (my === this.seq) this.folders.set(r.items); }
    catch (e) { if (my === this.seq) this.error.set(errorMessage(e, 'تعذر تحميل المجلدات')); }
  }
  type(v: string) { this.q.set(v); this.limit.set(SHOW); clearTimeout(this.timer); this.timer = setTimeout(() => this.docQ.set(v), 350); }
  go(tab: string) { this.type(''); this.docQ.set(''); this.content.set(''); void this.router.navigate([], { relativeTo: this.route, queryParams: { tab: tab === this.kinds[0] ? null : tab } }); }
}
