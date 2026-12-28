import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { PartyDeactivateComponent } from './party-deactivate.component';
import { DayPipe } from '../core/display.pipes';

import { errorMessage, SessionService } from '../core/session.service';
import { DocAttachComponent } from './client-tools';
import { InventoryPage, InvPanel } from './inventory.page';
import { LegacyToast } from './legacy-toast';

interface Bal { locationId: string; balance: string; reserved: string }
interface Item { id: string; code: string; internalCode?: string; name: string; unit: string; category: string; minQty: string | null; notes: string; avgCost: string | null; lastCost: string | null; rev: number; balances: Bal[]; total: string; issues: string[] }
interface Loc { id: string; name: string; notes: string; rev: number; inactive?: boolean }
interface LocCheck { balances: { itemId: string; name: string; unit: string; qty: string }[]; openAdjustments: number; openCounts: number; inactive: boolean; action: 'delete' | 'deactivate' | 'blocked' }
interface Move { id: string; type: string; itemId: string; qty: number; locationId?: string; toLocationId?: string; date?: string; adjustmentId?: string; supplierInvoiceId?: string; supplierName?: string; project?: string; notes?: string }
interface Adj { id: string; kind: string; direction: string; itemId: string; locationId: string; toLocationId: string | null; qty: string; reason: string; status: string; postError: string | null; createdBy: string; projectId: string | null }
interface Source { itemId: string; description: string; supplierCodes: string[]; lastSupplier: string; lastPrice: string }
interface Unlisted { name: string; internalCode: string; unit: string; supplier: string }
type Tab = 'stock' | 'items' | 'moves' | 'locations' | 'adjustments';

const KINDS: [string, string][] = [['increase', 'تسوية زيادة'], ['deficit', 'تسوية عجز'], ['damage', 'تلف أو إعدام'], ['correction', 'تصحيح خطأ تسجيل'], ['stocktake', 'نتيجة جرد'], ['transfer', 'تحويل مخزني']];
const STATUS: Record<string, string> = { draft: 'مسودة', submitted: 'بانتظار الاعتماد', approved: 'معتمدة (لم تُرحّل)', posted: 'مرحّلة', rejected: 'مرفوضة', returned: 'مرتجعة', cancelled: 'ملغاة', withdrawn: 'مسحوبة' };
const TYPES: Record<string, string> = { in: 'استلام', out: 'صرف', transfer: 'تحويل', adjust_in: 'تسوية+', adjust_out: 'تسوية-' };
const TITLES: Record<Tab, [string, string]> = {
  stock: ['المخازن', 'أصناف · أرصدة · استلام من الموردين · صرف على المشاريع'], items: ['الأصناف', 'كتالوج أصناف المخزن'],
  moves: ['حركات المخزن', 'استلام · صرف · تحويل · تسوية'], locations: ['المخازن / المواقع', 'مواقع التخزين'], adjustments: ['التسويات المخزنية', 'طلب ← اعتماد ← ترحيل آلي (B-51)'],
};
const PAGE_SIZE = 20;
/** تطبيع البحث (زي smartMatch): همزات/ى/ة/تشكيل وحالة الحروف — كل كلمة لازم تتلاقي */
const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').trim();
const matches = (q: string, fields: unknown[]) => { const t = norm(q).split(/\s+/).filter(Boolean); const hay = norm(fields.join(' ')); return t.every((x) => hay.includes(x)); };

/**
 * المخازن — بنفس شكل الواجهة القديمة (DEC-0093/DEC-0097): renderer/modules/warehouses/pages-home.js (التبويبات الأربعة والكروت
 * والفلاتر والجداول والصفحات) ونوافذ الصنف والمخزن والتحويل، بكلاسات legacy-skin.css. تبويب «التسويات» إضافة (B-51) بنفس الشكل.
 * الأرصدة والملاحظات وكود الحركة من السيرفر بنفس قواعد الدوال القديمة (tests-merge/phase65.js). B-50 بيتفرض من قاعدة البيانات.
 * الاستلام والصرف بتكلفتهم، والتكلفة والقيمة، وحذف الصنف: من الشاشة الكاملة لحد اعتماد معادلة التكلفة (B-20) — DEC-0097.
 */
@Component({
  selector: 'app-warehouses',
  imports: [InventoryPage, PartyDeactivateComponent, DocAttachComponent, FormsModule, NgTemplateOutlet, RouterLink, DayPipe],
  template: `
    <div class="page">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
        <div><h2 class="page-title" style="margin:0;">{{ title()[0] }}</h2><p class="page-sub" style="margin:4px 0 0;">{{ title()[1] }}</p></div>
        <div class="btn-row page-header-actions">
          @if (tab() === 'items' || tab() === 'locations') { <button type="button" class="btn btn-outline btn-sm" id="btnWhBack" (click)="setTab('stock')">رجوع للأرصدة</button> }
          @else {
            @if (current()?.inactive) { <span class="badge badge-muted" id="whInactive">المخزن موقوف</span> @if (canDelete) { <button type="button" class="btn btn-sm btn-primary" id="btnWhReactivate" (click)="askDelete(current()!)">تشغيل المخزن</button> } }
            @else if (canAdd) {
              <span class="btn-row" style="gap:6px;flex-wrap:wrap;align-items:center;" id="whActions">
                <button type="button" class="btn btn-sm btn-primary" id="btnWhIn" (click)="openPanel('receive')">⬇️ استلام@if (awaiting()) { <span class="wh-badge" id="whAwaiting">{{ awaiting() }}</span> }</button>
                <button type="button" class="btn btn-sm btn-outline" id="btnWhOut" (click)="openPanel('issue')">⬆️ صرف</button>
                <button type="button" class="btn btn-sm btn-outline" id="btnWhTransferMany" (click)="openPanel('transfer')">↔️ نقل أصناف بين المخازن</button>
                <button type="button" class="btn btn-sm btn-outline" id="btnWhConvert" (click)="openPanel('convert')">🔁 تحويل خامات لصنف جديد</button>
                <button type="button" class="btn btn-sm btn-outline" id="btnWhCount" (click)="openPanel('count')">📋 جرد مخزن</button>
                @if (current(); as w) { @if (canEdit) { <button type="button" class="btn btn-sm btn-outline" id="btnWhEditLoc" (click)="openLoc(w)">✏️ تعديل المخزن</button> }
                @if (canDelete) { <button type="button" class="btn btn-sm btn-outline" id="btnWhDelLoc" (click)="askDelete(w)">🗑️ حذف المخزن</button> } }
                @else { <button type="button" class="btn btn-sm btn-outline" id="btnWhLocs" (click)="setTab('locations')">🏬 المخازن</button> }
              </span>
            }
          }
          @if (canAdd && tab() === 'items') { <a class="btn btn-outline btn-sm" id="btnWhImport" routerLink="/excel-import" [queryParams]="{type:'whItems'}">📥 استيراد</a><button type="button" class="btn btn-primary btn-sm" id="btnWhAddItem" (click)="openItem()">+ صنف</button> }
          @if (canAdd && tab() === 'locations') { <button type="button" class="btn btn-primary btn-sm" id="btnWhAddLoc" (click)="openLoc()">+ مخزن</button> }
          @if (canAdd && tab() === 'adjustments') { <button type="button" class="btn btn-primary btn-sm" id="btnWhAddAdj" (click)="openAdj()">+ تسوية</button> }
        </div>
      </div>
      @if (tab() !== 'items' && tab() !== 'locations') {
        <div class="btn-row" style="margin-bottom:12px;flex-wrap:wrap;gap:6px;" id="whTabs">
          @for (t of tabs; track t[0]) { <button type="button" class="btn btn-sm wh-tab" [class.btn-primary]="tab() === t[0]" [class.btn-outline]="tab() !== t[0]" [attr.data-tab]="t[0]" (click)="setTab(t[0])">{{ t[1] }}</button> }
        </div>
      }
      @if (error() && !modal()) { <div class="err" role="alert" id="whError">{{ error() }}</div> }

      @switch (tab()) {
        @case ('stock') {
          <div class="stats-row" style="margin-bottom:12px;display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:10px;" id="whStats">
            <div class="stat-card"><div class="num">{{ loc ? stockRows().length : items().length }}</div><div class="lbl">أصناف</div></div>
            @if (!loc) { <div class="stat-card"><div class="num">{{ locations().length }}</div><div class="lbl">مخازن</div></div> }
            <div class="stat-card"><div class="num">{{ loc ? moveRows().length : movementsCount() }}</div><div class="lbl">حركات</div></div>
            <div class="stat-card" title="القيمة في الشاشة الكاملة لحد اعتماد معادلة التكلفة (B-20)"><div class="num">—</div><div class="lbl">قيمة المخزون</div></div>
          </div>
          <div class="filters-bar">
            <input type="search" id="whSearch" class="input" placeholder="بحث أصناف..." style="min-width:200px;flex:1;" [(ngModel)]="q" (ngModelChange)="page.set(1)" />
            <select id="whLoc" class="input" style="min-width:160px;" [(ngModel)]="loc" (ngModelChange)="page.set(1)"><option value="">كل المخازن</option>@for (l of locations(); track l.id) { <option [value]="l.id">{{ l.name }}</option> }</select>
          </div>
          @if (low) { <div class="alert" id="whLow">عرض: الأصناف تحت حد الطلب <button type="button" class="btn btn-outline btn-sm" (click)="low = false; page.set(1)">عرض الكل</button></div> }
          <div class="table-wrap"><table class="data-table" id="whItems">
            <thead><tr><th>الكود</th><th>الكود الداخلي</th><th>الصنف</th><th>الوحدة</th><th>الرصيد</th><th>تكلفة متوسطة</th><th>القيمة</th><th>ملاحظات</th></tr></thead>
            <tbody>
              @for (i of pageOf(stockRows()); track i.id) {
                <tr [attr.data-id]="i.id"><td>{{ i.code }}</td><td>{{ i.internalCode || '—' }}</td><td><strong>{{ i.name }}</strong></td><td>{{ i.unit }}</td><td [attr.data-total]="i.total"><strong>{{ qtyAt(i) }}</strong></td>
                  <td>{{ cost(i) }}</td><td title="في الشاشة الكاملة (B-20)">—</td>
                  <td class="notes-cell">@if (i.issues.length) { <ul class="notes-list" [title]="i.issues.join('\\n')">@for (x of i.issues.slice(0, 3); track $index) { <li>{{ x }}</li> }</ul> } @else { <span class="notes-ok">✓ مكتمل</span> }</td></tr>
              } @empty { <tr><td colspan="8" style="text-align:center;color:var(--ink-soft);padding:24px;">لا أصناف برصيد هنا — استلم بضاعة، أو أضف صنف من كارت «الأصناف»</td></tr> }
            </tbody>
          </table></div>
          <ng-container *ngTemplateOutlet="pager; context: { $implicit: stockRows().length }" />
        }
        @case ('items') {
          <div class="filters-bar"><input type="search" id="whSearch" class="input" placeholder="بحث..." style="min-width:220px;" [(ngModel)]="q" (ngModelChange)="page.set(1)" /></div>
          <div class="table-wrap"><table class="data-table" id="whItemsList">
            <thead><tr><th>الكود</th><th>الكود الداخلي</th><th>الصنف</th><th>الوصف</th><th>الوحدة</th><th>كود المورد</th><th>آخر مورد</th><th>آخر سعر</th><th>حد الطلب</th><th></th></tr></thead>
            <tbody>
              @for (i of pageOf(itemRows()); track i.id) {
                <tr [attr.data-id]="i.id"><td>{{ i.code }}</td><td><strong>{{ i.internalCode || '—' }}</strong></td><td><strong>{{ i.name }}</strong>@if (i.category) { <div class="muted" style="font-size:11px;">{{ i.category }}</div> }</td><td>{{ src(i.id)?.description || i.notes || '—' }}</td><td>{{ i.unit }}</td><td>@for (c of src(i.id)?.supplierCodes ?? []; track c) { <div>{{ c }}</div> } @empty { — }</td><td>{{ src(i.id)?.lastSupplier || '—' }}</td><td>{{ src(i.id)?.lastPrice || '—' }}</td><td>{{ i.minQty ?? '—' }}</td>
                  <td style="white-space:nowrap;">@if (canEdit) { <button type="button" class="icon-btn btn-edit-item" [attr.data-id]="i.id" (click)="openItem(i)">✏️</button> } <app-party-deactivate kind="item" [id]="i.id" [name]="i.name" /></td></tr>
              } @empty { <tr><td colspan="10" style="text-align:center;color:var(--ink-soft);padding:24px;">لا أصناف</td></tr> }
            </tbody>
          </table></div>
          <ng-container *ngTemplateOutlet="pager; context: { $implicit: itemRows().length }" />
          @if (unlisted().length) {
            <h3 style="margin:16px 0 6px;">أصناف في الفواتير ولسه مش في المخزن ({{ unlisted().length }})</h3>
            <div class="table-wrap"><table class="data-table" id="whUnlisted">
              <thead><tr><th>الكود الداخلي</th><th>الصنف</th><th>الوحدة</th><th>المورد</th><th></th></tr></thead>
              <tbody>@for (x of unlisted(); track x.internalCode + x.name) { <tr><td>{{ x.internalCode || '—' }}</td><td>{{ x.name }}</td><td>{{ x.unit || '—' }}</td><td>{{ x.supplier }}</td><td>@if (canAdd) { <button type="button" class="btn btn-outline btn-sm btn-add-unlisted" [disabled]="busy()" (click)="addUnlisted(x)">+ أضف للأصناف</button> }</td></tr> }</tbody>
            </table></div>
          }
        }
        @case ('moves') {
          <div class="filters-bar">
            <input type="search" id="whSearch" class="input" placeholder="بحث..." style="min-width:200px;flex:1;" [(ngModel)]="q" (ngModelChange)="page.set(1)" />
            <select id="whLoc" class="input" style="min-width:160px;" [(ngModel)]="loc" (ngModelChange)="page.set(1)"><option value="">كل المخازن</option>@for (l of locations(); track l.id) { <option [value]="l.id">{{ l.name }}</option> }</select>
          </div>
          <div class="table-wrap"><table class="data-table" id="whMoves">
            <thead><tr><th>الكود</th><th>التاريخ</th><th>النوع</th><th>الصنف</th><th>الكمية</th><th>المخزن</th><th>مرجع</th><th></th></tr></thead>
            <tbody>
              @for (m of pageOf(moveRows()); track m.id) {
                <tr [attr.data-id]="m.id"><td>{{ m.id }}</td><td>{{ m.date | day }}</td><td>{{ typeLabel(m.type) }}</td><td>{{ itemName(m.itemId) }}</td><td><strong>{{ m.qty }}</strong></td><td>{{ locName(m.locationId) }}</td><td>{{ ref(m) }}</td><td><app-doc-attach collection="warehouses.movements" [recordId]="m.id" [canEdit]="canEdit" /></td></tr>
              } @empty { <tr><td colspan="8" style="text-align:center;color:var(--ink-soft);padding:24px;">لا حركات</td></tr> }
            </tbody>
          </table></div>
          <ng-container *ngTemplateOutlet="pager; context: { $implicit: moveRows().length }" />
        }
        @case ('locations') {
          <div class="table-wrap"><table class="data-table" id="whLocations">
            <thead><tr><th>الكود</th><th>الاسم</th><th>ملاحظات</th><th></th></tr></thead>
            <tbody>
              @for (l of locations(); track l.id) {
                <tr [attr.data-id]="l.id"><td>{{ l.id }}</td><td><strong>{{ l.name }}</strong>@if (l.inactive) { <span class="badge badge-muted loc-off">موقوف</span> }</td><td>{{ l.notes }}</td><td>@if (canEdit) { <button type="button" class="icon-btn btn-edit-loc" [attr.data-id]="l.id" (click)="openLoc(l)">✏️</button> } @if (canDelete) { <button type="button" class="icon-btn icon-del btn-del-loc" [attr.data-id]="l.id" title="حذف المخزن" (click)="askDelete(l)">🗑️</button> }</td></tr>
              } @empty { <tr><td colspan="4" style="text-align:center;color:var(--ink-soft);">لا مخازن</td></tr> }
            </tbody>
          </table></div>
        }
        @case ('adjustments') {
          <div class="table-wrap"><table class="data-table" id="whAdjs">
            <thead><tr><th>النوع</th><th>الصنف</th><th>المخزن</th><th>الكمية</th><th>السبب</th><th>الحالة</th><th></th></tr></thead>
            <tbody>
              @for (a of adjRows(); track a.id) {
                <tr [attr.data-id]="a.id" [attr.data-status]="a.status"><td>{{ kindLabel(a.kind) }}</td><td>{{ itemName(a.itemId) }}</td><td>{{ locName(a.locationId) }}@if (a.toLocationId) { → {{ locName(a.toLocationId) }} }</td><td><strong>{{ +a.qty }}</strong></td><td>{{ a.reason }}@if (a.projectId) { <div class="muted adj-project" style="font-size:12px;">المشروع: {{ projectName(a.projectId) }}</div> }</td>
                  <td>{{ statusLabel(a.status) }}@if (a.postError) { <div style="color:var(--debt);font-size:12px;">تعذّر الترحيل: الرصيد غير كافٍ</div> }</td>
                  <td style="white-space:nowrap;">
                    <app-doc-attach collection="stock.adjustments" [recordId]="a.id" [canEdit]="(a.status === 'draft' || a.status === 'returned') && a.createdBy === me()?.id" />
                    @if ((a.status === 'draft' || a.status === 'returned') && a.createdBy === me()?.id) { <button type="button" class="btn btn-primary btn-sm" (click)="adjAct(a, 'submit')" data-act="submit">إرسال للاعتماد</button> }
                    @if (['draft','returned','submitted','approved'].includes(a.status) && (a.createdBy === me()?.id || me()?.permissions?.manageUsers)) { <button type="button" class="btn btn-outline btn-sm" (click)="adjAct(a, 'cancel')" data-act="cancel">إلغاء</button> }
                    @if (a.status === 'approved' && me()?.docActions?.post) { <button type="button" class="btn btn-outline btn-sm" (click)="adjAct(a, 'post')" data-act="post">إعادة الترحيل</button> }
                  </td></tr>
              } @empty { <tr><td colspan="7" style="text-align:center;color:var(--ink-soft);padding:24px;">لا توجد تسويات</td></tr> }
            </tbody>
          </table></div>
          <p class="page-sub">الاعتماد من «بانتظار اعتمادي». المنشئ مايعتمدش طلبه، والكمية مابتدخلش الرصيد إلا بعد الترحيل.</p>
        }
      }
    </div>

    <ng-template #pager let-total>
      <div class="btn-row table-pager" style="justify-content:space-between;align-items:center;margin-top:10px;flex-wrap:wrap;gap:8px;">
        <span style="font-size:13px;color:var(--ink-soft);">عرض {{ total ? (curPage(total) - 1) * pageSize + 1 : 0 }}–{{ min(curPage(total) * pageSize, total) }} من {{ total }} <span style="opacity:.75;">({{ pageSize }} صف لكل صفحة)</span></span>
        <div style="display:flex;gap:8px;align-items:center;">
          <button type="button" class="btn btn-outline btn-sm" [disabled]="curPage(total) <= 1" (click)="page.set(curPage(total) - 1)">السابق</button>
          <span style="font-size:13px;font-weight:700;">صفحة {{ curPage(total) }} / {{ pages(total) }}</span>
          <button type="button" class="btn btn-outline btn-sm" [disabled]="curPage(total) >= pages(total)" (click)="page.set(curPage(total) + 1)">التالي</button>
        </div>
      </div>
    </ng-template>

    @if (panel(); as p) {
      <div class="modal-overlay" id="whPanel" (click)="onPanelOverlay($event)">
        <div class="modal modal-wide" style="max-height:90vh;overflow:auto;">
          <div class="modal-header"><h3>{{ panelTitle(p) }}@if (current(); as w) { — {{ w.name }} }</h3><button type="button" class="modal-close" id="whPanelClose" (click)="closePanel()">×</button></div>
          <div class="modal-body"><app-inventory [panel]="p" [warehouse]="loc" [fillAll]="fillAll()" (saved)="load()" /></div>
        </div>
      </div>
    }
    @if (removing(); as r) {
      <div class="modal-overlay" id="whRemove">
        <div class="modal" style="max-width:560px;">
          <div class="modal-header"><h3>{{ r.check.inactive ? 'تشغيل المخزن' : 'حذف المخزن' }} — {{ r.loc.name }}</h3><button type="button" class="modal-close" id="whRemoveClose" (click)="removing.set(null)">×</button></div>
          <div class="modal-body">
            @if (removeError()) { <div class="err" role="alert" id="whRemoveError">{{ removeError() }}</div> }
            @if (r.check.inactive) { <p>المخزن موقوف. تشغيله يرجّعه للاستلام والصرف والنقل.</p> }
            @else if (r.check.action === 'blocked') {
              <p style="font-weight:700;">المخزن مينفعش يتحذف ولا يتوقف دلوقتي:</p>
              @if (r.check.balances.length) {
                <p style="margin:6px 0;">لسه فيه رصيد:</p>
                <div class="table-wrap"><table class="table" id="whRemoveBal"><thead><tr><th>الصنف</th><th>الكمية</th><th>الوحدة</th></tr></thead><tbody>@for (b of r.check.balances; track b.itemId) { <tr><td>{{ b.name }}</td><td>{{ trim(b.qty) }}</td><td>{{ b.unit }}</td></tr> }</tbody></table></div>
                @if (canAdd) { <button type="button" class="btn btn-primary btn-sm" id="whMoveAll" style="margin-top:8px;" (click)="moveAll(r.loc)">↔️ انقل الأرصدة لمخزن تاني</button> }
              }
              @if (r.check.openAdjustments) { <p>• {{ r.check.openAdjustments }} تسوية لسه مفتوحة — رحّلها أو الغيها من تبويب «التسويات».</p> }
              @if (r.check.openCounts) { <p>• {{ r.check.openCounts }} جرد مسودة — ابعته أو الغيه من «جرد مخزن».</p> }
            }
            @else if (r.check.action === 'delete') { <p>المخزن فاضي ومالوش أي حركة، فينفع يتحذف.</p> }
            @else { <p>المخزن فاضي بس ليه حركات قديمة، فمش هيتحذف — هيتوقف: يختفي من الاستلام والصرف والنقل، وتاريخه وتقاريره تفضل باسمه، وتقدر تشغّله تاني.</p> }
            @if (r.check.inactive || r.check.action === 'deactivate') { <label style="display:block;">السبب (إلزامي)<textarea class="input" id="whRemoveReason" rows="2" style="width:100%;" [(ngModel)]="removeReason"></textarea></label> }
          </div>
          <div class="modal-footer" style="display:flex;gap:8px;justify-content:flex-end;padding:12px 18px;">
            <button type="button" class="btn btn-outline btn-sm" (click)="removing.set(null)">إلغاء</button>
            @if (r.check.inactive) { <button type="button" class="btn btn-primary btn-sm" id="whRemoveOk" [disabled]="busy() || removeReason.trim().length < 3" (click)="confirmRemove()">تشغيل</button> }
            @else if (r.check.action === 'delete') { <button type="button" class="btn btn-primary btn-sm" id="whRemoveOk" [disabled]="busy()" (click)="confirmRemove()">حذف المخزن</button> }
            @else if (r.check.action === 'deactivate') { <button type="button" class="btn btn-primary btn-sm" id="whRemoveOk" [disabled]="busy() || removeReason.trim().length < 3" (click)="confirmRemove()">إيقاف المخزن</button> }
          </div>
        </div>
      </div>
    }
    @if (modal(); as m) {
      <div class="modal-overlay" id="appModal" (click)="onOverlay($event)">
        <div class="modal modal-wide">
          <form id="whModalForm" (ngSubmit)="saveModal()">
            <div class="modal-header"><h3>{{ m.title }}</h3><button type="button" class="modal-close" (click)="close()">×</button></div>
            <div class="modal-body"><div class="form-grid form-grid-2">
              @switch (m.kind) {
                @case ('item') {
                  <label>الكود<input class="input" name="whICode" data-field="code" placeholder="تلقائي" [(ngModel)]="f['code']" [readonly]="!!m.id" [attr.title]="m.id ? 'الكود ثابت بعد الإنشاء' : null" /></label>
                  <label>الكود الداخلي<input class="input" name="whIInternal" data-field="internalCode" [(ngModel)]="f['internalCode']" placeholder="كودك الموحّد للصنف" /></label>
                  <label>الاسم *<input class="input" name="whIName" data-field="name" [(ngModel)]="f['name']" />@if (duplicateName(m.id)) { <small id="whDupName" style="color:var(--debt);">فيه صنف بنفس الاسم</small> }</label>
                  <label>الوحدة<input class="input" name="whIUnit" data-field="unit" list="whUnits" [(ngModel)]="f['unit']" /><datalist id="whUnits">@for (u of units(); track u) { <option [value]="u"></option> }</datalist></label>
                  <label>التصنيف<input class="input" name="whICat" data-field="category" list="whCats" [(ngModel)]="f['category']" /><datalist id="whCats">@for (c of categories(); track c) { <option [value]="c"></option> }</datalist></label>
                  <label>حد الطلب<input class="input" name="whIMin" data-field="minQty" inputmode="decimal" dir="ltr" [(ngModel)]="f['minQty']" /></label>
                  <label title="التكلفة بتتحسب من الاستلام في الشاشة الكاملة لحد اعتماد معادلتها (B-20)">تكلفة<input class="input" name="whICost" [value]="f['cost']" disabled /></label>
                  <label style="grid-column:1/-1;">ملاحظات<textarea class="input" name="whINotes" data-field="notes" rows="2" [(ngModel)]="f['notes']"></textarea></label>
                  @if (!m.id && locations().length) {
                    <label>رصيد افتتاحي (اختياري)<input class="input" name="whIOpen" data-field="openQty" inputmode="decimal" dir="ltr" [(ngModel)]="f['openQty']" /></label>
                    <label>في مخزن<select class="input" name="whIOpenLoc" data-field="openLoc" [(ngModel)]="f['openLoc']">@for (l of activeLocs(); track l.id) { <option [value]="l.id">{{ l.name }}</option> }</select></label>
                    <p style="grid-column:1/-1;font-size:12px;color:var(--ink-soft);margin:0;">بيتحفظ كتسوية مسودة: تتبعت للاعتماد من تبويب «التسويات».</p>
                  }
                }
                @case ('loc') {
                  <label>الكود<input class="input" name="whLId" data-field="code" [(ngModel)]="f['code']" [readonly]="!!m.id" /></label>
                  <label>الاسم *<input class="input" name="whLName" data-field="name" [(ngModel)]="f['name']" /></label>
                  <label style="grid-column:1/-1;">ملاحظات<textarea class="input" name="whLNotes" data-field="notes" rows="2" [(ngModel)]="f['notes']"></textarea></label>
                }
                @case ('adj') {
                  <label>النوع<select class="input" name="akind" data-field="kind" [(ngModel)]="f['kind']">@for (k of kinds; track k[0]) { <option [value]="k[0]">{{ k[1] }}</option> }</select></label>
                  @if (f['kind'] === 'correction' || f['kind'] === 'stocktake') { <label>الاتجاه<select class="input" name="adir" data-field="direction" [(ngModel)]="f['direction']"><option value="in">زيادة</option><option value="out">نقص</option></select></label> }
                  <label>الصنف *<select class="input" name="aitem" data-field="itemId" [(ngModel)]="f['itemId']">@for (i of items(); track i.id) { <option [value]="i.id">{{ itemName(i.id) }}</option> }</select></label>
                  <label>المخزن *<select class="input" name="aloc" data-field="locationId" [(ngModel)]="f['locationId']">@for (l of activeLocs(); track l.id) { <option [value]="l.id">{{ l.name }}</option> }</select></label>
                  @if (f['kind'] === 'transfer') { <label>إلى مخزن *<select class="input" name="ato" data-field="toLocationId" [(ngModel)]="f['toLocationId']">@for (l of activeLocs(); track l.id) { <option [value]="l.id">{{ l.name }}</option> }</select></label> }
                  <label>الكمية *<input class="input" name="aqty" data-field="qty" inputmode="decimal" dir="ltr" [(ngModel)]="f['qty']" /></label>
                  @if (projects().length) { <label style="grid-column:1/-1;">المشروع (اختياري)<select class="input" name="aproject" data-field="projectId" [(ngModel)]="f['projectId']"><option value="">— من غير مشروع —</option>@for (p of projects(); track p.id) { <option [value]="p.id">{{ p.name }}</option> }</select></label> }
                  <label style="grid-column:1/-1;">السبب *<input class="input" name="areason" data-field="reason" [(ngModel)]="f['reason']" /></label>
                }
              }
            </div>
            @if (error()) { <div class="err" role="alert" id="whError">{{ error() }}</div> }</div>
            <div class="modal-footer"><button class="btn btn-outline" type="button" (click)="close()">إلغاء</button><button class="btn btn-primary" type="submit" id="whModalSave" [disabled]="busy()">{{ m.kind === 'adj' ? 'حفظ كمسودة' : 'حفظ' }}</button></div>
          </form>
        </div>
      </div>
    }`,
})
export class WarehousesPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  private readonly toast = new LegacyToast();
  readonly me = this.session.me;
  readonly canAdd = this.session.can('warehouses.home', 'add'); readonly canEdit = this.session.can('warehouses.home', 'edit'); readonly canDelete = this.session.can('warehouses.home', 'delete');
  readonly tabs: [Tab, string][] = [['stock', 'أرصدة الأصناف'], ['moves', 'الحركات'], ['adjustments', 'التسويات']];
  readonly actions: [InvPanel, string][] = [['receive', '⬇️ استلام'], ['issue', '⬆️ صرف'], ['transfer', '↔️ نقل أصناف'], ['convert', '🔁 تحويل خامات'], ['count', '📋 جرد مخزن']];
  readonly awaiting = signal(0);
  readonly sources = signal(new Map<string, Source>());
  readonly unlisted = signal<Unlisted[]>([]);
  src(id: string) { return this.sources().get(id); }
  private async loadExtras() {
    try {
      const [w, s] = await Promise.all([
        firstValueFrom(this.http.get<{ rows: unknown[] }>('/api/v1/inventory/awaiting')),
        firstValueFrom(this.http.get<{ rows: Source[]; unlisted: Unlisted[] }>('/api/v1/inventory/item-sources')),
      ]);
      this.awaiting.set(w.rows.length); this.sources.set(new Map(s.rows.map((r) => [r.itemId, r]))); this.unlisted.set(s.unlisted);
    } catch { /* معلومات إضافية: الصفحة بتشتغل من غيرها */ }
  }
  readonly removing = signal<{ loc: Loc; check: LocCheck } | null>(null);
  readonly removeError = signal('');
  removeReason = '';
  readonly fillAll = signal(false);
  trim(q: string) { return q.includes('.') ? q.replace(/\.?0+$/, '') : q; }
  activeLocs() { return this.locations().filter((l) => !l.inactive); }
  async askDelete(l: Loc) {
    this.error.set(''); this.removeError.set(''); this.removeReason = '';
    try { this.removing.set({ loc: l, check: await firstValueFrom(this.http.get<LocCheck>(`/api/v1/warehouses/locations/${encodeURIComponent(l.id)}/check`)) }); }
    catch (e) { this.error.set(errorMessage(e, 'تعذّر فحص المخزن')); }
  }
  async confirmRemove() {
    const r = this.removing(); if (!r) return;
    const id = encodeURIComponent(r.loc.id), stop = r.check.inactive ? 'reactivate' : r.check.action === 'deactivate' ? 'deactivate' : '';
    this.busy.set(true); this.removeError.set('');
    try {
      await firstValueFrom(stop
        ? this.http.post(`/api/v1/party-status/location/${id}/${stop}`, { reason: this.removeReason.trim() }, { headers: new HttpHeaders({ 'Idempotency-Key': `loc-${crypto.randomUUID()}` }) })
        : this.http.delete(`/api/v1/warehouses/locations/${id}`));
      this.removing.set(null);
      this.toast.show(stop === 'reactivate' ? 'المخزن رجع يشتغل' : stop ? 'اتوقف المخزن' : 'اتحذف المخزن');
      if (!stop && this.loc === r.loc.id) this.loc = '';
      await this.load();
    } catch (e) { this.removeError.set(errorMessage(e, 'تعذّر التنفيذ')); }
    this.busy.set(false);
  }
  moveAll(l: Loc) { this.removing.set(null); this.loc = l.id; this.setTab('stock'); this.fillAll.set(true); this.openPanel('transfer'); }
  async addUnlisted(x: Unlisted) {
    this.busy.set(true);
    try {
      await firstValueFrom(this.http.post('/api/v1/warehouses/items', { name: x.name, ...(x.internalCode ? { internalCode: x.internalCode } : {}), ...(x.unit ? { unit: x.unit } : {}) }));
      await this.load();
    } catch (e) { this.error.set(errorMessage(e, 'تعذّر إضافة الصنف')); }
    this.busy.set(false);
  }
  readonly panel = signal<InvPanel | ''>('');
  openPanel(p: InvPanel) { this.panel.set(p); }
  panelTitle(p: InvPanel) { return this.actions.find((x) => x[0] === p)![1]; }
  closePanel() { this.fillAll.set(false); this.panel.set(''); void this.load(); }
  onPanelOverlay(e: MouseEvent) { if (e.target === e.currentTarget) this.closePanel(); }
  current() { return this.locations().find((l) => l.id === this.loc); }
  adjRows() { return this.adjs().filter((a) => !this.loc || a.locationId === this.loc || a.toLocationId === this.loc); }
  units() { return [...new Set([...this.items().map((i) => i.unit).filter(Boolean), 'قطعة', 'متر', 'متر²', 'متر³', 'طن', 'كجم', 'شكارة', 'لتر', 'كرتونة', 'لفة'])] as string[]; }
  categories() { return [...new Set(this.items().map((i) => i.category).filter(Boolean))] as string[]; }
  duplicateName(id?: string) { const n = norm(this.f['name']); return !!n && this.items().some((i) => i.id !== id && norm(i.name) === n); }
  readonly kinds = KINDS; readonly pageSize = PAGE_SIZE; readonly min = Math.min;
  readonly items = signal<Item[]>([]); readonly locations = signal<Loc[]>([]); readonly moves = signal<Move[]>([]); readonly adjs = signal<Adj[]>([]);
  readonly movementsCount = signal(0);
  /** المشروعات اللي في نطاق المستخدم (للتسوية المربوطة بمشروع) */
  readonly projects = signal<{ id: string; name: string }[]>([]);
  projectName = (id: string) => this.projects().find((p) => p.id === id)?.name ?? '—';
  readonly tab = signal<Tab>((inject(ActivatedRoute).snapshot.queryParamMap.get('tab') as Tab) || 'stock'); readonly page = signal(1); readonly error = signal(''); readonly busy = signal(false);
  readonly modal = signal<{ kind: 'item' | 'loc' | 'adj'; title: string; id?: string; rev?: number } | null>(null);
  private readonly tick = signal(0);
  low = inject(ActivatedRoute).snapshot.queryParamMap.get('low') === '1'; q = inject(ActivatedRoute).snapshot.queryParamMap.get('q') || ''; loc = inject(ActivatedRoute).snapshot.queryParamMap.get('loc') || ''; f: Record<string, string> = {}; // 11.7: تنبيه الصنف بيفتح الأرصدة متفلترة عليه
  readonly title = computed((): [string, string] => {
    this.tick();
    const t = this.tab();
    if (t === 'items' || t === 'locations') return TITLES[t];
    const w = this.current();
    return w ? [w.name, 'أرصدة الأصناف · الحركات · التسويات'] : ['يوميات المخازن', 'كل المخازن: استلام · صرف · تحويل · نقل · جرد'];
  });

  readonly stockRows = computed(() => { this.tick(); this.page(); return this.items().filter((i) => (!this.loc || i.balances.some((b) => b.locationId === this.loc)) && (!this.low || (Number(i.minQty) > 0 && Number(i.total) < Number(i.minQty))) && matches(this.q, [i.code, i.internalCode, i.name, i.unit, i.category])); });
  readonly itemRows = computed(() => { this.tick(); this.page(); return this.items().filter((i) => matches(this.q, [i.code, i.internalCode, i.name, i.unit, i.category])); });
  readonly moveRows = computed(() => {
    this.tick(); this.page();
    // نفس ترتيب الواجهة القديمة (pages-home.js): التاريخ تنازلي، واللي في نفس اليوم بترتيب الإنشاء (الأقدم الأول).
    // الـ API بيرجّع الأحدث إنشاءً الأول، فبنقلب القايمة لترتيب الإنشاء قبل الترتيب الثابت (UAT 7.1 H1).
    return this.moves().slice().reverse().filter((m) => (!this.loc || m.locationId === this.loc || m.toLocationId === this.loc) && matches(this.q, [m.id, m.type, m.itemId, this.itemName(m.itemId), m.project, m.supplierInvoiceId, m.notes]))
      .sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')));
  });
  pages(total: number) { return Math.max(1, Math.ceil(total / PAGE_SIZE)); }
  curPage(total: number) { return Math.min(this.page(), this.pages(total)); }
  pageOf<T>(rows: T[]) { const p = this.curPage(rows.length); return rows.slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE); }

  private readonly locMap = computed(() => new Map(this.locations().map((l) => [l.id, l.name])));
  locName = (id?: string) => (id ? this.locMap().get(id) ?? id : '—');
  /** whItemName: «الكود — الاسم» */
  itemName = (id: string) => { const i = this.items().find((x) => x.id === id); return i ? (i.code ? `${i.code} — ` : '') + i.name : id || '—'; };
  typeLabel = (t: string) => TYPES[t] ?? t;
  kindLabel = (k: string) => KINDS.find((x) => x[0] === k)?.[1] ?? k;
  statusLabel = (s: string) => STATUS[s] ?? s;
  /** التكلفة المخزّنة على الصنف (عرض بس — الحساب نفسه في الشاشة الكاملة لحد B-20) */
  cost = (i: Item) => { const v = Number(i.avgCost) || Number(i.lastCost) || 0; return v ? String(i.avgCost && Number(i.avgCost) ? i.avgCost : i.lastCost) : '—'; };
  /** الرصيد في المخزن المختار (من السيرفر)، أو الإجمالي */
  qtyAt = (i: Item) => (this.loc ? Number(i.balances.find((b) => b.locationId === this.loc)?.balance ?? 0) : Number(i.total));
  /** عمود «مرجع» زي القديمة: فاتورة المورد للاستلام، والمشروع للصرف، و«من → إلى» للتحويل، والملاحظات للتسويات */
  ref = (m: Move) => (m.type === 'in' ? m.supplierInvoiceId || m.supplierName || '' : m.type === 'out' ? m.project || '' : m.type === 'transfer' ? `${this.locName(m.locationId)} → ${this.locName(m.toLocationId)}` : m.notes || '');

  private readonly isNew = inject(ActivatedRoute).snapshot.queryParamMap.get('new') === '1';
  ngOnInit() { if (this.tab() === 'adjustments') void this.loadProjects(); void this.load().then(() => { if (this.isNew && this.canAdd) this.openLoc(); }); }
  private async loadProjects() { if (this.projects().length) return; try { this.projects.set((await firstValueFrom(this.http.get<{ projects: { id: string; name: string }[] }>('/api/v1/inventory/options'))).projects); } catch { /* التسوية بتتسجل من غير مشروع */ } }
  setTab(t: Tab) { if (t === 'adjustments') void this.loadProjects(); this.tab.set(t); this.page.set(1); this.error.set(''); }
  async load() {
    try {
      const [o, m, a] = await Promise.all([
        firstValueFrom(this.http.get<{ items: Item[]; locations: Loc[]; movementsCount: number }>('/api/v1/warehouses')),
        firstValueFrom(this.http.get<Move[]>('/api/v1/warehouses/movements')),
        firstValueFrom(this.http.get<Adj[]>('/api/v1/stock/adjustments')),
      ]);
      this.items.set(o.items.map((i) => ({ ...i, issues: i.issues ?? [] }))); this.locations.set(o.locations); this.movementsCount.set(o.movementsCount ?? m.length); this.moves.set(m); this.adjs.set(a);
      this.tick.update((n) => n + 1);
      void this.loadExtras();
    } catch (e) { this.error.set(errorMessage(e, 'تعذر تحميل المخازن')); }
  }

  // ---------------- النوافذ (زي openWhItemModal / openWhLocationModal / openWhMovementModal)
  private open(kind: 'item' | 'loc' | 'adj', title: string, f: Record<string, string>, id?: string, rev?: number) { this.error.set(''); this.f = f; this.modal.set({ kind, title, id, rev }); }
  openItem(i?: Item) { this.open('item', i ? 'تعديل صنف' : 'صنف جديد', { code: i?.code ?? '', internalCode: i?.internalCode ?? '', name: i?.name ?? '', unit: i?.unit ?? 'قطعة', category: i?.category ?? '', minQty: i?.minQty ?? '', notes: i?.notes ?? '', openQty: '', openLoc: (this.current()?.inactive ? '' : this.loc) || (this.activeLocs()[0]?.id ?? ''), cost: i ? this.cost(i) : '' }, i?.id, i?.rev); }
  openLoc(l?: Loc) {
    // الكود الافتراضي زي القديمة: LOC- + (عدد المخازن + 1) بخانتين (والسيرفر بيتأكد إنه مش مستخدم)
    this.open('loc', l ? 'تعديل مخزن' : 'مخزن جديد', { code: l?.id ?? `LOC-${String(this.locations().length + 1).padStart(2, '0')}`, name: l?.name ?? '', notes: l?.notes ?? '' }, l?.id, l?.rev);
  }
  openAdj() {
    if (!this.items().length || !this.locations().length) { this.toast.show('أضف صنفاً ومخزناً أولاً'); return; }
    this.open('adj', 'طلب تسوية مخزنية', { kind: 'increase', direction: 'in', itemId: this.items()[0].id, locationId: this.locations()[0].id, toLocationId: '', projectId: '', qty: '', reason: '' });
  }
  close() { this.modal.set(null); this.error.set(''); }
  /** إغلاق بالضغط على الخلفية بس. مابيرجّعش قيمة: Angular بيلغي الحدث (preventDefault) لو المعالج رجّع false */
  onOverlay(e: MouseEvent) { if (e.target === e.currentTarget) this.close(); }

  async saveModal() {
    const m = this.modal(); if (!m) return;
    const f = this.f; const opt = (v?: string) => (v != null && String(v).trim() !== '' ? String(v).trim() : undefined);
    let req: Promise<unknown>; let done = 'تم الحفظ';
    if (m.kind === 'item') {
      if (!f['name']?.trim()) { this.toast.show('الاسم مطلوب'); return; }
      const body = { name: f['name'].trim(), code: opt(f['code']), internalCode: f['internalCode']?.trim() ?? '', unit: opt(f['unit']), category: f['category']?.trim() ?? '', minQty: opt(f['minQty']), notes: f['notes']?.trim() ?? '' };
      const openQty = !m.id ? opt(f['openQty']) : undefined;
      if (openQty && !/^\d{1,13}(\.\d{1,5})?$/.test(openQty)) { this.toast.show('الرصيد الافتتاحي لازم يكون رقم'); return; }
      req = firstValueFrom(m.id ? this.http.patch(`/api/v1/warehouses/items/${m.id}`, { ...body, rev: m.rev }) : this.http.post<{ id: string }>('/api/v1/warehouses/items', body)).then(async (r) => {
        if (!openQty) return;
        done = 'اتحفظ الصنف، والرصيد الافتتاحي مسودة في «التسويات»';
        await firstValueFrom(this.http.post('/api/v1/stock/adjustments', { kind: 'increase', itemId: (r as { id: string }).id, locationId: f['openLoc'], qty: openQty, reason: 'رصيد افتتاحي' }));
      });
    } else if (m.kind === 'loc') {
      if (!f['name']?.trim()) { this.toast.show('الاسم مطلوب'); return; }
      req = firstValueFrom(m.id ? this.http.patch(`/api/v1/warehouses/locations/${m.id}`, { rev: m.rev, name: f['name'].trim(), notes: f['notes']?.trim() ?? '' })
        : this.http.post('/api/v1/warehouses/locations', { name: f['name'].trim(), code: opt(f['code']), notes: f['notes']?.trim() ?? '' }));
    } else {
      req = firstValueFrom(this.http.post('/api/v1/stock/adjustments', { kind: f['kind'], direction: (f['kind'] === 'correction' || f['kind'] === 'stocktake') ? f['direction'] : undefined, itemId: f['itemId'], locationId: f['locationId'], toLocationId: f['kind'] === 'transfer' ? f['toLocationId'] : undefined, qty: f['qty']?.trim(), reason: f['reason']?.trim(), projectId: f['projectId'] || undefined }));
      done = 'اتحفظت كمسودة';
    }
    this.busy.set(true); this.error.set('');
    try {
      await req; this.modal.set(null); await this.load(); this.toast.show(done);
    } catch (e) { this.error.set(errorMessage(e, 'تعذر الحفظ')); } finally { this.busy.set(false); }
  }

  async adjAct(a: Adj, cmd: 'submit' | 'cancel' | 'post') {
    const reason = cmd === 'cancel' ? prompt('سبب الإلغاء') : null;
    if (cmd === 'cancel' && !reason) return;
    const headers = new HttpHeaders({ 'Idempotency-Key': `adj-${cmd}-${a.id}-${crypto.randomUUID()}` });
    this.error.set('');
    try { await firstValueFrom(this.http.post(`/api/v1/stock/adjustments/${a.id}/${cmd}`, cmd === 'cancel' ? { reason } : {}, { headers })); await this.load(); }
    catch (e) { this.error.set(errorMessage(e, 'تعذر تنفيذ العملية')); }
  }
}
