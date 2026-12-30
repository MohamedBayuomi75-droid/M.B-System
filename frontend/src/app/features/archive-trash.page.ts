import { HttpClient } from '@angular/common/http';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { fmtDate } from '../core/legacy-format';
import { searchKey } from '../core/search-key';
import { errorMessage, SessionService } from '../core/session.service';
import { ArchiveDoc, DOCS_API } from './archive.shared';
import { LegacyToast } from './legacy-toast';

/** `what` اللي اتنقل، و`where` مكانه، و`api` مسار الاسترجاع */
interface TrashRow { id: string; no: string; what: string; where: string; files: string; at: string; by: string; can: boolean; api: string }
interface HubTrash { list: { id: string; name: string; boardLabel: string; files: number; deletedAt: string; deletedBy: string }[]; can: { edit: boolean } }
interface PeopleTrash { list: { id: string; name: string; code: string; kindLabel: string; sectionName: string; files: number; deletedAt: string }[]; can: { edit: boolean } }
type Tab = 'docs' | 'folders' | 'people';
const HUBS = [{ hub: 'warehouses', page: 'warehouses.archive', label: 'أرشيف المخازن' }, { hub: 'accounts', page: 'accounts.archive', label: 'أرشيف الحسابات' }] as const;

/** سلة الأرشيف الواحدة: المستندات، والمجلدات اليدوية (المخازن والحسابات)، وملفات الأفراد. استرجاع بس، ومفيش حذف نهائي */
@Component({
  selector: 'app-archive-trash',
  imports: [FormsModule, RouterLink],
  template: `
    <div class="page arc" id="arcTrashPage">
      <div class="page-header"><div><a class="page-back" routerLink="/section/archive">→ الأرشيف</a><h2 class="page-title">🗑️ سلة الأرشيف</h2><p class="page-sub">كل حاجة هنا محفوظة برقمها وملفاتها، والاسترجاع بيرجّعها مكانها</p></div></div>
      <div class="board-grid tk-tabs" id="trashTabs" role="tablist" aria-label="محتوى السلة">
        @for (t of tabs; track t.id) {
          <button type="button" role="tab" class="board-card" [attr.data-tab]="t.id" [class.on]="tab() === t.id" [attr.aria-selected]="tab() === t.id" (click)="go(t.id)"><span class="board-card-title">{{ t.label }}</span>@if (rows()[t.id]; as r) { <span class="num">{{ r.length }}</span> }</button>
        }
      </div>
      <div class="arc-search"><label class="arc-f arc-grow"><span>بحث</span><input type="search" class="input" id="trashQ" placeholder="الاسم أو الرقم أو المكان" [ngModel]="q()" (ngModelChange)="q.set($event)" /></label></div>
      @if (error()) { <div class="alert alert-danger" id="arcError">{{ error() }}</div> }
      @if (shown(); as list) {
        <div class="table-wrap"><table class="data-table" id="docTrashTable">
          <thead><tr><th>{{ tab() === 'docs' ? 'رقم المستند' : 'الكود' }}</th><th>{{ tab() === 'docs' ? 'المستند' : tab() === 'folders' ? 'المجلد' : 'الاسم' }}</th><th>{{ tab() === 'docs' ? 'تابع لـ' : 'مكانه' }}</th>@if (tab() !== 'docs') { <th>الملفات</th> }<th>اتنقل يوم</th>@if (tab() !== 'people') { <th>بواسطة</th> }<th></th></tr></thead>
          <tbody>
            @for (x of list; track x.id) {
              <tr [attr.data-doc]="x.no || null" [attr.data-trash]="x.id"><td><span class="arc-no" dir="ltr">{{ x.no || '—' }}</span></td><td>{{ x.what }}</td><td>{{ x.where || '—' }}</td>@if (tab() !== 'docs') { <td>{{ x.files }}</td> }<td>{{ date(x.at) }}</td>@if (tab() !== 'people') { <td>{{ x.by || '—' }}</td> }
                <td>@if (x.can) { <button type="button" class="btn btn-primary btn-sm btn-doc-restore" [disabled]="busy()" (click)="restore(x)">استرجاع</button> }</td></tr>
            } @empty { <tr><td colspan="7" class="table-empty">{{ q().trim() ? 'مفيش نتائج مطابقة' : 'السلة فاضية' }}</td></tr> }
          </tbody>
        </table></div>
      } @else if (!error()) { <p>جاري التحميل…</p> }
    </div>`,
})
export class ArchiveTrashPage {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = new LegacyToast();
  private readonly hubs = HUBS.filter((h) => this.session.can(h.page, 'view'));
  readonly tabs: { id: Tab; label: string }[] = [{ id: 'docs' as const, label: 'المستندات' }, ...(this.hubs.length ? [{ id: 'folders' as const, label: 'المجلدات' }] : []), ...(this.session.can('archive', 'view') ? [{ id: 'people' as const, label: 'ملفات الأفراد' }] : [])];
  private readonly params = toSignal(this.route.queryParamMap, { requireSync: true });
  readonly tab = computed<Tab>(() => this.tabs.find((t) => t.id === this.params().get('tab'))?.id ?? 'docs');
  readonly rows = signal<Partial<Record<Tab, TrashRow[]>>>({});
  readonly q = signal(''); readonly error = signal(''); readonly busy = signal(false);
  readonly shown = computed(() => { const k = searchKey(this.q()), list = this.rows()[this.tab()]; return list && (k ? list.filter((x) => searchKey(`${x.no} ${x.what} ${x.where}`).includes(k)) : list); });

  constructor() {
    for (const t of this.tabs) void this.load(t.id);
    effect(() => { this.tab(); untracked(() => this.q.set('')); });
  }
  date(v: string) { return fmtDate(v); }
  go(tab: Tab) { void this.router.navigate([], { relativeTo: this.route, queryParams: { tab: tab === 'docs' ? null : tab } }); }
  private get<T>(url: string) { return firstValueFrom(this.http.get<T>(url)); }
  private async fetch(tab: Tab): Promise<TrashRow[]> {
    if (tab === 'docs') {
      return (await this.get<{ items: ArchiveDoc[] }>(`${DOCS_API}/trash`)).items.map((x) => ({
        id: x.id, no: x.docNo ?? '', what: x.title || x.filename, where: x.owner ? `${x.source} — ${x.owner}` : x.source, files: '', at: x.deletedAt ?? '', by: x.deletedBy ?? '', can: x.can.trash, api: `${DOCS_API}/${x.id}/restore` }));
    }
    if (tab === 'people') {
      const r = await this.get<PeopleTrash>('/api/v1/hr-archive/trash');
      return r.list.map((x) => ({ id: x.id, no: x.code, what: x.name || '—', where: [x.kindLabel, x.sectionName].filter(Boolean).join(' — '), files: String(x.files), at: x.deletedAt, by: '', can: r.can.edit, api: `/api/v1/hr-archive/trash/${x.id}/restore` }));
    }
    const all = await Promise.all(this.hubs.map(async (h) => {
      const api = `/api/v1/archive-hub/${h.hub}/trash`, r = await this.get<HubTrash>(api);
      return r.list.map((x) => ({ id: x.id, no: '', what: x.name, where: `${h.label} — ${x.boardLabel}`, files: String(x.files), at: x.deletedAt, by: x.deletedBy, can: r.can.edit, api: `${api}/${x.id}/restore` }));
    }));
    return all.flat().sort((a, b) => b.at.localeCompare(a.at));
  }
  async load(tab: Tab) {
    try { const list = await this.fetch(tab); this.error.set(''); this.rows.update((r) => ({ ...r, [tab]: list })); }
    catch (e) { this.error.set(errorMessage(e, 'تعذر تحميل السلة')); }
  }
  async restore(x: TrashRow) {
    this.busy.set(true);
    try { await firstValueFrom(this.http.post(x.api, {})); this.toast.show(`«${x.what}» رجع مكانه`); await this.load(this.tab()); }
    catch (e) { this.error.set(errorMessage(e, 'تعذر الاسترجاع')); } finally { this.busy.set(false); }
  }
}
