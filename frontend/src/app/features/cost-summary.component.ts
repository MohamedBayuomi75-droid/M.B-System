import { Component, computed, input, output } from '@angular/core';

export interface CostSummaryItem { id: string; label: string; icon?: string; count: number; total: number | string }

/**
 * ملخص محاسبي لصفحتي المصاريف والتكاليف: الإجمالي، وتوزيع الفئات بنسبة من الإجمالي، وأكبر فئة.
 * بيعرض بس أرقام جاية من السيرفر (مفيش حساب مالي هنا — النسب للعرض)؛ والضغط على صف بيدخّل الفئة زي اللوحة بالظبط.
 */
@Component({
  selector: 'app-cost-summary',
  template: `
    <section class="csum" [attr.id]="idPrefix() + 'Summary'">
      <div class="csum-kpis">
        <div class="csum-kpi csum-main"><div class="csum-lbl">{{ grandLabel() }}</div><div class="csum-num" [attr.id]="idPrefix() + 'Grand'">{{ money(grand()) }}</div></div>
        <div class="csum-kpi"><div class="csum-lbl">{{ countLabel() }}</div><div class="csum-num">{{ (total() ?? records()).toLocaleString('ar-EG') }}</div></div>
        <div class="csum-kpi"><div class="csum-lbl">أكبر فئة</div><div class="csum-num csum-small">{{ top()?.label || '—' }}</div>@if (top(); as t) { <div class="csum-sub">{{ pct(t.total) }}% من الإجمالي</div> }</div>
        <div class="csum-kpi"><div class="csum-lbl">فئات فيها حركة</div><div class="csum-num">{{ active().length }} من {{ items().length }}</div></div>
      </div>
      <table class="csum-table" [attr.id]="idPrefix() + 'Split'">
        <thead><tr><th>الفئة</th><th>{{ countLabel() === 'عدد السجلات' ? 'السجلات' : 'مشاريع' }}</th><th>الإجمالي</th><th>النسبة من الإجمالي</th></tr></thead>
        <tbody>
          @for (it of items(); track it.id) {
            <tr [class.csum-zero]="!+it.total" (click)="pick.emit(it.id)" tabindex="0" (keydown.enter)="pick.emit(it.id)">
              <td>{{ it.icon }} {{ it.label }}</td><td>{{ it.count.toLocaleString('ar-EG') }}</td><td class="csum-amt">{{ money(it.total) }}</td>
              <td><div class="csum-bar"><span [style.width.%]="pct(it.total)"></span></div><small>{{ pct(it.total) }}%</small></td>
            </tr>
          }
        </tbody>
      </table>
      <ng-content />
    </section>
  `,
  styles: [`
    .csum { background: var(--paper, #fff); border: 1px solid var(--line, #e3dccb); border-radius: 14px; padding: 16px; margin-bottom: 18px; }
    .csum-kpis { display: grid; grid-template-columns: 2fr 1fr 1.4fr 1fr; gap: 10px; margin-bottom: 14px; }
    @media (max-width: 760px) { .csum-kpis { grid-template-columns: 1fr 1fr; } }
    .csum-kpi { background: var(--paper-2, #f7f3e8); border-radius: 10px; padding: 10px 12px; }
    .csum-main { background: var(--ink, #2b2118); color: #fff; }
    .csum-main .csum-lbl { color: rgba(255,255,255,.75); }
    .csum-lbl { font-size: 12px; color: var(--ink-soft, #6b6254); }
    .csum-num { font-size: 20px; font-weight: 800; margin-top: 2px; }
    .csum-small { font-size: 16px; }
    .csum-sub { font-size: 11.5px; color: var(--ink-soft, #6b6254); }
    .csum-table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
    .csum-table th { text-align: start; font-weight: 700; color: var(--ink, #2b2118) !important; background: var(--paper-2, #f7f3e8) !important; padding: 6px 8px; border-bottom: 1px solid var(--line, #e3dccb); }
    .csum-table td { padding: 8px; border-bottom: 1px solid var(--line-soft, #efe9d9); vertical-align: middle; }
    .csum-table tbody tr { cursor: pointer; }
    .csum-table tbody tr:hover, .csum-table tbody tr:focus { background: var(--paper-2, #f7f3e8); outline: none; }
    .csum-zero { color: var(--ink-soft, #6b6254); }
    .csum-amt { font-variant-numeric: tabular-nums; font-weight: 700; white-space: nowrap; }
    .csum-bar { height: 8px; background: var(--paper-2, #efe9d9); border-radius: 6px; overflow: hidden; min-width: 90px; }
    .csum-bar span { display: block; height: 100%; background: var(--accent, #2f6f4e); border-radius: 6px; }
  `],
})
export class CostSummaryComponent {
  readonly items = input.required<CostSummaryItem[]>();
  readonly grand = input.required<number | string>();
  readonly grandLabel = input('إجمالي التكلفة');
  readonly idPrefix = input('cs');
  readonly countLabel = input('عدد السجلات');
  readonly total = input<number | null>(null);
  readonly pick = output<string>();
  readonly records = computed(() => this.items().reduce((s, i) => s + (Number(i.count) || 0), 0));
  readonly active = computed(() => this.items().filter((i) => Number(i.total) > 0 || Number(i.count) > 0));
  readonly top = computed(() => { const t = [...this.items()].sort((a, b) => Number(b.total) - Number(a.total))[0]; return t && Number(t.total) > 0 ? t : null; });
  // نسبة العرض بس: الإجمالي الأساسي جاي من السيرفر (الفئات ممكن تتجمع أقل من الإجمالي لو فيه مصادر تانية)
  pct(v: number | string) { const g = Number(this.grand()) || 0; return g > 0 ? Math.min(100, Math.round((Number(v) / g) * 1000) / 10) : 0; }
  money(v: number | string) { return `${(Number(v) || 0).toLocaleString('ar-EG', { maximumFractionDigits: 2 })} ج.م`; }
}
