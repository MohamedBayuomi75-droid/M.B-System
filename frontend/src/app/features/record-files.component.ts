import { Component, input, signal } from '@angular/core';
import { DOC_ACCEPT, fileProblem, sizeText } from '../core/document-files';
import { AttachmentsPanelComponent } from './attachments-panel.component';

/**
 * مرفقات نوافذ الإدخال. السجل الجديد: زر «إضافة مرفقات» بيجمّع ملفات (أكتر من ملف) في `files` وبتترفع بعد الحفظ بـ uploadAll.
 * السجل المحفوظ (`recordId`): لوحة المرفقات بالإصدارات نفسها. من غير صلاحية تعديل الصفحة الزر مابيظهرش (السيرفر بيرفض الرفع).
 */
@Component({
  selector: 'app-record-files',
  imports: [AttachmentsPanelComponent],
  styles: [`
    :host { display: block; margin-top: 14px; }
    .rf-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; } .rf-bar small { color: var(--ink-soft); font-size: 12.5px; }
    .rf-list { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: 8px; }
    .rf-list li { display: inline-flex; align-items: center; gap: 8px; max-width: 100%; padding: 4px 10px; border: 1px solid var(--line); border-radius: 8px; background: var(--paper); font-size: 13px; }
    .rf-list span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .rf-list button { border: 0; background: none; color: var(--debt, #b42318); font-size: 16px; line-height: 1; cursor: pointer; padding: 4px; }
  `],
  template: `
    @if (recordId(); as id) {
      <app-attachments [collection]="collection()" [recordId]="id" [canEdit]="canEdit()" />
    } @else if (canEdit()) {
      <div class="rf-bar">
        <button type="button" class="btn btn-outline btn-sm rf-add" (click)="pick.click()">📎 إضافة مرفقات</button>
        <input #pick type="file" hidden multiple [id]="inputId()" [accept]="accept" (change)="add($event)" />
        <small class="rf-count">{{ files().length ? files().length === 1 ? 'ملف واحد هيترفع مع الحفظ' : 'عدد الملفات ' + files().length + ' — هتترفع مع الحفظ' : 'صورة أو PDF أو Word أو Excel، ممكن أكتر من ملف' }}</small>
      </div>
      @if (error()) { <div class="err" role="alert">{{ error() }}</div> }
      @if (files().length) {
        <ul class="rf-list">@for (f of files(); track f) { <li><span>{{ f.name }}</span><small>{{ size(f.size) }}</small><button type="button" title="شيل الملف" [attr.aria-label]="'شيل ' + f.name" (click)="remove($index)">×</button></li> }</ul>
      }
    }`,
})
export class RecordFilesComponent {
  readonly collection = input.required<string>();
  readonly recordId = input<string | null | undefined>('');
  /** مصفوفة الملفات في فورم الصفحة نفسها: بتتعدّل مكانها */
  readonly files = input<File[]>([]);
  readonly canEdit = input(false);
  readonly inputId = input('rfFiles');
  readonly error = signal('');
  readonly accept = DOC_ACCEPT; readonly size = sizeText;
  add(ev: Event): void {
    const el = ev.target as HTMLInputElement, picked = [...(el.files ?? [])]; el.value = '';
    const bad: string[] = [];
    for (const f of picked) { const why = fileProblem(f); if (why) bad.push(`${f.name}: ${why}`); else if (!this.files().some((x) => x.name === f.name && x.size === f.size && x.lastModified === f.lastModified)) this.files().push(f); }
    this.error.set(bad.join(' — '));
  }
  remove(i: number): void { this.files().splice(i, 1); this.error.set(''); }
}
