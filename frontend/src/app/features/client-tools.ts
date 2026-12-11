import { Component, input, signal } from '@angular/core';
import { exportReport, xn } from '../core/report-export';
import { AttachmentsPanelComponent } from './attachments-panel.component';

/**
 * أدوات مشتركة لصفحات العملاء (13م.7أ): مرفقات المستند (زرار + نافذة بلوحة المرفقات بالإصدارات) وتصدير Excel وطباعة الصفحة.
 * الأرقام المالية بتتجاب من السيرفر كنص بـ 6 خانات، والتصدير بيحوّلها لأرقام خلية بس (مفيش حساب في الواجهة).
 */
@Component({
  selector: 'app-doc-attach',
  imports: [AttachmentsPanelComponent],
  template: `
    <button type="button" class="btn btn-outline btn-sm btn-doc-attach" [attr.data-id]="recordId()" title="المرفقات" (click)="open.set(true)">📎</button>
    @if (open()) {
      <div class="modal-overlay doc-attach-modal" (click)="open.set(false)">
        <div class="modal" style="max-width:560px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>مرفقات المستند</h3><button type="button" class="modal-close" (click)="open.set(false)">×</button></div>
          <div class="modal-body"><app-attachments [collection]="collection()" [recordId]="recordId()" [canEdit]="canEdit()" /></div>
        </div>
      </div>
    }`,
})
export class DocAttachComponent {
  readonly collection = input.required<string>();
  readonly recordId = input.required<string>();
  readonly canEdit = input(false);
  readonly open = signal(false);
}

export interface ToolsSpec { title: string; file: string; head: string[]; rows: unknown[][]; numCols?: number[]; total?: unknown[] }

@Component({
  selector: 'app-page-tools',
  template: `
    <span class="page-tools no-print">
      <button type="button" class="btn btn-outline btn-sm pt-xlsx" [disabled]="!spec()?.rows?.length" (click)="xlsx()">📊 Excel</button>
      <button type="button" class="btn btn-outline btn-sm pt-print" (click)="print()">🖨️ طباعة</button>
      @if (err()) { <small style="color:#b91c1c;">{{ err() }}</small> }
    </span>`,
})
export class PageToolsComponent {
  readonly spec = input<ToolsSpec | null>(null);
  readonly err = signal('');
  async xlsx() {
    const s = this.spec(); if (!s) return;
    const nums = new Set(s.numCols ?? []);
    try {
      await exportReport({ title: s.title, sheet: s.title.slice(0, 30), file: s.file, head: s.head, rows: s.rows.map((r) => r.map((v, i) => (nums.has(i) ? xn(v) : v))), total: s.total, wide: [1] });
      this.err.set('');
    } catch { this.err.set('تعذّر التصدير'); }
  }
  print() { window.print(); }
}
