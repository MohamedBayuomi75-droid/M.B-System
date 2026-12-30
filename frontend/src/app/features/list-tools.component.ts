import { Component, input, signal } from '@angular/core';
import { printReport } from '../core/print-doc';
import { buildRows, exportReport } from '../core/report-export';

export interface ListSheet { head: string[]; rows: string[][]; numCols?: number[] }

/** زرارين Excel وطباعة لأي قايمة: الصفوف بتتجاب كلها وقت الضغط، مش الصفحة المعروضة بس */
@Component({
  selector: 'app-list-tools',
  styles: ':host { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 8px; }',
  template: `
    <button type="button" class="btn btn-outline btn-sm" id="listXlsx" [disabled]="busy()" (click)="run('xlsx')">Excel</button>
    <button type="button" class="btn btn-outline btn-sm" id="listPrint" [disabled]="busy()" (click)="run('print')">طباعة</button>
    @if (error()) { <span class="arc-tag" data-expiry="expired" role="alert">{{ error() }}</span> }`,
})
export class ListToolsComponent {
  readonly title = input.required<string>();
  readonly sheet = input.required<() => Promise<ListSheet> | ListSheet>();
  readonly busy = signal(false); readonly error = signal('');
  async run(how: 'xlsx' | 'print') {
    this.busy.set(true); this.error.set('');
    try {
      const s = await this.sheet()(), title = this.title();
      if (how === 'print') printReport({ title, sections: [{ title: `${s.rows.length} صف`, head: s.head, rows: s.rows }] });
      else { const b = buildRows(s.head, s.rows, s.numCols ?? []); await exportReport({ title, sheet: title.slice(0, 30), file: `${title.replace(/[\\/:*?"<>|\s]+/g, '-')}.xlsx`, head: s.head, rows: b.rows, wide: [0], decimals: b.decimals }); }
    } catch { this.error.set(how === 'print' ? 'تعذّرت الطباعة' : 'تعذّر التصدير'); } finally { this.busy.set(false); }
  }
}
