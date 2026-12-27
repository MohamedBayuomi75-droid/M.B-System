import { HttpClient } from '@angular/common/http';
import { AfterViewInit, Component, computed, ElementRef, HostListener, inject, input, OnDestroy, OnInit, output, signal } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { firstValueFrom } from 'rxjs';
import { DOC_ACCEPT, downloadFile, fetchFile, fileProblem, previewMime, sizeText, uploadFile } from '../core/document-files';
import { fmtDate } from '../core/legacy-format';
import { errorMessage } from '../core/session.service';

/** `id` = الإصدار الحالي. `openId` = إصدار أقدم يتفتح الأول */
export interface PreviewDoc { id: string; openId?: string; filename: string; kind: string; version: number; docNo?: string | null; title?: string | null; collection: string; recordId: string; canEdit: boolean; protected?: boolean }
interface Version { id: string; version: number; filename: string; kind: string; size: number; createdAt: string; createdBy: string | null; current: boolean }

/**
 * نافذة المعاينة الموحّدة: الصورة أو الـ PDF جوه البرنامج من غير تنزيل، وجنبها كل الإصدارات، وتحت التنزيل ورفع إصدار أحدث بنفس الرقم.
 * الملف بيتجاب بصلاحية المستخدم وبيتعرض من blob بنوع ثابت (صورة أو PDF بس)، فمفيش ملف بيتنفّذ. النافذة بتتنقل لجذر الشاشة عشان تظهر فوق أي نافذة مفتوحة.
 */
@Component({
  selector: 'app-doc-preview',
  template: `
    <div class="modal-overlay arc-modal" id="attPreview" (click)="closed.emit()">
      <div class="modal arc-wide" role="dialog" aria-modal="true" [attr.aria-label]="heading()" (click)="$event.stopPropagation()">
        <div class="modal-header"><h3>{{ heading() }}</h3><button type="button" class="modal-close" aria-label="إغلاق" (click)="closed.emit()">×</button></div>
        <div class="modal-body arc-view">
          <div class="arc-stage" id="docStage">
            @if (error()) { <div class="alert alert-danger" id="docError">{{ error() }}</div> }
            @else if (!mime()) { <p class="arc-none">الملف ده ({{ kindText() }}) مابيتعرضش جوه المتصفح — نزّله وافتحه ببرنامجه.</p> }
            @else if (mime() === 'application/pdf' && !pdfViewer) { <p class="arc-none" id="docNoPdf">المتصفح ده مابيعرضش ملفات PDF — دوس «تنزيل» وافتحه من الجهاز.</p> }
            @else if (!url()) { <p class="arc-none">جاري التحميل…</p> }
            @else if (mime() === 'application/pdf') { <iframe [src]="safe()" title="معاينة المستند"></iframe> }
            @else { <img [src]="url()" alt="معاينة المستند" /> }
          </div>
          <aside class="arc-versions">
            <h4>الإصدارات ({{ versions().length || 1 }})</h4>
            <ul id="docVersions">
              @for (v of versions(); track v.id) {
                <li><button type="button" [attr.data-v]="v.version" [class.on]="v.id === shown().id" [attr.aria-pressed]="v.id === shown().id" (click)="open(v)">
                  <b>v{{ v.version }}</b>@if (v.current) { <span class="arc-tag">الحالي</span> }
                  <small>{{ date(v.createdAt) }} · <bdi dir="ltr">{{ size(v.size) }}</bdi></small><small>{{ v.createdBy || '' }}</small>
                </button></li>
              }
            </ul>
            @if (doc().protected) { <p class="arc-lock">🔒 مربوط بسجل معتمد أو مرحَّل: مابيتنقلش للسلة، ومسموح بإصدار أحدث بس.</p> }
          </aside>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline" id="docClose" (click)="closed.emit()">إغلاق</button>
          @if (doc().canEdit) {
            <label class="btn btn-outline" [class.disabled]="busy()">{{ busy() ? 'جاري الرفع…' : 'رفع إصدار أحدث' }}<input type="file" hidden id="docNewVersion" [accept]="accept" [disabled]="busy()" (change)="replace($event)" /></label>
          }
          <button type="button" class="btn btn-primary" id="docDownload" (click)="download()">تنزيل</button>
        </div>
      </div>
    </div>`,
})
export class DocumentPreviewComponent implements OnInit, AfterViewInit, OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly dom = inject(DomSanitizer);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly doc = input.required<PreviewDoc>();
  readonly closed = output<void>();
  /** اترفع إصدار أحدث (القايمة تتحدّث) */
  readonly changed = output<void>();
  readonly accept = DOC_ACCEPT; readonly size = sizeText;
  readonly versions = signal<Version[]>([]);
  readonly picked = signal<Pick<Version, 'id' | 'filename' | 'kind' | 'version'> | null>(null);
  readonly shown = computed(() => this.picked() ?? this.doc());
  readonly url = signal(''); readonly error = signal(''); readonly busy = signal(false);
  readonly mime = computed(() => previewMime(this.shown().kind));
  readonly safe = computed(() => this.dom.bypassSecurityTrustResourceUrl(this.url())); // blob: من عندنا بنوع PDF ثابت
  readonly heading = computed(() => [this.doc().docNo, this.doc().title || this.shown().filename].filter(Boolean).join(' — '));
  readonly kindText = computed(() => ({ docx: 'Word', xlsx: 'Excel' } as Record<string, string>)[this.shown().kind] ?? this.shown().kind);
  /** متصفحات الموبايل من غير عارض PDF: العرض جواها بينزّل الملف لوحده، فبنسيب القرار للمستخدم */
  readonly pdfViewer = navigator.pdfViewerEnabled !== false;
  private current = ''; private seq = 0;

  ngOnInit() { this.current = this.doc().id; void this.load(this.doc().openId ?? this.doc().id); }
  ngAfterViewInit() { document.querySelector('.lx')?.appendChild(this.host.nativeElement); }
  ngOnDestroy() { this.seq++; this.release(); }
  @HostListener('document:keydown.escape') esc() { this.closed.emit(); }
  date(v: string) { return fmtDate(v); }

  private release() { if (this.url()) URL.revokeObjectURL(this.url()); this.url.set(''); }
  private async load(openId: string) {
    try {
      const list = await firstValueFrom(this.http.get<Version[]>(`/api/v1/documents/${this.current}/versions`));
      this.versions.set(list);
      await this.open(list.find((v) => v.id === openId) ?? list[0]);
    } catch (e) { this.error.set(errorMessage(e, 'تعذر فتح المستند')); }
  }
  async open(v: Pick<Version, 'id' | 'filename' | 'kind' | 'version'>) {
    const my = ++this.seq; this.picked.set(v); this.error.set(''); this.release();
    const type = previewMime(v.kind); if (!type || (type === 'application/pdf' && !this.pdfViewer)) return;
    try {
      const blob = await fetchFile(this.http, v.id, true);
      if (my === this.seq) this.url.set(URL.createObjectURL(new Blob([blob], { type })));
    } catch (e) { if (my === this.seq) this.error.set(errorMessage(e, 'تعذر عرض الملف')); }
  }
  async download() { try { await downloadFile(this.http, this.shown().id, this.shown().filename); } catch (e) { this.error.set(errorMessage(e, 'تعذر التنزيل')); } }
  async replace(ev: Event) {
    const el = ev.target as HTMLInputElement, file = el.files?.[0]; el.value = '';
    if (!file) return;
    const bad = fileProblem(file); if (bad) { this.error.set(bad); return; }
    this.busy.set(true);
    try {
      this.current = (await uploadFile(this.http, this.doc().collection, this.doc().recordId, file, this.current)).id;
      await this.load(this.current); this.changed.emit();
    } catch (e) { this.error.set(errorMessage(e, 'تعذر رفع الإصدار')); } finally { this.busy.set(false); }
  }
}
