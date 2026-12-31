import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { DocLink, ledgerLink } from '../core/doc-links';
import { fmtDate } from '../core/legacy-format';
import { formatCost } from '../core/money';
import { NavService } from '../core/nav.service';
import { payExtra } from '../core/pay-check';

import { buildRows, exportReport } from '../core/report-export';
import { AskService } from '../core/ask.service';
import { errorMessage, SessionService } from '../core/session.service';
import { LegacyToast } from './legacy-toast';
import { money } from './supplier-extras.shared';
import { AttachmentsPanelComponent } from './attachments-panel.component';
import { RecordFilesComponent } from './record-files.component';
import { uploadAll } from '../core/document-files';
import { MbOption, MbSelectComponent } from './mb-select.component';
import { SourceBarComponent } from './source-bar.component';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;
interface Tab { id: string; label: string; codes?: string }
const EXPENSE_TABS: Tab[] = [
  { id: 'all', label: 'الكل', codes: '6' }, { id: 'office', label: 'المكتب والإدارية', codes: '612,613' }, { id: 'payroll', label: 'الرواتب ومنافع الإدارة', codes: '611' },
  { id: 'tenders', label: 'المناقصات والتسويق', codes: '62' }, { id: 'finance', label: 'تمويلية وأخرى', codes: '64,65' }, { id: 'recurring', label: 'المصروفات الدورية' },
];
export const COST_TABS: Tab[] = [{ id: 'projects', label: 'تكلفة وربحية المشاريع والتشغيل' }, { id: 'budget', label: 'الموازنة مقابل الفعلي' }];
const COST_DOC_TABS: Tab[] = [...COST_TABS, { id: 'gx', label: 'سندات التكاليف (المجموعة 5)', codes: '5' }, { id: 'custody', label: 'عُهد المواقع والمشرفين' }];

/** سندات المصروفات (المجموعة 6)، ونفس المكوّن جوه /costs لسندات تكاليف المواقع (المجموعة 5) وعُهدها. */
@Component({
  selector: 'app-expenses',
  imports: [FormsModule, RouterLink, AttachmentsPanelComponent, RecordFilesComponent, MbSelectComponent, SourceBarComponent],
  styles: [`
    /* نافذة الإضافة: 4 صفوف ظاهرة كلها (الشبكة والحقول من شكل نوافذ البرنامج) */
    .gx-row { margin-bottom: 12px; }
    .gx-f { display: flex; flex-direction: column; gap: 6px; font-size: 13px; font-weight: 700; color: var(--ink); min-width: 0; }
    @media (max-width: 560px) { .modal .modal-body .form-grid.gx-row { grid-template-columns: minmax(0, 1fr) !important; } }
    .gx-amt { display: flex; gap: 6px; align-items: center; } .gx-amt .input { flex: 1; min-width: 0; } .gx-amt .btn { white-space: nowrap; flex: none; }
    .gx-quiet { display: flex; flex-wrap: wrap; gap: 8px 18px; align-items: center; margin-bottom: 12px; font-size: 13px; color: var(--ink-soft); }
    .gx-quiet label { display: inline-flex; flex-direction: row; gap: 6px; align-items: center; }
    .gx-quiet input[type=checkbox] { width: 15px; height: 15px; min-height: 0; } .gx-quiet .input { width: auto; max-width: 150px; }
    .gx-box { margin-bottom: 12px; }
    .gx-hint { margin: 0 0 12px; font-size: 12.5px; } .gx-hint .btn { margin-inline-start: 8px; }
    .gx-tip { padding: 10px 16px; border: 1px solid #d8cdaf; border-inline-start: 5px solid #b08a2e; border-radius: 12px; background: #faf5e6; line-height: 1.8; }
    .gx-tip.alert-danger { border-color: #d98a8a; border-inline-start-color: #8e2626; background: #fbeaea; color: #8e2626; }
    #gxModal .modal-footer .btn:disabled { opacity: .45; cursor: not-allowed; }
    .gx-from { font-size: 11.5px; margin-top: 3px; } #btnGxLimit { margin-inline-start: 8px; }
    .filters-bar .gx-check { display: flex; flex-direction: row !important; align-items: center; gap: 6px; flex: 0 0 auto !important; width: auto !important; min-width: 0 !important; height: 40px; white-space: nowrap; }
    .filters-bar .gx-check input { width: 16px !important; height: 16px !important; min-height: 0 !important; }
    .gxt-toggle { margin-inline-end: 6px; }
    .gx-custody { margin-bottom: 18px; } .gx-custody-head { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; margin-bottom: 8px; }
    .gx-head { display: grid; grid-template-columns: 2fr 80px 80px 110px 90px 36px; gap: 6px; font-size: 12px; color: var(--ink-soft); margin-bottom: 4px; }
    .gxb-wrap { overflow-x: auto; }
    .gxb-row { display: grid; grid-template-columns: 130px 1.6fr 1.5fr 110px 1.8fr 36px; gap: 6px; align-items: center; margin-bottom: 6px; }
    .gxb-row.gxb-cost { grid-template-columns: 130px 1.6fr 1.3fr 1.4fr 110px 1.9fr 36px; }
    .gxb-head { font-size: 12px; color: var(--ink-soft); }
    @media (max-width: 760px) {
      .gxb-head { display: none; }
      .gxb-row, .gxb-row.gxb-cost { grid-template-columns: 1fr 1fr; padding-bottom: 10px; margin-bottom: 10px; border-bottom: 1px dashed #d8cdb4; }
    }
  `],
  template: `
    <div [class.page]="side() === 'expense'" id="expensesPage">
      @if (error()) { <div class="alert alert-danger" id="expError">{{ error() }}</div> }
      @if (d(); as d) {
          @if (side() === 'expense') {
          <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
            <div><h2 class="page-title" style="margin:0;">المصروفات</h2><p class="page-sub" style="margin:4px 0 0;">مصروفات الشركة والإدارة (المجموعة 6)</p></div>
            <div class="btn-row page-header-actions">
              @if (tab() !== 'recurring') { <button type="button" class="btn btn-outline btn-sm" id="expExport" (click)="exportGx()">تصدير Excel</button> }
              <button type="button" class="btn btn-primary" id="btnAddGx" [disabled]="!d.can.add" (click)="addNew()">+ إضافة مصروف</button>
            </div>
          </div>
          }
          <div class="tk-tabs" role="tablist">
            @for (t of tabs(); track t.id) { <button type="button" role="tab" class="btn btn-sm" [id]="'expTab-' + t.id" [attr.aria-selected]="tab() === t.id" [class.btn-primary]="tab() === t.id" [class.btn-outline]="tab() !== t.id" (click)="showTab(t.id)">{{ t.label }}</button> }
          </div>

          @if (codes()) {
          @if (gx(); as g) {
            <div class="stats-row" id="gxStats">
              <div class="stat-card debt"><div class="num" id="gxSum">{{ money(g.cards.sum) }}</div><div class="lbl">{{ side() === 'cost' ? 'إجمالي السندات' : 'إجمالي المصروفات' }} ({{ g.cards.count }})</div></div>
              <div class="stat-card"><div class="num" id="gxPending">{{ g.cards.pending }}</div><div class="lbl">بانتظار الاعتماد</div></div>
              <div class="stat-card"><div class="num" id="gxUnposted">{{ g.cards.unposted }}</div><div class="lbl">معتمد ولسه مش مرحَّل</div></div>
              <div class="stat-card"><div class="num" id="gxNoFiles">{{ g.cards.noFiles }}</div><div class="lbl">من غير مرفق</div></div>
            </div>
            <div class="filters-bar filters-bar-inline" style="margin-bottom:10px;">
              <input type="search" class="input" id="gxQ" placeholder="بحث بالرقم أو البيان أو الجهة…" [(ngModel)]="gxQ" (keydown.enter)="gxLoad()" />
              <select class="input" id="gxStatusF" style="width:auto;" [(ngModel)]="gxStatus" (ngModelChange)="gxLoad()"><option value="">كل الحالات</option><option value="مسودة">مسودة</option><option value="بانتظار الاعتماد">بانتظار الاعتماد</option><option value="معتمد">معتمد</option><option value="مرفوض">مرفوض</option><option value="ملغي">ملغي</option></select>
              <label style="font-size:13px;">من <input class="input gx-date" type="date" id="gxFrom" [attr.data-text]="dateText(gxFrom)" [(ngModel)]="gxFrom" (ngModelChange)="gxLoad()" /></label>
              <label style="font-size:13px;">إلى <input class="input gx-date" type="date" id="gxTo" [attr.data-text]="dateText(gxTo)" [(ngModel)]="gxTo" (ngModelChange)="gxLoad()" /></label>
              <label class="gx-check" style="font-size:13px;"><input type="checkbox" id="gxAttn" [(ngModel)]="gxAttn" (ngModelChange)="gxLoad()" /> يحتاج انتباه</label>
              <button type="button" class="btn btn-outline btn-sm" id="btnGxTree" (click)="gxToggleTree()">{{ gxTreeOn() ? 'عرض جدول' : '🌳 عرض شجري' }}</button>
              <button type="button" class="btn btn-outline btn-sm" id="btnGxBudgets" (click)="gxPanel('budgets')">الميزانيات</button>
              <button type="button" class="btn btn-outline btn-sm" id="btnGxBatch" (click)="gxBatchOpen()">إدخال مجمّع</button>
            </div>
            <p class="page-sub" style="margin:0 0 8px;font-size:12px;">مسودات: <span id="gxDrafts">{{ g.cards.drafts }}</span> · معتمد: <span id="gxApproved">{{ g.cards.approved }} ({{ money(g.cards.approvedSum) }})</span>
              @if (gxo(); as go) { · <span id="gxLimitInfo">حد المدير المالي: {{ go.approvalLimit === '0.000000' ? 'مفيش' : money(go.approvalLimit) }}</span> @if (go.canSetLimit) { <button type="button" class="btn btn-outline btn-sm" id="btnGxLimit" (click)="gxSetLimit()">⚙ حد الاعتماد</button> } }</p>
            @if (gxExtra() === 'budgets') {
              <div id="gxBudgetsPanel" style="margin-bottom:14px;">
                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px;"><strong>ميزانيات البنود لسنة</strong><input class="input" id="gxbYear" type="number" style="width:90px;" [(ngModel)]="gxbYear" (ngModelChange)="gxBudgetsLoad()" />
                  @if (gxo()?.canSetLimit) { <select class="input" id="gxbAcc" style="width:auto;" [(ngModel)]="gxbAcc"><option value="">— البند —</option>@for (i of listItems(); track i.accountId) { <option [value]="i.accountId">{{ i.code }} — {{ i.name }}</option> }</select><input class="input" id="gxbAmt" type="number" min="0" step="any" placeholder="الميزانية" style="width:130px;" [(ngModel)]="gxbAmt" /><button type="button" class="btn btn-outline btn-sm" id="btnGxbSave" (click)="gxBudgetSave()">حفظ</button> }</div>
                <div class="table-wrap"><table class="data-table" id="gxBudgetsTable"><thead><tr><th>البند</th><th>الميزانية</th><th>الملتزم</th><th>المتبقي</th></tr></thead><tbody>
                  @for (b of gxBudRows(); track b.accountId) { <tr [attr.data-acc]="b.code"><td>{{ b.code }} — {{ b.name }}</td><td>{{ money(b.budget) }}</td><td>{{ money(b.used) }}</td><td [style.color]="b.over ? 'var(--debt)' : 'inherit'">{{ money(b.remaining) }}@if (b.over) { <span class="badge"> متعدّية</span> }</td></tr> } @empty { <tr><td colspan="4" style="text-align:center;color:var(--ink-soft);">مفيش ميزانيات للسنة دي</td></tr> }
                </tbody></table></div>
              </div>
            }
            @if (gxTreeOn() && gxTree(); as tr) {
              <div id="gxTreePanel" style="margin-bottom:14px;">
                <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
                  <span class="badge badge-ok" id="gxtCommitted">الملتزم: {{ money(tr.total.committed) }}</span><span class="badge" id="gxtPending">بانتظار الاعتماد: {{ money(tr.total.pending) }}</span><span class="badge" id="gxtApproved">معتمد: {{ money(tr.total.approved) }}</span>@if (ledgerOn()) { <span class="badge" id="gxtLedger">من القيود: {{ money(tr.total.ledger) }}</span> }<span class="badge" id="gxtDraft">مسودات: {{ money(tr.total.draft) }}</span><span class="badge" id="gxtAttn" style="color:var(--debt);">يحتاج انتباه: {{ tr.total.attention }}</span>
                  <button type="button" class="btn btn-outline btn-sm" id="btnGxTreeXlsx" (click)="gxTreeExport()">⬇ Excel بالشجرة</button>
                </div>
                <div class="table-wrap"><table class="data-table" id="gxTreeTable">
                  <thead><tr><th>الحساب</th><th>عدد</th><th>الملتزم</th><th>بانتظار الاعتماد</th><th>معتمد</th>@if (ledgerOn()) { <th>من القيود</th> }<th>مسودات</th><th>انتباه</th></tr></thead>
                  <tbody>
                    @for (n of gxTreeRows(); track n.id) {
                      <tr [attr.data-acc]="n.code" [style.font-weight]="n.leaf ? 400 : 700">
                        <td [style.padding-right.px]="8 + n.level * 18">@if (!n.leaf) { <button type="button" class="icon-btn gxt-toggle" [attr.data-code]="n.code" (click)="gxToggleNode(n.id)">{{ gxCollapsed().has(n.id) ? '▸' : '▾' }}</button> }{{ n.code }} — {{ n.name }}</td>
                        <td>{{ n.count }}</td><td>{{ money(n.committed) }}</td><td>{{ money(n.pending) }}</td><td>{{ money(n.approved) }}</td>@if (ledgerOn()) { <td>{{ money(n.ledger) }}</td> }<td>{{ money(n.draft) }}</td><td>{{ n.attention || '' }}</td>
                      </tr>
                    } @empty { <tr><td colspan="8" style="text-align:center;color:var(--ink-soft);">مفيش حركة في الفترة دي</td></tr> }
                  </tbody>
                </table></div>
              </div>
            }
            @if (!gxTreeOn()) { <app-source-bar id="gxSources" [sources]="g.sources?.length > 1 ? g.sources : []" [picked]="gxSrc" [fmt]="money" (pick)="gxSrc = $event; gxLoad()" />
            <div class="table-wrap"><table class="data-table" id="gxTable">
              <thead><tr><th>الرقم</th><th>التاريخ</th><th>البند</th><th>البيان</th><th>مركز التكلفة</th><th>الدفع</th><th>الإجمالي</th><th>الحالة</th><th>الدفتر</th><th></th></tr></thead>
              <tbody>
                @for (r of g.rows; track r.id) {
                  <tr [attr.data-gx]="r.ledger ? null : r.id" [attr.data-ledger]="r.ledger ? r.id : null">
                    <td>{{ r.ledger ? '—' : r.code || 'مسودة' }}</td><td>{{ fmtDate(r.expenseDate) }}</td><td>{{ r.accountCode }} — {{ r.accountName }}</td><td>{{ r.description }}</td><td>{{ r.costCenterName || '—' }}</td><td>{{ r.payMethodLabel || '—' }}</td>
                    <td><strong>{{ money(r.total) }}</strong></td>
                    <td><span class="badge gx-status" [class.badge-ok]="r.status === 'معتمد'">{{ r.status }}</span>@if (r.rejectReason) { <div style="font-size:11px;color:var(--debt);">{{ r.rejectReason }}</div> }
                      @if (r.ledger) { <div class="gx-from">@if (srcLink(r); as l) { <a class="gx-src" [routerLink]="l.path" [queryParams]="l.queryParams">{{ r.sourceLabel }}</a> } @else { {{ r.sourceLabel }} }</div> }</td>
                    <td>@if (r.journal) { <span class="badge badge-ok">{{ r.journal.number }}</span> } @else { <span style="color:var(--ink-soft);">—</span> }</td>
                    <td>@if (!r.ledger) { <div class="row-actions"><button type="button" class="icon-btn gx-view" [attr.data-id]="r.id" title="فتح" (click)="gxView(r.id)">👁️</button></div> }</td>
                  </tr>
                } @empty { <tr><td colspan="10" style="text-align:center;color:var(--ink-soft);">{{ side() === 'cost' ? 'مفيش سندات تكاليف لسه' : 'مفيش مصروفات في التبويب ده لسه' }}</td></tr> }
              </tbody>
            </table></div>
            @if (g.rows.length < g.total) { <div class="btn-row" style="justify-content:center;margin-top:10px;"><button type="button" class="btn btn-outline btn-sm" id="btnGxMore" (click)="gxMore()">عرض المزيد (معروض {{ g.rows.length }} من {{ g.total }})</button></div> } }
          } @else { <p>لسه بتتحمّل، أو مفيش صلاحية لعرض السندات…</p> }
          }

          @if (tab() === 'custody') {
            @if (custodies(); as cs) {
              @for (c of cs; track c.accountId) {
                <div class="gx-custody" [attr.data-custody]="c.accountCode">
                  <div class="gx-custody-head"><strong>{{ c.name }}</strong><span>{{ c.custodian || 'من غير مسؤول' }} · {{ c.accountCode }}</span></div>
                  <div class="stats-row">
                    <div class="stat-card"><div class="num">{{ money(c.balance) }}</div><div class="lbl">الرصيد المرحَّل</div></div>
                    <div class="stat-card"><div class="num">{{ money(c.pending) }}</div><div class="lbl">ملتزم بيه ولسه مترحّلش</div></div>
                    <div class="stat-card"><div class="num gx-cust-avail">{{ money(c.available) }}</div><div class="lbl">المتاح</div></div>
                  </div>
                  <div class="btn-row" style="margin-bottom:8px;">
                    @if (d.can.add) { <button type="button" class="btn btn-outline btn-sm gx-cust-spend" (click)="spendFrom(c.accountId)">مصروف من العُهدة</button> }
                    @if (canTreasury) { <a class="btn btn-outline btn-sm" routerLink="/accounting/treasury">تغذية أو رد العُهدة (سند تحويل)</a> }
                  </div>
                  <div class="table-wrap"><table class="data-table"><thead><tr><th>التاريخ</th><th>القيد</th><th>داخل</th><th>خارج</th></tr></thead>
                    <tbody>@for (l of c.lines; track $index) { <tr><td>{{ fmtDate(l.date) }}</td><td>{{ l.number }}</td><td>{{ money(l.debit) }}</td><td>{{ money(l.credit) }}</td></tr> } @empty { <tr><td colspan="4" style="text-align:center;color:var(--ink-soft);">مفيش حركة مرحَّلة لسه</td></tr> }</tbody></table></div>
                </div>
              } @empty {
                <p id="gxNoCustody">مفيش عُهد معرّفة. العُهدة خزنة من نوع «عُهدة» باسم المسؤول عنها. @if (canTreasury) { <a routerLink="/accounting/treasury">عرّف عُهدة من شاشة الخزائن</a> }</p>
              }
            } @else { <p>{{ custodyError() || 'جاري التحميل…' }}</p> }
          }

            @if (tab() === 'recurring') {
              <div id="gxRecurringPanel" style="margin-bottom:14px;">
                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px;"><strong>مصروفات متكررة</strong>
                  <input class="input" id="gxrMonth" type="month" style="width:auto;" [(ngModel)]="gxrMonth" /><button type="button" class="btn btn-outline btn-sm" id="btnGxrGen" (click)="gxRecGenerate()">ولّد مسودات الشهر</button><button type="button" class="btn btn-primary btn-sm" id="btnGxrNew" (click)="gxrf.set({ name: '', accountId: '', description: '', amount: '', dayOfMonth: 1, payMethod: 'cash', creditAccountId: '', partyName: '' })">+ متكرر</button></div>
                <div class="table-wrap"><table class="data-table" id="gxRecurringTable"><thead><tr><th>الاسم</th><th>البند</th><th>المبلغ</th><th>اليوم</th><th>آخر شهر</th><th>الحالة</th><th></th></tr></thead><tbody>
                  @for (r of gxRec()?.rows ?? []; track r.id) { <tr [attr.data-rec]="r.id"><td>{{ r.name }}</td><td>{{ r.accountCode }} — {{ r.accountName }}</td><td>{{ money(r.amount) }}</td><td>{{ r.dayOfMonth }}</td><td>{{ monthText(r.lastMonth) }}</td><td>{{ r.active ? 'شغّال' : 'موقوف' }}</td><td><button type="button" class="btn btn-outline btn-sm gxr-toggle" (click)="gxRecToggle(r)">{{ r.active ? 'إيقاف' : 'تشغيل' }}</button></td></tr> } @empty { <tr><td colspan="7" style="text-align:center;color:var(--ink-soft);">مفيش مصروفات متكررة</td></tr> }
                </tbody></table></div>
              </div>
            }

      } @else if (!error()) { <p>جاري التحميل…</p> }
    </div>

      @if (gxf(); as fm) {
      <div class="modal-overlay" id="gxModal">
        <div class="modal" style="max-width:960px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>{{ fm.id ? 'تعديل' : 'إضافة' }} {{ side() === 'cost' ? 'تكلفة' : 'مصروف' }}</h3><button type="button" class="modal-close" (click)="gxf.set(null)">×</button></div>
          <div class="modal-body">
            <div class="form-grid gx-row" id="gxRow1">
              <div class="gx-f"><span>البند *</span><mb-select inputId="gxAccount" [search]="true" ariaLabel="البند" placeholder="اختر البند (اكتب الكود أو الاسم)" [options]="itemOptions()" [(ngModel)]="fm.accountId" (ngModelChange)="gxAccountChanged(fm)" /></div>
              <label class="gx-f">{{ side() === 'cost' ? 'مركز التكلفة / المشروع *' : 'مركز التكلفة' }}<select class="input" id="gxCc" [(ngModel)]="fm.costCenterId" (ngModelChange)="fm.boqItemId = ''; gxLoadBoq(fm)" [disabled]="fm.split">
                @if (side() === 'cost') { <option value="">{{ fm.split ? '— موزّع على مشاريع —' : '— اختر —' }}</option> } @else if (!fm.costCenterId) { <option value="">— الإدارة العامة —</option> }
                @for (g of gxCenters(fm); track g.name) { <optgroup [label]="g.name">@for (c of g.items; track c.id) { <option [value]="c.id">{{ c.name }} ({{ c.code }})</option> }</optgroup> }
              </select></label>
              @if (gxNeedsEquipment(fm)) { <label class="gx-f">{{ side() === 'cost' ? 'المعدة' : 'السيارة الإدارية' }}<select class="input" id="gxEquipment" [(ngModel)]="fm.equipmentId"><option value="">— من غير تحديد —</option>@for (e of gxo()?.equipment ?? []; track e.id) { <option [value]="e.id">{{ e.name }}</option> }</select></label> }
              @if (side() === 'cost' && !fm.split && gxBoq().length) { <label class="gx-f">بند المقايسة (اختياري)<select class="input" id="gxBoq" [(ngModel)]="fm.boqItemId"><option value="">— من غير بند —</option>@for (i of gxBoq(); track i.id) { <option [value]="i.id">{{ i.code }} {{ i.name }}</option> }</select></label> }
              <label class="gx-f" [style.grid-column]="gxDescSpan(fm)">البيان *<input class="input" id="gxDesc" [placeholder]="side() === 'cost' ? 'مثال: نقل ردم من الموقع' : 'مثال: إيجار المقر عن شهر ديسمبر'" [(ngModel)]="fm.description" /></label>
            </div>
            @if (gxItem(fm); as it) {
              @if (it.guide; as gd) {
                <div class="alert gx-hint gx-tip" [class.alert-danger]="gd.locked" [id]="gd.locked ? 'gxLocked' : 'gxAutoNote'">@if (gd.locked) { <strong>البند ده مابيتسجّلش من هنا.</strong>&ngsp; }{{ gd.note }}@if (gd.path && canOpen(gd.path)) { <a class="btn btn-outline btn-sm" [routerLink]="gd.path">افتح «{{ gd.screen }}»</a> }</div>
              }
              @if (it.requiresAttachment || it.maxAmount) { <p class="page-sub gx-hint" id="gxHints">@if (it.requiresAttachment) { محتاج إيصال أو فاتورة قبل الإرسال. } @if (it.maxAmount) { أقصى مبلغ {{ money(it.maxAmount) }}. }</p> }
            }
            @if (bidBond(fm.description)) { <div class="alert alert-danger gx-hint" id="gxBidBond">التأمين الابتدائي مبلغ مسترد بيتسجّل ضمن الأصول (مدينون وتأمينات) مش مصروف. العمولة والرسوم بس هي المصروف.</div> }

            <div class="form-grid gx-row" id="gxRow2">
              <label class="gx-f">التاريخ *<input class="input gx-date" id="gxDate" type="date" [attr.data-text]="dateText(fm.expenseDate)" [(ngModel)]="fm.expenseDate" /></label>
              <div class="gx-f"><span>المبلغ *</span><div class="gx-amt">
                @if (!fm.detailed) { <input class="input" id="gxAmount" type="number" min="0" step="any" aria-label="المبلغ" [(ngModel)]="fm.amount" /> } @else { <input class="input" disabled value="من البنود تحت" aria-label="المبلغ" /> }
                <button type="button" class="btn btn-outline btn-sm" id="btnGxDetail" (click)="gxToggleDetail(fm)">{{ fm.detailed ? 'مبلغ واحد' : 'كمية × سعر' }}</button></div></div>
              <label class="gx-f">طريقة الدفع<select class="input" id="gxPay" [ngModel]="fm.payMethod" (ngModelChange)="gxSetPay(fm, $event)">@for (m of gxPayMethods(); track m.code) { <option [value]="m.code">{{ m.label }}</option> }</select></label>
              @if (fm.payMethod !== 'credit') {
                <label class="gx-f">{{ fm.payMethod === 'bank' ? 'البنك' : fm.payMethod === 'sites' ? 'العُهدة' : 'الخزنة' }} (المتاح)<select class="input" id="gxTreasury" [(ngModel)]="fm.payAccountId">@for (t of payFrom(fm); track t.id) { <option [value]="t.id">{{ t.label }}</option> }</select></label>
              } @else {
                <label class="gx-f">حساب الالتزام (آجل) *<select class="input" id="gxCredit" [(ngModel)]="fm.creditAccountId"><option value="">— اختر —</option>@for (a of gxo()?.creditAccounts ?? []; track a.id) { <option [value]="a.id">{{ a.name }} ({{ a.code }})</option> }</select></label>
                <label class="gx-f">تاريخ الاستحقاق<input class="input gx-date" id="gxDue" type="date" [attr.data-text]="dateText(fm.dueDate)" [(ngModel)]="fm.dueDate" /></label>
              }
              <label class="gx-f">{{ isTender(fm) ? 'المناقصة / الجهة' : 'الجهة المستفيدة' }}{{ fm.payMethod === 'credit' ? ' *' : '' }}<input class="input" id="gxParty" list="gxPeople" autocomplete="off" [(ngModel)]="fm.partyName" /></label>
              <div class="gx-f"><span>نوع المستند ورقمه</span><div class="gx-amt"><select class="input" id="gxDocType" aria-label="نوع المستند" [(ngModel)]="fm.docType">@for (x of gxo()?.docTypes ?? []; track x.code) { <option [value]="x.code">{{ x.label }}</option> }</select><input class="input" id="gxExt" aria-label="رقم المستند" placeholder="الرقم" [(ngModel)]="fm.externalRef" /></div></div>
            </div>
            @if (fm.detailed) {
              <div class="gx-box">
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
                <button type="button" class="btn btn-outline btn-sm" id="btnGxAddLine" (click)="fm.lines.push({ description: '', quantity: '1', unit: '', unitPrice: '', discount: '0' })">+ بند</button>
              </div>
            }
            @if (gxSplittable(fm) || side() === 'expense' || fm.prepaid) {
              <div class="gx-quiet">
                @if (gxSplittable(fm)) { <label><input type="checkbox" id="gxSplit" [(ngModel)]="fm.split" /> توزيع على أكتر من مشروع</label> }
                @if (side() === 'expense' || fm.prepaid) {
                  <label><input type="checkbox" id="gxPrepaid" [(ngModel)]="fm.prepaid" /> مدفوع مقدماً</label>
                  @if (fm.prepaid) {
                    <label>عدد الشهور (2–60) *<input class="input" id="gxMonths" type="number" min="2" max="60" step="1" [(ngModel)]="fm.prepaidMonths" /></label>
                    <label>أول شهر<input class="input gx-date" id="gxPrepaidFrom" type="date" [attr.data-text]="dateText(fm.prepaidFrom)" [(ngModel)]="fm.prepaidFrom" /></label>
                  }
                }
              </div>
            }
            @if (fm.split) {
              <div id="gxAllocBox" class="gx-box">
                <div class="section-title" style="display:flex;justify-content:space-between;align-items:center;"><span>التوزيع على المشروعات (مجموعه = الإجمالي قبل الإرسال)</span><button type="button" class="btn btn-outline btn-sm" id="btnGxAddAlloc" (click)="fm.allocs.push({ projectId: '', amount: '' })">+ مشروع</button></div>
                @for (a of fm.allocs; track $index) {
                  <div class="gx-alloc" style="display:grid;grid-template-columns:2fr 140px 36px;gap:6px;margin-bottom:6px;">
                    <select class="input gx-ap" [(ngModel)]="a.projectId"><option value="">— اختر المشروع —</option>@for (p of gxProjects(); track p.projectId) { <option [value]="p.projectId">{{ p.name }}</option> }</select>
                    <input class="input gx-aa" type="number" min="0" step="any" placeholder="المبلغ" [(ngModel)]="a.amount" />
                    <button type="button" class="icon-btn icon-del" title="حذف" (click)="fm.allocs.splice($index, 1)">🗑️</button>
                  </div>
                }
              </div>
            }

            <label class="gx-f fx-notes">ملاحظات<textarea class="input" id="gxNotes" rows="4" placeholder="اختياري" [(ngModel)]="fm.notes"></textarea></label>
            <app-record-files collection="general-expenses" [recordId]="fm.id" [files]="fm.files" [canEdit]="canFiles" inputId="gxFile" />
            <datalist id="gxPeople">@for (n of gxo()?.people ?? []; track n) { <option [value]="n"></option> }</datalist>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" id="btnGxSave" [disabled]="busy() || gxLocked(fm)" (click)="gxSave()">حفظ كمسودة</button>
            <button type="button" class="btn btn-primary" id="btnGxSaveSend" [disabled]="busy() || gxLocked(fm)" (click)="gxSave(true)">حفظ وإرسال للاعتماد</button>
          </div>
        </div>
      </div>
    }

    @if (gxrf(); as rf) {
      <div class="modal-overlay" id="gxrModal">
        <div class="modal" style="max-width:860px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>مصروف متكرر شهرياً</h3><button type="button" class="modal-close" (click)="gxrf.set(null)">×</button></div>
          <div class="modal-body"><div class="form-grid">
            <label>الاسم *<input class="input" id="gxrName" [(ngModel)]="rf.name" /></label>
            <label>البند *<select class="input" id="gxrAcc" [(ngModel)]="rf.accountId"><option value="">— اختر —</option>@for (i of listItems(); track i.accountId) { <option [value]="i.accountId" [disabled]="!!i.guide?.locked">{{ itemLabel(i) }}</option> }</select></label>
            <label>المبلغ الشهري *<input class="input" id="gxrAmt" type="number" min="0" step="any" [(ngModel)]="rf.amount" /></label>
            <label>يوم الشهر (1–28) *<input class="input" id="gxrDay" type="number" min="1" max="28" [(ngModel)]="rf.dayOfMonth" /></label>
            <label>طريقة الدفع<select class="input" id="gxrPay" [(ngModel)]="rf.payMethod">@for (m of gxPayMethods(); track m.code) { <option [value]="m.code">{{ m.label }}</option> }</select></label>
            @if (rf.payMethod === 'credit') { <label>حساب الالتزام *<select class="input" id="gxrCredit" [(ngModel)]="rf.creditAccountId"><option value="">— اختر —</option>@for (a of gxo()?.creditAccounts ?? []; track a.id) { <option [value]="a.id">{{ a.code }} — {{ a.name }}</option> }</select></label>
              <label>الجهة المستفيدة *<input class="input" id="gxrParty" list="gxrPeople" autocomplete="off" [(ngModel)]="rf.partyName" /><datalist id="gxrPeople">@for (n of gxo()?.people ?? []; track n) { <option [value]="n"></option> }</datalist></label> }
            <label [style.grid-column]="rf.payMethod === 'credit' ? 'span 2' : null">البيان *<input class="input" id="gxrDesc" [(ngModel)]="rf.description" /></label>
          </div><p style="font-size:12px;color:var(--ink-soft);">بيتولّد مسودة لكل شهر بإجراء «ولّد مسودات الشهر»، ولازم تتبعت وتتعتمد زي أي مصروف.</p></div>
          <div class="modal-footer"><button type="button" class="btn btn-primary" id="btnGxrSave" [disabled]="busy()" (click)="gxRecSave()">حفظ</button></div>
        </div>
      </div>
    }
    @if (gxbf(); as bf) {
      <div class="modal-overlay" id="gxbModal">
        <div class="modal" style="max-width:1080px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>إدخال مجمّع — {{ side() === 'cost' ? 'تكاليف' : 'مصروفات' }}</h3><button type="button" class="modal-close" (click)="gxbf.set(null)">×</button></div>
          <div class="modal-body">
            <div class="gxb-wrap">
              <div class="gxb-row gxb-head" [class.gxb-cost]="side() === 'cost'"><span>التاريخ</span><span>البند</span>@if (side() === 'cost') { <span>المشروع / المركز</span> }<span>البيان</span><span>المبلغ</span><span>الدفع من (المتاح)</span><span></span></div>
              @for (r of bf.rows; track $index) {
                <div class="gxb-row" [class.gxb-cost]="side() === 'cost'">
                  <input class="input gx-date" type="date" aria-label="التاريخ" [attr.data-text]="dateText(r.expenseDate)" [(ngModel)]="r.expenseDate" />
                  <select class="input gxb-item" aria-label="البند" [(ngModel)]="r.accountId" (ngModelChange)="gxSyncCenter(r)"><option value="">— اختر البند —</option>@for (i of listItems(); track i.accountId) { <option [value]="i.accountId" [disabled]="!!i.guide?.locked">{{ itemLabel(i) }}</option> }</select>
                  @if (side() === 'cost') { <select class="input gxb-project" aria-label="المشروع / المركز" [(ngModel)]="r.costCenterId"><option value="">— اختر —</option>@for (g of gxCenters(r); track g.name) { <optgroup [label]="g.name">@for (c of g.items; track c.id) { <option [value]="c.id">{{ c.name }}</option> }</optgroup> }</select> }
                  <input class="input gxb-desc" aria-label="البيان" placeholder="البيان" [(ngModel)]="r.description" />
                  <input class="input gxb-amount" type="number" min="0" step="any" aria-label="المبلغ" placeholder="المبلغ" [(ngModel)]="r.amount" />
                  <select class="input gxb-treasury" aria-label="الدفع من" [ngModel]="r.payMethod + ':' + r.payAccountId" (ngModelChange)="gxbPay(r, $event)">@for (g of payGroups(); track g.label) { <optgroup [label]="g.label">@for (t of g.items; track t.id) { <option [value]="t.id">{{ t.label }}</option> }</optgroup> }</select>
                  <button type="button" class="icon-btn icon-del" title="حذف السطر" (click)="bf.rows.splice($index, 1)">🗑️</button>
                </div>
              }
            </div>
            <button type="button" class="btn btn-outline btn-sm" id="btnGxbAdd" (click)="bf.rows.push(gxbRow())">+ سطر</button>
            <p style="font-size:12px;color:var(--ink-soft);margin:8px 0 0;">كل سطر بيتحفظ مسودة لوحده{{ side() === 'cost' ? ' على المشروع أو المركز المختار' : ' على الإدارة العامة' }}، والسطور بتتحفظ كلها أو ولا واحد. الدفع الآجل والمرفقات من نافذة الإضافة العادية.</p>
          </div>
          <div class="modal-footer"><button type="button" class="btn btn-primary" id="btnGxbSave" [disabled]="busy()" (click)="gxBatchSave()">حفظ المسودات</button></div>
        </div>
      </div>
    }
    @if (gxd(); as x) {
      <div class="modal-overlay" id="gxDetail">
        <div class="modal" style="max-width:760px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>مصروف {{ x.code || '(مسودة)' }} — <span id="gxDetStatus">{{ x.status }}</span></h3><button type="button" class="modal-close" (click)="gxd.set(null)">×</button></div>
          <div class="modal-body">
            @if (x.budget; as bg) { <div class="alert" id="gxBudget" [class.alert-danger]="bg.over" style="margin-bottom:8px;">ميزانية البند {{ bg.year }}: {{ money(bg.budget) }} — الملتزم {{ money(bg.used) }} — بعد المصروف ده {{ money(bg.after) }} — {{ bg.over ? 'متعدّية بـ ' + money(bg.remaining.replace('-', '')) : 'المتبقي ' + money(bg.remaining) }}</div> }
            @if (x.can.needsFinanceApproval) { <div class="alert" id="gxNeedsFm" style="margin-bottom:8px;">المبلغ فوق الحد — اعتماده للمدير المالي بس.</div> }
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;font-size:14px;">
              <div><strong>البند:</strong> {{ x.accountCode }} — {{ x.accountName }}</div><div><strong>التاريخ:</strong> {{ fmtDate(x.expenseDate) }}</div>
              <div><strong>مركز التكلفة:</strong> {{ x.costCenterName || '—' }}</div><div><strong>الدفع:</strong> {{ x.payMethodLabel }}</div>
              @if (x.equipmentName) { <div><strong>المعدة:</strong> <span id="gxDetEquipment">{{ x.equipmentName }}</span></div> }
              <div><strong>الجهة:</strong> {{ x.partyName || '—' }}</div><div><strong>الإجمالي:</strong>&ngsp;<span style="font-weight:700;" id="gxDetTotal">{{ money(x.total) }}</span></div>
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
                  <tbody>@for (r of py.rows; track r.id) { <tr><td>{{ r.code }}</td><td>{{ fmtDate(r.payDate) }}</td><td>{{ money(r.amount) }}</td><td>{{ r.payMethodLabel }}{{ r.reference ? ' — ' + r.reference : '' }}</td><td>{{ r.status }}@if (r.journal) { · {{ r.journal.number }} }@if (payExtra(r); as t) { <div class="gx-pay-extra" style="font-size:.85em;">{{ t }}</div> }</td>
                    <td>@if (r.status === 'مسجّلة' && !r.journal) { <button type="button" class="icon-btn gx-pay-cancel" title="إلغاء الدفعة" (click)="gxPayCancel(x, r)">🗑️</button> }</td></tr> }</tbody></table>
              }
              @if (py.canPay) {
                <div class="form-grid form-grid-2" id="gxPayForm" style="margin-top:8px;">
                  <label>المبلغ<input class="input" id="gxPayAmount" type="number" min="0" step="any" [(ngModel)]="gxpay.amount" [placeholder]="py.remaining" /></label>
                  <label>التاريخ<input class="input gx-date" id="gxPayDate" type="date" [attr.data-text]="dateText(gxpay.payDate)" [(ngModel)]="gxpay.payDate" /></label>
                  <label>طريقة السداد<select class="input" id="gxPayMethod" [ngModel]="gxpay.payMethod" (ngModelChange)="gxSetPay(gxpay, $event)">@for (m of gxPayMethods(); track m.code) { @if (m.code !== 'credit') { <option [value]="m.code">{{ m.label }}</option> } }</select></label>
                  <label>من خزنة / بنك (المتاح)<select class="input" id="gxPayTreasury" [(ngModel)]="gxpay.payAccountId">@for (t of payFrom(gxpay); track t.id) { <option [value]="t.id">{{ t.label }}</option> }</select></label>
                  <label>مرجع (إيصال/تحويل)<input class="input" id="gxPayRef" [(ngModel)]="gxpay.reference" /></label>
                </div>
                <div class="btn-row" style="margin-top:6px;"><button type="button" class="btn btn-outline btn-sm" (click)="gxpay.amount = py.remaining">المتبقي كله</button><button type="button" class="btn btn-primary btn-sm" id="btnGxPay" [disabled]="busy()" (click)="gxPay(x)">تسجيل دفعة</button></div>
              }
            }
            @if (x.custody; as cu) {
              <div id="gxCustody" class="alert" [class.alert-danger]="!cu.enough" style="margin-top:10px;">رصيد العُهدة المرحَّل {{ money(cu.balance) }} — ملتزم بيه {{ money(cu.pending) }} — المتاح {{ money(cu.available) }}@if (!cu.enough) { <strong> — مش كفاية لمصروف بالحجم ده، ومش هيتعتمد ولا يترحّل قبل تغذية العُهدة</strong> }</div>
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
    }`,
})
export class ExpensesPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly http = inject(HttpClient);
  private readonly ask = inject(AskService);
  private readonly toast = new LegacyToast();
  readonly d = signal<R>(null);
  readonly gx = signal<R>(null);
  readonly gxo = signal<R>(null);
  readonly gxf = signal<R>(null);
  readonly gxd = signal<R>(null);
  readonly gxp = signal<R>(null);
  gxStatus = ''; gxAttn = false; gxFrom = ''; gxTo = '';
  readonly gxTreeOn = signal(false);
  readonly gxExtra = signal<'' | 'budgets'>('');
  readonly gxBud = signal<R>(null); readonly gxRec = signal<R>(null); readonly gxrf = signal<R>(null); readonly gxbf = signal<R>(null);
  gxbYear = new Date().getFullYear(); gxbAcc = ''; gxbAmt = ''; gxrMonth = new Date().toISOString().slice(0, 7);
  readonly gxTree = signal<R>(null);
  readonly gxCollapsed = signal<Set<string>>(new Set());
  gxpay: R = { payAccountId: '', amount: '', payDate: new Date().toISOString().slice(0, 10), payMethod: 'bank', reference: '' };
  min = Math.min;
  readonly error = signal('');
  readonly busy = signal(false);
  /** صفحة التكاليف كلها بأرقام إنجليزي (٢ و٣ بيتقروا مكان بعض) */
  money = (v: string) => (this.side() === 'cost' ? formatCost(v) : money(v)); fmtDate = fmtDate; payExtra = payExtra;
  monthText(v: string | null): string { return v ? v.split('-').reverse().map(Number).join('/') : '—'; }
  dateText(v: string): string { return fmtDate(v) || 'يوم/شهر/سنة'; }

  ngOnInit() {
    if (this.side() === 'cost') this.showTab(this.startTab());
    void this.load();
    const one = this.route.snapshot.queryParamMap.get('open'); // من القيد: المستند الأصلي
    if (one && this.side() === 'expense') this.gxView(one);
    const add = this.route.snapshot.queryParamMap.get('add');
    // الروابط القديمة: إضافة تكلفة من صفحة المصروفات بتروح للتكاليف
    if (add === 'cost' && this.side() === 'expense') setTimeout(() => void this.router.navigate(['/costs'], { queryParams: { add: 'cost' }, replaceUrl: true }));
    else if (add === this.side()) this.addNew();
  }
  /** الصفحة دي للمصروفات (6)، أو جوه /costs لتكاليف المواقع (5) */
  // الراوتر بيحط undefined في المدخلات اللي ملهاش قيمة، فالتحويل بيرجّعها للمصروفات
  readonly side = input<'expense' | 'cost', unknown>('expense', { transform: (v) => (v === 'cost' ? 'cost' : 'expense') });
  readonly tabChange = output<string>();
  /** التبويب اللي الصفحة ترجع له بعد الدخول في تفاصيل */
  readonly startTab = input('projects');
  readonly tabs = computed<Tab[]>(() => this.side() === 'cost' ? COST_DOC_TABS : EXPENSE_TABS);
  readonly tab = signal('all');
  readonly codes = computed(() => this.tabs().find((x) => x.id === this.tab())?.codes ?? '');
  readonly custodies = signal<R[] | null>(null);
  readonly custodyError = signal('');
  private readonly session = inject(SessionService);
  readonly canTreasury = this.session.can('gl.treasury', 'view');
  /** قيود المجموعة 6 اللي من غير سند (مسيّر، إهلاك 63، ضرائب 66) بتظهر للعرض للي عنده التقارير المالية */
  ledgerOn(): boolean { return this.side() === 'expense' && this.session.can('gl.reports', 'view'); }
  gxQ = '';
  /** مصدر واحد من الأرقام (فاضي = الكل): سندات المصروفات، أو مستند تاني رحّل على نفس الحسابات */
  gxSrc = '';
  private readonly nav = inject(NavService);
  canOpen(path: string): boolean { return this.nav.canOpen(path); }
  srcLink(r: R): DocLink | null { return ledgerLink(r, (p) => this.nav.canOpen(p)); }
  showTab(id: string) {
    this.tab.set(id); this.tabChange.emit(id); this.gxSrc = '';
    if (id === 'custody') void this.loadCustodies();
    else if (id === 'recurring') void this.openRecurring();
    else if (this.codes()) void this.gxLoad();
  }
  addNew() {
    if (this.side() === 'cost' && this.tab() !== 'gx') this.showTab('gx');
    void this.gxOpen(null);
  }
  private async openRecurring() {
    if (!this.gxo()) await this.gxLoad();
    await this.gxRecLoad();
  }
  /** أكواد البنود المتاحة للإدخال في التبويب الحالي */
  private sideCodes(): string { return this.codes() || (this.side() === 'cost' ? '5' : '6'); }
  private byCodes(codes: string): R[] { const p = codes.split(','); return (this.gxo()?.items ?? []).filter((i: R) => p.some((c) => String(i.code).startsWith(c))); }
  listItems(): R[] { return this.byCodes(this.sideCodes()); }
  async loadCustodies() {
    this.custodyError.set('');
    try { this.custodies.set((await firstValueFrom(this.http.get<{ rows: R[] }>('/api/v1/general-expenses/custodies'))).rows); }
    catch (err) { this.custodies.set(null); this.custodyError.set(errorMessage(err, 'تعذر تحميل العُهد')); }
  }
  async spendFrom(accountId: string) {
    await this.gxOpen(null);
    const fm = this.gxf();
    if (fm) this.gxf.set({ ...fm, payMethod: 'sites', payAccountId: accountId });
  }
  availText(v: string | null | undefined): string { return v == null ? '' : ' — المتاح ' + money(v); }
  gxPayMethods(): R[] { return (this.gxo()?.payMethods ?? []).filter((m: R) => this.side() === 'cost' || m.code !== 'sites'); }
  /** أول خزنة/بنك/عُهدة للطريقة، والحساب الافتراضي لو منهم */
  private firstTreasury(method: string): string { return this.gxTreasuries(method)[0]?.accountId ?? ''; }
  gxSetPay(fm: R, method: string) { fm.payMethod = method; fm.payAccountId = this.firstTreasury(method); }
  /**
   * مراكز التكلفة المتاحة للبند متجمّعة بالنوع. التكاليف: الأنواع اللي السيرفر سامح بيها للبند (فرع 513 مشروع أو أسطول المعدات، و517 مشروع أو توريدات…)؛
   * والمصروفات: غير المشاريع (تكلفة المشروع مكانها /costs). ومركز السند المحفوظ بيفضل ظاهر.
   */
  gxCenters(f: R): { name: string; items: R[] }[] {
    const kinds: string[] | null = this.gxItem(f)?.centerKinds ?? null, out: { name: string; items: R[] }[] = [];
    const ok = (c: R) => (this.side() === 'cost' ? !kinds || kinds.includes(c.kind) : c.kind !== 'project');
    for (const c of (this.gxo()?.costCenters ?? []) as R[]) {
      if (!ok(c) && c.id !== f.costCenterId) continue;
      const g = out.find((x) => x.name === c.kindLabel); if (g) g.items.push(c); else out.push({ name: c.kindLabel, items: [c] });
    }
    return this.side() === 'cost' && this.gxItem(f)?.centerAuto !== 'shared' ? out.sort((a, b) => +(b.items[0].kind === 'project') - +(a.items[0].kind === 'project')) : out;
  }
  /** تغيير البند: المركز اللي مابقاش مناسب بيتشال، والمركز التلقائي (زي التشغيل المشترك لفرع 52) بيتختار لوحده */
  gxSyncCenter(f: R) {
    const it = this.gxItem(f); if (this.side() !== 'cost' || !it) return;
    const all = (this.gxo()?.costCenters ?? []) as R[], cur = all.find((c) => c.id === f.costCenterId);
    if (cur && f.centerPicked && (!it.centerKinds || it.centerKinds.includes(cur.kind)) ) return;
    const auto = it.centerAuto ? all.find((c) => c.kind === it.centerAuto) : null;
    if (auto) f.costCenterId = auto.id;
    else if (cur && it.centerKinds && !it.centerKinds.includes(cur.kind)) f.costCenterId = '';
  }
  /** خزائن طريقة الدفع بأرصدتها؛ ولو مفيش اختيار يظهر الحساب الافتراضي برصيده */
  payFrom(f: R): { id: string; label: string }[] {
    const list = this.gxTreasuries(f.payMethod).map((t) => ({ id: t.accountId as string, label: t.name + this.availText(t.available) }));
    return f.payAccountId ? list : [{ id: '', label: (list.length ? '' : 'مفيش خزنة معرّفة — ') + 'الحساب الافتراضي' + this.availText(this.gxo()?.defaults?.[f.payMethod]) }, ...list];
  }
  /** كل الخزائن والبنوك والعُهد في قايمة واحدة للإدخال المجمّع؛ القيمة «طريقة الدفع:الحساب» */
  payGroups(): { label: string; items: { id: string; label: string }[] }[] {
    return this.gxPayMethods().filter((m) => m.code !== 'credit').map((m) => ({
      label: m.label, items: this.payFrom({ payMethod: m.code, payAccountId: this.firstTreasury(m.code) }).map((t) => ({ id: `${m.code}:${t.id}`, label: t.label })),
    }));
  }
  gxbPay(r: R, v: string): void { [r.payMethod, r.payAccountId] = v.split(':'); }
  gxBudRows(): R[] { return (this.gxBud()?.rows ?? []).filter((b: R) => String(b.code).startsWith(this.side() === 'cost' ? '5' : '6')); }
  isTender(fm: R): boolean { return String(this.gxItem(fm)?.code ?? '').startsWith('62'); }
  /** البند اللي ليه مستند في شاشة تانية: ظاهر باسم شاشته ومايتحفظش من هنا (والسيرفر بيرفضه) */
  gxLocked(fm: R): boolean { return !!this.gxItem(fm)?.guide?.locked; }
  itemLabel(i: R): string { return `${i.code} — ${i.name}${i.guide?.locked ? ` (من «${i.guide.screen}»)` : ''}`; }
  gxAccountChanged(fm: R) { if (!this.gxNeedsEquipment(fm)) fm.equipmentId = ''; if (!this.gxSplittable(fm)) fm.split = false; this.gxSyncCenter(fm); void this.gxLoadBoq(fm); }
  /** رفع المرفقات بصلاحية تعديل المصروفات (السيرفر بيفرضها) */
  readonly canFiles = this.session.can('expenses', 'edit');
  /** البيان بيكمّل صف الـ 3 خانات: خانة لوحده، أو اتنين، أو الصف كله لو فيه معدة أو بند مقايسة */
  gxDescSpan(fm: R): string | null {
    const extra = (this.gxNeedsEquipment(fm) ? 1 : 0) + (this.side() === 'cost' && !fm.split && this.gxBoq().length ? 1 : 0);
    return extra === 1 ? '1 / -1' : extra === 2 ? 'span 2' : null;
  }
  async load() {
    this.error.set('');
    void this.gxLoad();
    try { this.d.set(await firstValueFrom(this.http.get<R>('/api/v1/expenses'))); }
    catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل المصروفات')); }
  }
  private gxHeaders() { return { headers: new HttpHeaders({ 'Idempotency-Key': `gx-${crypto.randomUUID()}` }) }; }
  async gxPanel(k: 'budgets') {
    if (this.gxExtra() === k) { this.gxExtra.set(''); return; }
    this.gxExtra.set(k);
    await this.gxBudgetsLoad();
  }
  private gxBudSeq = 0; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
  async gxBudgetsLoad() { const my = ++this.gxBudSeq; try { const d = await firstValueFrom(this.http.get<R>('/api/v1/general-expenses/budgets', { params: new HttpParams().set('year', String(this.gxbYear)) })); if (my === this.gxBudSeq) this.gxBud.set(d); } catch (err) { if (my === this.gxBudSeq) this.toast.show(errorMessage(err, 'تعذر تحميل الميزانيات')); } }
  async gxBudgetSave() {
    if (!this.gxbAcc) { this.toast.show('اختر البند'); return; }
    try { this.gxBud.set(await firstValueFrom(this.http.put<R>('/api/v1/general-expenses/budgets', { accountId: this.gxbAcc, year: Number(this.gxbYear), amount: String(this.gxbAmt || '0') }))); this.toast.show('تم حفظ الميزانية'); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذر الحفظ')); }
  }
  async gxRecLoad() { try { this.gxRec.set(await firstValueFrom(this.http.get<R>('/api/v1/general-expenses/recurring', { params: { codes: '6' } }))); } catch (err) { this.toast.show(errorMessage(err, 'تعذر تحميل المتكررة')); } }
  async gxRecSave() {
    const f = this.gxrf(); if (!f) return;
    if (this.noParty(f)) return;
    this.busy.set(true);
    try {
      await firstValueFrom(this.http.post('/api/v1/general-expenses/recurring', { name: f.name, accountId: f.accountId, description: f.description, amount: String(f.amount ?? ''), dayOfMonth: Number(f.dayOfMonth), payMethod: f.payMethod,
        creditAccountId: f.payMethod === 'credit' ? f.creditAccountId || undefined : undefined, partyName: f.payMethod === 'credit' ? f.partyName : undefined }, this.gxHeaders()));
      this.gxrf.set(null); this.toast.show('تم حفظ المصروف المتكرر'); await this.gxRecLoad();
    } catch (err) { this.toast.show(errorMessage(err, 'تعذر الحفظ')); }
    finally { this.busy.set(false); }
  }
  async gxRecToggle(r: R) { try { await firstValueFrom(this.http.patch(`/api/v1/general-expenses/recurring/${r.id}`, { active: !r.active })); await this.gxRecLoad(); } catch (err) { this.toast.show(errorMessage(err, 'تعذر التغيير')); } }
  async gxRecGenerate() {
    try {
      const r: R = await firstValueFrom(this.http.post('/api/v1/general-expenses/recurring/generate', { month: this.gxrMonth, codes: '6' }, this.gxHeaders()));
      this.toast.show(`اتولّد ${r.created.length} مسودة، وتخطّى ${r.skipped.length}${r.failed.length ? `، وفشل ${r.failed.length}: ${r.failed.map((x: R) => `${x.name}: ${x.reason}`).join('، ')}` : ''}`, r.failed.length ? 12000 : undefined);
      await this.gxRecLoad(); await this.gxLoad();
    } catch (err) { this.toast.show(errorMessage(err, 'تعذر التوليد')); }
  }
  gxbRow(): R { return { expenseDate: new Date().toISOString().slice(0, 10), accountId: '', costCenterId: '', description: '', amount: '', payMethod: 'cash', payAccountId: this.firstTreasury('cash') }; }
  gxTreasuries(method: string): R[] { const kind = method === 'bank' ? 'bank' : method === 'sites' ? 'custody' : 'cash'; return (this.gxo()?.treasuries ?? []).filter((t: R) => t.kind === kind); }
  /** الاختيار القديم مايتبعتش لو طريقة الدفع اتغيرت */
  private gxPayAcc(f: R): string | undefined { return f.payMethod !== 'credit' && this.gxTreasuries(f.payMethod).some((t) => t.accountId === f.payAccountId) ? f.payAccountId : undefined; }
  async gxBatchOpen() { if (!this.gxo()) await this.gxLoad(); this.gxbf.set({ rows: [this.gxbRow(), this.gxbRow(), this.gxbRow()] }); }
  async gxBatchSave() {
    const bf = this.gxbf(); if (!bf) return;
    const rows = bf.rows.filter((r: R) => r.accountId || r.description || r.amount);
    if (!rows.length) { this.toast.show('اكتب سطر واحد على الأقل'); return; }
    const noProject = this.side() === 'cost' ? bf.rows.findIndex((r: R) => rows.includes(r) && !r.costCenterId) : -1;
    if (noProject >= 0) { this.toast.show(`السطر ${noProject + 1}: اختر المشروع أو مركز التكلفة`); return; }
    const items = rows.map((r: R) => ({ expenseDate: r.expenseDate, description: r.description, accountId: r.accountId, costCenterId: r.costCenterId || undefined, payMethod: r.payMethod, payAccountId: this.gxPayAcc(r), docType: 'none', lines: [{ description: r.description, quantity: '1', unitPrice: String(r.amount ?? '') }] }));
    this.busy.set(true);
    try { const r: R = await firstValueFrom(this.http.post('/api/v1/general-expenses/batch', { items }, this.gxHeaders())); this.gxbf.set(null); this.toast.show(`اتحفظ ${r.created} مسودة`); await this.gxLoad(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذر الحفظ — ولا سطر اتحفظ')); }
    finally { this.busy.set(false); }
  }
  async gxToggleTree() {
    this.gxTreeOn.set(!this.gxTreeOn());
    if (!this.gxTreeOn()) return;
    if (this.gxSrc) { this.gxSrc = ''; await this.gxLoad(); return; } // الشجرة على كل المصادر، والكروت لازم تبقى زيها
    await this.gxTreeLoad();
  }
  private gxTreeSeq = 0;
  async gxTreeLoad() {
    const my = ++this.gxTreeSeq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    try { const d = await firstValueFrom(this.http.get<R>('/api/v1/general-expenses/tree', { params: this.gxParams() })); if (my === this.gxTreeSeq) this.gxTree.set(d); }
    catch (err) { if (my !== this.gxTreeSeq) return; this.gxTree.set(null); this.toast.show(errorMessage(err, 'تعذر تحميل الشجرة')); }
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
    const led = this.ledgerOn(), nums = (n: R) => [n.count, n.committed, n.pending, n.approved, ...(led ? [n.ledger] : []), n.draft, n.attention];
    const head = ['الحساب', 'عدد', 'الملتزم', 'بانتظار الاعتماد', 'معتمد', ...(led ? ['من القيود'] : []), 'مسودات', 'انتباه'];
    const rows = all.map((n) => [`${'    '.repeat(n.level)}${n.code} — ${n.name}`, ...nums(n)]);
    const b = buildRows(head, rows, head.map((_, i) => i).slice(1)), what = this.side() === 'cost' ? 'شجرة تكاليف المواقع' : 'شجرة المصروفات';
    await exportReport({ title: `${what}${this.gxFrom || this.gxTo ? ` من ${this.gxFrom || '…'} إلى ${this.gxTo || '…'}` : ''}${this.gxAttn ? ' — يحتاج انتباه' : ''}`, sheet: what, file: `${what.replace(/ /g, '-')}.xlsx`, head, rows: b.rows, decimals: b.decimals, total: ['الإجمالي', ...nums(t.total)], wide: [0] });
  }
  /** فلاتر التبويب المشتركة بين الجدول والشجرة والتصدير */
  private gxParams(more: [string, string][] = []): HttpParams {
    let p = new HttpParams();
    for (const [k, v] of [['codes', this.codes()], ['from', this.gxFrom], ['to', this.gxTo], ['attention', this.gxAttn ? '1' : ''], ['ledger', this.ledgerOn() ? '1' : ''], ...more]) if (v) p = p.set(k, v);
    return p;
  }
  private gxPage(offset: number, limit: number): Promise<R> {
    return firstValueFrom(this.http.get<R>('/api/v1/general-expenses', { params: this.gxParams([['status', this.gxStatus], ['q', this.gxQ.trim()], ['source', this.ledgerOn() ? this.gxSrc : ''], ['offset', String(offset)], ['limit', String(limit)]]) }));
  }
  private gxSeq = 0;
  async gxLoad() {
    const seq = ++this.gxSeq; // رد متأخر من تبويب سابق مايكتبش فوق التبويب الحالي
    if (this.gxTreeOn()) void this.gxTreeLoad();
    try {
      if (!this.gxo()) this.gxo.set(await firstValueFrom(this.http.get<R>('/api/v1/general-expenses/options')).catch(() => null));
      let r = await this.gxPage(0, 50);
      // المصدر المختار مالوش سطور بالفلاتر الجديدة: نرجع للكل بدل جدول فاضي من غير زرار مضغوط
      if (seq === this.gxSeq && this.gxSrc && r.sources.length && !r.sources.some((s: R) => s.source === this.gxSrc)) { this.gxSrc = ''; r = await this.gxPage(0, 50); }
      if (seq === this.gxSeq) this.gx.set(r);
    }
    catch { if (seq === this.gxSeq) this.gx.set(null); }
  }
  async gxMore() {
    const g = this.gx(), seq = this.gxSeq; if (!g) return;
    try { const r = await this.gxPage(g.rows.length, 50); if (seq === this.gxSeq) this.gx.set({ ...r, rows: [...g.rows, ...r.rows] }); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذر تحميل الباقي')); }
  }
  gxItem(fm: R): R { return this.gxo()?.items?.find((i: R) => i.accountId === fm.accountId); }
  /** المعدة بتظهر مع بنود فرع 513 (وأي بند باسم معدات أو وقود)، والسيارة الإدارية مع 6135 */
  gxNeedsEquipment(fm: R): boolean { const it = this.gxItem(fm); if (!it) return false;
    if (this.side() === 'expense') return it.code === '6135';
    return String(it.code).startsWith('513') || /معد|مركب|سيار|وقود|سولار|زيوت|إطار|كاوتش|قطع غيار/.test(`${it.group} ${it.name}`);
  }
  /** تنبيه بس — السيرفر هو اللي بيرفض */
  bidBond(text: string): boolean { return /تأمين\s+(ال)?(ابتدائ[يى]|مناقص[ةه]|عطاء|مزايد[ةه])/.test(text || '') && !/مصاريف|مصروف|عمول[ةه]|رسوم|أتعاب/.test(text); }
  /** بنود القايمة المنسدلة (البحث جواها) متجمّعة بالفرع */
  readonly itemOptions = computed<MbOption[]>(() => { const f = this.gxf(); return f ? this.byCodes(f.codes).map((i) => ({ value: i.accountId, label: `${i.code} — ${i.name}`, group: i.group || 'أخرى', sub: i.guide?.locked ? `بيتسجّل من «${i.guide.screen}»` : undefined })) : []; });
  /** المبلغ الواحد = بند واحد بكمية 1؛ الإجمالي بيتحسب على السيرفر */
  gxToggleDetail(fm: R) {
    if (!fm.detailed) fm.lines = [{ description: fm.description, quantity: '1', unit: '', unitPrice: fm.amount, discount: '0' }];
    else if (fm.lines.length > 1) { this.toast.show('امسح البنود الزيادة الأول'); return; }
    else fm.amount = fm.lines[0].unitPrice;
    fm.detailed = !fm.detailed;
  }
  /** سند بمبلغ واحد (بند واحد بكمية 1 من غير خصم) بيتفتح بمبلغه مش بجدول البنود */
  private oneLine(x: R): boolean { const l = x.lines; return l.length === 1 && Number(l[0].quantity) === 1 && !Number(l[0].discount) && !l[0].unit && l[0].description === x.description; }
  async gxOpen(cur: R | null) {
    try {
      if (!this.gxo()) this.gxo.set(await firstValueFrom(this.http.get<R>('/api/v1/general-expenses/options')));
      const o = this.gxo();
      this.gxd.set(null);
      this.gxf.set(cur
        ? { files: [], id: cur.id, codes: this.side() === 'cost' ? '5' : '6', rev: cur.rev, accountId: cur.accountId, equipmentId: cur.equipmentId || '', boqItemId: cur.boqItemId || '', expenseDate: cur.expenseDate, costCenterId: cur.costCenterId || '', payMethod: cur.payMethod, payAccountId: cur.payAccountId || '', creditAccountId: cur.creditAccountId || '', dueDate: cur.dueDate || '', prepaid: !!cur.prepaidMonths, split: !!cur.allocations, allocs: (cur.allocations?.rows ?? []).map((a: R) => ({ projectId: a.projectId, amount: a.amount })), prepaidMonths: cur.prepaidMonths || 12, prepaidFrom: cur.prepaidFrom || '', partyName: cur.partyName, docType: cur.docType, externalRef: cur.externalRef, description: cur.description, notes: cur.notes, detailed: !this.oneLine(cur), amount: this.oneLine(cur) ? cur.lines[0].unitPrice : '', lines: cur.lines.map((l: R) => ({ description: l.description, quantity: l.quantity, unit: l.unit, unitPrice: l.unitPrice, discount: l.discount })) }
        : { files: [], id: null, rev: 0, codes: this.sideCodes(), equipmentId: '', boqItemId: '', accountId: '', expenseDate: new Date().toISOString().slice(0, 10), costCenterId: this.side() === 'expense' ? this.gxo()?.costCenters?.find((c: R) => c.kind === 'admin')?.id ?? '' : '', payMethod: o.payMethods[0]?.code || 'cash', payAccountId: this.firstTreasury(o.payMethods[0]?.code || 'cash'), creditAccountId: '', dueDate: '', prepaid: false, split: false, allocs: [{ projectId: '', amount: '' }], prepaidMonths: 12, prepaidFrom: '', partyName: '', docType: 'none', externalRef: '', description: '', notes: '', detailed: false, amount: '', lines: [{ description: '', quantity: '1', unit: '', unitPrice: '', discount: '0' }] });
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
  /** الآجل من غير اسم مابيتعرفش الفلوس لمين (والسيرفر بيرفضه) */
  private noParty(f: R): boolean {
    if (f.payMethod !== 'credit' || String(f.partyName ?? '').trim()) return false;
    this.toast.show('اكتب الجهة المستفيدة: المصروف الآجل محتاج اسم الطرف اللي ليه الفلوس'); return true;
  }
  async gxSave(send = false) {
    const fm = this.gxf(); if (!fm) return;
    if (!fm.accountId) { this.toast.show('اختر بند المصروف'); return; }
    if (this.side() === 'cost' && !fm.split && !fm.costCenterId) { this.toast.show('اختر المشروع أو مركز التكلفة'); return; }
    if (!String(fm.description || '').trim()) { this.toast.show('اكتب البيان'); return; }
    if (!fm.detailed && !String(fm.amount ?? '').trim()) { this.toast.show('اكتب المبلغ'); return; }
    if (this.noParty(fm)) return;
    const body: R = { expenseDate: fm.expenseDate, description: fm.description, accountId: fm.accountId, costCenterId: fm.split ? undefined : fm.costCenterId || undefined, equipmentId: fm.equipmentId || undefined, boqItemId: fm.split ? undefined : fm.boqItemId || undefined, payMethod: fm.payMethod, payAccountId: this.gxPayAcc(fm),
      creditAccountId: fm.payMethod === 'credit' ? fm.creditAccountId || undefined : undefined, dueDate: fm.payMethod === 'credit' ? fm.dueDate || undefined : undefined,
      partyName: fm.partyName, docType: fm.docType, externalRef: fm.externalRef, notes: fm.notes,
      allocations: fm.split ? fm.allocs.filter((a: R) => a.projectId || a.amount).map((a: R) => ({ projectId: a.projectId, amount: String(a.amount ?? '') })) : undefined,
      prepaidMonths: fm.prepaid ? Number(fm.prepaidMonths) : undefined, prepaidFrom: fm.prepaid ? fm.prepaidFrom || undefined : undefined,
      lines: (fm.detailed ? fm.lines : [{ description: fm.description, quantity: '1', unit: '', unitPrice: fm.amount, discount: '0' }]).map((l: R) => ({ description: String(l.description || ''), quantity: String(l.quantity ?? ''), unit: String(l.unit || ''), unitPrice: String(l.unitPrice ?? ''), discount: String(l.discount || '0') })) };
    this.busy.set(true);
    try {
      const r: R = await firstValueFrom(fm.id ? this.http.patch(`/api/v1/general-expenses/${fm.id}`, { ...body, rev: fm.rev }) : this.http.post('/api/v1/general-expenses', body, this.gxHeaders()));
      this.gxf.set(null);
      try {
        const warn = await uploadAll(this.http, 'general-expenses', r.id, fm.files);
        if (warn) { this.toast.show(warn + (send ? ' — ومااتبعتش للاعتماد' : ''), 9000); await this.gxShow(r.id); await this.gxLoad(); return; }
        if (send) await firstValueFrom(this.http.post(`/api/v1/general-expenses/${r.id}/submit`, { rev: r.rev }, this.gxHeaders()));
        this.toast.show((send ? 'اتحفظ واتبعت للاعتماد' : 'تم الحفظ كمسودة') + ' — الإجمالي ' + money(r.total));
      } catch (err) { this.toast.show('اتحفظ مسودة، لكن ' + errorMessage(err, 'الإرسال ماتمّش')); }
      await this.gxShow(r.id); await this.gxLoad();
    } catch (err) { this.toast.show(errorMessage(err, 'تعذر الحفظ')); }
    finally { this.busy.set(false); }
  }
  gxView(id: string) { void this.gxShow(id); }
  private async gxShow(id: string) {
    try {
      this.gxd.set(await firstValueFrom(this.http.get<R>(`/api/v1/general-expenses/${id}`)));
      this.gxSetPay(this.gxpay, this.gxpay.payMethod);
      this.gxp.set(await firstValueFrom(this.http.get<R>(`/api/v1/general-expenses/${id}/preview`)).catch(() => null));
    } catch (err) { this.toast.show(errorMessage(err, 'المصروف غير موجود')); }
  }
  async gxSetLimit() {
    const cur = this.gxo()?.approvalLimit ?? '0';
    const v = await this.ask.prompt({ title: 'حد اعتماد المدير المالي', text: 'أي مصروف بالمبلغ ده أو أكتر يعتمده المدير المالي أو مدير النظام بس. صفر = من غير حد.', ok: 'حفظ', input: { label: 'المبلغ (ج.م)', value: cur === '0.000000' ? '0' : cur, ltr: true } });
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
  async exportGx() {
    try {
      const rows: R[] = []; let r: R;
      do { r = await this.gxPage(rows.length, 200); rows.push(...r.rows); } while (r.rows.length && rows.length < r.total);
      const led = this.ledgerOn(), head = ['الرقم', 'التاريخ', 'البند', 'البيان', 'مركز التكلفة', 'الدفع', 'الإجمالي', 'الحالة', 'القيد', ...(led ? ['المصدر'] : [])];
      const b = buildRows(head, rows.map((e: R) => [e.ledger ? '' : e.code || 'مسودة', fmtDate(e.expenseDate), `${e.accountCode} — ${e.accountName}`, e.description, e.costCenterName || '', e.payMethodLabel, e.total, e.status, e.journal?.number ?? '', ...(led ? [e.ledger ? e.sourceLabel : 'سند مصروف'] : [])]), [6]);
      const [title, sheet] = this.side() === 'cost' ? ['سندات التكاليف', 'التكاليف'] : ['سندات المصروفات', 'المصروفات'];
      await exportReport({ title, sheet, file: `${title.replace(/ /g, '-')}.xlsx`, head, rows: b.rows, decimals: b.decimals, wide: [2, 3] });
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر التصدير')); }
  }
}
