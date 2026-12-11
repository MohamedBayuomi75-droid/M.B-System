import { Component, input, signal } from '@angular/core';
import { buildRows, exportReport } from '../core/report-export';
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
      <button type="button" class="btn btn-outline btn-sm pt-xlsx" [disabled]="!table() && !spec()?.rows?.length" (click)="xlsx()">📊 Excel</button>
      <button type="button" class="btn btn-outline btn-sm pt-print" (click)="print()">🖨️ طباعة</button>
      @if (err()) { <small style="color:#b91c1c;">{{ err() }}</small> }
    </span>`,
})
export class PageToolsComponent {
  readonly spec = input<ToolsSpec | null>(null);
  /** بديل: selector لجدول معروض (التصدير بيطابق اللي على الشاشة، من غير أي حساب في الواجهة). */
  readonly table = input('');
  readonly title = input('تقرير');
  readonly file = input('تقرير.xlsx');
  readonly err = signal('');
  async xlsx() {
    const s = this.table() ? this.fromTable() : this.spec(); if (!s) return;
    try {
      // باك لوج #7: الأرقام خلايا رقمية حقيقية (SUM) بدقتها العشرية، والأكواد والتليفونات بتفضل نص
      const b = buildRows(s.head, s.rows, s.numCols);
      const tot = s.total ? buildRows(s.head, [s.total], s.numCols).rows[0] : undefined;
      await exportReport({ title: s.title, sheet: s.title.slice(0, 30), file: s.file, head: s.head, rows: b.rows, total: tot, wide: [1], decimals: b.decimals });
      this.err.set('');
    } catch { this.err.set('تعذّر التصدير'); }
  }
  private fromTable(): ToolsSpec | null {
    const t = document.querySelector(this.table()) as HTMLTableElement | null; if (!t) return null;
    const ths = Array.from(t.querySelectorAll('thead th'));
    const keep = ths.map((th, i) => ((th.textContent ?? '').trim() ? i : -1)).filter((i) => i >= 0);
    const head = keep.map((i) => (ths[i].textContent ?? '').trim());
    const rows = Array.from(t.querySelectorAll('tbody tr')).map((tr) => Array.from(tr.children))
      .filter((c) => c.length === ths.length).map((c) => keep.map((i) => (((c[i] as HTMLElement).innerText ?? c[i].textContent) ?? '').replace(/\s+/g, ' ').trim()));
    return { title: this.title(), file: this.file(), head, rows };
  }
  print() { window.print(); }
}
