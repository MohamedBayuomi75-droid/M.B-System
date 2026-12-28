import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { DOC_ACCEPT, fileProblem, MAX_FILE_MB, sizeText, uploadFile } from '../core/document-files';
import { fmtDate } from '../core/legacy-format';
import { errorMessage } from '../core/session.service';
import { ArchiveDoc, FolderTarget } from './archive.shared';
import { MbOption, MbSelectComponent } from './mb-select.component';

/** نافذة المستند: رفع جديد على مكان من أماكن المجلد، أو تعديل بيانات مستند موجود (الملف نفسه بيتغيّر بإصدار أحدث من المعاينة) */
@Component({
  selector: 'app-doc-form',
  imports: [FormsModule, MbSelectComponent],
  template: `
    <div class="modal-overlay arc-modal" id="docForm" (click)="closed.emit()">
      <div class="modal arc-narrow" role="dialog" aria-modal="true" [attr.aria-label]="heading()" (click)="$event.stopPropagation()">
        <div class="modal-header"><h3>{{ heading() }}</h3><button type="button" class="modal-close" aria-label="إغلاق" (click)="closed.emit()">×</button></div>
        <div class="modal-body">
          @if (error()) { <div class="alert alert-danger" id="docFormError">{{ error() }}</div> }
          <div class="arc-form">
            @if (!doc() && targets().length > 1) {
              <label class="arc-f arc-full"><span>مكان الحفظ *</span><mb-select inputId="docTarget" ariaLabel="مكان الحفظ" [options]="choices()" [(ngModel)]="target" /></label>
            }
            @if (!doc()) {
              <label class="arc-f arc-full"><span>الملف *</span>
                <span class="arc-file"><span class="btn btn-outline btn-sm">اختيار ملف</span><span id="docFileName">@if (file(); as x) { <bdi>{{ x.name }}</bdi> — <bdi dir="ltr">{{ size(x.size) }}</bdi> } @else { PDF أو صورة أو Word أو Excel — لحد {{ max }}MB }</span></span>
                <input type="file" class="arc-hidden" id="docFile" [accept]="accept" (change)="pick($event)" /></label>
            }
            <label class="arc-f"><span>اسم المستند</span><input type="text" class="input" id="docTitle" maxlength="200" [(ngModel)]="f.title" /></label>
            <label class="arc-f"><span>نوع المستند</span><input type="text" class="input" id="docType" maxlength="80" list="docTypeList" [(ngModel)]="f.docType" />
              <datalist id="docTypeList">@for (t of types(); track t) { <option [value]="t"></option> }</datalist></label>
            <label class="arc-f"><span>تاريخ الإصدار</span><input type="date" class="input gx-date" id="docIssue" [attr.data-text]="text(f.issueDate)" [(ngModel)]="f.issueDate" /></label>
            <label class="arc-f"><span>تاريخ الانتهاء</span><input type="date" class="input gx-date" id="docExpiry" [attr.data-text]="text(f.expiryDate)" [(ngModel)]="f.expiryDate" /></label>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline" (click)="closed.emit()">إلغاء</button>
          <button type="button" class="btn btn-primary" id="docSave" [disabled]="busy()" (click)="save()">{{ busy() ? 'جاري الحفظ…' : 'حفظ' }}</button>
        </div>
      </div>
    </div>`,
})
export class DocumentFormComponent implements OnInit {
  private readonly http = inject(HttpClient);
  readonly doc = input<Pick<ArchiveDoc, 'id' | 'docNo' | 'title' | 'docType' | 'issueDate' | 'expiryDate'> | null>(null);
  readonly targets = input<FolderTarget[]>([]);
  readonly types = input<string[]>([]);
  readonly closed = output<void>();
  readonly saved = output<string | null>();
  readonly accept = DOC_ACCEPT; readonly max = MAX_FILE_MB; readonly size = sizeText;
  readonly heading = computed(() => (this.doc() ? `بيانات المستند ${this.doc()!.docNo ?? ''}` : 'رفع مستند'));
  readonly choices = computed<MbOption[]>(() => this.targets().map((t, i) => ({ value: String(i), label: t.label })));
  readonly file = signal<File | null>(null); readonly error = signal(''); readonly busy = signal(false);
  /** المستند اترفع والبيانات لسه: المحاولة التانية بتكمّل البيانات بس */
  private uploaded: { id: string; docNo: string | null } | null = null;
  target = '0'; f = { title: '', docType: '', issueDate: '', expiryDate: '' };

  ngOnInit() { const d = this.doc(); if (d) this.f = { title: d.title ?? '', docType: d.docType ?? '', issueDate: d.issueDate ?? '', expiryDate: d.expiryDate ?? '' }; }
  text(v: string) { return fmtDate(v) || 'يوم/شهر/سنة'; }
  pick(ev: Event) { const file = (ev.target as HTMLInputElement).files?.[0] ?? null; this.error.set(file ? fileProblem(file) : ''); this.file.set(file); }

  async save() {
    const d = this.doc(), f = this.f, file = this.file();
    if (!d && !file) { this.error.set('اختار الملف الأول'); return; }
    const bad = file ? fileProblem(file) : ''; if (bad) { this.error.set(bad); return; }
    if (f.issueDate && f.expiryDate && f.expiryDate < f.issueDate) { this.error.set('تاريخ الانتهاء قبل تاريخ الإصدار'); return; }
    this.busy.set(true); this.error.set('');
    try {
      let id = d?.id ?? this.uploaded?.id, docNo = d?.docNo ?? this.uploaded?.docNo ?? null;
      if (!id) {
        const t = this.targets()[Number(this.target)];
        const recordId = t.recordId ?? (await this.activate(t));
        const x = await uploadFile(this.http, t.collection, recordId, file!);
        this.uploaded = x; id = x.id; docNo = x.docNo;
      }
      const body = { title: f.title.trim() || null, docType: f.docType.trim() || null, issueDate: f.issueDate || null, expiryDate: f.expiryDate || null };
      if (d || Object.values(body).some(Boolean)) await firstValueFrom(this.http.patch(`/api/v1/documents/${id}`, body));
      this.saved.emit(docNo);
    } catch (e) { this.error.set((this.uploaded ? 'الملف اترفع، بس بياناته لسه: ' : '') + errorMessage(e, 'تعذر الحفظ')); } finally { this.busy.set(false); }
  }
  /** مجلد المخزن بيتفعّل أول مرة بيترفع عليه مستند */
  private async activate(t: FolderTarget): Promise<string> {
    return (await firstValueFrom(this.http.post<{ id: string }>('/api/v1/archive-hub/warehouses/folders', { board: 'loc', autoKey: t.autoKey }))).id;
  }
}
