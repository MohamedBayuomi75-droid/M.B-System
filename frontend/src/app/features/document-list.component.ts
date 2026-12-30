import { HttpClient } from '@angular/common/http';
import { Component, effect, inject, input, output, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { downloadFile, previewMime } from '../core/document-files';
import { fmtDate } from '../core/legacy-format';
import { errorMessage } from '../core/session.service';
import { ArchiveDoc, DocPage, DOCS_API, docsText, expiryText } from './archive.shared';
import { AskComponent } from './ask.component';
import { DocumentFormComponent } from './document-form.component';
import { DocumentPreviewComponent, PreviewDoc } from './document-preview.component';
import { LegacyToast } from './legacy-toast';
import { ListSheet, ListToolsComponent } from './list-tools.component';

/** جدول مستندات السجل المركزي: نفس الجدول في البحث والقسم والمجلد. بيحمّل لوحده من الفلاتر (`query`)، والسيرفر بيرجّع اللي المستخدم يقدر يفتحه بس */
@Component({
  selector: 'app-doc-list',
  imports: [AskComponent, DocumentPreviewComponent, DocumentFormComponent, ListToolsComponent],
  template: `
    @if (error()) { <div class="alert alert-danger" id="docListError">{{ error() }}</div> }
    @if (data(); as d) {
      <div class="arc-bar"><p class="arc-count" id="docCount">{{ countText(d.total) }}</p>@if (d.total) { <app-list-tools [title]="title()" [sheet]="sheet" /> }</div>
      <div class="table-wrap"><table class="data-table" id="docTable">
        <thead><tr><th>رقم المستند</th><th>المستند</th><th>النوع</th><th>تابع لـ</th><th>التاريخ</th><th>ينتهي في</th><th></th></tr></thead>
        <tbody>
          @for (x of d.items; track x.id) {
            <tr [attr.data-doc]="x.docNo" [attr.data-id]="x.id">
              <td><span class="arc-no" dir="ltr">{{ x.docNo || '—' }}</span>@if (x.version > 1) { <span class="arc-tag">v{{ x.version }}</span> }</td>
              <td><button type="button" class="arc-open" (click)="open(x)">{{ x.title || x.filename }}</button></td>
              <td>{{ x.docType || '—' }}</td><td>{{ x.owner ? x.source + ' — ' + x.owner : x.source }}</td><td>{{ date(x.date) }}</td><td>{{ x.expiryDate ? date(x.expiryDate) : '—' }}@if (x.expiry) { <span class="arc-tag" [attr.data-expiry]="x.expiry">{{ left(x.daysLeft!) }}</span> }</td>
              <td><div class="arc-acts">
                <button type="button" class="btn btn-outline btn-sm btn-doc-view" (click)="open(x)">{{ canView(x) ? 'عرض' : 'فتح' }}</button>
                <button type="button" class="btn btn-outline btn-sm btn-doc-dl" (click)="download(x)">تنزيل</button>
                @if (x.can.edit) { <button type="button" class="btn btn-outline btn-sm btn-doc-edit" (click)="edit.set(x)">تعديل البيانات</button> }
                @if (x.protected) { <span class="arc-tag arc-locked" title="مربوط بسجل معتمد أو مرحَّل — إصدار أحدث بس">🔒 محمي</span> }
                @else if (x.can.trash) { <button type="button" class="btn btn-danger btn-sm btn-doc-trash" [disabled]="busy()" (click)="asking.set(x)">نقل للسلة</button> }
              </div></td>
            </tr>
          } @empty { <tr><td colspan="7" class="table-empty">{{ empty() }}</td></tr> }
        </tbody>
      </table></div>
      @if (d.total > d.pageSize) {
        <div class="arc-pager" id="docPager">
          <button type="button" class="btn btn-outline btn-sm" id="docPrev" [disabled]="d.page <= 1" (click)="load(d.page - 1)">السابق</button>
          <span>صفحة {{ d.page }} من {{ pages(d) }}</span>
          <button type="button" class="btn btn-outline btn-sm" id="docNext" [disabled]="d.page >= pages(d)" (click)="load(d.page + 1)">التالي</button>
        </div>
      }
    } @else if (!error()) { <p>جاري التحميل…</p> }
    @if (preview(); as p) { <app-doc-preview [doc]="p" (closed)="preview.set(null)" (changed)="refresh()" /> }
    @if (asking(); as x) { <app-ask title="نقل المستند للسلة" [text]="(x.docNo ?? '') + ' «' + (x.title || x.filename) + '» هيتنقل بكل إصداراته، وتقدر ترجّعه من سلة الأرشيف.'" ok="نقل للسلة" [danger]="true" [busy]="busy()" (yes)="trash(x)" (no)="asking.set(null)" /> }
    @if (edit(); as x) { <app-doc-form [doc]="x" [types]="data()?.docTypes ?? []" (closed)="edit.set(null)" (saved)="edit.set(null); toast.show('تم حفظ بيانات المستند'); refresh()" /> }`,
})
export class DocumentListComponent {
  private readonly http = inject(HttpClient);
  readonly toast = new LegacyToast();
  /** فلاتر `GET /v1/documents` */
  readonly query = input.required<Record<string, string>>();
  readonly empty = input('مفيش مستندات');
  /** عنوان ملف Excel والطباعة */
  readonly title = input('مستندات الأرشيف');
  readonly loaded = output<DocPage>();
  /** حصل تغيير (إصدار، بيانات، سلة): الأعداد اللي برة الجدول تتحدّث */
  readonly changed = output<void>();
  readonly data = signal<DocPage | null>(null); readonly error = signal(''); readonly busy = signal(false);
  readonly preview = signal<PreviewDoc | null>(null); readonly edit = signal<ArchiveDoc | null>(null); readonly asking = signal<ArchiveDoc | null>(null);
  private seq = 0;
  constructor() { effect(() => { this.query(); untracked(() => void this.load(1)); }); }
  date(v: string) { return fmtDate(v); }
  countText = docsText; left = expiryText;
  pages(d: DocPage) { return Math.ceil(d.total / d.pageSize); }
  canView(x: ArchiveDoc) { return !!previewMime(x.kind); }

  async load(page = 1) {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    try {
      const d = await firstValueFrom(this.http.get<DocPage>(DOCS_API, { params: { ...this.query(), page, pageSize: 25 } }));
      if (my === this.seq) { this.error.set(''); this.data.set(d); this.loaded.emit(d); }
    } catch (e) { if (my === this.seq) { this.data.set(null); this.error.set(errorMessage(e, 'تعذر تحميل المستندات')); } }
  }
  /** كل المستندات المطابقة للفلاتر، مش الصفحة المعروضة بس */
  readonly sheet = async (): Promise<ListSheet> => {
    const all: ArchiveDoc[] = [];
    for (let page = 1, total = 1; all.length < total; page++) {
      const d = await firstValueFrom(this.http.get<DocPage>(DOCS_API, { params: { ...this.query(), page, pageSize: 200 } }));
      if (!d.items.length) break;
      all.push(...d.items); total = d.total;
    }
    return { head: ['رقم المستند', 'المستند', 'النوع', 'تابع لـ', 'التاريخ', 'ينتهي في', 'الملف'], rows: all.map((x) => [x.docNo ?? '', x.title || x.filename, x.docType ?? '', x.owner ? `${x.source} — ${x.owner}` : x.source, fmtDate(x.date), x.expiryDate ? fmtDate(x.expiryDate) : '', x.filename]) };
  };
  refresh() { void this.load(this.data()?.page ?? 1); this.changed.emit(); }
  open(x: ArchiveDoc) { this.preview.set({ ...x, canEdit: x.can.edit }); }
  async download(x: ArchiveDoc) { try { await downloadFile(this.http, x.id, x.filename); } catch (e) { this.error.set(errorMessage(e, 'تعذر التنزيل')); } }
  async trash(x: ArchiveDoc) {
    this.busy.set(true);
    try { await firstValueFrom(this.http.delete(`${DOCS_API}/${x.id}`)); this.toast.show('المستند اتنقل للسلة'); this.refresh(); }
    catch (e) { this.error.set(errorMessage(e, 'تعذر النقل للسلة')); } finally { this.busy.set(false); this.asking.set(null); }
  }
}
