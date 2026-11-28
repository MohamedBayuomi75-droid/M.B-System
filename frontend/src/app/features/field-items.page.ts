import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { errorMessage, SessionService } from '../core/session.service';
import { AttachmentsPanelComponent } from './attachments-panel.component';
import { LegacyToast } from './legacy-toast';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
const PAGE_SIZE = 20;
const EMPTY = { kind: '', projectId: '', status: '', priority: '', ownerId: '', overdue: '', openOnly: '', q: '' };
const fmtDate = (v: unknown) => { const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${Number(m[3])}/${Number(m[2])}/${m[1]}` : '—'; };
const fmtTime = (v: unknown) => { const d = new Date(String(v || '')); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' }); };

/**
 * سجل بنود السلامة والجودة (9.1، DEC-0146) — شاشة جديدة (مالهاش أصل في البرنامج القديم) بنفس شكله: الكروت، والفلاتر، والجدول، والنوافذ.
 * التسجيل والتعديل، وتغيير الحالة (الرجوع بسبب، والإغلاق بدليل وملاحظة ومن شخص غير اللي فتح)، والمرفقات، وسجل التغييرات.
 * الأنواع الخاصة (الحادث، والخطر، والتفتيش، والإجراء التصحيحي، وطلب الفحص، وعدم المطابقة، والمحضر) بتتفتح مع حزمها (9.2–9.5).
 */
@Component({
  selector: 'app-field-items',
  imports: [FormsModule, AttachmentsPanelComponent],
  template: `
    <div class="page">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
        <div><h2 class="page-title" style="margin:0;">سجل البنود — السلامة والجودة</h2><p class="page-sub" style="margin:4px 0 0;">كل بند ليه مسؤول وموعد، وبيتقفل بدليل ومن شخص غير اللي فتحه</p></div>
        <div class="btn-row">@if (canAdd) { <button type="button" class="btn btn-primary" id="btnAddItem" (click)="openEdit(null)">+ بند جديد</button> }</div>
      </div>
      @if (data(); as d) {
        <div class="stats-row" id="fiCards" style="margin-bottom:12px;display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px;">
          <div class="stat-card"><div class="num">{{ d.cards.open }}</div><div class="lbl">مفتوح / قيد التنفيذ</div></div>
          <div class="stat-card"><div class="num">{{ d.cards.pendingVerification }}</div><div class="lbl">مستني تحقق</div></div>
          <div class="stat-card" [class.debt]="d.cards.overdue"><div class="num">{{ d.cards.overdue }}</div><div class="lbl">متأخر</div></div>
          <div class="stat-card"><div class="num">{{ d.cards.closed }}</div><div class="lbl">مقفول</div></div>
        </div>
      }
      <div class="filters-bar">
        <input type="search" id="fiSearch" class="input" placeholder="بحث: رقم، عنوان، مشروع، مسؤول..." style="min-width:200px;" [(ngModel)]="f.q" (ngModelChange)="reload(true)">
        <select id="fiKind" class="input" [(ngModel)]="f.kind" (ngModelChange)="reload()"><option value="">كل الأنواع</option>@for (k of opts()?.kinds || []; track k.code) { <option [value]="k.code">{{ k.label }}</option> }</select>
        <select id="fiProject" class="input" [(ngModel)]="f.projectId" (ngModelChange)="reload()"><option value="">كل المشاريع</option>@for (p of opts()?.projects || []; track p.id) { <option [value]="p.id">{{ p.name }}</option> }</select>
        <select id="fiStatus" class="input" [(ngModel)]="f.status" (ngModelChange)="reload()"><option value="">كل الحالات</option>@for (s of opts()?.statuses || []; track s.code) { <option [value]="s.code">{{ s.label }}</option> }</select>
        <select id="fiPriority" class="input" [(ngModel)]="f.priority" (ngModelChange)="reload()"><option value="">كل الأولويات</option>@for (s of opts()?.priorities || []; track s.code) { <option [value]="s.code">{{ s.label }}</option> }</select>
        <select id="fiOwner" class="input" [(ngModel)]="f.ownerId" (ngModelChange)="reload()"><option value="">كل المسؤولين</option>@for (x of opts()?.users || []; track x.id) { <option [value]="x.id">{{ x.name }}</option> }</select>
        <label style="font-size:13px;"><input type="checkbox" id="fiOverdue" [ngModel]="f.overdue === '1'" (ngModelChange)="f.overdue = $event ? '1' : ''; reload()"> المتأخر بس</label>
        <button type="button" class="btn btn-outline btn-sm" id="fiClear" (click)="f = { ...empty }; reload()">مسح الفلاتر</button>
      </div>
      @if (error() && !modal() && !detail()) { <div class="err" role="alert" id="fiError">{{ error() }}</div> }
      <div class="table-wrap"><table class="data-table" id="fiTable">
        <thead><tr><th>الرقم</th><th>النوع</th><th>المشروع</th><th>التاريخ</th><th>العنوان</th><th>المسؤول</th><th>الموعد</th><th>الأولوية</th><th>الحالة</th><th>الدليل</th><th></th></tr></thead>
        <tbody>
          @for (r of pageRows(); track r.id) {
            <tr [attr.data-id]="r.id">
              <td style="white-space:nowrap;"><strong>{{ r.number }}</strong></td><td>{{ r.kindLabel }}</td><td>{{ r.project }}</td><td>{{ fmtDate(r.date) }}</td><td>{{ r.title }}</td><td>{{ r.owner || '—' }}</td>
              <td [style.color]="r.overdue ? 'var(--debt)' : null">{{ r.dueDate ? fmtDate(r.dueDate) : '—' }}@if (r.overdue) { <span class="badge badge-err" style="margin-inline-start:4px;">متأخر</span> }</td>
              <td><span class="badge {{ r.priority === 'critical' || r.priority === 'high' ? 'badge-err' : r.priority === 'medium' ? 'badge-warn' : 'badge-ok' }}">{{ r.priorityLabel }}</span></td>
              <td><span class="badge {{ r.status === 'closed' ? 'badge-ok' : r.status === 'pending_verification' ? 'badge-warn' : 'badge-muted' }}">{{ r.statusLabel }}</span></td>
              <td>{{ r.evidence || '—' }}</td>
              <td style="white-space:nowrap;"><button type="button" class="icon-btn btn-view-fi" [attr.data-id]="r.id" title="التفاصيل" (click)="openDetail(r.id)">👁️</button>{{ ' ' }}@if (canEdit && r.status !== 'closed') {<button type="button" class="icon-btn btn-edit-fi" [attr.data-id]="r.id" title="تعديل" (click)="openEditById(r.id)">✏️</button>}</td>
            </tr>
          } @empty { <tr><td colspan="11" style="text-align:center;color:var(--ink-soft);padding:28px;">لا بنود — اضغط «+ بند جديد»</td></tr> }
        </tbody>
      </table></div>
      <div class="btn-row table-pager" data-pager="fieldItems" style="justify-content:space-between;align-items:center;margin-top:10px;flex-wrap:wrap;gap:8px;">
        <span style="font-size:13px;color:var(--ink-soft);">عرض {{ rows().length ? (curPage() - 1) * 20 + 1 : 0 }}–{{ min(curPage() * 20, rows().length) }} من {{ rows().length }} <span style="opacity:.75;">(20 صف لكل صفحة)</span></span>
        <div style="display:flex;gap:8px;align-items:center;"><button type="button" class="btn btn-outline btn-sm" [disabled]="curPage() <= 1" (click)="page.set(curPage() - 1)">السابق</button><span style="font-size:13px;font-weight:700;">صفحة {{ curPage() }} / {{ pages() }}</span><button type="button" class="btn btn-outline btn-sm" [disabled]="curPage() >= pages()" (click)="page.set(curPage() + 1)">التالي</button></div>
      </div>
    </div>

    @if (modal() && opts(); as o) {
      <div class="modal-overlay" id="appModal" (click)="$event.target === $event.currentTarget && modal.set(false)">
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-header"><h3>{{ e.id ? 'تعديل بند ' + e.number : 'بند جديد' }}</h3><button type="button" class="modal-close" (click)="modal.set(false)">×</button></div>
          <div class="modal-body">
            <div class="form-grid form-grid-2">
              <label>النوع *<select class="input" id="fiFKind" [(ngModel)]="e.kind" [disabled]="!!e.id">@for (k of o.kinds; track k.code) { <option [value]="k.code" [disabled]="!k.enabled && k.code !== e.kind">{{ k.label }}{{ k.enabled ? '' : ' (مع حزمته)' }}</option> }</select></label>
              <label>المشروع *<select class="input" id="fiFProject" [(ngModel)]="e.projectId"><option value="">— اختر —</option>@for (p of o.projects; track p.id) { <option [value]="p.id">{{ (p.code ? p.code + ' — ' : '') + p.name }}</option> }</select></label>
              <label>التاريخ *<input class="input" id="fiFDate" type="date" [(ngModel)]="e.date"></label>
              <label>الأولوية<select class="input" id="fiFPriority" [(ngModel)]="e.priority">@for (s of o.priorities; track s.code) { <option [value]="s.code">{{ s.label }}</option> }</select></label>
              <label style="grid-column:1/-1;">العنوان *<input class="input" id="fiFTitle" [(ngModel)]="e.title"></label>
              <label>المسؤول<select class="input" id="fiFOwner" [(ngModel)]="e.ownerId"><option value="">— بدون —</option>@for (x of o.users; track x.id) { <option [value]="x.id">{{ x.name }}</option> }</select></label>
              <label>الموعد<input class="input" id="fiFDue" type="date" [(ngModel)]="e.dueDate"></label>
              <label style="grid-column:1/-1;">الوصف<textarea class="input" id="fiFDesc" rows="4" [(ngModel)]="e.description"></textarea></label>
            </div>
            @if (error()) { <div class="err" role="alert" id="fiModalError">{{ error() }}</div> }
          </div>
          <div class="modal-footer"><button type="button" class="btn btn-outline" (click)="modal.set(false)">إلغاء</button><button type="button" class="btn btn-primary" id="btnSaveItem" [disabled]="saving()" (click)="save()">{{ e.id ? 'حفظ التعديل' : 'حفظ' }}</button></div>
        </div>
      </div>
    }
    @if (detail(); as x) {
      <div class="modal-overlay" id="appModal" (click)="$event.target === $event.currentTarget && detail.set(null)">
        <div class="modal" role="dialog" aria-modal="true" style="max-width:760px;">
          <div class="modal-header"><h3>{{ x.number }} — {{ x.kindLabel }}</h3><button type="button" class="modal-close" (click)="detail.set(null)">×</button></div>
          <div class="modal-body">
            <div class="form-grid form-grid-2" id="fiInfo" style="font-size:13.5px;">
              <div><b>المشروع:</b> {{ x.project }}</div><div><b>التاريخ:</b> {{ fmtDate(x.date) }}</div>
              <div><b>المسؤول:</b> {{ x.owner || '—' }}</div><div><b>الموعد:</b> {{ x.dueDate ? fmtDate(x.dueDate) : '—' }}@if (x.overdue) { <span class="badge badge-err">متأخر</span> }</div>
              <div><b>الأولوية:</b> {{ x.priorityLabel }}</div><div><b>الحالة:</b> <span id="fiStatusNow">{{ x.statusLabel }}</span></div>
              <div><b>فتحه:</b> {{ x.openedBy }}</div>@if (x.closedBy) { <div><b>قفله:</b> {{ x.closedBy }} — {{ fmtTime(x.closedAt) }}</div> }
              <div style="grid-column:1/-1;"><b>العنوان:</b> {{ x.title }}</div>
              @if (x.description) { <div style="grid-column:1/-1;white-space:pre-wrap;"><b>الوصف:</b> {{ x.description }}</div> }
              @if (x.closureNote) { <div style="grid-column:1/-1;"><b>ملاحظة الإغلاق:</b> {{ x.closureNote }}</div> }
            </div>
            <div style="margin-top:12px;"><app-attachments collection="safety.items" [recordId]="x.id" [canEdit]="canEdit && x.status !== 'closed'" /></div>
            @if (canEdit && x.next.length) {
              <div class="section-title" style="margin-top:12px;">تغيير الحالة</div>
              <label style="display:block;">ملاحظة (إلزامية في الرجوع والإغلاق)<textarea class="input" id="fiNote" rows="2" [(ngModel)]="note"></textarea></label>
              <div class="btn-row" style="margin-top:8px;" id="fiNext">@for (s of x.next; track s.code) { <button type="button" class="btn {{ s.code === 'closed' ? 'btn-primary' : 'btn-outline' }} btn-sm btn-to" [attr.data-to]="s.code" [disabled]="saving()" (click)="transition(x, s.code)">{{ s.code === 'closed' ? 'إغلاق' : s.label }}</button> }</div>
              @if (x.status === 'pending_verification' && x.openedById === myId) { <p class="muted" style="font-size:12px;margin:6px 0 0;">الإغلاق لازم يكون من شخص غير اللي فتح البند.</p> }
            }
            @if (error()) { <div class="err" role="alert" id="fiDetailError">{{ error() }}</div> }
            <div class="section-title" style="margin-top:14px;">سجل التغييرات</div>
            <div class="table-wrap"><table class="data-table" id="fiHistory"><thead><tr><th>الوقت</th><th>بواسطة</th><th>الحدث</th><th>ملاحظة</th></tr></thead><tbody>
              @for (h of x.history; track $index) { <tr><td>{{ fmtTime(h.at) }}</td><td>{{ h.by_name }}</td><td>{{ actionLabel(h) }}</td><td>{{ h.note || '' }}</td></tr> }
            </tbody></table></div>
          </div>
          <div class="modal-footer"><button type="button" class="btn btn-outline" (click)="detail.set(null)">إغلاق النافذة</button></div>
        </div>
      </div>
    }`,
})
export class FieldItemsPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  private readonly toast = new LegacyToast();
  readonly canAdd = this.session.can('safety.items', 'add');
  readonly canEdit = this.session.can('safety.items', 'edit');
  readonly myId = (this.session.me() as { id?: string } | null)?.id || '';
  readonly empty = EMPTY;
  readonly data = signal<P | null>(null);
  readonly opts = signal<P | null>(null);
  readonly error = signal('');
  readonly page = signal(1);
  readonly modal = signal(false);
  readonly detail = signal<P | null>(null);
  readonly saving = signal(false);
  readonly rows = computed<P[]>(() => this.data()?.rows || []);
  readonly pages = computed(() => Math.max(1, Math.ceil(this.rows().length / PAGE_SIZE)));
  readonly curPage = computed(() => Math.min(this.page(), this.pages()));
  readonly pageRows = computed(() => this.rows().slice((this.curPage() - 1) * PAGE_SIZE, this.curPage() * PAGE_SIZE));
  f: P = { ...EMPTY };
  e: P = {};
  note = '';
  private qTimer?: ReturnType<typeof setTimeout>;
  fmtDate = fmtDate; fmtTime = fmtTime; min = Math.min;
  actionLabel(h: P) {
    const st = (c: string) => (this.opts()?.statuses || []).find((s: P) => s.code === c)?.label || c;
    return h.action === 'created' ? 'اتسجّل' : h.action === 'updated' ? `اتعدّل (${Object.keys(h.changes || {}).length} خانة)` : h.action === 'closed' ? 'اتقفل' : h.action === 'reopened' ? 'اتفتح تاني' : `${st(h.from_status)} ← ${st(h.to_status)}`;
  }

  ngOnInit() { void this.loadOpts(); void this.load(); }
  private async loadOpts() { try { this.opts.set(await firstValueFrom(this.http.get<P>('/api/v1/field-items/form-options'))); } catch (err) { this.error.set(errorMessage(err, 'تعذر التحميل')); } }
  reload(debounce = false) {
    clearTimeout(this.qTimer);
    if (debounce) { this.qTimer = setTimeout(() => { this.page.set(1); void this.load(); }, 250); return; }
    this.page.set(1); void this.load();
  }
  async load() {
    this.error.set('');
    let params = new HttpParams(); for (const [k, v] of Object.entries(this.f)) if (v) params = params.set(k, String(v));
    try { this.data.set(await firstValueFrom(this.http.get<P>('/api/v1/field-items', { params }))); } catch (err) { this.error.set(errorMessage(err, 'تعذر التحميل')); }
  }
  async openEditById(id: string) { try { await this.openEdit(await firstValueFrom(this.http.get<P>(`/api/v1/field-items/${encodeURIComponent(id)}`))); } catch (err) { this.error.set(errorMessage(err, 'تعذر الفتح')); } }
  async openEdit(x: P | null) {
    this.error.set('');
    if (!this.opts()) await this.loadOpts();
    const o = this.opts();
    this.e = x ? { id: x.id, number: x.number, rev: x.rev, kind: x.kind, projectId: x.projectId, date: x.date, title: x.title, description: x.description, ownerId: x.ownerId || '', dueDate: x.dueDate || '', priority: x.priority }
      : { id: '', kind: (o.kinds.find((k: P) => k.enabled) || o.kinds[0]).code, projectId: this.f.projectId || (o.projects.length === 1 ? o.projects[0].id : ''), date: o.today, title: '', description: '', ownerId: '', dueDate: '', priority: 'medium' };
    this.modal.set(true);
  }
  async save() {
    const e = this.e;
    if (!e.projectId) { this.toast.show('اختار المشروع'); return; }
    if (!String(e.title || '').trim()) { this.toast.show('اكتب العنوان'); return; }
    const body: P = { kind: e.kind, projectId: e.projectId, date: e.date, title: e.title, description: e.description, ownerId: e.ownerId || undefined, dueDate: e.dueDate || '', priority: e.priority };
    this.saving.set(true); this.error.set('');
    try {
      const r: P = e.id ? await firstValueFrom(this.http.patch(`/api/v1/field-items/${encodeURIComponent(e.id)}`, { ...body, rev: e.rev }))
        : await firstValueFrom(this.http.post('/api/v1/field-items', body, { headers: new HttpHeaders({ 'Idempotency-Key': `fi-${crypto.randomUUID()}` }) }));
      this.modal.set(false); this.toast.show(e.id ? 'تم التعديل' : `اتسجّل ${r.number}`); await this.load();
    } catch (err) { const m = errorMessage(err, 'تعذّر الحفظ'); this.toast.show(m); this.error.set(m); } finally { this.saving.set(false); }
  }
  async openDetail(id: string) {
    this.error.set(''); this.note = '';
    try { this.detail.set(await firstValueFrom(this.http.get<P>(`/api/v1/field-items/${encodeURIComponent(id)}`))); } catch (err) { this.error.set(errorMessage(err, 'تعذر الفتح')); }
  }
  async transition(x: P, to: string) {
    this.saving.set(true); this.error.set('');
    try {
      this.detail.set(await firstValueFrom(this.http.post<P>(`/api/v1/field-items/${encodeURIComponent(x.id)}/transition`, { to, rev: x.rev, note: this.note })));
      this.note = ''; this.toast.show('تم'); await this.load();
    } catch (err) { const m = errorMessage(err, 'تعذّر التغيير'); this.toast.show(m); this.error.set(m); } finally { this.saving.set(false); }
  }
}
