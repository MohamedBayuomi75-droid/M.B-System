import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { fmtStamp } from '../core/legacy-format';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MbOption, MbSelectComponent } from './mb-select.component';
import { ActivatedRoute } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { errorMessage, SessionService } from '../core/session.service';
import { AttachmentsPanelComponent } from './attachments-panel.component';
import { LegacyToast } from './legacy-toast';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
const PAGE_SIZE = 20;
const EMPTY = { kind: '', projectId: '', status: '', priority: '', ownerId: '', overdue: '', openOnly: '', q: '' };
const fmtDate = (v: unknown) => { const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${Number(m[3])}/${Number(m[2])}/${m[1]}` : '—'; };
const fmtTime = fmtStamp;

/**
 * سجل بنود السلامة والجودة (9.1، DEC-0146) — شاشة جديدة (مالهاش أصل في البرنامج القديم) بنفس شكله: الكروت، والفلاتر، والجدول، والنوافذ.
 * التسجيل والتعديل، وتغيير الحالة (الرجوع بسبب، والإغلاق بدليل وملاحظة ومن شخص غير اللي فتح)، والمرفقات، وسجل التغييرات.
 * الأنواع الخاصة: الحادث والخطر والتفتيش (9.2)، والإجراء التصحيحي والوقائي بمصدره والتحقق من فعاليته (9.3)؛ وطلب الفحص وعدم المطابقة (9.4)، ومحضر الاستلام بملاحظاته (9.5).
 */
@Component({
  selector: 'app-field-items',
  imports: [FormsModule, AttachmentsPanelComponent, MbSelectComponent],
  template: `
    <div class="page">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
        <div><h2 class="page-title" style="margin:0;">سجل البنود — السلامة والجودة</h2><p class="page-sub" style="margin:4px 0 0;">كل بند ليه مسؤول وموعد، وبيتقفل بدليل ومن شخص غير اللي فتحه</p></div>
        <div class="btn-row"><button type="button" class="btn btn-outline" id="btnReport" (click)="toggleReport()">{{ view() === 'report' ? '📋 السجل' : '📊 تقرير المشروع' }}</button>@if (canAdd && view() === 'list') { <button type="button" class="btn btn-primary" id="btnAddItem" (click)="openEdit(null)">+ بند جديد</button> }</div>
      </div>
      @if (view() === 'report') {
        <div class="filters-bar" id="fiReportFilters">
          <select id="fiRepProject" class="input" [(ngModel)]="rf.projectId" (ngModelChange)="loadReport()"><option value="">كل المشاريع</option>@for (p of opts()?.projects || []; track p.id) { <option [value]="p.id">{{ p.name }}</option> }</select>
          <label style="font-size:13px;">من <input id="fiRepFrom" class="input" type="date" [(ngModel)]="rf.from" (ngModelChange)="loadReport()"></label>
          <label style="font-size:13px;">لحد <input id="fiRepTo" class="input" type="date" [(ngModel)]="rf.to" (ngModelChange)="loadReport()"></label>
          <button type="button" class="btn btn-outline btn-sm" (click)="rf = { projectId: '', from: '', to: '' }; loadReport()">مسح الفلاتر</button>
        </div>
        @if (report(); as rp) {
          <div class="stats-row" id="fiRepCards" style="margin-bottom:12px;display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px;">
            <div class="stat-card"><div class="num">{{ rp.totals.total }}</div><div class="lbl">الإجمالي</div></div>
            <div class="stat-card"><div class="num">{{ rp.totals.open }}</div><div class="lbl">مفتوح / قيد التنفيذ</div></div>
            <div class="stat-card"><div class="num">{{ rp.totals.pending }}</div><div class="lbl">مستني تحقق</div></div>
            <div class="stat-card" [class.debt]="rp.totals.overdue"><div class="num">{{ rp.totals.overdue }}</div><div class="lbl">متأخر</div></div>
            <div class="stat-card"><div class="num">{{ rp.totals.closed }}</div><div class="lbl">مقفول</div></div>
            <div class="stat-card"><div class="num">{{ rp.totals.avgCloseDays ?? '—' }}</div><div class="lbl">متوسط أيام الإغلاق</div></div>
          </div>
          <div class="section-title">لكل نوع</div>
          <div class="table-wrap"><table class="data-table" id="fiRepKinds"><thead><tr><th>النوع</th><th>الإجمالي</th><th>مفتوح</th><th>مستني تحقق</th><th>متأخر</th><th>مقفول</th><th>متوسط أيام الإغلاق</th></tr></thead><tbody>
            @for (r of rp.byKind; track r.kind) { <tr><td>{{ r.kindLabel }}</td><td>{{ r.total }}</td><td>{{ r.open }}</td><td>{{ r.pending }}</td><td [style.color]="r.overdue ? 'var(--debt)' : null">{{ r.overdue }}</td><td>{{ r.closed }}</td><td>{{ r.avgCloseDays ?? '—' }}</td></tr> }
            @empty { <tr><td colspan="7" style="text-align:center;color:var(--ink-soft);padding:20px;">لا بنود في الفترة دي</td></tr> }
          </tbody></table></div>
          <div class="section-title" style="margin-top:12px;">لكل مشروع ونوع</div>
          <div class="table-wrap"><table class="data-table" id="fiRepRows"><thead><tr><th>المشروع</th><th>النوع</th><th>الإجمالي</th><th>مفتوح</th><th>مستني تحقق</th><th>متأخر</th><th>مقفول</th><th>متوسط أيام الإغلاق</th></tr></thead><tbody>
            @for (r of rp.rows; track r.projectId + r.kind) { <tr><td>{{ r.project }}</td><td>{{ r.kindLabel }}</td><td>{{ r.total }}</td><td>{{ r.open }}</td><td>{{ r.pending }}</td><td [style.color]="r.overdue ? 'var(--debt)' : null">{{ r.overdue }}</td><td>{{ r.closed }}</td><td>{{ r.avgCloseDays ?? '—' }}</td></tr> }
          </tbody>
          @if (rp.byProject.length) { <tfoot>@for (r of rp.byProject; track r.projectId) { <tr style="font-weight:700;"><td>إجمالي {{ r.project }}</td><td></td><td>{{ r.total }}</td><td>{{ r.open }}</td><td>{{ r.pending }}</td><td>{{ r.overdue }}</td><td>{{ r.closed }}</td><td>{{ r.avgCloseDays ?? '—' }}</td></tr> }</tfoot> }
          </table></div>
          <div class="btn-row" style="margin-top:10px;"><button type="button" class="btn btn-outline btn-sm" id="btnRepPrint" (click)="print()">🖨️ طباعة</button></div>
        }
      } @else {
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
              <td style="white-space:nowrap;"><strong>{{ r.number }}</strong></td><td>{{ r.kindLabel }}</td><td>{{ r.project }}</td><td>{{ fmtDate(r.date) }}</td><td>{{ r.title }}@if (r.sourceNumber) { <div class="muted fi-src" style="font-size:11.5px;">من {{ r.sourceNumber }}</div> }</td><td>{{ r.owner || '—' }}</td>
              <td [style.color]="r.overdue ? 'var(--debt)' : null">{{ r.dueDate ? fmtDate(r.dueDate) : '—' }}@if (r.overdue) { <span class="badge badge-err" style="margin-inline-start:4px;">متأخر</span> }</td>
              <td><span class="badge {{ r.priority === 'critical' || r.priority === 'high' ? 'badge-err' : r.priority === 'medium' ? 'badge-warn' : 'badge-ok' }}">{{ r.priorityLabel }}</span></td>
              <td><span class="badge {{ r.status === 'closed' ? 'badge-ok' : r.status === 'pending_verification' ? 'badge-warn' : 'badge-muted' }}">{{ r.statusLabel }}</span></td>
              <td>{{ r.evidence || '—' }}</td>
              <td style="white-space:nowrap;"><button type="button" class="icon-btn btn-view-fi" [attr.data-id]="r.id" title="التفاصيل" (click)="openDetail(r.id)">👁️</button>{{ ' ' }}@if (canEdit && r.status !== 'closed') {<button type="button" class="icon-btn btn-edit-fi" [attr.data-id]="r.id" title="تعديل" (click)="openEditById(r.id)">✏️</button>}</td>
            </tr>
          } @empty { <tr><td colspan="11" style="text-align:center;color:var(--ink-soft);padding:28px;">لا بنود — اضغط «+ بند جديد»@if (canAdd) { <div class="empty-actions" style="margin-top:12px;display:flex;gap:8px;justify-content:center;"><button type="button" class="btn btn-primary btn-sm" id="fiEmptyNew" (click)="openEdit(null)">+ بند جديد</button></div> }</td></tr> }
        </tbody>
      </table></div>
      <div class="btn-row table-pager" data-pager="fieldItems" style="justify-content:space-between;align-items:center;margin-top:10px;flex-wrap:wrap;gap:8px;">
        <span style="font-size:13px;color:var(--ink-soft);">عرض {{ rows().length ? (curPage() - 1) * 20 + 1 : 0 }}–{{ min(curPage() * 20, rows().length) }} من {{ rows().length }} <span style="opacity:.75;">(20 صف لكل صفحة)</span></span>
        <div style="display:flex;gap:8px;align-items:center;"><button type="button" class="btn btn-outline btn-sm" [disabled]="curPage() <= 1" (click)="page.set(curPage() - 1)">السابق</button><span style="font-size:13px;font-weight:700;">صفحة {{ curPage() }} / {{ pages() }}</span><button type="button" class="btn btn-outline btn-sm" [disabled]="curPage() >= pages()" (click)="page.set(curPage() + 1)">التالي</button></div>
      </div>
      }
    </div>

    @if (modal() && opts(); as o) {
      <div class="modal-overlay" id="appModal" (click)="backdrop($event, 'modal')">
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-header"><h3>{{ e.id ? 'تعديل بند ' + e.number : 'بند جديد' }}</h3><button type="button" class="modal-close" (click)="modal.set(false)">×</button></div>
          <div class="modal-body">
            <div class="form-grid form-grid-2 g2">
              <label>النوع *<select class="input" id="fiFKind" [(ngModel)]="e.kind" [disabled]="!!e.id" (ngModelChange)="e.details = blankDetails($event)">@for (k of o.kinds; track k.code) { <option [value]="k.code" [disabled]="!k.enabled && k.code !== e.kind">{{ k.label }}{{ k.enabled ? '' : ' (مع حزمته)' }}</option> }</select></label>
              <label>المشروع *<select class="input" id="fiFProject" [(ngModel)]="e.projectId"><option value="">— اختر —</option>@for (p of o.projects; track p.id) { <option [value]="p.id">{{ (p.code ? p.code + ' — ' : '') + p.name }}</option> }</select></label>
              <label>التاريخ *<input class="input" id="fiFDate" type="date" [(ngModel)]="e.date"></label>
              <label>الأولوية<select class="input" id="fiFPriority" [(ngModel)]="e.priority" [disabled]="e.kind === 'risk'" [title]="e.kind === 'risk' ? 'بتتحدد من درجة الخطر' : ''">@for (s of o.priorities; track s.code) { <option [value]="s.code">{{ s.label }}</option> }</select></label>
              <label style="grid-column:1/-1;">العنوان *<input class="input" id="fiFTitle" [(ngModel)]="e.title"></label>
              <label>المسؤول<select class="input" id="fiFOwner" [(ngModel)]="e.ownerId"><option value="">— بدون —</option>@for (x of o.users; track x.id) { <option [value]="x.id">{{ x.name }}</option> }</select></label>
              <label>الموعد<input class="input" id="fiFDue" type="date" [(ngModel)]="e.dueDate"></label>
              <label style="grid-column:1/-1;">الوصف<textarea class="input" id="fiFDesc" rows="4" [(ngModel)]="e.description"></textarea></label>
            </div>
            @switch (e.kind) {
              @case ('incident') {
                <div class="section-title" style="margin-top:12px;">بيانات الحادث</div>
                <div class="form-grid form-grid-2" id="fiIncident">
                  <label>نوع الحادث *<select class="input" id="fiIncType" [(ngModel)]="e.details.incidentType"><option value="">— اختر —</option>@for (t of o.incidentTypes; track t.code) { <option [value]="t.code">{{ t.label }}</option> }</select></label>
                  <label>المكان<input class="input" id="fiIncLocation" [(ngModel)]="e.details.location"></label>
                  <label>عدد المصابين<input class="input" id="fiIncInjured" type="number" min="0" [(ngModel)]="e.details.injured"></label>
                  <div class="gx-f"><span>المصابين من العمال</span><mb-select inputId="fiIncWorkers" ariaLabel="المصابين من العمال" placeholder="اختار عامل أو أكتر" [multiple]="true" [search]="true" [options]="workerOpts()" [(ngModel)]="e.details.injuredWorkers" /></div>
                  <label>المعدة<select class="input" id="fiIncEquipment" [(ngModel)]="e.details.equipmentId"><option value="">— بدون —</option>@for (q of o.equipment; track q.id) { <option [value]="q.id">{{ (q.code ? q.code + ' — ' : '') + q.name }}</option> }</select></label>
                  <label>الإجراء الفوري<input class="input" id="fiIncAction" [(ngModel)]="e.details.immediateAction"></label>
                </div>
                <div class="section-title" style="margin-top:12px;">التحقيق <span style="font-weight:600;font-size:12px;color:var(--ink-soft);">(لازم قبل «مستني تحقق»)</span></div>
                <div class="form-grid form-grid-2 g2">
                  <label>السبب المباشر<textarea class="input" id="fiIncDirect" rows="2" [(ngModel)]="e.details.investigation.directCause"></textarea></label>
                  <label>السبب الجذري<textarea class="input" id="fiIncRoot" rows="2" [(ngModel)]="e.details.investigation.rootCause"></textarea></label>
                  <label style="grid-column:1/-1;">الدروس المستفادة<textarea class="input" id="fiIncLessons" rows="2" [(ngModel)]="e.details.investigation.lessons"></textarea></label>
                </div>
              }
              @case ('risk') {
                <div class="section-title" style="margin-top:12px;">تقييم الخطر (5 × 5)</div>
                <div class="form-grid form-grid-2" id="fiRisk">
                  <label>النشاط *<input class="input" id="fiRiskActivity" [(ngModel)]="e.details.activity"></label>
                  <label>الخطر *<input class="input" id="fiRiskHazard" [(ngModel)]="e.details.hazard"></label>
                  <label>الاحتمال (1–5) *<select class="input" id="fiRiskL" [(ngModel)]="e.details.likelihood">@for (n of scale; track n) { <option [ngValue]="n">{{ n }}</option> }</select></label>
                  <label>الأثر (1–5) *<select class="input" id="fiRiskI" [(ngModel)]="e.details.impact">@for (n of scale; track n) { <option [ngValue]="n">{{ n }}</option> }</select></label>
                  <div style="grid-column:1/-1;font-weight:700;" id="fiRiskScore">الدرجة: {{ e.details.likelihood * e.details.impact || 0 }} — <span class="badge {{ levelBadge(levelOf(e.details.likelihood * e.details.impact)) }}">{{ levelLabel(levelOf(e.details.likelihood * e.details.impact)) }}</span></div>
                  <label style="grid-column:1/-1;">الإجراءات<textarea class="input" id="fiRiskControls" rows="2" [(ngModel)]="e.details.controls"></textarea></label>
                  <label>الاحتمال بعد الإجراءات<select class="input" id="fiRiskRL" [(ngModel)]="e.details.residualLikelihood"><option [ngValue]="null">—</option>@for (n of scale; track n) { <option [ngValue]="n">{{ n }}</option> }</select></label>
                  <label>الأثر بعد الإجراءات<select class="input" id="fiRiskRI" [(ngModel)]="e.details.residualImpact"><option [ngValue]="null">—</option>@for (n of scale; track n) { <option [ngValue]="n">{{ n }}</option> }</select></label>
                  @if (e.details.residualLikelihood && e.details.residualImpact) { <div style="grid-column:1/-1;font-weight:700;" id="fiRiskResidual">الدرجة بعد الإجراءات: {{ e.details.residualLikelihood * e.details.residualImpact }} — <span class="badge {{ levelBadge(levelOf(e.details.residualLikelihood * e.details.residualImpact)) }}">{{ levelLabel(levelOf(e.details.residualLikelihood * e.details.residualImpact)) }}</span></div> }
                </div>
              }
              @case ('inspection') {
                <div class="section-title" style="margin-top:12px;display:flex;justify-content:space-between;align-items:center;">قايمة الفحص <button type="button" class="btn btn-outline btn-sm" id="fiAddCheck" (click)="e.details.checklist.push({ item: '', result: '', note: '' })">+ بند</button></div>
                <label style="display:block;margin-bottom:8px;">المنطقة<input class="input" id="fiInsArea" [(ngModel)]="e.details.area"></label>
                <div class="table-wrap"><table class="data-table" id="fiChecklist"><thead><tr><th>البند</th><th style="width:140px;">النتيجة</th><th>ملاحظة (إلزامية لـ «مش مطابق»)</th><th></th></tr></thead><tbody>
                  @for (c of e.details.checklist; track $index) {
                    <tr class="fi-check"><td><input class="input fi-check-item" [(ngModel)]="c.item"></td>
                      <td><select class="input fi-check-result" [(ngModel)]="c.result"><option value="">—</option>@for (r of o.checkResults; track r.code) { <option [value]="r.code">{{ r.label }}</option> }</select></td>
                      <td><input class="input fi-check-note" [(ngModel)]="c.note"></td>
                      <td><button type="button" class="icon-btn icon-del" title="حذف البند" (click)="e.details.checklist.splice($index, 1)">🗑️</button></td></tr>
                  }
                </tbody></table></div>
                <p class="muted" style="font-size:12px;margin:6px 0 0;">كل بند «مش مطابق» بيفتح «ملاحظة ميدانية» للمتابعة، والتفتيش مايتقفلش غير لما المتابعات تتقفل.</p>
              }
              @case ('car') {
                <div class="section-title" style="margin-top:12px;">الإجراء <span style="font-weight:600;font-size:12px;color:var(--ink-soft);">(لازم مسؤول وموعد)</span></div>
                <div class="form-grid form-grid-2" id="fiCar">
                  <label style="grid-column:1/-1;">المصدر *<select class="input" id="fiCarSource" [ngModel]="e.sourceId" [disabled]="!!e.id" (ngModelChange)="pickSource($event)"><option value="">— اختر —</option>
                    @for (s of carSources(); track s.id) { <option [value]="s.id">{{ s.number }} — {{ s.kindLabel }} — {{ s.title }}</option> }
                    @if (e.id && e.sourceNumber) { <option [value]="e.sourceId">{{ e.sourceNumber }}</option> }</select></label>
                  <label>نوع الإجراء *<select class="input" id="fiCarType" [(ngModel)]="e.details.actionType"><option value="">— اختر —</option>@for (t of o.carTypes; track t.code) { <option [value]="t.code">{{ t.label }}</option> }</select></label>
                  <label>السبب الجذري<input class="input" id="fiCarRoot" [(ngModel)]="e.details.rootCause"></label>
                  <label style="grid-column:1/-1;">الإجراء المطلوب *<textarea class="input" id="fiCarAction" rows="3" [(ngModel)]="e.details.action"></textarea></label>
                </div>
                <p class="muted" style="font-size:12px;margin:6px 0 0;">بعد التنفيذ والإجراء «مستني تحقق» بيتسجّل التحقق من الفعالية، ومايتقفلش غير لو «فعّال».</p>
              }
              @case ('ir') {
                <div class="section-title" style="margin-top:12px;">طلب الفحص</div>
                <div class="form-grid form-grid-2" id="fiIr">
                  <label>البند المطلوب فحصه *<input class="input" id="fiIrElement" [(ngModel)]="e.details.element"></label>
                  <label>الموقع<input class="input" id="fiIrLocation" [(ngModel)]="e.details.location"></label>
                  <label>النتيجة<select class="input" id="fiIrResult" [(ngModel)]="e.details.result"><option value="">— لسه —</option>@for (r of o.irResults; track r.code) { <option [value]="r.code">{{ r.label }}</option> }</select></label>
                  <label>ملاحظات الفحص<input class="input" id="fiIrNote" [(ngModel)]="e.details.resultNote"></label>
                </div>
                <p class="muted" style="font-size:12px;margin:6px 0 0;">«مرفوض» بيفتح «عدم مطابقة» مربوطة بالطلب، والطلب مايتقفلش غير لما تتقفل.</p>
              }
              @case ('handover') {
                <div class="section-title" style="margin-top:12px;">محضر الاستلام</div>
                <div class="form-grid form-grid-2" id="fiHo">
                  <label>نوع الاستلام *<select class="input" id="fiHoType" [(ngModel)]="e.details.handoverType"><option value="">— اختر —</option>@for (t of o.handoverTypes; track t.code) { <option [value]="t.code">{{ t.label }}</option> }</select></label>
                  <label>النتيجة<select class="input" id="fiHoResult" [(ngModel)]="e.details.result"><option value="">— لسه —</option>@for (r of o.handoverResults; track r.code) { <option [value]="r.code">{{ r.label }}</option> }</select></label>
                  <label style="grid-column:1/-1;">الحاضرين<input class="input" id="fiHoAttendees" [(ngModel)]="e.details.attendees"></label>
                </div>
                <div class="section-title" style="margin-top:12px;display:flex;justify-content:space-between;align-items:center;">الملاحظات <button type="button" class="btn btn-outline btn-sm" id="fiAddRemark" (click)="e.details.remarks.push({ text: '', severity: 'minor' })">+ ملاحظة</button></div>
                <div class="table-wrap"><table class="data-table" id="fiRemarks"><thead><tr><th>الملاحظة</th><th style="width:130px;">الأهمية</th><th></th></tr></thead><tbody>
                  @for (m of e.details.remarks; track $index) {
                    <tr class="fi-remark"><td><input class="input fi-remark-text" [(ngModel)]="m.text" [disabled]="!!m.linkedItemId"></td>
                      <td><select class="input fi-remark-sev" [(ngModel)]="m.severity">@for (r of o.remarkSeverities; track r.code) { <option [value]="r.code">{{ r.label }}</option> }</select></td>
                      <td>@if (!m.linkedItemId) { <button type="button" class="icon-btn icon-del" title="حذف الملاحظة" (click)="e.details.remarks.splice($index, 1)">🗑️</button> }</td></tr>
                  } @empty { <tr><td colspan="3" style="text-align:center;color:var(--ink-soft);">مفيش ملاحظات</td></tr> }
                </tbody></table></div>
                <p class="muted" style="font-size:12px;margin:6px 0 0;">كل ملاحظة بتتفتح بند متابعة بيتقفل بدليل، والمحضر مايتقفلش غير لما ملاحظاته تتقفل. وخطوة التسليم في مسار المشروع بتحذّر لو فيه ملاحظة مهمة مفتوحة.</p>
              }
              @case ('ncr') {
                <div class="section-title" style="margin-top:12px;">عدم المطابقة</div>
                <div class="form-grid form-grid-2" id="fiNcr">
                  <label style="grid-column:1/-1;">المواصفة<input class="input" id="fiNcrSpec" [(ngModel)]="e.details.spec"></label>
                  <label>القرار<select class="input" id="fiNcrDisposition" [(ngModel)]="e.details.disposition"><option value="">— لسه —</option>@for (r of o.ncrDispositions; track r.code) { <option [value]="r.code">{{ r.label }}</option> }</select></label>
                  <label>التكلفة التقريبية<input class="input" id="fiNcrCost" type="number" min="0" [(ngModel)]="e.details.estimatedCost"></label>
                </div>
              }
            }
            @if (error()) { <div class="err" role="alert" id="fiModalError">{{ error() }}</div> }
          </div>
          <div class="modal-footer"><button type="button" class="btn btn-outline" (click)="modal.set(false)">إلغاء</button><button type="button" class="btn btn-primary" id="btnSaveItem" [disabled]="saving()" (click)="save()">{{ e.id ? 'حفظ التعديل' : 'حفظ' }}</button></div>
        </div>
      </div>
    }
    @if (detail(); as x) {
      <div class="modal-overlay" id="appModal" (click)="backdrop($event, 'detail')">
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
            @switch (x.kind) {
              @case ('incident') {
                <div class="section-title" style="margin-top:12px;">بيانات الحادث</div>
                <div class="form-grid form-grid-2" id="fiIncInfo" style="font-size:13.5px;">
                  <div><b>النوع:</b> {{ listLabel(opts()?.incidentTypes, x.details.incidentType) }}</div><div><b>المصابين:</b> {{ x.details.injured }}</div>
                  <div><b>المكان:</b> {{ x.details.location || '—' }}</div><div><b>الإجراء الفوري:</b> {{ x.details.immediateAction || '—' }}</div>
                  <div style="grid-column:1/-1;"><b>السبب المباشر:</b> {{ x.details.investigation?.directCause || '—' }}</div>
                  <div style="grid-column:1/-1;"><b>السبب الجذري:</b> {{ x.details.investigation?.rootCause || '—' }}</div>
                </div>
              }
              @case ('risk') {
                <div class="section-title" style="margin-top:12px;">تقييم الخطر</div>
                <div class="form-grid form-grid-2" id="fiRiskInfo" style="font-size:13.5px;">
                  <div><b>النشاط:</b> {{ x.details.activity }}</div><div><b>الخطر:</b> {{ x.details.hazard }}</div>
                  <div><b>الدرجة:</b> {{ x.details.likelihood }} × {{ x.details.impact }} = {{ x.details.score }} <span class="badge {{ levelBadge(x.details.level) }}">{{ levelLabel(x.details.level) }}</span></div>
                  <div><b>بعد الإجراءات:</b> @if (x.details.residualScore) { {{ x.details.residualScore }} <span class="badge {{ levelBadge(x.details.residualLevel) }}">{{ levelLabel(x.details.residualLevel) }}</span> } @else { — }</div>
                  <div style="grid-column:1/-1;"><b>الإجراءات:</b> {{ x.details.controls || '—' }}</div>
                </div>
              }
              @case ('inspection') {
                <div class="section-title" style="margin-top:12px;">قايمة الفحص — {{ x.details.ok }} مطابق · {{ x.details.nok }} مش مطابق</div>
                <div class="table-wrap"><table class="data-table" id="fiChecklistView"><thead><tr><th>البند</th><th>النتيجة</th><th>ملاحظة</th></tr></thead><tbody>
                  @for (c of x.details.checklist; track $index) { <tr><td>{{ c.item }}</td><td>{{ listLabel(opts()?.checkResults, c.result) }}</td><td>{{ c.note }}</td></tr> }
                </tbody></table></div>
              }
            }
            @if (x.kind === 'ir') {
              <div class="section-title" style="margin-top:12px;">طلب الفحص</div>
              <div class="form-grid form-grid-2" id="fiIrInfo" style="font-size:13.5px;">
                <div><b>البند:</b> {{ x.details.element }}</div><div><b>الموقع:</b> {{ x.details.location || '—' }}</div>
                <div><b>النتيجة:</b> @if (x.details.result) { <span class="badge {{ x.details.result === 'rejected' ? 'badge-err' : x.details.result === 'accepted' ? 'badge-ok' : 'badge-warn' }}">{{ listLabel(opts()?.irResults, x.details.result) }}</span> } @else { لسه }</div>
                <div><b>الملاحظات:</b> {{ x.details.resultNote || '—' }}</div>
              </div>
            }
            @if (x.kind === 'handover') {
              <div class="section-title" style="margin-top:12px;">محضر الاستلام</div>
              <div class="form-grid form-grid-2" id="fiHoInfo" style="font-size:13.5px;">
                <div><b>النوع:</b> {{ listLabel(opts()?.handoverTypes, x.details.handoverType) }}</div>
                <div><b>النتيجة:</b> @if (x.details.result) { <span class="badge {{ x.details.result === 'rejected' ? 'badge-err' : x.details.result === 'accepted' ? 'badge-ok' : 'badge-warn' }}">{{ listLabel(opts()?.handoverResults, x.details.result) }}</span> } @else { لسه }</div>
                <div style="grid-column:1/-1;"><b>الحاضرين:</b> {{ x.details.attendees || '—' }}</div>
                <div style="grid-column:1/-1;"><b>الملاحظات:</b> {{ x.details.remarks?.length || 0 }} ({{ x.details.major || 0 }} مهمة)</div>
              </div>
            }
            @if (x.kind === 'ncr') {
              <div class="section-title" style="margin-top:12px;">عدم المطابقة</div>
              <div class="form-grid form-grid-2" id="fiNcrInfo" style="font-size:13.5px;">
                @if (x.sourceId) { <div style="grid-column:1/-1;"><b>من:</b> <a href="#" id="fiNcrSourceLink" (click)="$event.preventDefault(); openDetail(x.sourceId)">{{ x.sourceNumber }}</a> ({{ x.sourceKindLabel }})</div> }
                <div style="grid-column:1/-1;"><b>المواصفة:</b> {{ x.details.spec || '—' }}</div>
                <div><b>القرار:</b> {{ x.details.disposition ? listLabel(opts()?.ncrDispositions, x.details.disposition) : 'لسه' }}</div>
                <div><b>التكلفة التقريبية:</b> {{ x.details.estimatedCost != null ? x.details.estimatedCost : '—' }}</div>
              </div>
            }
            @if (x.kind === 'car') {
              <div class="section-title" style="margin-top:12px;">الإجراء</div>
              <div class="form-grid form-grid-2" id="fiCarInfo" style="font-size:13.5px;">
                <div><b>المصدر:</b> @if (x.sourceId) { <a href="#" id="fiCarSourceLink" (click)="$event.preventDefault(); openDetail(x.sourceId)">{{ x.sourceNumber }}</a> ({{ x.sourceKindLabel }}) } @else { — }</div>
                <div><b>النوع:</b> {{ listLabel(opts()?.carTypes, x.details.actionType) }}</div>
                <div style="grid-column:1/-1;"><b>السبب الجذري:</b> {{ x.details.rootCause || '—' }}</div>
                <div style="grid-column:1/-1;white-space:pre-wrap;"><b>الإجراء:</b> {{ x.details.action }}</div>
                <div style="grid-column:1/-1;" id="fiCarVerification"><b>التحقق من الفعالية:</b> @if (x.details.verification?.result) { <span class="badge {{ x.details.verification.result === 'effective' ? 'badge-ok' : 'badge-err' }}">{{ listLabel(opts()?.effectiveness, x.details.verification.result) }}</span> — {{ x.details.verification.note }} ({{ x.details.verification.byName }}) } @else { لسه }</div>
              </div>
              @if (canEdit && x.status === 'pending_verification') {
                <div class="form-grid form-grid-2" id="fiVerify" style="margin-top:8px;">
                  <label>النتيجة<select class="input" id="fiVerifyResult" [(ngModel)]="verifyResult">@for (r of opts()?.effectiveness || []; track r.code) { <option [value]="r.code">{{ r.label }}</option> }</select></label>
                  <label>إزاي اتأكدت *<input class="input" id="fiVerifyNote" [(ngModel)]="verifyNote"></label>
                  <div><button type="button" class="btn btn-outline btn-sm" id="btnVerify" [disabled]="saving()" (click)="verify(x)">سجّل التحقق</button></div>
                </div>
              }
            }
            @if (canAdd && x.kind !== 'car' && x.status !== 'closed' && carSourceKinds.includes(x.kind)) {
              <div class="btn-row" style="margin-top:10px;"><button type="button" class="btn btn-outline btn-sm" id="btnNewCar" (click)="newCarFrom(x)">+ إجراء تصحيحي / وقائي</button></div>
            }
            @if (x.children?.length) {
              <div class="section-title" style="margin-top:12px;">البنود المرتبطة</div>
              <ul id="fiChildren" style="margin:0;padding-inline-start:18px;">@for (c of x.children; track c.id) { <li [attr.data-id]="c.id"><a href="#" (click)="$event.preventDefault(); openDetail(c.id)">{{ c.number }}</a> — {{ c.kindLabel }} — {{ c.title }} — <b>{{ c.statusLabel }}</b></li> }</ul>
            }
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
  readonly workerOpts = computed<MbOption[]>(() => (this.opts()?.['workers'] ?? []).map((w: P) => ({ value: w['id'], label: (w['code'] ? w['code'] + ' — ' : '') + w['name'] })));
  readonly error = signal('');
  readonly page = signal(1);
  readonly modal = signal(false);
  readonly detail = signal<P | null>(null);
  readonly saving = signal(false);
  readonly view = signal<'list' | 'report'>('list');
  readonly report = signal<P | null>(null);
  rf: P = { projectId: '', from: '', to: '' };
  toggleReport() { if (this.view() === 'report') { this.view.set('list'); void this.load(); } else { this.view.set('report'); void this.loadReport(); } }
  private reportSeq = 0;
  async loadReport() {
    const my = ++this.reportSeq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    let params = new HttpParams(); for (const [k, v] of Object.entries(this.rf)) if (v) params = params.set(k, String(v));
    try { const d = await firstValueFrom(this.http.get<P>('/api/v1/field-items/report', { params })); if (my === this.reportSeq) this.report.set(d); } catch (err) { if (my === this.reportSeq) this.error.set(errorMessage(err, 'تعذر تحميل التقرير')); }
  }
  print() { window.print(); }
  readonly rows = computed<P[]>(() => this.data()?.rows || []);
  readonly pages = computed(() => Math.max(1, Math.ceil(this.rows().length / PAGE_SIZE)));
  readonly curPage = computed(() => Math.min(this.page(), this.pages()));
  readonly pageRows = computed(() => this.rows().slice((this.curPage() - 1) * PAGE_SIZE, this.curPage() * PAGE_SIZE));
  f: P = { ...EMPTY };
  e: P = {};
  note = '';
  private qTimer?: ReturnType<typeof setTimeout>;
  fmtDate = fmtDate; fmtTime = fmtTime; min = Math.min;
  readonly scale = [1, 2, 3, 4, 5];
  readonly carSourceKinds = ['obs', 'incident', 'risk', 'inspection', 'ncr'];
  verifyResult = 'effective';
  verifyNote = '';
  /** المصادر المفتوحة (في المشروع المختار لو فيه) */
  carSources() { const all: P[] = this.opts()?.carSources || []; return this.e.projectId ? all.filter((s) => s.projectId === this.e.projectId) : all; }
  pickSource(id: string) {
    const s = (this.opts()?.carSources || []).find((x: P) => x.id === id);
    this.e.sourceId = id; this.e.sourceKind = s?.kind || '';
    if (s) { this.e.projectId = s.projectId; if (!this.e.details.rootCause) this.e.details.rootCause = s.rootCause || ''; }
  }
  /** مصفوفة 5×5 (د-4) — نفس قاعدة السيرفر للعرض بس */
  levelOf = (n: number) => (n >= 17 ? 'critical' : n >= 10 ? 'high' : n >= 5 ? 'medium' : 'low');
  levelLabel = (l: string) => ({ low: 'منخفض', medium: 'متوسط', high: 'عالي', critical: 'حرج' } as Record<string, string>)[l] || '—';
  levelBadge = (l: string) => (l === 'critical' || l === 'high' ? 'badge-err' : l === 'medium' ? 'badge-warn' : 'badge-ok');
  listLabel = (list: P[] | undefined, code: string) => (list || []).find((x) => x.code === code)?.label || code || '—';
  blankDetails(kind: string): P {
    if (kind === 'incident') return { incidentType: '', injured: 0, injuredWorkers: [], equipmentId: '', location: '', immediateAction: '', investigation: { directCause: '', rootCause: '', lessons: '' } };
    if (kind === 'risk') return { activity: '', hazard: '', likelihood: 3, impact: 3, controls: '', residualLikelihood: null, residualImpact: null };
    if (kind === 'car') return { actionType: 'corrective', rootCause: '', action: '' };
    if (kind === 'ir') return { element: '', location: '', result: '', resultNote: '' };
    if (kind === 'ncr') return { spec: '', disposition: '', estimatedCost: null };
    if (kind === 'handover') return { handoverType: '', attendees: '', result: '', remarks: [] };
    if (kind === 'inspection') return { area: '', checklist: (this.opts()?.defaultChecklist || []).map((item: string) => ({ item, result: '', note: '' })) };
    return {};
  }
  private withDefaults(kind: string, d: P): P { const b = this.blankDetails(kind); return kind === 'incident' ? { ...b, ...d, investigation: { ...b.investigation, ...(d?.investigation || {}) } } : { ...b, ...(d || {}) }; }
  actionLabel(h: P) {
    const st = (c: string) => (this.opts()?.statuses || []).find((s: P) => s.code === c)?.label || c;
    return h.action === 'created' ? 'اتسجّل' : h.action === 'updated' ? `اتعدّل (${Object.keys(h.changes || {}).length} خانة)` : h.action === 'closed' ? 'اتقفل' : h.action === 'reopened' ? 'اتفتح تاني' : h.action === 'verified' ? 'التحقق من الفعالية' : `${st(h.from_status)} ← ${st(h.to_status)}`;
  }

  /** إغلاق بالضغط على الخلفية بس. مابيرجّعش قيمة: Angular بيلغي الحدث (preventDefault) لو المعالج رجّع false — وده كان بيمنع الـ checkbox */
  backdrop(ev: Event, which: 'modal' | 'detail') { if (ev.target === ev.currentTarget) { if (which === 'modal') this.modal.set(false); else this.detail.set(null); } }
  private readonly qroute = inject(ActivatedRoute);
  ngOnInit() {
    void this.loadOpts(); void this.load();
    const q = this.qroute.snapshot.queryParamMap; // 11.2: تقرير البنود من لوحة الإدارة بنفس الفترة والمشروع
    if (q.get('open')) void this.openDetail(q.get('open')!); // 11.7: التنبيه بيفتح البند نفسه
    if (q.get('view') === 'report') { this.rf = { projectId: q.get('projectId') || '', from: q.get('from') || '', to: q.get('to') || '' }; this.view.set('report'); void this.loadReport(); }
  }
  private async loadOpts() { try { this.opts.set(await firstValueFrom(this.http.get<P>('/api/v1/field-items/form-options'))); } catch (err) { this.error.set(errorMessage(err, 'تعذر التحميل')); } }
  reload(debounce = false) {
    clearTimeout(this.qTimer);
    if (debounce) { this.qTimer = setTimeout(() => { this.page.set(1); void this.load(); }, 250); return; }
    this.page.set(1); void this.load();
  }
  private seq = 0;
  async load() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    let params = new HttpParams(); for (const [k, v] of Object.entries(this.f)) if (v) params = params.set(k, String(v));
    try { const d = await firstValueFrom(this.http.get<P>('/api/v1/field-items', { params })); if (my === this.seq) this.data.set(d); } catch (err) { if (my === this.seq) this.error.set(errorMessage(err, 'تعذر التحميل')); }
  }
  async openEditById(id: string) { try { await this.openEdit(await firstValueFrom(this.http.get<P>(`/api/v1/field-items/${encodeURIComponent(id)}`))); } catch (err) { this.error.set(errorMessage(err, 'تعذر الفتح')); } }
  async openEdit(x: P | null) {
    this.error.set('');
    if (!this.opts()) await this.loadOpts();
    const o = this.opts();
    this.e = x ? { id: x.id, number: x.number, rev: x.rev, kind: x.kind, projectId: x.projectId, date: x.date, title: x.title, description: x.description, ownerId: x.ownerId || '', dueDate: x.dueDate || '', priority: x.priority, details: this.withDefaults(x.kind, x.details), sourceKind: x.sourceKind || '', sourceId: x.sourceId || '', sourceNumber: x.sourceNumber || '' }
      : { id: '', kind: (o.kinds.find((k: P) => k.enabled) || o.kinds[0]).code, projectId: this.f.projectId || (o.projects.length === 1 ? o.projects[0].id : ''), date: o.today, title: '', description: '', ownerId: '', dueDate: '', priority: 'medium', details: {} as P, sourceKind: '', sourceId: '' };
    if (!x) this.e.details = this.blankDetails(this.e.kind);
    this.modal.set(true);
  }
  async save() {
    const e = this.e;
    if (!e.projectId) { this.toast.show('اختار المشروع'); return; }
    if (!String(e.title || '').trim()) { this.toast.show('اكتب العنوان'); return; }
    const body: P = { kind: e.kind, projectId: e.projectId, date: e.date, title: e.title, description: e.description, ownerId: e.ownerId || undefined, dueDate: e.dueDate || '', priority: e.priority, details: e.details || {}, ...(e.kind === 'car' && !e.id ? { sourceKind: e.sourceKind || undefined, sourceId: e.sourceId || undefined } : {}) };
    this.saving.set(true); this.error.set('');
    try {
      const r: P = e.id ? await firstValueFrom(this.http.patch(`/api/v1/field-items/${encodeURIComponent(e.id)}`, { ...body, rev: e.rev }))
        : await firstValueFrom(this.http.post('/api/v1/field-items', body, { headers: new HttpHeaders({ 'Idempotency-Key': `fi-${crypto.randomUUID()}` }) }));
      this.modal.set(false); this.toast.show(e.id ? 'تم التعديل' : `اتسجّل ${r.number}`); await this.load();
    } catch (err) { const m = errorMessage(err, 'تعذّر الحفظ'); this.toast.show(m); this.error.set(m); } finally { this.saving.set(false); }
  }
  /** إجراء تصحيحي من البند المفتوح (المصدر والمشروع والسبب الجذري جاهزين) */
  async newCarFrom(x: P) {
    await this.loadOpts(); // المصادر المفتوحة محدّثة
    this.detail.set(null);
    await this.openEdit(null);
    this.e.kind = 'car'; this.e.details = this.blankDetails('car'); this.e.priority = x.priority;
    this.e.title = `إجراء على ${x.number}`;
    this.pickSource(x.id);
  }
  async verify(x: P) {
    if (!this.verifyNote.trim()) { this.toast.show('اكتب إزاي اتأكدت من الفعالية'); return; }
    this.saving.set(true); this.error.set('');
    try {
      this.detail.set(await firstValueFrom(this.http.post<P>(`/api/v1/field-items/${encodeURIComponent(x.id)}/verify`, { result: this.verifyResult, rev: x.rev, note: this.verifyNote })));
      this.verifyNote = ''; this.toast.show('اتسجّل التحقق'); await this.load();
    } catch (err) { const m = errorMessage(err, 'تعذّر التسجيل'); this.toast.show(m); this.error.set(m); } finally { this.saving.set(false); }
  }
  async openDetail(id: string) {
    this.error.set(''); this.note = ''; this.verifyNote = ''; this.verifyResult = 'effective';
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
