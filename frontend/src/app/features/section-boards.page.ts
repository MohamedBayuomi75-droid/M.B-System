import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom, map } from 'rxjs';
import { NavService } from '../core/nav.service';
import { SessionService } from '../core/session.service';
import { AccountsHomeComponent } from './accounts-home.component';
import { BOARD_LOOK, SECTION_LOOK } from './board-look';
import { Board, BoardsComponent } from './boards.component';
import { TasksHubComponent } from './tasks-hub.component';
import { ACCOUNTS_REPORT_LINKS } from './accounts-reports.page';
import { ALL_REPORTS } from './all-reports.page';

/** 2027-01-05 ← 5/1/2027 */
const dmy = (d: string) => d.slice(0, 10).split('-').reverse().map(Number).join('/');
interface Loc { id: string; name: string; inactive?: boolean }
interface Move { date?: string;  locationId?: string; toLocationId?: string }
type Num = Record<string, number>;

/** لوحات القسم (زي برنامج الديسكتوب): كارت لكل صفحة في القسم المستخدم يقدر يشوفها، وعليه عدد سجلاتها لو ليها عدد */
@Component({
  selector: 'app-section-boards',
  imports: [RouterLink, BoardsComponent, TasksHubComponent, AccountsHomeComponent],
  template: `
    <div class="page hr-home">
      @if (section(); as s) {
        @if (s.id === 'accounts') { <app-accounts-home [counts]="counts()" /> }
        @else {
          <app-boards [icon]="look()[0]" [heading]="s.label" [sub]="look()[1]" [boards]="s.id === 'tasks' ? null : cards()">
            @if (s.id === 'warehouses' && canAddWarehouse) { <a boardAction class="btn btn-primary btn-sm" id="btnBoardAddLoc" routerLink="/warehouses" [queryParams]="{ tab: 'locations', new: '1' }">+ مخزن جديد</a> }
            @if (s.id === 'tasks') { <app-tasks-hub /> }
          </app-boards>
        }
      }
    </div>`,
})
export class SectionBoardsPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly nav = inject(NavService);
  private readonly route = inject(ActivatedRoute);
  private readonly session = inject(SessionService);
  private readonly id = toSignal(this.route.paramMap.pipe(map((p) => p.get('id'))));
  readonly counts = signal<Num>({});
  /** أرقام بتيجي من واجهات الصفحات نفسها (تقارير، أرشيف، سلة) — بصلاحيات السيرفر */
  private readonly extra = signal<Num>({});
  private readonly locations = signal<Loc[]>([]);
  private readonly moves = signal<Move[]>([]);
  /** عدد الأصناف اللي ليها رصيد أو حركة في كل مخزن */
  private readonly stockCount = signal(new Map<string, number>());
  readonly canAddWarehouse = this.session.can('warehouses.home', 'add');
  readonly section = computed(() => this.nav.sections().find((s) => s.id === this.id()));
  readonly look = computed(() => SECTION_LOOK[this.id() ?? ''] ?? ['📄', '']);
  readonly cards = computed(() => {
    const s = this.section(); if (!s) return [];
    const counts = this.counts();
    const extra = this.extra();
    const cards: Board[] = this.nav.pagesOf(s).map((p) => {
      const [icon, sub, unit] = BOARD_LOOK[p.path!] ?? BOARD_LOOK[p.key] ?? ['📄', ''];
      return { key: p.key || p.path!, label: p.label, path: p.path!, id: this.nav.pageId(p), icon, sub, unit, count: counts[p.key] ?? extra[p.key] };
    });
    if (s.id === 'warehouses') {
      const home = cards.findIndex((c) => c.key === 'warehouses.home');
      if (home >= 0) {
        const base = cards[home], moves = this.moves(), loaded = this.locations().length > 0;
        const lastAt = (id: string) => moves.filter((m) => m.locationId === id || m.toLocationId === id).reduce((d, m) => (String(m.date ?? '') > d ? String(m.date) : d), '');
        cards.splice(home, 1,
          { ...base, label: 'يوميات المخازن', icon: '📒', sub: 'كل حركات الوارد والمنصرف', unit: 'حركة', count: loaded ? moves.length : undefined, query: { tab: 'moves' } },
          ...this.locations().filter((l) => !l.inactive).map((l) => ({ ...base, key: `loc-${l.id}`, id: null, label: l.name, icon: '🏬', sub: lastAt(l.id) ? `آخر حركة ${dmy(lastAt(l.id))}` : 'مفيش حركة لسه', unit: 'صنف', count: this.stockCount().get(l.id) ?? 0, query: { loc: l.id } })),
          { ...base, key: 'warehouses.supply', id: null, label: 'التوريدات', icon: '🚚', sub: 'توريد خامات للعملاء', count: undefined, path: '/warehouses/supply', query: undefined },
          { ...base, key: 'warehouses.items', id: null, label: 'الأصناف', icon: '📦', sub: 'إضافة الأصناف وتعديلها', count: undefined, query: { tab: 'items' } });
      }
    }
    // سلة المهملات: مجلدات أشخاص أرشيف الموارد البشرية (استرجاع)
    if (s.id === 'archive' && extra['hrTrash'] !== undefined) cards.push({ key: 'hrTrash', label: 'سلة المهملات', path: '/hr-archive', id: null, icon: '🗑️', sub: 'استرجاع الملفات المحذوفة', unit: 'عنصر', count: extra['hrTrash'], query: { view: 'trash' } });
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
    }
  }
}
