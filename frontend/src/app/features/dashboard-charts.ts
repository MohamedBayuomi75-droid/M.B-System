import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';

type P = any; // eslint-disable-line @typescript-eslint/no-explicit-any
export interface MonthPoint { key: string; label: string; current: boolean; cost: number | null; invoices: number | null; attendance: number | null }

const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
/** عرض بس: الأرقام هنا للرسم (أطوال الأعمدة)، والحساب كله في السيرفر */
const short = (n: number) => {
  const f = (x: number) => x.toLocaleString('ar-EG', { maximumFractionDigits: 2 });
  return Math.abs(n) >= 1_000_000 ? `${f(n / 1_000_000)} مليون` : Math.abs(n) >= 1000 ? `${f(n / 1000)} ألف` : f(n);
};
const val = (v: unknown) => (v === undefined || v === null || v === '' ? null : Number(v));
/** لون ثابت لكل بند تكلفة (باليتة متفحوصة بالترتيب ده)، والباقي «أخرى» */
interface Bar { id: string; label: string; value: number; text: string; pct: number; tone?: string; dim?: boolean; show?: boolean; path?: string; qp?: Record<string, string> }
const bars = (list: Omit<Bar, 'pct'>[], max?: number): Bar[] => {
  const top = max ?? Math.max(0, ...list.map((x) => x.value));
  return list.map((x) => ({ ...x, pct: top > 0 ? Math.max(x.value > 0 ? 2 : 0, Math.min(100, (x.value / top) * 100)) : 0 }));
};

const monthRange = (key: string, today: string): Record<string, string> => {
  const [y, m] = key.split('-').map(Number);
  const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { from: `${key}-01`, to: end > today ? today : end };
};

/** رسوم اللوحة: اتجاه آخر 6 شهور، وتوزيع التكلفة، وأكبر الموردين، وموقف المشاريع. كل رسمة بتظهر لو السيرفر رجّع بياناتها لصلاحياتك */
/** كاش الشهور الفايتة للرسمة والكروت الصغيرة (على مستوى الجلسة) */
const PAST = new Map<string, { t: number; v: P }>();

@Component({
  selector: 'app-dash-charts',
  imports: [RouterLink],

  template: `
    <div class="ch-grid">
      @if (show('cost') && monthBars().length) {
        <section class="ch" data-chart="months">
          <h3>📈 تكلفة المشاريع آخر 6 شهور</h3>
          <div class="ch-cols">
            @for (b of monthBars(); track b.id; let i = $index) {
              <a class="ch-col" [title]="b.label + ': ' + b.text + ' — افتح تقرير الشهر'" routerLink="/reports/projects" [queryParams]="b.qp">
                <span class="ch-val" [class.on]="b.show">{{ b.text }}</span>
                <i [class.dim]="b.dim" [style.height.%]="b.pct" [style.animation-delay.ms]="i * 70"></i>
                <small>{{ b.label }}</small>
              </a>
            }
          </div>
          <details><summary>الأرقام في جدول</summary><table class="data-table"><tbody>@for (b of monthBars(); track b.id) { <tr><td>{{ b.label }}</td><td>{{ b.text }} ج.م</td></tr> }</tbody></table></details>
        </section>
      }
      @if (show('proj') && stageBars().length) { <section class="ch" data-chart="stages"><h3>🧭 المشاريع في أنهي مرحلة</h3>
        @for (b of stageBars(); track b.id; let i = $index) { <a class="ch-row" [title]="b.label + ': ' + b.text + ' — افتح مشاريع المرحلة'" routerLink="/projects" [queryParams]="b.qp"><span>{{ b.label }}</span><span class="ch-track"><i [style.width.%]="b.pct" [style.animation-delay.ms]="i * 70"></i></span><b>{{ b.text }}</b></a> }
      </section> }
      @if (show('stock') && catBars().length) { <section class="ch" data-chart="categories"><h3>💎 قيمة المخزون حسب الفئة</h3>
        @for (b of catBars(); track b.id) { <a class="ch-row" routerLink="/warehouses/inventory"><span>{{ b.label }}</span><span class="ch-track"><i [style.width.%]="b.pct"></i></span><b>{{ b.text }} ج.م</b></a> }
      </section> }
    </div>`,
  styles: [`
    .ch-grid { display: flex; flex-wrap: wrap; gap: 12px; margin-bottom: 16px; }
    .ch-grid:empty { display: none; }
    .ch { flex: 1 1 min(360px, 100%); background: #fff; border: 1px solid #e6dfd3; border-radius: 12px; padding: 14px 16px; animation: chIn .7s cubic-bezier(.4, 0, .2, 1) both; min-width: 0; }
    .ch h3 { margin: 0 0 10px; font-size: 15px; }
    .ch-cols { display: flex; gap: 10px; align-items: flex-end; height: 170px; }
    .ch-col { color: inherit; text-decoration: none; flex: 1; height: 100%; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; gap: 4px; min-width: 0; }
    .ch-col i { display: block; width: 100%; max-width: 34px; background: #d97757; border-radius: 4px 4px 0 0; transform-origin: bottom; animation: chRise .7s ease-out 0s both !important; transition: filter .15s ease; }
    .ch-col i.dim { background: #ecc3b2; }
    .ch-col:hover i { filter: brightness(.9); }
    .ch-val { font-size: 11px; color: #2b2620; opacity: 0; white-space: nowrap; transition: opacity .15s ease; }
    .ch-val.on, .ch-col:hover .ch-val { opacity: 1; }
    .ch small { font-size: 11px; color: #7a6f62; white-space: nowrap; }
    @keyframes chSpin { from { opacity: 0; transform: rotate(-90deg); } }
    .ch-row { display: grid; grid-template-columns: minmax(90px, 1.2fr) 2fr auto; gap: 10px; align-items: center; font-size: 13px; padding: 5px 4px; color: inherit; text-decoration: none; border-radius: 8px; }
    .ch-row:hover { background: #fbf8f3; }
    .ch-row b { font-size: 12px; white-space: nowrap; }
    .ch-track { height: 8px; border-radius: 4px; background: #f1ebe2; overflow: hidden; }
    .ch-track i { display: block; height: 100%; border-radius: 4px; background: #d97757; transform-origin: right; animation: chGrow .7s ease-out 0s both !important; }
    .ch-track i.over { background: #8e2626; } .ch-track i.warn { background: #c9952b; }
    details { margin-top: 8px; font-size: 12px; color: #7a6f62; }
    @keyframes chIn { from { transform: translateY(12px); } }
    @keyframes chRise { from { transform: translateY(16px); } }
    @keyframes chGrow { from { transform: scaleX(0); } }
    @media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
  `],
})
export class DashboardChartsComponent {
  private readonly http = inject(HttpClient);
  readonly tab = input.required<string>();
  /** بيتغيّر مع كل تحميل للوحة */
  readonly stamp = input.required<string>();
  readonly today = input.required<string>();
  readonly projectId = input('');
  readonly projects = input<P[]>([]);
  /** قيمة كل فئة من السيرفر */
  readonly stock = input<P[]>([]);
  /** نقاط الشهور للكروت (الرسمة الصغيرة ونسبة التغيّر) */
  readonly series = output<MonthPoint[]>();

  private readonly months = signal<MonthPoint[]>([]);
  private run = 0;
  private readonly reload = effect(() => { this.stamp(); untracked(() => void this.load()); });

  private async load() {
    const run = ++this.run;
    const [y, m] = this.today().split('-').map(Number);
    const ranges = Array.from({ length: 6 }, (_, i) => {
      const first = new Date(Date.UTC(y, m - 6 + i, 1)), last = new Date(Date.UTC(y, m - 5 + i, 0));
      const from = first.toISOString().slice(0, 10), end = last.toISOString().slice(0, 10);
      return { key: from.slice(0, 7), label: MONTHS[first.getUTCMonth()], current: i === 5, from, to: end > this.today() ? this.today() : end };
    });
    const soft = (url: string, q: Record<string, string> = {}) => firstValueFrom(this.http.get<P>(url, { params: new HttpParams({ fromObject: q }) })).catch(() => null);
    const pid: Record<string, string> = this.projectId() ? { projectId: this.projectId() } : {};
    // الشهور اللي فاتت مابتتغيرش: بنحتفظ بها 10 دقايق ونطلب الشهر الحالي بس (كانت 6 طلبات تقيلة مع كل تحميل)
    const kpis = await Promise.all(ranges.map((r) => {
      const key = `${this.projectId()}|${r.from}`, hit = r.current ? undefined : PAST.get(key);
      if (hit && Date.now() - hit.t < 600000) return hit.v;
      return soft('/api/v1/kpis', { from: r.from, to: r.to, ...pid }).then((v) => { if (!r.current && v) PAST.set(key, { t: Date.now(), v }); return v; });
    }));
    if (run !== this.run) return;
    const of = (d: P, id: string) => d?.kpis?.find((k: P) => k.kpiId === id)?.values;
    const points = ranges.map((r, i) => ({ key: r.key, label: r.label, current: r.current, cost: val(of(kpis[i], 'K-05')?.total), invoices: val(of(kpis[i], 'K-11')?.invoicesNet), attendance: val(of(kpis[i], 'K-13')?.attendanceDays) }));
    this.months.set(points);
    this.series.emit(points);
  }

  show(...tabs: string[]) { return tabs.includes(this.tab()); }
  readonly monthBars = computed(() => {
    const list = this.months().filter((p) => p.cost !== null);
    if (!list.some((p) => p.cost)) return [];
    const max = Math.max(...list.map((p) => p.cost!));
    return bars(list.map((p) => ({ id: p.key, label: p.current ? `${p.label} (لسه)` : p.label, value: p.cost!, text: short(p.cost!), dim: p.current, show: p.cost === max || p.current, qp: monthRange(p.key, this.today()) })));
  });
  readonly catBars = computed(() => bars(this.stock().filter((x: P) => Number(x.value) > 0).map((x: P) => ({ id: x.category || '-', label: x.category || 'من غير فئة', value: Number(x.value), text: short(Number(x.value)) }))));
  readonly stageBars = computed(() => {
    const count = new Map<string, number>();
    for (const p of this.projects()) count.set(p.stage || 'من غير مرحلة', (count.get(p.stage || 'من غير مرحلة') ?? 0) + 1);
    return bars([...count].map(([stage, v]) => ({ id: stage, label: stage, value: v, text: short(v), qp: { stage } as Record<string, string> })));
  });

}
