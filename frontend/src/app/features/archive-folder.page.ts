import { HttpClient } from '@angular/common/http';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, Params, Router, RouterLink } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import { FolderKind, sectionOfFolder } from '../core/archive-sections';
import { errorMessage, SessionService } from '../core/session.service';
import { DOCS_API, docsText, FolderDetail } from './archive.shared';
import { DocumentFormComponent } from './document-form.component';
import { DocumentListComponent } from './document-list.component';
import { LegacyToast } from './legacy-toast';

/** السجل الأصلي وراء المجلد: صفحته ومفتاح صلاحيتها */
const SOURCE_PAGE: Partial<Record<FolderKind, { page: string; label: string; to: (id: string) => { path: string[]; query?: Params } }>> = {
  project: { page: 'projects', label: 'صفحة المشروع', to: (id) => ({ path: ['/projects', id] }) },
  safety: { page: 'projects', label: 'صفحة المشروع', to: (id) => ({ path: ['/projects', id] }) },
  supplier: { page: 'ledger.suppliers', label: 'كشف حساب المورد', to: (id) => ({ path: ['/supplier-statement'], query: { supplierId: id } }) },
  warehouse: { page: 'warehouses.home', label: 'صفحة المخزن', to: (id) => ({ path: ['/warehouses'], query: { loc: id } }) },
  driver: { page: 'drivers', label: 'صفحة السائق', to: (id) => ({ path: ['/person', 'driver', id] }) },
  subcontractor: { page: 'subcontractors.home', label: 'صفحة المقاول', to: (id) => ({ path: ['/subcontractors'], query: { open: id } }) },
};
const TYPES: Partial<Record<FolderKind, string[]>> = {
  company: ['سجل تجاري', 'بطاقة ضريبية', 'شهادة قيمة مضافة', 'اشتراك اتحاد المقاولين', 'عقد إيجار', 'ترخيص'], safety: ['تصريح', 'تقرير', 'مخالفة'],
  project: ['خطاب', 'محضر', 'رسومات', 'ترخيص'], supplier: ['عقد', 'عرض سعر', 'بطاقة ضريبية', 'سجل تجاري'], subcontractor: ['عقد', 'بطاقة ضريبية', 'سجل تجاري'],
  equipment: ['رخصة', 'تأمين', 'فحص', 'عقد'], driver: ['رخصة قيادة', 'بطاقة رقم قومي', 'عقد'], warehouse: ['محضر جرد', 'عقد', 'خطاب'],
};

/** مجلد في الأرشيف: تقسيمه الداخلي بعدد مستندات كل جزء، والجدول الموحّد، ورفع مستند على المكان المسموح للمستخدم */
@Component({
  selector: 'app-archive-folder',
  imports: [RouterLink, DocumentListComponent, DocumentFormComponent],
  template: `
    <div class="page arc" id="arcFolderPage">
      @if (error()) { <div class="page-header"><div><a class="page-back" [routerLink]="back().path">→ {{ back().label }}</a><h2 class="page-title">المجلد</h2></div></div><div class="alert alert-danger" id="arcError">{{ error() }}</div> }
      @else if (folder()) {
        @let f = folder()!;
        <div class="page-header">
          <div><a class="page-back" [routerLink]="back().path" [queryParams]="back().query">→ {{ back().label }}</a><h2 class="page-title">📁 {{ f.name }}</h2><p class="page-sub">{{ f.code ? f.code + ' · ' : '' }}{{ count(f.docs) }}</p></div>
          <div class="page-header-actions btn-row">
            @if (source(); as s) { <a class="btn btn-outline btn-sm" id="arcSource" [routerLink]="s.path" [queryParams]="s.query ?? null">{{ s.label }}</a> }
            @if (f.targets.length) { <button type="button" class="btn btn-primary btn-sm" id="btnDocAdd" (click)="adding.set(true)">+ رفع مستند</button> }
          </div>
        </div>
        @if (f.subs.length) {
          <div class="arc-tabs" id="arcSubs" role="tablist">
            <button type="button" role="tab" class="btn btn-sm" data-sub="" [attr.aria-selected]="!sub()" [class.btn-primary]="!sub()" [class.btn-outline]="!!sub()" (click)="go(null)">الكل ({{ f.docs }})</button>
            @for (x of f.subs; track x.id) { <button type="button" role="tab" class="btn btn-sm" [attr.data-sub]="x.id" [attr.aria-selected]="sub() === x.id" [class.btn-primary]="sub() === x.id" [class.btn-outline]="sub() !== x.id" (click)="go(x.id)">{{ x.label }} ({{ x.docs }})</button> }
          </div>
        }
        <app-doc-list [query]="query()" empty="المجلد فاضي" (loaded)="types.set($event.docTypes)" (changed)="reload()" />
        @if (adding()) { <app-doc-form [targets]="targets()" [types]="suggested()" (closed)="adding.set(false)" (saved)="added($event)" /> }
      } @else { <p>جاري التحميل…</p> }
    </div>`,
})
export class ArchiveFolderPage {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly title = inject(Title);
  private readonly toast = new LegacyToast();
  readonly key = toSignal(this.route.paramMap.pipe(map((p) => p.get('key') ?? '')), { requireSync: true });
  private readonly params = toSignal(this.route.queryParamMap, { requireSync: true });
  readonly sub = computed(() => this.params().get('sub') ?? '');
  readonly kind = computed(() => this.key().split(':')[0] as FolderKind);
  readonly folder = signal<FolderDetail | null>(null); readonly error = signal(''); readonly adding = signal(false);
  readonly types = signal<string[]>([]);
  private readonly stamp = signal(0);
  readonly query = computed<Record<string, string>>(() => { this.stamp(); return { folder: this.key(), ...(this.sub() ? { sub: this.sub() } : {}) }; });
  readonly back = computed(() => { const s = sectionOfFolder(this.key()), k = this.kind(); return s ? { path: '/archive/' + s.id, label: s.label, query: s.kinds.length > 1 && s.kinds[0] !== k ? { tab: k } : null } : { path: '/section/archive', label: 'الأرشيف', query: null }; });
  readonly source = computed(() => { const s = SOURCE_PAGE[this.kind()], id = this.key().slice(this.kind().length + 1); return s && this.session.can(s.page, 'view') ? { label: s.label, ...s.to(id) } : null; });
  readonly suggested = computed(() => [...new Set([...this.types(), ...(TYPES[this.kind()] ?? [])])]);
  /** مكان القسم المفتوح الأول */
  readonly targets = computed(() => { const t = this.folder()?.targets ?? [], s = this.sub(); return [...t.filter((x) => x.sub === s), ...t.filter((x) => x.sub !== s)]; });
  private seq = 0;
  constructor() { effect(() => { this.key(); untracked(() => { this.folder.set(null); void this.reload(); }); }); }
  count(n: number) { return docsText(n); }
  async reload() {
    const my = ++this.seq;
    try {
      const f = await firstValueFrom(this.http.get<FolderDetail>(`${DOCS_API}/folders/${encodeURIComponent(this.key())}`));
      if (my === this.seq) { this.error.set(''); this.folder.set(f); this.title.setTitle(`${f.name} — ${this.back().label}`); }
    } catch (e) { if (my === this.seq) this.error.set(errorMessage(e, 'تعذر فتح المجلد')); }
  }
  go(sub: string | null) { void this.router.navigate([], { relativeTo: this.route, queryParams: { sub } }); }
  added(docNo: string | null) { this.adding.set(false); this.toast.show(`اتحفظ المستند برقم ${docNo ?? ''}`); this.stamp.update((n) => n + 1); void this.reload(); }
}
