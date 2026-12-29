import { afterNextRender, Component, computed, ElementRef, inject, input, OnDestroy, signal } from '@angular/core';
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
    <button type="button" class="btn btn-outline btn-sm btn-doc-attach" [attr.data-id]="recordId()" title="المرفقات" aria-label="المرفقات" (click)="open.set(true)">📎</button>
    @if (open()) {
      <div class="modal-overlay arc-modal doc-attach-modal" (click)="open.set(false)">
        <div class="modal arc-narrow" role="dialog" aria-modal="true" aria-label="مرفقات المستند" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>مرفقات المستند</h3><button type="button" class="modal-close" aria-label="إغلاق" (click)="open.set(false)">×</button></div>
          <div class="modal-body"><app-attachments [collection]="collection()" [recordId]="recordId()" [canEdit]="canEdit()" /></div>
          <div class="modal-footer"><button type="button" class="btn btn-outline doc-attach-close" (click)="open.set(false)">إغلاق</button></div>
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
      @if (layout() && table()) {
        <button type="button" class="btn btn-outline btn-sm pt-layout" title="إظهار/إخفاء الأعمدة" (click)="toggleLayout()">⚙️ الأعمدة</button>
        @if (layoutOpen()) {
          <span class="pt-layout-panel" style="display:inline-flex;flex-direction:column;gap:2px;position:absolute;z-index:30;background:#fff;border:1px solid #ccc;border-radius:6px;padding:8px;box-shadow:0 4px 14px rgba(0,0,0,.15);">
            @for (c of cols(); track c.i) { <label style="font-size:12px;white-space:nowrap;"><input type="checkbox" class="pt-col" [checked]="!c.hidden" (change)="setCol(c.i, $any($event.target).checked)"> {{ c.label }}</label> }
            <button type="button" class="btn btn-outline btn-sm pt-layout-reset" (click)="resetLayout()">الأصلي</button>
          </span>
        }
      }
      @if (err()) { <small style="color:#b91c1c;">{{ err() }}</small> }
    </span>`,
})
export class PageToolsComponent implements OnDestroy {
  /** تعديل التخطيط (باك لوج #2): مفتاح تفضيل الأعمدة للجدول — تفضيل عرض بس بيتخزّن في المتصفح، ومابيأثرش على أي بيانات */
  readonly layout = input('');
  readonly layoutOpen = signal(false);
  readonly cols = signal<{ i: number; label: string; hidden: boolean }[]>([]);
  private readonly host = inject(ElementRef);
  private mo?: MutationObserver;
  private lsKey = computed(() => `tblLayout:${this.layout()}`);
  private hiddenSet(): Set<number> { try { return new Set<number>(JSON.parse(localStorage.getItem(this.lsKey()) || '[]')); } catch { return new Set(); } }
  private saveHidden(s: Set<number>) { try { if (s.size) localStorage.setItem(this.lsKey(), JSON.stringify([...s])); else localStorage.removeItem(this.lsKey()); } catch { /* التخزين مش متاح: التفضيل لجلسة الصفحة بس */ } }
  private tableEl() { return document.querySelector(this.table()) as HTMLTableElement | null; }
  /** بيطبّق الأعمدة المخفية على الرأس والصفوف (عمود فيه رأس فاضي — زي الإجراءات — مابيتخفيش أبداً) */
  applyLayout() {
    const t = this.tableEl(); if (!t) return;
    const hidden = this.hiddenSet();
    const ths = Array.from(t.querySelectorAll('thead th'));
    ths.forEach((th, i) => th.classList.toggle('col-hidden', hidden.has(i) && !!(th.textContent ?? '').trim()));
    t.querySelectorAll('tbody tr').forEach((tr) => { if (tr.children.length === ths.length) Array.from(tr.children).forEach((td, i) => td.classList.toggle('col-hidden', ths[i].classList.contains('col-hidden'))); });
    this.cols.set(ths.map((th, i) => ({ i, label: (th.textContent ?? '').trim(), hidden: th.classList.contains('col-hidden') })).filter((c) => c.label));
  }
  private watch() {
    const t = this.tableEl();
    this.applyLayout();
    if (t && !this.mo) { this.mo = new MutationObserver(() => this.applyLayout()); this.mo.observe(t, { childList: true, subtree: true }); }
  }
  constructor() { afterNextRender(() => { if (this.layout() && this.table()) setTimeout(() => this.watch(), 300); }); }
  toggleLayout() { const open = !this.layoutOpen(); this.layoutOpen.set(open); if (open) this.watch(); }
  setCol(i: number, show: boolean) { const s = this.hiddenSet(); if (show) s.delete(i); else s.add(i); this.saveHidden(s); this.applyLayout(); }
  resetLayout() { this.saveHidden(new Set()); this.applyLayout(); }
  ngOnDestroy() { this.mo?.disconnect(); }

  readonly spec = input<ToolsSpec | null>(null);
  /** قايمة بصفحات من السيرفر: بتجيب كل الصفوف وقت التصدير، مش الصفحة المعروضة بس */
  readonly all = input<(() => Promise<ToolsSpec>) | null>(null);
  /** بديل: selector لجدول معروض (التصدير بيطابق اللي على الشاشة، من غير أي حساب في الواجهة). */
  readonly table = input('');
  readonly title = input('تقرير');
  readonly file = input('تقرير.xlsx');
  readonly err = signal('');
  async xlsx() {
    try {
      const s = this.table() ? this.fromTable() : (await this.all()?.()) ?? this.spec(); if (!s) return;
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
    const keep = ths.map((th, i) => ((th.textContent ?? '').trim() && !th.classList.contains('col-hidden') ? i : -1)).filter((i) => i >= 0);
    const head = keep.map((i) => (ths[i].textContent ?? '').trim());
    const rows = Array.from(t.querySelectorAll('tbody tr')).map((tr) => Array.from(tr.children))
      .filter((c) => c.length === ths.length).map((c) => keep.map((i) => (((c[i] as HTMLElement).innerText ?? c[i].textContent) ?? '').replace(/\s+/g, ' ').trim()));
    return { title: this.title(), file: this.file(), head, rows };
  }
  print() { window.print(); }
}
