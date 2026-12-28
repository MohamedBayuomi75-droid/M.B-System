import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { formatCost } from '../core/money';
import { errorMessage, SessionService } from '../core/session.service';
import { LegacyToast } from './legacy-toast';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
const num = (n: unknown) => (Number(n) || 0).toLocaleString('en-US');
interface Card { who: string; daily: P[]; items: P[]; open: number }

/**
 * «مهامي» (13م.2، DEC-0156 م-6): نفس كارت «مهام كل موظف» في مركز المتابعة القديم (follow-center.js fcTasksHtml) وصفحة tasks.my.
 * - المهام اليومية: تكتب لأي شخص في يوم، وتعلّم «خلصت»، وتحذف — في نفس dailyTasks بتاعة القديمة (`/api/v1/my-tasks`).
 * - الحاجات المعيّنة (المشاريع اللي عليها مسؤول)، و«بانتظار اعتمادي»، و«تنبيهاتي» — من الـ APIs الموجودة.
 * - ق-1: المسؤول من المستخدمين أو اسم مكتوب. ق-2: الكل بيشوف الكل، والشاشة بتفتح على «بتاعتي».
 */
import { TaskClaimComponent } from './task-claim.component';

@Component({
  selector: 'app-my-tasks',
  imports: [TaskClaimComponent, FormsModule, RouterLink],
  template: `
    <div class="page" id="tasksPage">
      <div class="page-header">
        <div><h2 class="page-title">✅ الاعتمادات والمهام</h2>
          <p class="page-sub">المهام اليومية، والحاجات المعيّنة ليك، واللي مستني اعتمادك</p></div>
      </div>
      @if (error()) { <div class="alert alert-danger" id="tasksError">{{ error() }}</div> }
      @if (d(); as v) {
        <section class="fc-card fc-tasks" id="fctasks">
          <div class="fc-mini-row" id="taskStats">
            <div class="fc-mini"><span>📝</span><b data-stat="daily">{{ num(v.counts.daily) }}</b><em>مهام اليوم المكتوبة</em></div>
            <div class="fc-mini"><span>⏳</span><b data-stat="open">{{ num(v.counts.open) }}</b><em>لسه مفتوحة</em></div>
            <div class="fc-mini"><span>✅</span><b data-stat="assigned">{{ num(v.counts.assigned) }}</b><em>مهام معيّنة (مشاريع…)</em></div>
            <div class="fc-mini"><span>🧑‍💼</span><b data-stat="people">{{ num(v.counts.people) }}</b><em>مسؤولون</em></div>
          </div>
          <div class="fc-task-bar">
            @if (canWrite()) { <button type="button" class="btn btn-primary btn-sm" id="btnTaskAdd" (click)="openAdd()">＋ مهمة جديدة</button> }
            <label class="fc-task-date">📅 <input type="date" class="input" id="taskDate" [ngModel]="date()" (ngModelChange)="setDate($event)"></label>
            <select id="taskWho" class="input" style="max-width:240px;" [ngModel]="whoSel()" (ngModelChange)="setWho($event)">
              <option value="mine">بتاعتي ({{ v.me.name }})</option>
              <option value="all">كل المسؤولين ({{ num(v.people.length) }})</option>
              @for (n of v.people; track n) { <option [value]="'n:' + n">{{ n }}</option> }
            </select>
            @if (date() !== v.today) { <button type="button" class="btn btn-outline btn-sm" id="btnTaskToday" (click)="setDate(v.today)">النهارده</button> }
          </div>
          @if (!cards().length) {
            <div class="alert-empty" id="tasksEmpty">لا مهام لهذا اليوم{{ canWrite() ? ' — اضغط «مهمة جديدة» لكتابة مهمة لموظف' : '' }}</div>
          } @else {
            <div class="fc-task-grid" id="taskGrid">
              @for (c of cards(); track c.who) {
                <div class="fc-task-card task-card" [attr.data-who]="c.who">
                  <div class="fc-task-head"><span class="fc-task-av">{{ c.who.charAt(0) || '؟' }}</span><b>{{ c.who }}</b><span class="fc-task-n">{{ num(c.open) }} مفتوحة</span></div>
                  <ul>
                    @for (t of c.daily; track t.id) {
                      <li class="fc-daily task-daily" [class.is-done]="t.done" [attr.data-id]="t.id">
                        <input type="checkbox" class="task-done" [checked]="t.done" [disabled]="!t.canManage || busy()" (change)="toggle(t, $any($event.target).checked)">
                        <span class="fc-task-title">{{ t.text }}@if (t.lateDays) { <b style="color:#8e2626;font-size:12px;margin-inline-start:6px">متأخرة {{ t.lateDays }} يوم</b> }<small>كتبها: {{ t.by || '—' }}</small><app-task-claim [t]="t" (changed)="load()" /></span>
                        @if (t.canManage) { <button type="button" class="fc-x task-del" title="حذف" [disabled]="busy()" (click)="remove(t)">×</button> }
                      </li>
                    }
                    @for (t of c.items; track t.id) {
                      <li class="task-item" [class.is-done]="t.done" [attr.data-id]="t.id">
                        <span class="fc-task-kind">{{ t.kind }}</span>
                        <a class="fc-task-title" [routerLink]="t.path" [queryParams]="{ open: t.id }">{{ t.code ? t.code + ' — ' : '' }}{{ t.title }}{{ t.customerName ? ' — ' + t.customerName : '' }}</a>
                        <em>{{ t.stage || t.status || '—' }}</em>
                      </li>
                    }
                  </ul>
                </div>
              }
            </div>
          }
        </section>

        <section class="fc-card" id="myApprovals" style="margin-top:16px;">
          <h4>⏳ بانتظار اعتمادي ({{ num(appr()?.totals?.pending) }})</h4>
          @if (!appr()?.rows?.length) { <div class="alert-empty">مفيش حاجة مستنية اعتمادك</div> }
          @else {
            <ul class="fc-log">
              @for (r of appr().rows.slice(0, 10); track r.id) {
                <li class="appr-row" [attr.data-id]="r.id"><span class="fc-log-ico">{{ r.stale ? '🔴' : '⏳' }}</span>
                  <div class="fc-log-body"><b><a routerLink="/approvals" [queryParams]="{ open: r.id }">{{ r.documentName || r.documentType }} — {{ r.documentId }}</a></b><span>{{ r.amount ? cost(r.amount) : '' }}</span></div>
                  <div class="fc-log-meta"><span>مستني من {{ num(r.ageDays) }} يوم</span></div></li>
              }
            </ul>
            @if (appr().rows.length > 10) { <a routerLink="/approvals" class="btn btn-outline btn-sm">كل الاعتمادات ←</a> }
          }
        </section>

        <section class="fc-card" id="myAlerts" style="margin-top:16px;">
          <h4>🔔 تنبيهاتي ({{ num(alerts()?.totals?.total) }})</h4>
          @if (!alerts()?.rows?.length) { <div class="alert-empty">مفيش تنبيهات</div> }
          @else {
            <ul class="fc-log">
              @for (a of alerts().rows.slice(0, 10); track a.key) {
                <li class="alert-row" [attr.data-level]="a.level"><span class="fc-log-ico">{{ a.level === 'danger' ? '🔴' : '🟠' }}</span>
                  <div class="fc-log-body"><b><a [routerLink]="a.link.path" [queryParams]="a.link.query">{{ a.title }}</a></b><span>{{ a.subject }} — {{ a.detail }}</span></div></li>
              }
            </ul>
            <a routerLink="/alerts" class="btn btn-outline btn-sm">مركز التنبيهات ←</a>
          }
        </section>
      }
    </div>

    @if (form(); as f) {
      <div class="modal-overlay" (click)="form.set(null)">
        <div class="modal" id="taskForm" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>＋ مهمة جديدة</h3><button type="button" class="modal-close" (click)="form.set(null)">×</button></div>
          <div class="modal-body">
            <label class="form-label">الموظف / المسؤول</label>
            <select class="input" id="tWhoUser" [(ngModel)]="f.whoUserId">
              @for (u of d()?.users ?? []; track u.id) { <option [value]="u.id">{{ u.name }}</option> }
              <option value="">اسم تاني (يتكتب)…</option>
            </select>
            @if (!f.whoUserId) { <input class="input" id="tWhoName" style="margin-top:6px;" [(ngModel)]="f.who" placeholder="اكتب الاسم" maxlength="200"> }
            <label class="form-label" style="margin-top:10px;">المهمة (هيعمل إيه)</label>
            <textarea class="input" id="tText" rows="3" [(ngModel)]="f.text" placeholder="مثال: متابعة توريد الحديد للمشروع" maxlength="1000"></textarea>
            <label class="form-label" style="margin-top:10px;">التاريخ</label>
            <input class="input" type="date" id="tDate" [(ngModel)]="f.date">
            <label style="display:flex;gap:8px;align-items:center;margin-top:8px"><input type="checkbox" id="tProof" [(ngModel)]="f.needProof"> «خلصت» محتاجة صورة أو مستند</label>
            @if (formError()) { <div class="alert alert-danger" id="taskFormError" style="margin-top:8px;">{{ formError() }}</div> }
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-primary" id="btnTaskSave" [disabled]="busy()" (click)="save()">حفظ</button>
            <button type="button" class="btn btn-outline" (click)="form.set(null)">إلغاء</button>
          </div>
        </div>
      </div>
    }
  `,
})
export class MyTasksPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  private readonly toast = new LegacyToast();
  readonly num = num; readonly cost = formatCost;
  readonly d = signal<P>(null);
  readonly appr = signal<P>(null);
  readonly alerts = signal<P>(null);
  readonly error = signal('');
  readonly busy = signal(false);
  readonly date = signal('');
  readonly whoSel = signal('mine');
  readonly form = signal<{ whoUserId: string; who: string; text: string; date: string; needProof?: boolean } | null>(null);
  readonly formError = signal('');
  /** نفس قاعدة السيرفر (dailyTasks: write anyEditor) */
  readonly canWrite = computed(() => {
    const p = this.session.me()?.permissions;
    return !!p?.editData && Object.values(p.pages ?? {}).some((x: P) => x?.edit || x?.add);
  });
  /** كارت لكل مسؤول، الأكتر مهام الأول (زي القديمة) */
  readonly cards = computed<Card[]>(() => {
    const v = this.d(); if (!v) return [];
    const by = new Map<string, Card>();
    const slot = (n: string) => { const k = String(n || '').trim() || 'بدون اسم'; if (!by.has(k)) by.set(k, { who: k, daily: [], items: [], open: 0 }); return by.get(k)!; };
    for (const t of v.daily) slot(t.who).daily.push(t);
    for (const t of v.assigned) slot(t.assignedTo).items.push(t);
    for (const c of by.values()) c.open = c.daily.filter((t) => !t.done).length + c.items.filter((t) => !t.done).length;
    return [...by.values()].sort((a, b) => b.daily.length + b.items.length - (a.daily.length + a.items.length));
  });

  ngOnInit() { void this.load(); }

  private seq = 0;
  async load() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    let params = new HttpParams();
    if (this.date()) params = params.set('date', this.date());
    const w = this.whoSel();
    params = params.set('scope', w === 'mine' ? 'mine' : 'all');
    if (w.startsWith('n:')) params = params.set('who', w.slice(2));
    const soft = (u: string) => firstValueFrom(this.http.get<P>(u)).catch(() => null);
    try {
      const [d, a, al] = await Promise.all([firstValueFrom(this.http.get<P>('/api/v1/my-tasks', { params })), soft('/api/v1/reports/approvals'), soft('/api/v1/alerts')]);
      if (my !== this.seq) return;
      this.d.set(d); this.appr.set(a); this.alerts.set(al);
      if (!this.date()) this.date.set(d.date);
    } catch (e) { if (my === this.seq) this.error.set(errorMessage(e)); }
  }
  setDate(v: string) { if (!v) return; this.date.set(v); void this.load(); }
  setWho(v: string) { this.whoSel.set(v); void this.load(); }

  openAdd() {
    const v = this.d();
    const w = this.whoSel();
    const named = w.startsWith('n:') ? w.slice(2) : '';
    const user = named ? v.users.find((u: P) => u.name === named) : v.users.find((u: P) => u.id === v.me.id);
    this.formError.set('');
    this.form.set({ whoUserId: user?.id ?? '', who: user ? '' : named, text: '', date: this.date() || v.today });
  }
  async save() {
    const f = this.form(); if (!f) return;
    if ((!f.whoUserId && !f.who.trim()) || !f.text.trim()) { this.formError.set('اكتب اسم الموظف والمهمة'); return; }
    this.busy.set(true);
    try {
      await firstValueFrom(this.http.post('/api/v1/my-tasks', { ...(f.whoUserId ? { whoUserId: f.whoUserId } : { who: f.who.trim() }), text: f.text.trim(), date: f.date, ...(f.needProof ? { needProof: true } : {}) }));
      this.form.set(null); this.toast.show('اتضافت المهمة');
      this.date.set(f.date); await this.load();
    } catch (e) { this.formError.set(errorMessage(e)); } finally { this.busy.set(false); }
  }
  async toggle(t: P, done: boolean) {
    this.busy.set(true);
    try { await firstValueFrom(this.http.patch(`/api/v1/my-tasks/${t.id}`, { rev: t.rev, done })); await this.load(); }
    catch (e) { this.toast.show(errorMessage(e)); await this.load(); } finally { this.busy.set(false); }
  }
  async remove(t: P) {
    if (!confirm(`حذف المهمة «${t.text}»؟`)) return;
    this.busy.set(true);
    try { await firstValueFrom(this.http.delete(`/api/v1/my-tasks/${t.id}`, { params: { rev: String(t.rev) } })); this.toast.show('اتحذفت المهمة'); await this.load(); }
    catch (e) { this.toast.show(errorMessage(e)); } finally { this.busy.set(false); }
  }
}
