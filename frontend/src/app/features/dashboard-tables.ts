import { HttpClient } from '@angular/common/http';
import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { formatMoney, formatQty } from '../core/money';

type P = any; // eslint-disable-line @typescript-eslint/no-explicit-any
type Get = (url: string) => Promise<P>;
interface Cell { text: string; tone?: 'err' | 'warn' | 'ok'; pct?: number }
interface Row { cells: Cell[]; path: string; qp?: Record<string, string>; total?: boolean }
interface Table { id: string; title: string; path: string; qp?: Record<string, string>; cols: string[]; rows: Row[] }
interface Spec extends Omit<Table, 'rows'> { tabs: string[]; load: (get: Get) => Promise<Row[]> }

/** عرض بس: القيم جاية محسوبة من السيرفر */
const n = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : formatQty(v));
const m = (v: unknown) => formatMoney(v as string | number);
const d = (v: unknown) => (v ? String(v).slice(0, 10) : '—');
const c = (v: unknown, tone?: Cell['tone']): Cell => ({ text: String(v ?? '') || '—', tone });
/** شريط نسبة: عرض بس (مش حساب مالي) */
const bar = (text: string, pct: number, tone?: Cell['tone']): Cell => ({ text, tone, pct: Math.max(0, Math.min(100, Math.round(pct) || 0)) });
const share = (part: unknown, whole: unknown) => (Number(whole) > 0 ? (Number(part) * 100) / Number(whole) : 0);
const row = (path: string, qp: Record<string, string> | undefined, ...cells: Cell[]): Row => ({ cells, path, qp });

/** أيام التأخير في التحصيل: من الاعتماد لحد النهارده، طول ما المستخلص لسه ما اتحصّلش كله */
const sinceApproval = (k: P): Cell => {
  if (!k.approvedAt || k.status === 'محصّل' || k.status === 'ملغي') return c('—');
  const days = Math.max(0, Math.floor((Date.now() - Date.parse(k.approvedAt)) / 86400000));
  return c(`${n(days)} يوم`, days > 30 ? 'err' : undefined);
};
const nameOf = (list: P[], id: string) => list?.find((x: P) => x.id === id)?.name ?? '—';
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

const SPECS: Spec[] = [
  { id: 'pnl', tabs: ['fin'], title: '📆 الربح والخسارة شهر بشهر (القيود المرحّلة)', path: '/accounting/statements', cols: ['الشهر', 'الإيرادات', 'المصروفات', 'صافي الربح'],
    load: async (get) => {
      // كل رقم (والإجمالي) محسوب في السيرفر؛ هنا عرض بس
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
      const year = today.slice(0, 4);
      const ranges = Array.from({ length: Number(today.slice(5, 7)) }, (_, i) => {
        const mm = String(i + 1).padStart(2, '0');
        const last = `${year}-${mm}-${new Date(Date.UTC(Number(year), i + 1, 0)).getUTCDate()}`;
        return { label: `${MONTHS[i]} ${year}`, from: `${year}-${mm}-01`, to: last > today ? today : last };
      }).reverse();
      const all = [{ label: `إجمالي ${year}`, from: `${year}-01-01`, to: today }, ...ranges];
      const res = await Promise.all(all.map((r) => get(`/api/v1/reports/finance?from=${r.from}&to=${r.to}`)));
      return all.map((r, i) => ({ r, x: res[i].income })).filter(({ x }, i) => !i || Number(x.revenue) || Number(x.expenses))
        .map(({ r, x }) => ({ ...row('/accounting/statements', { from: r.from, to: r.to }, c(r.label), c(m(x.revenue)), c(m(x.expenses)), c(m(x.netProfit), Number(x.netProfit) < 0 ? 'err' : 'ok')), total: r.label.startsWith('إجمالي') }));
    } },
  { id: 'changes', tabs: ['cli'], title: '📝 أوامر التغيير', path: '/client-contracts', cols: ['الأمر', 'العقد', 'العنوان', 'القيمة', 'الحالة', 'التاريخ'],
    load: async (get) => {
      const list = await get('/api/v1/client-contracts');
      const full = await Promise.all(list.map((k: P) => get(`/api/v1/client-contracts/${k.id}`)));
      return full.flatMap((k: P) => (k.changeOrders ?? []).map((o: P) => ({ o, k }))).sort((a: P, b: P) => String(b.o.orderDate).localeCompare(a.o.orderDate))
        .map(({ o, k }: P) => row('/client-contracts', { open: k.id }, c(o.code), c(k.code), c(o.title), c(m(o.amount)), c(o.status), c(d(o.orderDate))));
    } },
  { id: 'guarantees', tabs: ['cli'], title: '🛡️ خطابات الضمان', path: '/client-guarantees', cols: ['الخطاب', 'النوع', 'العميل', 'القيمة', 'ينتهي', 'باقي', 'الحالة'],
    load: async (get) => {
      const [list, o] = await Promise.all([get('/api/v1/client-guarantees'), get('/api/v1/client-guarantees/options')]);
      return [...list.items].sort((a: P, b: P) => (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9)).map((g: P) => row('/client-guarantees', { open: g.id }, c(g.letterNo || g.code), c(g.type), c(nameOf(o.customers, g.customerId)), c(m(g.amount)), c(d(g.expiryDate)),
        g.daysLeft === null ? c('—') : c(g.daysLeft < 0 ? `فات ${n(-g.daysLeft)} يوم` : `${n(g.daysLeft)} يوم`, g.daysLeft < 0 ? 'err' : g.daysLeft <= 30 ? 'warn' : undefined), c(g.effectiveStatus)));
    } },
  { id: 'contracts', tabs: ['cli'], title: '📑 العقود', path: '/client-contracts', cols: ['العقد', 'العميل', 'المشروع', 'القيمة الحالية', 'ينتهي', 'الحالة'],
    load: async (get) => {
      const [list, o] = await Promise.all([get('/api/v1/client-contracts'), get('/api/v1/client-contracts/options')]);
      return list.map((k: P) => row('/client-contracts', { open: k.id }, c(`${k.code} — ${k.title}`), c(nameOf(o.customers, k.customerId)), c(nameOf(o.projects, k.projectId)), c(m(k.currentValue)), c(d(k.endDate)), c(k.status)));
    } },
  { id: 'certificates', tabs: ['cli'], title: '📐 المستخلصات', path: '/client-certificates', cols: ['المستخلص', 'التاريخ', 'العميل', 'المستحق', 'المحصّل', 'نسبة التحصيل', 'الحالة', 'من اعتماده'],
    load: async (get) => {
      const [list, o] = await Promise.all([get('/api/v1/client-certificates'), get('/api/v1/client-certificates/options')]);
      return [...list].sort((a: P, b: P) => String(b.certDate).localeCompare(a.certDate)).map((k: P) => row('/client-certificates', { open: k.id }, c(k.code), c(d(k.certDate)), c(nameOf(o.customers, k.customerId)), c(m(k.payable)), c(m(k.collected)), bar(`${n(Math.round(share(k.collected, k.payable)))}%`, share(k.collected, k.payable)), c(k.status), sinceApproval(k)));
    } },
  { id: 'clients', tabs: ['cli'], title: '🤝 حسابات العملاء', path: '/client-accounts', cols: ['العميل', 'المستخلصات', 'المحصّل', 'نسبة التحصيل', 'المتبقي', 'المحتجز'],
    load: async (get) => {
      const res = await get('/api/v1/client-accounts');
      const line = (name: string, x: P) => row('/client-accounts', x.customerId ? { customerId: x.customerId } : undefined, c(name), c(m(x.billed)), c(m(x.collected)), bar(`${n(Math.round(share(x.collected, x.billed)))}%`, share(x.collected, x.billed)), c(m(x.balance)), c(m(x.retained)));
      const rows = res.rows.map((x: P) => line(x.name, x));
      return res.totals && rows.length ? [...rows, { ...line('الإجمالي', res.totals), total: true }] : rows;
    } },
  { id: 'balances', tabs: ['sup'], title: '🚚 أرصدة الموردين وأعمارها', path: '/receivables', qp: { tab: 'payable', type: 'suppliers' }, cols: ['المورد', 'آخر حركة', 'المستحق', '0–30 يوم', '31–60', '61–90', 'أكتر من 90'],
    load: async (get) => (await get('/api/v1/reports/suppliers')).rows.filter((s: P) => Number(s.balance)).sort((a: P, b: P) => Number(b.balance) - Number(a.balance))
      .map((s: P) => row('/supplier-statement', { supplierId: s.supplierId }, c(s.name), c(d(s.lastActivity)), c(m(s.balance)), c(m(s.aging.d0_30)), c(m(s.aging.d31_60)), c(m(s.aging.d61_90)), c(m(s.aging.d90p), Number(s.aging.d90p) ? 'warn' : undefined))) },
  { id: 'invoices', tabs: ['sup'], title: '🧾 فواتير الموردين', path: '/supplier-invoices', cols: ['التاريخ', 'رقم الفاتورة', 'المورد', 'المشروع', 'الصافي'],
    load: async (get) => [...(await get('/api/v1/supplier-invoices')).rows].sort((a: P, b: P) => String(b.date).localeCompare(a.date)).map((i: P) => row('/supplier-invoices', { open: i.id }, c(d(i.date)), c(i.invoiceNo), c(i.supplierName), c(i.project), c(m(i.netInvoice)))) },
  { id: 'payments', tabs: ['sup'], title: '💳 دفعات الموردين', path: '/receivables', qp: { tab: 'log', part: 'suppliers' }, cols: ['التاريخ', 'المورد', 'الفاتورة', 'الطريقة', 'المبلغ'],
    load: async (get) => [...(await get('/api/v1/supplier-payments')).rows].sort((a: P, b: P) => String(b.date).localeCompare(a.date)).map((p: P) => row('/receivables', { tab: 'log', show: `supplier-payment:${p.id}` }, c(d(p.date)), c(p.supplierName), c(p.invoiceNo), c(p.method), c(m(p.amount)))) },
  { id: 'items', tabs: ['stock'], title: '📦 أرصدة الأصناف', path: '/warehouses', cols: ['الكود', 'الصنف', 'الوحدة', 'الرصيد', 'الحد الأدنى'],
    load: async (get) => (await get('/api/v1/warehouses')).items.map((i: P) => ({ i, low: Number(i.total) < Number(i.minQty) })).sort((a: P, b: P) => Number(b.low) - Number(a.low))
      .map(({ i, low }: P) => row('/warehouses', { q: i.code }, c(i.code), c(i.name), c(i.unit), c(n(i.total), low ? 'err' : undefined), c(n(i.minQty)))) },
  { id: 'moves', tabs: ['stock'], title: '🔄 آخر حركات المخزن', path: '/warehouses', cols: ['التاريخ', 'الحركة', 'الصنف', 'المخزن', 'الكمية'],
    load: async (get) => {
      const [w, m] = await Promise.all([get('/api/v1/warehouses'), get('/api/v1/warehouses/movements')]);
      const name = (list: P[], id: string) => list.find((x) => x.id === id)?.name ?? id;
      const types: Record<string, string> = { in: 'وارد', out: 'منصرف', transfer: 'تحويل', return: 'مرتجع', adjust: 'تسوية' };
      return [...m].sort((a: P, b: P) => String(b.date).localeCompare(a.date)).map((x: P) => row('/warehouses', { tab: 'moves', q: x.id }, c(d(x.date)), c(types[x.type] ?? x.type), c(name(w.items, x.itemId)), c(name(w.locations, x.locationId)), c(n(x.qty))));
    } },
  { id: 'equipment', tabs: ['equip'], title: '🚜 المعدات', path: '/equipment', cols: ['الكود', 'المعدة', 'المشروع', 'تكلفة اليوم', 'انتهاء الرخصة'],
    load: async (get) => (await get('/api/v1/equipment')).rows.map((e: P) => row('/equipment', { open: e.id }, c(e.code), c(e.name), c(e.project), c(m(e.dailyCost)), c(d(e.vehicleExpiry ?? e.vehicleLicenseExpiry)))) },
  { id: 'workers', tabs: ['hr'], title: '👷 العمال', path: '/workers', cols: ['الكود', 'الاسم', 'اليومية', 'انتهاء البطاقة'],
    load: async (get) => (await get('/api/v1/workers')).rows.map((w: P) => row(`/person/worker/${w.id}`, undefined, c(w.code), c(w.name), c(m(w.dailyWage)), c(d(w.idCardExpiry)))) },
  { id: 'field', tabs: ['safety'], title: '🦺 بنود السلامة والجودة', path: '/field-items', cols: ['الرقم', 'البند', 'المشروع', 'المسؤول', 'الميعاد', 'الحالة'],
    load: async (get) => (await get('/api/v1/field-items')).rows.map((f: P) => row('/field-items', { open: f.id }, c(f.number), c(f.title), c(f.project), c(f.owner), c(d(f.dueDate), f.overdue ? 'err' : undefined), c(f.statusLabel))) },
];

/** جداول التفاصيل لكل تبويب: بتتحمّل لما التبويب يتفتح بس، واللي المستخدم مالوش صلاحية عليه مابيظهرش */
@Component({
  selector: 'app-dash-tables',
  imports: [RouterLink],
  template: `
    @for (t of tables(); track t.id) {
      <section class="tb" [attr.data-table]="t.id">
        <h3>{{ t.title }} ({{ n(count(t)) }}) <a [routerLink]="t.path" [queryParams]="t.qp">فتح الشاشة</a></h3>
        @if (t.rows.length > 5) { <input class="input" type="search" placeholder="بحث في الجدول…" [attr.aria-label]="'بحث في ' + t.title" (input)="search(t.id, $any($event.target).value)"> }
        <table class="data-table dz-table">
          <thead><tr>@for (h of t.cols; track h) { <th>{{ h }}</th> }</tr></thead>
          <tbody>
            @for (r of visible(t); track $index) {
              <tr [class.total]="r.total">@for (x of r.cells; track $index) { <td [attr.data-l]="t.cols[$index]" [class]="x.tone ?? ''">@if (x.pct !== undefined) { <span class="dz-pct" [class]="x.tone ?? ''"><i><b [style.width.%]="x.pct"></b></i>{{ x.text }}</span> } @else if ($first) { <a [routerLink]="r.path" [queryParams]="r.qp ?? null">{{ x.text }}</a> } @else if (t.cols[$index] === 'الحالة' || t.cols[$index] === 'المرحلة') { <span class="dz-chip">{{ x.text }}</span> } @else { {{ x.text }} }</td> }</tr>
            } @empty { <tr><td [attr.colspan]="t.cols.length">مفيش بيانات.</td></tr> }
          </tbody>
        </table>
        @if (matches(t).length > 8) { <button type="button" class="btn btn-outline btn-sm" (click)="toggle(t.id)">{{ all()[t.id] ? 'عرض أقل' : 'عرض الكل (' + n(matches(t).length) + ')' }}</button> }
      </section>
    }`,
  styles: [`
    .tb { background: #fff; border: 1px solid #e6dfd3; border-radius: 12px; padding: 14px 16px; margin-bottom: 14px; overflow-x: auto; animation: tbIn .45s both; }
    .tb h3 { margin: 0 0 10px; font-size: 15px; }
    .tb h3 a { font-size: 13px; font-weight: 400; margin-inline-start: 8px; }
    .tb input { max-width: 260px; margin-bottom: 8px; }
    .tb table { width: 100%; }
    .tb tbody tr:hover { background: #fbf8f3; }
    .tb td.err { color: #8e2626; font-weight: 700; } .tb td.warn { color: #734500; font-weight: 700; } .tb td.ok { color: #006300; }
    @keyframes tbIn { from { opacity: 0; transform: translateY(10px); } }
    @media (max-width: 600px) {
      .tb thead { display: none; }
      .tb table, .tb tbody, .tb tr, .tb td { display: block; }
      .tb tr { border-bottom: 1px solid #e6dfd3; padding: 6px 0; }
      .tb td { border: 0; padding: 2px 0; white-space: normal; overflow-wrap: anywhere; }
      .tb td[data-l]::before { content: attr(data-l) ': '; color: #7a6f62; font-weight: 400; }
    }
    @media (prefers-reduced-motion: reduce) { * { animation: none !important; } }
  `],
})
export class DashboardTablesComponent {
  private readonly http = inject(HttpClient);
  readonly tab = input.required<string>();
  readonly stamp = input.required<string>();
  readonly tables = signal<Table[]>([]);
  readonly all = signal<Record<string, boolean>>({});
  private readonly queries = signal<Record<string, string>>({});
  readonly n = n;
  private run = 0;
  private cache = new Map<string, Promise<P>>(); private cacheStamp = '';
  private readonly reload = effect(() => { const tab = this.tab(); this.stamp(); untracked(() => void this.load(tab)); });

  private async load(tab: string) {
    const run = ++this.run;
    this.tables.set([]); this.all.set({}); this.queries.set({});
    // الطلبات بتتحفظ لحد ما اللوحة تتحدّث، فالرجوع لتبويب فتحته قبل كده فوري
    const st = this.stamp(); if (st !== this.cacheStamp) { this.cache = new Map(); this.cacheStamp = st; }
    const cache = this.cache;
    const get: Get = (url) => { if (!cache.has(url)) cache.set(url, firstValueFrom(this.http.get<P>(url)).catch((e) => { cache.delete(url); throw e; })); return cache.get(url)!; };
    const done = await Promise.all(SPECS.filter((s) => s.tabs.includes(tab)).map((s) => s.load(get).then((rows): Table => ({ id: s.id, title: s.title, path: s.path, qp: s.qp, cols: s.cols, rows })).catch(() => null)));
    if (run === this.run) this.tables.set(done.filter((t): t is Table => !!t));
  }

  search(id: string, q: string) { this.queries.update((m) => ({ ...m, [id]: q.trim().toLowerCase() })); }
  toggle(id: string) { this.all.update((m) => ({ ...m, [id]: !m[id] })); }
  count(t: Table) { return t.rows.filter((r) => !r.total).length; }
  matches(t: Table) { const q = this.queries()[t.id]; return q ? t.rows.filter((r) => r.cells.some((x) => x.text.toLowerCase().includes(q))) : t.rows; }
  visible(t: Table) { const m = this.matches(t); if (this.all()[t.id] || m.length <= 8) return m;
    const last = m[m.length - 1];
    return last.total ? [...m.slice(0, 8), last] : m.slice(0, 8); }
}
