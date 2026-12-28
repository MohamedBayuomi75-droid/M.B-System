import { PersonChangeComponent } from './person-change.component';
import { JobSelectComponent } from './job-select.component';
import { backStep } from '../core/back-step';
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { PageToolsComponent } from './client-tools';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { formatCost } from '../core/money';
import { PartyDeactivateComponent } from './party-deactivate.component';
import { DayPipe } from '../core/display.pipes';

import { errorCode, errorMessage, SessionService } from '../core/session.service';
import { AttachmentsPanelComponent } from './attachments-panel.component';
import { LegacyToast } from './legacy-toast';
import { CfDef, CfInputComponent, cfRequired, loadCustomFields, withDefs } from './custom-fields';
import { FORM_SECTIONS, formMeta, sectionOrder } from './legacy-form-order';
import { Cell, customCols, customValue, effectiveLayout, Head, LayoutDocs, layoutTable, Row } from './legacy-table-layout';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
type Kind = 'supervisor' | 'driver' | 'employee';
interface Board { id: string; name: string; icon: string; count: number }
interface Card { label: string; value?: string | number; parts?: { n: number; l: string; tone?: string }[]; tone?: string; ico: string }
interface Opts { nextCode: string; today: string; statuses: { code: string; label: string }[]; contractTypes: { code: string; label: string }[]; licenseGrades: string[]; hiddenFields: string[]; employmentTypes?: { code: string; label: string }[]; defaultLeaveDays?: number }
const PAGE_SIZE = 20;
const EMPTY = { q: '', status: '', xCard: '', xLic: '', xIns: '', xDocs: '', xData: '', employmentType: '', position: '', insuranceStatus: '', resignYear: '' };
const EMPLOYMENT_TYPES = [{ code: 'full', label: 'دوام كامل' }, { code: 'part', label: 'دوام جزئي' }, { code: 'contract', label: 'عقد مؤقت' }, { code: 'intern', label: 'تدريب' }];
const EXT = '__core_drivers_ext__';
const CONTRACT_STATUS = [{ code: 'active', label: 'ساري' }, { code: 'expired', label: 'منتهي' }, { code: 'suspended', label: 'موقوف' }];
const INS_STATUS = [{ code: 'insured', label: 'مؤمَّن' }, { code: 'none', label: 'غير مؤمن عليه' }, { code: 'pending', label: 'قيد التسجيل' }];
const DOC_STATUS: Record<string, string> = { valid: 'سارية', expired: 'منتهية', none: 'لا يوجد' };
/** selectOptions (helpers.js) بيرتّب الخيارات بالاسم (localeCompare 'ar') — نفس الترتيب في القوايم المنسدلة */
const byAr = <T extends { label: string }>(xs: readonly T[]) => xs.slice().sort((a, b) => String(a.label).localeCompare(String(b.label), 'ar', { sensitivity: 'base' }));
const fmtNum = (n: unknown) => (Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
const fmtMoney = (n: unknown) => formatCost((n ?? 0) as string | number);
const fmtDate = (v: unknown) => { const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${Number(m[3])}/${Number(m[2])}/${m[1]}` : v ? String(v) : '—'; };
const toInt2 = (v: unknown) => (v ? String(Math.round(Number(v) * 100) / 100) : '');
const T = {
  supervisor: { page: 'supervisors', title: 'المشرفون', pfx: 'sup', api: '/api/v1/supervisors', search: 'بحث: اسم، كود، هاتف، قومي، وظيفة، عنوان...', empty: 'لا يوجد مشرفون — أضف مشرفاً أولاً', emptySpan: 11 },
  driver: { page: 'drivers', title: 'السائقون', pfx: 'drv', api: '/api/v1/drivers', search: 'بحث: اسم، كود، درجة الرخصة، هاتف، قومي، مشروع...', empty: 'لا سائقين', emptySpan: 19 },
  employee: { page: 'employees', title: 'الموظفون', pfx: 'emp', api: '/api/v1/employees', search: 'بحث: اسم، كود، هاتف، قومي، وظيفة، عنوان...', empty: 'لا يوجد موظفون — اضغط "إضافة موظف"', emptySpan: 9 },
} as const;

/**
 * المشرفين والسواقين — بنفس شكل الواجهة القديمة (DEC-0093، DEC-0123): renderSupervisorsPage (pages-supervisors.js) وrenderDriversPage (pages-ops.js):
 * لوحات الأقسام ← القايمة (الكروت، والفلاتر ومنها الرخصة، والجدول بتخطيط الأعمدة المحفوظ — legacy-table-layout.ts)، والنوافذ التلاتة
 * (openSupervisorModal، وopenDriverModal، وopenExternalDriverModal) بترتيب خاناتها الفعلي بعد applyFormLayout.
 * القايمة واللوحات والكروت والملاحظات والحفظ من السيرفر بنفس الدوال القديمة (tests-merge/phase76.js).
 * **الأجور (B-48):** اليومية والراتب مابيظهروش ولا بيتبعتوا لو السيرفر قال إنها مخفية.
 * من الشاشة الكاملة: كشف حساب المشرف وصفحة الشخص (د-2)، والحذف والإجراءات الجماعية والتصدير وتعديل التخطيط (د-3).
 * والموظفين (8.3.5، DEC-0125) — renderEmployeesPage (pages-employees.js) وopenEmployeeModal: الفلاتر (نوع التوظيف والوظيفة)، و**قسم المستقيلين
 * والمعاشات بكروته وفلاتره وجدوله الخاص** (resignedEmployees*Html — ومن غير تخطيط الأعمدة زي القديمة)، والنافذة بالبريد ورصيد الإجازة (tests-merge/phase78.js).
 */
@Component({
  selector: 'app-people',
  imports: [JobSelectComponent, CfInputComponent, PartyDeactivateComponent, FormsModule, RouterLink, AttachmentsPanelComponent, PageToolsComponent, PersonChangeComponent, DayPipe],
  template: `
    @if (changeFor(); as cid) { <mb-person-change [kind]="kind" [personId]="cid" (closed)="changeFor.set(''); load()" /> }
    @if (dept() === null) {
      <div class="page">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:16px;"><div><h2 class="page-title" style="margin:0;">{{ t.title }}</h2></div>
          @if (deptRights().add || deptRights().edit) { <div class="btn-row page-header-actions"><button type="button" class="btn btn-outline btn-sm" id="btnDepts" (click)="newDept = ''; deptError.set(''); deptModal.set(true)">⚙️ إدارة الأقسام</button></div> }
        </div>
        @if (deptModal()) {
          <div class="modal-overlay" id="deptModal" (click)="$event.target === $event.currentTarget && deptModal.set(false)">
            <div class="modal" style="max-width:520px;">
              <div class="modal-header"><h3>أقسام الموظفين</h3><button type="button" class="modal-close" (click)="deptModal.set(false)">×</button></div>
              <div class="modal-body">
                @if (deptError()) { <div class="err" role="alert">{{ deptError() }}</div> }
                @for (d of customDepts(); track d.id) {
                  <div class="dept-row" [attr.data-dept]="d.id" style="display:flex;gap:8px;align-items:center;margin-bottom:8px;">
                    <input class="input dept-name" [value]="d.name" [disabled]="!deptRights().edit" #nm style="flex:1;">
                    @if (!d.active) { <span class="badge badge-muted">موقوف</span> }
                    @if (deptRights().edit) {
                      <button type="button" class="btn btn-outline btn-sm dept-save" (click)="saveDept(d.id, { name: nm.value })">حفظ الاسم</button>
                      <button type="button" class="btn btn-outline btn-sm dept-toggle" (click)="saveDept(d.id, { active: !d.active })">{{ d.active ? 'إيقاف' : 'تفعيل' }}</button>
                    }
                  </div>
                } @empty { <p class="page-sub">لسه مفيش أقسام مضافة — كل الموظفين في قسم «الموظفين».</p> }
                @if (deptRights().add) {
                  <div style="display:flex;gap:8px;margin-top:12px;"><input class="input" id="deptNew" placeholder="اسم القسم الجديد" [(ngModel)]="newDept" (keydown.enter)="saveDept(null, { name: newDept })" style="flex:1;"><button type="button" class="btn btn-primary" id="btnDeptAdd" (click)="saveDept(null, { name: newDept })">+ إضافة قسم</button></div>
                }
              </div>
            </div>
          </div>
        }
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:12px;" class="entity-dept-boards" id="pplBoards">
          @for (b of boards(); track b.id) {
            <button type="button" class="board-card entity-dept-board" [attr.data-dept]="b.id" style="cursor:pointer;text-align:right;" (click)="step.push(() => enter(b.id))">
              <div class="board-card-icon" style="font-size:28px;margin-bottom:6px;">{{ b.icon }}</div>
              <div class="num" style="font-size:22px;">{{ b.count }}</div>
              <div class="lbl" style="font-size:15px;font-weight:800;color:var(--ink);">{{ b.name }}</div>
              <div style="font-size:12px;color:var(--ink-soft);margin-top:6px;">اضغط للدخول</div>
            </button>
          }
        </div>
      </div>
    } @else {
      <div class="page">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:16px;">
          <div>
            <div style="margin-bottom:10px;display:flex;align-items:center;flex-wrap:wrap;gap:8px;">
              <span style="font-weight:700;font-size:14px;color:var(--ink-soft);">{{ deptLabel() }}</span>
            </div>
            <h2 class="page-title" style="margin:0;">{{ t.title }}</h2>
          </div>
          <div class="btn-row page-header-actions">
            <span class="page-export-bar" style="display:inline-flex;gap:6px;"><app-page-tools table="#pplTable" title="الأشخاص" file="الأشخاص.xlsx" /></span>
            @if (section()) {
                          } @else if (canAdd) {
              @if (kind === 'supervisor') { <button type="button" class="btn btn-primary" id="btnAddSup" (click)="openEdit(null)">+ إضافة مشرف</button> }
              @else if (kind === 'employee') { <button type="button" class="btn btn-primary" id="btnAddEmployee" (click)="openEdit(null)">+ إضافة موظف</button> }
              @else {
                @if (dept() !== ext) { <button type="button" class="btn btn-primary" id="btnAddDriver" (click)="openEdit(null)">+ سائق</button> }
                @if (dept() !== '__core_drivers__') { <button type="button" class="btn btn-primary" id="btnAddExtDriver" (click)="openEdit(null, true)">+ إضافة سائق خارجي</button> }
              }
            }
          </div>
        </div>
        <div class="sc-row" id="pplCards">
          @for (c of cards(); track c.label) {
            <div class="sc-card {{ c.tone || '' }}"><span class="sc-ico">{{ c.ico }}</span>
              <div class="sc-body">
                @if (c.parts) { <div class="sc-parts">@for (p of c.parts; track p.l) { <span class="sc-part {{ p.tone || '' }}"><b>{{ fmtNum(p.n) }}</b><i>{{ p.l }}</i></span> }</div> }
                @else { <div class="sc-num">{{ cardValue(c) }}</div> }
                <div class="sc-lbl">{{ c.label }}</div>
              </div>
            </div>
          }
        </div>
        @if (empSection()) {
          <!-- resignedEmployeesFiltersHtml: بحث، وحالة التأمين، وسنة الاستقالة (أو الإحالة) -->
          <div class="filters-bar">
            <input type="search" id="empSearch" class="input" [placeholder]="t.search" [(ngModel)]="f.q" (ngModelChange)="reload(true)" style="min-width:200px;">
            <select id="empFilterIns" class="input" [(ngModel)]="f.insuranceStatus" (ngModelChange)="reload()"><option value="">حالة التأمين: الكل</option>@for (c of insStatus; track c.code) { <option [value]="c.code">{{ c.label }}</option> }</select>
            <select id="empFilterResYear" class="input" [(ngModel)]="f.resignYear" (ngModelChange)="reload()"><option value="">{{ section() === 'retired' ? 'سنة الإحالة للمعاش' : 'سنة الاستقالة' }}: الكل</option>@for (y of options().resignYears || []; track y) { <option [value]="y">{{ y }}</option> }</select>
          </div>
        } @else {
        <div class="filters-bar" style="align-items:center;">
          <input type="search" [id]="t.pfx + 'Search'" class="input" [placeholder]="t.search" [(ngModel)]="f.q" (ngModelChange)="reload(true)" style="min-width:200px;">
          <select [id]="t.pfx + 'FilterStatus'" class="input" [(ngModel)]="f.status" (ngModelChange)="reload()"><option value="">كل الحالات</option>@for (s of statuses; track s.code) { <option [value]="s.code">{{ s.label }}</option> }</select>
          @if (kind === 'employee') {
            <select id="empFilterType" class="input" [(ngModel)]="f.employmentType" (ngModelChange)="reload()"><option value="">كل أنواع التوظيف</option>@for (c of employmentTypes; track c.code) { <option [value]="c.code">{{ c.label }}</option> }</select>
            <select id="empFilterPos" class="input" [(ngModel)]="f.position" (ngModelChange)="reload()"><option value="">كل الوظائف</option>@for (v of options().positions || []; track v) { <option [value]="v">{{ v }}</option> }</select>
          }
          <select [id]="t.pfx + 'XCard'" class="input" title="البطاقة" [(ngModel)]="f.xCard" (ngModelChange)="reload()"><option value="">البطاقة: الكل</option><option value="valid">سارية</option><option value="soon">قاربت على الانتهاء</option><option value="expired">منتهية</option><option value="none">بدون تاريخ</option></select>
          <select [id]="t.pfx + 'XLic'" class="input" title="الرخصة" [(ngModel)]="f.xLic" (ngModelChange)="reload()"><option value="">الرخصة: الكل</option><option value="valid">سارية</option><option value="soon">قاربت على الانتهاء</option><option value="expired">منتهية</option><option value="none">بدون تاريخ</option><option value="nolic">بدون رخصة (لا تاريخ ولا صورة)</option></select>
          <select [id]="t.pfx + 'XIns'" class="input" title="حالة التأمين" [(ngModel)]="f.xIns" (ngModelChange)="reload()"><option value="">حالة التأمين: الكل</option><option value="insured">مؤمَّن</option><option value="none">غير مؤمن عليه</option><option value="pending">قيد التسجيل</option><option value="empty">بدون تحديد</option></select>
          <select [id]="t.pfx + 'XDocs'" class="input" title="الأوراق" [(ngModel)]="f.xDocs" (ngModelChange)="reload()"><option value="">الأوراق: الكل</option><option value="missing">أوراق ناقصة</option><option value="complete">أوراق مكتملة</option></select>
          <select [id]="t.pfx + 'XData'" class="input" title="البيانات الأساسية" [(ngModel)]="f.xData" (ngModelChange)="reload()"><option value="">البيانات: الكل</option><option value="missing">بيانات أساسية ناقصة</option></select>
          @if (f.xCard || f.xLic || f.xIns || f.xDocs || f.xData) { <button type="button" class="btn btn-outline btn-sm" [id]="t.pfx + 'XClear'" (click)="f = { ...empty, q: f.q, status: f.status, employmentType: f.employmentType, position: f.position }; reload()">مسح الفلاتر</button> }
        </div>
        }
        @if (error() && !modal()) { <div class="err" role="alert" id="pplError">{{ error() }}</div> }
        <div class="table-wrap"><table class="data-table" id="pplTable" [attr.data-layout-ent]="mode() === 'external' ? 'driversExt' : null">
          <!-- الأعمدة بتخطيط الأعمدة المحفوظ زي القديمة (DEC-0122، د-5): legacy-table-layout.ts -->
          <thead><tr>@for (h of tbl().head; track $index) { <th [style.display]="h.hide ? 'none' : null" [attr.data-col-key]="h.key || null" [attr.data-auto-col]="h.auto ? '1' : null">{{ h.text }}</th> }</tr></thead>
          <tbody>
            @for (r of tbl().rows; track $index) {
              <tr [attr.data-id]="r.id || null">
                @for (c of r.cells; track $index) {
                  @switch (c.t) {
                    @case ('empty') { <td [attr.colspan]="t.emptySpan" style="text-align:center;color:var(--ink-soft);padding:28px;">{{ c.v }}</td> }
                    @case ('name') { <td [style.display]="c.hide ? 'none' : null">@if (c.v !== 'plain' && rec(r.id).warning) { <span class="doc-warn" [title]="rec(r.id).warning" style="cursor:help;font-size:14px;margin-inline-end:4px;">⚠️</span> }<strong>{{ rec(r.id).name }}</strong></td> }
                    @case ('status') { <td [style.display]="c.hide ? 'none' : null"><span class="badge badge-{{ rec(r.id).statusTone }}">{{ rec(r.id).statusLabel }}</span>@if (rec(r.id).leaveUntil) { <div class="leave-until">🏖️ حتى {{ rec(r.id).leaveUntil | day }}</div> }</td> }
                    @case ('card') { <td [style.display]="c.hide ? 'none' : null">@if (rec(r.id).cardStatus) { <span class="badge {{ rec(r.id).cardStatus === 'expired' ? 'badge-err' : 'badge-ok' }}">{{ docLabel(rec(r.id).cardStatus) }}</span> } @else { — }</td> }
                    @case ('lic') { <td [style.display]="c.hide ? 'none' : null">@if (rec(r.id).licenseStatusNow) { <span class="badge {{ rec(r.id).licenseStatusNow === 'expired' ? 'badge-err' : 'badge-ok' }}">{{ docLabel(rec(r.id).licenseStatusNow) }}</span> } @else { — }</td> }
                    @case ('contract') { <td [style.display]="c.hide ? 'none' : null">@if (rec(r.id).contractStatus) { <span class="badge {{ rec(r.id).contractStatus === 'active' ? 'badge-ok' : 'badge-err' }}">{{ label(contractStatus, rec(r.id).contractStatus) }}</span> } @else { — }</td> }
                    @case ('ins') { <td [style.display]="c.hide ? 'none' : null">@if (rec(r.id).insuranceStatus) { <span class="badge {{ rec(r.id).insuranceStatus === 'insured' ? 'badge-ok' : rec(r.id).insuranceStatus === 'pending' ? 'badge-warn' : 'badge-err' }}">{{ label(insStatus, rec(r.id).insuranceStatus) }}</span> } @else { — }</td> }
                    @case ('secstatus') { <td><span class="badge badge-err">{{ c.v }}</span></td> }
                    @case ('notes') { <td class="notes-cell" [style.display]="c.hide ? 'none' : null">@if (rec(r.id).issues.length) { <ul class="notes-list" [title]="rec(r.id).issues.join('\\n')">@for (i of rec(r.id).issues.slice(0, 3); track $index) { <li>{{ i }}</li> }@if (rec(r.id).issues.length > 3) { <li class="notes-more">+{{ rec(r.id).issues.length - 3 }} أخرى</li> }</ul> } @else { <span class="notes-ok">✓ مكتمل</span> }</td> }
                    @case ('actions') { <td style="white-space:nowrap;">@if (kind === 'supervisor') { <a class="btn btn-outline btn-sm btn-stmt-sup" [routerLink]="canStatement ? ['/supervisor-statement', r.id] : ['/person', kind, r.id]" [fragment]="canStatement ? undefined : 'personFin'" style="margin-inline-end:6px;">كشف حساب</a> }<div class="row-actions" style="display:inline-flex;">@if (canEdit) { <button type="button" class="icon-btn btn-change" title="طلب تغيير وظيفي" (click)="changeFor.set(r.id)">🔁</button> }<a class="icon-btn icon-view btn-view-{{ t.pfx }}" [routerLink]="['/person', kind, r.id]" title="صفحة الشخص">👁️</a>@if (canEdit) { <button type="button" class="icon-btn icon-edit btn-edit-{{ t.pfx }}" [attr.data-id]="r.id" title="تعديل" (click)="openEditById(r.id)">✏️</button> }@if (canDelete) { <app-party-deactivate [kind]="kind" [id]="r.id" /> }</div></td> }
                    @case ('cust') { <td style="font-size:12.5px;max-width:140px;overflow:hidden;text-overflow:ellipsis;" [title]="c.v" [style.display]="c.hide ? 'none' : null">{{ c.v || '—' }}</td> }
                    @default { <td [style.display]="c.hide ? 'none' : null" [attr.data-auto-col]="c.auto ? '1' : null">{{ c.v }}</td> }
                  }
                }
              </tr>
            }
          </tbody>
        </table></div>
        <div class="btn-row table-pager" [attr.data-pager]="t.page" style="justify-content:space-between;align-items:center;margin-top:10px;flex-wrap:wrap;gap:8px;">
          <span style="font-size:13px;color:var(--ink-soft);">عرض {{ rows().length ? (curPage() - 1) * pageSize + 1 : 0 }}–{{ min(curPage() * pageSize, rows().length) }} من {{ rows().length }} <span style="opacity:.75;">(20 صف لكل صفحة)</span></span>
          <div style="display:flex;gap:8px;align-items:center;">
            <button type="button" class="btn btn-outline btn-sm" [disabled]="curPage() <= 1" (click)="page.set(curPage() - 1)">السابق</button>
            <span style="font-size:13px;font-weight:700;">صفحة {{ curPage() }} / {{ pages() }}</span>
            <button type="button" class="btn btn-outline btn-sm" [disabled]="curPage() >= pages()" (click)="page.set(curPage() + 1)">التالي</button>
          </div>
        </div>
      </div>
    }

    @if (modal() && opts(); as o) {
      <div class="modal-overlay" id="appModal" (click)="onOverlay($event)">
        <div class="modal modal-wide" role="dialog" aria-modal="true">
          <div class="modal-header"><h3>{{ modalTitle() }}</h3><button type="button" class="modal-close" (click)="close()">×</button></div>
          <div class="modal-body">
            <div class="form-grid form-grid-2 g2" [id]="t.pfx + 'FormGrid'">
              @if (!e.external) { @for (s of sections; track s.title) { <div class="fld-sec" [style.order]="s.order">{{ s.title }}</div> } }
              <!-- ترتيب الخانات زي ما النوافذ القديمة بتظهر بعد applyFormLayout -->
              <label [style.order]="ord('Code')" [style.display]="hid('Code') ? 'none' : null">{{ lb('Code', kind === 'employee' ? 'كود الموظف (تلقائي)' : 'الكود') }}<input class="input" [id]="t.pfx + 'Code'" [(ngModel)]="e.code" [readonly]="!!e.id" [attr.title]="e.id ? 'الكود ثابت بعد الإنشاء' : null" [placeholder]="kind === 'supervisor' ? 'SUP-001' : kind === 'employee' ? 'EMP-001' : 'DRV-001'"></label>
              <label [style.order]="ord('Name')" [style.display]="hid('Name') ? 'none' : null">{{ lb('Name', kind === 'employee' ? 'الاسم *' : 'الاسم') }}<input class="input" [id]="t.pfx + 'Name'" [(ngModel)]="e.name"></label>
              @if (e.external) {
                <label [style.order]="ord('Nid')" [style.display]="hid('Nid') ? 'none' : null">{{ lb('Nid', 'الرقم القومي') }}<input class="input" id="drvNid" [(ngModel)]="e.nationalId" placeholder="14 رقم"></label>
                <label [style.order]="ord('Phone')" [style.display]="hid('Phone') ? 'none' : null">{{ lb('Phone', 'الهاتف') }}<input class="input" id="drvPhone" [(ngModel)]="e.phone" placeholder="01xxxxxxxxx"></label>
                <label [style.order]="ord('Pos')" [style.display]="hid('Pos') ? 'none' : null">{{ lb('Pos', 'الوظيفة') }}<mb-job-select selectId="drvPos" kind="driver" [value]="e.position" (valueChange)="e.position = $event" /></label>
                <label [style.order]="ord('Dept')" [style.display]="hid('Dept') ? 'none' : null">{{ lb('Dept', 'القسم') }}<input class="input" id="drvDept" readonly tabindex="-1" [value]="e.position" style="background:var(--paper-2);cursor:default;"></label>
                @if (wages()) { <label [style.order]="ord('Wage')" [style.display]="hid('Wage') ? 'none' : null">{{ lb('Wage', 'اليومية (ج.م)') }}<input class="input" id="drvWage" type="number" min="0" step="0.01" [(ngModel)]="e.dailyWage"></label> }
                <label [style.order]="ord('Address')" [style.display]="hid('Address') ? 'none' : null" style="grid-column:1/-1;">{{ lb('Address', 'العنوان') }}<input class="input" id="drvAddress" [(ngModel)]="e.address"></label>
                <label [style.order]="ord('Status')" [style.display]="hid('Status') ? 'none' : null">{{ lb('Status', 'الحالة') }}<select class="input" id="drvStatus" [(ngModel)]="e.status">@if (!e.id) { <option value="">— اختر —</option> }@for (s of statuses; track s.code) { <option [value]="s.code">{{ s.label }}</option> }</select></label>
              } @else if (kind === 'employee') {
                <!-- openEmployeeModal بترتيب الـ DOM (القسم، والحالة، ونوع التوظيف، وpersonHrFieldsHtml بالراتب والرخصة، والبريد، ورصيد الإجازة). مفيش خانة تاريخ استقالة -->
                <label [style.order]="ord('Dept')" [style.display]="hid('Dept') ? 'none' : null">{{ lb('Dept', 'القسم') }}<select class="input" id="empDept" [ngModel]="empDeptValue()" (ngModelChange)="setEmpDept($event)">@for (d of empDepts(); track d.id) { <option [value]="d.id" [disabled]="deptLocked(d.id)">{{ d.name }}</option> }</select></label>
                <label [style.order]="ord('Status')" [style.display]="hid('Status') ? 'none' : null">{{ lb('Status', 'الحالة') }}<select class="input" id="empStatus" [(ngModel)]="e.status">@if (!e.id) { <option value="">— اختر —</option> }@for (s of statuses; track s.code) { <option [value]="s.code">{{ s.label }}</option> }</select></label>
                <label [style.order]="ord('Type')" [style.display]="hid('Type') ? 'none' : null">{{ lb('Type', 'نوع التوظيف') }}<select class="input" id="empType" [(ngModel)]="e.employmentType">@if (!e.id) { <option value="">— اختر —</option> }@for (c of employmentTypes; track c.code) { <option [value]="c.code">{{ c.label }}</option> }</select></label>
                <label [style.order]="ord('Pos')" [style.display]="hid('Pos') ? 'none' : null">{{ lb('Pos', 'الوظيفة') }}<mb-job-select selectId="empPos" kind="employee" [value]="e.position" (valueChange)="e.position = $event" /></label>
                <label [style.order]="ord('Nid')" [style.display]="hid('Nid') ? 'none' : null">{{ lb('Nid', 'الرقم القومي') }}<input class="input" id="empNid" [(ngModel)]="e.nationalId" placeholder="14 رقم"></label>
                <label [style.order]="ord('Birth')" [style.display]="hid('Birth') ? 'none' : null">{{ lb('Birth', 'تاريخ الميلاد') }}<input class="input" id="empBirth" type="date" [(ngModel)]="e.birthDate"></label>
                <label [style.order]="ord('IdCardExp')" [style.display]="hid('IdCardExp') ? 'none' : null">{{ lb('IdCardExp', 'تاريخ انتهاء البطاقة الشخصية') }}<input class="input" id="empIdCardExp" type="date" [(ngModel)]="e.idCardExpiry"></label>
                <label [style.order]="ord('IdCardStatus')" [style.display]="hid('IdCardStatus') ? 'none' : null">{{ lb('IdCardStatus', 'حالة البطاقة') }}<select class="input" id="empIdCardStatus" disabled><option value="">—</option><option value="valid" [selected]="fromDate(e.idCardExpiry) === 'valid'">سارية</option><option value="none">لا يوجد</option><option value="expired" [selected]="fromDate(e.idCardExpiry) === 'expired'">منتهية</option></select></label>
                <label [style.order]="ord('LicExp')" [style.display]="hid('LicExp') ? 'none' : null">{{ lb('LicExp', 'تاريخ انتهاء الرخصة الشخصية') }}<input class="input" id="empLicExp" type="date" [(ngModel)]="e.licenseExpiry"></label>
                <label [style.order]="ord('LicStatus')" [style.display]="hid('LicStatus') ? 'none' : null">{{ lb('LicStatus', 'حالة الرخصة') }}<select class="input" id="empLicStatus" disabled><option value="">—</option><option value="valid" [selected]="fromDate(e.licenseExpiry) === 'valid'">سارية</option><option value="none">لا يوجد</option><option value="expired" [selected]="fromDate(e.licenseExpiry) === 'expired'">منتهية</option></select></label>
                <label [style.order]="ord('Hire')" [style.display]="hid('Hire') ? 'none' : null">{{ lb('Hire', 'تاريخ التعيين') }}<input class="input" id="empHire" type="date" [(ngModel)]="e.hireDate"></label>
                <label [style.order]="ord('ContractType')" [style.display]="hid('ContractType') ? 'none' : null">{{ lb('ContractType', 'نوع العقد') }}<select class="input" id="empContractType" [(ngModel)]="e.contractType"><option value="">—</option>@for (c of byAr(o.contractTypes); track c.code) { <option [value]="c.code">{{ c.label }}</option> }</select></label>
                <label [style.order]="ord('ContractStatus')" [style.display]="hid('ContractStatus') ? 'none' : null">{{ lb('ContractStatus', 'حالة العقد') }}<select class="input" id="empContractStatus" [(ngModel)]="e.contractStatus"><option value="">—</option>@for (c of contractStatus; track c.code) { <option [value]="c.code">{{ c.label }}</option> }</select></label>
                @if (wages()) { <label [style.order]="ord('Salary')" [style.display]="hid('Salary') ? 'none' : null">{{ lb('Salary', 'الراتب الأساسي') }}<input class="input" id="empSalary" [disabled]="!!e.id" [attr.title]="e.id ? 'بيتغيّر بطلب تغيير وظيفي' : null" type="number" min="0" step="0.01" [(ngModel)]="e.salary"></label> }
                <label [style.order]="ord('InsNo')" [style.display]="hid('InsNo') ? 'none' : null">{{ lb('InsNo', 'الرقم التأميني') }}<input class="input" id="empInsNo" [(ngModel)]="e.insuranceNumber" placeholder="رقم التأمين"></label>
                <label [style.order]="ord('InsStatus')" [style.display]="hid('InsStatus') ? 'none' : null">{{ lb('InsStatus', 'حالة التأمين') }}<select class="input" id="empInsStatus" [(ngModel)]="e.insuranceStatus"><option value="">—</option>@for (c of insStatus; track c.code) { <option [value]="c.code">{{ c.label }}</option> }</select></label>
                <label [style.order]="ord('Phone')" [style.display]="hid('Phone') ? 'none' : null">{{ lb('Phone', 'الهاتف') }}<input class="input" id="empPhone" [(ngModel)]="e.phone" placeholder="01xxxxxxxxx"></label>
                <label [style.order]="ord('Email')" [style.display]="hid('Email') ? 'none' : null">{{ lb('Email', 'البريد الإلكتروني') }}<input class="input" id="empEmail" type="email" [(ngModel)]="e.email"></label>
                <label [style.order]="ord('LeaveBal')" [style.display]="hid('LeaveBal') ? 'none' : null">{{ lb('LeaveBal', 'رصيد الإجازة السنوية') }}<input class="input" id="empLeaveBal" type="number" min="0" [(ngModel)]="e.leaveBalance"></label>
                <label [style.order]="ord('Address')" [style.display]="hid('Address') ? 'none' : null">{{ lb('Address', 'العنوان') }}<input class="input" id="empAddress" [(ngModel)]="e.address"></label>
              } @else {
                <label [style.order]="ord('Nid')" [style.display]="hid('Nid') ? 'none' : null">{{ lb('Nid', 'الرقم القومي') }}<input class="input" [id]="t.pfx + 'Nid'" [(ngModel)]="e.nationalId" placeholder="14 رقم"></label>
                <label [style.order]="ord('Birth')" [style.display]="hid('Birth') ? 'none' : null">{{ lb('Birth', 'تاريخ الميلاد') }}<input class="input" [id]="t.pfx + 'Birth'" type="date" [(ngModel)]="e.birthDate"></label>
                <label [style.order]="ord('Pos')" [style.display]="hid('Pos') ? 'none' : null">{{ lb('Pos', 'الوظيفة') }}<mb-job-select [selectId]="t.pfx + 'Pos'" [kind]="kind" [value]="e.position" (valueChange)="e.position = $event" /></label>
                <label [style.order]="ord('Phone')" [style.display]="hid('Phone') ? 'none' : null">{{ lb('Phone', 'الهاتف') }}<input class="input" [id]="t.pfx + 'Phone'" [(ngModel)]="e.phone" placeholder="01xxxxxxxxx"></label>
                @if (kind === 'supervisor') { <label [style.order]="ord('Dept')" [style.display]="hid('Dept') ? 'none' : null">{{ lb('Dept', 'القسم') }}<input class="input" id="supDept" readonly tabindex="-1" [value]="e.position" placeholder="يُقرأ من خانة الوظيفة" style="background:var(--paper-2);cursor:default;"></label> }
                @else { <label [style.order]="ord('LicGrade')" [style.display]="hid('LicGrade') ? 'none' : null" style="grid-column:1/-1;">{{ lb('LicGrade', 'درجة الرخصة') }}<select class="input" id="drvLicGrade" [(ngModel)]="e.licenseGrade"><option value="">— اختر —</option>@for (g of gradeOptions(o); track g) { <option [value]="g">{{ g }}</option> }</select></label> }
                <label [style.order]="ord('IdCardExp')" [style.display]="hid('IdCardExp') ? 'none' : null">{{ lb('IdCardExp', 'تاريخ انتهاء البطاقة الشخصية') }}<input class="input" [id]="t.pfx + 'IdCardExp'" type="date" [(ngModel)]="e.idCardExpiry"></label>
                <label [style.order]="ord('IdCardStatus')" [style.display]="hid('IdCardStatus') ? 'none' : null">{{ lb('IdCardStatus', 'حالة البطاقة') }}<select class="input" [id]="t.pfx + 'IdCardStatus'" disabled><option value="">—</option><option value="valid" [selected]="fromDate(e.idCardExpiry) === 'valid'">سارية</option><option value="none">لا يوجد</option><option value="expired" [selected]="fromDate(e.idCardExpiry) === 'expired'">منتهية</option></select></label>
                <label [style.order]="ord('LicExp')" [style.display]="hid('LicExp') ? 'none' : null">{{ lb('LicExp', kind === 'supervisor' ? 'تاريخ انتهاء الرخصة الشخصية' : 'تاريخ انتهاء الرخصة') }}<input class="input" [id]="t.pfx + 'LicExp'" type="date" [(ngModel)]="e.licenseExpiry"></label>
                <label [style.order]="ord('LicStatus')" [style.display]="hid('LicStatus') ? 'none' : null">{{ lb('LicStatus', 'حالة الرخصة') }}<select class="input" [id]="t.pfx + 'LicStatus'" disabled><option value="">—</option><option value="valid" [selected]="fromDate(e.licenseExpiry) === 'valid'">سارية</option><option value="none">لا يوجد</option><option value="expired" [selected]="fromDate(e.licenseExpiry) === 'expired'">منتهية</option></select></label>
                <label [style.order]="ord('Hire')" [style.display]="hid('Hire') ? 'none' : null">{{ lb('Hire', 'تاريخ التعيين') }}<input class="input" [id]="t.pfx + 'Hire'" type="date" [(ngModel)]="e.hireDate"></label>
                <label [style.order]="ord('ContractType')" [style.display]="hid('ContractType') ? 'none' : null">{{ lb('ContractType', 'نوع العقد') }}<select class="input" [id]="t.pfx + 'ContractType'" [(ngModel)]="e.contractType"><option value="">—</option>@for (c of byAr(o.contractTypes); track c.code) { <option [value]="c.code">{{ c.label }}</option> }</select></label>
                <label [style.order]="ord('ContractStatus')" [style.display]="hid('ContractStatus') ? 'none' : null">{{ lb('ContractStatus', 'حالة العقد') }}<select class="input" [id]="t.pfx + 'ContractStatus'" [(ngModel)]="e.contractStatus"><option value="">—</option>@for (c of contractStatus; track c.code) { <option [value]="c.code">{{ c.label }}</option> }</select></label>
                @if (wages()) {
                  @if (kind === 'supervisor') { <label [style.order]="ord('Wage')" [style.display]="hid('Wage') ? 'none' : null">{{ lb('Wage', 'اليومية') }}<input class="input" id="supWage" [disabled]="!!e.id" [attr.title]="e.id ? 'بيتغيّر بطلب تغيير وظيفي' : null" type="number" min="0" step="0.01" [(ngModel)]="e.dailyWage"></label> }
                  @else { <label [style.order]="ord('Salary')" [style.display]="hid('Salary') ? 'none' : null">{{ lb('Salary', 'الراتب') }}<input class="input" id="drvSalary" [disabled]="!!e.id" [attr.title]="e.id ? 'بيتغيّر بطلب تغيير وظيفي' : null" type="number" min="0" step="0.01" [(ngModel)]="e.salary"></label> }
                }
                <label [style.order]="ord('InsNo')" [style.display]="hid('InsNo') ? 'none' : null">{{ lb('InsNo', 'الرقم التأميني') }}<input class="input" [id]="t.pfx + 'InsNo'" [(ngModel)]="e.insuranceNumber" placeholder="رقم التأمين"></label>
                <label [style.order]="ord('InsStatus')" [style.display]="hid('InsStatus') ? 'none' : null">{{ lb('InsStatus', 'حالة التأمين') }}<select class="input" [id]="t.pfx + 'InsStatus'" [(ngModel)]="e.insuranceStatus"><option value="">—</option>@for (c of insStatus; track c.code) { <option [value]="c.code">{{ c.label }}</option> }</select></label>
                @if (kind === 'driver') { <label [style.order]="ord('Dept')" [style.display]="hid('Dept') ? 'none' : null">{{ lb('Dept', 'القسم') }}<input class="input" id="drvDept" readonly tabindex="-1" [value]="e.position" placeholder="يُقرأ من خانة الوظيفة" style="background:var(--paper-2);cursor:default;"></label> }
                @if (kind === 'supervisor') {
                  <label [style.order]="ord('Status')" [style.display]="hid('Status') ? 'none' : null">{{ lb('Status', 'الحالة') }}<select class="input" id="supStatus" [(ngModel)]="e.status">@if (!e.id) { <option value="">— اختر —</option> }@for (s of statuses; track s.code) { <option [value]="s.code">{{ s.label }}</option> }</select></label>
                  @if (resigned()) { <label [style.order]="ord('ResignDateWrap')" [style.display]="hid('ResignDateWrap') ? 'none' : null" id="supResignDateWrap" style="grid-column:1/-1;">{{ lb('ResignDateWrap', 'تاريخ الاستقالة *') }}<input class="input" id="supResignDate" type="date" [(ngModel)]="e.resignedAt"></label> }
                  <label [style.order]="ord('Address')" [style.display]="hid('Address') ? 'none' : null" style="grid-column:1/-1;">{{ lb('Address', 'العنوان') }}<input class="input" id="supAddress" [(ngModel)]="e.address"></label>
                } @else {
                  <label [style.order]="ord('Address')" [style.display]="hid('Address') ? 'none' : null" style="grid-column:1/-1;">{{ lb('Address', 'العنوان') }}<input class="input" id="drvAddress" [(ngModel)]="e.address"></label>
                  <label [style.order]="ord('Status')" [style.display]="hid('Status') ? 'none' : null">{{ lb('Status', 'الحالة') }}<select class="input" id="drvStatus" [(ngModel)]="e.status">@if (!e.id) { <option value="">— اختر —</option> }@for (s of statuses; track s.code) { <option [value]="s.code">{{ s.label }}</option> }</select></label>
                  @if (resigned()) { <label [style.order]="ord('ResignDateWrap')" [style.display]="hid('ResignDateWrap') ? 'none' : null" id="drvResignDateWrap" style="grid-column:1/-1;">{{ lb('ResignDateWrap', 'تاريخ الاستقالة *') }}<input class="input" id="drvResignDate" type="date" [(ngModel)]="e.resignedAt"></label> }
                }
              }
              <!-- customFieldsFormHtml: الخانات الإضافية قبل الملاحظات -->
              @if (!e.external) { @for (x of e.extraFields; track $index) { <label [style.order]="ord('extra')">{{ x.label }}@if (req(x.label)) { <b style="color:#b91c1c;"> *</b> }<app-cf-input [x]="x" [defs]="cf()" /></label> } }
              <label [style.order]="ord('Notes')" [style.display]="hid('Notes') ? 'none' : null" style="grid-column:1/-1;">{{ lb('Notes', kind === 'employee' ? 'ملاحظات' : 'الملاحظات') }}<textarea class="input" [id]="t.pfx + 'Notes'" [rows]="kind === 'employee' ? 2 : 4" [(ngModel)]="e.notes"></textarea></label>
            </div>
            @if (e.id) { <div class="section-title" style="margin-top:12px;font-size:14px;">المرفقات والمستندات</div><app-attachments [collection]="t.page" [recordId]="e.id" [canEdit]="canEdit" [legacyDocs]="e.legacyAttachments" /> }
            @if (error()) { <div class="err" role="alert" id="pplModalError">{{ error() }}</div> }
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" (click)="close()">إلغاء</button>
            <button type="button" class="btn btn-primary" [id]="saveId" [disabled]="saving()" (click)="save()">{{ e.id ? (kind === 'driver' ? 'حفظ التعديل' : 'حفظ التعديلات') : 'إضافة' }}</button>
          </div>
        </div>
      </div>
    }
    @if (dup(); as d) {
      <!-- guardEntityDuplicates (openSubModal): فوق النافذة من غير ما تتقفل -->
      <div class="modal-overlay modal-overlay-sub" id="appSubModal" style="z-index:400000;" (click)="$event.target === $event.currentTarget && dup.set(null)">
        <div class="modal modal-wide">
          <div class="modal-header"><h3>{{ d.title }}</h3><button type="button" class="modal-close" id="btnDupX" (click)="dup.set(null)">×</button></div>
          <div class="modal-body">
            <p style="margin:0 0 12px;color:var(--ink-soft);">{{ d.message }}</p>
            <div class="table-wrap"><table class="data-table">
              <thead><tr><th>الكود</th><th>الاسم</th><th>النوع</th><th>سبب التطابق</th><th>القوة</th><th></th></tr></thead>
              <tbody>@for (m of d.matches; track $index) {
                <tr><td>{{ m.code || '—' }}</td><td><strong>{{ m.name }}</strong></td><td>{{ kindLab[m.kind] || m.kind }}</td><td>{{ m.reasons.join(' · ') }}</td>
                  <td><span class="badge badge-{{ m.strength === 'hard' ? 'err' : 'warn' }}">{{ m.strength === 'hard' ? 'تكرار مؤكد' : 'تشابه' }}</span></td>
                  <td></td></tr>
              }</tbody>
            </table></div>
          </div>
          <div class="modal-footer">
            @if (d.hard) { <button type="button" class="btn btn-outline" id="btnDupCancel" (click)="dup.set(null)">إغلاق</button> }
            @else { <button type="button" class="btn btn-outline" id="btnDupCancel" (click)="dup.set(null)">إلغاء</button><button type="button" class="btn btn-primary" id="btnDupForce" (click)="dup.set(null); save(true)">حفظ على أي حال</button> }
          </div>
        </div>
      </div>
    }`,
})
export class PeoplePage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  private readonly toast = new LegacyToast();
  private readonly routeKind = inject(ActivatedRoute).snapshot.data['kind'];
  readonly kind: Kind = this.routeKind === 'driver' ? 'driver' : this.routeKind === 'employee' ? 'employee' : 'supervisor';
  readonly saveId = { supervisor: 'btnSaveSup', driver: 'btnSaveDriver', employee: 'btnSaveEmp' }[this.kind];
  readonly employmentTypes = byAr(EMPLOYMENT_TYPES);
  readonly t = T[this.kind];
  readonly ext = EXT;
  readonly canStatement = this.session.can('workerDues', 'view');
  readonly canAdd = this.session.can(this.t.page, 'add');
  private readonly openRoute = inject(ActivatedRoute);
  readonly canEdit = this.session.can(this.t.page, 'edit');
  readonly canDelete = this.session.can(this.t.page, 'delete');
  readonly empty = EMPTY; readonly contractStatus = byAr(CONTRACT_STATUS); readonly insStatus = byAr(INS_STATUS); byAr = byAr;
  readonly statuses = [{ code: 'active', label: 'نشط' }, { code: 'on_leave', label: 'في إجازة' }, { code: 'resigned', label: 'مستقيل' }, { code: 'retired', label: 'على المعاش' }];
  readonly pageSize = PAGE_SIZE;
  f = { ...EMPTY };
  readonly dept = signal<string | null>(null);
  readonly step = backStep(() => ({ dept: this.dept() }), (s) => { this.dept.set(s.dept); this.f = { ...EMPTY }; this.page.set(1); void this.load(); });
  readonly boards = signal<Board[]>([]);
  /** مربعات اختيار الصفوف (زي الديسكتوب). من غير «حذف المحدد»: الحذف الجماعي ممنوع */
  readonly cards = signal<Card[]>([]);
  readonly rows = signal<P[]>([]);
  readonly mode = signal<'company' | 'external' | 'resigned' | 'retired'>('company');
  /** الموظفين: خيارات فلتر الوظيفة وسنين قسم المستقيلين (من السيرفر) */
  readonly options = signal<{ positions?: string[]; resignYears?: string[] }>({});
  readonly hidden = signal<string[]>([]);
  readonly layoutDocs = signal<LayoutDocs | null>(null);
  readonly error = signal('');
  readonly page = signal(1);
  readonly changeFor = signal('');
  readonly modal = signal(false);
  readonly saving = signal(false);
  readonly opts = signal<Opts | null>(null);
  readonly dup = signal<{ hard: boolean; title: string; message: string; matches: { code: string; name: string; kind: string; reasons: string[]; strength: string }[] } | null>(null);
  readonly kindLab: Record<string, string> = { employee: 'موظف', worker: 'عامل', supervisor: 'مشرف', driver: 'سائق', equipment: 'معدة/مركبة' };
  readonly wages = computed(() => !this.hidden().includes('dailyWage') && !this.hidden().includes('salary'));
  readonly section = computed(() => { const d = this.dept() || ''; return /^__retired_/.test(d) ? 'retired' : /^__resigned_/.test(d) ? 'resigned' : ''; });
  /** قسم المستقيلين أو المعاشات في صفحة الموظفين: كروت وفلاتر وجدول خاص (employeesInResignedSection) */
  readonly empSection = computed(() => this.kind === 'employee' && !!this.section());
  readonly deptLabel = computed(() => { const d = this.dept(); if (d === null || d === '') return 'الكل'; return this.boards().find((b) => b.id === d)?.name ?? d; });
  readonly pages = computed(() => Math.max(1, Math.ceil(this.rows().length / PAGE_SIZE)));
  readonly curPage = computed(() => Math.min(this.page(), this.pages()));
  readonly pageRows = computed(() => this.rows().slice((this.curPage() - 1) * PAGE_SIZE, this.curPage() * PAGE_SIZE));
  private readonly byId = computed(() => new Map(this.pageRows().map((p) => [String(p['id']), p])));
  rec = (id: string): P => this.byId().get(id) ?? {};
  e: P = {};
  readonly status = signal('');
  private qTimer?: ReturnType<typeof setTimeout>;
  /** applyFormLayout + applyPeopleFormOrder على النافذة المفتوحة (legacy-form-order.ts) */
  private readonly fm = computed(() => { const ent = this.t.page; const d = this.layoutDocs(), fl = d?.formLayouts?.[ent]; return formMeta(effectiveLayout(ent, d), this.t.pfx, Array.isArray(fl) && fl.length > 0 && !!d?.aligned?.[ent]); });
  readonly sections = FORM_SECTIONS;
  ord = (k: string) => (this.e.external ? null : sectionOrder(k)) ?? this.fm().ord(k); hid = (k: string) => this.fm().hid(k); lb = (k: string, d: string) => this.fm().lb(k, d);
  fmtNum = fmtNum; min = Math.min;
  docLabel = (s: string) => DOC_STATUS[s] || s;
  label = (list: { code: string; label: string }[], v: string) => list.find((x) => x.code === v)?.label ?? v;
  cardValue = (c: Card) => (typeof c.value === 'number' ? (/إجمالي/.test(c.label) ? fmtMoney(c.value) : fmtNum(c.value)) : c.value);
  fromDate = (d: unknown) => { const v = String(d || ''); if (!v || !this.opts()) return ''; return v < this.opts()!.today ? 'expired' : 'valid'; };
  /** أقسام الموظفين الأساسية. السيرفر بيحدد القسم من الحالة (DEC-0126)، فاختيار القسم = اختيار الحالة المقابلة */
  readonly deptOptions = signal<{ id: string; name: string }[]>([]);
  readonly customDepts = signal<{ id: string; name: string; active: boolean }[]>([]);
  readonly deptRights = signal({ add: false, edit: false });
  readonly deptModal = signal(false);
  readonly deptError = signal('');
  newDept = '';
  /** الأقسام المتاحة + المستقيلين والمعاشات (اختيارهم = اختيار الحالة). قسم الموظف الموقوف بيفضل ظاهر له */
  empDepts() {
    const own = this.customDepts().find((d) => d.id === this.e['departmentId'] && !d.active);
    return [...this.deptOptions(), ...(own ? [{ id: own.id, name: own.name + ' (موقوف)' }] : []), { id: 'resigned', name: 'المستقيلين' }, { id: 'retired', name: 'المعاشات' }];
  }
  empDeptValue() {
    if (String(this.e['status'] || '') === 'retired') return 'retired';
    if (this.resigned()) return 'resigned';
    return this.empDepts().some((d) => d.id === this.e['departmentId']) ? String(this.e['departmentId']) : '__core_employees__';
  }
  /** سجل موجود: القسم بيتغيّر بطلب تغيير وظيفي — المسموح هنا قسمه الحالي والاستقالة/المعاش */
  deptLocked(id: string) { return !!this.e['id'] && id !== 'resigned' && id !== 'retired' && id !== (String(this.e['departmentId'] || '') || '__core_employees__') && !this.resigned(); }
  setEmpDept(v: string) {
    if (v === 'resigned' || v === 'retired') { this.e['status'] = v; return; }
    if (this.resigned()) this.e['status'] = 'active';
    this.e['departmentId'] = v;
  }
  async saveDept(id: string | null, body: { name?: string; active?: boolean }) {
    this.deptError.set('');
    try {
      if (id) await firstValueFrom(this.http.patch(`/api/v1/employee-departments/${encodeURIComponent(id)}`, body));
      else await firstValueFrom(this.http.post('/api/v1/employee-departments', body, { headers: new HttpHeaders({ 'Idempotency-Key': `dept-${crypto.randomUUID()}` }) }));
      this.newDept = '';
      await this.load();
    } catch (e) { this.deptError.set(errorMessage(e, 'تعذر حفظ القسم')); }
  }
  resigned = () => ['resigned', 'left', 'terminated', 'retired'].includes(String(this.e['status'] || '').toLowerCase());
  modalTitle = () => (this.e['external'] ? (this.e['id'] ? 'تعديل سائق خارجي' : 'إضافة سائق خارجي') : this.kind === 'employee' ? (this.e['id'] ? 'تعديل موظف' : 'إضافة موظف جديد') : this.kind === 'supervisor' ? (this.e['id'] ? 'تعديل مشرف' : 'إضافة مشرف جديد') : this.e['id'] ? 'تعديل سائق' : 'إضافة سائق جديد');
  /** درجة الرخصة: القايمة الثابتة، والقيمة القديمة لو مش فيها بتتضاف أولها (زي openDriverModal) */
  gradeOptions = (o: Opts) => { const cur = String(this.e['licenseGrade'] || ''); return cur && !o.licenseGrades.includes(cur) ? [cur, ...o.licenseGrades] : o.licenseGrades; };

  /** نفس جداول renderSupervisorsPage / renderDriversPage بالموضع (thIf/tdIf بنفس المفاتيح)، وبعدين تخطيط الأعمدة المحفوظ زي القديمة */
  readonly tbl = computed(() => {
    const rows = this.pageRows(), wages = this.wages(), extMode = this.mode() === 'external';
    const ent = this.kind === 'supervisor' ? 'supervisors' : this.kind === 'employee' ? 'employees' : extMode ? 'driversExt' : 'drivers';
    const layout = effectiveLayout(ent, this.layoutDocs());
    const H = (text: string, key?: string): Head => ({ text, key });
    const C = (t: string, key?: string, v?: string): Cell => ({ t, key, v });
    const X = (v: unknown, key?: string): Cell => ({ t: 'txt', key, v: v == null || v === '' ? '—' : String(v) });
    let head: Head[]; let body: Row[];
    if (this.empSection()) {
      // resignedEmployeesTableHtml — والقديمة مابتطبّقش تخطيط الأعمدة على قسم المستقيلين في صفحة الموظفين
      const ret = this.section() === 'retired';
      // labelOf(EMPLOYEE_STATUS, status) في القديمة: القايمة، وبعدين STATUS_LEGACY_LABELS، وبعدين الكود نفسه، وإلا «—» ← («مستقيل» الاحتياطي عمره ما بيتنفّذ) (UAT 8.3 E5)
      const SL0: Record<string, string> = { active: 'نشط', on_leave: 'في إجازة', resigned: 'مستقيل', retired: 'على المعاش', inactive: 'غير نشط', left: 'غادر', terminated: 'منتهي الخدمة', temporary: 'مؤقت' };
      const SL = (s: unknown) => { const k = String(s ?? ''); return SL0[k] || k || '—'; };
      head = [H('كود الموظف'), H('الاسم'), H('الوظيفة'), H('الرقم القومي'), H('تاريخ التعيين'), H(ret ? 'تاريخ الإحالة للمعاش' : 'تاريخ الاستقالة'), H('حالة التأمين'), H('الرقم التأميني'),
        H('رقم التليفون'), H('العنوان'), H('القسم'), H('الحالة'), H('الملاحظات'), H('')];
      body = rows.map((p) => ({ id: String(p['id']), cells: [C('txt', undefined, p['code'] || ''), C('name', undefined, 'plain'), C('txt', undefined, p['position'] || ''), X(p['nationalId']),
        C('txt', undefined, fmtDate(p['hireDate'])), C('txt', undefined, fmtDate(ret ? p['retiredAt'] : p['resignedAt'] || p['resignDate'])), C('ins'), X(p['insuranceNumber']), X(p['phone']), X(p['address']),
        X(p['previousDepartmentName']), C('secstatus', undefined, SL(p['status'])), C('notes'), C('actions')] }));
      if (!body.length) body = [{ id: '', cells: [{ t: 'empty', v: ret ? 'لا يوجد متقاعدون' : 'لا يوجد مستقيلون' }] }];
      return { head, rows: body };
    }
    if (this.kind === 'employee') {
      const customs = customCols(layout);
      head = [H('كود الموظف', 'code'), H('الاسم', 'name'), H('الوظيفة', 'position'), H('الرقم القومي', 'nationalId'), H('انتهاء البطاقة'), H('حالة البطاقة'), H('انتهاء الرخصة'), H('حالة الرخصة'),
        H('تاريخ التعيين'), H('نوع العقد'), H('حالة العقد'), ...(wages ? [H('الراتب الأساسي')] : []), H('حالة التأمين'), H('الرقم التأميني'), H('رقم التليفون', 'phone'), H('تاريخ الميلاد', 'birthDate'),
        H('العنوان', 'address'), H('القسم', 'department'), H('الحالة', 'status'), H('الملاحظات', 'notes'), ...customs.map((d) => H(d.label)), H('')];
      body = rows.map((p) => ({ id: String(p['id']), cells: [C('txt', 'code', p['code'] || ''), C('name', 'name'), C('txt', undefined, p['position'] || ''), X(p['nationalId'], 'nationalId'), C('txt', undefined, fmtDate(p['idCardExpiry'])),
        C('card'), C('txt', undefined, fmtDate(p['licenseExpiry'])), C('lic'), C('txt', undefined, fmtDate(p['hireDate'])), X(p['contractTypeLabel']), C('contract'), ...(wages ? [C('txt', undefined, fmtMoney(p['salary']))] : []),
        C('ins'), X(p['insuranceNumber']), X(p['phone'], 'phone'), C('txt', 'birthDate', p['birthDate'] ? fmtDate(p['birthDate']) : '—'), X(p['address'], 'address'),
        // عمود «القسم» في القديمة بيعرض الوظيفة الأول (e.position || e.job || e.jobTitle || departmentName)
        X(p['position'] || p['job'] || p['jobTitle'] || (p['departmentName'] === '—' ? '' : p['departmentName']), 'department'),
        // **القديمة مابتكتبش خلايا الخانات الإضافية في صفوف الموظفين** (العناوين بس — customFieldsTableHeaders): الصف بيبقى أقصر من العناوين،
        // فتخطيط الأعمدة بيرتّب العناوين من غير الصفوف (زي القديمة بالظبط — ملاحظة في EMPLOYEES_ACCEPTANCE)
        C('status', 'status'), C('notes', 'notes'), C('actions')] }));
    } else if (this.kind === 'supervisor') {
      const customs = customCols(layout);
      head = [H('كود المشرف', 'code'), H('الاسم', 'name'), H('الوظيفة'), H('الرقم القومي', 'nationalId'), H('انتهاء البطاقة'), H('حالة البطاقة'), H('انتهاء الرخصة'), H('حالة الرخصة'),
        H('تاريخ التعيين'), H('نوع العقد'), H('حالة العقد'), ...(wages ? [H('اليومية')] : []), H('حالة التأمين'), H('الرقم التأميني'), H('رقم التليفون'), H('تاريخ الميلاد', 'birthDate'),
        H('العنوان', 'address'), H('القسم', 'department'), H('عدد العمال'), H('الحالة', 'status'), H('الملاحظات', 'notes'), ...customs.map((d) => H(d.label)), H('')];
      body = rows.map((p) => ({ id: String(p['id']), cells: [C('txt', 'code', p['code'] || ''), C('name'), X(p['position'] || p['skill']), X(p['nationalId'], 'nationalId'), C('txt', undefined, fmtDate(p['idCardExpiry'])),
        C('card'), C('txt', undefined, fmtDate(p['licenseExpiry'])), C('lic'), C('txt', undefined, fmtDate(p['hireDate'])), X(p['contractTypeLabel']), C('contract'), ...(wages ? [C('txt', undefined, fmtMoney(p['dailyWage']))] : []),
        C('ins'), X(p['insuranceNumber']), X(p['phone'], 'phone'), C('txt', 'birthDate', p['birthDate'] ? fmtDate(p['birthDate']) : '—'), X(p['address'], 'address'), C('txt', undefined, p['departmentName'] === '—' ? '' : p['departmentName']),
        C('txt', undefined, String(p['workersCount'] ?? 0)), C('status'), C('notes'), ...customs.map((d) => C('cust', undefined, customValue(p, d.label))), C('actions')] }));
    } else if (extMode) {
      head = [H('الكود'), H('الاسم'), H('الحالة'), H('الرقم القومي'), H('الوظيفة'), H('القسم'), ...(wages ? [H('اليومية')] : []), H('الهاتف'), H('العنوان'), H('الملاحظات'), H('')];
      body = rows.map((p) => ({ id: String(p['id']), cells: [C('txt', undefined, p['code'] || ''), C('name', undefined, 'plain'), C('status'), X(p['nationalId']), C('txt', undefined, p['position'] || 'سائق'),
        C('txt', undefined, p['departmentName'] === '—' ? '' : p['departmentName']), ...(wages ? [C('txt', undefined, fmtMoney(p['dailyWage']))] : []), X(p['phone']), X(p['address']), C('notes'), C('actions')] }));
    } else {
      head = [H('كود السائق'), H('الاسم'), H('الوظيفة'), H('الرقم القومي'), H('انتهاء البطاقة'), H('حالة البطاقة'), H('انتهاء الرخصة'), H('حالة الرخصة'), H('درجة الرخصة'), H('تاريخ التعيين'),
        H('نوع العقد'), H('حالة العقد'), ...(wages ? [H('الراتب')] : []), H('حالة التأمين'), H('الرقم التأميني'), H('رقم التليفون'), H('تاريخ الميلاد', 'birthDate'), H('العنوان'), H('القسم'), H('الحالة'), H('الملاحظات'), H('')];
      body = rows.map((p) => ({ id: String(p['id']), cells: [C('txt', undefined, p['code'] || ''), C('name'), C('txt', undefined, p['position'] || 'سائق'), X(p['nationalId']), C('txt', undefined, fmtDate(p['idCardExpiry'])),
        C('card'), C('txt', undefined, fmtDate(p['licenseExpiry'])), C('lic'), X(p['licenseGrade']), C('txt', undefined, fmtDate(p['hireDate'])), X(p['contractTypeLabel']), C('contract'),
        ...(wages ? [C('txt', undefined, fmtMoney(p['external'] ? p['dailyWage'] : p['salary'] || p['basicSalary'] || 0))] : []), C('ins'), X(p['insuranceNumber']), X(p['phone']),
        C('txt', 'birthDate', p['birthDate'] ? fmtDate(p['birthDate']) : '—'), X(p['address']), C('txt', undefined, p['departmentName'] === '—' ? '' : p['departmentName']), C('status'), C('notes'), C('actions')] }));
    }
    if (!body.length) body = [{ id: '', cells: [{ t: 'empty', v: this.t.empty }] }];
    const noWage = (f: { key: string; selector?: string }) => !wages && (['dailyWage', 'salary', 'basicSalary'].includes(f.key) || /Wage|Salary/.test(String(f.selector || '')));
    return layoutTable(ent, extMode, head, body, layout, this.byId(), { date: fmtDate }, noWage);
  });

  readonly cf = signal<CfDef[]>([]);
  req(label: string) { return cfRequired(this.cf(), label); }
  ngOnInit() {
    if (this.kind === 'employee') void loadCustomFields(this.http, 'employees').then((d) => this.cf.set(d));
    const dept = this.openRoute.snapshot.queryParamMap.get('dept'); // 13م.4أ: من لوحات الموارد البشرية على قسم معيّن
    if (dept !== null) this.dept.set(dept);
    const saved = this.step.saved(); if (saved) this.dept.set(saved.dept);
    void this.load();
    const open = this.openRoute.snapshot.queryParamMap.get('open'); // 11.7: التنبيه بيفتح الشخص نفسه (للي عنده تعديل)
    if (open && this.canEdit) void this.openEditById(open);
  }
  enter(id: string) { this.dept.set(id); this.f = { ...EMPTY }; this.page.set(1); void this.load(); }
  reload(debounce = false) {
    clearTimeout(this.qTimer);
    if (debounce) { this.qTimer = setTimeout(() => { this.page.set(1); void this.load(); }, 220); return; }
    this.page.set(1); void this.load();
  }
  private seq = 0;
  async load() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    try {
      let params = new HttpParams();
      for (const [k, v] of Object.entries({ ...this.f, departmentId: this.dept() ?? '' })) if (v) params = params.set(k, v);
      const r = await firstValueFrom(this.http.get<{ boards: Board[]; cards: Card[]; rows: P[]; mode: 'company' | 'external' | 'resigned' | 'retired'; hiddenFields: string[]; layout?: LayoutDocs; departmentOptions?: { id: string; name: string }[]; departments?: { id: string; name: string; active: boolean }[]; canAddDepartment?: boolean; canEditDepartment?: boolean; options?: { positions?: string[]; resignYears?: string[] } }>(this.t.api, { params }));
      if (my !== this.seq) return;
      this.deptOptions.set(r.departmentOptions ?? []); this.customDepts.set(r.departments ?? []); this.deptRights.set({ add: !!r.canAddDepartment, edit: !!r.canEditDepartment }); this.boards.set(r.boards); this.cards.set(r.cards); this.rows.set(r.rows); this.mode.set(r.mode); this.hidden.set(r.hiddenFields); this.layoutDocs.set(r.layout ?? null); this.options.set(r.options ?? {});
    } catch (err) { if (my === this.seq) this.error.set(errorMessage(err, 'تعذر التحميل')); }
  }
  async openEditById(id: string) {
    try { const p = await firstValueFrom(this.http.get<P>(`${this.t.api}/${encodeURIComponent(id)}`)); await this.openEdit(p); }
    catch (err) { this.error.set(errorMessage(err, 'تعذر الفتح')); }
  }
  /** القيم الافتراضية زي النوافذ القديمة: الكود الجاي، و«سائق» للوظيفة، وتاريخ التعيين بالنهارده لو فاضي، واليومية/الراتب بخانتين */
  async openEdit(p: P | null, external = false) {
    this.error.set('');
    try {
      const o = await firstValueFrom(this.http.get<Opts>(`${this.t.api}/form-options`));
      const s = (v: unknown) => (v == null ? '' : String(v));
      const isExt = this.kind === 'driver' && (p ? !!p['external'] : external);
      this.e = {
        id: p ? p['id'] : '', rev: p ? p['rev'] : 0, external: isExt, code: (p && p['code']) || o.nextCode, name: s(p?.['name']), status: s(p?.['status']), resignedAt: s(p?.['resignedAt'] || p?.['resignDate']),
        position: isExt ? s(p?.['position']) || 'سائق' : this.kind === 'supervisor' ? s(p && (p['skill'] || p['position'])) : this.kind === 'employee' ? s(p && (p['position'] || p['jobTitle'] || p['skill'])) : s(p && (p['position'] || p['jobTitle'] || p['skill'])) || 'سائق',
        // الموظف: نوع التوظيف («— اختر —» في الإضافة، و«full» في التعديل لو فاضي)، والبريد، ورصيد الإجازة (الافتراضي من الإعدادات)
        employmentType: p ? s(p['employmentType']) || 'full' : '', email: s(p?.['email']), leaveBalance: p && p['leaveBalance'] != null ? s(p['leaveBalance']) : String(o.defaultLeaveDays || 21),
        nationalId: s(p?.['nationalId']), phone: s(p?.['phone']), address: s(p?.['address']), notes: s(p?.['notes']), birthDate: s(p?.['birthDate']), idCardExpiry: s(p?.['idCardExpiry']),
        licenseExpiry: s(p?.['licenseExpiry']), hireDate: s(p?.['hireDate']) || o.today, contractType: s(p?.['contractType']), contractStatus: s(p?.['contractStatus']),
        insuranceNumber: s(p?.['insuranceNumber']), insuranceStatus: s(p?.['insuranceStatus']), licenseGrade: s(p?.['licenseGrade']),
        departmentId: s(p?.['departmentId']), dailyWage: toInt2(p?.['dailyWage']), salary: toInt2(p && (p['salary'] || p['basicSalary'])),
        extraFields: this.extraFieldsFor(p), legacyAttachments: Array.isArray(p?.['attachments']) ? p!['attachments'] : [],
      };
      this.opts.set(o); this.modal.set(true);
    } catch (err) { this.error.set(errorMessage(err, 'تعذر فتح النافذة')); }
  }
  /** customFieldsFormHtml: خانات «تعديلات مخصصة» الظاهرة في التخطيط (حتى في الإضافة)، بقيمها من السجل (extraFields ثم custom)، وبعدها أي خانة قديمة تانية في السجل */
  private extraFieldsFor(p: P | null): { label: string; value: string }[] {
    const defs = effectiveLayout(this.t.page, this.layoutDocs()).filter((x) => x && x.type === 'custom' && x.visible !== false && x.label);
    const own: { label: string; value: unknown }[] = Array.isArray(p?.['extraFields']) ? p!['extraFields'] : [];
    const out = defs.map((d) => ({ label: String(d.label), value: customValue(p, d.label) }));
    for (const x of own) if (x && x.label && !out.some((o) => o.label === x.label)) out.push({ label: String(x.label), value: String(x.value ?? '') });
    return this.kind === 'employee' ? withDefs(out, this.cf()) : out;
  }
  close() { this.modal.set(false); this.error.set(''); }
  onOverlay(ev: MouseEvent) { if (ev.target === ev.currentTarget) this.close(); }

  async save(confirmDuplicates = false) {
    const e = this.e;
    if (!String(e['name'] || '').trim()) { this.toast.show('الاسم مطلوب'); return; }
    this.saving.set(true); this.error.set('');
    const body: P = e['external']
      ? { external: true, code: e['code'], name: e['name'], status: e['status'], nationalId: e['nationalId'], position: e['position'], phone: e['phone'], address: e['address'], notes: e['notes'] }
      : { code: e['code'], name: e['name'], status: e['status'], resignedAt: this.resigned() ? e['resignedAt'] : '', position: e['position'], nationalId: e['nationalId'], birthDate: e['birthDate'],
        idCardExpiry: e['idCardExpiry'], licenseExpiry: e['licenseExpiry'], hireDate: e['hireDate'], contractType: e['contractType'], contractStatus: e['contractStatus'], insuranceNumber: e['insuranceNumber'],
        insuranceStatus: e['insuranceStatus'], phone: e['phone'], address: e['address'], notes: e['notes'], extraFields: e['extraFields'], ...(this.kind === 'driver' ? { licenseGrade: e['licenseGrade'] } : {}),
        ...(this.kind === 'employee' ? { employmentType: e['employmentType'], email: e['email'], leaveBalance: String(e['leaveBalance'] ?? ''), resignedAt: '', ...(this.deptOptions().some((d) => d.id === e['departmentId']) ? { departmentId: e['departmentId'] } : {}) } : {}) };
    if (this.wages()) { if (e['external'] || this.kind === 'supervisor') body['dailyWage'] = String(e['dailyWage'] ?? ''); else body['salary'] = String(e['salary'] ?? ''); }
    if (confirmDuplicates) body['confirmDuplicates'] = true;
    try {
      if (e['id']) await firstValueFrom(this.http.patch(`${this.t.api}/${encodeURIComponent(e['id'])}`, { ...body, rev: e['rev'] }));
      else await firstValueFrom(this.http.post(this.t.api, body, { headers: new HttpHeaders({ 'Idempotency-Key': `${this.t.pfx}-${crypto.randomUUID()}` }) }));
      this.modal.set(false);
      this.toast.show(e['id'] ? 'تم التعديل' : 'تمت الإضافة');
      await this.load();
    } catch (err) {
      const code = errorCode(err);
      if (code === 'DUPLICATE' || code === 'DUPLICATE_SOFT') {
        const b = (err as { error: { title: string; message: string; matches: [] } }).error;
        this.dup.set({ hard: code === 'DUPLICATE', title: b.title, message: b.message, matches: b.matches || [] });
      } else { const m = errorMessage(err, 'تعذّر الحفظ'); this.toast.show(m); this.error.set(m); }
    } finally { this.saving.set(false); }
  }
}
