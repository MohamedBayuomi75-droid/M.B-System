import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { errorMessage, SessionService } from '../core/session.service';
import { LegacyToast } from './legacy-toast';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
type Tab = 'accounts' | 'costCenters' | 'periods';
const PAGE: Record<Tab, string> = { accounts: 'gl.accounts', costCenters: 'gl.costCenters', periods: 'gl.periods' };
const fmtTime = (v: unknown) => { const d = new Date(String(v || '')); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' }); };

/**
 * المحاسبة العامة — الأساس (10.1، DEC-0148): دليل الحسابات (والدليل المقترح)، ومراكز التكلفة، والسنة المالية وفتراتها.
 * شاشة جديدة (مالهاش أصل قديم) بشكل البرنامج القديم: تبويبات، وكروت، وجداول، ونوافذ. القيود والترحيل في 10.2+ (وضع ظل).
 */
@Component({
  selector: 'app-accounting',
  imports: [FormsModule, RouterLink],
  template: `
    <div class="page">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px;">
        <div><h2 class="page-title" style="margin:0;">المحاسبة العامة</h2><p class="page-sub" style="margin:4px 0 0;">وضع ظل — القيود والأرصدة مش رسمية لحد التفعيل بتوقيع المدير المالي</p></div>
      </div>
      <div class="btn-row" id="glTabs" style="margin-bottom:12px;">
        <a class="btn btn-sm {{ tab() === 'accounts' ? 'btn-primary' : 'btn-outline' }}" routerLink="/accounting/accounts" data-tab="accounts">دليل الحسابات</a>
        <a class="btn btn-sm {{ tab() === 'costCenters' ? 'btn-primary' : 'btn-outline' }}" routerLink="/accounting/cost-centers" data-tab="costCenters">مراكز التكلفة</a>
        <a class="btn btn-sm {{ tab() === 'periods' ? 'btn-primary' : 'btn-outline' }}" routerLink="/accounting/periods" data-tab="periods">السنة المالية والفترات</a>
      </div>
      @if (error() && !modal()) { <div class="err" role="alert" id="glError">{{ error() }}</div> }

      @switch (tab()) {
        @case ('accounts') {
          @if (acc(); as a) {
            @if (a.empty) {
              <div class="card" id="glEmpty" style="padding:22px;text-align:center;">
                <p style="margin:0 0 10px;">الدليل فاضي. تقدر تحمّل <b>الدليل المقترح لشركة مقاولات</b> (5 مجموعات، 4 مستويات) وبعدين المحاسب يراجعه ويعدّله، أو تبدأ بحساب رئيسي.</p>
                <div class="btn-row" style="justify-content:center;">@if (can('add')) { <button type="button" class="btn btn-primary" id="btnLoadTemplate" [disabled]="saving()" (click)="loadTemplate()">تحميل الدليل المقترح</button><button type="button" class="btn btn-outline" (click)="openAccount(null, null)">+ حساب رئيسي</button> }</div>
              </div>
            } @else {
              <div class="stats-row" id="glAccCards" style="margin-bottom:12px;display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px;">
                <div class="stat-card"><div class="num">{{ a.cards.total }}</div><div class="lbl">حساب</div></div>
                <div class="stat-card"><div class="num">{{ a.cards.postable }}</div><div class="lbl">تحليلي (بيترحّل عليه)</div></div>
                <div class="stat-card"><div class="num">{{ a.cards.withCostCenter }}</div><div class="lbl">مركز التكلفة إلزامي</div></div>
                <div class="stat-card"><div class="num">{{ a.cards.inactive }}</div><div class="lbl">موقوف</div></div>
              </div>
              <div class="filters-bar">
                <input type="search" id="glAccSearch" class="input" placeholder="بحث بالكود أو الاسم..." style="min-width:200px;" [(ngModel)]="q">
                <select id="glAccType" class="input" [(ngModel)]="typeF"><option value="">كل الأنواع</option>@for (t of a.types; track t.code) { <option [value]="t.code">{{ t.label }}</option> }</select>
                <label style="font-size:13px;"><input type="checkbox" id="glPostableOnly" [(ngModel)]="postableOnly"> التحليلي بس</label>
                @if (can('add')) { <button type="button" class="btn btn-outline btn-sm" (click)="openAccount(null, null)">+ حساب رئيسي</button> }
              </div>
              <div class="table-wrap"><table class="data-table" id="glAccTable">
                <thead><tr><th>الكود</th><th>اسم الحساب</th><th>النوع</th><th>الطبيعة</th><th>المستوى</th><th>مركز التكلفة</th><th>الحالة</th><th></th></tr></thead>
                <tbody>
                  @for (r of filtered(accRows()); track r.id) {
                    <tr [attr.data-code]="r.code" [style.opacity]="r.active ? null : .55">
                      <td style="white-space:nowrap;font-family:monospace;"><span [style.padding-inline-start.px]="(r.level - 1) * 14">{{ r.code }}</span></td>
                      <td [style.font-weight]="r.postable ? 400 : 700"><span [style.padding-inline-start.px]="(r.level - 1) * 14">{{ r.name }}</span>@if (r.systemKey) { {{ ' ' }}<span class="badge badge-muted" style="margin-inline-start:6px;" title="مربوط بقوالب الترحيل">قالب</span> }</td>
                      <td>{{ r.typeLabel }}</td><td>{{ r.normalSideLabel }}</td><td>{{ r.level }}</td>
                      <td>{{ r.requiresCostCenter ? 'إلزامي' : '—' }}</td>
                      <td><span class="badge {{ r.active ? 'badge-ok' : 'badge-muted' }}">{{ r.active ? 'شغّال' : 'موقوف' }}</span></td>
                      <td style="white-space:nowrap;">
                        @if (can('add') && r.level < 4 && r.active) { <button type="button" class="icon-btn btn-add-child" [attr.data-code]="r.code" title="حساب فرعي" (click)="openAccount(null, r)">➕</button> }
                        @if (can('edit')) { <button type="button" class="icon-btn btn-edit-acc" [attr.data-code]="r.code" title="تعديل" (click)="openAccount(r, null)">✏️</button> }
                        @if (can('delete') && r.postable && !r.systemKey) { <button type="button" class="icon-btn icon-del btn-del-acc" [attr.data-code]="r.code" title="مسح" (click)="deleteAccount(r)">🗑️</button> }
                      </td>
                    </tr>
                  } @empty { <tr><td colspan="8" style="text-align:center;color:var(--ink-soft);padding:24px;">لا حسابات بالفلتر ده</td></tr> }
                </tbody>
              </table></div>
            }
          }
        }
        @case ('costCenters') {
          @if (cc(); as c) {
            <div class="filters-bar">
              @if (can('add')) {
                <button type="button" class="btn btn-primary btn-sm" id="btnSyncProjects" [disabled]="saving()" (click)="syncProjects()">مزامنة المشاريع{{ c.projectsWithout.length ? ' (' + c.projectsWithout.length + ' من غير مركز)' : '' }}</button>
                <button type="button" class="btn btn-outline btn-sm" id="btnAddCc" (click)="openCc(null)">+ مركز تكلفة</button>
              }
            </div>
            <div class="table-wrap"><table class="data-table" id="glCcTable">
              <thead><tr><th>الكود</th><th>الاسم</th><th>النوع</th><th>الحالة</th><th></th></tr></thead>
              <tbody>
                @for (r of c.rows; track r.id) {
                  <tr [attr.data-code]="r.code"><td style="font-family:monospace;">{{ r.code }}</td><td>{{ r.name }}</td><td>{{ r.kindLabel }}</td>
                    <td><span class="badge {{ r.active ? 'badge-ok' : 'badge-muted' }}">{{ r.active ? 'شغّال' : 'موقوف' }}</span></td>
                    <td>@if (can('edit')) { <button type="button" class="icon-btn btn-edit-cc" [attr.data-code]="r.code" title="تعديل" (click)="openCc(r)">✏️</button> }</td></tr>
                } @empty { <tr><td colspan="5" style="text-align:center;color:var(--ink-soft);padding:24px;">لا مراكز — اضغط «مزامنة المشاريع»</td></tr> }
              </tbody>
            </table></div>
          }
        }
        @case ('periods') {
          @if (fy(); as f) {
            <div class="filters-bar">
              @if (can('add')) { <label style="font-size:13px;">سنة جديدة <input class="input" id="glNewYear" type="number" min="2000" max="2100" style="width:100px;" [(ngModel)]="newYear"></label><button type="button" class="btn btn-primary btn-sm" id="btnAddYear" [disabled]="saving()" (click)="createYear()">إنشاء السنة (12 فترة)</button> }
            </div>
            @for (y of f.years; track y.year) {
              <div class="section-title" style="margin-top:12px;">السنة المالية {{ y.year }} <span style="font-weight:600;font-size:12px;color:var(--ink-soft);">({{ y.startDate }} ← {{ y.endDate }})</span></div>
              <div class="table-wrap"><table class="data-table glPeriods" [attr.data-year]="y.year">
                <thead><tr><th>الفترة</th><th>من</th><th>لحد</th><th>الحالة</th><th>قفلها</th><th></th></tr></thead>
                <tbody>
                  @for (p of y.periods; track p.id) {
                    <tr [attr.data-id]="p.id"><td>{{ p.label }}</td><td>{{ p.startDate }}</td><td>{{ p.endDate }}</td>
                      <td><span class="badge {{ p.status === 'closed' ? 'badge-muted' : 'badge-ok' }}">{{ p.statusLabel }}</span></td>
                      <td>{{ p.closedBy ? p.closedBy + ' — ' + fmtTime(p.closedAt) : '—' }}</td>
                      <td>@if (can('edit')) { @if (p.status === 'open') { <button type="button" class="btn btn-outline btn-sm btn-close-period" [attr.data-id]="p.id" [disabled]="saving()" (click)="closePeriod(p)">قفل</button> } @else { <button type="button" class="btn btn-outline btn-sm btn-reopen-period" [attr.data-id]="p.id" [disabled]="saving()" (click)="reopenPeriod(p)">فتح تاني</button> } }</td></tr>
                  }
                </tbody>
              </table></div>
              @if (y.history.length) {
                <details style="margin-top:6px;"><summary style="cursor:pointer;font-size:13px;">سجل القفل والفتح ({{ y.history.length }})</summary>
                  <table class="data-table glHistory"><thead><tr><th>الوقت</th><th>بواسطة</th><th>الفترة</th><th>الحدث</th><th>السبب</th></tr></thead><tbody>
                    @for (h of y.history; track $index) { <tr><td>{{ fmtTime(h.at) }}</td><td>{{ h.by }}</td><td>{{ h.period }}</td><td>{{ h.action === 'closed' ? 'اتقفلت' : 'اتفتحت تاني' }}</td><td>{{ h.reason || '' }}</td></tr> }
                  </tbody></table></details>
              }
            } @empty { <p class="muted" id="glNoYears" style="padding:18px;text-align:center;">لا سنين مالية — أنشئ سنة {{ newYear }} (تاريخ الأرصدة الافتتاحية 1/1/2027)</p> }
          }
        }
      }
    </div>

    @if (modal() === 'account') {
      <div class="modal-overlay" id="appModal" (click)="backdrop($event, 'modal')">
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-header"><h3>{{ e.id ? 'تعديل الحساب ' + e.code : (e.parentId ? 'حساب فرعي تحت ' + e.parentLabel : 'حساب رئيسي') }}</h3><button type="button" class="modal-close" (click)="modal.set(null)">×</button></div>
          <div class="modal-body"><div class="form-grid form-grid-2">
            <label>الكود *<input class="input" id="glFCode" [(ngModel)]="e.code" [disabled]="!!e.id && e.childCount > 0" [placeholder]="e.parentCode ? e.parentCode + '…' : 'رقم واحد'"></label>
            <label>الاسم *<input class="input" id="glFName" [(ngModel)]="e.name"></label>
            @if (!e.id && !e.parentId) { <label>النوع *<select class="input" id="glFType" [(ngModel)]="e.type"><option value="">— اختر —</option>@for (t of acc()?.types || []; track t.code) { <option [value]="t.code">{{ t.label }}</option> }</select></label> }
            <label style="align-self:end;"><input type="checkbox" id="glFCc" [(ngModel)]="e.requiresCostCenter"> مركز التكلفة إلزامي</label>
            @if (e.id) { <label style="align-self:end;"><input type="checkbox" id="glFActive" [(ngModel)]="e.active"> شغّال</label> }
            <label style="grid-column:1/-1;">ملاحظات<input class="input" id="glFDesc" [(ngModel)]="e.description"></label>
          </div>
          @if (error()) { <div class="err" role="alert" id="glModalError">{{ error() }}</div> }</div>
          <div class="modal-footer"><button type="button" class="btn btn-outline" (click)="modal.set(null)">إلغاء</button><button type="button" class="btn btn-primary" id="btnSaveAcc" [disabled]="saving()" (click)="saveAccount()">حفظ</button></div>
        </div>
      </div>
    }
    @if (modal() === 'cc') {
      <div class="modal-overlay" id="appModal" (click)="backdrop($event, 'modal')">
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-header"><h3>{{ e.id ? 'تعديل مركز التكلفة ' + e.code : 'مركز تكلفة جديد' }}</h3><button type="button" class="modal-close" (click)="modal.set(null)">×</button></div>
          <div class="modal-body"><div class="form-grid form-grid-2">
            <label>الكود *<input class="input" id="glCcCode" [(ngModel)]="e.code" [disabled]="!!e.id"></label>
            <label>الاسم *<input class="input" id="glCcName" [(ngModel)]="e.name"></label>
            @if (!e.id) {
              <label>النوع *<select class="input" id="glCcKind" [(ngModel)]="e.kind">@for (k of cc()?.kinds || []; track k.code) { <option [value]="k.code">{{ k.label }}</option> }</select></label>
              @if (e.kind === 'project') { <label>المشروع *<select class="input" id="glCcProject" [(ngModel)]="e.projectId"><option value="">— اختر —</option>@for (p of cc()?.projectsWithout || []; track p.id) { <option [value]="p.id">{{ (p.code ? p.code + ' — ' : '') + p.name }}</option> }</select></label> }
            } @else { <label style="align-self:end;"><input type="checkbox" id="glCcActive" [(ngModel)]="e.active"> شغّال</label> }
          </div>
          @if (error()) { <div class="err" role="alert" id="glModalError">{{ error() }}</div> }</div>
          <div class="modal-footer"><button type="button" class="btn btn-outline" (click)="modal.set(null)">إلغاء</button><button type="button" class="btn btn-primary" id="btnSaveCc" [disabled]="saving()" (click)="saveCc()">حفظ</button></div>
        </div>
      </div>
    }
    @if (modal() === 'reopen') {
      <div class="modal-overlay" id="appModal" (click)="backdrop($event, 'modal')">
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-header"><h3>فتح {{ e.label }} تاني</h3><button type="button" class="modal-close" (click)="modal.set(null)">×</button></div>
          <div class="modal-body"><label style="display:block;">السبب *<textarea class="input" id="glReopenReason" rows="3" [(ngModel)]="e.reason"></textarea></label>
          @if (error()) { <div class="err" role="alert" id="glModalError">{{ error() }}</div> }</div>
          <div class="modal-footer"><button type="button" class="btn btn-outline" (click)="modal.set(null)">إلغاء</button><button type="button" class="btn btn-primary" id="btnReopen" [disabled]="saving()" (click)="confirmReopen()">فتح تاني</button></div>
        </div>
      </div>
    }`,
})
export class AccountingPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly session = inject(SessionService);
  private readonly toast = new LegacyToast();
  readonly tab = signal<Tab>('accounts');
  readonly acc = signal<P | null>(null);
  readonly cc = signal<P | null>(null);
  readonly fy = signal<P | null>(null);
  readonly error = signal('');
  readonly saving = signal(false);
  readonly modal = signal<'account' | 'cc' | 'reopen' | null>(null);
  q = ''; typeF = ''; postableOnly = false;
  newYear = 2027;
  e: P = {};
  fmtTime = fmtTime;
  readonly accRows = computed<P[]>(() => this.acc()?.rows || []);
  can(action: 'add' | 'edit' | 'delete') { return this.session.can(PAGE[this.tab()], action); }

  /** إغلاق بالضغط على الخلفية بس. مابيرجّعش قيمة: Angular بيلغي الحدث (preventDefault) لو المعالج رجّع false — وده كان بيمنع الـ checkbox */
  backdrop(ev: Event, _which: 'modal') { if (ev.target === ev.currentTarget) this.modal.set(null); }
  ngOnInit() {
    this.route.data.subscribe((d) => { this.tab.set((d['tab'] as Tab) || 'accounts'); this.modal.set(null); void this.load(); });
  }
  private headers() { return { headers: new HttpHeaders({ 'Idempotency-Key': `gl-${crypto.randomUUID()}` }) }; }
  async load() {
    this.error.set('');
    try {
      if (this.tab() === 'accounts') this.acc.set(await firstValueFrom(this.http.get<P>('/api/v1/gl/accounts')));
      else if (this.tab() === 'costCenters') this.cc.set(await firstValueFrom(this.http.get<P>('/api/v1/gl/cost-centers')));
      else this.fy.set(await firstValueFrom(this.http.get<P>('/api/v1/gl/fiscal-years')));
    } catch (err) { this.error.set(errorMessage(err, 'تعذر التحميل')); }
  }
  private async run(fn: () => Promise<unknown>, ok: string) {
    this.saving.set(true); this.error.set('');
    try { await fn(); this.modal.set(null); this.toast.show(ok); await this.load(); } catch (err) { const m = errorMessage(err, 'تعذّر الحفظ'); this.toast.show(m); this.error.set(m); } finally { this.saving.set(false); }
  }

  // ---------- الدليل
  filtered(rows: P[]) {
    const q = this.q.trim();
    return rows.filter((r) => (!this.typeF || r.type === this.typeF) && (!this.postableOnly || r.postable) && (!q || r.code.startsWith(q) || r.name.includes(q)));
  }
  loadTemplate() { return this.run(() => firstValueFrom(this.http.post('/api/v1/gl/accounts/load-template', {}, this.headers())), 'اتحمّل الدليل المقترح'); }
  openAccount(r: P | null, parent: P | null) {
    this.error.set('');
    this.e = r ? { id: r.id, code: r.code, name: r.name, rev: r.rev, childCount: r.childCount, requiresCostCenter: r.requiresCostCenter, active: r.active, description: r.description }
      : { id: '', code: parent ? parent.code : '', name: '', parentId: parent?.id || '', parentCode: parent?.code || '', parentLabel: parent ? `${parent.code} ${parent.name}` : '', type: '',
        requiresCostCenter: parent ? parent.type === 'revenue' || parent.type === 'expense' : false, description: '' };
    this.modal.set('account');
  }
  saveAccount() {
    const e = this.e;
    if (!String(e.code || '').trim() || !String(e.name || '').trim()) { this.toast.show('اكتب الكود والاسم'); return; }
    return this.run(() => e.id
      ? firstValueFrom(this.http.patch(`/api/v1/gl/accounts/${encodeURIComponent(e.id)}`, { rev: e.rev, code: e.code, name: e.name, requiresCostCenter: e.requiresCostCenter, active: e.active, description: e.description }))
      : firstValueFrom(this.http.post('/api/v1/gl/accounts', { code: e.code, name: e.name, parentId: e.parentId || undefined, type: e.parentId ? undefined : e.type || undefined, requiresCostCenter: e.requiresCostCenter, description: e.description }, this.headers())),
    e.id ? 'تم التعديل' : 'اتضاف الحساب');
  }
  deleteAccount(r: P) {
    if (!confirm(`مسح الحساب ${r.code} — ${r.name}؟`)) return;
    return this.run(() => firstValueFrom(this.http.delete(`/api/v1/gl/accounts/${encodeURIComponent(r.id)}`)), 'اتمسح الحساب');
  }

  // ---------- مراكز التكلفة
  syncProjects() { return this.run(async () => { const r: P = await firstValueFrom(this.http.post('/api/v1/gl/cost-centers/sync-projects', {}, this.headers())); this.toast.show(`اتعمل ${r.created} مركز`); }, 'تمت المزامنة'); }
  openCc(r: P | null) { this.error.set(''); this.e = r ? { id: r.id, code: r.code, name: r.name, active: r.active, rev: r.rev } : { id: '', code: '', name: '', kind: 'other', projectId: '' }; this.modal.set('cc'); }
  saveCc() {
    const e = this.e;
    return this.run(() => e.id ? firstValueFrom(this.http.patch(`/api/v1/gl/cost-centers/${encodeURIComponent(e.id)}`, { rev: e.rev, name: e.name, active: e.active }))
      : firstValueFrom(this.http.post('/api/v1/gl/cost-centers', { code: e.code, name: e.name, kind: e.kind, projectId: e.kind === 'project' ? e.projectId : undefined }, this.headers())), e.id ? 'تم التعديل' : 'اتضاف المركز');
  }

  // ---------- الفترات
  createYear() { return this.run(() => firstValueFrom(this.http.post('/api/v1/gl/fiscal-years', { year: Number(this.newYear) }, this.headers())), `اتعملت سنة ${this.newYear}`); }
  closePeriod(p: P) { return this.run(() => firstValueFrom(this.http.post(`/api/v1/gl/periods/${p.id}/close`, { rev: p.rev })), `اتقفلت ${p.label}`); }
  reopenPeriod(p: P) { this.error.set(''); this.e = { ...p, reason: '' }; this.modal.set('reopen'); }
  confirmReopen() { const e = this.e; return this.run(() => firstValueFrom(this.http.post(`/api/v1/gl/periods/${e.id}/reopen`, { rev: e.rev, reason: e.reason })), `اتفتحت ${e.label} تاني`); }
}
