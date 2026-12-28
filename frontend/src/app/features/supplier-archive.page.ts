import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { SessionService, errorMessage } from '../core/session.service';
import { AttachmentsPanelComponent } from './attachments-panel.component';
import { InvTableComponent, money, MONTHS, num, STATUS } from './supplier-extras.shared';
import { DayPipe } from '../core/display.pipes';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;
const SUBS = [
  { id: 'papers', label: 'أوراق المورد', icon: '📋' }, { id: 'invoices', label: 'فواتير المورد', icon: '📄' },
  { id: 'payments', label: 'دفعات المورد', icon: '💳' }, { id: 'notices', label: 'إشعارات خصم المورد', icon: '🧾' },
];
const norm = (v: unknown) => String(v ?? '').toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim();
const EMPTY_SUB = { q: '', year: '', month: '', from: '', to: '', status: '', method: '', direction: '', docType: '', kind: '', sort: 'new' };

/**
 * أرشيف الموردين (ledger.archive) — 13م.3، DEC-0156 م-3، بنفس شكل pages-archive.js: قايمة الموردين بعدد محتوى كل مجلد وفلاترها،
 * وبعدين مجلد المورد بالأربع مجلدات (أوراقه وفواتيره ودفعاته وإشعارات الخصم) بفلاتر وترتيب جوه كل مجلد.
 * المحتوى من بيانات المورد نفسها (`/api/v1/supplier-archive`). ق-3/ق-4: مفيش سلة مهملات ولا مجلدات يدوية.
 * إضافة مستند: لوحة المرفقات بتاعة المورد (صلاحية تعديل الموردين، زي أي مرفق في النظام الجديد).
 */
@Component({
  selector: 'app-supplier-archive',
  imports: [FormsModule, RouterLink, InvTableComponent, AttachmentsPanelComponent, DayPipe],
  template: `
    <div class="page">
    <h2 class="page-title">أرشيف الموردين</h2>
    @if (error()) { <div class="alert alert-danger" id="arError">{{ error() }}</div> }
    @if (!sup()) {
      <p class="page-sub">مجلد لكل مورد فيه أوراقه وفواتيره ودفعاته وإشعارات الخصم</p>
      <div class="filters-row" id="arListFilters">
        <div class="field field-search"><label>بحث</label><input class="search-box" id="arSearch" [(ngModel)]="l.q" (keyup.enter)="loadList()" (change)="loadList()" placeholder="اسم المورد، رقم ضريبي، رقم فاتورة، دفعة، مستند..." /></div>
        <div class="field"><label>السنة</label><select id="arYear" [(ngModel)]="l.year" (ngModelChange)="loadList()"><option value="">كل السنين</option>@for (y of list()?.years ?? []; track y) { <option [value]="y">{{ y }}</option> }</select></div>
        <div class="field"><label>المحتوى</label><select id="arContent" [(ngModel)]="l.content" (ngModelChange)="loadList()">
          <option value="">الكل</option><option value="papers">فيه أوراق</option><option value="invoices">فيه فواتير</option><option value="payments">فيه دفعات</option><option value="notices">فيه إشعارات خصم</option><option value="empty">مجلدات فاضية</option></select></div>
        <div class="field"><label>نوع المستند</label><select id="arDoc" [(ngModel)]="l.doc" (ngModelChange)="loadList()"><option value="">كل الأنواع</option>@for (d of list()?.docTypes ?? []; track d) { <option [value]="d">{{ d }}</option> }</select></div>
        <div class="field"><label>الترتيب</label><select id="arSort" [(ngModel)]="l.sort" (ngModelChange)="loadList()"><option value="name">الاسم</option><option value="files">الأكثر ملفات</option><option value="recent">الأحدث نشاطاً</option></select></div>
        @if (l.q || l.year || l.content || l.doc) { <button type="button" class="btn btn-outline btn-sm" id="arReset" style="align-self:flex-end;" (click)="l = { q: '', year: '', content: '', doc: '', sort: l.sort }; loadList()">مسح الفلاتر</button> }
      </div>
      @if (list(); as d) {
        <p style="font-size:12.5px;color:var(--ink-soft);font-weight:700;">{{ num(d.suppliers.length) }} مورد</p>
        <div class="cat-grid" id="arSuppliers">
          @for (s of d.suppliers; track s.id) {
            <div class="cat-card" [attr.data-supplier]="s.id" (click)="open(s.id)">
              <div class="cname">📁 {{ s.name }}</div>
              <div class="cinfo" style="flex-wrap:wrap;gap:6px;">
                <span data-c="papers">📋 {{ num(s.counts.papers) }}</span><span data-c="invoices">📄 {{ num(s.counts.invoices) }}</span>
                <span data-c="payments">💳 {{ num(s.counts.payments) }}</span><span data-c="notices">🧾 {{ num(s.counts.notices) }}</span>
              </div>
              @if (s.hints.length) { <div class="ar-hints" style="font-size:11.5px;color:var(--ink-soft);margin-top:4px;">{{ s.hints.join(' · ') }}</div> }
            </div>
          } @empty { <div class="table-empty">لا موردين مطابقين</div> }
        </div>
      } @else if (!error()) { <p>جاري التحميل…</p> }
    } @else {
      @let d = sup();
      <div class="btn-row" style="margin-bottom:10px;">
        <button type="button" class="btn btn-outline btn-sm" id="arBack" (click)="sub ? (sub = '') : close()">← {{ sub ? d.supplier.name : 'كل الموردين' }}</button>
        <a class="btn btn-outline btn-sm" [routerLink]="['/suppliers']">بيانات المورد</a>
      </div>
      <p class="page-sub" id="arSupplierHead">📁 {{ d.supplier.name }}@if (d.supplier.taxId) { — رقم ضريبي {{ d.supplier.taxId }} }</p>
      @if (!sub) {
        <div class="cat-grid" id="arSubs">
          @for (x of subs; track x.id) {
            <div class="cat-card" [attr.data-sub]="x.id" (click)="openSub(x.id)">
              <div class="cname">{{ x.icon }} {{ x.label }}</div>
              <div class="cinfo"><span>{{ num(d[x.id].length) }}</span></div>
            </div>
          }
        </div>
      } @else {
        <div class="section-title">{{ subLabel() }} ({{ num(rows().length) }})</div>
        <div class="filters-row" id="arSubFilters">
          <div class="field field-search"><label>بحث</label><input class="search-box" id="arSubSearch" [(ngModel)]="f.q" placeholder="بحث..." /></div>
          <div class="field"><label>السنة</label><select id="arSubYear" [(ngModel)]="f.year"><option value="">الكل</option>@for (y of subYears(); track y) { <option [value]="y">{{ y }}</option> }</select></div>
          <div class="field"><label>الشهر</label><select id="arSubMonth" [(ngModel)]="f.month"><option value="">الكل</option>@for (m of months; track $index) { <option [value]="pad($index + 1)">{{ m }}</option> }</select></div>
          <div class="field"><label>من</label><input type="date" id="arSubFrom" [(ngModel)]="f.from"></div>
          <div class="field"><label>إلى</label><input type="date" id="arSubTo" [(ngModel)]="f.to"></div>
          @if (sub === 'papers') {
            <div class="field"><label>نوع المستند</label><select id="arSubDoc" [(ngModel)]="f.docType"><option value="">الكل</option>@for (t of paperTypes(); track t) { <option [value]="t">{{ t }}</option> }</select></div>
            <div class="field"><label>نوع الملف</label><select id="arSubKind" [(ngModel)]="f.kind"><option value="">الكل</option><option value="pdf">PDF</option><option value="image">صورة</option><option value="excel">Excel</option><option value="other">أخرى</option></select></div>
          }
          @if (sub === 'invoices') { <div class="field"><label>الحالة</label><select id="arSubStatus" [(ngModel)]="f.status">@for (s of statuses; track s[0]) { <option [value]="s[0]">{{ s[1] }}</option> }</select></div> }
          @if (sub === 'payments') {
            <div class="field"><label>الطريقة</label><select id="arSubMethod" [(ngModel)]="f.method"><option value="">الكل</option>@for (m of methods(); track m) { <option [value]="m">{{ m }}</option> }</select></div>
            <div class="field"><label>الاتجاه</label><select id="arSubDir" [(ngModel)]="f.direction"><option value="">الكل</option><option value="pay">دائن سداد</option><option value="collect">مدين تحصيل</option></select></div>
            <div class="field"><label>الربط</label><select id="arSubLink" [(ngModel)]="f.status"><option value="">الكل</option><option value="linked">على فاتورة</option><option value="general">عامة</option></select></div>
          }
          <div class="field"><label>الترتيب</label><select id="arSubSort" [(ngModel)]="f.sort"><option value="new">الأحدث أولاً</option><option value="old">الأقدم أولاً</option>@if (sub !== 'papers') { <option value="amount_desc">الأعلى قيمة</option><option value="amount_asc">الأقل قيمة</option> } @else { <option value="name">الاسم</option> }</select></div>
          <button type="button" class="btn btn-outline btn-sm" id="arSubReset" style="align-self:flex-end;" (click)="f = { ...emptySub }">مسح الفلاتر</button>
        </div>
        @if (sub === 'papers') {
          <div class="table-wrap"><table id="arPapers">
            <thead><tr><th>المستند</th><th>النوع</th><th>الملف</th><th>تاريخ الإضافة</th><th>المصدر</th></tr></thead>
            <tbody>@for (a of rows(); track a.source + a.id + $index) {
              <tr [attr.data-paper]="a.id"><td style="font-weight:800;">{{ a.name }}</td><td>{{ a.label }}</td><td>{{ a.kind }}</td><td>{{ ((a.addedAt || '').slice(0, 10) || '—') | day }}</td>
                <td style="font-size:12px;color:var(--ink-soft);">{{ a.source === 'legacy' ? 'من نسخة سطح المكتب' : 'النظام الجديد' }}</td></tr>
            } @empty { <tr><td colspan="5" class="table-empty">لا مستندات</td></tr> }</tbody>
          </table></div>
          <div style="margin-top:12px;"><app-attachments collection="ledger.suppliers" [recordId]="d.supplier.id" [canEdit]="canUpload" /></div>
        }
        @if (sub === 'invoices') { <app-inv-table tableId="arInvoices" [rows]="rows()" empty="لا فواتير" /> }
        @if (sub === 'notices') { <app-inv-table tableId="arNotices" [rows]="rows()" [notice]="true" empty="لا إشعارات خصم" /> }
        @if (sub === 'payments') {
          <div class="table-wrap"><table id="arPayments">
            <thead><tr><th>رقم الدفعة</th><th>التاريخ</th><th>المبلغ</th><th>الطريقة</th><th>الاتجاه</th><th>الفاتورة</th><th>مرجع التحويل</th><th>ملاحظات</th></tr></thead>
            <tbody>@for (p of rows(); track p.id) {
              <tr [attr.data-id]="p.id"><td><a [routerLink]="['/supplier-payments']" [queryParams]="{ open: p.id }">#{{ p.paymentNo ?? '—' }}</a></td><td>{{ p.date || '—' }}</td><td style="font-weight:800;">{{ money(p.amount) }}</td>
                <td>{{ p.method || '—' }}</td><td>{{ p.direction === 'collect' ? 'مدين تحصيل' : 'دائن سداد' }}</td><td>{{ p.invoiceNo || 'عامة' }}</td><td>{{ p.transferRef || '—' }}</td><td>{{ p.notes || '—' }}</td></tr>
            } @empty { <tr><td colspan="8" class="table-empty">لا دفعات</td></tr> }</tbody>
          </table></div>
        }
      }
    }
    </div>`,
})
export class SupplierArchivePage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  readonly list = signal<R>(null);
  readonly sup = signal<R>(null);
  readonly error = signal('');
  l = { q: '', year: '', content: '', doc: '', sort: 'name' };
  f = { ...EMPTY_SUB };
  sub = '';
  subs = SUBS; months = MONTHS; statuses = STATUS; money = money; num = num; emptySub = EMPTY_SUB;
  readonly canUpload = this.session.can('ledger.suppliers', 'edit');
  pad = (n: number) => String(n).padStart(2, '0');

  ngOnInit() { void this.loadList(); }
  private seq = 0;
  async loadList() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    let p = new HttpParams();
    for (const [k, v] of Object.entries(this.l)) if (v) p = p.set(k, v);
    try { const d = await firstValueFrom(this.http.get<R>('/api/v1/supplier-archive', { params: p })); if (my === this.seq) this.list.set(d); }
    catch (err) { if (my === this.seq) this.error.set(errorMessage(err, 'تعذر تحميل الأرشيف')); }
  }
  async open(id: string) {
    this.error.set('');
    try { this.sup.set(await firstValueFrom(this.http.get<R>(`/api/v1/supplier-archive/${encodeURIComponent(id)}`))); this.sub = ''; this.f = { ...EMPTY_SUB }; }
    catch (err) { this.error.set(errorMessage(err, 'تعذر فتح المجلد')); }
  }
  close() { this.sup.set(null); this.sub = ''; void this.loadList(); }
  openSub(id: string) { this.sub = id; this.f = { ...EMPTY_SUB }; }
  subLabel() { return SUBS.find((x) => x.id === this.sub)?.label ?? ''; }
  private all(): R[] { return this.sup()?.[this.sub] ?? []; }
  private dateOf(x: R) { return String(this.sub === 'papers' ? x.addedAt : x.date || '').slice(0, 10); }
  subYears() { return [...new Set(this.all().map((x) => this.dateOf(x).slice(0, 4)).filter(Boolean))].sort().reverse(); }
  paperTypes() { return [...new Set((this.sup()?.papers ?? []).map((a: R) => a.label))].sort(); }
  methods() { return [...new Set((this.sup()?.payments ?? []).map((p: R) => p.method).filter(Boolean))].sort(); }
  /** archPapersFiltered / archInvoicesFiltered / archPaymentsFiltered / archNoticesFiltered */
  rows(): R[] {
    const f = this.f, tokens = norm(f.q).split(' ').filter(Boolean);
    let out = this.all().filter((x) => {
      const d = this.dateOf(x);
      if (f.year && d.slice(0, 4) !== f.year) return false;
      if (f.month && d.slice(5, 7) !== f.month) return false;
      if (f.from && (!d || d < f.from)) return false;
      if (f.to && (!d || d > f.to)) return false;
      return true;
    });
    if (this.sub === 'papers') {
      if (f.docType) out = out.filter((a) => a.label === f.docType);
      if (f.kind) out = out.filter((a) => a.kind === f.kind);
    }
    if (this.sub === 'invoices' && f.status) out = out.filter((i) => (f.status === 'overdue' ? i.overdue : i.status === f.status));
    if (this.sub === 'payments') {
      if (f.method) out = out.filter((p) => p.method === f.method);
      if (f.direction) out = out.filter((p) => p.direction === f.direction);
      if (f.status === 'general') out = out.filter((p) => !p.invoiceId); else if (f.status === 'linked') out = out.filter((p) => !!p.invoiceId);
    }
    if (tokens.length) {
      const text = (x: R) => norm(this.sub === 'papers' ? `${x.name} ${x.label} ${x.addedAt}` : this.sub === 'payments' ? ['دفعة', x.paymentNo, x.method, x.transferRef, x.notes, x.amount, x.date, x.invoiceNo || 'عامة', x.direction === 'collect' ? 'مدين تحصيل' : 'دائن سداد'].join(' ') : x.searchText || [x.invoiceNo, x.date, x.netInvoice, x.category, x.project].join(' '));
      out = out.filter((x) => tokens.every((t) => text(x).includes(t)));
    }
    const amount = (x: R) => Number(this.sub === 'notices' ? x.withheld : this.sub === 'payments' ? x.amount : x.netInvoice) || 0;
    const arr = out.slice();
    if (f.sort === 'old') arr.sort((a, b) => this.dateOf(a).localeCompare(this.dateOf(b)));
    else if (f.sort === 'amount_desc') arr.sort((a, b) => amount(b) - amount(a));
    else if (f.sort === 'amount_asc') arr.sort((a, b) => amount(a) - amount(b));
    else if (f.sort === 'name') arr.sort((a, b) => String(a.name).localeCompare(String(b.name), 'ar'));
    else arr.sort((a, b) => this.dateOf(b).localeCompare(this.dateOf(a)));
    return arr;
  }
}
