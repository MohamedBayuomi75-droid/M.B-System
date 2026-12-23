import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { fmtDate } from '../core/legacy-format';

import { buildRows, exportReport } from '../core/report-export';
import { errorMessage, SessionService } from '../core/session.service';
import { LegacyToast } from './legacy-toast';
import { money } from './supplier-extras.shared';
import { AttachmentsPanelComponent } from './attachments-panel.component';
import { SpendPage } from './spend.page';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;
const TAB_OF: Record<string, string> = { employee: 'employees', supervisor: 'supervisors', worker: 'workers', driver: 'drivers', equipment: 'equipment' };

/**
 * المصاريف (expenses) — 13م.4ج، DEC-0156 م-2، بنفس شكل pages-ops.js بمستوياته التلاتة: لوحات الفئات الخمسة (ومعاها «التكاليف الشاملة»)،
 * ولوحات أقسام الفئة (إضافة/تعديل/حذف قسم)، والجدول بالفلاتر والإجمالي. نافذة المصروف بالبنود (والمعدات بنافذة المعدة: قسم المعدة)،
 * و«إدارة البنود»، و«تفاصيل المصروف»، والحذف، وExcel. البيانات من `/api/v1/expenses` (نفس السجلات).
 */
@Component({
  selector: 'app-expenses',
  imports: [FormsModule, AttachmentsPanelComponent, SpendPage],
  styles: [`
    .gx-summary { margin-bottom: 14px; } .gx-summary > summary { cursor: pointer; font-weight: 700; margin-bottom: 8px; }
    .gx-q { margin: 0 0 8px; font-weight: 700; }
    .gx-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 10px; margin-bottom: 16px; }
    .gx-card { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; padding: 14px; text-align: start; cursor: pointer; background: #fffdf8; border: 1px solid #d8cdb4; border-radius: 12px; font: inherit; color: #2b2620; }
    .gx-card:hover, .gx-card:focus-visible { border-color: #b0512f; background: #f9f4e8; }
    .gx-card small { color: var(--ink-soft); }
    .gx-ic { font-size: 22px; }
    .gx-chips { display: flex; flex-wrap: wrap; gap: 8px; }
    .gx-more { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; padding-top: 12px; border-top: 1px dashed #d8cdb4; }
    .gx-step { display: flex; align-items: center; gap: 8px; margin: 16px 0 8px; font-weight: 800; }
    .gx-step > span { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; border-radius: 50%; background: #b0512f; color: #fff; font-size: 12px; }
    .gx-amount { font-size: 22px; font-weight: 800; max-width: 260px; }
    .gx-head { display: grid; grid-template-columns: 2fr 80px 80px 110px 90px 36px; gap: 6px; font-size: 12px; color: var(--ink-soft); margin-bottom: 4px; }
    .gx-extra { margin-top: 16px; border-top: 1px dashed #d8cdb4; padding-top: 10px; }
    .gx-extra summary { cursor: pointer; font-weight: 700; }
  `],
  template: `
    <div class="page" id="expensesPage">
      @if (error()) { <div class="alert alert-danger" id="expError">{{ error() }}</div> }
      @if (d(); as d) {
          <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
            <div><h2 class="page-title" style="margin:0;">مركز المصروفات</h2><p class="page-sub" style="margin:4px 0 0;">كل المصروفات في جدول واحد — فلتر بالفئة والمشروع والفترة، وشوف المرحَّل في الدفتر والمرفقات</p></div>
            <div class="btn-row page-header-actions">
              <button type="button" class="btn btn-outline btn-sm" id="expExport" (click)="exportXlsx()">تصدير Excel</button>
              <button type="button" class="btn btn-primary" id="btnAddGx" [disabled]="!d.can.add" (click)="gxPick.set(true)">+ إضافة مصروف جديد</button>
            </div>
          </div>
          @if (canSummary) {
            <details class="gx-summary" id="expSummary" (toggle)="summaryOpen.set($any($event.target).open)">
              <summary>ملخص المصروفات حسب الفرع: المستحق والمدفوع ولسه عليك</summary>
              @if (summaryOpen()) { <app-spend [embedded]="true" /> }
            </details>
          }
          @if (cx(); as c) {
            <div class="stats-row" id="exStats">
              <div class="stat-card debt"><div class="num" id="exTotal2">{{ money(c.total) }}</div><div class="lbl">الإجمالي (بالفلاتر)</div></div>
              <div class="stat-card"><div class="num" id="exCount2">{{ c.count }}</div><div class="lbl">عدد السجلات</div></div>
              <div class="stat-card"><div class="num" id="exUnposted">{{ c.unposted }}</div><div class="lbl">لسه مش مرحَّلة في الدفتر</div></div>
              <div class="stat-card"><div class="num" id="exNoFiles">{{ c.noFiles }}</div><div class="lbl">من غير مرفق</div></div>
              @if (c.threshold !== '0') { <div class="stat-card debt"><div class="num" id="exMissing">{{ c.missing }}</div><div class="lbl">ناقص مرفق إجباري (من {{ money(c.threshold) }})</div></div> }
            </div>
            <div class="filters-bar filters-bar-inline" id="exKindChips" style="margin-bottom:8px;">
              <button type="button" class="btn btn-sm" [class.btn-primary]="!ckind" [class.btn-outline]="!!ckind" data-ck="" (click)="pickKind('')">الكل</button>
              @for (k of c.byKind; track k.kind) {
                <button type="button" class="btn btn-sm" [class.btn-primary]="ckind === k.kind" [class.btn-outline]="ckind !== k.kind" [attr.data-ck]="k.kind" (click)="pickKind(k.kind)">{{ k.icon }} {{ k.label }} · {{ k.count }} · {{ money(k.total) }}</button>
              }
            </div>
            <div class="filters-bar filters-bar-inline" style="margin-bottom:12px;">
              <input type="search" id="exQ" class="input" placeholder="بحث بالاسم أو البند أو البيان..." [(ngModel)]="cq" (keydown.enter)="applyCenter()" />
              <input type="search" id="exSecF" class="input" placeholder="القسم" [(ngModel)]="csection" (keydown.enter)="applyCenter()" />
              <input type="search" id="exProjF" class="input" placeholder="المشروع (اسم كامل)" [(ngModel)]="cproj" (keydown.enter)="applyCenter()" />
              <label style="font-size:13px;">من <input type="date" id="exFromC" class="input" [(ngModel)]="cfrom" /></label>
              <label style="font-size:13px;">إلى <input type="date" id="exToC" class="input" [(ngModel)]="cto" /></label>
              <select class="input" id="exPosted" style="width:auto;" [(ngModel)]="cposted"><option value="">الترحيل: الكل</option><option value="yes">مرحَّل</option><option value="no">غير مرحَّل</option></select>
              <select class="input" id="exAttached" style="width:auto;" [(ngModel)]="cattached"><option value="">المرفقات: الكل</option><option value="yes">ليه مرفق</option><option value="no">من غير مرفق</option></select>
              <select class="input" id="exMissingF" style="width:auto;" [(ngModel)]="cmissing"><option value="">الإجباري: الكل</option><option value="yes">ناقص مرفق إجباري</option></select>
              <button type="button" class="btn btn-outline btn-sm" id="exApplyC" (click)="applyCenter()">تطبيق</button>
            </div>
            <div class="table-wrap"><table class="data-table" id="exCenterTable">
              <thead><tr><th>التاريخ</th><th>الفئة</th><th>الاسم</th><th>البند</th><th>المبلغ</th><th>المشروع</th><th>الدفتر</th><th>مرفقات</th><th></th></tr></thead>
              <tbody>
                @for (e of c.rows; track e.id) {
                  <tr [attr.data-exp]="e.id">
                    <td>{{ fmtDate(e.date) }}</td><td>{{ e.kindLabel }}</td><td><strong>{{ e.name }}</strong></td><td>{{ e.type }}</td><td><strong>{{ money(e.amount) }}</strong></td><td>{{ e.project || '—' }}</td>
                    <td>@if (e.journal) { <span class="badge badge-ok exp-posted">مرحَّل {{ e.journal }}</span> } @else { <span class="badge exp-unposted">غير مرحَّل</span> }</td>
                    <td>@if (e.attachments) { 📎 {{ e.attachments }} } @else { <span style="color:var(--ink-soft);">—</span> } @if (e.missingAttachment) { <span class="badge exp-missing" title="المبلغ فوق الحد — لازم إيصال أو فاتورة">⚠ ناقص مرفق</span> }</td>
                    <td><div class="row-actions">
                      <button type="button" class="icon-btn btn-view-exp" [attr.data-id]="e.id" title="عرض والمرفقات" (click)="view(e.id)">👁️</button>
                      <button type="button" class="icon-btn btn-edit-exp" [attr.data-id]="e.id" title="تعديل" [disabled]="!d.can.edit || !!e.journal" (click)="openForm(e.id)">✏️</button>
                      <button type="button" class="icon-btn icon-del btn-del-exp" [attr.data-id]="e.id" title="حذف" [disabled]="!d.can.delete || !!e.journal" (click)="cancelExp(e)">🗑️</button>
                    </div></td>
                  </tr>
                } @empty { <tr><td colspan="9" style="text-align:center;color:var(--ink-soft);">لا مصروفات بالفلاتر دي</td></tr> }
              </tbody>
            </table></div>
            @if (c.count > c.limit) {
              <div class="btn-row" style="margin-top:10px;justify-content:center;">
                <button type="button" class="btn btn-outline btn-sm" id="exPrev" [disabled]="c.offset === 0" (click)="cpage(-1)">السابق</button>
                <span style="align-self:center;font-size:13px;">{{ c.offset + 1 }} – {{ min(c.offset + c.limit, c.count) }} من {{ c.count }}</span>
                <button type="button" class="btn btn-outline btn-sm" id="exNext" [disabled]="c.offset + c.limit >= c.count" (click)="cpage(1)">التالي</button>
              </div>
            }
          } @else { <p>جاري التحميل…</p> }
          @if (gx(); as g) {
            <div class="section-title" id="gxTitle" style="margin-top:22px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
              <span>مصروفات ببند من دليل الحسابات (بتمر على اعتماد)</span>
              <span style="display:flex;gap:8px;align-items:center;">
                @if (gxo(); as go) { <span id="gxLimitInfo" style="font-size:12px;color:var(--ink-soft);">حد المدير المالي: {{ go.approvalLimit === '0.000000' ? 'مفيش' : money(go.approvalLimit) }}</span>@if (go.canSetLimit) { <button type="button" class="btn btn-outline btn-sm" id="btnGxLimit" (click)="gxSetLimit()">⚙ حد الاعتماد</button> } }
                <span class="badge" id="gxPending">بانتظار الاعتماد: {{ g.cards.pending }}</span><span class="badge" id="gxDrafts">مسودات: {{ g.cards.drafts }}</span><span class="badge badge-ok" id="gxApproved">معتمد: {{ g.cards.approved }} ({{ money(g.cards.approvedSum) }})</span>
                <label style="font-size:12px;display:flex;gap:4px;align-items:center;"><input type="checkbox" id="gxAttn" [(ngModel)]="gxAttn" (ngModelChange)="gxLoad()" /> يحتاج انتباه</label>
                <input class="input" type="date" id="gxFrom" style="width:auto;" [(ngModel)]="gxFrom" (ngModelChange)="gxLoad()" title="من" /><input class="input" type="date" id="gxTo" style="width:auto;" [(ngModel)]="gxTo" (ngModelChange)="gxLoad()" title="إلى" />
                <button type="button" class="btn btn-outline btn-sm" id="btnGxBudgets" (click)="gxPanel('budgets')">الميزانيات</button><button type="button" class="btn btn-outline btn-sm" id="btnGxRecurring" (click)="gxPanel('recurring')">المتكررة</button><button type="button" class="btn btn-outline btn-sm" id="btnGxBatch" (click)="gxBatchOpen()">إدخال بالدفعة</button>
                <button type="button" class="btn btn-outline btn-sm" id="btnGxTree" (click)="gxToggleTree()">{{ gxTreeOn() ? 'إخفاء الشجرة' : '🌳 شجرة المصروفات' }}</button>
                <select class="input" id="gxStatusF" style="width:auto;" [(ngModel)]="gxStatus" (ngModelChange)="gxLoad()"><option value="">كل الحالات</option><option value="مسودة">مسودة</option><option value="بانتظار الاعتماد">بانتظار الاعتماد</option><option value="معتمد">معتمد</option><option value="مرفوض">مرفوض</option><option value="ملغي">ملغي</option></select>
              </span>
            </div>
            @if (gxExtra() === 'budgets') {
              <div id="gxBudgetsPanel" style="margin-bottom:14px;">
                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px;"><strong>ميزانيات البنود لسنة</strong><input class="input" id="gxbYear" type="number" style="width:90px;" [(ngModel)]="gxbYear" (ngModelChange)="gxBudgetsLoad()" />
                  @if (gxo()?.canSetLimit) { <select class="input" id="gxbAcc" style="width:auto;" [(ngModel)]="gxbAcc"><option value="">— البند —</option>@for (i of gxo()?.items ?? []; track i.accountId) { <option [value]="i.accountId">{{ i.code }} — {{ i.name }}</option> }</select><input class="input" id="gxbAmt" type="number" min="0" step="any" placeholder="الميزانية" style="width:130px;" [(ngModel)]="gxbAmt" /><button type="button" class="btn btn-outline btn-sm" id="btnGxbSave" (click)="gxBudgetSave()">حفظ</button> }</div>
                <div class="table-wrap"><table class="data-table" id="gxBudgetsTable"><thead><tr><th>البند</th><th>الميزانية</th><th>الملتزم</th><th>المتبقي</th></tr></thead><tbody>
                  @for (b of gxBud()?.rows ?? []; track b.accountId) { <tr [attr.data-acc]="b.code"><td>{{ b.code }} — {{ b.name }}</td><td>{{ money(b.budget) }}</td><td>{{ money(b.used) }}</td><td [style.color]="b.over ? 'var(--debt)' : 'inherit'">{{ money(b.remaining) }}@if (b.over) { <span class="badge"> متعدّية</span> }</td></tr> } @empty { <tr><td colspan="4" style="text-align:center;color:var(--ink-soft);">مفيش ميزانيات للسنة دي</td></tr> }
                </tbody></table></div>
              </div>
            }
            @if (gxExtra() === 'recurring') {
              <div id="gxRecurringPanel" style="margin-bottom:14px;">
                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px;"><strong>مصروفات متكررة</strong>
                  <input class="input" id="gxrMonth" type="month" style="width:auto;" [(ngModel)]="gxrMonth" /><button type="button" class="btn btn-outline btn-sm" id="btnGxrGen" (click)="gxRecGenerate()">ولّد مسودات الشهر</button><button type="button" class="btn btn-primary btn-sm" id="btnGxrNew" (click)="gxrf.set({ name: '', accountId: '', description: '', amount: '', dayOfMonth: 1, payMethod: 'cash', projectId: '', creditAccountId: '' })">+ متكرر</button></div>
                <div class="table-wrap"><table class="data-table" id="gxRecurringTable"><thead><tr><th>الاسم</th><th>البند</th><th>المبلغ</th><th>اليوم</th><th>آخر شهر</th><th>الحالة</th><th></th></tr></thead><tbody>
                  @for (r of gxRec()?.rows ?? []; track r.id) { <tr [attr.data-rec]="r.id"><td>{{ r.name }}</td><td>{{ r.accountCode }} — {{ r.accountName }}</td><td>{{ money(r.amount) }}</td><td>{{ r.dayOfMonth }}</td><td>{{ r.lastMonth || '—' }}</td><td>{{ r.active ? 'شغّال' : 'موقوف' }}</td><td><button type="button" class="btn btn-outline btn-sm gxr-toggle" (click)="gxRecToggle(r)">{{ r.active ? 'إيقاف' : 'تشغيل' }}</button></td></tr> } @empty { <tr><td colspan="7" style="text-align:center;color:var(--ink-soft);">مفيش مصروفات متكررة</td></tr> }
                </tbody></table></div>
              </div>
            }
            @if (gxTreeOn() && gxTree(); as tr) {
              <div id="gxTreePanel" style="margin-bottom:14px;">
                <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
                  <span class="badge badge-ok" id="gxtCommitted">الملتزم: {{ money(tr.total.committed) }}</span><span class="badge" id="gxtPending">بانتظار الاعتماد: {{ money(tr.total.pending) }}</span><span class="badge" id="gxtApproved">معتمد: {{ money(tr.total.approved) }}</span><span class="badge" id="gxtDraft">مسودات: {{ money(tr.total.draft) }}</span><span class="badge" id="gxtAttn" style="color:var(--debt);">يحتاج انتباه: {{ tr.total.attention }}</span>
                  <button type="button" class="btn btn-outline btn-sm" id="btnGxTreeXlsx" (click)="gxTreeExport()">⬇ Excel بالشجرة</button>
                </div>
                <div class="table-wrap"><table class="data-table" id="gxTreeTable">
                  <thead><tr><th>الحساب</th><th>عدد</th><th>الملتزم</th><th>بانتظار الاعتماد</th><th>معتمد</th><th>مسودات</th><th>انتباه</th></tr></thead>
                  <tbody>
                    @for (n of gxTreeRows(); track n.id) {
                      <tr [attr.data-acc]="n.code" [style.font-weight]="n.leaf ? 400 : 700">
                        <td [style.padding-right.px]="8 + n.level * 18">@if (!n.leaf) { <button type="button" class="icon-btn gxt-toggle" [attr.data-code]="n.code" (click)="gxToggleNode(n.id)">{{ gxCollapsed().has(n.id) ? '▸' : '▾' }}</button> }{{ n.code }} — {{ n.name }}</td>
                        <td>{{ n.count }}</td><td>{{ money(n.committed) }}</td><td>{{ money(n.pending) }}</td><td>{{ money(n.approved) }}</td><td>{{ money(n.draft) }}</td><td>{{ n.attention || '' }}</td>
                      </tr>
                    } @empty { <tr><td colspan="7" style="text-align:center;color:var(--ink-soft);">مفيش حركة في الفترة دي</td></tr> }
                  </tbody>
                </table></div>
              </div>
            }
            <div class="table-wrap"><table class="data-table" id="gxTable">
              <thead><tr><th>الرقم</th><th>التاريخ</th><th>البند</th><th>البيان</th><th>مركز التكلفة</th><th>الدفع</th><th>الإجمالي</th><th>الحالة</th><th>الدفتر</th><th></th></tr></thead>
              <tbody>
                @for (r of g.rows; track r.id) {
                  <tr [attr.data-gx]="r.id">
                    <td>{{ r.code || 'مسودة' }}</td><td>{{ fmtDate(r.expenseDate) }}</td><td>{{ r.accountCode }} — {{ r.accountName }}</td><td>{{ r.description }}</td><td>{{ r.costCenterName || '—' }}</td><td>{{ r.payMethodLabel }}</td>
                    <td><strong>{{ money(r.total) }}</strong></td>
                    <td><span class="badge gx-status" [class.badge-ok]="r.status === 'معتمد'">{{ r.status }}</span>@if (r.rejectReason) { <div style="font-size:11px;color:var(--debt);">{{ r.rejectReason }}</div> }</td>
                    <td>@if (r.journal) { <span class="badge badge-ok">{{ r.journal.number }}</span> } @else { <span style="color:var(--ink-soft);">—</span> }</td>
                    <td><div class="row-actions"><button type="button" class="icon-btn gx-view" [attr.data-id]="r.id" title="فتح" (click)="gxView(r.id)">👁️</button></div></td>
                  </tr>
                } @empty { <tr><td colspan="10" style="text-align:center;color:var(--ink-soft);">لا مصروفات ببند من الدليل لسه</td></tr> }
              </tbody>
            </table></div>
          }
      } @else if (!error()) { <p>جاري التحميل…</p> }
    </div>

      @if (gxPick()) {
      <div class="modal-overlay" id="gxPickModal" (click)="gxPick.set(false)">
        <div class="modal" style="max-width:680px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>إضافة مصروف جديد</h3><button type="button" class="modal-close" (click)="gxPick.set(false)">✕</button></div>
          <div class="modal-body">
            <p class="gx-q">المصروف ده يخص إيه؟</p>
            <div class="gx-cards">
              <button type="button" class="gx-card" id="pickCost" (click)="pickEntry('cost')"><span class="gx-ic">🏗️</span><strong>تكلفة مشروع</strong><small>خامات، عمالة، معدات، مقاولين، مصروفات موقع</small></button>
              <button type="button" class="gx-card" id="pickExpense" (click)="pickEntry('expense')"><span class="gx-ic">🏢</span><strong>مصروف إداري وعمومي</strong><small>إيجار، كهرباء، رواتب إدارية، مصروفات بنكية</small></button>
            </div>
            <p class="gx-q">على شخص أو معدة</p>
            <div class="gx-chips">
              @for (k of kinds; track k.kind) { <button type="button" class="btn btn-outline btn-pick-kind" [attr.data-kind]="k.kind" (click)="pickEntry(k.kind)">{{ k.label }}</button> }
            </div>
            <div class="gx-more">
              <button type="button" class="btn btn-outline btn-sm" id="pickBatch" (click)="pickEntry('batch')">🧾 إدخال كذا مصروف مرة واحدة</button>
              <button type="button" class="btn btn-outline btn-sm" id="pickRecurring" (click)="pickEntry('recurring')">🔁 مصروف بيتكرر كل شهر</button>
            </div>
          </div>
        </div>
      </div>
      }
    @if (gxf(); as fm) {
      <div class="modal-overlay" id="gxModal" (click)="gxf.set(null)">
        <div class="modal" style="max-width:760px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>{{ fm.id ? 'تعديل مصروف' : 'إضافة مصروف جديد' }}{{ fm.cls === 'cost' ? ' — تكلفة مشروع' : fm.cls === 'expense' ? ' — إداري وعمومي' : '' }}</h3><button type="button" class="modal-close" (click)="gxf.set(null)">×</button></div>
          <div class="modal-body">
            @if (!fm.id) { <button type="button" class="btn btn-outline btn-sm" id="btnGxBack" (click)="gxf.set(null); gxPick.set(true)">→ تغيير النوع</button> }
            <div class="gx-step"><span>١</span> الفرع الرئيسي</div>
            <div class="form-grid form-grid-2">
              <label>الفرع<select class="input" id="gxBranch" [(ngModel)]="fm.branch" (ngModelChange)="gxBranchChanged(fm)"><option value="">— اختر الفرع —</option>@for (g of gxBranches(fm); track g) { <option [value]="g">{{ g }}</option> }</select></label>
              <label>أو ابحث باسم البند أو رقمه<input class="input" type="search" id="gxSearch" placeholder="مثال: إيجار، سولار، 6121" [(ngModel)]="fm.search" /></label>
            </div>
            <div class="gx-step"><span>٢</span> البند</div>
            <select class="input" id="gxAccount" aria-label="البند" [(ngModel)]="fm.accountId" [disabled]="!fm.branch && !fm.search && !fm.accountId"><option value="">{{ !fm.branch && !fm.search && !fm.accountId ? '— اختر الفرع أو ابحث الأول —' : '— اختر البند —' }}</option>@for (g of gxGroups(fm); track g.name) { <optgroup [label]="g.name">@for (i of g.items; track i.accountId) { <option [value]="i.accountId">{{ i.name }} ({{ i.code }})</option> }</optgroup> }</select>
            @if (bidBond(fm.search) || bidBond(fm.description)) { <div class="alert alert-danger" id="gxBidBond" style="margin-top:8px;">التأمين الابتدائي مبلغ مسترد بيتسجّل ضمن الأصول (مدينون وتأمينات) مش مصروف. العمولة والرسوم بس هي المصروف.</div> }
            <div class="gx-step"><span>٣</span> تفاصيله</div>
            @if (gxItem(fm); as it) {
              <p class="page-sub" id="gxHints" style="margin:0 0 8px;">@if (it.requiresProject) { محتاج مشروع. } @if (it.requiresAttachment) { محتاج إيصال أو فاتورة قبل الإرسال. } @if (it.maxAmount) { أقصى مبلغ {{ money(it.maxAmount) }}. }</p>
            }
            <div class="form-grid form-grid-2">
              <label style="grid-column:1/-1;">البيان *<input class="input" id="gxDesc" placeholder="مثال: إيجار المقر عن شهر ديسمبر" [(ngModel)]="fm.description" /></label>
              <label>{{ fm.cls === 'cost' ? 'المشروع / مركز التكلفة *' : 'مركز التكلفة' }}<select class="input" id="gxCc" [(ngModel)]="fm.costCenterId" (ngModelChange)="fm.boqItemId = ''; gxLoadBoq(fm)" [disabled]="fm.split"><option value="">{{ fm.cls === 'cost' ? '— اختر المشروع —' : '— الإدارة العامة —' }}</option>@for (c of gxo()?.costCenters ?? []; track c.id) { <option [value]="c.id">{{ c.name }} ({{ c.code }})</option> }</select></label>
              @if (!fm.split && gxBoq().length) { <label>بند المقايسة (اختياري)<select class="input" id="gxBoq" [(ngModel)]="fm.boqItemId"><option value="">— من غير بند —</option>@for (i of gxBoq(); track i.id) { <option [value]="i.id">{{ i.code }} {{ i.name }}</option> }</select></label> }
              <label>التاريخ *<input class="input" id="gxDate" type="date" [(ngModel)]="fm.expenseDate" /></label>
              @if (gxEquipmentFirst(fm)) { <label>المعدة<select class="input" id="gxEquipment" [(ngModel)]="fm.equipmentId"><option value="">— من غير معدة —</option>@for (e of gxo()?.equipment ?? []; track e.id) { <option [value]="e.id">{{ e.name }}</option> }</select></label> }
            </div>

            <div class="gx-step"><span>٤</span> بكام؟
              <button type="button" class="btn btn-outline btn-sm" id="btnGxDetail" (click)="gxToggleDetail(fm)">{{ fm.detailed ? 'مبلغ واحد' : 'تفصيل ببنود (كمية × سعر)' }}</button>
              @if (fm.detailed) { <button type="button" class="btn btn-outline btn-sm" id="btnGxAddLine" (click)="fm.lines.push({ description: '', quantity: '1', unit: '', unitPrice: '', discount: '0' })">+ بند</button> }
            </div>
            @if (!fm.detailed) {
              <input class="input gx-amount" id="gxAmount" type="number" min="0" step="any" placeholder="المبلغ" aria-label="المبلغ" [(ngModel)]="fm.amount" />
            } @else {
              <div class="gx-head"><span>الوصف</span><span>الكمية</span><span>الوحدة</span><span>سعر الوحدة</span><span>خصم</span><span></span></div>
            @for (l of fm.lines; track $index) {
              <div class="gx-line" style="display:grid;grid-template-columns:2fr 80px 80px 110px 90px 36px;gap:6px;align-items:start;margin-bottom:8px;">
                <input class="input gx-ld" placeholder="الوصف" [(ngModel)]="l.description" />
                <input class="input gx-lq" type="number" min="0" step="any" placeholder="الكمية" [(ngModel)]="l.quantity" />
                <input class="input gx-lu" placeholder="الوحدة" [(ngModel)]="l.unit" />
                <input class="input gx-lp" type="number" min="0" step="any" placeholder="سعر الوحدة" [(ngModel)]="l.unitPrice" />
                <input class="input gx-ls" type="number" min="0" step="any" placeholder="خصم" [(ngModel)]="l.discount" />
                <button type="button" class="icon-btn icon-del" title="حذف البند" (click)="gxDelLine(fm, $index)">🗑️</button>
              </div>
            }
            }

            <div class="gx-step"><span>٥</span> اتدفع إزاي؟</div>
            <div class="gx-chips" id="gxPay">
              @for (m of gxo()?.payMethods ?? []; track m.code) { <button type="button" class="btn" [attr.data-pay]="m.code" [attr.aria-pressed]="fm.payMethod === m.code" [class.btn-primary]="fm.payMethod === m.code" [class.btn-outline]="fm.payMethod !== m.code" (click)="fm.payMethod = m.code">{{ m.label }}</button> }
            </div>
            <div class="form-grid form-grid-2" style="margin-top:8px;">
              @if (fm.payMethod !== 'credit') { <label>من خزنة / بنك<select class="input" id="gxTreasury" [(ngModel)]="fm.payAccountId"><option value="">الافتراضي</option>@for (t of gxTreasuries(fm.payMethod); track t.accountId) { <option [value]="t.accountId">{{ t.name }} ({{ t.accountCode }})</option> }</select></label> }
              @else {
                <label>حساب الالتزام (آجل) *<select class="input" id="gxCredit" [(ngModel)]="fm.creditAccountId"><option value="">— اختر —</option>@for (a of gxo()?.creditAccounts ?? []; track a.id) { <option [value]="a.id">{{ a.name }} ({{ a.code }})</option> }</select></label>
                <label>تاريخ الاستحقاق<input class="input" id="gxDue" type="date" [(ngModel)]="fm.dueDate" /></label>
              }
            </div>

            <details class="gx-extra" [open]="fm.extra">
              <summary id="gxExtra">تفاصيل إضافية (اختياري): المستند، الجهة، التوزيع، المدفوع مقدماً، ملاحظات</summary>
              <div class="form-grid form-grid-2" style="margin-top:10px;">
                @if (!gxEquipmentFirst(fm)) { <label>المعدة (لو المصروف على معدة)<select class="input" id="gxEquipment" [(ngModel)]="fm.equipmentId"><option value="">— من غير معدة —</option>@for (e of gxo()?.equipment ?? []; track e.id) { <option [value]="e.id">{{ e.name }}</option> }</select></label> }
                <label>الجهة / المستفيد<input class="input" id="gxParty" [(ngModel)]="fm.partyName" /></label>
                <label>المستند<select class="input" id="gxDocType" [(ngModel)]="fm.docType">@for (t of gxo()?.docTypes ?? []; track t.code) { <option [value]="t.code">{{ t.label }}</option> }</select></label>
                <label>رقم المستند<input class="input" id="gxExt" [(ngModel)]="fm.externalRef" /></label>
                <label>مدفوع مقدماً (يتوزّع على شهور)<select class="input" id="gxPrepaid" [(ngModel)]="fm.prepaid"><option [ngValue]="false">لا</option><option [ngValue]="true">أيوه</option></select></label>
                @if (fm.prepaid) {
                  <label>عدد الشهور (2–60) *<input class="input" id="gxMonths" type="number" min="2" max="60" step="1" [(ngModel)]="fm.prepaidMonths" /></label>
                  <label>أول شهر إطفاء<input class="input" id="gxFrom" type="date" [(ngModel)]="fm.prepaidFrom" /></label>
                }
                @if (gxSplittable(fm)) {
                  <label>توزيع على أكتر من مشروع<select class="input" id="gxSplit" [(ngModel)]="fm.split"><option [ngValue]="false">لا</option><option [ngValue]="true">أيوه</option></select></label>
                }
              </div>
            @if (fm.split) {
              <div id="gxAllocBox" style="margin-top:12px;">
                <div class="section-title" style="display:flex;justify-content:space-between;align-items:center;"><span>التوزيع على المشروعات (مجموعه = إجمالي المصروف قبل الإرسال)</span><button type="button" class="btn btn-outline btn-sm" id="btnGxAddAlloc" (click)="fm.allocs.push({ projectId: '', amount: '' })">+ مشروع</button></div>
                @for (a of fm.allocs; track $index) {
                  <div class="gx-alloc" style="display:grid;grid-template-columns:2fr 140px 36px;gap:6px;margin-bottom:6px;">
                    <select class="input gx-ap" [(ngModel)]="a.projectId"><option value="">— اختر المشروع —</option>@for (p of gxProjects(); track p.projectId) { <option [value]="p.projectId">{{ p.name }}</option> }</select>
                    <input class="input gx-aa" type="number" min="0" step="any" placeholder="المبلغ" [(ngModel)]="a.amount" />
                    <button type="button" class="icon-btn icon-del" title="حذف" (click)="fm.allocs.splice($index, 1)">🗑️</button>
                  </div>
                }
              </div>
            }
              <label style="display:block;margin-top:10px;">ملاحظات<textarea class="input" id="gxNotes" rows="2" [(ngModel)]="fm.notes"></textarea></label>
            </details>
          </div>
          <div class="modal-footer">
            <span style="flex:1;font-size:12px;color:var(--ink-soft);">بيتحفظ مسودة، وبعدها ترفق الإيصال وتبعته للاعتماد.</span>
            <button type="button" class="btn btn-outline" (click)="gxf.set(null)">إلغاء</button>
            <button type="button" class="btn btn-primary" id="btnGxSave" [disabled]="busy()" (click)="gxSave()">حفظ كمسودة</button>
          </div>
        </div>
      </div>
    }

    @if (gxrf(); as rf) {
      <div class="modal-overlay" id="gxrModal" (click)="gxrf.set(null)">
        <div class="modal" style="max-width:560px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>مصروف متكرر شهرياً</h3><button type="button" class="modal-close" (click)="gxrf.set(null)">×</button></div>
          <div class="modal-body"><div class="form-grid form-grid-2">
            <label>الاسم *<input class="input" id="gxrName" [(ngModel)]="rf.name" /></label>
            <label>البند *<select class="input" id="gxrAcc" [(ngModel)]="rf.accountId"><option value="">— اختر —</option>@for (i of gxo()?.items ?? []; track i.accountId) { <option [value]="i.accountId">{{ i.code }} — {{ i.name }}</option> }</select></label>
            <label>المبلغ الشهري *<input class="input" id="gxrAmt" type="number" min="0" step="any" [(ngModel)]="rf.amount" /></label>
            <label>يوم الشهر (1–28) *<input class="input" id="gxrDay" type="number" min="1" max="28" [(ngModel)]="rf.dayOfMonth" /></label>
            <label>طريقة الدفع<select class="input" id="gxrPay" [(ngModel)]="rf.payMethod">@for (m of gxo()?.payMethods ?? []; track m.code) { <option [value]="m.code">{{ m.label }}</option> }</select></label>
            @if (rf.payMethod === 'credit') { <label>حساب الالتزام *<select class="input" id="gxrCredit" [(ngModel)]="rf.creditAccountId"><option value="">— اختر —</option>@for (a of gxo()?.creditAccounts ?? []; track a.id) { <option [value]="a.id">{{ a.code }} — {{ a.name }}</option> }</select></label> }
            <label>المشروع (اختياري)<select class="input" id="gxrProj" [(ngModel)]="rf.projectId"><option value="">— الإدارة العامة —</option>@for (p of gxProjects(); track p.projectId) { <option [value]="p.projectId">{{ p.name }}</option> }</select></label>
            <label style="grid-column:1/-1;">البيان *<input class="input" id="gxrDesc" [(ngModel)]="rf.description" /></label>
          </div><p style="font-size:12px;color:var(--ink-soft);">بيتولّد مسودة لكل شهر بإجراء «ولّد مسودات الشهر»، ولازم تتبعت وتتعتمد زي أي مصروف.</p></div>
          <div class="modal-footer"><button type="button" class="btn btn-primary" id="btnGxrSave" [disabled]="busy()" (click)="gxRecSave()">حفظ</button><button type="button" class="btn btn-outline" (click)="gxrf.set(null)">إلغاء</button></div>
        </div>
      </div>
    }
    @if (gxbf(); as bf) {
      <div class="modal-overlay" id="gxbModal" (click)="gxbf.set(null)">
        <div class="modal" style="max-width:900px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>إدخال مصروفات بالدفعة (مسودات)</h3><button type="button" class="modal-close" (click)="gxbf.set(null)">×</button></div>
          <div class="modal-body">
            <div style="display:grid;grid-template-columns:130px 2fr 2fr 110px 120px 36px;gap:6px;font-size:12px;color:var(--ink-soft);margin-bottom:4px;"><span>التاريخ</span><span>البند</span><span>البيان</span><span>المبلغ</span><span>الدفع</span><span></span></div>
            @for (r of bf.rows; track $index) {
              <div class="gxb-row" style="display:grid;grid-template-columns:130px 2fr 2fr 110px 120px 36px;gap:6px;margin-bottom:6px;">
                <input class="input" type="date" [(ngModel)]="r.expenseDate" />
                <select class="input" [(ngModel)]="r.accountId"><option value="">— البند —</option>@for (i of gxo()?.items ?? []; track i.accountId) { <option [value]="i.accountId">{{ i.code }} — {{ i.name }}</option> }</select>
                <input class="input" [(ngModel)]="r.description" />
                <input class="input" type="number" min="0" step="any" [(ngModel)]="r.amount" />
                <select class="input" [(ngModel)]="r.payMethod">@for (m of gxo()?.payMethods ?? []; track m.code) { @if (m.code !== 'credit') { <option [value]="m.code">{{ m.label }}</option> } }</select><select class="input" [(ngModel)]="r.payAccountId" aria-label="الخزنة أو البنك"><option value="">الافتراضي</option>@for (t of gxTreasuries(r.payMethod); track t.accountId) { <option [value]="t.accountId">{{ t.name }}</option> }</select>
                <button type="button" class="icon-btn icon-del" title="حذف" (click)="bf.rows.splice($index, 1)">🗑️</button>
              </div>
            }
            <button type="button" class="btn btn-outline btn-sm" id="btnGxbAdd" (click)="bf.rows.push(gxbRow())">+ سطر</button>
            <p style="font-size:12px;color:var(--ink-soft);margin:8px 0 0;">كل سطر مصروف مستقل بسطر واحد وبمركز تكلفة تلقائي (الإدارة العامة)، وكله بيتحفظ مرة واحدة أو ولا حاجة. الدفع الآجل والتقسيم والمشاريع من الفورم العادي.</p>
          </div>
          <div class="modal-footer"><button type="button" class="btn btn-primary" id="btnGxbSave" [disabled]="busy()" (click)="gxBatchSave()">حفظ المسودات</button><button type="button" class="btn btn-outline" (click)="gxbf.set(null)">إلغاء</button></div>
        </div>
      </div>
    }
    @if (gxd(); as x) {
      <div class="modal-overlay" id="gxDetail" (click)="gxd.set(null)">
        <div class="modal" style="max-width:760px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>مصروف {{ x.code || '(مسودة)' }} — <span id="gxDetStatus">{{ x.status }}</span></h3><button type="button" class="modal-close" (click)="gxd.set(null)">×</button></div>
          <div class="modal-body">
            @if (x.budget; as bg) { <div class="alert" id="gxBudget" [class.alert-danger]="bg.over" style="margin-bottom:8px;">ميزانية البند {{ bg.year }}: {{ money(bg.budget) }} — الملتزم {{ money(bg.used) }} — بعد المصروف ده {{ money(bg.after) }} — {{ bg.over ? 'متعدّية بـ ' + money(bg.remaining.replace('-', '')) : 'المتبقي ' + money(bg.remaining) }}</div> }
            @if (x.can.needsFinanceApproval) { <div class="alert" id="gxNeedsFm" style="margin-bottom:8px;">المبلغ فوق الحد — اعتماده للمدير المالي بس.</div> }
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;font-size:14px;">
              <div><strong>البند:</strong> {{ x.accountCode }} — {{ x.accountName }}</div><div><strong>التاريخ:</strong> {{ fmtDate(x.expenseDate) }}</div>
              <div><strong>مركز التكلفة:</strong> {{ x.costCenterName || '—' }}</div><div><strong>الدفع:</strong> {{ x.payMethodLabel }}</div>
              @if (x.equipmentName) { <div><strong>المعدة:</strong> <span id="gxDetEquipment">{{ x.equipmentName }}</span></div> }
              <div><strong>الجهة:</strong> {{ x.partyName || '—' }}</div><div><strong>الإجمالي:</strong> <span style="font-weight:700;" id="gxDetTotal">{{ money(x.total) }}</span></div>
              <div style="grid-column:1/-1;"><strong>البيان:</strong> {{ x.description }}</div>
              @if (x.rejectReason) { <div style="grid-column:1/-1;color:var(--debt);"><strong>سبب الرفض:</strong> {{ x.rejectReason }}</div> }
              <div><strong>أنشأه:</strong> {{ x.createdBy }}</div><div><strong>اعتمده:</strong> {{ x.approvedBy || '—' }}</div>
            </div>
            <table class="data-table" id="gxDetLines" style="margin-top:10px;"><thead><tr><th>الوصف</th><th>الكمية</th><th>سعر الوحدة</th><th>خصم</th><th>الإجمالي</th></tr></thead>
              <tbody>@for (l of x.lines; track l.lineNo) { <tr><td>{{ l.description }}</td><td>{{ money(l.quantity) }} {{ l.unit }}</td><td>{{ money(l.unitPrice) }}</td><td>{{ money(l.discount) }}</td><td>{{ money(l.total) }}</td></tr> }</tbody></table>
            @if (x.payments; as py) {
              <div class="section-title" id="gxPayTitle" style="margin-top:12px;">السداد — مسدّد {{ money(py.paid) }} / المتبقي {{ money(py.remaining) }}@if (py.settled) { <span class="badge badge-ok"> مسدّد بالكامل</span> }</div>
              @if (py.rows.length) {
                <table class="data-table" id="gxPayTable"><thead><tr><th>الرقم</th><th>التاريخ</th><th>المبلغ</th><th>الطريقة</th><th>الحالة</th><th></th></tr></thead>
                  <tbody>@for (r of py.rows; track r.id) { <tr><td>{{ r.code }}</td><td>{{ fmtDate(r.payDate) }}</td><td>{{ money(r.amount) }}</td><td>{{ r.payMethodLabel }}</td><td>{{ r.status }}@if (r.journal) { · {{ r.journal.number }} }</td>
                    <td>@if (r.status === 'مسجّلة' && !r.journal) { <button type="button" class="icon-btn gx-pay-cancel" title="إلغاء الدفعة" (click)="gxPayCancel(x, r)">🗑️</button> }</td></tr> }</tbody></table>
              }
              @if (py.canPay) {
                <div class="form-grid form-grid-2" id="gxPayForm" style="margin-top:8px;">
                  <label>المبلغ<input class="input" id="gxPayAmount" type="number" min="0" step="any" [(ngModel)]="gxpay.amount" [placeholder]="py.remaining" /></label>
                  <label>التاريخ<input class="input" id="gxPayDate" type="date" [(ngModel)]="gxpay.payDate" /></label>
                  <label>طريقة السداد<select class="input" id="gxPayMethod" [(ngModel)]="gxpay.payMethod"><option value="cash">خزنة رئيسية</option><option value="sites">عُهدة / خزنة موقع</option><option value="bank">بنك</option></select></label>
                  <label>من خزنة / بنك<select class="input" id="gxPayTreasury" [(ngModel)]="gxpay.payAccountId"><option value="">الافتراضي</option>@for (t of gxTreasuries(gxpay.payMethod); track t.accountId) { <option [value]="t.accountId">{{ t.accountCode }} — {{ t.name }}</option> }</select></label>
                  <label>مرجع (إيصال/تحويل)<input class="input" id="gxPayRef" [(ngModel)]="gxpay.reference" /></label>
                </div>
                <div class="btn-row" style="margin-top:6px;"><button type="button" class="btn btn-outline btn-sm" (click)="gxpay.amount = py.remaining">المتبقي كله</button><button type="button" class="btn btn-primary btn-sm" id="btnGxPay" [disabled]="busy()" (click)="gxPay(x)">تسجيل دفعة</button></div>
              }
            }
            @if (x.custody; as cu) {
              <div id="gxCustody" class="alert" [class.alert-danger]="!cu.enough" style="margin-top:10px;">رصيد العُهدة المرحَّل {{ money(cu.balance) }} — ملتزم بيه {{ money(cu.pending) }} — المتاح {{ money(cu.available) }}@if (!cu.enough) { <strong> — مش كفاية لمصروف بالحجم ده (تحذير، مش منع)</strong> }</div>
            }
            @if (x.allocations; as al) {
              <div class="section-title" style="margin-top:12px;">التوزيع على المشروعات@if (+al.unallocated) { <span class="badge" id="gxUnalloc" style="color:var(--debt);">غير موزَّع: {{ money(al.unallocated) }}</span> }</div>
              <table class="data-table" id="gxAllocTable"><thead><tr><th>المشروع</th><th>مركز التكلفة</th><th>المبلغ</th></tr></thead><tbody>@for (r of al.rows; track r.projectId) { <tr><td>{{ r.projectName || r.projectId }}</td><td>{{ r.costCenterName }}</td><td>{{ money(r.amount) }}</td></tr> }</tbody></table>
            }
            @if (x.schedule; as sc) {
              <div class="section-title" style="margin-top:12px;">جدول الإطفاء ({{ sc.length }} شهر على 1246)</div>
              <table class="data-table" id="gxSchedule"><thead><tr><th>القسط</th><th>التاريخ</th><th>المبلغ</th></tr></thead><tbody>@for (k of sc; track k.n) { <tr><td>{{ k.n }}</td><td>{{ fmtDate(k.date) }}</td><td>{{ money(k.amount) }}</td></tr> }</tbody></table>
            }
            @if (gxp(); as pv) {
              <div class="section-title" style="margin-top:12px;">معاينة القيد {{ pv.ok && pv.balanced ? '(متوازن)' : '' }}</div>
              @if (pv.ok) {
                <table class="data-table" id="gxPreview"><thead><tr><th>الحساب</th><th>مركز التكلفة</th><th>مدين</th><th>دائن</th></tr></thead>
                  <tbody>@for (l of pv.lines; track $index) { <tr><td>{{ l.accountCode }} — {{ l.accountName }}</td><td>{{ l.costCenter || '—' }}</td><td>{{ money(l.debit) }}</td><td>{{ money(l.credit) }}</td></tr> }</tbody></table>
              } @else { <p style="color:var(--debt);">مفيش قيد: {{ pv.reason }}</p> }
            }
            <div class="section-title" style="margin-top:12px;">المرفقات (إيصال / فاتورة)</div>
            <app-attachments collection="general-expenses" [recordId]="x.id" [canEdit]="x.can.edit" />
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" (click)="gxd.set(null)">إغلاق</button>
            @if (x.can.edit) { <button type="button" class="btn btn-outline" id="btnGxEdit" (click)="gxOpen(x)">تعديل</button> }
            @if (x.can.submit) { <button type="button" class="btn btn-primary" id="btnGxSubmit" [disabled]="busy()" (click)="gxAct(x, 'submit')">إرسال للاعتماد</button> }
            @if (x.can.approve) { <button type="button" class="btn btn-primary" id="btnGxApprove" [disabled]="busy()" (click)="gxAct(x, 'approve')">اعتماد</button> }
            @if (x.can.reject) { <button type="button" class="btn btn-outline" id="btnGxReject" [disabled]="busy()" (click)="gxAct(x, 'reject')">رفض</button> }
            @if (x.can.cancel) { <button type="button" class="btn btn-outline" id="btnGxCancel" [disabled]="busy()" (click)="gxAct(x, 'cancel')">إلغاء</button> }
          </div>
        </div>
      </div>
    }

    @if (f(); as fm) {
      <div class="modal-overlay" id="expModal" (click)="f.set(null)">
        <div class="modal" style="max-width:720px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>{{ fm.kind === 'equipment' ? (fm.id ? 'تعديل مصروف معدة/مركبة' : 'مصروف معدة / مركبة') : (fm.id ? 'تعديل مصروف' : 'إضافة مصروف') }}</h3><button type="button" class="modal-close" (click)="f.set(null)">×</button></div>
          <div class="modal-body">
            <div class="form-grid form-grid-2">
              <label>{{ opts()?.personLabel }} *<select class="input" id="exPerson" [(ngModel)]="fm.personId"><option value="">— اختر —</option>@for (p of opts()?.people ?? []; track p.id) { <option [value]="p.id">{{ p.name }}{{ p.code ? ' — ' + p.code : '' }}</option> }</select></label>
              <label>التاريخ *<input class="input" id="exDate" type="date" [(ngModel)]="fm.date" /></label>
              <label>نوع المصاريف<select class="input" id="exSection" [(ngModel)]="fm.section"><option value="">— بدون —</option>@for (s of opts()?.sections ?? []; track s) { <option [value]="s">{{ s }}</option> }</select></label>
              @if (fm.kind === 'equipment') {
                <label>القسم<select class="input" id="vexpDept" [(ngModel)]="fm.departmentId"><option value="">— بدون قسم —</option>@for (x of opts()?.departments ?? []; track x.id) { <option [value]="x.id">{{ x.name }}</option> }</select></label>
              }
              <label>المشروع<input class="input" id="exProj" list="exProjList" [(ngModel)]="fm.project" placeholder="اكتب أو اختر مشروعاً..." autocomplete="off" /></label>
              <datalist id="exProjList">@for (p of opts()?.projects ?? []; track p) { <option [value]="p"></option> }</datalist>
            </div>
            <div class="section-title" style="margin-top:14px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
              <span>بنود المصروف</span>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="btn btn-outline btn-sm" id="btnExAddLine" (click)="fm.lines.push({ item: '', amount: '' })">+ بند</button>
                <button type="button" class="btn btn-outline btn-sm" id="btnExManageItems" [disabled]="!d()?.can?.edit" (click)="mgr.set({ kind: fm.kind, add: '', rows: itemRows() })">إدارة البنود</button>
              </div>
            </div>
            <datalist id="exItemList">@for (it of opts()?.items ?? []; track it) { <option [value]="it"></option> }</datalist>
            <div id="exLines">
              @for (l of fm.lines; track $index) {
                <div class="ex-line" style="display:grid;grid-template-columns:1fr minmax(140px,200px) 36px;gap:8px;align-items:start;margin-bottom:8px;">
                  <input class="input ex-item" list="exItemList" autocomplete="off" [(ngModel)]="l.item" placeholder="اختر أو اكتب بند المصروف..." />
                  <input class="input ex-amt" type="number" min="0" step="0.01" [(ngModel)]="l.amount" placeholder="المبلغ" />
                  <button type="button" class="icon-btn icon-del ex-del-line" title="حذف" (click)="delLine(fm, $index)">🗑️</button>
                </div>
              }
            </div>
            <div style="margin-top:12px;font-weight:800;font-size:16px;">الإجمالي: <span id="exTotal">{{ lineTotal(fm) }}</span> ج.م</div>
            <label style="display:block;margin-top:12px;">ملاحظات<textarea class="input" id="exNotes" rows="4" [(ngModel)]="fm.notes" placeholder="اكتب الملاحظات هنا..."></textarea></label>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" (click)="f.set(null)">إلغاء</button>
            <button type="button" class="btn btn-primary" id="btnSaveEx" [disabled]="busy()" (click)="save()">حفظ</button>
          </div>
        </div>
      </div>
    }

    @if (mgr(); as m) {
      <div class="modal-overlay" id="expItemsModal" style="z-index:10001;" (click)="mgr.set(null)">
        <div class="modal" style="max-width:520px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>إدارة بنود {{ m.kind === 'equipment' ? 'مصاريف معدات ومركبات' : 'المصاريف' }}</h3><button type="button" class="modal-close" (click)="mgr.set(null)">×</button></div>
          <div class="modal-body">
            <p style="font-size:13px;color:var(--ink-soft);margin:0 0 10px;">اقتراحات خاصة بهذه الفئة فقط.</p>
            <label>إضافة بند<div style="display:flex;gap:8px;"><input class="input" id="pItemNew" [(ngModel)]="m.add" placeholder="اسم البند..." /><button type="button" class="btn btn-primary btn-sm" id="btnAddPItem" (click)="itemOp(m, 'add', m.add)">إضافة</button></div></label>
            <div id="pItemList" style="max-height:320px;overflow:auto;margin-top:12px;">
              @for (r of m.rows; track r.orig) {
                <div class="pitem-row" [attr.data-item]="r.orig" style="display:flex;gap:6px;align-items:center;padding:6px 4px;border-bottom:1px solid var(--line);">
                  <input class="input pitem-edit" [(ngModel)]="r.val" style="flex:1;min-width:0;" />
                  <button type="button" class="btn btn-outline btn-sm btn-save-pitem" (click)="itemOp(m, 'rename', r.orig, r.val)">حفظ</button>
                  <button type="button" class="btn btn-outline btn-sm btn-del-pitem" (click)="itemOp(m, 'remove', r.orig)">حذف</button>
                </div>
              } @empty { <p style="color:var(--ink-soft)">لا بنود محفوظة</p> }
            </div>
          </div>
          <div class="modal-footer"><button type="button" class="btn btn-outline" (click)="mgr.set(null)">إغلاق</button></div>
        </div>
      </div>
    }

    @if (det(); as e) {
      <div class="modal-overlay" id="expDetail" (click)="det.set(null)">
        <div class="modal" style="max-width:620px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>تفاصيل المصروف</h3><button type="button" class="modal-close" (click)="det.set(null)">×</button></div>
          <div class="modal-body">
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;font-size:14px;">
              <div><strong>النوع:</strong> {{ e.kindLabel }}</div><div><strong>الاسم:</strong> {{ e.name }}</div>
              <div><strong>التاريخ:</strong> {{ fmtDate(e.date) }}</div><div><strong>المبلغ:</strong> <span style="font-weight:700;color:var(--debt);" id="expDetAmount">{{ money(e.amount) }}</span></div>
              <div><strong>بند المصروف:</strong> {{ e.type }}</div><div><strong>القسم:</strong> {{ e.section || '—' }}</div>
              <div><strong>المشروع:</strong> {{ e.project || '—' }}</div><div style="grid-column:1/-1;"><strong>البيان:</strong> {{ e.notes || '—' }}</div>
            </div>
            <div class="section-title">المرفقات (إيصال / فاتورة)</div>
            <app-attachments collection="expenses" [recordId]="e.id" [canEdit]="!!d()?.can?.edit" />
            @if (e.lines.length) {
              <div class="section-title">تفصيل البنود</div>
              <table class="data-table" id="expDetLines"><thead><tr><th>البند</th><th>المبلغ</th></tr></thead><tbody>@for (l of e.lines; track $index) { <tr><td>{{ l.item }}</td><td>{{ money(l.amount) }}</td></tr> }</tbody></table>
            }
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" (click)="det.set(null)">إغلاق</button>
            <button type="button" class="btn btn-primary" id="btnExpDetailEdit" [disabled]="!d()?.can?.edit" (click)="det.set(null); openForm(e.id)">تعديل</button>
          </div>
        </div>
      </div>
    }

    @if (adm(); as a) {
      <div class="modal-overlay" id="expAdminModal" (click)="adm.set(null)">
        <div class="modal" style="max-width:520px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>أقسام وبنود المصروفات</h3><button type="button" class="modal-close" (click)="adm.set(null)">×</button></div>
          <div class="modal-body">
            <label>الفئة<select class="input" id="admKind" [(ngModel)]="a.kind" (ngModelChange)="admKind($event)">@for (k of kinds; track k.kind) { <option [value]="k.kind">{{ k.label }}</option> }</select></label>
            <div class="section-title" style="margin-top:12px;">الأقسام: {{ (opts()?.sections ?? []).join('، ') || 'لا أقسام' }}</div>
            <div class="btn-row">
              <button type="button" class="btn btn-outline btn-sm" id="btnExpAddSec" [disabled]="!d()?.can?.add" (click)="secOpen('add')">إضافة قسم</button>
              <button type="button" class="btn btn-outline btn-sm" id="btnExpRenSec" (click)="secOpen('rename')">تعديل قسم</button>
              <button type="button" class="btn btn-outline btn-sm" id="btnExpDelSec" [disabled]="!d()?.can?.delete" (click)="secOpen('delete')">حذف قسم</button>
            </div>
            <div class="section-title" style="margin-top:12px;">البنود المقترحة</div>
            <button type="button" class="btn btn-outline btn-sm" id="btnExManageItems" (click)="adm.set(null); mgr.set({ kind: a.kind, add: '', rows: itemRows() })">إدارة البنود</button>
          </div>
          <div class="modal-footer"><button type="button" class="btn btn-outline" (click)="adm.set(null)">إغلاق</button></div>
        </div>
      </div>
    }

    @if (sec(); as s) {
      <div class="modal-overlay" id="expSecModal" (click)="sec.set(null)">
        <div class="modal" style="max-width:460px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>{{ s.op === 'add' ? 'إضافة قسم مصاريف' : s.op === 'rename' ? 'تعديل قسم' : 'حذف قسم' }}</h3><button type="button" class="modal-close" (click)="sec.set(null)">×</button></div>
          <div class="modal-body">
            @if (s.op === 'add') { <label>اسم القسم *<input class="input" id="expSecName" [(ngModel)]="s.name" placeholder="مثال: أكل، سكن، تراخيص..." /></label> }
            @else {
              <label>القسم<select class="input" id="expSecOld" [(ngModel)]="s.name">@for (x of opts()?.sections ?? []; track x) { <option [value]="x">{{ x }}</option> }</select></label>
              @if (s.op === 'rename') { <label>الاسم الجديد<input class="input" id="expRenNew" [(ngModel)]="s.to" /></label> }
            }
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" (click)="sec.set(null)">إلغاء</button>
            <button type="button" class="btn btn-primary" id="btnDoExpSec" [disabled]="busy()" (click)="secSave()">{{ s.op === 'add' ? 'إضافة' : s.op === 'rename' ? 'حفظ' : 'حذف' }}</button>
          </div>
        </div>
      </div>
    }`,
})
export class ExpensesPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly http = inject(HttpClient);
  private readonly toast = new LegacyToast();
  readonly canSummary = inject(SessionService).can('gl.reports', 'view');
  readonly summaryOpen = signal(false);
  readonly d = signal<R>(null);
  readonly opts = signal<R>(null);
  readonly f = signal<R>(null);
  readonly mgr = signal<R>(null);
  readonly det = signal<R>(null);
  readonly sec = signal<R>(null);
  readonly adm = signal<R>(null);
  readonly cx = signal<R>(null);
  readonly gx = signal<R>(null);
  readonly gxo = signal<R>(null);
  readonly gxf = signal<R>(null);
  readonly gxPick = signal(false);
  readonly gxd = signal<R>(null);
  readonly gxp = signal<R>(null);
  gxStatus = ''; gxAttn = false; gxFrom = ''; gxTo = '';
  readonly gxTreeOn = signal(false);
  readonly gxExtra = signal<'' | 'budgets' | 'recurring'>('');
  readonly gxBud = signal<R>(null); readonly gxRec = signal<R>(null); readonly gxrf = signal<R>(null); readonly gxbf = signal<R>(null);
  gxbYear = new Date().getFullYear(); gxbAcc = ''; gxbAmt = ''; gxrMonth = new Date().toISOString().slice(0, 7);
  readonly gxTree = signal<R>(null);
  readonly gxCollapsed = signal<Set<string>>(new Set());
  gxpay: R = { payAccountId: '', amount: '', payDate: new Date().toISOString().slice(0, 10), payMethod: 'bank', reference: '' };
  newKind = 'worker'; ckind = ''; cq = ''; cproj = ''; cfrom = ''; cto = ''; cposted = ''; cmissing = ''; cattached = ''; csection = ''; coff = 0;
  readonly kinds = [{ kind: 'worker', label: 'عامل' }, { kind: 'supervisor', label: 'مشرف' }, { kind: 'driver', label: 'سائق' }, { kind: 'employee', label: 'موظف' }, { kind: 'equipment', label: 'معدة / مركبة' }];
  min = Math.min;
  readonly error = signal('');
  readonly busy = signal(false);
  money = money; fmtDate = fmtDate;

  ngOnInit() {
    void this.load();
    const add = this.route.snapshot.queryParamMap.get('add');
    if (add === 'cost' || add === 'expense') void this.gxOpen(null, add);
  }
  pickKind(k: string) { this.ckind = k; this.coff = 0; void this.loadCenter(); }
  applyCenter() { this.coff = 0; void this.loadCenter(); }
  cpage(dir: number) { this.coff = Math.max(0, this.coff + dir * 50); void this.loadCenter(); }
  async loadCenter() {
    let p = new HttpParams().set('offset', String(this.coff)).set('limit', '50');
    for (const [k, v] of [['kind', this.ckind], ['q', this.cq], ['project', this.cproj], ['from', this.cfrom], ['to', this.cto], ['posted', this.cposted], ['attached', this.cattached], ['missing', this.cmissing], ['section', this.csection]] as const) if (v) p = p.set(k, v);
    try { this.cx.set(await firstValueFrom(this.http.get<R>('/api/v1/expenses/center', { params: p }))); }
    catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل المصاريف')); }
  }
  async load() {
    this.error.set('');
    void this.loadCenter(); void this.gxLoad();
    try { this.d.set(await firstValueFrom(this.http.get<R>('/api/v1/expenses'))); }
    catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل المصاريف')); }
  }
  private async loadOpts(kind: string) { this.opts.set(await firstValueFrom(this.http.get<R>('/api/v1/expenses/options', { params: new HttpParams().set('kind', kind) }))); }
  async openForm(id: string | null, kindArg?: string) {
    try {
      const cur = id ? await firstValueFrom(this.http.get<R>(`/api/v1/expenses/${id}`)) : null;
      const kind = cur?.personKind || kindArg || this.newKind;
      await this.loadOpts(kind);
      this.f.set(cur
        ? { id, kind, personId: cur.personId, date: cur.date, section: cur.section, project: cur.project, notes: cur.notes, departmentId: cur.departmentId, lines: cur.lines.length ? cur.lines.map((l: R) => ({ ...l })) : [{ item: cur.type, amount: cur.amount }] }
        : { id: null, kind, personId: '', date: this.opts().today, section: this.opts().sections[0] || '', project: '', notes: '', departmentId: '', lines: [{ item: '', amount: '' }] });
    } catch (err) { this.toast.show(errorMessage(err, 'تعذر التحميل')); }
  }
  delLine(fm: R, i: number) { fm.lines.splice(i, 1); if (!fm.lines.length) fm.lines.push({ item: '', amount: '' }); }
  lineTotal(fm: R) { return fm.lines.reduce((a: number, l: R) => a + (Number(l.amount) || 0), 0).toLocaleString('en-US'); }
  async save() {
    const fm = this.f(); if (!fm) return;
    if (!fm.personId) { this.toast.show(fm.kind === 'equipment' ? 'اختر المعدة / المركبة من القائمة' : 'اختر الشخص من القائمة'); return; }
    const body = { personKind: fm.kind, personId: fm.personId, date: fm.date || undefined, section: fm.section, project: fm.project, notes: fm.notes, departmentId: fm.kind === 'equipment' ? fm.departmentId : undefined, lines: fm.lines.map((l: R) => ({ item: String(l.item || ''), amount: l.amount })) };
    this.busy.set(true);
    try {
      const r: R = await firstValueFrom(fm.id ? this.http.patch(`/api/v1/expenses/${fm.id}`, body) : this.http.post('/api/v1/expenses', body));
      this.f.set(null); this.toast.show('تم الحفظ — الإجمالي ' + money(r.amount));
      await this.load();
    } catch (err) { this.toast.show(errorMessage(err, 'تعذر الحفظ')); }
    finally { this.busy.set(false); }
  }
  private gxHeaders() { return { headers: new HttpHeaders({ 'Idempotency-Key': `gx-${crypto.randomUUID()}` }) }; }
  async gxPanel(k: 'budgets' | 'recurring') {
    if (this.gxExtra() === k) { this.gxExtra.set(''); return; }
    this.gxExtra.set(k);
    if (k === 'budgets') await this.gxBudgetsLoad(); else await this.gxRecLoad();
  }
  async gxBudgetsLoad() { try { this.gxBud.set(await firstValueFrom(this.http.get<R>('/api/v1/general-expenses/budgets', { params: new HttpParams().set('year', String(this.gxbYear)) }))); } catch (err) { this.toast.show(errorMessage(err, 'تعذر تحميل الميزانيات')); } }
  async gxBudgetSave() {
    if (!this.gxbAcc) { this.toast.show('اختر البند'); return; }
    try { this.gxBud.set(await firstValueFrom(this.http.put<R>('/api/v1/general-expenses/budgets', { accountId: this.gxbAcc, year: Number(this.gxbYear), amount: String(this.gxbAmt || '0') }))); this.toast.show('تم حفظ الميزانية'); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذر الحفظ')); }
  }
  async gxRecLoad() { try { this.gxRec.set(await firstValueFrom(this.http.get<R>('/api/v1/general-expenses/recurring'))); } catch (err) { this.toast.show(errorMessage(err, 'تعذر تحميل المتكررة')); } }
  async gxRecSave() {
    const f = this.gxrf(); if (!f) return;
    this.busy.set(true);
    try {
      await firstValueFrom(this.http.post('/api/v1/general-expenses/recurring', { name: f.name, accountId: f.accountId, description: f.description, amount: String(f.amount ?? ''), dayOfMonth: Number(f.dayOfMonth), payMethod: f.payMethod,
        projectId: f.projectId || undefined, creditAccountId: f.payMethod === 'credit' ? f.creditAccountId || undefined : undefined }, this.gxHeaders()));
      this.gxrf.set(null); this.toast.show('تم حفظ المصروف المتكرر'); await this.gxRecLoad();
    } catch (err) { this.toast.show(errorMessage(err, 'تعذر الحفظ')); }
    finally { this.busy.set(false); }
  }
  async gxRecToggle(r: R) { try { await firstValueFrom(this.http.patch(`/api/v1/general-expenses/recurring/${r.id}`, { active: !r.active })); await this.gxRecLoad(); } catch (err) { this.toast.show(errorMessage(err, 'تعذر التغيير')); } }
  async gxRecGenerate() {
    try {
      const r: R = await firstValueFrom(this.http.post('/api/v1/general-expenses/recurring/generate', { month: this.gxrMonth }, this.gxHeaders()));
      this.toast.show(`اتولّد ${r.created.length} مسودة، وتخطّى ${r.skipped.length}${r.failed.length ? `، وفشل ${r.failed.length}` : ''}`);
      await this.gxRecLoad(); await this.gxLoad();
    } catch (err) { this.toast.show(errorMessage(err, 'تعذر التوليد')); }
  }
  gxbRow(): R { return { expenseDate: new Date().toISOString().slice(0, 10), accountId: '', description: '', amount: '', payMethod: 'cash', payAccountId: '' }; }
  gxTreasuries(method: string): R[] { const kind = method === 'bank' ? 'bank' : 'cash'; return (this.gxo()?.treasuries ?? []).filter((t: R) => t.kind === kind); }
  /** الاختيار القديم مايتبعتش لو طريقة الدفع اتغيرت */
  private gxPayAcc(f: R): string | undefined { return f.payMethod !== 'credit' && this.gxTreasuries(f.payMethod).some((t) => t.accountId === f.payAccountId) ? f.payAccountId : undefined; }
  async gxBatchOpen() { if (!this.gxo()) await this.gxLoad(); this.gxbf.set({ rows: [this.gxbRow(), this.gxbRow(), this.gxbRow()] }); }
  async gxBatchSave() {
    const bf = this.gxbf(); if (!bf) return;
    const rows = bf.rows.filter((r: R) => r.accountId || r.description || r.amount);
    if (!rows.length) { this.toast.show('اكتب سطر واحد على الأقل'); return; }
    const items = rows.map((r: R) => ({ expenseDate: r.expenseDate, description: r.description, accountId: r.accountId, payMethod: r.payMethod, payAccountId: this.gxPayAcc(r), docType: 'none', lines: [{ description: r.description, quantity: '1', unitPrice: String(r.amount ?? '') }] }));
    this.busy.set(true);
    try { const r: R = await firstValueFrom(this.http.post('/api/v1/general-expenses/batch', { items }, this.gxHeaders())); this.gxbf.set(null); this.toast.show(`اتحفظ ${r.created} مسودة`); await this.gxLoad(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذر الحفظ — ولا سطر اتحفظ')); }
    finally { this.busy.set(false); }
  }
  async gxToggleTree() { this.gxTreeOn.set(!this.gxTreeOn()); if (this.gxTreeOn()) await this.gxTreeLoad(); }
  async gxTreeLoad() {
    let p = new HttpParams();
    if (this.gxAttn) p = p.set('attention', '1');
    if (this.gxFrom) p = p.set('from', this.gxFrom);
    if (this.gxTo) p = p.set('to', this.gxTo);
    try { this.gxTree.set(await firstValueFrom(this.http.get<R>('/api/v1/general-expenses/tree', { params: p }))); }
    catch (err) { this.gxTree.set(null); this.toast.show(errorMessage(err, 'تعذر تحميل الشجرة')); }
  }
  gxToggleNode(id: string) { const c = new Set(this.gxCollapsed()); if (c.has(id)) c.delete(id); else c.add(id); this.gxCollapsed.set(c); }
  /** صفوف الشجرة المرئية (الأب المطوي بيخبّي أولاده) */
  gxTreeRows(): R[] {
    const out: R[] = []; const col = this.gxCollapsed();
    const walk = (ns: R[]) => { for (const n of ns) { out.push(n); if (!col.has(n.id)) walk(n.children); } };
    walk(this.gxTree()?.roots ?? []);
    return out;
  }
  async gxTreeExport() {
    const t = this.gxTree(); if (!t) return;
    const all: R[] = []; const walk = (ns: R[]) => { for (const n of ns) { all.push(n); walk(n.children); } }; walk(t.roots);
    const head = ['الحساب', 'عدد', 'الملتزم', 'بانتظار الاعتماد', 'معتمد', 'مسودات', 'انتباه'];
    const rows = all.map((n) => [`${'    '.repeat(n.level)}${n.code} — ${n.name}`, n.count, n.committed, n.pending, n.approved, n.draft, n.attention]);
    const b = buildRows(head, rows, [1, 2, 3, 4, 5, 6]);
    await exportReport({ title: `شجرة المصروفات${this.gxFrom || this.gxTo ? ` من ${this.gxFrom || '…'} إلى ${this.gxTo || '…'}` : ''}${this.gxAttn ? ' — يحتاج انتباه' : ''}`, sheet: 'شجرة المصروفات', file: 'شجرة-المصروفات.xlsx', head, rows: b.rows, decimals: b.decimals, total: ['الإجمالي', t.total.count, t.total.committed, t.total.pending, t.total.approved, t.total.draft, t.total.attention], wide: [0] });
  }
  async gxLoad() {
    let p = new HttpParams().set('limit', '50');
    if (this.gxStatus) p = p.set('status', this.gxStatus);
    if (this.gxAttn) p = p.set('attention', '1');
    if (this.gxFrom) p = p.set('from', this.gxFrom);
    if (this.gxTo) p = p.set('to', this.gxTo);
    if (this.gxTreeOn()) void this.gxTreeLoad();
    try {
      if (!this.gxo()) this.gxo.set(await firstValueFrom(this.http.get<R>('/api/v1/general-expenses/options')).catch(() => null));
      this.gx.set(await firstValueFrom(this.http.get<R>('/api/v1/general-expenses', { params: p })));
    }
    catch { this.gx.set(null); }
  }
  /** اختيار نوع الإدخال من الزرار الواحد */
  pickEntry(what: 'cost' | 'expense' | 'batch' | 'recurring' | string) {
    this.gxPick.set(false);
    if (what === 'cost' || what === 'expense') void this.gxOpen(null, what);
    else if (what === 'batch') void this.gxBatchOpen();
    else if (what === 'recurring') { if (this.gxExtra() !== 'recurring') void this.gxPanel('recurring'); }
    else void this.openForm(null, what);
  }
  gxItems(fm: R): R[] {
    const all: R[] = this.gxo()?.items ?? [];
    return fm.cls ? all.filter((i) => (String(i.code).startsWith('5') ? 'cost' : 'expense') === fm.cls) : all;
  }
  gxBranches(fm: R): string[] { return [...new Set<string>(this.gxItems(fm).map((i) => i.group || 'أخرى'))]; }
  gxItem(fm: R): R { return this.gxo()?.items?.find((i: R) => i.accountId === fm.accountId); }
  /** تغيير الفرع بيمسح البند اللي من فرع تاني */
  gxBranchChanged(fm: R) { const it = this.gxItem(fm); if (it && fm.branch && (it.group || 'أخرى') !== fm.branch) fm.accountId = ''; }
  /** بنود المعدات والسيارات: المعدة بتظهر مع البيانات الأساسية، غير كده في «تفاصيل إضافية» */
  gxEquipmentFirst(fm: R): boolean { const it = this.gxItem(fm); return !!it && /معد|مركب|سيار|وقود|سولار|زيوت|إطار|كاوتش|قطع غيار/.test(`${it.group} ${it.name}`); }
  /** تنبيه بس — السيرفر هو اللي بيرفض */
  bidBond(text: string): boolean { return /تأمين\s+(ال)?(ابتدائ[يى]|مناقص[ةه]|عطاء|مزايد[ةه])/.test(text || '') && !/مصاريف|مصروف|عمول[ةه]|رسوم|أتعاب/.test(text); }
  gxGroups(fm: R): { name: string; items: R[] }[] {
    const out: { name: string; items: R[] }[] = [];
    const q = String(fm.search || '').trim();
    for (const i of this.gxItems(fm).filter((x) => (!fm.branch || (x.group || 'أخرى') === fm.branch) && (!q || `${x.code} ${x.name}`.includes(q)))) { const name = i.group || 'أخرى'; const g = out.find((x) => x.name === name); if (g) g.items.push(i); else out.push({ name, items: [i] }); }
    return out;
  }
  /** المبلغ الواحد = بند واحد بكمية 1؛ الإجمالي بيتحسب على السيرفر */
  gxToggleDetail(fm: R) {
    if (!fm.detailed) fm.lines = [{ description: fm.description, quantity: '1', unit: '', unitPrice: fm.amount, discount: '0' }];
    else if (fm.lines.length > 1) { this.toast.show('امسح البنود الزيادة الأول'); return; }
    else fm.amount = fm.lines[0].unitPrice;
    fm.detailed = !fm.detailed;
  }
  async gxOpen(cur: R | null, cls = '') {
    try {
      if (!this.gxo()) this.gxo.set(await firstValueFrom(this.http.get<R>('/api/v1/general-expenses/options')));
      const o = this.gxo();
      this.gxd.set(null);
      this.gxf.set(cur
        ? { id: cur.id, rev: cur.rev, accountId: cur.accountId, equipmentId: cur.equipmentId || '', boqItemId: cur.boqItemId || '', search: '', branch: o.items.find((i: R) => i.accountId === cur.accountId)?.group || '', expenseDate: cur.expenseDate, costCenterId: cur.costCenterId || '', payMethod: cur.payMethod, payAccountId: cur.payAccountId || '', creditAccountId: cur.creditAccountId || '', dueDate: cur.dueDate || '', prepaid: !!cur.prepaidMonths, split: !!cur.allocations, allocs: (cur.allocations?.rows ?? []).map((a: R) => ({ projectId: a.projectId, amount: a.amount })), prepaidMonths: cur.prepaidMonths || 12, prepaidFrom: cur.prepaidFrom || '', partyName: cur.partyName, docType: cur.docType, externalRef: cur.externalRef, description: cur.description, notes: cur.notes, detailed: true, amount: '', extra: !!(cur.prepaidMonths || cur.allocations || cur.partyName || cur.externalRef || cur.notes), lines: cur.lines.map((l: R) => ({ description: l.description, quantity: l.quantity, unit: l.unit, unitPrice: l.unitPrice, discount: l.discount })) }
        : { id: null, rev: 0, cls, branch: '', search: '', equipmentId: '', boqItemId: '', accountId: '', expenseDate: new Date().toISOString().slice(0, 10), costCenterId: '', payMethod: o.payMethods[0]?.code || 'cash', payAccountId: '', creditAccountId: '', dueDate: '', prepaid: false, split: false, allocs: [{ projectId: '', amount: '' }], prepaidMonths: 12, prepaidFrom: '', partyName: '', docType: 'none', externalRef: '', description: '', notes: '', detailed: false, amount: '', extra: false, lines: [{ description: '', quantity: '1', unit: '', unitPrice: '', discount: '0' }] });
      void this.gxLoadBoq(this.gxf()!);
    } catch (err) { this.toast.show(errorMessage(err, 'تعذر التحميل')); }
  }
  /** البند المختار قابل للتقسيم على مشروعات (من خصائص البند) والمدفوع مقدماً مايتوزعش */
  gxSplittable(fm: R) { return !fm.prepaid && !!this.gxo()?.items?.find((i: R) => i.accountId === fm.accountId)?.splittable; }
  /** بنود مقايسة مشروع مركز التكلفة المختار (لو عنده صلاحية التكاليف؛ غير كده القايمة فاضية) */
  readonly gxBoq = signal<R[]>([]);
  async gxLoadBoq(fm: R): Promise<void> {
    const pid = (this.gxo()?.costCenters ?? []).find((c: R) => c.id === fm.costCenterId)?.projectId;
    this.gxBoq.set([]);
    if (!pid) return;
    try { this.gxBoq.set((await firstValueFrom(this.http.get<R>(`/api/v1/project-cost/boq?projectId=${encodeURIComponent(pid)}`))).items); } catch { this.gxBoq.set([]); }
  }
  gxProjects(): R[] { const seen = new Set<string>(); return (this.gxo()?.costCenters ?? []).filter((c: R) => c.kind === 'project' && c.projectId && !seen.has(c.projectId) && seen.add(c.projectId)).map((c: R) => ({ projectId: c.projectId, name: c.name })); }
  gxDelLine(fm: R, i: number) { fm.lines.splice(i, 1); if (!fm.lines.length) fm.lines.push({ description: '', quantity: '1', unit: '', unitPrice: '', discount: '0' }); }
  async gxSave() {
    const fm = this.gxf(); if (!fm) return;
    if (!fm.accountId) { this.toast.show('اختر بند المصروف'); return; }
    if (!String(fm.description || '').trim()) { this.toast.show('اكتب البيان'); return; }
    if (!fm.detailed && !String(fm.amount ?? '').trim()) { this.toast.show('اكتب المبلغ'); return; }
    const body: R = { expenseDate: fm.expenseDate, description: fm.description, accountId: fm.accountId, costCenterId: fm.split ? undefined : fm.costCenterId || undefined, equipmentId: fm.equipmentId || undefined, boqItemId: fm.split ? undefined : fm.boqItemId || undefined, payMethod: fm.payMethod, payAccountId: this.gxPayAcc(fm),
      creditAccountId: fm.payMethod === 'credit' ? fm.creditAccountId || undefined : undefined, dueDate: fm.payMethod === 'credit' ? fm.dueDate || undefined : undefined,
      partyName: fm.partyName, docType: fm.docType, externalRef: fm.externalRef, notes: fm.notes,
      allocations: fm.split ? fm.allocs.filter((a: R) => a.projectId || a.amount).map((a: R) => ({ projectId: a.projectId, amount: String(a.amount ?? '') })) : undefined,
      prepaidMonths: fm.prepaid ? Number(fm.prepaidMonths) : undefined, prepaidFrom: fm.prepaid ? fm.prepaidFrom || undefined : undefined,
      lines: (fm.detailed ? fm.lines : [{ description: fm.description, quantity: '1', unit: '', unitPrice: fm.amount, discount: '0' }]).map((l: R) => ({ description: String(l.description || ''), quantity: String(l.quantity ?? ''), unit: String(l.unit || ''), unitPrice: String(l.unitPrice ?? ''), discount: String(l.discount || '0') })) };
    this.busy.set(true);
    try {
      const r: R = await firstValueFrom(fm.id ? this.http.patch(`/api/v1/general-expenses/${fm.id}`, { ...body, rev: fm.rev }) : this.http.post('/api/v1/general-expenses', body, this.gxHeaders()));
      this.gxf.set(null); this.toast.show('تم الحفظ كمسودة — الإجمالي ' + money(r.total));
      await this.gxShow(r.id); await this.gxLoad();
    } catch (err) { this.toast.show(errorMessage(err, 'تعذر الحفظ')); }
    finally { this.busy.set(false); }
  }
  gxView(id: string) { void this.gxShow(id); }
  private async gxShow(id: string) {
    try {
      this.gxd.set(await firstValueFrom(this.http.get<R>(`/api/v1/general-expenses/${id}`)));
      this.gxp.set(await firstValueFrom(this.http.get<R>(`/api/v1/general-expenses/${id}/preview`)).catch(() => null));
    } catch (err) { this.toast.show(errorMessage(err, 'المصروف غير موجود')); }
  }
  async gxSetLimit() {
    const cur = this.gxo()?.approvalLimit ?? '0';
    const v = prompt('أي مصروف بالمبلغ ده أو أكتر يعتمده المدير المالي (أو الأدمن) بس. اكتب 0 لإلغاء الحد:', cur === '0.000000' ? '0' : cur);
    if (v === null) return;
    try {
      const r: R = await firstValueFrom(this.http.put('/api/v1/general-expenses/approval-limit', { limit: v.trim() || '0' }));
      this.gxo.set({ ...this.gxo(), approvalLimit: r.approvalLimit }); this.toast.show('تم حفظ الحد'); await this.gxLoad();
    } catch (err) { this.toast.show(errorMessage(err, 'تعذر الحفظ')); }
  }
  async gxPay(x: R) {
    if (!String(this.gxpay.amount || '').trim()) { this.toast.show('اكتب مبلغ السداد'); return; }
    this.busy.set(true);
    try {
      await firstValueFrom(this.http.post(`/api/v1/general-expenses/${x.id}/payments`, { payDate: this.gxpay.payDate, amount: String(this.gxpay.amount), payMethod: this.gxpay.payMethod, payAccountId: this.gxPayAcc(this.gxpay), reference: this.gxpay.reference || undefined }, this.gxHeaders()));
      this.gxpay = { ...this.gxpay, amount: '', reference: '' };
      this.toast.show('تم تسجيل الدفعة'); await this.gxShow(x.id); await this.gxLoad();
    } catch (err) { this.toast.show(errorMessage(err, 'تعذر تسجيل الدفعة')); }
    finally { this.busy.set(false); }
  }
  async gxPayCancel(x: R, r: R) {
    const reason = (prompt('سبب إلغاء الدفعة (إجباري) — الرقم بيفضل محجوز:') || '').trim();
    if (reason.length < 3) { if (reason) this.toast.show('اكتب سبب أوضح'); return; }
    this.busy.set(true);
    try {
      await firstValueFrom(this.http.post(`/api/v1/general-expenses/${x.id}/payments/${r.id}/cancel`, { rev: r.rev, reason }, this.gxHeaders()));
      this.toast.show('تم إلغاء الدفعة'); await this.gxShow(x.id); await this.gxLoad();
    } catch (err) { this.toast.show(errorMessage(err, 'تعذر الإلغاء')); }
    finally { this.busy.set(false); }
  }
  async gxAct(x: R, act: 'submit' | 'approve' | 'reject' | 'cancel') {
    let reason: string | undefined;
    if (act === 'reject' || act === 'cancel') {
      reason = (prompt(act === 'reject' ? 'سبب الرفض (إجباري):' : 'سبب الإلغاء (إجباري) — الرقم بيفضل محجوز:') || '').trim();
      if (reason.length < 3) { if (reason) this.toast.show('اكتب سبب أوضح'); return; }
    }
    this.busy.set(true);
    try {
      await firstValueFrom(this.http.post(`/api/v1/general-expenses/${x.id}/${act}`, { rev: x.rev, reason }, this.gxHeaders()));
      this.toast.show({ submit: 'اتبعت للاعتماد', approve: 'تم الاعتماد', reject: 'تم الرفض', cancel: 'تم الإلغاء' }[act]);
      await this.gxShow(x.id); await this.gxLoad();
    } catch (err) { this.toast.show(errorMessage(err, 'تعذر تنفيذ العملية')); }
    finally { this.busy.set(false); }
  }
  itemRows() { return (this.opts()?.items ?? []).map((x: string) => ({ orig: x, val: x })); }
  async itemOp(m: R, op: 'add' | 'remove' | 'rename', label: string, to?: string) {
    if (!String(label || '').trim() || (op === 'rename' && !String(to || '').trim())) return;
    try {
      const r: R = await firstValueFrom(this.http.post('/api/v1/expenses/items', { kind: m.kind, op, label, to }));
      this.opts.set({ ...this.opts(), items: r.items });
      this.mgr.set({ ...m, add: op === 'add' ? '' : m.add, rows: this.itemRows() });
      this.toast.show(op === 'add' ? 'تمت الإضافة' : op === 'remove' ? 'تم الحذف' : 'تم الحفظ');
      if (op === 'rename') await this.load();
    } catch (err) { this.toast.show(errorMessage(err, 'تعذر الحفظ')); }
  }
  async view(id: string) {
    try { this.det.set(await firstValueFrom(this.http.get<R>(`/api/v1/expenses/${id}`))); }
    catch (err) { this.toast.show(errorMessage(err, 'المصروف غير موجود')); }
  }
  async cancelExp(e: R) {
    const reason = (prompt('سبب إلغاء المصروف (إجباري) — هيروح السلة ومتسجل في المراجعة:') || '').trim();
    if (reason.length < 3) { if (reason) this.toast.show('اكتب سبب أوضح'); return; }
    this.busy.set(true);
    try { await firstValueFrom(this.http.post(`/api/v1/expenses/${e.id}/cancel`, { reason })); this.toast.show('تم الإلغاء'); await this.load(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذر الإلغاء')); }
    finally { this.busy.set(false); }
  }
  async setLimit() {
    const cur = this.cx()?.threshold ?? '0';
    const v = prompt('أي مصروف من المبلغ ده فما فوق لازم له مرفق (إيصال أو فاتورة). اكتب 0 لإلغاء الحد:', cur);
    if (v === null) return;
    try { await firstValueFrom(this.http.post('/api/v1/expenses/settings', { attachThreshold: v.trim() || '0' })); this.toast.show('تم حفظ الحد'); await this.loadCenter(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذر الحفظ')); }
  }
  async del(id: string) {
    if (!confirm('حذف المصروف؟')) return;
    this.busy.set(true);
    try { await firstValueFrom(this.http.delete(`/api/v1/expenses/${id}`)); this.toast.show('تم الحذف'); await this.load(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذر الحذف')); }
    finally { this.busy.set(false); }
  }
  async openAdmin() { await this.loadOpts(this.newKind); this.adm.set({ kind: this.newKind }); }
  async admKind(k: string) { await this.loadOpts(k); }
  secOpen(op: 'add' | 'rename' | 'delete') {
    const list = this.opts()?.sections ?? [];
    if (op !== 'add' && !list.length) { this.toast.show(op === 'rename' ? 'لا أقسام — أضف قسماً أولاً' : 'لا أقسام'); return; }
    this.sec.set({ op, name: op === 'add' ? '' : list[0], to: '', tab: TAB_OF[this.adm()?.kind || 'worker'] });
  }
  async secSave() {
    const s = this.sec(); if (!s) return;
    if (!String(s.name || '').trim() || (s.op === 'rename' && !String(s.to || '').trim())) { this.toast.show('أدخل الاسم'); return; }
    if (s.op === 'delete' && !confirm('حذف القسم؟')) return;
    this.busy.set(true);
    try { await firstValueFrom(this.http.post('/api/v1/expenses/sections', { tab: s.tab, op: s.op, name: s.name, to: s.to || undefined })); this.sec.set(null); this.toast.show('تم'); await this.load(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذر الحفظ')); }
    finally { this.busy.set(false); }
  }
  async exportXlsx() {
    let p = new HttpParams().set('limit', '200');
    for (const [k, v] of [['kind', this.ckind], ['q', this.cq], ['project', this.cproj], ['from', this.cfrom], ['to', this.cto], ['posted', this.cposted], ['attached', this.cattached], ['missing', this.cmissing], ['section', this.csection]] as const) if (v) p = p.set(k, v);
    try {
      const r: R = await firstValueFrom(this.http.get<R>('/api/v1/expenses/center', { params: p }));
      const head = ['التاريخ', 'الفئة', 'الاسم', 'البند', 'المبلغ', 'المشروع', 'القسم', 'الدفتر', 'البيان'];
      const rows = r.rows.map((e: R) => [e.date, e.kindLabel, e.name, e.type, e.amount, e.project, e.section, e.journal || 'غير مرحَّل', e.notes]);
      const b = buildRows(head, rows, [4]);
      await exportReport({ title: 'مصاريف', sheet: 'مصاريف', file: 'مصاريف.xlsx', head, rows: b.rows, decimals: b.decimals, wide: [2, 3, 8] });
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر التصدير')); }
  }
  print() { window.print(); }
  /** exportExpenseExcel: مصروف واحد ببنوده */
  async exportOne(id: string) {
    try {
      const e: R = await firstValueFrom(this.http.get<R>(`/api/v1/expenses/${id}`));
      await exportReport({ title: `مصروف — ${e.name} — ${e.date}`, sheet: 'مصروف', file: `مصروف-${e.date || id}.xlsx`, head: ['البند', 'المبلغ'], rows: (e.lines.length ? e.lines : [{ item: e.type, amount: e.amount }]).map((l: R) => [l.item, l.amount]), total: ['الإجمالي', e.amount], wide: [0] });
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر التصدير')); }
  }
}
