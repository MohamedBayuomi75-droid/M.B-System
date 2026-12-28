import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, effect, inject, input, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { firstValueFrom } from 'rxjs';
import { Attachment } from '../core/models';
import { DOC_ACCEPT, downloadFile, fileProblem, previewMime, uploadFile } from '../core/document-files';
import { errorMessage } from '../core/session.service';
import { DocumentPreviewComponent, PreviewDoc } from './document-preview.component';
import { DayPipe } from '../core/display.pipes';

/** مرفقات سجل بالإصدارات (المرحلة 5 — 5.3): رفع، واستبدال بإصدار جديد (القديم بيفضل محفوظ)، وعرض في نافذة المعاينة الموحّدة، وتنزيل. ومعاها (اختياري) مرفقات الواجهة القديمة للعرض */
@Component({
  selector: 'app-attachments',
  imports: [MatButtonModule, DocumentPreviewComponent, DayPipe],
  template: `
    <h2>المرفقات</h2>
    @if (error()) { <div class="err" role="alert" id="attError">{{ error() }}</div> }
    <ul id="attList">
      @for (a of versions(); track a.id) {
        <li [attr.data-id]="a.id" [attr.data-version]="a.version" [class.muted]="a.supersededAt">
          @if (a.docNo && !a.supersededAt) { <b class="arc-no" dir="ltr">{{ a.docNo }}</b> · } {{ a.filename }} — إصدار {{ a.version }} @if (a.supersededAt) { (متبدّل) }
          <button mat-button (click)="download(a)">تنزيل</button>
          @if (canView(a)) { <button mat-button class="att-view" (click)="view(a)">عرض</button> }
          @if (canEdit() && !a.supersededAt) { <label class="mat-mdc-button">إصدار جديد<input type="file" hidden [attr.data-replace]="a.id" (change)="upload($event, a.id)" /></label> }
        </li>
      } @empty { <li class="muted">مفيش مرفقات</li> }
    </ul>
    @if (canEdit()) {
      <label class="mat-mdc-button">رفع مرفق<input type="file" hidden id="attUpload" [accept]="accept" (change)="upload($event)" /></label>
      <label class="mat-mdc-button">📷 كاميرا / مسح ضوئي<input type="file" hidden id="attCapture" accept="image/jpeg,image/png" capture="environment" (change)="upload($event)" /></label>
    }
    @if (preview(); as p) { <app-doc-preview [doc]="p" (closed)="preview.set(null)" (changed)="load()" /> }
    @if (legacyDocs().length) {
      <h3 style="font-size:13px;margin:10px 0 4px;">مرفقات من الواجهة القديمة</h3>
      <ul id="attLegacyList">
        @for (d of legacyDocs(); track $index) { <li [attr.data-legacy-id]="d.id" class="muted">{{ d.name || d.storedName || 'ملف' }}@if (d.date) { — {{ d.date | day }} }</li> }
      </ul>
      <p class="muted" style="font-size:12px;margin:4px 0 0;">الملفات دي متخزّنة على جهاز سطح المكتب، وبتتفتح من نسخة سطح المكتب.</p>
    }`,
})
export class AttachmentsPanelComponent {
  private readonly http = inject(HttpClient);
  readonly collection = input.required<string>();
  readonly recordId = input.required<string>();
  readonly canEdit = input(false);
  /** مرفقات الواجهة القديمة المتخزّنة جوه السجل نفسه (record.attachments — مسار على جهاز سطح المكتب): عرض بس (UAT 7.4 L11) */
  readonly legacyDocs = input<{ id?: string; name?: string; storedName?: string; date?: string }[]>([]);
  readonly preview = signal<PreviewDoc | null>(null);
  readonly accept = DOC_ACCEPT;
  readonly versions = signal<Attachment[]>([]); readonly error = signal('');
  constructor() { effect(() => { this.recordId(); void this.load(); }); }
  private params() { return new HttpParams().set('collection', this.collection()).set('recordId', this.recordId()); }
  async load() {
    try { this.versions.set(await firstValueFrom(this.http.get<Attachment[]>('/api/attachments/versions', { params: this.params() }))); this.error.set(''); }
    catch (e) { this.error.set(errorMessage(e, 'تعذر تحميل المرفقات')); }
  }
  async upload(ev: Event, replaces?: string) {
    const el = ev.target as HTMLInputElement; const file = el.files?.[0]; el.value = '';
    if (!file) return;
    const bad = fileProblem(file); // فحص مبدئي، والسيرفر هو الحكم
    if (bad) { this.error.set(bad); return; }
    try { await uploadFile(this.http, this.collection(), this.recordId(), file, replaces); await this.load(); }
    catch (e) { this.error.set(errorMessage(e, 'تعذر رفع الملف')); }
  }
  async download(a: Attachment) { try { await downloadFile(this.http, a.id, a.filename); } catch (e) { this.error.set(errorMessage(e, 'تعذر التنزيل')); } }
  canView(a: Attachment) { return !!previewMime(a.kind); }
  /** النافذة بتتفتح على الإصدار اللي اتداس عليه، ومعاه باقي إصدارات نفس المستند */
  view(a: Attachment) {
    const root = (x: Attachment) => x.versionOf ?? x.id, last = this.versions().find((x) => !x.supersededAt && root(x) === root(a)) ?? a;
    this.preview.set({ ...last, openId: a.id, collection: this.collection(), recordId: this.recordId(), canEdit: this.canEdit() });
  }
}
