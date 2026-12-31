import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { loadTreasuryOptions, treasuryText } from '../core/treasury-options';
import { fmtDate } from '../core/legacy-format';
import { journalLabel, JournalState, loadJournalStates } from '../core/journal-status';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { backStep } from '../core/back-step';
import { printReport } from '../core/print-doc';
import { payExtra } from '../core/pay-check';
import { errorMessage } from '../core/session.service';
import { AttachmentsPanelComponent } from './attachments-panel.component';
import { DocAttachComponent, PageToolsComponent, ToolsSpec } from './client-tools';
import { LegacyToast } from './legacy-toast';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
type Tab = 'info' | 'contracts' | 'certs' | 'payments' | 'statement';
const KIND: Record<string, string> = { pay: 'سداد', retention: 'رد محتجز' };
const API = '/api/v1/subcontractors';

/** عرض بس: خانتين مع فواصل (القيمة المخزّنة 6 خانات على السيرفر) */
export function money2(v: unknown): string {
  const [i, d = ''] = String(v ?? '0').split('.');
  const neg = i.startsWith('-');
  const int = (neg ? i.slice(1) : i).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}${int}.${(d + '00').slice(0, 2)}`;
}
export const qtyText = (v: unknown) => String(v ?? '0').replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

/** للترتيب والفلترة بس — مقارنة مبالغ من غير Number */
const micro = (v: unknown): bigint => { const [i, d = ''] = String(v || '0').split('.'); return BigInt(i + (d + '000000').slice(0, 6)); };

/**
 * مقاولي الباطن — بنفس شكل صفحة الموردين (طلب المستخدم 2026-12-14): قايمة على الجنب، وبيانات المقاول وتبويباته قدّامها.
 * كل الحساب على السيرفر؛ الشاشة بتعرض بس. المستخلصات ليها صفحتها في قسم «الفواتير».
 */
@Component({
  selector: 'app-subcontractors',
  imports: [FormsModule, RouterLink, PageToolsComponent, AttachmentsPanelComponent, DocAttachComponent],
  template: `
    <div class="layout">
      <div class="sidebar">
        <div class="sidebar-head">
          <h3>مقاولو الباطن</h3>
          <input class="search-box" id="subSearch" placeholder="اسم، تخصص، هاتف، رقم ضريبي..." autocomplete="off" [ngModel]="search()" (ngModelChange)="search.set($event)" />
          <div style="display:flex;gap:6px;margin-top:8px;">
            <select id="subFilter" style="flex:1;min-width:0;font-size:12px;padding:5px 6px;" [ngModel]="filter()" (ngModelChange)="filter.set($event)">
              <option value="">كل المقاولين</option><option value="payable">له مستحق</option><option value="retention">له محتجز</option><option value="stopped">الموقوفين</option>
            </select>
            <select id="subSort" style="flex:1;min-width:0;font-size:12px;padding:5px 6px;" [ngModel]="sort()" (ngModelChange)="sort.set($event)">
              <option value="name">بالاسم</option><option value="payable_desc">الأعلى مستحقاً</option><option value="payable_asc">الأقل مستحقاً</option>
            </select>
          </div>
          <div style="font-size:11.5px;color:var(--ink-soft);margin-top:6px;">{{ view().length }} مقاول</div>
        </div>
        @if (can().add) { <button type="button" class="add-supplier-btn" id="ptNew" (click)="startNew()">+ إضافة مقاول جديد</button> }
        <div style="margin-top:6px;"><app-page-tools [spec]="toolsSpec()" /></div>
        @if (view().length) {
          <ul class="supplier-list" id="subList">
            @for (s of view(); track s.id) {
              <li class="supplier-item" [class.active]="s.id === activeId()" tabindex="0" role="button" (click)="open(s)" (keydown.enter)="open(s)">
                <span class="s-name">{{ s.name }}@if (!s.active) { <small> (موقوف)</small> }</span>
                <span class="s-balance" [class]="'s-balance ' + balCls(left(s))">{{ m(left(s)) }}</span>
              </li>
            }
          </ul>
        } @else { <div class="empty-side" id="subList">{{ parties().length ? 'لا توجد نتائج — عدّل البحث أو الفلتر' : 'لا يوجد مقاولون بعد' }}</div> }
      </div>

      <div class="main-panel">
        @if (error() && !adding()) { <div class="err" role="alert" id="subError">{{ error() }}</div> }
        @if (done()) { <div role="status" id="subDone" style="background:#e8f5e9;border:1px solid #a5d6a7;padding:8px 12px;border-radius:8px;margin-bottom:10px;">{{ done() }}</div> }
        @if (party(); as p) {
          <div class="supplier-header">
            <div>
              <h2>{{ p.name }}</h2>
              <div class="meta">
                <span class="pill">{{ p.code }}</span>
                @if (p.taxId) { <span>🧾 ر.ض: {{ p.taxId }}</span> }
                @if (p.phone) { <span>📞 {{ p.phone }}</span> }
                @if (p.specialty) { <span class="pill">{{ p.specialty }}</span> }
                @if (!p.active) { <span class="pill">موقوف</span> }
              </div>
            </div>
            <div class="balance-box" id="subBalanceBox"><div class="lbl">{{ p.due === null ? 'المستحق من مشروعاتك' : 'المستحق الباقي له' }}</div><div class="val" [class]="'val ' + balCls(left(p))">{{ m(left(p)) }}</div>
              <div style="font-size:11px;color:var(--ink-soft);margin-top:2px;">أعمال {{ m(p.works) }} · محتجز باقي {{ m(p.retentionDue ?? p.retention) }}</div></div>
            @if (can().edit) {
              <div class="btn-row no-print"><button type="button" class="btn btn-outline btn-sm" id="ptToggle" [disabled]="saving()" (click)="toggle(p)">{{ p.active ? 'إيقاف المقاول' : 'تنشيط المقاول' }}</button></div>
            }
          </div>
          <div class="tk-tabs">
            @for (t of tabs; track t[0]) { <button type="button" class="tab-btn" [class.active]="tab() === t[0]" [attr.data-tab]="t[0]" (click)="setTab(t[0])">{{ t[1] }}</button> }
          </div>

          @switch (tab()) {
            @case ('info') {
              <form id="ptForm" (ngSubmit)="save(p)">
                <div class="info-grid">
                  <div class="info-field"><label>اسم المقاول *</label><input name="name" [(ngModel)]="edit.name" [readonly]="!can().edit" /></div>
                  <div class="info-field"><label>التخصص</label><input name="specialty" [(ngModel)]="edit.specialty" [readonly]="!can().edit" /></div>
                  <div class="info-field"><label>الرقم الضريبي</label><input name="taxId" [(ngModel)]="edit.taxId" [readonly]="!can().edit" /></div>
                  <div class="info-field"><label>رقم الهاتف</label><input name="phone" [(ngModel)]="edit.phone" [readonly]="!can().edit" /></div>
                  <div class="info-field"><label>العنوان</label><input name="address" [(ngModel)]="edit.address" [readonly]="!can().edit" /></div>
                  <div class="info-field" style="grid-column:1/-1;"><label>ملاحظات</label><textarea name="notes" [(ngModel)]="edit.notes" [readonly]="!can().edit"></textarea></div>
                </div>
                @if (can().edit) { <div style="margin-top:16px;"><button class="btn btn-gold" type="submit" id="ptUpdate" [disabled]="saving() || edit.name.trim().length < 2">حفظ البيانات</button></div> }
              </form>
              <div id="ptDocs" class="rec-docs"><app-attachments collection="subcontractors" [recordId]="p.id" [canEdit]="can().edit" /></div>
            }
            @case ('contracts') {
              @if (contract(); as c) {
                <button type="button" class="btn btn-outline btn-sm" (click)="contract.set(null)">رجوع للعقود</button>
                <h3>{{ c.code }} — {{ projectName(c.projectId) }}</h3>
                <p>{{ c.title }} · {{ c.status }} · القيمة {{ m(c.totalValue) }} · محتجز {{ q(c.retentionPct) }}%</p>
                <div class="table-wrap"><table class="data-table" id="ctItems">
                  <thead><tr><th>#</th><th>البند</th><th>الوحدة</th><th>كمية العقد</th><th>المنفّذ</th><th>المتبقي</th><th>السعر</th></tr></thead>
                  <tbody>@for (i of c.items; track i.id) { <tr><td>{{ i.no }}</td><td>{{ i.description }}</td><td>{{ i.unit }}</td><td>{{ q(i.qty) }}</td><td>{{ q(i.executed) }}</td><td>{{ q(i.remaining) }}</td><td>{{ m(i.price) }}</td></tr> }</tbody></table></div>
                @if (can().edit) {
                  <div class="btn-row" style="gap:6px;margin-top:10px;">
                    @for (s of moves(c.status); track s) { <button type="button" class="btn btn-outline btn-sm" [attr.data-status]="s" [disabled]="saving()" (click)="setStatus(c, s)">تحويل إلى «{{ s }}»</button> }
                  </div>
                }
                <div id="ctDocs" class="rec-docs"><app-attachments collection="subcontractor-contracts" [recordId]="c.id" [canEdit]="can().edit && c.status !== 'ملغي'" /></div>
              } @else {
                <div class="table-wrap"><table class="data-table" id="ctList">
                  <thead><tr><th>الرقم</th><th>المشروع</th><th>العنوان</th><th>القيمة</th><th>الحالة</th><th></th></tr></thead>
                  <tbody>@for (c of myContracts(); track c.id) {
                    <tr><td>{{ c.code }}</td><td>{{ projectName(c.projectId) }}</td><td>{{ c.title }}</td><td>{{ m(c.totalValue) }}</td><td>{{ c.status }}</td>
                      <td><button type="button" class="btn btn-outline btn-sm ct-open" (click)="openContract(c.id)">فتح</button></td></tr>
                  } @empty { <tr><td colspan="6">مفيش عقود للمقاول ده لسه</td></tr> }</tbody></table></div>
                @if (can().add && p.active) {
                  <div class="card" style="padding:14px;margin-top:12px;">
                    <h3 style="margin-top:0;">عقد جديد</h3>
                    <div class="info-grid">
                      <div class="info-field"><label>المشروع *</label><select id="ctProject" [(ngModel)]="ct.projectId"><option value="">— المشروع —</option>@for (pr of projects(); track pr.id) { <option [value]="pr.id">{{ pr.name }}</option> }</select></div>
                      <div class="info-field"><label>عنوان العقد *</label><input id="ctTitle" [(ngModel)]="ct.title"></div>
                      <div class="info-field"><label>تاريخ العقد *</label><input id="ctDate" type="date" [(ngModel)]="ct.contractDate"></div>
                      <div class="info-field"><label>نسبة المحتجز %</label><input id="ctRet" inputmode="decimal" [(ngModel)]="ct.retentionPct"></div>
                    </div>
                    <table class="data-table" style="margin-top:8px;"><thead><tr><th>البند</th><th>الوحدة</th><th>الكمية</th><th>السعر</th></tr></thead>
                      <tbody>@for (i of ct.items; track $index) {
                        <tr><td><input class="input ct-desc" [(ngModel)]="i.description"></td><td><input class="input ct-unit" [(ngModel)]="i.unit" style="width:80px;"></td>
                          <td><input class="input ct-qty" inputmode="decimal" [(ngModel)]="i.qty" style="width:100px;"></td><td><input class="input ct-price" inputmode="decimal" [(ngModel)]="i.price" style="width:110px;"></td></tr> }</tbody></table>
                    <div class="btn-row" style="gap:6px;margin-top:8px;">
                      <button type="button" class="btn btn-outline btn-sm" id="ctAddItem" (click)="addItem()">+ بند</button>
                      <button type="button" class="btn btn-gold btn-sm" id="ctSave" [disabled]="saving() || !ct.projectId || ct.title.trim().length < 2 || !ct.contractDate" (click)="saveContract(p)">حفظ العقد</button>
                    </div>
                  </div>
                }
              }
            }
            @case ('payments') {
              <div class="table-wrap"><table class="data-table" id="ptPayments">
                <thead><tr><th>الرقم</th><th>النوع</th><th>المشروع</th><th>التاريخ</th><th>المبلغ</th><th>الطريقة</th><th>المرجع</th><th>الحالة</th>@if (hasJournals()) { <th>القيد</th> }<th></th></tr></thead>
                <tbody>@for (x of payments(); track x.id) {
                  <tr [attr.data-doc]="x.id"><td>{{ x.code }}</td><td>{{ kind(x.kind) }}</td><td>{{ x.projectId ? projectName(x.projectId) : '—' }}</td><td>{{ fmtDate(x.date) }}</td><td>{{ m(x.amount) }}</td><td>{{ x.method }}</td><td>{{ x.transferRef }}</td>
                    <td>{{ x.status }}@if (x.cancelReason) { <small> — {{ x.cancelReason }}</small> }@if (payExtra(x); as t) { <div class="py-extra" style="font-size:12px;">{{ t }}</div> }</td>
                    @if (hasJournals()) { <td><a routerLink="/accounting/journals" class="jr-link" [attr.data-jr]="x.id" style="font-size:12px;">{{ jlabel(x.id) }}</a></td> }
                    <td style="white-space:nowrap;"><app-doc-attach collection="subcontractor-payments" [recordId]="x.id" [canEdit]="can().edit && x.status === 'سارية'" /> @if (can().edit && x.status === 'سارية' && !x.bouncedOn) { <button type="button" class="btn btn-outline btn-sm py-cancel" (click)="cancelling.set(x.id); reason = ''">إلغاء</button> }</td></tr>
                } @empty { <tr><td colspan="9">مفيش دفعات للمقاول ده لسه</td></tr> }</tbody></table></div>
              @if (cancelling()) {
                <div class="btn-row" style="gap:6px;margin-top:8px;flex-wrap:wrap;">
                  <input id="pyReason" class="input" placeholder="سبب إلغاء الدفعة" [(ngModel)]="reason">
                  <button type="button" class="btn btn-primary btn-sm" id="pyCancelOk" [disabled]="saving() || reason.trim().length < 3" (click)="cancelPayment()">تأكيد الإلغاء</button>
                  <button type="button" class="btn btn-outline btn-sm" (click)="cancelling.set('')">رجوع</button>
                </div>
              }
              @if (can().add && p.due !== null) {
                <div class="card" style="padding:14px;margin-top:12px;">
                  <h3 style="margin-top:0;">دفعة جديدة</h3>
                  <p style="margin:0 0 8px;font-size:12.5px;color:var(--ink-soft);">المستحق الباقي {{ m(p.due) }} · المحتجز الباقي {{ m(p.retentionDue) }}@if (p.materials && m(p.materials) !== m('0')) { · خامات مصروفة {{ m(p.materials) }} }</p>
                  <div class="info-grid">
                    <div class="info-field"><label>النوع</label><select id="pyKind" [(ngModel)]="py.kind"><option value="pay">سداد من المستحق</option><option value="retention">رد محتجز</option></select></div>
                    <div class="info-field"><label>المشروع (اختياري)</label><select id="pyProject" [(ngModel)]="py.projectId"><option value="">— من غير مشروع —</option>@for (c of myContracts(); track c.id) { <option [value]="c.projectId">{{ projectName(c.projectId) }}</option> }</select></div>
                    <div class="info-field"><label>المبلغ *</label><input id="pyAmount" inputmode="decimal" [(ngModel)]="py.amount"></div>
                    <div class="info-field"><label>التاريخ *</label><input id="pyDate" type="date" [(ngModel)]="py.date"></div>
                    <div class="info-field"><label>طريقة الدفع</label><select id="pyMethod" [(ngModel)]="py.method">@for (mm of methods; track mm) { <option [value]="mm">{{ mm }}</option> }</select></div>
                    @if (treasuries().length) { <div class="info-field"><label>الخزنة / البنك *</label><select id="pyTreasury" [(ngModel)]="py.treasuryId"><option value="">— اختر —</option>@for (x of treasuries(); track x.id) { <option [value]="x.id">{{ treasuryText(x) }}</option> }</select></div> }
                    <div class="info-field"><label>{{ py.method === 'شيك' ? 'رقم الشيك *' : 'رقم التحويل' }}</label><input id="pyRef" [(ngModel)]="py.transferRef"></div>
                    @if (py.method === 'شيك') {
                      <div class="info-field"><label>البنك المسحوب عليه</label><input id="pyBank" [(ngModel)]="py.chequeBank"></div>
                      <div class="info-field"><label>تاريخ الاستحقاق</label><input id="pyDue" type="date" [(ngModel)]="py.chequeDue"></div>
                    }
                    <div class="info-field" style="grid-column:1/-1;"><label>ملاحظات</label><input id="pyNotes" [(ngModel)]="py.notes"></div>
                  </div>
                  <button type="button" class="btn btn-gold btn-sm" id="pySave" style="margin-top:8px;" [disabled]="saving() || !py.amount || !py.date || (treasuries().length && !py.treasuryId)" (click)="pay(p)">تسجيل الدفعة</button>
                </div>
              }
            }
            @case ('statement') {
              @if (statement(); as st) {
                <div class="btn-row no-print" style="margin-bottom:8px;gap:6px;">
                  <button type="button" class="btn btn-outline btn-sm" id="stPrint" (click)="printStatement()">🖨️ طباعة / حفظ PDF</button>
                  <app-page-tools [spec]="statementSpec()" />
                </div>
                <div class="table-wrap"><table class="data-table" id="ptStatement">
                  <thead><tr><th>التاريخ</th><th>الحركة</th><th>الرقم</th><th>المبلغ</th><th>محتجز المستخلص</th><th>المستحق الباقي</th><th>المحتجز الباقي</th></tr></thead>
                  <tbody>@for (r of st.rows; track r.code) { <tr><td>{{ r.date ? fmtDate(r.date) : '—' }}</td><td>{{ r.type }}</td><td>{{ r.code }}</td><td>{{ m(r.amount) }}</td><td>{{ r.type === 'مستخلص' || r.type === 'رصيد افتتاحي' ? m(r.retention) : '' }}</td><td>{{ m(r.due) }}</td><td>{{ m(r.retentionDue) }}</td></tr> }
                    @empty { <tr><td colspan="7">مفيش حركات لسه</td></tr> }</tbody></table></div>
              }
            }
            @case ('certs') {
              <div class="table-wrap"><table class="data-table" id="ptCerts">
                <thead><tr><th>الرقم</th><th>المشروع</th><th>التاريخ</th><th>الأعمال</th><th>المستحق</th><th>الحالة</th><th></th></tr></thead>
                <tbody>@for (c of myCerts(); track c.id) {
                  <tr><td>{{ c.code }}</td><td>{{ projectName(c.projectId) }}</td><td>{{ fmtDate(c.certDate) }}</td><td>{{ m(c.works) }}</td><td>{{ m(c.payable) }}</td><td>{{ c.status }}</td>
                    <td><a class="btn btn-outline btn-sm" routerLink="/subcontractor-certificates" [queryParams]="{ open: c.id }">فتح</a></td></tr>
                } @empty { <tr><td colspan="7">مفيش مستخلصات للمقاول ده لسه</td></tr> }</tbody></table></div>
              <div class="btn-row" style="margin-top:10px;"><a class="btn btn-outline btn-sm" routerLink="/subcontractor-certificates">+ مستخلص جديد</a></div>
            }
          }
        } @else {
          <div class="welcome">
            <div class="big-mark">دفتر</div>
            <h3>اختر مقاولاً من القائمة أو أضِف مقاولاً جديداً</h3>
            <div>سجّل بيانات كل مقاول، وعقوده ومستخلصاته من هنا</div>
          </div>
        }
      </div>
    </div>

    @if (adding()) {
      <div class="modal-overlay">
        <div class="modal" role="dialog" aria-modal="true" style="max-width:680px;">
          <form (ngSubmit)="create()">
            <div class="modal-header"><h3>إضافة مقاول جديد</h3><button type="button" class="modal-close" aria-label="إغلاق" (click)="adding.set(false)">×</button></div>
            <div class="modal-body"><div class="form-grid g2">
            <div class="field"><label>اسم المقاول *</label><input id="ptName" name="m_name" [(ngModel)]="pt.name" /></div>
            <div class="field"><label>التخصص</label><input id="ptSpec" name="m_spec" [(ngModel)]="pt.specialty" /></div>
            <div class="field"><label>رقم الهاتف</label><input id="ptPhone" name="m_phone" [(ngModel)]="pt.phone" /></div>
            <div class="field"><label>الرقم الضريبي</label><input id="ptTax" name="m_tax" [(ngModel)]="pt.taxId" /></div>
            </div>
            @if (error()) { <div class="err" role="alert" id="subError">{{ error() }}</div> }
            </div>
            <div class="modal-footer">
              <button class="btn btn-primary" type="submit" id="ptSave" [disabled]="saving() || pt.name.trim().length < 2">إضافة</button>
            </div>
          </form>
        </div>
      </div>
    }`,
})
export class SubcontractorsPage implements OnInit {
  private readonly http = inject(HttpClient);
  readonly jstate = signal<Record<string, JournalState>>({});
  hasJournals() { return Object.keys(this.jstate()).length > 0; }
  jlabel(id: string) { return journalLabel(this.jstate()[id]); }
  private jSeq = 0;
  private async loadJournals() { const my = ++this.jSeq; const j = await loadJournalStates(this.http, 'subcontractor-payment', this.payments().map((x: { id: string }) => x.id)); if (my === this.jSeq) this.jstate.set(j); }
  private readonly toast = new LegacyToast();
  readonly tabs: [Tab, string][] = [['info', 'البيانات'], ['contracts', 'العقود'], ['certs', 'المستخلصات'], ['payments', 'الدفعات'], ['statement', 'كشف الحساب']];
  readonly tab = signal<Tab>('info');
  readonly error = signal('');
  readonly done = signal('');
  readonly saving = signal(false);
  readonly adding = signal(false);
  readonly opts = signal<P>(null);
  readonly parties = signal<P[]>([]);
  readonly contracts = signal<P[]>([]);
  readonly certs = signal<P[]>([]);
  readonly activeId = signal('');
  readonly contract = signal<P>(null);
  readonly payments = signal<P[]>([]);
  readonly statement = signal<P>(null);
  readonly treasuries = signal<P[]>([]);
  readonly cancelling = signal('');
  readonly methods = ['نقدي', 'تحويل بنكي', 'شيك', 'أخرى'];
  readonly search = signal('');
  readonly filter = signal('');
  readonly sort = signal('name');
  readonly projects = computed<P[]>(() => this.opts()?.projects ?? []);
  readonly can = computed<{ add: boolean; edit: boolean }>(() => this.opts()?.can ?? { add: false, edit: false });
  readonly party = computed<P>(() => this.parties().find((p) => p.id === this.activeId()) ?? null);
  readonly myContracts = computed(() => this.contracts().filter((c) => c.subcontractorId === this.activeId()));
  readonly myCerts = computed(() => this.certs().filter((c) => c.subcontractorId === this.activeId()));
  readonly view = computed<P[]>(() => {
    const q = this.search().trim().toLowerCase(), f = this.filter(), by = this.sort();
    const rows = this.parties().filter((p) => (!q || [p.name, p.specialty, p.phone, p.taxId].some((v) => String(v ?? '').toLowerCase().includes(q)))
      && (f !== 'payable' || micro(p.due ?? p.payable) > 0n) && (f !== 'retention' || micro(p.retentionDue ?? p.retention) > 0n) && (f !== 'stopped' || !p.active));
    const dir = by === 'payable_desc' ? -1 : 1;
    return rows.sort((a, b) => {
      if (by === 'name') return a.name.localeCompare(b.name, 'ar');
      const x = micro(a.due ?? a.payable), y = micro(b.due ?? b.payable);
      return x > y ? dir : x < y ? -dir : 0;
    });
  });
  readonly step = backStep(() => ({ pt: this.activeId(), ct: this.contract()?.id ?? '' }), (s) => {
    this.activeId.set(s.pt ?? '');
    if (s.ct) { this.tab.set('contracts'); void this.openContract(s.ct); } else this.contract.set(null);
  });
  pt: P = this.blankParty();
  edit: P = this.blankParty();
  ct: P = this.blankContract();
  py: P = this.blankPayment();
  reason = '';

  kind = (k: string) => KIND[k] ?? k;
  left = (p: P) => p.due ?? p.payable;
  treasuryText = treasuryText; m = money2; fmtDate = fmtDate; payExtra = payExtra;
  q = qtyText;
  balCls = (v: unknown) => (micro(v) > 0n ? 'debt' : 'zero');
  projectName = (id: string) => this.projects().find((p) => p.id === id)?.name ?? '—';
  moves = (s: string): string[] => ({ 'مسودة': ['ساري', 'ملغي'], 'ساري': ['منتهي', 'ملغي'], 'منتهي': ['ساري'] } as Record<string, string[]>)[s] ?? [];
  toolsSpec = (): ToolsSpec => ({ title: 'مقاولو الباطن', file: 'مقاولو-الباطن.xlsx', head: ['الكود', 'الاسم', 'التخصص', 'الهاتف', 'الأعمال', 'المحتجز الباقي', 'المستحق الباقي'], numCols: [4, 5, 6],
    rows: this.view().map((x) => [x.code, x.name, x.specialty, x.phone, x.works, x.retentionDue ?? x.retention, this.left(x)]) });

  private readonly qroute = inject(ActivatedRoute);
  async ngOnInit() {
    await this.load();
    this.treasuries.set(await loadTreasuryOptions(this.http));
    // فتح مباشر من «+ سند صرف» في الذمم والمدفوعات: المقاول + تبويب الدفعات + طريقة الدفع
    const q = this.qroute.snapshot.queryParamMap; const id = q.get('open');
    const p = id ? this.parties().find((x) => x.id === id) : null;
    if (p) { this.open(p); if (q.get('tab') === 'payments') this.setTab('payments'); const m = q.get('method'); if (m) this.py.method = m; }
  }
  setTab(t: Tab) {
    this.tab.set(t); this.error.set(''); this.done.set(''); this.contract.set(null); this.cancelling.set('');
    if (t === 'payments') void this.loadPayments();
    if (t === 'statement') void this.loadStatement();
  }
  private paySeq = 0;
  private async loadPayments() {
    const my = ++this.paySeq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.payments.set([]);
    try { const d = await this.get<P[]>(`/payments?subcontractorId=${this.activeId()}`); if (my !== this.paySeq) return; this.payments.set(d); void this.loadJournals(); } catch (e) { if (my === this.paySeq) this.error.set(errorMessage(e, 'تعذر التحميل')); }
  }
  private stSeq = 0;
  private async loadStatement() {
    const my = ++this.stSeq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.statement.set(null);
    try { const d = await this.get<P>(`/parties/${this.activeId()}/statement`); if (my === this.stSeq) this.statement.set(d); } catch (e) { if (my === this.stSeq) this.error.set(errorMessage(e, 'تعذر التحميل')); }
  }
  private blankPayment(): P { return { kind: 'pay', amount: '', date: new Date().toISOString().slice(0, 10), method: 'نقدي', projectId: '', treasuryId: '', transferRef: '', chequeBank: '', chequeDue: '', notes: '' }; }
  pay(p: P) {
    return this.run(async () => {
      const r = await this.post<P>('/payments', { ...this.clean(this.py), amount: String(this.py.amount).trim(), subcontractorId: p.id });
      this.py = this.blankPayment();
      await this.load(); await this.loadPayments(); this.done.set(`اتسجلت الدفعة ${r.code}`);
    }, 'تعذّر تسجيل الدفعة');
  }
  cancelPayment() {
    const row = this.payments().find((x) => x.id === this.cancelling());
    if (!row) return;
    return this.run(async () => {
      await this.post(`/payments/${row.id}/cancel`, { rev: row.rev, reason: this.reason.trim() });
      this.cancelling.set(''); await this.load(); await this.loadPayments(); this.done.set(`اتلغت الدفعة ${row.code}`);
    }, 'تعذّر الإلغاء');
  }
  private statementRows(): string[][] {
    return (this.statement()?.rows ?? []).map((r: P) => [r.date, r.type, r.code, this.m(r.amount), r.type === 'مستخلص' ? this.m(r.retention) : '', this.m(r.due), this.m(r.retentionDue)]);
  }
  statementSpec(): ToolsSpec {
    const name = this.party()?.name ?? '';
    return { title: `كشف حساب ${name}`, file: `كشف-حساب-${name}.xlsx`, head: ['التاريخ', 'الحركة', 'الرقم', 'المبلغ', 'محتجز المستخلص', 'المستحق الباقي', 'المحتجز الباقي'], numCols: [3, 4, 5, 6],
      rows: (this.statement()?.rows ?? []).map((r: P) => [r.date, r.type, r.code, r.amount, r.type === 'مستخلص' ? r.retention : '', r.due, r.retentionDue]) };
  }
  printStatement() {
    const st = this.statement(); if (!st) return;
    printReport({ title: `كشف حساب مقاول باطن — ${st.party.name}`, subtitle: `${st.party.code} · المستحق الباقي ${this.m(st.due)} · المحتجز الباقي ${this.m(st.retentionDue)}`,
      sections: [{ title: 'الحركات', head: ['التاريخ', 'الحركة', 'الرقم', 'المبلغ', 'محتجز المستخلص', 'المستحق الباقي', 'المحتجز الباقي'], rows: this.statementRows() }] });
  }
  open(p: P) {
    this.activeId.set(p.id); this.ct = this.blankContract(); this.py = this.blankPayment(); this.setTab('info');
    this.edit = { name: p.name ?? '', specialty: p.specialty ?? '', phone: p.phone ?? '', address: p.address ?? '', taxId: p.taxId ?? '', notes: p.notes ?? '' };
  }
  startNew() { this.pt = this.blankParty(); this.error.set(''); this.adding.set(true); }
  private get<T>(url: string) { return firstValueFrom(this.http.get<T>(`${API}${url}`)); }
  private post<T>(url: string, body: P) { return firstValueFrom(this.http.post<T>(`${API}${url}`, body, { headers: new HttpHeaders({ 'Idempotency-Key': `sub-${crypto.randomUUID()}` }) })); }
  private patch(id: string, body: P) { return firstValueFrom(this.http.patch(`${API}/parties/${id}`, body)); }
  async load() {
    try {
      const [o, p, c, x] = await Promise.all([this.get<P>('/options'), this.get<P[]>('/parties'), this.get<P[]>('/contracts'), this.get<P[]>('/certificates')]);
      this.opts.set(o); this.parties.set(p); this.contracts.set(c); this.certs.set(x);
    } catch (e) { this.error.set(errorMessage(e, 'تعذر التحميل')); }
  }
  private async run(fn: () => Promise<void>, fail: string) {
    this.error.set(''); this.done.set(''); this.saving.set(true);
    try { await fn(); } catch (e) { const msg = errorMessage(e, fail); this.error.set(msg); this.toast.show(msg); } finally { this.saving.set(false); }
  }
  /** الحقول الفاضية ماتتبعتش */
  private clean(o: P): P { return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v !== undefined && v !== null)); }
  private blankParty(): P { return { name: '', specialty: '', phone: '', address: '', taxId: '', notes: '' }; }
  private blankContract(): P { return { projectId: '', title: '', contractDate: '', retentionPct: '', items: [{ description: '', unit: '', qty: '', price: '' }] }; }
  addItem() { this.ct.items.push({ description: '', unit: '', qty: '', price: '' }); }

  create() {
    return this.run(async () => {
      const p = await this.post<P>('/parties', this.clean(this.pt));
      await this.load(); this.adding.set(false); this.open(p); this.done.set('اتضاف المقاول');
    }, 'تعذّر إضافة المقاول');
  }
  save(p: P) {
    return this.run(async () => { await this.patch(p.id, { rev: p.rev, ...this.edit }); await this.load(); this.done.set('اتحفظت البيانات'); }, 'تعذّر الحفظ');
  }
  toggle(p: P) {
    return this.run(async () => { await this.patch(p.id, { rev: p.rev, active: !p.active }); await this.load(); }, 'تعذّر التعديل');
  }
  saveContract(p: P) {
    return this.run(async () => {
      const items = this.ct.items.filter((i: P) => i.description.trim());
      const c = await this.post<P>('/contracts', { ...this.clean(this.ct), subcontractorId: p.id, items });
      this.ct = this.blankContract();
      await this.load(); this.contract.set(c); this.done.set(`اتحفظ العقد ${c.code} — حوّله «ساري» عشان تعمل له مستخلص`);
    }, 'تعذّر حفظ العقد');
  }
  async openContract(id: string) { this.error.set(''); try { this.contract.set(await this.get<P>(`/contracts/${id}`)); } catch (e) { this.error.set(errorMessage(e, 'تعذر التحميل')); } }
  setStatus(c: P, status: string) {
    return this.run(async () => { this.contract.set(await this.post<P>(`/contracts/${c.id}/status`, { rev: c.rev, status })); await this.load(); }, 'تعذّر تغيير الحالة');
  }
}
