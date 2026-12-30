import { HttpClient } from '@angular/common/http';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, Params, Router, RouterLink } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import { FolderKind, sectionOfFolder } from '../core/archive-sections';
import { fmtDate } from '../core/legacy-format';
import { errorMessage, SessionService } from '../core/session.service';
import { ArchiveFolderFormComponent, FolderDraft } from './archive-folder-form.component';
import { DOCS_API, docsText, FolderDetail } from './archive.shared';
import { AskComponent } from './ask.component';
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
  employee: { page: 'employees', label: 'صفحة الموظف', to: (id) => ({ path: ['/person', 'employee', id] }) },
  supervisor: { page: 'supervisors', label: 'صفحة المشرف', to: (id) => ({ path: ['/person', 'supervisor', id] }) },
  worker: { page: 'workers', label: 'صفحة العامل', to: (id) => ({ path: ['/person', 'worker', id] }) },
  subcontractor: { page: 'subcontractors.home', label: 'صفحة المقاول', to: (id) => ({ path: ['/subcontractors'], query: { open: id } }) },
};
const TYPES: Partial<Record<FolderKind, string[]>> = {
  company: ['سجل تجاري', 'بطاقة ضريبية', 'شهادة قيمة مضافة', 'اشتراك اتحاد المقاولين', 'عقد إيجار', 'ترخيص'], safety: ['تصريح', 'تقرير', 'مخالفة'],
  project: ['خطاب', 'محضر', 'رسومات', 'ترخيص'], supplier: ['عقد', 'عرض سعر', 'بطاقة ضريبية', 'سجل تجاري'], subcontractor: ['عقد', 'بطاقة ضريبية', 'سجل تجاري'],
  equipment: ['رخصة', 'تأمين', 'فحص', 'عقد'], driver: ['رخصة قيادة', 'بطاقة رقم قومي', 'عقد'], warehouse: ['محضر جرد', 'عقد', 'خطاب'],
  customer: ['عقد', 'ملحق عقد', 'مستخلص', 'خطاب ضمان', 'خطاب'], employee: ['بطاقة رقم قومي', 'عقد عمل', 'شهادة', 'تأمينات'], supervisor: ['بطاقة رقم قومي', 'عقد عمل', 'شهادة'], worker: ['بطاقة رقم قومي', 'عقد عمل', 'شهادة صحية'],
  item: ['مواصفات', 'شهادة اختبار', 'عرض سعر'], 'acc-tax': ['إقرار ضريبي', 'نموذج سداد', 'شهادة'],
};

/** مجلد في الأرشيف: تقسيمه الداخلي بعدد مستندات كل جزء، والجدول الموحّد، ورفع مستند على المكان المسموح للمستخدم، وأسامي ملفاته القديمة. المجلد اليدوي بيتغيّر اسمه وبيتنقل للسلة من هنا */
@Component({
  selector: 'app-archive-folder',
  imports: [ArchiveFolderFormComponent, AskComponent, RouterLink, DocumentListComponent, DocumentFormComponent],
  template: `
    <div class="page arc" id="arcFolderPage">
      @if (error()) { <div class="page-header"><div><a class="page-back" [routerLink]="back().path">→ {{ back().label }}</a><h2 class="page-title">المجلد</h2></div></div><div class="alert alert-danger" id="arcError">{{ error() }}</div> }
      @else if (folder()) {
        @let f = folder()!;
        <div class="page-header">
          <div><a class="page-back" [routerLink]="back().path" [queryParams]="back().query">→ {{ back().label }}</a><h2 class="page-title">📁 {{ f.name }}</h2><p class="page-sub">{{ f.code ? f.code + ' · ' : '' }}{{ count(f.docs) }}</p></div>
          <div class="page-header-actions btn-row">
            @if (source(); as s) { <a class="btn btn-outline btn-sm" id="arcSource" [routerLink]="s.path" [queryParams]="s.query ?? null">{{ s.label }}</a> }
            @if (f.manage; as m) {
              <button type="button" class="btn btn-outline btn-sm" id="btnFolderRename" (click)="renaming.set({ hub: m.hub, id: m.id, name: f.name, code: f.code })">إعادة تسمية</button>
              <button type="button" class="btn btn-outline btn-sm" id="btnFolderTrash" (click)="asking.set(true)">نقل للسلة</button>
            }
            @if (f.targets.length) { <button type="button" class="btn btn-primary btn-sm" id="btnDocAdd" (click)="adding.set(true)">+ رفع مستند</button> }
          </div>
        </div>
        @if (f.subs.length) {
          <div class="board-grid tk-secs" id="arcSubs" role="tablist" aria-label="تقسيم المجلد">
            <button type="button" role="tab" class="board-card" data-sub="" [class.on]="!sub()" [attr.aria-selected]="!sub()" (click)="go(null)"><span class="board-card-title">الكل</span><span class="board-card-meta">{{ f.docs }}</span></button>
            @for (x of f.subs; track x.id) { <button type="button" role="tab" class="board-card" [attr.data-sub]="x.id" [class.on]="sub() === x.id" [attr.aria-selected]="sub() === x.id" (click)="go(x.id)"><span class="board-card-title">{{ x.label }}</span><span class="board-card-meta">{{ x.docs }}</span></button> }
          </div>
        }
        <app-doc-list [query]="query()" empty="المجلد فاضي" [title]="f.name" (loaded)="types.set($event.docTypes)" (changed)="reload()" />
        @if (f.oldFiles.length && (!sub() || sub() === 'papers')) {
          <section id="arcOld">
            <h3 class="section-title">ملفات قديمة من نسخة سطح المكتب</h3>
            <div class="table-wrap"><table class="data-table" id="arcOldTable"><thead><tr><th>اسم الملف</th><th>المصدر</th><th>تاريخ الإضافة</th></tr></thead>
              <tbody>@for (x of f.oldFiles; track $index) { <tr><td>{{ x.name }}</td><td>{{ x.source }}</td><td>{{ date(x.date) }}</td></tr> }</tbody></table></div>
            <p class="arc-count">الملفات دي محفوظة على جهاز سطح المكتب، والمسجّل هنا أساميها بس. ارفع نسخة منها هنا عشان تتفتح من البرنامج.</p>
          </section>
        }
        @if (adding()) { <app-doc-form [targets]="targets()" [types]="suggested()" (closed)="adding.set(false)" (saved)="added($event)" /> }
        @if (renaming(); as d) { <app-archive-folder-form [draft]="d" (closed)="renaming.set(null)" (saved)="renamed()" /> }
        @if (asking()) { <app-ask title="نقل المجلد للسلة" [text]="'«' + f.name + '» هيتنقل بكل ملفاته، وتقدر ترجّعه من سلة الأرشيف.'" ok="نقل للسلة" [danger]="true" [busy]="busy()" (yes)="trash(f)" (no)="asking.set(false)" /> }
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
  readonly renaming = signal<FolderDraft | null>(null); readonly asking = signal(false); readonly busy = signal(false);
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
  date(v: string) { return v ? fmtDate(v) : '—'; }
  renamed() { this.renaming.set(null); this.toast.show('اتغيّر اسم المجلد'); void this.reload(); }
  async trash(f: FolderDetail) {
    this.busy.set(true);
    try {
      await firstValueFrom(this.http.delete(`/api/v1/archive-hub/${f.manage!.hub}/folders/${f.manage!.id}`));
      this.toast.show(`«${f.name}» اتنقل للسلة`); void this.router.navigate([this.back().path], { queryParams: this.back().query ?? {}, replaceUrl: true });
    } catch (e) { this.asking.set(false); this.error.set(errorMessage(e, 'تعذر النقل للسلة')); } finally { this.busy.set(false); }
  }
  go(sub: string | null) { void this.router.navigate([], { relativeTo: this.route, queryParams: { sub } }); }
  added(docNo: string | null) { this.adding.set(false); this.toast.show(`اتحفظ المستند برقم ${docNo ?? ''}`); this.stamp.update((n) => n + 1); void this.reload(); }
}
