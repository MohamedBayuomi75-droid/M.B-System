import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Component, inject, input, OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { errorMessage } from '../core/session.service';
import { JobSelectComponent } from './job-select.component';
import { DayPipe } from '../core/display.pipes';

interface Item { id: string; name: string }
interface Line { field: string; from: string; to: string }
interface History { id: string; status: string; reason: string; at: string; by: string; decidedBy?: string; effectiveFrom: string; changes: Line[] }
interface Info {
  person: { name: string; departmentId: string; position: string; supervisorId: string; project: string; salary?: string; dailyWage?: string };
  departments: Item[]; supervisors: Item[]; projects: string[]; history: History[]; hiddenWage: boolean;
  approverId: string; canRequest: boolean; canSetApprover: boolean;
}
const STATUS: Record<string, string> = { pending: 'مستني الاعتماد', Approved: 'اتنفّذ', Rejected: 'مرفوض', Returned: 'رجع للتعديل', Withdrawn: 'اتسحب', Cancelled: 'اتلغى', Tampered: 'ما اتنفّذش (المحتوى اتغيّر)' };

/** نافذة «طلب تغيير وظيفي» + السجل الوظيفي (قرار 2026-12-13) */
@Component({
  selector: 'mb-person-change',
  imports: [FormsModule, JobSelectComponent, DayPipe],
  template: `
    <div class="modal-overlay" id="changeModal" (click)="$event.target === $event.currentTarget && closed.emit()">
      <div class="modal" role="dialog" aria-modal="true" style="max-width:640px;">
        <div class="modal-header"><h3>طلب تغيير وظيفي@if (info(); as i) { — {{ i.person.name }} }</h3><button type="button" class="modal-close" (click)="closed.emit()">×</button></div>
        <div class="modal-body">
          @if (error()) { <div class="err" role="alert" id="changeError">{{ error() }}</div> }
          @if (done()) { <p id="changeDone" style="font-weight:700;">{{ done() }}</p> }
          @if (info(); as i) {
            @if (i.canSetApprover) {
              <label style="display:block;margin-bottom:12px;">معتمِد التغيير (رئيس الموارد البشرية)
                <select class="input" id="changeApprover" (change)="setApprover($any($event.target).value)">
                  <option value="" [selected]="!i.approverId">— لسه ما اتحددش —</option>
                  @for (u of users(); track u.id) { <option [value]="u.id" [selected]="u.id === i.approverId">{{ u.name }}</option> }
                </select>
              </label>
            } @else if (!i.approverId) { <p class="err">لسه ما اتحددش معتمِد التغيير — مدير النظام يحدده من النافذة دي.</p> }
            @if (i.canRequest) {
              <div class="form-grid form-grid-2">
                @if (i.departments.length) {
                  <label>القسم
                    <select class="input" id="changeDept" [(ngModel)]="f.departmentId">@for (d of i.departments; track d.id) { <option [value]="d.id">{{ d.name }}</option> }</select>
                  </label>
                }
                <label>الوظيفة <mb-job-select selectId="changePos" [kind]="kind()" [value]="f.position" (valueChange)="f.position = $event" /></label>
                @if (!i.hiddenWage) {
                  @if (temporary()) { <label>اليومية الجديدة<input class="input" id="changeWage" inputmode="decimal" [(ngModel)]="f.dailyWage"></label> }
                  @else { <label>الراتب الجديد<input class="input" id="changeSalary" inputmode="decimal" [(ngModel)]="f.salary"></label> }
                }
                @if (kind() === 'worker') {
                  <label>المشرف
                    <select class="input" id="changeSup" [(ngModel)]="f.supervisorId"><option value="">— من غير تغيير —</option>@for (s of i.supervisors; track s.id) { <option [value]="s.id">{{ s.name }}</option> }</select>
                  </label>
                  <label>المشروع
                    <select class="input" id="changeProject" [(ngModel)]="f.project"><option value="">— من غير تغيير —</option>@for (p of i.projects; track p) { <option [value]="p">{{ p }}</option> }</select>
                  </label>
                }
                <label style="grid-column:1/-1;">السبب *<textarea class="input" id="changeReason" rows="2" [(ngModel)]="f.reason"></textarea></label>
              </div>
              <p class="page-sub">بعد الاعتماد بيتنفّذ لوحده، ويتحسب من أول الشهر الحالي.</p>
            }
            <h4>السجل الوظيفي</h4>
            @for (h of i.history; track h.id) {
              <div class="change-row" style="border-bottom:1px solid var(--line, #e5e0d5);padding:6px 0;">
                <b>{{ status(h.status) }}</b> — {{ h.at | day }} — طلبه {{ h.by }}@if (h.decidedBy) { ، وقرّر {{ h.decidedBy }} }
                <div>@for (c of h.changes; track c.field) { <span style="margin-inline-end:10px;">{{ c.field }}: {{ c.from || '—' }} ← {{ c.to || '—' }}</span> }</div>
                <div class="page-sub" style="margin:0;">{{ h.reason }}</div>
              </div>
            } @empty { <p class="page-sub">مفيش طلبات لسه.</p> }
          }
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline" (click)="closed.emit()">إغلاق</button>
          @if (info()?.canRequest) { <button type="button" class="btn btn-primary" id="btnSendChange" [disabled]="busy()" (click)="send()">إرسال للاعتماد</button> }
        </div>
      </div>
    </div>
  `,
})
export class PersonChangeComponent implements OnInit {
  private readonly http = inject(HttpClient);
  readonly kind = input.required<string>();
  readonly personId = input.required<string>();
  readonly closed = output<void>();
  readonly info = signal<Info | null>(null);
  readonly users = signal<{ id: string; name: string }[]>([]);
  readonly error = signal('');
  readonly done = signal('');
  readonly busy = signal(false);
  f = { departmentId: '', position: '', salary: '', dailyWage: '', supervisorId: '', project: '', reason: '' };

  status = (s: string) => STATUS[s] ?? s;
  /** المشرف والعامل المؤقت باليومية، والباقي بالراتب */
  temporary = () => this.kind() === 'supervisor' || (this.kind() === 'worker' && this.f.departmentId === '__core_workers_temp__');

  async ngOnInit() {
    await this.load();
    const i = this.info();
    if (!i) return;
    this.f.departmentId = i.person.departmentId;
    this.f.position = i.person.position;
    if (i.canSetApprover) {
      try {
        const list = await firstValueFrom(this.http.get<{ id: string; username: string; name?: string; active?: boolean }[]>('/api/users'));
        this.users.set(list.filter((u) => u.active !== false).map((u) => ({ id: u.id, name: u.name || u.username })));
      } catch { /* القايمة للمدير بس */ }
    }
  }

  private async load() {
    try {
      this.info.set(await firstValueFrom(this.http.get<Info>('/api/v1/person-changes', { params: { kind: this.kind(), id: this.personId() } })));
    } catch (e) { this.error.set(errorMessage(e, 'تعذر التحميل')); }
  }

  async setApprover(userId: string) {
    if (!userId) return;
    this.error.set('');
    try { await firstValueFrom(this.http.put('/api/v1/person-changes/approver', { userId })); await this.load(); }
    catch (e) { this.error.set(errorMessage(e, 'تعذر الحفظ')); }
  }

  async send() {
    const i = this.info();
    if (!i) return;
    this.error.set(''); this.done.set(''); this.busy.set(true);
    const body: Record<string, string> = { kind: this.kind(), id: this.personId(), reason: this.f.reason, position: this.f.position };
    if (i.departments.length) body['departmentId'] = this.f.departmentId;
    const wage = this.temporary() ? ['dailyWage', this.f.dailyWage] : ['salary', this.f.salary];
    if (String(wage[1]).trim()) body[wage[0]] = String(wage[1]).trim();
    if (this.f.supervisorId) body['supervisorId'] = this.f.supervisorId;
    if (this.f.project) body['project'] = this.f.project;
    try {
      await firstValueFrom(this.http.post('/api/v1/person-changes', body, { headers: new HttpHeaders({ 'Idempotency-Key': `change-${crypto.randomUUID()}` }) }));
      this.f.reason = '';
      await this.load();
      this.done.set('الطلب اتبعت للاعتماد.'); // بعد ما السجل يتحدّث
    } catch (e) { this.error.set(errorMessage(e, 'تعذر إرسال الطلب')); }
    finally { this.busy.set(false); }
  }
}
