import { HttpClient } from '@angular/common/http';
import { fmtStamp } from '../core/legacy-format';
import { Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { errorMessage } from '../core/session.service';
import { CountUpDirective } from './count-up.directive';
import { DayPipe } from '../core/display.pipes';

type P = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const num = (n: unknown, d = 0) => formatQty(n, d);

/** نوع كل موعد: الاسم في الفلتر، والمطلوب، والمسؤول */
const DATE_TYPES: Record<string, { icon: string; label: string; todo: string; owner: string }> = {
  budget: { icon: '💰', label: 'ميزانية', todo: 'راجع تكلفة المشروع', owner: 'المدير المالي' },
  'supplier-age': { icon: '🧾', label: 'مستحق مورد', todo: 'حدد ميعاد السداد', owner: 'المدير المالي' },
  approval: { icon: '⏳', label: 'اعتماد', todo: 'اعتمد أو ارفض', owner: 'المعتمِد' },
  'project-steps': { icon: '⏰', label: 'خطوة متأخرة', todo: 'تابع خطوة المشروع', owner: 'مدير المشاريع' },
  'project-end': { icon: '🏁', label: 'تسليم مشروع', todo: 'جهّز التسليم', owner: 'مدير المشاريع' },
  'field-item': { icon: '🦺', label: 'بند سلامة / جودة', todo: 'اقفل البند', owner: 'مسؤول السلامة' },
  'person-doc': { icon: '🪪', label: 'مستندات أشخاص', todo: 'جدّد المستند', owner: 'شؤون العاملين' },
  'equip-doc': { icon: '🚜', label: 'رخص معدات', todo: 'جدّد الرخصة', owner: 'مسؤول الحركة' },
  document: { icon: '📁', label: 'مستندات الأرشيف', todo: 'جدّد المستند', owner: 'مسؤول القسم' },
  'stock-min': { icon: '📦', label: 'طلب صنف', todo: 'اطلب كمية', owner: 'أمين المخزن' },
  'invoice-due': { icon: '📅', label: 'استحقاق فاتورة', todo: 'سدّد الفاتورة', owner: 'المحاسب' },
  guarantee: { icon: '🏦', label: 'خطاب ضمان', todo: 'جدّد الخطاب أو رجّعه', owner: 'المحاسب' },
  'cheque-due': { icon: '🧾', label: 'استحقاق شيك', todo: 'تابع الشيك مع البنك', owner: 'المحاسب' },
};
/** الزرار بيقول هيفتح إيه */
const ACTIONS: Record<string, string> = { 'invoice-due': 'فتح الفاتورة', guarantee: 'فتح الضمانات', 'cheque-due': 'فتح الشيكات', 'budget': 'فتح المشروع', 'supplier-age': 'فتح الفاتورة', 'approval': 'فتح الطلب', 'project-steps': 'فتح المشروع', 'project-end': 'فتح المشروع', 'field-item': 'فتح البند', 'person-doc': 'تحديث المستند', 'equip-doc': 'تحديث الرخصة', 'document': 'فتح المستند', 'stock-min': 'فتح الصنف'};
const days = (n: number) => (n === 1 ? 'يوم واحد' : n === 2 ? 'يومين' : `${num(n)} ${n <= 10 ? 'أيام' : 'يوم'}`);
const BUCKETS = [
  { id: 'late', label: 'فات ميعاده' }, { id: 'd7', label: 'خلال 7 أيام' }, { id: 'd30', label: 'من 8 لـ30 يوم' },
  { id: 'd90', label: 'من 31 لـ90 يوم' }, { id: 'later', label: 'بعد 90 يوم' }, { id: 'now', label: 'محتاج تصرف' },
];
const bucketOf = (n: number | null) => (n === null ? 'now' : n < 0 ? 'late' : n <= 7 ? 'd7' : n <= 30 ? 'd30' : n <= 90 ? 'd90' : 'later');

/** مركز المواعيد: التنبيهات ومواعيد تسليم المشاريع، بعدادات وفلتر بالنوع. rules = null يعني مواعيد الشركة كلها */
import { AttachmentsPanelComponent } from './attachments-panel.component';
import { formatQty } from '../core/money';

@Component({
  selector: 'app-dash-dates',
  imports: [FormsModule, RouterLink, CountUpDirective, AttachmentsPanelComponent, DayPipe],
  template: `
    @if (dates().length || (manage() && depts() && follow().admin)) {
        <section class="dash-section dz" data-section="dates" id="dashDates">
          <h3>🗓️ {{ title() }} ({{ num(dates().length) }}) <a routerLink="/alerts" style="font-size:13px;font-weight:400;margin-inline-start:8px;">كل التنبيهات</a></h3>
          <p class="dz-hint">الاسم في كل سطر هو صاحب المستند أو المشروع أو المعدة. «المسؤول» هو المكلّف بالمتابعة، وبتتحدد من «✏️ متابعة».</p>
          <div class="dz-buckets">
            @for (b of buckets(); track b.id) {
              <button type="button" [attr.data-bucket]="b.id" [class.on]="bucket() === b.id" [attr.aria-pressed]="bucket() === b.id" (click)="bucket.set(bucket() === b.id ? '' : b.id)">
                <span>{{ b.label }}</span><b [dzCount]="num(b.count)"></b></button>
            }
          </div>
          <div class="dz-types">
            @for (t of types(); track t.id) {
              <button type="button" [attr.data-type]="t.id" [class.on]="type() === t.id" [attr.aria-pressed]="type() === t.id" (click)="type.set(type() === t.id ? '' : t.id)">{{ t.icon }} {{ t.label }} ({{ num(t.count) }})</button>
            }
          </div>
          @if (manage() && depts() && follow().admin) {
            <div class="dz-depts"><strong>🏢 أقسام المتابعة: مين في أنهي قسم، ومين رئيسه</strong>
              @for (u of follow().users; track u.id) {
                <div class="dz-member" [attr.data-user]="u.id"><b>{{ u.name }}</b>
                  <select class="input" #d [value]="memberOf(u.id).dept" (change)="saveMember(u.id, d.value, h.checked)" [attr.aria-label]="'قسم ' + u.name"><option value="">من غير قسم</option>@for (x of follow().departments; track x.id) { <option [value]="x.id" [selected]="x.id === memberOf(u.id).dept">{{ x.name }}</option> }</select>
                  <label><input type="checkbox" #h [checked]="memberOf(u.id).head" [disabled]="!memberOf(u.id).dept" (change)="saveMember(u.id, d.value, h.checked)"> رئيس القسم</label></div>
              }
              @if (error() && !openKey()) { <div class="alert alert-danger">{{ error() }}</div> }
            </div>
          }
          <div class="dz-rows">
            @if (visibleDates().length) { <div class="dz-head" aria-hidden="true"><span>الموعد</span><span>المطلوب</span><span>المسؤول</span><span>الحالة</span><span></span></div> }
            @for (a of visibleDates(); track a.key; let i = $index) {
              <div class="dz-row" [attr.data-rule]="a.rule" [style.animation-delay.ms]="i * 35">
                <div class="dz-what"><b>{{ a.title }}: @if (a.link) { <a [routerLink]="a.link.path" [queryParams]="a.link.query">{{ a.subject }}</a> } @else { {{ a.subject }} }</b></div>
                <div class="dz-todo"><span class="dz-lbl">المطلوب</span><b>{{ a.todo }}</b>
                  @if (a.note) { <small>{{ a.note }}</small> }
                  @if (a.fu?.extra) { <small>✍️ {{ a.fu.extra }}</small> }</div>
                <div class="dz-owner"><span class="dz-lbl">المسؤول</span>@if (a.fu?.owner) { <b class="dz-who">{{ a.fu.owner }}</b> } @else { <b class="dz-none">لسه ما اتحددش</b> }
                  <small>القسم: {{ deptName(a.dept) }}</small></div>
                <div class="dz-when"><span class="dz-badge" [class.err]="!a.done && a.level === 'danger'" [class.warn]="!a.done && a.level === 'warn'" [class.ok]="a.done">{{ a.done ? 'خلصت' : a.when }}</span><small>{{ a.date | day }}</small>
                  @if (a.fu) { <small class="dz-status">● {{ STATUS[a.fu.status] }}</small> }
                  @if (a.fu && a.fu.priority !== 'normal') { <small [class.dz-bad]="a.fu.priority === 'urgent'">{{ PRIO[a.fu.priority] }}</small> }
                  @if (a.fu?.due) { <small>ميعاد المهمة: {{ a.fu.due }}</small> }
                  @if (a.up) { <small class="dz-bad">{{ a.up }}</small> }
                  @if (a.stillOpen) { <small class="dz-bad" data-still>⚠️ اتقال خلصت، ولسه قايم في البرنامج</small> }</div>
                <div class="dz-btns">
                  @if (canAssign(a) || mine(a)) { <button type="button" class="btn btn-primary btn-sm" data-follow (click)="toggle(a)" [attr.aria-expanded]="openKey() === a.key">{{ openKey() === a.key ? 'إغلاق' : '✏️ متابعة' }}</button> }
                  @if (a.link) { <a class="btn btn-outline btn-sm" data-open [routerLink]="a.link.path" [queryParams]="a.link.query">{{ a.action }}</a> }</div>
                @if (openKey() === a.key) {
                  <form class="dz-assign" (ngSubmit)="save(a)">
                    @if (canAssign(a)) {
                      <label>القسم<select class="input" name="dept" [(ngModel)]="f.dept" (ngModelChange)="f.ownerUserId = ''" [disabled]="!follow().admin">@for (d of follow().departments; track d.id) { <option [value]="d.id">{{ d.name }}</option> }</select></label>
                      <label>المسؤول<select class="input" name="owner" [(ngModel)]="f.ownerUserId"><option value="">رئيس قسم {{ deptName(f.dept) }} (هو يوزّعها)</option>@for (u of people(); track u.id) { <option [value]="u.id">{{ u.name }}</option> }</select></label>
                      <label>الأولوية<select class="input" name="priority" [(ngModel)]="f.priority">@for (p of prios; track p) { <option [value]="p">{{ PRIO[p] }}</option> }</select></label>
                      <label>ميعاد المهمة<input class="input" type="date" name="due" [(ngModel)]="f.due"></label>
                      <label><span>الإثبات</span><span><input type="checkbox" name="needProof" [(ngModel)]="f.needProof"> محتاجة صورة أو مستند</span></label>
                      <label class="wide">تعليمات إضافية على المطلوب<textarea class="input" name="extra" rows="2" maxlength="1000" [(ngModel)]="f.extra" placeholder="اكتب تعليمات للمسؤول"></textarea></label>
                    }
                    <label>الحالة<select class="input" name="status" [(ngModel)]="f.status">@for (s of statuses; track s) { <option [value]="s">{{ STATUS[s] }}</option> }</select></label>
                    <label class="wide">ملاحظة<input class="input" name="note" maxlength="500" [(ngModel)]="f.note" placeholder="اكتب اتعمل إيه، أو سبب الإرجاع"></label>
                    @if (a.fu?.id) { <div class="wide"><app-attachments collection="followUps" [recordId]="a.fu.id" [canEdit]="true" /></div> }
                    <button type="submit" class="btn btn-primary btn-sm" data-save [disabled]="busy()">💾 حفظ</button>
                    @if (error()) { <div class="alert alert-danger wide">{{ error() }}</div> }
                    @if (a.fu?.log?.length) { <ul class="wide dz-log">@for (l of a.fu.log; track $index) { <li><b>{{ l.by }}</b> · {{ at(l.at) }} · {{ l.what }}</li> }</ul> }
                  </form>
                }
              </div>
            } @empty { <p>مفيش مواعيد بالفلتر ده.</p> }
          </div>
          @if (filteredDates().length > limit()) { <button type="button" class="btn btn-outline btn-sm" (click)="allDates.set(!allDates())">{{ allDates() ? 'عرض أقل' : 'عرض الكل (' + num(filteredDates().length) + ')' }}</button> }
        </section>
    }`,
  styles: [`
    .dz { display: block; background: #fff; color: #2b2620; border: 1px solid #e6dfd3; border-radius: 12px; padding: 14px 16px; margin-bottom: 16px; animation: dzIn .45s both; }
    .dz h3 { margin: 0 0 10px; font-size: 15px; }
    .dz .dz-buckets { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 10px; margin-bottom: 10px; }
    .dz .dz-buckets button, .dz .dz-types button { font: inherit; cursor: pointer; border: 1px solid #e6dfd3; background: #fbf8f3; color: #2b2620; transition: transform .15s ease, border-color .15s ease, background .15s ease; }
    .dz .dz-buckets button { border-radius: 12px; padding: 8px 14px; display: grid; text-align: start; font-size: 12px; }
    .dz .dz-buckets b { font-size: 24px; }
    .dz [data-bucket='late'] b, .dz [data-bucket='d7'] b { color: #8e2626; }
    .dz [data-bucket='d30'] b, .dz [data-bucket='now'] b { color: #734500; }
    .dz [data-bucket='d90'] b { color: #8f6d12; }
    .dz .dz-types { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
    .dz .dz-types button { border-radius: 999px; padding: 4px 12px; font-size: 13px; }
    .dz .dz-buckets button:hover, .dz .dz-types button:hover { transform: translateY(-2px); border-color: #d97757; }
    .dz .dz-buckets button.on, .dz .dz-types button.on { border-color: #d97757; background: #fbeade; }
    .dz .dz-rows { border: 1px solid #e6dfd3; border-radius: 12px; overflow: hidden; margin-bottom: 8px; }
    .dz .dz-head, .dz .dz-row { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1.2fr) minmax(0, 1fr) 130px 210px; gap: 12px; align-items: center; padding: 10px 14px; border-inline-start: 4px solid transparent; }
    .dz .dz-head { background: #2b2620; color: #fff; font-size: 13px; font-weight: 600; }
    .dz .dz-head span:nth-child(4) { text-align: center; }
    .dz .dz-row { border-bottom: 1px solid #f0ebe2; animation: dzIn .6s both; animation-delay: 0s !important; transition: background .4s ease; }
    .dz .dz-row:nth-of-type(odd) { background: #fbf8f3; }
    .dz .dz-row:hover { background: #fbeade; }
    .dz .dz-row > div { min-width: 0; overflow-wrap: anywhere; }
    .dz .dz-todo > b, .dz .dz-owner > b { display: block; font-size: 16px; }
    .dz .dz-none { color: #8e2626; }
    .dz .dz-lbl { display: none; }
    .dz .dz-row small { display: block; color: #7a6f62; font-size: 12px; }
    .dz .dz-row:has(.dz-badge.err) { border-inline-start-color: #8e2626; } .dz .dz-row:has(.dz-badge.warn) { border-inline-start-color: #d9a400; }
    .dz .dz-when { display: grid; justify-items: center; gap: 4px; }
    .dz .dz-badge { border: 1px solid currentColor; border-radius: 999px; padding: 2px 10px; font-size: 12px; }
    .dz .dz-badge.err { color: #8e2626; } .dz .dz-badge.warn { color: #734500; }
    .dz .dz-assign { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 10px; align-items: end; background: #fbf8f3; border-radius: 10px; padding: 12px; }
    .dz .dz-assign label { display: grid; gap: 4px; font-size: 13px; margin: 0; min-width: 160px; }
    .dz .dz-assign .input { margin: 0; }
    .dz .dz-assign .wide { flex: 1 1 100%; }
    .dz .dz-log { list-style: none; margin: 0; padding: 0; font-size: 12px; color: #7a6f62; }
    .dz .dz-row:has(.dz-badge.ok) { border-inline-start-color: #8f6d12; opacity: .75; }
    .dz .dz-badge.ok { color: #8f6d12; }
    .dz .dz-row .dz-bad { color: #8e2626; }
    .dz .dz-who { color: #8f6d12; }
    .dz .dz-depts { border: 1px solid #e6dfd3; border-radius: 12px; padding: 10px 14px; margin-bottom: 10px; background: #fbf8f3; }
    .dz .dz-member { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; padding: 6px 0; }
    .dz .dz-member b { min-width: 160px; }
    .dz .dz-member .input { width: auto; margin: 0; }
    .dz .dz-member label { margin: 0; display: flex; gap: 6px; align-items: center; }
    .dz .dz-rows > p { margin: 0; padding: 14px; }
    .dz .dz-hint { margin: 0 0 10px; font-size: 12px; color: #7a6f62; }
    .dz .dz-btns { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; }
    @keyframes dzIn { from { transform: translateY(14px); } }
    @media (max-width: 900px) { .dz .dz-head { display: none; } .dz .dz-row { grid-template-columns: minmax(0, 1fr); } .dz .dz-lbl { display: block; color: #7a6f62; font-size: 12px; } .dz .dz-when { justify-items: start; } .dz .dz-btns { justify-content: flex-start; } }
    @media (prefers-reduced-motion: reduce) { .dz, .dz * { animation: none !important; transition: none !important; } }
  `],
})
export class DashDatesComponent implements OnInit {
  readonly alerts = input<P>(null);
  readonly ends = input<P>(null);
  readonly rules = input<string[] | null>(null);
  readonly title = input('المواعيد والمتابعة');
  readonly limit = input(15);
  readonly manage = input(false);
  /** كارت أقسام المتابعة (مكان واحد بس: قسم المهام) */
  readonly depts = input(true);
  /** اللي ليه متابعة بس (قسم المهام): باقي المواعيد في تبويبات مركز المتابعة */
  readonly followOnly = input(false);
  /** المتابعة (زي النموذج): المسؤول والحالة محفوظين في السيرفر، وهو اللي بيقرر مين يوزّع */
  private readonly http = inject(HttpClient);
  readonly changed = output<void>();
  readonly follow = signal<P>({ me: '', assignable: [], users: [], items: [] });
  readonly openKey = signal('');
  readonly busy = signal(false);
  readonly error = signal('');
  readonly STATUS: Record<string, string> = { todo: 'لسه', doing: 'شغال فيها', done: 'خلصت', review: '⏳ مستنية تأكيد' };
  readonly PRIO: Record<string, string> = { urgent: '🔴 عاجل', high: '🟠 مهم', normal: 'عادي' };
  readonly statuses = ['todo', 'doing', 'done'];
  readonly prios = ['urgent', 'high', 'normal'];
  f = { dept: 'eng', ownerUserId: '', priority: 'normal', due: '', extra: '', status: 'todo', note: '', needProof: false };
  ngOnInit() { void this.loadFollow(); }
  private async loadFollow() {
    try { this.follow.set(await firstValueFrom(this.http.get<P>('/api/v1/follow-ups'))); } catch { /* من غير متابعة */ }
  }
  private prefix(key: string) { const p = key.split(':'); return p[0] === 'person-doc' || p[0] === 'document' ? `${p[0]}:${p[1]}` : p[0]; }
  canAssign(a: P) { return this.follow().assignable.includes(this.prefix(a.key)) || (this.follow().headOf ?? []).includes(a.dept); }
  deptName(id: string) { return this.follow().departments?.find((d: P) => d.id === id)?.name ?? ''; }
  /** أعضاء القسم المختار (لو لسه من غير أعضاء: كل المستخدمين) */
  people(): P[] {
    const ids = (this.follow().members ?? []).filter((m: P) => m.dept === this.f.dept).map((m: P) => m.userId);
    return ids.length ? this.follow().users.filter((u: P) => ids.includes(u.id)) : this.follow().users;
  }
  memberOf(userId: string): P { return this.follow().members?.find((m: P) => m.userId === userId) ?? { dept: '', head: false }; }
  async saveMember(userId: string, dept: string, head: boolean) {
    this.error.set('');
    try { await firstValueFrom(this.http.put('/api/v1/follow-ups/members', { userId, dept, head: !!dept && head })); }
    catch (e) { this.error.set(errorMessage(e, 'تعذر حفظ القسم')); }
    await this.loadFollow(); this.changed.emit();
  }
  mine(a: P) { return !!a.fu && a.fu.ownerUserId === this.follow().me; }
  at(iso: string) { return fmtStamp(iso); }
  toggle(a: P) {
    if (this.openKey() === a.key) { this.openKey.set(''); return; }
    const u = a.fu;
    this.f = { dept: a.dept, ownerUserId: u?.ownerUserId ?? '', priority: u?.priority ?? 'normal', due: u?.due ?? '', extra: u?.extra ?? '', status: u?.status === 'review' ? (this.canAssign(a) ? 'done' : 'doing') : u?.status ?? 'todo', note: '', needProof: !!u?.needProof };
    this.error.set(''); this.openKey.set(a.key);
  }
  async save(a: P) {
    const { dept, ownerUserId, priority, due, extra, status, note, needProof } = this.f;
    this.busy.set(true); this.error.set('');
    try {
      await firstValueFrom(this.http.put('/api/v1/follow-ups', { key: a.key, rev: a.fu?.rev ?? 0, status, note, ...(this.canAssign(a) ? { ownerUserId, priority, due, extra, needProof } : {}), ...(this.follow().admin ? { dept } : {}) }));
      await this.loadFollow(); this.openKey.set(''); this.changed.emit();
    } catch (e) { this.error.set(errorMessage(e, 'تعذر حفظ المتابعة')); }
    finally { this.busy.set(false); }
  }
  readonly num = num;
  readonly bucket = signal('');
  readonly type = signal('');
  readonly allDates = signal(false);
  /** التنبيهات + مواعيد تسليم المشاريع الجارية، الأقرب ميعادًا الأول */
  readonly dates = computed<P[]>(() => {
    const today = this.alerts()?.today ?? this.ends()?.today;
    if (!today) return [];
    const ends: P[] = (this.ends()?.rows ?? []).filter((p: P) => p.active && p.end).map((p: P) => ({
      key: `project-end:${p.id}`, rule: 'project-end', level: p.late ? 'danger' : 'warn', title: 'ميعاد تسليم المشروع', subject: p.name || p.code,
      detail: p.progress === null ? '' : `الإنجاز ${num(p.progress)}%`, date: String(p.end).slice(0, 10), link: { path: '/projects', query: { open: p.id } },
    }));
    const rows: P[] = [...(this.alerts()?.rows ?? []), ...ends].map((a: P) => {
      const n = a.date ? Math.round((Date.parse(a.date) - Date.parse(today)) / 86400000) : null;
      const t = DATE_TYPES[a.rule];
      const when = n === null ? 'محتاج تصرف' : n === 0 ? 'النهارده' : n < 0 ? `فات ${days(-n)}` : `باقي ${days(n)}`;
      const detail = a.rule === 'budget' ? String(a.detail).replace(/\d+\.\d{2}/g, (x) => num(x, 2)) : a.detail;
      // التاريخ والأيام ظاهرين لوحدهم، فالتفاصيل بتتكتب بس لما تضيف حاجة
      const note = ['person-doc', 'equip-doc'].includes(a.rule) ? '' : a.rule === 'document' ? String(detail).split(' · ')[0] : detail;
      return { ...a, detail, note, action: ACTIONS[a.rule] ?? 'فتح', days: n, bucket: bucketOf(n), when, todo: t?.todo ?? '', owner: t?.owner ?? '' };
    });
    const follow = new Map<string, P>(this.follow().items.map((u: P) => [u.key, u]));
    // المكلّف من غير صلاحية على صفحة الموعد: سطره بيتبني من المتابعة نفسها، عشان يقدر يغيّر الحالة
    const shown = new Set(rows.map((a) => a.key));
    for (const u of follow.values()) {
      const mineRow = u.ownerUserId === this.follow().me || (this.follow().headOf ?? []).includes(u.dept);
      if (!mineRow || u.status === 'done' || shown.has(u.key)) continue;
      const rule = String(u.key).split(':')[0], t = DATE_TYPES[rule];
      const n = u.date ? Math.round((Date.parse(u.date) - Date.parse(today)) / 86400000) : null;
      rows.push({ key: u.key, rule, level: n !== null && n < 0 ? 'danger' : 'warn', title: u.title, subject: u.subject, date: u.date, link: null, note: '',
        days: n, bucket: bucketOf(n), when: n === null ? 'محتاج تصرف' : n === 0 ? 'النهارده' : n < 0 ? `فات ${days(-n)}` : `باقي ${days(n)}`, todo: t?.todo ?? '', fu: u, done: false, dept: u.dept, up: '' });
    }
    for (const a of rows) {
      a.fu = follow.get(a.key); a.done = a.fu?.status === 'done';
      a.stillOpen = !!a.link && ['done', 'review'].includes(a.fu?.status);
      a.dept = a.fu?.dept || this.follow().ruleDept?.[this.prefix(a.key)] || this.follow().ruleDept?.[a.rule] || 'eng';
      // التصعيد زي النموذج: فات ميعاد المهمة (أو الموعد) ولسه ما خلصتش
      const ref = a.fu?.due || a.date;
      const late = a.done || !ref ? 0 : Math.round((Date.parse(today) - Date.parse(ref)) / 86400000);
      a.up = late > 7 ? '⬆️ اتصعّدت للمدير' : late > 0 ? '⬆️ اتصعّدت لرئيس القسم' : '';
    }
    rows.sort((x, y) => Number(x.done) - Number(y.done) || (x.days ?? -0.5) - (y.days ?? -0.5)); // الفايت الأول، وبعده اللي من غير ميعاد، وبعده الجاي، واللي خلص في الآخر
    const rules = this.rules(), list = this.followOnly() ? rows.filter((a) => a.fu) : rows;
    return rules ? list.filter((a) => rules.includes(a.rule)) : list;
  });
  readonly buckets = computed(() => BUCKETS.map((b) => ({ ...b, count: this.dates().filter((a) => !a.done && a.bucket === b.id).length })).filter((b) => b.count));
  readonly types = computed(() => Object.entries(DATE_TYPES).map(([id, t]) => ({ id, ...t, count: this.dates().filter((a) => a.rule === id).length })).filter((t) => t.count));
  readonly filteredDates = computed(() => this.dates().filter((a) => (!this.bucket() || (!a.done && a.bucket === this.bucket())) && (!this.type() || a.rule === this.type())));
  readonly visibleDates = computed(() => (this.allDates() ? this.filteredDates() : this.filteredDates().slice(0, this.limit())));
}
