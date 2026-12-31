import { HttpClient, HttpParams } from '@angular/common/http';
import { AskService } from '../core/ask.service';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { fmtDate } from '../core/legacy-format';
import { exportReport } from '../core/report-export';
import { errorMessage, SessionService } from '../core/session.service';
import { DocAttachComponent } from './client-tools';
import { LegacyToast } from './legacy-toast';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;
const KINDS = [['worker', 'عامل'], ['supervisor', 'مشرف'], ['driver', 'سائق'], ['employee', 'موظف'], ['equipment', 'معدة / مركبة']] as const;
const PAGE = 50;

/**
 * حركة ونقل الموارد (transfers) — 13م.4ب، DEC-0156 م-2، بنفس شكل pages-ops.js (renderTransfersPage / openTransferModal):
 * فلتر النوع والبحث، وعدد الأوامر، والجدول بالأحدث، و«+ أمر نقل» اللي بيغيّر مشروع المورد في نفس المعاملة، والحذف، وExcel (الظاهر).
 * البيانات من `/api/v1/transfers` (نفس سجلات resourceTransfers، ونطاق المشاريع).
 */
@Component({
  selector: 'app-transfers',
  imports: [FormsModule, DocAttachComponent],
  template: `
    <div class="page" id="transfersPage">
      <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
        <div><h2 class="page-title" style="margin:0;">حركة ونقل الموارد</h2><p class="page-sub" style="margin:4px 0 0;">نقل عامل أو مشرف أو سائق أو موظف أو معدة بين المشاريع</p></div>
        <div class="btn-row">
          <button type="button" class="btn btn-outline btn-sm" id="trExport" (click)="exportXlsx()">تصدير Excel</button>
          <button type="button" class="btn btn-primary" id="btnAddTransfer" [disabled]="!d()?.can?.add" (click)="openNew()">+ أمر نقل</button>
        </div>
      </div>
      <div class="filters-bar">
        <input type="search" id="trSearch" class="input" placeholder="بحث بالاسم / المشروع / السبب..." style="min-width:180px;" [(ngModel)]="q" (keydown.enter)="apply()" />
        <select id="trFilterKind" class="input" [(ngModel)]="kind"><option value="">كل الأنواع</option>@for (k of kinds; track k[0]) { <option [value]="k[0]">{{ k[1] }}</option> }</select>
        <button type="button" class="btn btn-outline btn-sm" id="trApply" (click)="apply()">تطبيق</button>
      </div>
      @if (error()) { <div class="alert alert-danger" id="trError">{{ error() }}</div> }
      @if (d(); as d) {
        <div class="stats-row" style="margin-bottom:12px;"><div class="stat-card"><div class="num" id="trCount">{{ d.total }}</div><div class="lbl">أوامر النقل</div></div></div>
        <div class="table-wrap"><table class="data-table" id="trTable">
          <thead><tr><th>التاريخ</th><th>النوع</th><th>الاسم</th><th>من</th><th>إلى</th><th>السائق</th><th>السبب</th><th></th></tr></thead>
          <tbody>
            @for (t of rows(); track t.id) {
              <tr [attr.data-tr]="t.id">
                <td>{{ fmtDate(t.date) }}</td><td>{{ t.kindLabel }}</td><td><strong>{{ t.name }}</strong></td>
                <td>{{ t.fromProject || '—' }}</td><td>{{ t.toProject || '—' }}</td><td>{{ t.driverName || '—' }}</td><td>{{ t.reason }}</td>
                <td style="white-space:nowrap;"><app-doc-attach collection="resourceTransfers" [recordId]="t.id" [canEdit]="canFiles" /> <button type="button" class="btn btn-outline btn-sm btn-del-tr" [attr.data-id]="t.id" [disabled]="!d.can.delete || busy()" (click)="del(t)">🗑️</button></td>
              </tr>
            } @empty { <tr><td colspan="8" style="text-align:center;color:var(--ink-soft);padding:24px;">لا أوامر نقل</td></tr> }
          </tbody>
        </table></div>
        @if (pages() > 1) {
          <div class="btn-row" id="trPager" style="justify-content:center;margin-top:10px;">
            <button type="button" class="btn btn-outline btn-sm" [disabled]="pg === 0" (click)="pg = pg - 1">السابق</button>
            <span style="font-weight:700;">{{ pg + 1 }} / {{ pages() }}</span>
            <button type="button" class="btn btn-outline btn-sm" [disabled]="pg >= pages() - 1" (click)="pg = pg + 1">التالي</button>
          </div>
        }
      } @else if (!error()) { <p>جاري التحميل…</p> }
    </div>

    @if (f(); as fm) {
      <div class="modal-overlay" id="trModal">
        <div class="modal" style="max-width:640px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>أمر نقل مورد</h3><button type="button" class="modal-close" (click)="f.set(null)">×</button></div>
          <div class="modal-body"><div class="form-grid form-grid-2">
            <label>نوع المورد *<select class="input" id="trKind" [(ngModel)]="fm.kind" (ngModelChange)="fm.refId = ''; fm.fromProject = ''">@for (k of kinds; track k[0]) { <option [value]="k[0]">{{ k[1] }}</option> }</select></label>
            <label>التاريخ<input class="input" id="trDate" type="date" [(ngModel)]="fm.date" /></label>
            <label style="grid-column:1/-1;">المورد *
              <select class="input" id="trRef" [(ngModel)]="fm.refId" (ngModelChange)="pickRef()"><option value="">— اختر —</option>@for (r of refs(); track r.id) { <option [value]="r.id">{{ r.name }}{{ r.code ? ' — ' + r.code : '' }}</option> }</select></label>
            <label>من مشروع<input class="input" id="trFrom" list="trProjList" [(ngModel)]="fm.fromProject" placeholder="اكتب أو اختر مشروعاً..." autocomplete="off" /></label>
            <label>إلى مشروع *<input class="input" id="trTo" list="trProjList" [(ngModel)]="fm.toProject" placeholder="اكتب أو اختر مشروعاً..." autocomplete="off" /></label>
            <datalist id="trProjList">@for (p of opts()?.projects ?? []; track p) { <option [value]="p"></option> }</datalist>
            <label>سائق النقل (اختياري)<select class="input" id="trDrv" [(ngModel)]="fm.driverId"><option value="">اختياري...</option>@for (r of opts()?.refs?.driver ?? []; track r.id) { <option [value]="r.id">{{ r.name }}</option> }</select></label>
            <label>حالة قبل النقل<input class="input" id="trBefore" [(ngModel)]="fm.statusBefore" placeholder="مثال: تعمل / متوقفة" /></label>
            <label>حالة بعد الوصول<input class="input" id="trAfter" [(ngModel)]="fm.statusAfter" placeholder="مثال: تعمل" /></label>
            <label style="grid-column:1/-1;">سبب النقل<input class="input" id="trReason" [(ngModel)]="fm.reason" placeholder="نقل لمشروع جديد، صيانة..." /></label>
          </div></div>
          <div class="modal-footer">
            <button type="button" class="btn btn-primary" id="btnSaveTr" [disabled]="busy()" (click)="save()">تنفيذ النقل</button>
          </div>
        </div>
      </div>
    }`,
})
export class TransfersPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly ask = inject(AskService);
  private readonly session = inject(SessionService);
  readonly canFiles = this.session.can('transfers', 'edit');
  private readonly toast = new LegacyToast();
  readonly d = signal<R>(null);
  readonly opts = signal<R>(null);
  readonly error = signal('');
  readonly busy = signal(false);
  readonly kinds = KINDS;
  q = ''; kind = ''; pg = 0;
  readonly f = signal<R>(null);
  fmtDate = fmtDate;

  ngOnInit() { void this.load(); }
  rows() { return (this.d()?.list ?? []).slice(this.pg * PAGE, (this.pg + 1) * PAGE); }
  pages() { return Math.ceil((this.d()?.list?.length ?? 0) / PAGE); }
  refs() { return this.opts()?.refs?.[this.f()?.kind] ?? []; }
  apply() { this.pg = 0; void this.load(); }
  private seq = 0;
  async load() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    try { const res = await firstValueFrom(this.http.get<R>('/api/v1/transfers', { params: new HttpParams().set('kind', this.kind).set('q', this.q) })); if (my === this.seq) this.d.set(res); }
    catch (err) { if (my === this.seq) this.error.set(errorMessage(err, 'تعذر تحميل أوامر النقل')); }
  }
  async openNew() {
    try { this.opts.set(await firstValueFrom(this.http.get<R>('/api/v1/transfers/options'))); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذر التحميل')); return; }
    this.f.set({ kind: 'worker', date: this.opts().today, refId: '', fromProject: '', toProject: '', driverId: '', statusBefore: '', statusAfter: '', reason: '' });
  }
  /** fillFromProject: مشروع المورد الحالي في «من مشروع» */
  pickRef() { const f = this.f(); const r = this.refs().find((x: R) => x.id === f?.refId); if (f && r?.project) f.fromProject = r.project; }
  async save() {
    const f = this.f(); if (!f) return;
    if (!f.refId) { this.toast.show('اختر المورد'); return; }
    if (!String(f.toProject || '').trim()) { this.toast.show('حدد المشروع الوجهة'); return; }
    this.busy.set(true);
    try {
      await firstValueFrom(this.http.post('/api/v1/transfers', { ...f, driverId: f.driverId || undefined, date: f.date || undefined }));
      this.f.set(null); this.toast.show('تم تنفيذ أمر النقل'); await this.load();
    } catch (err) { this.toast.show(errorMessage(err, 'تعذّر الحفظ')); }
    finally { this.busy.set(false); }
  }
  async del(t: R) {
    if (!(await this.ask.confirm({ title: 'حذف حركة النقل؟', text: 'مش هتظهر في السجل ولا التقارير.', ok: 'حذف', danger: true }))) return;
    this.busy.set(true);
    try { await firstValueFrom(this.http.delete(`/api/v1/transfers/${t.id}`)); this.toast.show('تم الحذف'); await this.load(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذّر الحذف')); }
    finally { this.busy.set(false); }
  }
  async exportXlsx() {
    const l = this.d()?.list ?? [];
    try {
      await exportReport({ title: 'حركة ونقل الموارد', sheet: 'النقل', file: 'حركة-نقل-الموارد.xlsx', head: ['التاريخ', 'النوع', 'الاسم', 'من مشروع', 'إلى مشروع', 'السائق', 'الحالة قبل', 'الحالة بعد', 'السبب'],
        rows: l.map((t: R) => [t.date, t.kindLabel, t.name, t.fromProject, t.toProject, t.driverName, t.statusBefore, t.statusAfter, t.reason]), wide: [2, 3, 4, 8] });
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر التصدير')); }
  }
}
