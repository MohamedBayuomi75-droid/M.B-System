import { HttpClient } from '@angular/common/http';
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
const KINDS = [['employee', 'موظف'], ['worker', 'عامل'], ['supervisor', 'مشرف'], ['driver', 'سائق']] as const;

/**
 * تقييم الأداء (performance) — 13م.4ب، DEC-0156 م-2، بنفس شكل pages-ops.js (renderPerformancePage / openPerfModal):
 * أربع كروت بالعدد، وأربع أقسام (موظفين، عمال، مشرفين، سائقين) بالمجموع = البنود الخمسة − المخالفات، و«+ تقييم» لكل قسم، والحذف.
 * البيانات من `/api/v1/performance` (نفس سجلات performanceReviews).
 */
@Component({
  selector: 'app-performance',
  imports: [FormsModule, DocAttachComponent],
  template: `
    <div class="page" id="performancePage">
      <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
        <div><h2 class="page-title" style="margin:0;">تقييم الأداء</h2><p class="page-sub" style="margin:4px 0 0;">موظفين · عمال · مشرفين · سائقين — التزام · حضور · إنتاجية · جودة</p></div>
        <div class="btn-row">
          <button type="button" class="btn btn-outline btn-sm" id="pfExport" (click)="exportXlsx()">تصدير Excel</button>
          <button type="button" class="btn btn-primary" id="btnAddPerf" [disabled]="!d()?.can?.add" (click)="openNew(curKind())">+ تقييم جديد</button>
        </div>
      </div>
      @if (error()) { <div class="alert alert-danger" id="pfError">{{ error() }}</div> }
      @if (d(); as d) {
        <div class="tk-tabs" id="pfTabs" role="tablist">
          @for (s of d.sections; track s.kind) { <button type="button" role="tab" class="tab-btn" [class.active]="cur(d) === s.kind" [attr.aria-selected]="cur(d) === s.kind" [attr.data-pf-tab]="s.kind" (click)="tab.set(s.kind)"><span class="lbl">{{ s.title.replace(emoji, '') }}</span><span class="num">{{ s.count }}</span></button> }
        </div>
        <div class="stats-row">@for (s of d.sections; track s.kind) { <div class="stat-card" [attr.data-pf-stat]="s.kind"><div class="num">{{ s.count }}</div><div class="lbl">{{ s.stat }}</div></div> }</div>
        @for (s of d.sections; track s.kind) {
         @if (cur(d) === s.kind) {
          <div class="section-title" style="margin-top:14px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
            <span>{{ s.title }} ({{ s.count }})</span>
            <button type="button" class="btn btn-outline btn-sm btn-add-perf-kind" [attr.data-kind]="s.kind" [disabled]="!d.can.add" (click)="openNew(s.kind)">+ تقييم {{ s.title.replace(lead, '') }}</button>
          </div>
          <div class="table-wrap"><table class="data-table" [attr.data-pf-section]="s.kind">
            <thead><tr><th>التاريخ</th><th>الاسم</th><th>الالتزام</th><th>الحضور</th><th>الإنتاجية</th><th>الجودة</th><th>تقييم المدير</th><th>المخالفات</th><th>المجموع</th><th></th></tr></thead>
            <tbody>
              @for (r of s.rows; track r.id) {
                <tr [attr.data-pf]="r.id">
                  <td>{{ fmtDate(r.date) }}</td><td><strong>{{ r.name }}</strong></td>
                  <td>{{ r.commitment }}</td><td>{{ r.attendanceScore }}</td><td>{{ r.productivity }}</td><td>{{ r.quality }}</td><td>{{ r.managerScore }}</td>
                  <td style="color:var(--debt)">{{ r.violations }}</td><td><strong class="pf-score">{{ r.score }}</strong></td>
                  <td style="white-space:nowrap;">@if (canFiles || canSeeFiles) { <app-doc-attach collection="performanceReviews" [recordId]="r.id" [canEdit]="canFiles" /> }<button type="button" class="btn btn-outline btn-sm btn-del-perf" [attr.data-id]="r.id" [disabled]="!d.can.delete || busy()" (click)="del(r)">حذف</button></td>
                </tr>
              } @empty { <tr><td colspan="10" style="text-align:center;color:var(--ink-soft);padding:16px;">لا تقييمات في هذا القسم</td></tr> }
            </tbody>
          </table></div>
         }
        }
      } @else if (!error()) { <p>جاري التحميل…</p> }
    </div>

    @if (f(); as fm) {
      <div class="modal-overlay" id="pfModal">
        <div class="modal" style="max-width:600px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>تقييم أداء</h3><button type="button" class="modal-close" (click)="f.set(null)">×</button></div>
          <div class="modal-body"><div class="form-grid form-grid-2">
            <label>الفئة *<select class="input" id="pfKind" [(ngModel)]="fm.kind" (ngModelChange)="fm.personId = ''">@for (k of kinds; track k[0]) { <option [value]="k[0]">{{ k[1] }}</option> }</select></label>
            <label>التاريخ<input class="input" id="pfDate" type="date" [(ngModel)]="fm.date" /></label>
            <label style="grid-column:1/-1;">الشخص *<select class="input" id="pfPerson" [(ngModel)]="fm.personId"><option value="">— اختر —</option>@for (p of people(); track p.id) { <option [value]="p.id">{{ p.name }}</option> }</select></label>
            <label>الالتزام (1-10)<input class="input" id="pfCommit" type="number" min="0" max="10" [(ngModel)]="fm.commitment" /></label>
            <label>الحضور (1-10)<input class="input" id="pfAtt" type="number" min="0" max="10" [(ngModel)]="fm.attendanceScore" /></label>
            <label>الإنتاجية (1-10)<input class="input" id="pfProd" type="number" min="0" max="10" [(ngModel)]="fm.productivity" /></label>
            <label>جودة العمل (1-10)<input class="input" id="pfQual" type="number" min="0" max="10" [(ngModel)]="fm.quality" /></label>
            <label>عدد المخالفات<input class="input" id="pfViol" type="number" min="0" [(ngModel)]="fm.violations" /></label>
            <label>تقييم المدير (1-10)<input class="input" id="pfMgr" type="number" min="0" max="10" [(ngModel)]="fm.managerScore" /></label>
            <label style="grid-column:1/-1;">ملاحظات<textarea class="input" id="pfNotes" rows="2" [(ngModel)]="fm.notes"></textarea></label>
          </div></div>
          <div class="modal-footer">
            <button type="button" class="btn btn-primary" id="btnSavePf" [disabled]="busy()" (click)="save()">حفظ</button>
          </div>
        </div>
      </div>
    }`,
})
export class PerformancePage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly ask = inject(AskService);
  private readonly session = inject(SessionService);
  readonly canFiles = this.session.can('performance', 'edit');
  /** مستندات العاملين: لصاحب التعديل أو أرشيف الموارد البشرية (نفس قاعدة السيرفر) */
  readonly canSeeFiles = this.session.can('archive');
  private readonly toast = new LegacyToast();
  readonly d = signal<R>(null);
  readonly opts = signal<R>(null);
  readonly error = signal('');
  readonly busy = signal(false);
  readonly kinds = KINDS;
  readonly lead = /^[^ ]+ /;
  readonly f = signal<R>(null);
  readonly emoji = /[\p{Extended_Pictographic}\u200d\ufe0f]+\s*/gu;
  readonly tab = signal('');
  /** التبويب الحالي: المختار، وإلا أول قسم فيه تقييمات (وإلا أول قسم) */
  curKind(): string { const d = this.d(); return d ? this.cur(d) : 'worker'; }
  cur(d: R): string { const k = this.tab(); return d.sections.some((s: R) => s.kind === k) ? k : (d.sections.find((s: R) => s.count > 0) ?? d.sections[0])?.kind ?? ''; }
  fmtDate = fmtDate;

  ngOnInit() { void this.load(); }
  people() { return this.opts()?.people?.[this.f()?.kind] ?? []; }
  async load() {
    this.error.set('');
    try { this.d.set(await firstValueFrom(this.http.get<R>('/api/v1/performance'))); }
    catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل التقييمات')); }
  }
  async openNew(kind: string) {
    try { this.opts.set(await firstValueFrom(this.http.get<R>('/api/v1/performance/options'))); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذر التحميل')); return; }
    // نفس القيم الافتراضية في openPerfModal
    this.f.set({ kind, date: this.opts().today, personId: '', commitment: 8, attendanceScore: 8, productivity: 7, quality: 7, violations: 0, managerScore: 7, notes: '' });
  }
  async save() {
    const f = this.f(); if (!f) return;
    if (!f.personId) { this.toast.show('اختر الشخص'); return; }
    const n = (v: unknown) => Math.trunc(Number(v) || 0);
    this.busy.set(true);
    try {
      await firstValueFrom(this.http.post('/api/v1/performance', { ...f, date: f.date || undefined, commitment: n(f.commitment), attendanceScore: n(f.attendanceScore), productivity: n(f.productivity), quality: n(f.quality), violations: n(f.violations), managerScore: n(f.managerScore) }));
      this.tab.set(f.kind); this.f.set(null); this.toast.show('تم التقييم'); await this.load();
    } catch (err) { this.toast.show(errorMessage(err, 'تعذّر الحفظ')); }
    finally { this.busy.set(false); }
  }
  async del(r: R) {
    if (!(await this.ask.confirm({ title: 'حذف التقييم؟', text: 'مش هيظهر في القايمة ولا التقارير.', ok: 'حذف', danger: true }))) return;
    this.busy.set(true);
    try { await firstValueFrom(this.http.delete(`/api/v1/performance/${r.id}`)); this.toast.show('تم'); await this.load(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذّر الحذف')); }
    finally { this.busy.set(false); }
  }
  async exportXlsx() {
    const rows = (this.d()?.sections ?? []).flatMap((s: R) => s.rows.map((r: R) => [s.title.replace(this.lead, ''), r.date, r.name, r.commitment, r.attendanceScore, r.productivity, r.quality, r.managerScore, r.violations, r.score]));
    try { await exportReport({ title: 'تقييم الأداء', sheet: 'التقييمات', file: 'تقييم-الأداء.xlsx', head: ['القسم', 'التاريخ', 'الاسم', 'الالتزام', 'الحضور', 'الإنتاجية', 'الجودة', 'تقييم المدير', 'المخالفات', 'المجموع'], rows, wide: [2] }); }
    catch (err) { this.error.set(errorMessage(err, 'تعذّر التصدير')); }
  }
}
