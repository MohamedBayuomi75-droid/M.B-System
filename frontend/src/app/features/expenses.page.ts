import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { fmtDate } from '../core/legacy-format';

import { buildRows, exportReport } from '../core/report-export';
import { errorMessage, SessionService } from '../core/session.service';
import { LegacyToast } from './legacy-toast';
import { money } from './supplier-extras.shared';
import { AttachmentsPanelComponent } from './attachments-panel.component';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;
interface Tab { id: string; label: string; codes?: string }
const EXPENSE_TABS: Tab[] = [
  { id: 'all', label: 'الكل', codes: '6' }, { id: 'office', label: 'المكتب والإدارية', codes: '612,613' }, { id: 'payroll', label: 'الرواتب ومنافع الإدارة', codes: '611' },
  { id: 'tenders', label: 'المناقصات والتسويق', codes: '62' }, { id: 'finance', label: 'تمويلية وأخرى', codes: '64,65' }, { id: 'recurring', label: 'المصاريف الدورية' },
];
const COST_TABS: Tab[] = [{ id: 'projects', label: 'تكلفة المشاريع' }, { id: 'gx', label: 'سندات تكاليف المواقع', codes: '5' }, { id: 'custody', label: 'عُهد المواقع والمشرفين' }];

/** سندات المصروفات (المجموعة 6)، ونفس المكوّن جوه /costs لسندات تكاليف المواقع (المجموعة 5) وعُهدها. */
@Component({
  selector: 'app-expenses',
  imports: [FormsModule, RouterLink, AttachmentsPanelComponent],
  styles: [`
    .gx-summary { margin-bottom: 14px; } .gx-summary > summary { cursor: pointer; font-weight: 700; margin-bottom: 8px; }
    .gx-q { margin: 0 0 8px; font-weight: 700; }
    .gx-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; } @media (max-width: 760px) { .gx-cols { grid-template-columns: 1fr; } }
    .gx-f { display: block; margin-bottom: 8px; }
    .gx-tabs { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
    .gx-custody { margin-bottom: 18px; } .gx-custody-head { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; margin-bottom: 8px; }
    .gx-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 10px; margin-bottom: 16px; }
    .gx-card { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; padding: 14px; text-align: start; cursor: pointer; background: #fffdf8; border: 1px solid #d8cdb4; border-radius: 12px; font: inherit; color: #2b2620; }
    .gx-card:hover, .gx-card:focus-visible { border-color: #b0512f; background: #f9f4e8; }
    .gx-card small { color: var(--ink-soft); }
    .gx-ic { font-size: 22px; }
    .gx-chips { display: flex; flex-wrap: wrap; gap: 8px; }
    .gx-more { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; padding-top: 12px; border-top: 1px dashed #d8cdb4; }
    .gx-step { display: flex; align-items: center; gap: 8px; margin: 16px 0 8px; font-weight: 800; }
    .gx-step > span { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; border-radius: 50%; background: #b0512f; color: #fff; font-size: 12px; }
    .gx-amount { font-size: 22px; font-weight: 800; }
    .gx-head { display: grid; grid-template-columns: 2fr 80px 80px 110px 90px 36px; gap: 6px; font-size: 12px; color: var(--ink-soft); margin-bottom: 4px; }
    .gx-extra { margin-top: 16px; border-top: 1px dashed #d8cdb4; padding-top: 10px; }
    .gx-extra summary { cursor: pointer; font-weight: 700; }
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
          } @else {
          <div class="btn-row" style="justify-content:flex-end;margin-bottom:10px;">
            @if (tab() === 'gx') { <button type="button" class="btn btn-outline btn-sm" id="expExport" (click)="exportGx()">تصدير Excel</button> }
            <button type="button" class="btn btn-primary" id="btnAddGx" [disabled]="!d.can.add" (click)="addNew()">+ إضافة تكلفة موقع / معدة</button>
          </div>
          }
          <div class="gx-tabs" role="tablist">
            @for (t of tabs(); track t.id) { <button type="button" role="tab" class="btn btn-sm" [id]="'expTab-' + t.id" [attr.aria-selected]="tab() === t.id" [class.btn-primary]="tab() === t.id" [class.btn-outline]="tab() !== t.id" (click)="showTab(t.id)">{{ t.label }}</button> }
          </div>

          @if (codes()) {
          @if (gx(); as g) {
            <div class="stats-row" id="gxStats">
              <div class="stat-card debt"><div class="num" id="gxSum">{{ money(g.cards.sum) }}</div><div class="lbl">{{ side() === 'cost' ? 'إجمالي تكاليف المواقع' : 'إجمالي المصروفات' }} ({{ g.cards.count }})</div></div>
              <div class="stat-card"><div class="num" id="gxPending">{{ g.cards.pending }}</div><div class="lbl">بانتظار الاعتماد</div></div>
              <div class="stat-card"><div class="num" id="gxUnposted">{{ g.cards.unposted }}</div><div class="lbl">معتمد ولسه مش مرحَّل</div></div>
              <div class="stat-card"><div class="num" id="gxNoFiles">{{ g.cards.noFiles }}</div><div class="lbl">من غير مرفق</div></div>
            </div>
            <div class="filters-bar filters-bar-inline" style="margin-bottom:10px;">
              <input type="search" class="input" id="gxQ" placeholder="بحث بالرقم أو البيان أو الجهة…" [(ngModel)]="gxQ" (keydown.enter)="gxLoad()" />
              <select class="input" id="gxStatusF" style="width:auto;" [(ngModel)]="gxStatus" (ngModelChange)="gxLoad()"><option value="">كل الحالات</option><option value="مسودة">مسودة</option><option value="بانتظار الاعتماد">بانتظار الاعتماد</option><option value="معتمد">معتمد</option><option value="مرفوض">مرفوض</option><option value="ملغي">ملغي</option></select>
              <label style="font-size:13px;">من <input class="input" type="date" id="gxFrom" [(ngModel)]="gxFrom" (ngModelChange)="gxLoad()" /></label>
              <label style="font-size:13px;">إلى <input class="input" type="date" id="gxTo" [(ngModel)]="gxTo" (ngModelChange)="gxLoad()" /></label>
              <label style="font-size:13px;display:flex;gap:4px;align-items:center;"><input type="checkbox" id="gxAttn" [(ngModel)]="gxAttn" (ngModelChange)="gxLoad()" /> يحتاج انتباه</label>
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
                  @for (b of gxBud()?.rows ?? []; track b.accountId) { <tr [attr.data-acc]="b.code"><td>{{ b.code }} — {{ b.name }}</td><td>{{ money(b.budget) }}</td><td>{{ money(b.used) }}</td><td [style.color]="b.over ? 'var(--debt)' : 'inherit'">{{ money(b.remaining) }}@if (b.over) { <span class="badge"> متعدّية</span> }</td></tr> } @empty { <tr><td colspan="4" style="text-align:center;color:var(--ink-soft);">مفيش ميزانيات للسنة دي</td></tr> }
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
            @if (!gxTreeOn()) { <div class="table-wrap"><table class="data-table" id="gxTable">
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
            </table></div> }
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
                <p id="gxNoCustody">مفيش عُهد معرّفة. العُهدة خزنة من نوع «عُهدة» باسم المسؤول عنها. @if (canTreasury) { <a routerLink="/accounting/treasury">عرّف عُهدة من شاشة الخزاين</a> }</p>
              }
            } @else { <p>{{ custodyError() || 'جاري التحميل…' }}</p> }
          }

            @if (tab() === 'recurring') {
              <div id="gxRecurringPanel" style="margin-bottom:14px;">
                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px;"><strong>مصروفات متكررة</strong>
                  <input class="input" id="gxrMonth" type="month" style="width:auto;" [(ngModel)]="gxrMonth" /><button type="button" class="btn btn-outline btn-sm" id="btnGxrGen" (click)="gxRecGenerate()">ولّد مسودات الشهر</button><button type="button" class="btn btn-primary btn-sm" id="btnGxrNew" (click)="gxrf.set({ name: '', accountId: '', description: '', amount: '', dayOfMonth: 1, payMethod: 'cash', projectId: '', creditAccountId: '' })">+ متكرر</button></div>
                <div class="table-wrap"><table class="data-table" id="gxRecurringTable"><thead><tr><th>الاسم</th><th>البند</th><th>المبلغ</th><th>اليوم</th><th>آخر شهر</th><th>الحالة</th><th></th></tr></thead><tbody>
                  @for (r of gxRec()?.rows ?? []; track r.id) { <tr [attr.data-rec]="r.id"><td>{{ r.name }}</td><td>{{ r.accountCode }} — {{ r.accountName }}</td><td>{{ money(r.amount) }}</td><td>{{ r.dayOfMonth }}</td><td>{{ r.lastMonth || '—' }}</td><td>{{ r.active ? 'شغّال' : 'موقوف' }}</td><td><button type="button" class="btn btn-outline btn-sm gxr-toggle" (click)="gxRecToggle(r)">{{ r.active ? 'إيقاف' : 'تشغيل' }}</button></td></tr> } @empty { <tr><td colspan="7" style="text-align:center;color:var(--ink-soft);">مفيش مصروفات متكررة</td></tr> }
                </tbody></table></div>
              </div>
            }

      } @else if (!error()) { <p>جاري التحميل…</p> }
    </div>

      @if (gxf(); as fm) {
      <div class="modal-overlay" id="gxModal" (click)="gxf.set(null)">
        <div class="modal" style="max-width:960px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>{{ fm.id ? 'تعديل' : 'إضافة' }} {{ side() === 'cost' ? 'تكلفة موقع / معدة' : 'مصروف' }}</h3><button type="button" class="modal-close" (click)="gxf.set(null)">×</button></div>
          <div class="modal-body">
            <div class="gx-cols">
              <div>
                <label class="gx-f">ابحث بالكود أو الاسم<input class="input" type="search" id="gxSearch" [placeholder]="side() === 'cost' ? 'مثال: سولار، نقل، 5151' : 'مثال: إيجار، كهرباء، 6121'" [ngModel]="fm.search" (ngModelChange)="gxSearchChanged(fm, $event)" /></label>
                <label class="gx-f">البند *<select class="input" id="gxAccount" [(ngModel)]="fm.accountId" (ngModelChange)="gxAccountChanged(fm)"><option value="">— اختر البند —</option>@for (g of gxGroups(fm); track g.name) { <optgroup [label]="g.name">@for (i of g.items; track i.accountId) { <option [value]="i.accountId">{{ i.code }} — {{ i.name }}</option> }</optgroup> }</select></label>
                @if (gxItem(fm); as it) {
                  @if (autoNote(it); as note) { <div class="alert" id="gxAutoNote">{{ note }}</div> }
                  @if (it.requiresAttachment || it.maxAmount) { <p class="page-sub" id="gxHints">@if (it.requiresAttachment) { محتاج إيصال أو فاتورة قبل الإرسال. } @if (it.maxAmount) { أقصى مبلغ {{ money(it.maxAmount) }}. }</p> }
                }
                @if (bidBond(fm.search) || bidBond(fm.description)) { <div class="alert alert-danger" id="gxBidBond">التأمين الابتدائي مبلغ مسترد بيتسجّل ضمن الأصول (مدينون وتأمينات) مش مصروف. العمولة والرسوم بس هي المصروف.</div> }
                @if (side() === 'cost') {
                  <label class="gx-f">المشروع *<select class="input" id="gxCc" [(ngModel)]="fm.costCenterId" (ngModelChange)="fm.boqItemId = ''; gxLoadBoq(fm)" [disabled]="fm.split"><option value="">— اختر المشروع —</option>@for (c of gxProjectCenters(); track c.id) { <option [value]="c.id">{{ c.name }} ({{ c.code }})</option> }</select></label>
                  @if (!fm.split && gxBoq().length) { <label class="gx-f">بند المقايسة (اختياري)<select class="input" id="gxBoq" [(ngModel)]="fm.boqItemId"><option value="">— من غير بند —</option>@for (i of gxBoq(); track i.id) { <option [value]="i.id">{{ i.code }} {{ i.name }}</option> }</select></label> }
                }
                @if (gxEquipmentFirst(fm)) { <label class="gx-f">{{ side() === 'cost' ? 'المعدة' : 'السيارة الإدارية' }}<select class="input" id="gxEquipment" [(ngModel)]="fm.equipmentId"><option value="">— من غير تحديد —</option>@for (e of gxo()?.equipment ?? []; track e.id) { <option [value]="e.id">{{ e.name }}</option> }</select></label> }
                @if (isTender(fm)) { <label class="gx-f">اسم المناقصة / الجهة (اختياري)<input class="input" id="gxTender" [(ngModel)]="fm.partyName" /></label> }
                <label class="gx-f">البيان *<input class="input" id="gxDesc" placeholder="مثال: إيجار المقر عن شهر ديسمبر" [(ngModel)]="fm.description" /></label>
              </div>
              <div>
                <div class="form-grid form-grid-2">
                  @if (!fm.detailed) { <label>المبلغ *<input class="input" id="gxAmount" type="number" min="0" step="any" [(ngModel)]="fm.amount" /></label> }
                  <label>التاريخ *<input class="input" id="gxDate" type="date" [(ngModel)]="fm.expenseDate" /></label>
                </div>
                <p class="gx-f" style="margin:8px 0 4px;">طريقة الدفع</p>
                <div class="gx-chips" id="gxPay">
                  @for (m of gxPayMethods(); track m.code) { <button type="button" class="btn" [attr.data-pay]="m.code" [attr.aria-pressed]="fm.payMethod === m.code" [class.btn-primary]="fm.payMethod === m.code" [class.btn-outline]="fm.payMethod !== m.code" (click)="gxSetPay(fm, m.code)">{{ m.label }}</button> }
                </div>
                @if (fm.payMethod !== 'credit') {
                  <label class="gx-f">{{ fm.payMethod === 'bank' ? 'البنك' : fm.payMethod === 'sites' ? 'العُهدة' : 'الخزنة' }} (المتاح)<select class="input" id="gxTreasury" [(ngModel)]="fm.payAccountId">@if (!fm.payAccountId) { <option value="">{{ gxTreasuries(fm.payMethod).length ? '' : 'مفيش خزنة معرّفة — ' }}الحساب الافتراضي{{ availText(gxo()?.defaults?.[fm.payMethod]) }}</option> }@for (x of gxTreasuries(fm.payMethod); track x.accountId) { <option [value]="x.accountId">{{ x.name }}{{ availText(x.available) }}</option> }</select></label>
                } @else {
                  <label class="gx-f">حساب الالتزام (آجل) *<select class="input" id="gxCredit" [(ngModel)]="fm.creditAccountId"><option value="">— اختر —</option>@for (a of gxo()?.creditAccounts ?? []; track a.id) { <option [value]="a.id">{{ a.name }} ({{ a.code }})</option> }</select></label>
                  <label class="gx-f">تاريخ الاستحقاق<input class="input" id="gxDue" type="date" [(ngModel)]="fm.dueDate" /></label>
                }
                <div class="gx-f"><span>صورة الإيصال أو الفاتورة (اختياري)</span>
                  <div style="display:flex;gap:8px;align-items:center;margin-top:4px;"><label class="btn btn-outline btn-sm" style="margin:0;">📎 اختيار ملف<input type="file" id="gxFile" hidden accept=".pdf,.jpg,.jpeg,.png,.docx,.xlsx" (change)="gxPickFile(fm, $event)" /></label><small id="gxFileName">{{ fm.file?.name || 'لم يتم اختيار ملف' }}</small></div>
                </div>
              </div>
            </div>

            <details class="gx-extra" [open]="fm.extra || fm.detailed" (toggle)="fm.extra = $any($event.target).open">
              <summary id="gxExtra">تفاصيل إضافية (اختياري): الجهة، المستند، المدفوع مقدماً، تفصيل الكمية والسعر، ملاحظات</summary>
              <div class="form-grid form-grid-2" style="margin-top:10px;">
                @if (side() === 'expense') { <label>مركز التكلفة<select class="input" id="gxCc" [(ngModel)]="fm.costCenterId"><option value="">— الإدارة العامة —</option>@for (c of gxo()?.costCenters ?? []; track c.id) { <option [value]="c.id">{{ c.name }} ({{ c.code }})</option> }</select></label> }
                @if (!isTender(fm)) { <label>الشخص / الجهة المستفيدة<input class="input" id="gxParty" list="gxPeople" autocomplete="off" [(ngModel)]="fm.partyName" /></label><datalist id="gxPeople">@for (n of gxo()?.people ?? []; track n) { <option [value]="n"></option> }</datalist> }
                <label>نوع المستند<select class="input" id="gxDocType" [(ngModel)]="fm.docType">@for (x of gxo()?.docTypes ?? []; track x.code) { <option [value]="x.code">{{ x.label }}</option> }</select></label>
                <label>رقم المستند<input class="input" id="gxExt" [(ngModel)]="fm.externalRef" /></label>
                <label>مدفوع مقدماً (يتوزّع على شهور)<select class="input" id="gxPrepaid" [(ngModel)]="fm.prepaid"><option [ngValue]="false">لا</option><option [ngValue]="true">أيوه</option></select></label>
                @if (fm.prepaid) {
                  <label>عدد الشهور (2–60) *<input class="input" id="gxMonths" type="number" min="2" max="60" step="1" [(ngModel)]="fm.prepaidMonths" /></label>
                  <label>أول شهر إطفاء<input class="input" id="gxPrepaidFrom" type="date" [(ngModel)]="fm.prepaidFrom" /></label>
                }
                @if (gxSplittable(fm)) { <label>توزيع على أكتر من مشروع<select class="input" id="gxSplit" [(ngModel)]="fm.split"><option [ngValue]="false">لا</option><option [ngValue]="true">أيوه</option></select></label> }
              </div>
              <div class="btn-row" style="margin:10px 0;">
                <button type="button" class="btn btn-outline btn-sm" id="btnGxDetail" (click)="gxToggleDetail(fm)">{{ fm.detailed ? 'مبلغ واحد' : 'تفصيل ببنود (كمية × سعر)' }}</button>
                @if (fm.detailed) { <button type="button" class="btn btn-outline btn-sm" id="btnGxAddLine" (click)="fm.lines.push({ description: '', quantity: '1', unit: '', unitPrice: '', discount: '0' })">+ بند</button> }
              </div>
              @if (fm.detailed) {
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
              @if (fm.split) {
                <div id="gxAllocBox" style="margin-top:12px;">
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
              <label style="display:block;margin-top:10px;">ملاحظات<textarea class="input" id="gxNotes" rows="2" [(ngModel)]="fm.notes"></textarea></label>
            </details>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" (click)="gxf.set(null)">إلغاء</button>
            <button type="button" class="btn btn-outline" id="btnGxSave" [disabled]="busy()" (click)="gxSave()">حفظ كمسودة</button>
            <button type="button" class="btn btn-primary" id="btnGxSaveSend" [disabled]="busy()" (click)="gxSave(true)">حفظ وإرسال للاعتماد</button>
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
            <label>البند *<select class="input" id="gxrAcc" [(ngModel)]="rf.accountId"><option value="">— اختر —</option>@for (i of listItems(); track i.accountId) { <option [value]="i.accountId">{{ i.code }} — {{ i.name }}</option> }</select></label>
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
                <select class="input" [(ngModel)]="r.accountId"><option value="">— البند —</option>@for (i of listItems(); track i.accountId) { <option [value]="i.accountId">{{ i.code }} — {{ i.name }}</option> }</select>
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
    }`,
})
export class ExpensesPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly http = inject(HttpClient);
  private readonly toast = new LegacyToast();
  readonly d = signal<R>(null);
  readonly gx = signal<R>(null);
  readonly gxo = signal<R>(null);
  readonly gxf = signal<R>(null);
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
  min = Math.min;
  readonly error = signal('');
  readonly busy = signal(false);
  money = money; fmtDate = fmtDate;

  ngOnInit() {
    if (this.side() === 'cost') this.tab.set('projects');
    void this.load();
    const add = this.route.snapshot.queryParamMap.get('add');
    // الروابط القديمة: إضافة تكلفة من صفحة المصروفات بتروح للتكاليف
    if (add === 'cost' && this.side() === 'expense') setTimeout(() => void this.router.navigate(['/costs'], { queryParams: { add: 'cost' }, replaceUrl: true }));
    else if (add === this.side()) this.addNew();
  }
  /** الصفحة دي للمصروفات (6)، أو جوه /costs لتكاليف المواقع (5) */
  // الراوتر بيحط undefined في المدخلات اللي ملهاش قيمة، فالتحويل بيرجّعها للمصروفات
  readonly side = input<'expense' | 'cost', unknown>('expense', { transform: (v) => (v === 'cost' ? 'cost' : 'expense') });
  readonly tabChange = output<string>();
  readonly tabs = computed<Tab[]>(() => this.side() === 'cost' ? COST_TABS : EXPENSE_TABS);
  readonly tab = signal('all');
  readonly codes = computed(() => this.tabs().find((x) => x.id === this.tab())?.codes ?? '');
  readonly custodies = signal<R[] | null>(null);
  readonly custodyError = signal('');
  readonly canTreasury = inject(SessionService).can('gl.treasury', 'view');
  gxQ = '';
  showTab(id: string) {
    this.tab.set(id); this.tabChange.emit(id);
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
  gxProjectCenters(): R[] { return (this.gxo()?.costCenters ?? []).filter((c: R) => c.projectId); }
  isTender(fm: R): boolean { return String(this.gxItem(fm)?.code ?? '').startsWith('62'); }
  autoNote(it: R): string {
    if (!it.autoFed) return '';
    if (it.code === '6111' || it.code === '6112') return 'مسيّر الرواتب بيرحّل البند ده تلقائياً — سجّله هنا بس لو مش داخل المسيّر، عشان مايتكررش.';
    return 'البند ده بيترحّل تلقائياً من مصدر تاني (فواتير، مخازن، وقود، مسيّر…) — اتأكد إنه مش متسجّل هناك عشان مايتكررش.';
  }
  gxSearchChanged(fm: R, q: string) {
    fm.search = q;
    const found = this.gxItems(fm).filter((x) => `${x.code} ${x.name}`.includes(q.trim()));
    if (q.trim() && found.length === 1) { fm.accountId = found[0].accountId; this.gxAccountChanged(fm); }
  }
  gxAccountChanged(fm: R) { if (!this.gxEquipmentFirst(fm)) fm.equipmentId = ''; }
  gxPickFile(fm: R, ev: Event) { fm.file = (ev.target as HTMLInputElement).files?.[0] ?? null; }
  async load() {
    this.error.set('');
    void this.gxLoad();
    try { this.d.set(await firstValueFrom(this.http.get<R>('/api/v1/expenses'))); }
    catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل المصاريف')); }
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
  gxTreasuries(method: string): R[] { const kind = method === 'bank' ? 'bank' : method === 'sites' ? 'custody' : 'cash'; return (this.gxo()?.treasuries ?? []).filter((t: R) => t.kind === kind); }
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
    if (this.codes()) p = p.set('codes', this.codes());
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
    if (this.gxQ) p = p.set('q', this.gxQ);
    if (this.codes()) p = p.set('codes', this.codes());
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
  gxItems(fm: R): R[] { return this.byCodes(fm.codes); }
  gxItem(fm: R): R { return this.gxo()?.items?.find((i: R) => i.accountId === fm.accountId); }
  /** بنود المعدات والسيارات: المعدة بتظهر مع البيانات الأساسية، غير كده في «تفاصيل إضافية» */
  gxEquipmentFirst(fm: R): boolean { const it = this.gxItem(fm); if (!it) return false;
    if (this.side() === 'expense') return it.code === '6135';
    return String(it.code).startsWith('513') || /معد|مركب|سيار|وقود|سولار|زيوت|إطار|كاوتش|قطع غيار/.test(`${it.group} ${it.name}`);
  }
  /** تنبيه بس — السيرفر هو اللي بيرفض */
  bidBond(text: string): boolean { return /تأمين\s+(ال)?(ابتدائ[يى]|مناقص[ةه]|عطاء|مزايد[ةه])/.test(text || '') && !/مصاريف|مصروف|عمول[ةه]|رسوم|أتعاب/.test(text); }
  gxGroups(fm: R): { name: string; items: R[] }[] {
    const out: { name: string; items: R[] }[] = [];
    const q = String(fm.search || '').trim();
    for (const i of this.gxItems(fm).filter((x) => !q || `${x.code} ${x.name}`.includes(q) || x.accountId === fm.accountId)) { const name = i.group || 'أخرى'; const g = out.find((x) => x.name === name); if (g) g.items.push(i); else out.push({ name, items: [i] }); }
    return out;
  }
  /** المبلغ الواحد = بند واحد بكمية 1؛ الإجمالي بيتحسب على السيرفر */
  gxToggleDetail(fm: R) {
    if (!fm.detailed) fm.lines = [{ description: fm.description, quantity: '1', unit: '', unitPrice: fm.amount, discount: '0' }];
    else if (fm.lines.length > 1) { this.toast.show('امسح البنود الزيادة الأول'); return; }
    else fm.amount = fm.lines[0].unitPrice;
    fm.detailed = !fm.detailed;
  }
  async gxOpen(cur: R | null) {
    try {
      if (!this.gxo()) this.gxo.set(await firstValueFrom(this.http.get<R>('/api/v1/general-expenses/options')));
      const o = this.gxo();
      this.gxd.set(null);
      this.gxf.set(cur
        ? { id: cur.id, codes: this.side() === 'cost' ? '5' : '6', rev: cur.rev, accountId: cur.accountId, equipmentId: cur.equipmentId || '', boqItemId: cur.boqItemId || '', search: '', expenseDate: cur.expenseDate, costCenterId: cur.costCenterId || '', payMethod: cur.payMethod, payAccountId: cur.payAccountId || '', creditAccountId: cur.creditAccountId || '', dueDate: cur.dueDate || '', prepaid: !!cur.prepaidMonths, split: !!cur.allocations, allocs: (cur.allocations?.rows ?? []).map((a: R) => ({ projectId: a.projectId, amount: a.amount })), prepaidMonths: cur.prepaidMonths || 12, prepaidFrom: cur.prepaidFrom || '', partyName: cur.partyName, docType: cur.docType, externalRef: cur.externalRef, description: cur.description, notes: cur.notes, detailed: true, amount: '', extra: !!(cur.prepaidMonths || cur.allocations || cur.partyName || cur.externalRef || cur.notes), lines: cur.lines.map((l: R) => ({ description: l.description, quantity: l.quantity, unit: l.unit, unitPrice: l.unitPrice, discount: l.discount })) }
        : { id: null, rev: 0, codes: this.sideCodes(), search: '', equipmentId: '', boqItemId: '', accountId: '', expenseDate: new Date().toISOString().slice(0, 10), costCenterId: '', payMethod: o.payMethods[0]?.code || 'cash', payAccountId: this.firstTreasury(o.payMethods[0]?.code || 'cash'), creditAccountId: '', dueDate: '', prepaid: false, split: false, allocs: [{ projectId: '', amount: '' }], prepaidMonths: 12, prepaidFrom: '', partyName: '', docType: 'none', externalRef: '', description: '', notes: '', detailed: false, amount: '', extra: false, lines: [{ description: '', quantity: '1', unit: '', unitPrice: '', discount: '0' }] });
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
  async gxSave(send = false) {
    const fm = this.gxf(); if (!fm) return;
    if (!fm.accountId) { this.toast.show('اختر بند المصروف'); return; }
    if (this.side() === 'cost' && !fm.split && !fm.costCenterId) { this.toast.show('اختر المشروع'); return; }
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
      this.gxf.set(null);
      try {
        if (fm.file) {
          const data = new FormData(); data.append('file', fm.file, fm.file.name);
          await firstValueFrom(this.http.post('/api/attachments', data, { params: new HttpParams().set('collection', 'general-expenses').set('recordId', r.id) }));
        }
        if (send) await firstValueFrom(this.http.post(`/api/v1/general-expenses/${r.id}/submit`, { rev: r.rev }, this.gxHeaders()));
        this.toast.show((send ? 'اتحفظ واتبعت للاعتماد' : 'تم الحفظ كمسودة') + ' — الإجمالي ' + money(r.total));
      } catch (err) { this.toast.show('اتحفظ مسودة، لكن ' + errorMessage(err, send ? 'الإرسال ماتمّش' : 'المرفق ماترفعش')); }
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
  async exportGx() {
    let p = new HttpParams().set('limit', '200');
    for (const [k, v] of [['status', this.gxStatus], ['q', this.gxQ], ['from', this.gxFrom], ['to', this.gxTo], ['attention', this.gxAttn ? '1' : ''], ['codes', this.codes()]] as const) if (v) p = p.set(k, v);
    try {
      const r: R = await firstValueFrom(this.http.get<R>('/api/v1/general-expenses', { params: p }));
      const head = ['الرقم', 'التاريخ', 'البند', 'البيان', 'مركز التكلفة', 'الدفع', 'الإجمالي', 'الحالة'];
      const b = buildRows(head, r.rows.map((e: R) => [e.code || 'مسودة', e.expenseDate, e.accountName, e.description, e.costCenterName || '', e.payMethodLabel, e.total, e.status]), [6]);
      await exportReport({ title: 'سندات المصروفات', sheet: 'المصروفات', file: 'سندات-المصروفات.xlsx', head, rows: b.rows, decimals: b.decimals, wide: [2, 3] });
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر التصدير')); }
  }
}
