import { HttpClient } from '@angular/common/http';
import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { DocLink, docLink } from '../core/doc-links';
import { fmtDate } from '../core/legacy-format';
import { formatMoney } from '../core/money';
import { payExtra } from '../core/pay-check';
import { errorMessage, SessionService } from '../core/session.service';
import type { ToolsSpec } from './client-tools';

interface Row { part: string; kindLabel: string; direction: 'in' | 'out'; sourceType: string; sourceId: string; sourceParentId: string | null; code: string; date: string; partyType: string; partyId: string; partyName: string; method: string; treasuryName: string; ref: string; amount: string; fee: string; state: 'bounced' | 'pending' | '' }
interface Data { rows: Row[]; count: number; page: number; pages: number; totals: { in: string; out: string; net: string; pendingIn: string; pendingOut: string; fees: string }; parts: { id: string; label: string }[] }
const METHODS = ['نقدي', 'تحويل بنكي', 'شيك', 'دفعة مقدمة'];
/** صفحة المستند الأصلي: الرابط بيظهر للي يقدر يفتحها بس */
const DOC_PAGE: Record<string, readonly string[]> = { 'client-collection': ['clients.collections'], 'revenue-invoice': ['gl.reports'], 'supplier-payment': ['ledger.payments'], 'subcontractor-payment': ['subcontractors.home'], 'worker-payment': ['workerDues'],
  'expense-item': ['expenses'], 'expense-payment': ['expenses'], 'asset-payment': ['gl.assets'], 'asset-acquisition': ['gl.assets'], voucher: ['gl.journals'] };

/** سجل المدفوعات والمقبوضات: كل فلوس دخلت أو خرجت من مستندات الأقسام. قراءة بس، والأرقام والصلاحيات من السيرفر */
@Component({
  selector: 'app-payments-log',
  imports: [FormsModule, RouterLink],
  template: `
    <div class="filters-bar" id="plFilters">
      <input class="input" type="search" id="plQ" placeholder="بحث: الطرف أو رقم المستند أو الشيك..." style="min-width:220px;" [(ngModel)]="f.q" (ngModelChange)="search()">
      <select class="input" id="plDir" aria-label="الاتجاه" [(ngModel)]="f.direction" (ngModelChange)="load()"><option value="">مدفوعات ومقبوضات</option><option value="out">مدفوعات بس</option><option value="in">مقبوضات بس</option></select>
      @if ((data()?.parts?.length ?? 0) > 1) { <select class="input" id="plPart" aria-label="النوع" [(ngModel)]="f.part" (ngModelChange)="load()"><option value="">كل الأنواع</option>@for (p of data()!.parts; track p.id) { <option [value]="p.id">{{ p.label }}</option> }</select> }
      <select class="input" id="plMethod" aria-label="طريقة الدفع" [(ngModel)]="f.method" (ngModelChange)="load()"><option value="">كل طرق الدفع</option>@for (m of methods; track m) { <option [value]="m">{{ m }}</option> }</select>
      <label>من <input class="input" type="date" id="plFrom" [(ngModel)]="f.from" (ngModelChange)="load()"></label>
      <label>إلى <input class="input" type="date" id="plTo" [(ngModel)]="f.to" (ngModelChange)="load()"></label>
    </div>
    @if (error()) { <div class="alert alert-error" role="alert" id="plError">{{ error() }}</div> }
    @if (data(); as d) {
      <div class="stats-row pl-cards" id="plCards">
        <div class="stat-card"><div class="num" data-cu="1" id="plIn">{{ money(d.totals.in) }}</div><div class="lbl">مقبوضات (دخلت لنا)</div>@if (some(d.totals.pendingIn)) { <div class="stat-note" id="plPendIn">منها {{ money(d.totals.pendingIn) }} شيكات لسه ما اتحصّلتش</div> }</div>
        <div class="stat-card debt"><div class="num" data-cu="1" id="plOut">{{ money(d.totals.out) }}</div><div class="lbl">مدفوعات (خرجت مننا)</div>@if (some(d.totals.pendingOut)) { <div class="stat-note" id="plPendOut">منها {{ money(d.totals.pendingOut) }} شيكات لسه ما اتصرفتش</div> }@if (some(d.totals.fees)) { <div class="stat-note" id="plFees">غير {{ money(d.totals.fees) }} عمولات بنكية</div> }</div>
        <div class="stat-card stat-key"><div class="num" data-cu="1" id="plNet">{{ money(d.totals.net) }}</div><div class="lbl">الصافي</div></div>
        <div class="stat-card"><div class="num" data-cu="1" id="plCount">{{ d.count.toLocaleString('en-US') }}</div><div class="lbl">عدد الحركات</div></div>
      </div>
      <div class="table-wrap"><table class="data-table" id="plTable">
        <thead><tr><th>المستند</th><th>التاريخ</th><th>النوع</th><th>الطرف</th><th>طريقة الدفع</th><th>الخزنة / البنك</th><th>المرجع / البيان</th><th>مقبوض</th><th>مدفوع</th><th>الحالة</th></tr></thead>
        <tbody>
          @for (r of d.rows; track r.sourceType + r.sourceId) {
            <tr [attr.data-src]="r.sourceType" [class.pl-bounced]="r.state === 'bounced'">
              <td class="pl-code">@if (link(r); as l) { <a [routerLink]="l.path" [queryParams]="l.queryParams ?? null">{{ r.code || 'فتح' }}</a> } @else { {{ r.code || '—' }} }</td>
              <td>{{ fmtDate(r.date) || '—' }}</td><td>{{ r.kindLabel }}</td><td>{{ r.partyName || '—' }}</td><td>{{ r.method || '—' }}</td><td>{{ r.treasuryName || '—' }}</td><td>{{ r.ref || '—' }}</td>
              <td>{{ r.direction === 'in' ? money(r.amount) : '' }}</td><td>{{ r.direction === 'out' ? money(r.amount) : '' }}@if (payExtra({ bankFee: r.fee }); as t) { <small class="pl-fee">{{ t }}</small> }</td>
              <td>@if (r.state === 'bounced') { <span class="badge badge-err" title="مش محسوب في الإجمالي">شيك مرتد</span> } @else if (r.state === 'pending') { <span class="badge badge-warn">{{ pendingText(r) }}</span> } @else { <span class="badge badge-ok">تم</span> }</td>
            </tr>
          } @empty { <tr><td colspan="10" style="text-align:center;padding:24px;">مفيش مدفوعات ولا مقبوضات بالفلاتر دي.</td></tr> }
        </tbody>
      </table></div>
      @if (d.pages > 1) {
        <div class="pl-pager" id="plPager">
          <button type="button" class="btn btn-outline btn-sm" id="plPrev" [disabled]="d.page <= 1" (click)="load(d.page - 1)">السابق</button>
          <span>صفحة {{ d.page }} من {{ d.pages }}</span>
          <button type="button" class="btn btn-outline btn-sm" id="plNext" [disabled]="d.page >= d.pages" (click)="load(d.page + 1)">التالي</button>
        </div>
      }
    }`,
  styles: `
    .pl-cards { margin-bottom: 12px; }
    .stat-note { font-size: 11.5px; }
    .pl-code { white-space: nowrap; }
    .pl-fee { display: block; font-size: 11.5px; }
    .pl-bounced { opacity: .7; }
    .pl-pager { display: flex; gap: 12px; align-items: center; justify-content: center; margin-top: 12px; }
  `,
})
export class PaymentsLogComponent {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  /** طريقة الدفع من الرابط (التحويلات البنكية القديمة بتفتح السجل عليها) */
  readonly startMethod = input('');
  readonly methods = METHODS;
  readonly fmtDate = fmtDate; readonly money = formatMoney; readonly payExtra = payExtra;
  readonly data = signal<Data | null>(null);
  readonly error = signal('');
  f = { q: '', direction: '', part: '', method: '', from: '', to: '' };

  constructor() {
    effect(() => { const m = this.startMethod(); untracked(() => { this.f.method = METHODS.includes(m) ? m : ''; void this.load(); }); });
  }

  some(v: string): boolean { return !/^0*(\.0*)?$/.test(v); }
  pendingText(r: Row): string { return r.direction === 'in' ? 'لسه ما اتحصّلش' : 'لسه ما اتصرفش'; }
  link(r: Row): DocLink | null {
    if (!DOC_PAGE[r.sourceType]?.some((p) => this.session.can(p))) return null;
    return docLink({ ...r, lines: [{ partyType: r.partyType, partyId: r.partyId }] });
  }

  private timer?: ReturnType<typeof setTimeout>;
  search(): void { clearTimeout(this.timer); this.timer = setTimeout(() => void this.load(), 250); }
  private get(page: number): Promise<Data> {
    const params = Object.fromEntries(Object.entries({ ...this.f, page: String(page) }).filter(([, v]) => v));
    return firstValueFrom(this.http.get<Data>('/api/v1/gl/payments-log', { params }));
  }
  private seq = 0;
  async load(page = 1): Promise<void> {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    try {
      const d = await this.get(page);
      if (my !== this.seq) return;
      this.data.set(d); this.error.set('');
    } catch (err) { if (my !== this.seq) return; this.data.set(null); this.error.set(errorMessage(err, 'تعذّر تحميل السجل')); }
  }

  private spec(rows: Row[]): ToolsSpec {
    return { title: 'سجل المدفوعات والمقبوضات', file: 'سجل-المدفوعات-والمقبوضات.xlsx', numCols: [7, 8, 9], head: ['المستند', 'التاريخ', 'النوع', 'الطرف', 'طريقة الدفع', 'الخزنة / البنك', 'المرجع / البيان', 'مقبوض', 'مدفوع', 'عمولة بنكية', 'الحالة'],
      rows: rows.map((r) => [r.code, r.date, r.kindLabel, r.partyName, r.method, r.treasuryName, r.ref, r.direction === 'in' ? r.amount : '', r.direction === 'out' ? r.amount : '', this.some(r.fee) ? r.fee : '', r.state === 'bounced' ? 'شيك مرتد' : r.state === 'pending' ? this.pendingText(r) : 'تم']) };
  }
  toolsSpec(): ToolsSpec { return this.spec(this.data()?.rows ?? []); }
  /** التصدير بكل الصفحات بنفس الفلاتر، مش الصفحة المعروضة بس */
  readonly allRows = async (): Promise<ToolsSpec> => {
    const rows: Row[] = [];
    for (let page = 1, pages = 1; page <= pages; page++) { const d = await this.get(page); rows.push(...d.rows); pages = d.pages; }
    return this.spec(rows);
  };
}
