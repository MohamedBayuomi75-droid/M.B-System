import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { fmtDate } from '../core/legacy-format';
import { errorMessage, SessionService } from '../core/session.service';
import { PageToolsComponent, ToolsSpec } from './client-tools';
import { money } from './supplier-extras.shared';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;

interface Option { id: string; name: string }
/** كشف مجهّز للعرض: الأرقام نصوص جاية من السيرفر زي ما هي (مفيش أي حساب هنا) */
interface View { title: string; head: string[]; rows: string[][]; numCols: number[]; opening?: string; closing?: string; foot?: string }
interface KindDef {
  id: string; label: string; icon: string; perm: string;
  options: (http: HttpClient) => Promise<Option[]>;
  /** كشف بصفوف في الصفحة دي، أو رابط للصفحة الكاملة للأطراف اللي كشفها مركّب */
  fetch?: (http: HttpClient, id: string, from: string, to: string) => Promise<View>;
  link?: (id: string) => { path: string; fragment?: string; label: string };
}

const rowsOf = (r: R): R[] => (Array.isArray(r) ? r : r?.rows ?? []);
const list = (url: string, name = 'name') => async (http: HttpClient): Promise<Option[]> => rowsOf(await firstValueFrom(http.get<R>(url))).map((x: R) => ({ id: String(x.id), name: String(x[name] ?? x.code ?? x.id) }));
const range = (from: string, to: string) => { let p = new HttpParams(); if (from) p = p.set('from', from); if (to) p = p.set('to', to); return p; };

/**
 * كشوف الحسابات الموحّدة (المحاسبة والحسابات): صفحة واحدة لكشف الحساب بدل الكشوف المتفرقة.
 * مفيش endpoint جديد ولا حساب جديد: كل نوع بينده الـ endpoint الأصلي بتاعه (والسيرفر هو اللي بيفرض الصلاحية)،
 * والأطراف اللي كشفها مركّب (المشرف وعماله، العامل/السائق/الموظف، المعدة) بتفتح كشفها الكامل.
 */
const KINDS: KindDef[] = [
  { id: 'supplier', label: 'مورد', icon: '🚚', perm: 'ledger.suppliers', options: async (h) => (await firstValueFrom(h.get<{ suppliers: Option[] }>('/api/v1/supplier-invoices/options'))).suppliers,
    fetch: async (h, id, f, t) => { const s = await firstValueFrom(h.get<R>(`/api/v1/supplier-payments/statement/${encodeURIComponent(id)}`, { params: range(f, t) }));
      return { title: `كشف حساب مورد — ${s.supplier?.name ?? ''}`, head: ['التاريخ', 'النوع', 'المرجع', 'البيان', 'مدين', 'دائن', 'الرصيد'], numCols: [4, 5, 6], opening: s.opening, closing: s.closing,
        foot: s.differs ? `⚠️ مختلف عن الطريقة الحالية (${money(s.legacyBalance)}) — الفرق ${money(s.difference)}` : undefined,
        rows: (s.lines ?? []).map((l: R) => [fmtDate(l.date), l.type, l.ref, l.description, l.debit, l.credit, l.balance]) }; } },
  { id: 'client', label: 'عميل', icon: '🏢', perm: 'clients.accounts', options: async (h) => (await firstValueFrom(h.get<R>('/api/v1/client-accounts'))).rows.map((r: R) => ({ id: r.customerId, name: r.name })),
    fetch: async (h, id, f, t) => { const s = await firstValueFrom(h.get<R>(`/api/v1/client-accounts/${encodeURIComponent(id)}/statement`, { params: range(f, t) }));
      return { title: 'كشف حساب عميل', head: ['التاريخ', 'النوع', 'المرجع', 'مدين', 'دائن', 'الرصيد'], numCols: [3, 4, 5], opening: s.opening, closing: s.closing, foot: `المحتجز (منفصل): ${money(s.retained)}`,
        rows: (s.rows ?? []).map((r: R) => [fmtDate(r.date), r.type, r.ref, r.debit, r.credit, r.balance]) }; } },
  { id: 'subcontractor', label: 'مقاول باطن', icon: '🏗️', perm: 'subcontractors.home', options: list('/api/v1/subcontractors/parties'),
    fetch: async (h, id) => { const s = await firstValueFrom(h.get<R>(`/api/v1/subcontractors/parties/${encodeURIComponent(id)}/statement`));
      return { title: `كشف حساب مقاول — ${s.party?.name ?? ''}`, head: ['التاريخ', 'الحركة', 'الرقم', 'المبلغ', 'محتجز المستخلص', 'المستحق الباقي', 'المحتجز الباقي'], numCols: [3, 4, 5, 6],
        rows: (s.rows ?? []).map((r: R) => [fmtDate(r.date), r.type, r.code, r.amount, r.type === 'مستخلص' ? r.retention : '', r.due, r.retentionDue]) }; } },
  { id: 'gl', label: 'حساب في الأستاذ العام', icon: '📚', perm: 'gl.reports',
    options: async (h) => rowsOf(await firstValueFrom(h.get<R>('/api/v1/gl/accounts'))).map((a: R) => ({ id: a.id, name: `${a.code} — ${a.name}` })),
    fetch: async (h, id, f, t) => { const s = await firstValueFrom(h.get<R>(`/api/v1/gl/reports/statement/${encodeURIComponent(id)}`, { params: range(f, t) }));
      return { title: `كشف حساب ${s.account?.code ?? ''} — ${s.account?.name ?? ''}`, head: ['التاريخ', 'القيد', 'البيان', 'الحساب', 'مركز التكلفة', 'مدين', 'دائن', 'الرصيد'], numCols: [5, 6, 7], opening: s.opening, closing: s.closing,
        foot: 'من القيود المرحّلة بس', rows: (s.rows ?? []).map((r: R) => [fmtDate(r.date), r.number, r.description, r.accountCode, r.costCenter, r.debit, r.credit, r.balance]) }; } },
  { id: 'supervisor', label: 'مشرف (وعماله ومعداته)', icon: '👷', perm: 'workerDues', options: list('/api/v1/supervisors'), link: (id) => ({ path: `/supervisor-statement/${id}`, label: 'فتح كشف المشرف الكامل' }) },
  { id: 'worker', label: 'عامل', icon: '🧑‍🔧', perm: 'workers', options: list('/api/v1/workers'), link: (id) => ({ path: `/person/worker/${id}`, fragment: 'personFin', label: 'فتح الحساب المالي للعامل' }) },
  { id: 'driver', label: 'سائق', icon: '🧑‍🚒', perm: 'drivers', options: list('/api/v1/drivers'), link: (id) => ({ path: `/person/driver/${id}`, fragment: 'personFin', label: 'فتح الحساب المالي للسائق' }) },
  { id: 'employee', label: 'موظف', icon: '👔', perm: 'employees', options: list('/api/v1/employees'), link: (id) => ({ path: `/person/employee/${id}`, fragment: 'personFin', label: 'فتح الحساب المالي للموظف' }) },
  { id: 'equipment', label: 'معدة / مركبة', icon: '🚜', perm: 'equipment', options: list('/api/v1/equipment'), link: (id) => ({ path: '/equipment', label: 'فتح المعدة' }) },
];

@Component({
  selector: 'app-account-statements',
  imports: [FormsModule, RouterLink, PageToolsComponent],
  template: `
    <div class="page" id="asPage">
      <div class="page-header" id="asHeader" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
        <div><a class="page-back" id="asBack" routerLink="/section/reports" style="font-size:12.5px;color:var(--ink-soft);text-decoration:none;">→ التقارير</a>
          <h2 class="page-title" style="margin:0;">📄 كشوف الحسابات</h2><p class="page-sub" style="margin:4px 0 0;">كشف حساب أي طرف في مكان واحد: مورد · عميل · مقاول باطن · مشرف · عامل · سائق · موظف · معدة · حساب في الأستاذ</p></div>
        <div class="btn-row page-header-actions" id="asHeaderActions">@if (view()) { <app-page-tools [spec]="toolsSpec()" /> <button type="button" class="btn btn-outline btn-sm" id="asPrint" (click)="print()">🖨️ طباعة / حفظ PDF</button> }</div>
      </div>
      @if (error()) { <div class="alert alert-danger" id="asError">{{ error() }}</div> }
      <div class="filters-bar" id="asFilters">
        <select class="input" id="asKind" [(ngModel)]="kindId" (ngModelChange)="pickKind()">
          @for (k of kinds(); track k.id) { <option [value]="k.id">{{ k.icon }} {{ k.label }}</option> }
        </select>
        <select class="input" id="asParty" style="min-width:260px;" [(ngModel)]="partyId" (ngModelChange)="show()">
          <option value="">— اختر —</option>
          @for (o of options(); track o.id) { <option [value]="o.id">{{ o.name }}</option> }
        </select>
        @if (kind()?.fetch) {
          <label style="font-size:13px;">من <input type="date" class="input" id="asFrom" [(ngModel)]="from"></label>
          <label style="font-size:13px;">إلى <input type="date" class="input" id="asTo" [(ngModel)]="to"></label>
          <button type="button" class="btn btn-primary btn-sm" id="asShow" (click)="show()">عرض الكشف</button>
        }
      </div>
      @if (!kinds().length) { <p>مفيش أنواع كشوف متاحة لصلاحياتك.</p> }
      @if (kind(); as k) {
        @if (k.link && partyId) {
          <p style="margin-top:12px;"><a class="btn btn-primary" id="asOpenFull" [routerLink]="k.link(partyId).path" [fragment]="k.link(partyId).fragment">{{ k.link(partyId).label }}</a>
          <span class="page-sub" style="margin-inline-start:10px;">كشفه مركّب (فترات وأقسام) فبيتفتح في صفحته الكاملة.</span></p>
        }
      }
      @if (view(); as v) {
        <div class="section-title" style="margin-top:14px;" id="asTitle">{{ v.title }}</div>
        <div class="table-wrap"><table class="data-table" id="asTable">
          <thead><tr>@for (h of v.head; track h) { <th>{{ h }}</th> }</tr></thead>
          <tbody>
            @if (v.opening !== undefined) { <tr style="font-weight:700;"><td [attr.colspan]="v.head.length - 1">الرصيد الافتتاحي</td><td id="asOpening">{{ money(v.opening) }}</td></tr> }
            @for (r of v.rows; track $index) {
              <tr>@for (c of r; track $index; let i = $index) { <td [style.text-align]="v.numCols.includes(i) ? 'left' : null">{{ v.numCols.includes(i) ? (c === '' ? '' : money(c)) : c }}</td> }</tr>
            } @empty { <tr><td [attr.colspan]="v.head.length" style="text-align:center;color:var(--ink-soft);padding:24px;">لا حركات في الفترة</td></tr> }
            @if (v.closing !== undefined) { <tr style="font-weight:700;"><td [attr.colspan]="v.head.length - 1">الرصيد الختامي</td><td id="asClosing">{{ money(v.closing) }}</td></tr> }
          </tbody>
        </table></div>
        @if (v.foot) { <p class="page-sub" id="asFoot" style="margin-top:8px;">{{ v.foot }}</p> }
      }
    </div>`,
})
export class AccountStatementsPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly session = inject(SessionService);
  readonly kinds = computed(() => KINDS.filter((k) => this.session.can(k.perm, 'view')));
  readonly options = signal<Option[]>([]);
  readonly view = signal<View | null>(null);
  readonly error = signal('');
  kindId = ''; partyId = ''; from = ''; to = '';
  money = money;
  readonly kind = () => KINDS.find((k) => k.id === this.kindId) ?? null;

  async ngOnInit() {
    const q = this.route.snapshot.queryParamMap;
    this.from = q.get('from') ?? ''; this.to = q.get('to') ?? '';
    const want = q.get('kind') ?? '';
    this.kindId = this.kinds().find((k) => k.id === want)?.id ?? this.kinds()[0]?.id ?? '';
    await this.pickKind(q.get('id') ?? '');
  }
  private kindSeq = 0;
  async pickKind(party = '') {
    const my = ++this.kindSeq; this.seq++; // رد متأخر من نوع أو طرف سابق مايكتبش فوق الأحدث
    this.error.set(''); this.view.set(null); this.partyId = ''; this.options.set([]);
    const k = this.kind(); if (!k) return;
    try { const o = await k.options(this.http); if (my !== this.kindSeq) return; this.options.set(o); } catch (e) { if (my === this.kindSeq) this.error.set(errorMessage(e, 'تعذر تحميل القايمة')); return; }
    if (party && this.options().some((o) => o.id === party)) { this.partyId = party; await this.show(); }
  }
  private seq = 0;
  async show() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set(''); this.view.set(null);
    const k = this.kind(); if (!k?.fetch || !this.partyId) return;
    if (this.from && this.to && this.from > this.to) { this.error.set('تاريخ البداية بعد النهاية'); return; }
    try { const d = await k.fetch(this.http, this.partyId, this.from, this.to); if (my === this.seq) this.view.set(d); } catch (e) { if (my === this.seq) this.error.set(errorMessage(e, 'تعذر تحميل الكشف')); }
  }
  print() { window.print(); }
  toolsSpec = (): ToolsSpec => {
    const v = this.view();
    return { title: v?.title ?? 'كشف حساب', file: 'كشف-حساب.xlsx', head: v?.head ?? [], numCols: v?.numCols ?? [], rows: v?.rows ?? [] };
  };
}
