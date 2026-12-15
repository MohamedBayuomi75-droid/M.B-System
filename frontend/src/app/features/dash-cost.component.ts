import { HttpClient } from '@angular/common/http';
import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { formatMoney } from '../core/money';

type P = any; // eslint-disable-line @typescript-eslint/no-explicit-any
/** لون ثابت لكل بند (نفس باليتة رسوم اللوحة) */
const COLORS: Record<string, string> = { expenses: '#eb6834', suppliers: '#2a78d6', labor: '#1baf7a', warehouse: '#eda100', equip: '#e87ba4', fuel: '#008300', maint: '#7b5ea7', costs: '#5c6f82', advances: '#8a8178' };

/** تبويب «تكلفة المشاريع»: كل الأرقام من السيرفر، والواجهة بترسم بس */
@Component({
  selector: 'app-dash-cost',
  imports: [RouterLink],
  template: `
    @if (data(); as d) {
      <div class="cs-tiles">
        <div class="cs-tile"><span>🧮 إجمالي التكلفة</span><b>{{ money(d.totals.total) }}</b></div>
        <div class="cs-tile"><span>🎯 إجمالي الميزانيات</span><b>{{ money(d.totals.budget) }}</b></div>
        <div class="cs-tile"><span>💼 المتبقي من الميزانيات</span><b [class.bad]="neg(d.totals.remaining)">{{ money(d.totals.remaining) }}</b></div>
        @if (gross() && !projectId()) { <div class="cs-tile" id="costGross"><span>📐 مجمل ربح المشاريع</span><b [class.bad]="neg(gross())">{{ money(gross()) }}</b></div> }
        <div class="cs-tile"><span>💵 المحصّل من العملاء</span><b>{{ money(d.totals.collected) }}</b><small [class.bad]="neg(d.totals.net)">{{ neg(d.totals.net) ? 'بنسحب' : 'فايض' }} {{ money(abs(d.totals.net)) }}</small></div>
      </div>

      <section class="cs-box" id="costParts">
        <h3>🍩 توزيع تكلفة المشاريع <small>اضغط على أي بند تشوف توزيعه على المشاريع</small></h3>
        <div class="cs-split">
          <svg viewBox="0 0 42 42" role="img" aria-label="توزيع التكلفة على البنود">
            @for (x of donut(); track x.key) { <circle cx="21" cy="21" r="15.9155" fill="none" [attr.stroke]="x.color" [attr.stroke-width]="part() === x.key ? 9 : 7" [attr.stroke-dasharray]="x.dash + ' ' + (100 - x.dash)" [attr.stroke-dashoffset]="25 - x.start" (click)="pick(x.key)"><title>{{ x.label }}: {{ money(x.amount) }}</title></circle> }
          </svg>
          <ul class="cs-legend">
            @for (x of donut(); track x.key) { <li><button type="button" [attr.data-part]="x.key" [class.on]="part() === x.key" (click)="pick(x.key)"><i [style.background]="x.color"></i><span>{{ x.label }}</span><b>{{ money(x.amount) }}</b><small>{{ x.pct }}%</small></button></li> }
          </ul>
        </div>
        @if (part()) {
          <div class="cs-drill">
            <h4>{{ partLabel() }} على المشاريع</h4>
            @for (b of drill(); track b.id) { <div class="cs-row"><span>{{ b.name }}</span><span class="cs-track"><i [style.width.%]="b.width" [style.background]="color(part())"></i></span><b>{{ money(b.amount) }}</b></div> }
          </div>
        }
      </section>

      <div class="cs-cards">
        @for (r of d.rows; track r.id) {
          <article class="cs-card" [attr.data-project]="r.id" [class.over]="r.over">
            <header><b>@if (r.registered) { <a routerLink="/projects" [queryParams]="{ open: r.id }">{{ r.name }}</a> } @else { {{ r.name }} }</b>
              <span class="cs-chip" [class.bad]="r.over" [class.warn]="!r.over && (willOver(r) || +r.usedPct >= 90)">{{ !r.registered ? 'غير مسجّل' : !r.budget ? 'من غير ميزانية' : r.over ? 'متجاوز' : willOver(r) ? 'متوقّع يتجاوز' : +r.usedPct >= 90 ? 'قرّب يخلص' : 'في الحدود' }}</span></header>
            @if (r.budget) {
              <div class="cs-row use"><span>الاستهلاك</span><span class="cs-track"><i [style.width.%]="min(r.usedPct)" [class.bad]="r.over" [class.warn]="!r.over && +r.usedPct >= 90"></i></span><b>{{ r.usedPct }}%</b></div>
            }
            @if (r.progress !== null) { <div class="cs-row use"><span>الإنجاز</span><span class="cs-track"><i class="good" [style.width.%]="min(r.progress)"></i></span><b>{{ r.progress }}%</b></div> }
            <dl>
              <div><dt>التكلفة</dt><dd>{{ money(r.total) }}</dd></div>
              @if (r.budget) { <div><dt>الميزانية</dt><dd>{{ money(r.budget) }}</dd></div><div><dt>المتبقي</dt><dd [class.bad]="neg(r.remaining)">{{ money(r.remaining) }}</dd></div> }
              <div><dt>المحصّل</dt><dd>{{ money(r.collected) }}</dd></div>
              <div><dt>{{ neg(r.net) ? 'بنسحب' : 'فايض' }}</dt><dd [class.bad]="neg(r.net)">{{ money(abs(r.net)) }}</dd></div>
              @if (r.eac) { <div><dt>المتوقّع عند الانتهاء</dt><dd [class.bad]="r.overrun && !neg(r.overrun) && r.overrun !== '0'">{{ money(r.eac) }}</dd></div> }
              @if (r.overrun) { <div><dt>{{ neg(r.overrun) ? 'وفر متوقّع' : 'تجاوز متوقّع' }}</dt><dd [class.bad]="!neg(r.overrun) && r.overrun !== '0'">{{ money(abs(r.overrun)) }}</dd></div> }
            </dl>
            @if (r.parts.length) {
              <button type="button" class="btn btn-outline btn-sm" data-dist (click)="open.set(open() === r.id ? '' : r.id)" [attr.aria-expanded]="open() === r.id">🥧 توزيع التكلفة</button>
              @if (open() === r.id) { <div class="cs-drill">@for (p of r.parts; track p.key) { <div class="cs-row"><span>{{ p.label }}</span><span class="cs-track"><i [style.width.%]="+p.pct" [style.background]="color(p.key)"></i></span><b>{{ money(p.amount) }} <small>{{ p.pct }}%</small></b></div> }</div> }
            }
          </article>
        }
      </div>
    }`,
  styles: [`
    :host { display: block; }
    .cs-tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; margin-bottom: 14px; }
    .cs-tile, .cs-box, .cs-card { background: #fff; border: 1px solid #e6dfd3; border-radius: 14px; padding: 16px 18px; min-width: 0; }
    .cs-tile { display: grid; gap: 4px; } .cs-tile span { color: #7a6f62; font-size: 14px; } .cs-tile b { font-size: 28px; } .cs-tile small { font-size: 13px; color: #006300; }
    .cs-box { margin-bottom: 14px; } .cs-box h3 { margin: 0 0 12px; font-size: 17px; } .cs-box h3 small { font-weight: 400; font-size: 12px; color: #7a6f62; }
    .cs-split { display: flex; flex-wrap: wrap; gap: 24px; align-items: center; justify-content: center; }
    .cs-split svg { width: 280px; max-width: 100%; flex: none; } .cs-split circle { cursor: pointer; transition: stroke-width .15s ease; }
    .cs-legend { list-style: none; margin: 0; padding: 0; flex: 1; min-width: 260px; }
    .cs-legend button { font: inherit; width: 100%; display: grid; grid-template-columns: 14px 1fr auto 52px; gap: 10px; align-items: center; border: 1px solid transparent; background: none; color: inherit; cursor: pointer; border-radius: 10px; padding: 6px 8px; text-align: start; }
    .cs-legend button:hover, .cs-legend button.on { background: #fbeade; border-color: #d97757; }
    .cs-legend i { width: 14px; height: 14px; border-radius: 4px; } .cs-legend small { color: #7a6f62; }
    .cs-drill { margin-top: 12px; border-top: 1px dashed #e6dfd3; padding-top: 10px; } .cs-drill h4 { margin: 0 0 6px; font-size: 14px; }
    .cs-row { display: grid; grid-template-columns: minmax(90px, 1fr) minmax(0, 2.4fr) auto; gap: 12px; align-items: center; padding: 6px 0; font-size: 14px; }
    .cs-track { height: 10px; border-radius: 5px; background: #f1ebe2; overflow: hidden; }
    .cs-track i { display: block; height: 100%; border-radius: 5px; background: #d97757; }
    .cs-track i.bad { background: #8e2626; } .cs-track i.warn { background: #c9952b; } .cs-track i.good { background: #1baf7a; }
    .cs-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(330px, 1fr)); gap: 14px; margin-bottom: 14px; }
    .cs-card.over { border-color: #8e2626; }
    .cs-card header { display: flex; justify-content: space-between; gap: 8px; align-items: center; margin-bottom: 8px; font-size: 17px; }
    .cs-chip { font-size: 12px; border: 1px solid currentColor; border-radius: 999px; padding: 2px 10px; color: #006300; white-space: nowrap; }
    .cs-chip.warn { color: #734500; } .cs-chip.bad { color: #8e2626; }
    .cs-row.use { grid-template-columns: 70px minmax(0, 1fr) 52px; }
    dl { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 14px; margin: 8px 0 12px; } dt { font-size: 12px; color: #7a6f62; } dd { margin: 0; font-size: 16px; font-weight: 600; overflow-wrap: anywhere; }
    .bad { color: #8e2626; }
    @media (max-width: 600px) { .cs-cards { grid-template-columns: minmax(0, 1fr); } .cs-row { grid-template-columns: minmax(70px, 1fr) minmax(0, 1fr) auto; font-size: 12px; } .cs-tile b { font-size: 22px; } }
  `],
})
export class DashCostComponent {
  private readonly http = inject(HttpClient);
  readonly stamp = input.required<string>();
  readonly projectId = input('');
  readonly gross = input('');
  private readonly all = signal<P>(null);
  readonly part = signal('');
  readonly open = signal('');
  money = formatMoney;
  private readonly reload = effect(() => { this.stamp(); untracked(() => void this.load()); });
  private async load() {
    try { this.all.set(await firstValueFrom(this.http.get<P>('/api/v1/project-cost/board'))); } catch { this.all.set(null); }
  }
  /** فلتر المشروع بيصفّي الكروت والصفوف؛ الإجماليات للشركة كلها */
  readonly data = computed<P>(() => {
    const d = this.all(), id = this.projectId();
    return d && id ? { ...d, rows: d.rows.filter((r: P) => r.id === id) } : d;
  });
  // الأرقام دي للرسم بس (أطوال وزوايا)
  color(key: string) { return COLORS[key] ?? '#8a8178'; }
  willOver(r: P) { return !!r.overrun && !this.neg(r.overrun) && r.overrun !== '0'; }
  min(v: string) { return Math.min(100, +v); }
  neg(v: string | null) { return !!v && v.startsWith('-'); }
  abs(v: string) { return v.replace(/^-/, ''); }
  readonly donut = computed(() => {
    let start = 0;
    return ((this.all()?.totals.parts ?? []) as P[]).map((p) => { const share = +p.pct, x = { ...p, color: this.color(p.key), start, dash: Math.max(0.4, share - 0.5) }; start += share; return x; });
  });
  pick(key: string) { this.part.set(this.part() === key ? '' : key); }
  partLabel() { return this.donut().find((x) => x.key === this.part())?.label ?? ''; }
  readonly drill = computed(() => {
    const list = ((this.data()?.rows ?? []) as P[]).map((r) => ({ id: r.id, name: r.name, amount: r.parts.find((p: P) => p.key === this.part())?.amount as string | undefined })).filter((x) => x.amount);
    const top = Math.max(...list.map((x) => +x.amount!), 1);
    return list.map((x) => ({ ...x, width: Math.max(2, (+x.amount! / top) * 100) })).sort((a, b) => b.width - a.width);
  });
}
