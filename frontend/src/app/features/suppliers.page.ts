import { HttpClient, HttpParams } from '@angular/common/http';
import { AttachmentsPanelComponent } from './attachments-panel.component';
import { PageToolsComponent, ToolsSpec } from './client-tools';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { CfDef, CfInputComponent, cfRequired, loadCustomFields, withDefs } from './custom-fields';
import { PartyDeactivateComponent } from './party-deactivate.component';

import { errorMessage, SessionService } from '../core/session.service';
import { LegacyToast } from './legacy-toast';
import { fmtDate, legacyFmt } from '../core/legacy-format';

export interface ExtraField { label: string; value: string }
export interface Supplier { extraFields: ExtraField[]; id: string; name: string; taxId: string; commercialReg: string; businessNature: string; openingBalance: string; openingBalanceDate: string; phone: string; email: string; address: string; bankAccount: string; iban: string; notes: string; invoicesCount: number; paymentsCount: number; attachmentsCount: number; rev: number }
type Form = Partial<Supplier>;
const TEXT: (keyof Supplier)[] = ['name', 'taxId', 'commercialReg', 'businessNature', 'openingBalanceDate', 'phone', 'email', 'address', 'bankAccount', 'iban', 'notes'];

/** الخانات المخصصة زي الواجهة القديمة (ledger/helpers.js collectExtraFields): الخانة الفاضية القيمة مابتتحفظش، والاسم الفاضي = «خانة» */
export const extraForSave = (xs: ExtraField[]) => xs.map((x) => ({ label: x.label.trim() || 'خانة', value: x.value.trim() })).filter((x) => x.value);
/** المبلغ من السيرفر (نص 4 خانات) ← خانة الإدخال: الصفر فاضي زي الواجهة القديمة، ومن غير أصفار زيادة */
export const moneyInput = (v: string | null | undefined) => { const s = String(v ?? '').trim(); if (!s || /^-?0+(\.0+)?$/.test(s)) return ''; return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s; };
const NO_STATS = { invoices: '—', returns: '—', payments: '—', notices: '—', invTotal: '—', payTotal: '—' };
const copy = (s: Supplier): Form => ({ ...s, openingBalance: moneyInput(s.openingBalance), extraFields: (s.extraFields ?? []).map((x) => ({ ...x })) });

/**
 * الموردين — بنفس شكل الواجهة القديمة بالظبط (DEC-0093 أ): renderer/modules/ledger/pages-suppliers.js (renderSuppliersPage،
 * renderSupplierMain، renderInfoTab) ونافذة «إضافة مورد جديد» (modals.js:9)، بنفس الكلاسات من legacy-skin.css.
 * الرصيد وفلتره وترتيبه بقاعدة F-05 (7.3، DEC-0113)، وكشف الحساب في /app/supplier-statement. والفواتير والدفعات في تبويب المورد، والتصدير والحذف والمرفقات: متأجلين لموديولاتهم (S3، S6، S7، S8)
 * ومكانهم ظاهر وبيفتح الشاشة الكاملة القديمة.
 */
@Component({
  selector: 'app-suppliers',
  imports: [CfInputComponent, PartyDeactivateComponent, FormsModule, AttachmentsPanelComponent, PageToolsComponent],
  template: `
    <div class="layout">
      <div class="sidebar">
        <div class="sidebar-head">
          <h3>الموردون</h3>
          <input class="search-box" id="supSearch" placeholder="اسم، رقم ضريبي، سجل، هاتف، بريد..." autocomplete="off" [(ngModel)]="q" (ngModelChange)="load()" />
          <div style="display:flex;gap:6px;margin-top:8px;">
            <select id="supBalanceFilter" style="flex:1;min-width:0;font-size:12px;padding:5px 6px;" title="فلتر الرصيد (بقاعدة F-05)" [(ngModel)]="balFilter" (ngModelChange)="refreshView()">
              <option value="">كل الأرصدة</option><option value="debt">علينا له (رصيد دائن)</option><option value="credit">له عندنا / مدفوع زيادة</option><option value="zero">مسدد (صفر)</option>
            </select>
            <select id="supSortMode" style="flex:1;min-width:0;font-size:12px;padding:5px 6px;" title="الترتيب" [(ngModel)]="sortMode" (ngModelChange)="refreshView()">
              <option value="name">بالاسم</option><option value="balance_desc">الأعلى رصيداً</option><option value="balance_asc">الأقل رصيداً</option><option value="recent">آخر نشاط</option>
            </select>
          </div>
          <div id="supListCount" style="font-size:11.5px;color:var(--ink-soft);margin-top:6px;">{{ countText() }}</div>
        </div>
        @if (canAdd) { <button class="add-supplier-btn" id="supNew" (click)="startNew()">+ إضافة مورد جديد</button> }
        <div style="margin-top:6px;"><app-page-tools [spec]="toolsSpec()" /></div>
        <div id="supplierListWrap">
          @if (view().length) {
            <ul class="supplier-list" id="supList">
              @for (s of view(); track s.id) {
                <li class="supplier-item" [class.active]="s.id === activeId()" [attr.data-id]="s.id" tabindex="0" role="button" [attr.aria-current]="s.id === activeId() ? 'true' : null" (click)="open(s)" (keydown.enter)="open(s)">
                  <span class="s-name">{{ s.name }}</span>
                  <span class="s-balance" [class]="'s-balance ' + balCls(s.id)" [attr.data-balance]="bal(s.id)" [title]="balTitle(s.id)">{{ balText(s.id) }}</span>
                </li>
              }
            </ul>
          } @else { <div class="empty-side" id="supList">{{ all() === 0 ? 'لا يوجد موردون بعد' : 'لا توجد نتائج — عدّل البحث أو الفلتر' }}</div> }
        </div>
      </div>
      <div class="main-panel" id="mainPanel">
        @if (error() && !adding()) { <div class="err" role="alert" id="supError">{{ error() }}</div> }
        @if (form(); as f) {
          <div class="sp-cards" id="supCards">
            <div class="sp-card"><b id="supCntInv">{{ stats().invoices }}</b><span>فواتير</span></div>
            <div class="sp-card"><b id="supCntRet">{{ stats().returns }}</b><span>مرتجعات</span></div>
            <div class="sp-card"><b id="supCntPay">{{ stats().payments }}</b><span>دفعات</span></div>
            <div class="sp-card"><b id="supCntNotice">{{ stats().notices }}</b><span>إشعارات خصم</span></div>
            <div class="sp-card money"><b id="supSumInv">{{ stats().invTotal }}</b><span>إجمالي الفواتير</span></div>
            <div class="sp-card money"><b id="supSumPay">{{ stats().payTotal }}</b><span>إجمالي الدفعات</span></div>
            <div class="sp-card money due" id="supBalanceBox" [title]="balTitle(f.id ?? '')"><b [class]="balCls(f.id ?? '')">{{ balText(f.id ?? '') }}</b><span>{{ balLabel(f.id ?? '') }}</span>
              @if (balances().get(f.id ?? '')?.differs) { <small id="supBalanceDiffers">⚠️ مختلف عن الطريقة الحالية</small> }</div>
          </div>
          <div class="sp-bar">
            <div class="tabs">
              <button class="tab-btn active" type="button">الملف</button>
              <a class="tab-btn" id="supTabInvoices" [href]="'/app/supplier-invoices?supplierId=' + (f.id ?? '')">الفواتير</a>
              <a class="tab-btn" id="supTabPayments" [href]="'/app/supplier-payments?supplierId=' + (f.id ?? '')">الدفعات</a>
              <a class="tab-btn" [href]="'/app/supplier-statement?supplierId=' + (f.id ?? '')">كشف الحساب</a>
            </div>
            <div class="btn-row no-print">
              @if (canEdit) { <button class="btn btn-gold btn-sm" type="button" id="supEdit" (click)="startEdit()">✏️ تعديل بيانات المورد</button> }
              <a class="btn btn-outline btn-sm" id="supStatementPdf" [href]="'/app/supplier-statement?supplierId=' + (f.id ?? '')">كشف الحساب (PDF)</a>
              <a class="btn btn-outline btn-sm" id="supStatementXlsx" [href]="'/app/supplier-statement?supplierId=' + (f.id ?? '')">كشف الحساب (Excel)</a>
              @if (f.id) { <app-party-deactivate kind="supplier" [id]="f.id" [name]="f.name ?? ''" /> }
            </div>
          </div>
          <div class="sp-file" id="supCard">
            <div class="sp-head"><span class="sp-av" aria-hidden="true">{{ (f.name || '؟').trim().charAt(0) }}</span>
              <div><h2>{{ f.name }}</h2><div class="meta">@if (f.businessNature) { <span>{{ f.businessNature }}</span> }@if (f.taxId) { <span>ر.ض: {{ f.taxId }}</span> }@if (f.phone) { <span dir="ltr">{{ f.phone }}</span> }</div></div>
            </div>
            @for (g of groups(f); track g.title) {
              <section><h3><span aria-hidden="true">{{ g.icon }}</span> {{ g.title }}</h3>
                <div class="sp-grid">
                  @for (x of g.rows; track $index) { <div class="sp-f" [class.wide]="x.wide" [attr.data-show]="x.key"><span>{{ x.label }}</span><b [attr.dir]="x.ltr && x.value ? 'ltr' : null">{{ x.value || '—' }}</b></div> }
                </div>
                @if (g.files && f.id) { <div class="sp-docs"><span>مستندات المورد ({{ f.attachmentsCount ?? 0 }})</span><app-attachments collection="ledger.suppliers" [recordId]="f.id" [canEdit]="canEdit" /></div> }
              </section>
            }
          </div>
        } @else {
          <div class="welcome">
            <div class="big-mark">دفتر</div>
            <h3>اختر مورداً من القائمة أو أضِف مورداً جديداً</h3>
            <div>سجّل بيانات كل مورد، فواتيره، ودفعاته من هنا</div>
          </div>
        }
      </div>
    </div>

    @if (adding(); as m) {
      <div class="modal-overlay" id="modalOverlay" (click)="onOverlay($event)">
        <div class="modal wide" role="dialog" aria-modal="true" style="max-width:860px;">
          <form [id]="m.id ? 'supEditForm' : 'supNewForm'" (ngSubmit)="m.id ? save(m) : create()">
            <div class="modal-header"><h3>{{ m.id ? 'تعديل بيانات المورد' : 'إضافة مورد جديد' }}</h3><button type="button" class="modal-close" aria-label="إغلاق" (click)="adding.set(null)">×</button></div>
            <div class="modal-body">
              <div class="form-grid g2">
                <div class="fld-sec">بيانات المورد</div>
                <div class="field"><label for="m_name">اسم المورد *</label><input name="m_name" id="m_name" data-field="name" [(ngModel)]="m.name" /></div>
                <div class="field"><label>طبيعة نشاط المورد</label><input name="m_businessNature" data-field="businessNature" placeholder="مثال: حديد، دهانات..." autocomplete="off" [(ngModel)]="m.businessNature" /></div>
                <div class="field"><label>الرقم الضريبي</label><input name="m_taxid" data-field="taxId" [(ngModel)]="m.taxId" /></div>
                <div class="field"><label>السجل التجاري</label><input name="m_commreg" data-field="commercialReg" [(ngModel)]="m.commercialReg" /></div>
                <div class="field"><label>الرصيد الافتتاحي{{ obLock() ? ' (مقفول)' : '' }}</label><input name="m_openingBalance" data-field="openingBalance" inputmode="decimal" dir="ltr" autocomplete="off" style="text-align:right;" placeholder="0.00" [(ngModel)]="m.openingBalance" [readonly]="!!obLock()" [title]="obLock() ? 'الأرصدة الافتتاحية اترحّلت — التصحيح بقيد تسوية' : ''" /></div>
                <div class="field"><label>تاريخ الرصيد الافتتاحي</label><input name="m_openingBalanceDate" data-field="openingBalanceDate" type="date" [(ngModel)]="m.openingBalanceDate" /></div>
                <div class="fld-sec">التواصل</div>
                <div class="field"><label>رقم الهاتف</label><input name="m_phone" data-field="phone" [(ngModel)]="m.phone" /></div>
                <div class="field"><label>البريد الإلكتروني</label><input name="m_email" data-field="email" type="email" [(ngModel)]="m.email" /></div>
                <div class="field" style="grid-column:1/-1;"><label>العنوان</label><input name="m_address" data-field="address" [(ngModel)]="m.address" /></div>
                <div class="fld-sec">الحساب البنكي</div>
                <div class="field"><label>رقم الحساب البنكي</label><input name="m_bankAccount" data-field="bankAccount" [(ngModel)]="m.bankAccount" /></div>
                <div class="field"><label>IBAN</label><input name="m_iban" data-field="iban" placeholder="EG..." [(ngModel)]="m.iban" /></div>
                <div class="fld-sec">بيانات إضافية</div>
                @for (x of m.extraFields ?? []; track $index; let i = $index) {
                  <div class="field extra-field-row" [attr.data-extra]="i">
                    <label>{{ x.label || 'خانة' }}@if (req(x.label)) { <b style="color:#b91c1c;"> *</b> } <span class="ef-remove" title="حذف الخانة" style="cursor:pointer;color:var(--debt);font-weight:900;" (click)="m.extraFields!.splice(i, 1)">✕</span></label>
                    <app-cf-input [x]="x" [defs]="cf()" />
                  </div>
                }
                <div class="field" style="grid-column:1/-1;"><label>ملاحظات</label><textarea name="m_notes" data-field="notes" rows="2" [(ngModel)]="m.notes"></textarea></div>
              </div>
              <div class="btn-row no-print" style="margin-top:12px;align-items:center;"><button class="btn btn-outline btn-sm" [id]="m.id ? 'supAddExtra' : 'm_addCustomFieldBtn'" type="button" (click)="promptField(m)">+ إضافة خانة مخصصة</button>@if (!m.id) { <small class="fld-hint" style="margin:0;">المستندات بتترفع من ملف المورد بعد الإضافة.</small> }</div>
              @if (error()) { <div class="err" role="alert" id="supError" style="margin-top:12px;">{{ error() }}</div> }
            </div>
            <div class="modal-footer">
              <button class="btn btn-outline" type="button" id="m_cancel" (click)="adding.set(null)">إلغاء</button>
              <button class="btn btn-primary" type="submit" [id]="m.id ? 'supSave' : 'm_save'" [disabled]="busy()">{{ m.id ? 'حفظ التعديل' : 'إضافة' }}</button>
            </div>
          </form>
        </div>
      </div>
    }

    @if (prompt(); as p) {
      <div class="modal-overlay" id="efPromptOverlay">
        <div class="modal" role="dialog" aria-modal="true" style="max-width:400px;">
          <div class="modal-header"><h3>خانة مخصصة جديدة</h3><button type="button" class="modal-close" aria-label="إغلاق" (click)="prompt.set(null)">×</button></div>
          <div class="modal-body"><div class="field"><label for="efPromptInput">اسم الخانة</label><input id="efPromptInput" placeholder="مثال: رقم الشيك" [(ngModel)]="p.label" (keydown.enter)="addField()" /></div></div>
          <div class="modal-footer">
            <button class="btn btn-outline" type="button" id="efPromptCancel" (click)="prompt.set(null)">إلغاء</button>
            <button class="btn btn-primary" type="button" id="efPromptOk" (click)="addField()">إضافة</button>
          </div>
        </div>
      </div>
    }`,
})
export class SuppliersPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  private readonly toast = new LegacyToast();
  readonly items = signal<Supplier[]>([]); readonly all = signal(0);
  /** تاريخ الأرصدة الافتتاحية المرحَّلة: بعدها خانة الرصيد الافتتاحي مقفولة */
  readonly obLock = signal<string | null>(null);
  readonly form = signal<Form | null>(null); readonly adding = signal<Form | null>(null);
  readonly prompt = signal<{ target: Form; label: string } | null>(null);
  readonly busy = signal(false); readonly error = signal('');
  readonly activeId = computed(() => this.form()?.id ?? null);
  readonly countText = computed(() => (this.view().length === this.all() ? `${this.all()} مورد` : `${this.view().length} من ${this.all()} مورد`));
  // ---- الرصيد بقاعدة F-05 (7.3، DEC-0113 د-2) — نفس فلتر وترتيب supplierListView القديمة (pages-suppliers.js:43)
  readonly balances = signal(new Map<string, { balance: string; legacyBalance: string; differs: boolean; lastActivity: string; reasons: Record<string, { count: number; amount: string }> }>());
  private readonly balTick = signal(0);
  balFilter = ''; sortMode = 'name';
  refreshView() { this.balTick.update((n) => n + 1); }
  readonly view = computed(() => {
    this.balTick(); const b = this.balances();
    const n = (id: string) => Number(b.get(id)?.balance ?? 0);
    let rows = this.items().filter((x) => {
      const v = n(x.id);
      if (this.balFilter === 'debt') return v > 0.005;
      if (this.balFilter === 'credit') return v < -0.005;
      if (this.balFilter === 'zero') return Math.abs(v) <= 0.005;
      return true;
    });
    const byName = (a: Supplier, c: Supplier) => a.name.localeCompare(c.name, 'ar');
    rows = rows.slice();
    if (this.sortMode === 'balance_desc') rows.sort((a, c) => n(c.id) - n(a.id) || byName(a, c));
    else if (this.sortMode === 'balance_asc') rows.sort((a, c) => n(a.id) - n(c.id) || byName(a, c));
    else if (this.sortMode === 'recent') rows.sort((a, c) => String(b.get(c.id)?.lastActivity ?? '').localeCompare(String(b.get(a.id)?.lastActivity ?? '')) || byName(a, c));
    else rows.sort(byName);
    return rows;
  });
  bal = (id: string) => this.balances().get(id)?.balance ?? '';
  balCls = (id: string) => { const v = Number(this.bal(id) || 0); return v > 0 ? 'debt' : v < 0 ? 'credit' : 'zero'; };
  balText = (id: string) => (this.bal(id) === '' ? '—' : legacyFmt(String(this.bal(id)).replace('-', '')));
  balLabel = (id: string) => { const v = Number(this.bal(id) || 0); return v > 0 ? 'مستحق للمورد' : v < 0 ? 'رصيد زائد لصالحنا' : 'مستحق للمورد'; };
  balTitle = (id: string) => { const x = this.balances().get(id); return x ? `الرصيد بالقاعدة المعتمدة (F-05)${x.differs ? ` — بالطريقة الحالية: ${legacyFmt(x.legacyBalance)}` : ''}` : ''; };
  private async loadBalances() {
    try {
      const r = await firstValueFrom(this.http.get<{ supplierId: string; balance: string; legacyBalance: string; differs: boolean; lastActivity: string; reasons: Record<string, { count: number; amount: string }> }[]>('/api/v1/supplier-payments/balances'));
      this.balances.set(new Map(r.map((x) => [x.supplierId, x])));
    } catch { /* الرصيد بيفضل «—» لو مالوش صلاحية */ }
  }
  readonly canAdd = this.session.can('ledger.suppliers', 'add'); readonly canEdit = this.session.can('ledger.suppliers', 'edit');
  toolsSpec = (): ToolsSpec => ({ title: 'الموردون', file: 'الموردون.xlsx', head: ['الاسم', 'الرقم الضريبي', 'الهاتف', 'الرصيد (F-05)'], numCols: [3],
    rows: this.view().map((x) => [x.name, x.taxId, x.phone, this.bal(x.id)]) });
  q = '';
  readonly cf = signal<CfDef[]>([]);
  req(label: string) { return cfRequired(this.cf(), label); }
  private wd<T extends { extraFields?: ExtraField[] }>(f: T): T { f.extraFields = withDefs(f.extraFields, this.cf()); return f; }
  ngOnInit() { void this.load(); void this.loadBalances(); void loadCustomFields(this.http, 'suppliers').then((d) => this.cf.set(d)); }
  private seq = 0;
  async load() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    try {
      const r = await firstValueFrom(this.http.get<{ items: Supplier[]; all: number; openingLocked: string | null }>('/api/v1/suppliers', { params: new HttpParams().set('q', this.q.trim()) }));
      if (my !== this.seq) return;
      this.items.set(r.items); this.all.set(r.all); this.obLock.set(r.openingLocked ?? null);
    } catch (e) { if (my === this.seq) this.error.set(errorMessage(e, 'تعذر تحميل الموردين')); }
  }
  /** إغلاق النافذة بالضغط على الخلفية بس (زي القديمة). مابيرجّعش قيمة: Angular بيلغي الحدث (preventDefault) لو المعالج رجّع false */
  onOverlay(e: MouseEvent) { if (e.target === e.currentTarget) this.adding.set(null); }
  open(s: Supplier) { this.error.set(''); this.form.set(this.wd(copy(s))); void this.loadStats(s.id); }
  startEdit() { const f = this.form(); if (!f) return; this.error.set(''); this.adding.set({ ...f, extraFields: (f.extraFields ?? []).map((x) => ({ ...x })) }); }
  /** كروت المورد: نفس أرقام صفحات الفواتير والمرتجعات والدفعات لنفس المورد (من السيرفر، عرض بس) */
  readonly stats = signal(NO_STATS);
  private async loadStats(id: string) {
    this.stats.set(NO_STATS);
    const get = async <T>(page: string, url: string, params: Record<string, string>): Promise<T | null> => {
      if (!this.session.can(page, 'view')) return null;
      try { return await firstValueFrom(this.http.get<T>(url, { params })); } catch { return null; }
    };
    type List = { totals: { count: number; net?: number; total?: number }; rows: { withheld?: number; cancelled?: boolean }[] };
    const [inv, ret, pay] = await Promise.all([
      get<List>('ledger.invoices', '/api/v1/supplier-invoices', { mode: 'invoices', supplierId: id }),
      get<List>('ledger.returns', '/api/v1/supplier-invoices', { mode: 'returns', supplierId: id }),
      get<List>('ledger.payments', '/api/v1/supplier-payments', { supplierId: id }),
    ]);
    if (this.form()?.id !== id) return;
    const n = (x: List | null) => (x ? String(x.totals.count) : '—');
    this.stats.set({ invoices: n(inv), returns: n(ret), payments: n(pay), notices: inv ? String(inv.rows.filter((x) => Number(x.withheld) > 0 && !x.cancelled).length) : '—',
      invTotal: inv ? legacyFmt(inv.totals.net ?? 0) : '—', payTotal: pay ? legacyFmt(pay.totals.total ?? 0) : '—' });
  }
  /** بطاقة المورد للقراءة فقط: الأقسام بترتيب نسخة الديسكتوب */
  groups(f: Form): { title: string; icon: string; files?: boolean; rows: { key: string; label: string; value: string; ltr?: boolean; wide?: boolean }[] }[] {
    const t = (v: unknown) => String(v ?? '').trim();
    return [
      { title: 'بيانات المورد', icon: '🏢', rows: [
        { key: 'name', label: 'اسم المورد', value: t(f.name) }, { key: 'businessNature', label: 'طبيعة النشاط', value: t(f.businessNature) },
        { key: 'taxId', label: 'الرقم الضريبي', value: t(f.taxId), ltr: true }, { key: 'commercialReg', label: 'السجل التجاري', value: t(f.commercialReg), ltr: true },
        { key: 'openingBalance', label: `الرصيد الافتتاحي${this.obLock() ? ' (مقفول)' : ''}`, value: legacyFmt(t(f.openingBalance) || 0) }, { key: 'openingBalanceDate', label: 'تاريخ الرصيد الافتتاحي', value: fmtDate(t(f.openingBalanceDate)) },
        ...(f.extraFields ?? []).filter((x) => t(x.value)).map((x) => ({ key: `extra:${x.label}`, label: x.label || 'خانة', value: /^\d{4}-\d{2}-\d{2}$/.test(t(x.value)) ? fmtDate(t(x.value)) : t(x.value) })),
        { key: 'notes', label: 'ملاحظات', value: t(f.notes), wide: true }] },
      { title: 'التواصل', icon: '📞', rows: [
        { key: 'phone', label: 'رقم الهاتف', value: t(f.phone), ltr: true }, { key: 'email', label: 'البريد الإلكتروني', value: t(f.email), ltr: true }, { key: 'address', label: 'العنوان', value: t(f.address), wide: true }] },
      { title: 'الحساب البنكي والمرفقات', icon: '🏦', files: true, rows: [
        { key: 'bankAccount', label: 'رقم الحساب البنكي', value: t(f.bankAccount), ltr: true }, { key: 'iban', label: 'IBAN', value: t(f.iban), ltr: true }] },
    ];
  }
  startNew() { this.error.set(''); this.adding.set(this.wd({ name: '', extraFields: [] })); }
  promptField(target: Form) { this.prompt.set({ target, label: '' }); }
  addField() {
    const p = this.prompt(); if (!p) return;
    const label = p.label.trim(); if (!label) { this.toast.show('اكتب اسم الخانة'); return; }
    (p.target.extraFields = p.target.extraFields ?? []).push({ label, value: '' }); this.prompt.set(null);
  }
  private body(f: Form, editing: boolean) {
    const b: Record<string, unknown> = {};
    for (const k of TEXT) if (f[k] !== undefined) b[k] = String(f[k] ?? '').trim();
    const ob = String(f.openingBalance ?? '').trim().replace(/[,،٬]/g, '');
    if (ob) b['openingBalance'] = ob; else if (editing) b['openingBalance'] = '0';
    if (f.extraFields) b['extraFields'] = extraForSave(f.extraFields);
    return b;
  }
  async create() {
    const m = this.adding(); if (!m) return;
    this.busy.set(true); this.error.set('');
    try {
      const r = await firstValueFrom(this.http.post<Supplier>('/api/v1/suppliers', this.body(m, false)));
      this.adding.set(null); this.open(r); await this.load(); void this.loadBalances(); this.toast.show('تمت إضافة المورد');
    } catch (e) { this.error.set(errorMessage(e, 'تعذر الحفظ')); } finally { this.busy.set(false); }
  }
  async save(f: Form) {
    if (!f.id) return;
    this.busy.set(true); this.error.set('');
    try {
      const r = await firstValueFrom(this.http.patch<Supplier>(`/api/v1/suppliers/${f.id}`, { ...this.body(f, true), rev: f.rev }));
      this.adding.set(null); this.open(r); await this.load(); void this.loadBalances(); this.toast.show('تم حفظ البيانات');
    } catch (e) { this.error.set(errorMessage(e, 'تعذر الحفظ')); } finally { this.busy.set(false); }
  }
}
