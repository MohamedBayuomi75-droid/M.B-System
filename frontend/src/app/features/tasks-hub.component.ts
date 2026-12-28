import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { errorMessage, SessionService } from '../core/session.service';
import { CountUpDirective } from './count-up.directive';
import { DashDatesComponent } from './dash-dates.component';
import { DelegationCardComponent } from './delegation-card.component';
import { TaskClaimComponent } from './task-claim.component';
import { formatMoney } from '../core/money';
import { DayPipe } from '../core/display.pipes';

type P = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const num = (v: unknown) => (Number(v) || 0).toLocaleString('en-US');
/** عرض بس */
const money = (v: unknown) => formatMoney((v ?? 0) as string | number);

/** قسم «الاعتمادات والمهام»: القرارات المطلوبة، مهام اليوم، ومواعيد الشركة كلها. كل طلب بصلاحيات السيرفر، واللي يترفض قسمه مابيظهرش */
@Component({
  selector: 'app-tasks-hub',
  imports: [FormsModule, RouterLink, CountUpDirective, DashDatesComponent, DelegationCardComponent, TaskClaimComponent, DayPipe],
  template: `
    @if (loaded()) {
      <div class="th-stats" id="thStats">
        @for (s of stats(); track s.id; let i = $index) {
          <div class="th-stat" [attr.data-th]="s.id" [class.bad]="s.bad && s.value" [style.animation-delay.ms]="i * 60">
            <span class="th-ico" aria-hidden="true">{{ s.icon }}</span><div><b [dzCount]="num(s.value)"></b><span>{{ s.label }}</span></div>
          </div>
        }
      </div>
      <app-dash-dates [alerts]="alerts()" [ends]="ends()" title="المتابعات المكلّف بيها" [limit]="8" [followOnly]="true" [manage]="true" (changed)="reload()" />
      @if (tasks(); as tk) {
        <section class="th-box" id="dashTasks">
          <h3>👥 مهام الناس والمطلوب منهم <a routerLink="/my-tasks" id="dashTasksLink">فتح كل المهام / مهمة جديدة</a>
            <label class="th-day">اليوم <input type="date" class="input" id="thDate" [value]="tk.date" (change)="pickDate($any($event.target).value)"></label></h3>
          <div class="fc-mini-row">
            <div class="fc-mini"><span>⏳</span><b data-stat="mineOpen">{{ num(tk.counts.mineOpen) }}</b><em>مفتوحة ليك</em></div>
            <div class="fc-mini"><span>📝</span><b data-stat="daily">{{ num(tk.counts.daily) }}</b><em>مهام اليوم المكتوبة</em></div>
            <div class="fc-mini"><span>✅</span><b data-stat="assigned">{{ num(tk.counts.assigned) }}</b><em>مهام معيّنة</em></div>
          </div>
          <div class="th-people">
            @for (p of people(); track p.name) {
              <article class="th-person" [attr.data-person]="p.name">
                <header><span class="th-ring" role="img" [attr.aria-label]="'خلّص ' + num(p.pct) + '%'" [style.background]="'conic-gradient(#d97757 ' + p.pct + '%, #f0ebe2 0)'"><span>{{ p.name.charAt(0) }}</span></span><b>{{ p.name }}<small>خلّص {{ num(p.pct) }}%</small></b>
                  <span class="th-chip" [class.ok]="!p.open">{{ p.open ? num(p.open) + ' مطلوب' : 'خلّص كله ✓' }}</span></header>
                <ul class="th-list">
                  @for (t of p.daily; track t.id) {
                    <li [class.done]="t.done" [attr.data-task]="t.id">
                      <input type="checkbox" [checked]="t.done" [disabled]="!t.canManage || busy()" (change)="toggle(t, $any($event.target).checked)" [attr.aria-label]="'خلصت: ' + t.text">
                      <span>{{ t.text }}@if (t.lateDays) { <b class="th-late">متأخرة {{ num(t.lateDays) }} يوم</b> }<small>كتبها: {{ t.by || '—' }}</small><app-task-claim [t]="t" (changed)="reload()" /></span>
                    </li>
                  }
                  @for (t of p.items; track t.id) {
                    <li [class.done]="t.done"><em>{{ t.kind }}</em><span><a [routerLink]="t.path" [queryParams]="{ open: t.id }">{{ t.code ? t.code + ' — ' : '' }}{{ t.title }}</a><small>{{ t.stage || t.status || '—' }}</small></span></li>
                  }
                </ul>
              </article>
            } @empty { <p class="th-empty">مفيش مهام لحد في اليوم ده.</p> }
          </div>
        </section>
      }
      @if (tasks()?.given?.length) {
        <section class="th-box" id="dashGiven">
          <h3>📤 كلّفت بيها</h3>
          <ul class="th-list">
            @for (t of tasks().given; track t.id) {
              <li [class.done]="t.done" [attr.data-given]="t.id"><em>{{ t.done ? '✓ خلصت' : t.claim ? '⏳ مستنية تأكيدك' : '⏳ لسه' }}</em>
                <span>{{ t.text }}@if (t.lateDays) { <b class="th-late">متأخرة {{ num(t.lateDays) }} يوم</b> }<small>{{ t.who }} · {{ t.date | day }}</small><app-task-claim [t]="t" (changed)="reload()" /></span></li>
            }
          </ul>
        </section>
      }
      @if (appr(); as a) {
        <app-delegation-card (changed)="reload()" />
        <section class="th-box" id="dashApprovals">
          <h3>⏳ بانتظار اعتمادي ({{ num(a.totals.pending) }}@if (a.totals.stale) { · <span class="th-red">{{ num(a.totals.stale) }} أقدم من {{ num(a.staleDays) }} أيام</span> })
            <a routerLink="/approvals">فتح الصندوق</a></h3>
          @if (a.rows.length) {
            <table class="data-table dz-table" id="dashApprTable"><thead><tr><th>المستند</th><th>الرقم</th><th>المبلغ</th><th>المستوى</th><th>من</th><th>القرار</th></tr></thead><tbody>
              @for (r of a.rows; track r.id) {
                <tr [attr.data-id]="r.id" [attr.data-stale]="r.stale"><td>{{ r.documentName || r.documentType }}</td><td data-l="الرقم">{{ r.documentId }}</td><td data-l="المبلغ">{{ r.amount === null ? '—' : money(r.amount) }}</td><td data-l="المستوى">{{ num(r.level) }}</td>
                  <td data-l="من" [class.th-red]="r.stale">{{ r.ageDays === null ? '—' : r.ageDays === 0 ? 'النهارده' : num(r.ageDays) + ' يوم' }}</td>
                  <td class="th-act"><input class="input" [attr.data-comment]="r.id" [(ngModel)]="comments[r.id]" placeholder="السبب (لازم للرفض)" aria-label="سبب الرفض">
                    <button type="button" class="btn btn-primary btn-sm" data-act="approve" (click)="decide(r.id, 'approve')" [disabled]="busy()">اعتماد</button>
                    <button type="button" class="btn btn-outline btn-sm" data-act="reject" (click)="decide(r.id, 'reject')" [disabled]="busy()">رفض</button></td></tr>
              }
            </tbody></table>
          } @else { <p class="th-empty">مفيش حاجة مستنية قرارك 👌</p> }
        </section>
      }
      @if (error()) { <div class="alert alert-danger" id="dashDecideError">{{ error() }}</div> }
    }`,
  styles: [`
    :host { display: block; margin-top: 18px; }
    .th-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-bottom: 16px; }
    .th-stat, .th-box { background: #fff; color: #2b2620; border: 1px solid #e6dfd3; border-radius: 12px; animation: thIn .45s both; }
    .th-stat { padding: 14px 16px; display: flex; gap: 12px; align-items: center; font-size: 13px; box-shadow: 0 4px 14px rgba(60, 45, 30, .08); }
    .th-stat b { display: block; font-size: 26px; }
    .th-ico { width: 46px; height: 46px; border-radius: 14px; display: grid; place-items: center; font-size: 22px; background: #fbeade; }
    .th-stat.bad .th-ico { background: #fbe4e4; }
    .th-ring { width: 46px; height: 46px; border-radius: 50%; display: grid; place-items: center; flex: none; }
    .th-ring span { width: 36px; height: 36px; border-radius: 50%; background: #fff; display: grid; place-items: center; font-weight: 700; }
    .th-person header b small { display: block; font-weight: 400; }
    .th-stat.bad b, .th-red { color: #8e2626; }
    .th-box { padding: 14px 16px; margin-bottom: 16px; overflow-x: auto; }
    .th-box h3 { margin: 0 0 10px; font-size: 15px; }
    .th-box h3 a { font-size: 12px; font-weight: 400; margin-inline-start: 8px; }
    .th-act { display: flex; gap: 6px; flex-wrap: wrap; }
    .th-list { list-style: none; margin: 10px 0 0; padding: 0; display: grid; gap: 8px; }
    .th-list li { display: flex; gap: 10px; align-items: center; border: 1px solid #e6dfd3; border-radius: 10px; padding: 8px 12px; }
    .th-list li > span { flex: 1; min-width: 0; }
    .th-late { color: #8e2626; font-size: 12px; margin-inline-start: 6px; }
    .th-list small { display: block; color: #7a6f62; font-size: 12px; }
    .th-list li.done span, .th-list li.done a { text-decoration: line-through; opacity: .6; }
    .th-list em { font-style: normal; font-size: 12px; border: 1px solid #e6dfd3; border-radius: 999px; padding: 1px 10px; }
    .th-day { float: left; font-size: 12px; font-weight: 400; display: inline-flex; gap: 6px; align-items: center; margin: 0; }
    .th-day .input { width: auto; margin: 0; }
    .th-people { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(320px, 100%), 1fr)); gap: 12px; margin-top: 12px; }
    .th-person { border: 1px solid #e6dfd3; border-radius: 12px; padding: 10px 12px; background: #fbf8f3; min-width: 0; }
    .th-person header { display: flex; align-items: center; gap: 8px; }
    .th-person header b { flex: 1; }
    .th-avatar { width: 32px; height: 32px; border-radius: 50%; background: #2b2620; color: #fff; display: grid; place-items: center; font-weight: 700; }
    .th-chip { font-size: 12px; border-radius: 999px; padding: 2px 10px; background: #fbeade; color: #8e2626; }
    .th-chip.ok { background: #e6f2e6; color: #006300; }
    .th-person .th-list li { background: #fff; }
    .th-empty { margin: 8px 0 0; color: #7a6f62; }
    @keyframes thIn { from { opacity: 0; transform: translateY(10px); } }
    @media (prefers-reduced-motion: reduce) { .th-stat, .th-box { animation: none; } }
  `],
})
export class TasksHubComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  readonly num = num;
  readonly money = money;
  readonly loaded = signal(false);
  readonly appr = signal<P>(null);
  readonly tasks = signal<P>(null);
  readonly alerts = signal<P>(null);
  readonly ends = signal<P>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  comments: Record<string, string> = {};
  /** نفس قاعدة السيرفر (dailyTasks: write anyEditor) */
  readonly canWrite = computed(() => {
    const p = this.session.me()?.permissions;
    return !!p?.editData && Object.values(p.pages ?? {}).some((x: P) => x?.edit || x?.add);
  });
  /** كارت لكل شخص: اللي عليه أكتر الأول */
  readonly people = computed(() => {
    const tk = this.tasks(); if (!tk) return [];
    const by = new Map<string, { name: string; daily: P[]; items: P[]; open: number }>();
    const get = (name: string) => { if (!by.has(name)) by.set(name, { name, daily: [], items: [], open: 0 }); return by.get(name)!; };
    for (const t of tk.daily) get(String(t.who || '').trim() || 'بدون اسم').daily.push(t);
    for (const t of tk.assigned) get(t.assignedTo).items.push(t);
    for (const p of by.values()) p.open = [...p.daily, ...p.items].filter((t) => !t.done).length;
    return [...by.values()].map((p) => { const all = p.daily.length + p.items.length; return { ...p, pct: all ? Math.round(((all - p.open) * 100) / all) : 0 }; }).sort((a, b) => b.open - a.open || a.name.localeCompare(b.name, 'ar'));
  });
  private date = '';
  reload() { void this.load(); }
  pickDate(d: string) { this.date = d; void this.load(); }
  readonly stats = computed(() => {
    const a = this.appr()?.totals, t = this.tasks()?.counts;
    const late = (this.alerts()?.rows ?? []).filter((r: P) => r.level === 'danger').length;
    return [
      ...(a ? [{ id: 'pending', icon: '⏳', label: 'مستني قرارك', value: a.pending, bad: false }, { id: 'stale', icon: '🐢', label: 'اعتمادات متأخرة', value: a.stale, bad: true }] : []),
      ...(t ? [{ id: 'mine', icon: '📝', label: 'مهام مفتوحة ليك', value: t.mineOpen, bad: false }, { id: 'assigned', icon: '📌', label: 'مهام معيّنة', value: t.assigned, bad: false }] : []),
      ...(this.alerts() ? [{ id: 'late', icon: '🔴', label: 'تنبيهات عاجلة', value: late, bad: true }] : []),
    ];
  });

  ngOnInit() { void this.load(); }
  private seq = 0;
  private async load() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    const soft = (u: string) => firstValueFrom(this.http.get<P>(u)).catch(() => null);
    const [a, t, al, pj] = await Promise.all([soft('/api/v1/reports/approvals'), soft('/api/v1/my-tasks?scope=all' + (this.date ? '&date=' + this.date : '')), soft('/api/v1/alerts'), soft('/api/v1/reports/projects')]);
    if (my !== this.seq) return;
    this.appr.set(a); this.tasks.set(t); this.alerts.set(al); this.ends.set(pj); this.loaded.set(true);
  }
  private async run(work: () => Promise<unknown>, fallback: string) {
    this.busy.set(true); this.error.set('');
    try { await work(); await this.load(); } catch (err) { this.error.set(errorMessage(err, fallback)); }
    finally { this.busy.set(false); }
  }
  /** نفس نداء «بانتظار اعتمادي»: مفتاح Idempotency-Key لكل قرار */
  decide(id: string, cmd: 'approve' | 'reject') {
    const comment = (this.comments[id] ?? '').trim();
    if (cmd === 'reject' && !comment) { this.error.set('اكتب السبب الأول'); return; }
    const headers = new HttpHeaders({ 'Idempotency-Key': `${cmd}-${id}-${crypto.randomUUID()}` });
    void this.run(() => firstValueFrom(this.http.post(`/api/v1/approvals/requests/${id}/${cmd}`, comment ? { comment } : {}, { headers })), 'تعذر تسجيل القرار');
  }
  toggle(t: P, done: boolean) {
    void this.run(() => firstValueFrom(this.http.patch(`/api/v1/my-tasks/${t.id}`, { rev: t.rev, done })), 'تعذر تعديل المهمة');
  }
}
