import { HttpClient } from '@angular/common/http';
import { Component, inject, input, OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { errorMessage } from '../core/session.service';

/** `id` فاضي = مجلد جديد في اللوحة، ومعاه = إعادة تسمية */
export interface FolderDraft { hub: string; board?: string; id?: string; name: string; code: string }

/** نافذة المجلد اليدوي في أرشيف المخازن والحسابات: إنشاء أو إعادة تسمية */
@Component({
  selector: 'app-archive-folder-form',
  imports: [FormsModule],
  template: `
    <div class="modal-overlay arc-modal" id="folderForm">
      <div class="modal arc-narrow" role="dialog" aria-modal="true" [attr.aria-label]="heading()">
        <div class="modal-header"><h3>{{ heading() }}</h3><button type="button" class="modal-close" aria-label="إغلاق" (click)="closed.emit()">×</button></div>
        <div class="modal-body">
          @if (error()) { <div class="alert alert-danger" id="folderError">{{ error() }}</div> }
          <div class="arc-form">
            <label class="arc-f"><span>اسم المجلد *</span><input type="text" class="input" id="folderName" maxlength="120" [(ngModel)]="name" (keydown.enter)="save()" /></label>
            <label class="arc-f"><span>الكود</span><input type="text" class="input" id="folderCode" maxlength="40" [(ngModel)]="code" (keydown.enter)="save()" /></label>
          </div>
        </div>
        <div class="modal-footer"><button type="button" class="btn btn-primary" id="folderSave" [disabled]="busy()" (click)="save()">{{ busy() ? 'جاري الحفظ…' : 'حفظ' }}</button></div>
      </div>
    </div>`,
})
export class ArchiveFolderFormComponent implements OnInit {
  private readonly http = inject(HttpClient);
  readonly draft = input.required<FolderDraft>();
  readonly closed = output<void>();
  readonly saved = output<{ id: string; name: string }>();
  readonly error = signal(''); readonly busy = signal(false);
  name = ''; code = '';
  heading() { return this.draft().id ? 'إعادة تسمية المجلد' : 'مجلد جديد'; }
  ngOnInit() { this.name = this.draft().name; this.code = this.draft().code; }
  async save() {
    if (this.busy()) return;
    const d = this.draft(), name = this.name.trim(), code = this.code.trim(), api = `/api/v1/archive-hub/${d.hub}/folders`;
    if (!name) { this.error.set('اكتب اسم المجلد'); return; }
    this.busy.set(true); this.error.set('');
    try { this.saved.emit(await firstValueFrom(d.id ? this.http.patch<{ id: string; name: string }>(`${api}/${d.id}`, { name, code }) : this.http.post<{ id: string; name: string }>(api, { board: d.board, name, code }))); }
    catch (e) { this.error.set(errorMessage(e, 'تعذر الحفظ')); } finally { this.busy.set(false); }
  }
}
