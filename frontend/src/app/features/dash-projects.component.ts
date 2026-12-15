import { HttpClient } from '@angular/common/http';
import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { formatMoney } from '../core/money';

type P = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const n = (v: unknown) => Number(v).toLocaleString('ar-EG', { maximumFractionDigits: 2 });
const d = (v: unknown) => (v ? String(v).slice(0, 10) : '—');
const LATE_DAYS = 30;
const HOT = ['متأخر الصرف', 'معتمد ومطلعش له عقد', 'مشروع من غير عقد', 'عقد من غير مستخلصات'];

interface FlowItem { bucket: string; name: string; value: string; note: string; path: string; qp: Record<string, string> }
interface FlowStage { id: string; label: string; count: number; buckets: { name: string; hot: boolean; items: FlowItem[] }[] }

/** تبويب المشاريع: كارت لكل مشروع بالإنجاز والمسار، وخط سير الأعمال، ومقاولين الباطن. كل الأرقام من السيرفر، والواجهة بتعدّ وترتّب بس */
@Component({
  selector: 'app-dash-projects',
  imports: [RouterLink],
  template: `
    @if (rows().length) {
      <h3 class="pj-h">🏗️ المشاريع: الإنجاز والمسار <a routerLink="/projects">فتح الشاشة</a></h3>
      <div class="pj-grid" id="dashProjects">
        @for (p of rows(); track p.id) {
          @let path = paths()[p.id];
          <article class="pj" [attr.data-project]="p.id" [class.late]="p.late">
            <header><b><a [routerLink]="['/projects', p.id]">{{ p.name }}</a></b><span class="chip" [class.bad]="p.late">{{ p.late ? 'متأخر' : p.stage }}</span></header>
            <div class="line"><span>نسبة الإنجاز</span><span class="track"><i [class.bad]="p.late" [style.width.%]="p.progress ?? 0"></i></span><b>{{ p.progress === null ? '—' : num(p.progress) + '%' }}</b></div>
            <dl>
              <div><dt>القيمة</dt><dd>{{ money(p.value) }}</dd></div>
              <div><dt>ميعاد التسليم</dt><dd [class.bad]="p.late">{{ date(p.end) }}</dd></div>
              <div><dt>خطوات متأخرة</dt><dd [class.bad]="p.lateSteps">{{ num(p.lateSteps ?? 0) }}</dd></div>
            </dl>
            @if (path) {
              <div class="stage">المرحلة {{ num(path.at + 1) }} من {{ num(path.stages.length) }}: <b>{{ path.stages[path.at].label }}</b>@if (path.step) { · الخطوة: {{ path.step }} }</div>
              <div class="dots">@for (s of path.stages; track s.key; let i = $index) { <i [class.done]="i < path.at" [class.now]="i === path.at" [title]="s.label"></i> }</div>
              <button type="button" class="btn btn-outline btn-sm" data-path (click)="open.set(open() === p.id ? '' : p.id)" [attr.aria-expanded]="open() === p.id">🗺️ مسار المشروع</button>
              @if (open() === p.id) {
                <div class="steps">
                  @for (s of path.stages; track s.key; let i = $index) {
                    <div class="s" [class.done]="i < path.at" [class.now]="i === path.at">{{ i < path.at ? '✅' : i === path.at ? '📍' : '⬜' }} {{ num(i + 1) }}. {{ s.label }}</div>
                    @if (i === path.at) { @for (x of s.steps; track x.key) { <div class="step" [class.done]="x.status === 'done'">{{ x.status === 'done' ? '✓' : x.key === path.stepKey ? '◉' : '○' }} {{ x.label }}</div> } }
                  }
                </div>
              }
            }
          </article>
        }
      </div>
    }
    @if (flow().length) {
      <section class="box" id="dashFlow">
        <h3>🔗 خط سير الأعمال: حصر ← مقايسة ← عقد ← مستخلص ← صرف</h3>
        <p class="hint">اضغط على أي مرحلة. المستخلص متأخر لو عدّى {{ num(lateDays) }} يوم على اعتماده ولسه ما اتصرفش كله.</p>
        <div class="stages">
          @for (s of flow(); track s.id) { <button type="button" [attr.data-stage]="s.id" [class.on]="stage() === s.id" [attr.aria-pressed]="stage() === s.id" (click)="stage.set(s.id)"><span>{{ s.label }}</span><b>{{ num(s.count) }}</b></button> }
        </div>
        @for (s of flow(); track s.id) {
          @if (stage() === s.id) {
            @for (b of s.buckets; track b.name) {
              <details [open]="b.hot && b.items.length > 0"><summary [class.bad]="b.hot && b.items.length">{{ b.name }} ({{ num(b.items.length) }})</summary>
                @for (x of b.items; track $index) { <a class="item" [class.bad]="b.hot" [routerLink]="x.path" [queryParams]="x.qp"><b>{{ x.name }}</b><small>{{ x.note }}</small><span>{{ money(x.value) }}</span></a> }
              </details>
            }
          }
        }
      </section>
    }
    @if (subs(); as list) {
      <section class="box" id="dashSubs">
        <h3>🧱 مقاولين الباطن @if (projectId()) { <small>(الشركة كلها)</small> } <a routerLink="/subcontractors">فتح الشاشة</a></h3>
        <table class="data-table dz-table">
          <thead><tr><th>المقاول</th><th>العقود</th><th>مستخلصاته</th><th>المدفوع</th><th>محتجز</th><th>المتبقي</th></tr></thead>
          <tbody>
            @for (x of list; track x.id) { <tr><td><a routerLink="/subcontractors">{{ x.name }}</a></td><td>{{ money(x.contractsValue) }}</td><td>{{ money(x.works) }}</td><td>{{ x.paid === null ? '—' : money(x.paid) }}</td><td>{{ money(x.retention) }}</td><td>{{ x.due === null ? '—' : money(x.due) }}</td></tr> }
            @empty { <tr><td colspan="6">مفيش مقاولين باطن.</td></tr> }
          </tbody>
        </table>
      </section>
    }`,
  styles: [`
    :host { display: block; }
    .pj-h, .box h3 { margin: 6px 0 10px; font-size: 15px; } h3 a { font-size: 13px; font-weight: 400; margin-inline-start: 8px; } h3 small { font-weight: 400; color: #7a6f62; }
    .pj-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; margin-bottom: 14px; align-items: start; }
    .pj, .box { background: #fff; border: 1px solid #e6dfd3; border-radius: 14px; padding: 14px 16px; min-width: 0; }
    .pj { animation: pjIn .45s both; } .pj.late { border-color: #8e2626; }
    .box { margin-bottom: 14px; overflow-x: auto; } .box table { width: 100%; }
    .pj header { display: flex; justify-content: space-between; gap: 8px; align-items: center; margin-bottom: 8px; font-size: 16px; }
    .chip { font-size: 12px; border: 1px solid currentColor; border-radius: 999px; padding: 2px 10px; color: #006300; white-space: nowrap; } .chip.bad { color: #8e2626; }
    .line { display: grid; grid-template-columns: auto 1fr auto; gap: 10px; align-items: center; font-size: 13px; }
    .track { height: 9px; border-radius: 5px; background: #f1ebe2; overflow: hidden; } .track i { display: block; height: 100%; background: #d97757; border-radius: 5px; transform-origin: right; animation: pjGrow .6s ease-out both; } .track i.bad { background: #8e2626; }
    dl { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin: 10px 0; } dt { font-size: 11px; color: #7a6f62; } dd { margin: 0; font-size: 14px; font-weight: 600; overflow-wrap: anywhere; }
    .bad { color: #8e2626; }
    .stage { font-size: 12px; color: #7a6f62; margin-bottom: 6px; } .stage b { color: #2b2620; }
    .dots { display: flex; gap: 4px; margin-bottom: 10px; } .dots i { flex: 1; height: 7px; border-radius: 4px; background: #e6dfd3; } .dots i.done { background: #1baf7a; } .dots i.now { background: #d97757; }
    .steps { margin-top: 10px; border-top: 1px dashed #e6dfd3; padding-top: 8px; font-size: 13px; }
    .steps .s { padding: 2px 0; color: #7a6f62; } .steps .s.done { color: #006300; } .steps .s.now { color: #2b2620; font-weight: 700; }
    .steps .step { padding-inline-start: 22px; font-size: 12px; } .steps .step.done { color: #006300; }
    .hint { font-size: 12px; color: #7a6f62; margin: 0 0 10px; }
    .stages { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 8px; margin-bottom: 10px; }
    .stages button { font: inherit; cursor: pointer; border: 1px solid #e6dfd3; background: #fbf8f3; color: #2b2620; border-radius: 12px; padding: 8px 12px; display: grid; text-align: start; font-size: 12px; }
    .stages button b { font-size: 22px; } .stages button.on { border-color: #d97757; background: #fbeade; }
    details { border-top: 1px solid #f1ebe2; padding: 6px 0; } summary { cursor: pointer; font-size: 13px; font-weight: 600; } summary.bad { color: #8e2626; }
    .item { display: flex; flex-wrap: wrap; gap: 4px 14px; justify-content: space-between; padding: 6px 10px; margin-top: 4px; border-inline-start: 3px solid #e6dfd3; background: #fbf8f3; border-radius: 6px; color: inherit; text-decoration: none; font-size: 13px; }
    .item.bad { border-inline-start-color: #8e2626; } .item:hover { background: #fbeade; } .item small { color: #7a6f62; flex: 1; }
    @keyframes pjIn { from { opacity: 0; transform: translateY(10px); } } @keyframes pjGrow { from { transform: scaleX(0); } }
    @media (max-width: 600px) { .pj-grid { grid-template-columns: minmax(0, 1fr); } }
    @media (prefers-reduced-motion: reduce) { * { animation: none !important; } }
  `],
})
export class DashProjectsComponent {
  private readonly http = inject(HttpClient);
  readonly stamp = input.required<string>();
  readonly today = input.required<string>();
  readonly projectId = input('');
  /** صفوف تقرير المشاريع (بعد فلتر المشروع) */
  readonly projects = input<P[]>([]);
  readonly num = n;
  readonly date = d;
  readonly money = formatMoney;
  readonly lateDays = LATE_DAYS;
  readonly open = signal('');
  readonly stage = signal('cert');
  readonly paths = signal<Record<string, { stages: P[]; at: number; step: string; stepKey: string }>>({});
  private readonly lists = signal<Record<string, P[] | null>>({});
  readonly subs = signal<P[] | null>(null);

  /** المتأخر الأول، وبعده الجاري، وبعده الباقي */
  readonly rows = computed<P[]>(() => [...this.projects()].sort((a, b) => Number(b.late) - Number(a.late) || Number(b.active) - Number(a.active)));

  private soft(url: string) { return firstValueFrom(this.http.get<P>(url)).catch(() => null); }
  private readonly loadPaths = effect(() => {
    const list = this.projects(); this.stamp();
    untracked(() => void Promise.all(list.map(async (p: P) => {
      const r = await this.soft(`/api/v1/projects/${encodeURIComponent(p.id)}/path`);
      if (!r?.stages?.length) return null;
      const at = Math.max(0, r.stages.findIndex((s: P) => s.key === r.stageKey));
      return [p.id, { stages: r.stages, at, stepKey: r.stepKey, step: r.stages[at].steps.find((x: P) => x.key === r.stepKey)?.label ?? '' }] as const;
    })).then((all) => this.paths.set(Object.fromEntries(all.filter((x) => !!x)))));
  });
  private readonly load = effect(() => {
    this.stamp();
    untracked(() => void Promise.all(['client-surveys', 'client-boqs', 'client-contracts', 'client-certificates'].map((u) => this.soft(`/api/v1/${u}`)))
      .then(([surveys, boqs, contracts, certs]) => this.lists.set({ surveys, boqs, contracts, certs })));
    untracked(() => void this.soft('/api/v1/subcontractors/parties').then((r) => this.subs.set(Array.isArray(r) ? r : null)));
  });

  readonly flow = computed<FlowStage[]>(() => {
    const { surveys, boqs, contracts, certs } = this.lists(), pid = this.projectId(), today = this.today();
    const nameOf = new Map(this.projects().map((p: P) => [p.id, p.name]));
    const of = (list: P[] | null | undefined) => (list ?? []).filter((x: P) => x.status !== 'ملغي' && (!pid || x.projectId === pid));
    const item = (bucket: string, x: P, value: string, path: string, qp: Record<string, string> = {}, note = ''): FlowItem =>
      ({ bucket, name: [x.code, nameOf.get(x.projectId) ?? x.title].filter(Boolean).join(' — '), value, note, path, qp });
    const stage = (id: string, label: string, order: string[], items: FlowItem[]): FlowStage => {
      const names = [...order, ...new Set(items.map((x) => x.bucket).filter((b) => !order.includes(b)))];
      return { id, label, count: new Set(items.map((x) => x.name)).size, buckets: names.map((name) => ({ name, hot: HOT.includes(name), items: items.filter((x) => x.bucket === name) })) };
    };
    const out: FlowStage[] = [];
    if (surveys) out.push(stage('survey', '📐 الحصر', ['طلع له عقد', 'معتمد ومطلعش له عقد', 'تحت التفاوض', 'مسودة', 'مرفوض'],
      of(surveys).map((x) => item(({ 'تم التعاقد': 'طلع له عقد', 'معتمد': 'معتمد ومطلعش له عقد', 'تم التفاوض': 'تحت التفاوض' } as Record<string, string>)[x.status] ?? x.status, x, x.total, '/client-surveys'))));
    if (boqs) out.push(stage('boq', '🧮 المقايسات', ['طلع لها عقد', 'من غير عقد'],
      of(boqs).map((x) => item(x.contractId ? 'طلع لها عقد' : 'من غير عقد', x, x.total, '/client-boqs'))));
    if (contracts) {
      const billed = new Set(of(certs).map((c) => c.contractId));
      const withContract = new Set(of(contracts).map((c) => c.projectId));
      const items = of(contracts).map((x) => item(billed.has(x.id) ? 'عقد طلع له مستخلصات' : 'عقد من غير مستخلصات', x, x.currentValue, '/client-contracts', { open: x.id }));
      items.push(...this.projects().filter((p: P) => p.active && !withContract.has(p.id) && (!pid || p.id === pid)).map((p: P) => item('مشروع من غير عقد', { code: p.code, projectId: p.id }, p.value, `/projects/${p.id}`)));
      out.push(stage('contract', '📑 المشاريع والعقود', ['عقد طلع له مستخلصات', 'عقد من غير مستخلصات', 'مشروع من غير عقد'], items));
    }
    if (certs) {
      const open: FlowItem[] = [], paid: FlowItem[] = [];
      for (const c of of(certs)) {
        const link = { open: c.id };
        if (c.status === 'محصّل' || c.status === 'محصّل جزئياً') paid.push(item(c.status === 'محصّل' ? 'متصرف' : 'متصرف جزء', c, c.collected, '/client-certificates', link));
        if (c.status === 'محصّل') continue;
        const days = c.approvedAt ? Math.round((Date.parse(today) - Date.parse(String(c.approvedAt).slice(0, 10))) / 86400000) : null;
        const approved = c.status === 'معتمد' || c.status === 'محصّل جزئياً';
        const bucket = !approved ? c.status : days !== null && days > LATE_DAYS ? 'متأخر الصرف' : c.status === 'معتمد' ? 'معتمد ومستني الصرف' : 'متصرف جزء';
        open.push(item(bucket, c, c.payable, '/client-certificates', link, days === null ? '' : `معتمد من ${n(days)} يوم`));
      }
      out.push(stage('cert', '🧾 المستخلصات', ['متأخر الصرف', 'معتمد ومستني الصرف', 'متصرف جزء', 'مسودة'], open));
      out.push(stage('paid', '💵 الصرف', ['متصرف', 'متصرف جزء'], paid));
    }
    return out;
  });
}
