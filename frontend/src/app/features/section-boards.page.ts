import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import { NavService } from '../core/nav.service';
import { SessionService } from '../core/session.service';
import { AccountsHomeComponent } from './accounts-home.component';
import { TasksHubComponent } from './tasks-hub.component';
import { ACCOUNTS_REPORT_LINKS } from './accounts-reports.page';
import { ALL_REPORTS } from './all-reports.page';

/** شكل كل لوحة: الأيقونة ووحدة العدد */
const LOOK: Record<string, [string, string]> = {
  'clients.customers': ['👥', 'عميل'], projects: ['🏗️', 'مشروع'], 'clients.workSurveys': ['📐', 'حصر'], 'clients.boqs': ['📋', 'مقايسة'],
  'clients.contracts': ['📑', 'عقد'], 'clients.invoices': ['🧾', 'مستخلص'], 'clients.guarantees': ['🛡️', 'ضمان'], 'clients.comparison': ['⚖️', ''], 'clients.crm': ['🤝', 'فرصة'],
  'subcontractors.home': ['👷', 'مقاول'], 'subcontractors.certificates': ['📐', ''], 'ledger.suppliers': ['🚚', 'مورد'], 'ledger.invoices': ['🧾', 'فاتورة'], 'ledger.quarterly': ['📄', ''], 'ledger.returns': ['↩️', 'مرتجع'], 'ledger.payments': ['💵', 'دفعة'],
  'warehouses.home': ['🏬', ''], 'warehouses.reports': ['📊', ''], equipment: ['🚜', 'معدة'], transfers: ['🔁', ''], workerDues: ['💰', ''], expenses: ['💸', 'مصروف'], costs: ['🧮', 'تكلفة'],
  'clients.collections': ['📥', 'تحصيل'], 'clients.accounts': ['📒', ''],
  'gl.accounts': ['📚', ''], 'gl.costCenters': ['🎯', ''], 'gl.periods': ['🗓️', ''], 'gl.journals': ['✍️', ''], 'gl.treasury': ['🏦', ''], 'hub.banks': ['🏦', ''], 'hub.assets': ['🛡️', ''], 'gl.reports': ['📈', ''], 'gl.posting': ['🔄', ''], 'gl.opening': ['🏁', ''], 'gl.statements': ['📑', ''], 'gl.reconciliation': ['⚖️', ''], 'gl.activation': ['🔑', ''], 'reports.statements': ['📄', ''], 'costs.all': ['📊', ''], 'hub.revenue': ['📥', ''], 'hub.payments': ['💳', ''], 'hub.ledger': ['📚', ''],
  'reports.all': ['🗂️', ''], reports: ['👥', ''], 'clients.reports': ['🏗️', ''], 'ledger.reports': ['🚚', ''], 'accounts.reports': ['💰', ''],
  archive: ['👥', ''], 'ledger.archive': ['🚚', ''], 'clients.archive': ['🏗️', ''], 'warehouses.archive': ['🏬', ''], 'accounts.archive': ['🧮', ''],
  backup: ['⚙️', ''], users: ['🔑', ''], 'ledger.categories': ['💡', ''],
};

interface Card { key: string; label: string; path: string; id: string | null; icon: string; unit: string; count?: number; query?: Record<string, string> }
interface Loc { id: string; name: string; inactive?: boolean }
interface Move { date?: string;  locationId?: string; toLocationId?: string }
type Num = Record<string, number>;

/** لوحات القسم (زي برنامج الديسكتوب): كارت لكل صفحة في القسم المستخدم يقدر يشوفها، وعليه عدد سجلاتها لو ليها عدد */
@Component({
  selector: 'app-section-boards',
  imports: [RouterLink, TasksHubComponent, AccountsHomeComponent],
  template: `
    <div class="page hr-home" [attr.id]="section()?.id === 'accounts' ? null : 'sectionBoards'">
      @if (section(); as s) {
        <div class="fc-head"><div><h2 class="page-title" style="margin:0;">{{ s.label }}</h2>@if (s.id !== 'tasks' && s.id !== 'accounts') { <p class="page-sub" style="margin:4px 0 0;">اضغط أي لوحة للدخول</p> }</div>@if (s.id === 'warehouses' && canAddWarehouse) { <a class="btn btn-primary btn-sm" id="btnBoardAddLoc" routerLink="/warehouses" [queryParams]="{ tab: 'locations', new: '1' }">+ مخزن جديد</a> }</div>
        @if (s.id === 'accounts') { <app-accounts-home /> } @else if (s.id !== 'tasks') { <div class="hrh-grid">
          @for (c of cards(); track c.key + c.path) {
            <a class="hrh-card" style="text-decoration:none;color:inherit;" [routerLink]="c.path" [queryParams]="c.query ?? null" [attr.id]="c.id" [attr.data-board]="c.key">
              <div class="hrh-top"><span class="hrh-ico">{{ c.icon }}</span><div><div class="hrh-lbl">{{ c.label }}</div><div class="hrh-sub">{{ c.unit }}</div></div>@if (c.count !== undefined) { <b class="hrh-num">{{ c.count }}</b> }</div>
              <div class="hrh-go">اضغط للدخول ←</div>
            </a>
          }
        </div> } @else { <app-tasks-hub /> }
      }
    </div>`,
})
export class SectionBoardsPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly nav = inject(NavService);
  private readonly route = inject(ActivatedRoute);
  private readonly session = inject(SessionService);
  private readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id'))));
  private readonly counts = signal<Num>({});
  /** أرقام بتيجي من واجهات الصفحات نفسها (تقارير، أرشيف، سلة) — بصلاحيات السيرفر */
  private readonly extra = signal<Num>({});
  private readonly locations = signal<Loc[]>([]);
  private readonly moves = signal<Move[]>([]);
  /** عدد الأصناف اللي ليها رصيد أو حركة في كل مخزن */
  private readonly stockCount = signal(new Map<string, number>());
  readonly canAddWarehouse = this.session.can('warehouses.home', 'add');
  readonly section = computed(() => this.nav.sections().find((s) => s.id === this.id()));
  readonly cards = computed(() => {
    const s = this.section(); if (!s) return [];
    const counts = this.counts();
    const extra = this.extra();
    const cards: Card[] = this.nav.pagesOf(s).map((p) => {
      const [icon, unit] = LOOK[p.key] ?? ['📄', ''];
      const count = counts[p.key] ?? extra[p.key];
      return { key: p.key || p.path!, label: p.label, path: p.path!, id: this.nav.pageId(p), icon, unit: unit || (count === undefined ? '' : s.id === 'reports' ? 'تقرير' : s.id === 'archive' ? 'ملف' : ''), count };
    });
    if (s.id === 'tasks' && cards[0]) cards[0] = { ...cards[0], label: 'الكل', icon: '📋', unit: 'مهمة', count: extra['tasks'] };
    if (s.id === 'warehouses') {
      const home = cards.findIndex((c) => c.key === 'warehouses.home');
      if (home >= 0) {
        const base = cards[home], moves = this.moves(), loaded = this.locations().length > 0;
        const lastAt = (id: string) => moves.filter((m) => m.locationId === id || m.toLocationId === id).reduce((d, m) => (String(m.date ?? '') > d ? String(m.date) : d), '');
        cards.splice(home, 1,
          { ...base, label: 'يوميات المخازن', icon: '📒', unit: 'حركة', count: loaded ? moves.length : undefined, query: { tab: 'moves' } },
          ...this.locations().filter((l) => !l.inactive).map((l) => ({ ...base, key: `loc-${l.id}`, id: null, label: l.name, icon: '🏬', unit: lastAt(l.id) ? `صنف · آخر حركة ${lastAt(l.id)}` : 'صنف', count: this.stockCount().get(l.id) ?? 0, query: { loc: l.id } })),
          { ...base, key: 'warehouses.supply', id: null, label: 'التوريدات', icon: '🚚', unit: 'توريد للعملاء', count: undefined, path: '/warehouses/supply', query: undefined },
          { ...base, key: 'warehouses.items', id: null, label: 'الأصناف', icon: '📦', unit: 'إضافة وتعديل', count: undefined, query: { tab: 'items' } });
      }
    }
    // سلة المهملات: مجلدات أشخاص أرشيف الموارد البشرية (استرجاع)
    if (s.id === 'archive' && extra['hrTrash'] !== undefined) cards.push({ key: 'hrTrash', label: 'سلة المهملات', path: '/hr-archive', id: null, icon: '🗑️', unit: 'عنصر', count: extra['hrTrash'], query: { view: 'trash' } });
    return cards;
  });

  async ngOnInit() {
    // الأعداد إضافة للعرض بس: لو المستخدم مالوش أي عدد (403) أو الطلب فشل، اللوحات بتظهر من غير أرقام
    this.route.paramMap.subscribe((p) => void this.loadExtra(p.get('id') ?? ''));
    const r = await this.soft<{ counts: Num }>('/api/v1/section-boards');
    this.counts.set(r?.counts ?? {});
  }

  /** أي طلب يفشل (403 مثلاً) = اللوحة من غير رقم */
  private async soft<T>(url: string): Promise<T | null> {
    try { return await firstValueFrom(this.http.get<T>(url)); } catch { return null; }
  }
  private add(n: Num) { this.extra.update((x) => ({ ...x, ...n })); }
  private async loadExtra(section: string) {
    const can = (key: string) => this.session.can(key, 'view');
    if (section === 'reports') {
      const admin = this.session.me()?.role === 'admin';
      this.add({ 'reports.all': ALL_REPORTS.flatMap((x) => x.reps).filter((x) => (x.admin ? admin : !x.page || this.session.can(x.page))).length, 'accounts.reports': ACCOUNTS_REPORT_LINKS.length });
      const hr = can('reports') ? await this.soft<{ tabs?: unknown[] }>(`/api/v1/hr-reports?tab=expenses&year=${new Date().getFullYear()}&month=0`) : null;
      if (hr?.tabs) this.add({ reports: hr.tabs.length });
    } else if (section === 'archive') {
      if (can('archive')) void this.soft<{ kinds: { people: number }[]; trash: number }>('/api/v1/hr-archive').then((r) => r && this.add({ archive: r.kinds.reduce((n, k) => n + k.people, 0), hrTrash: r.trash }));
      if (can('ledger.archive')) void this.soft<{ suppliers: { counts: { total: number } }[] }>('/api/v1/supplier-archive').then((r) => r && this.add({ 'ledger.archive': r.suppliers.filter((x) => x.counts.total > 0).length }));
      if (can('clients.archive')) void this.soft<{ total: number }>('/api/v1/client-archive').then((r) => r && this.add({ 'clients.archive': r.total }));
      for (const hub of ['warehouses', 'accounts']) if (can(`${hub}.archive`)) void this.soft<{ boards: { folders: number }[] }>(`/api/v1/archive-hub/${hub}`).then((r) => r && this.add({ [`${hub}.archive`]: r.boards.reduce((n, b) => n + b.folders, 0) }));
    } else if (section === 'warehouses' && can('warehouses.home')) {
      const [o, m] = await Promise.all([this.soft<{ locations: Loc[]; items: { balances: { locationId: string }[] }[] }>('/api/v1/warehouses'), this.soft<Move[]>('/api/v1/warehouses/movements')]);
      if (o && m) {
        const n = new Map<string, number>();
        for (const i of o.items) for (const b of i.balances) n.set(b.locationId, (n.get(b.locationId) ?? 0) + 1);
        this.stockCount.set(n); this.moves.set(m); this.locations.set(o.locations);
      }
    } else if (section === 'tasks') {
      const d = await this.soft<{ daily: unknown[]; assigned: unknown[] }>('/api/v1/my-tasks');
      if (d) this.add({ tasks: d.daily.length + d.assigned.length });
    }
  }
}
