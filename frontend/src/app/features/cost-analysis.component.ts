import { HttpClient } from '@angular/common/http';
import { Component, effect, inject, input, OnInit, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';

import { formatCost } from '../core/money';
import { errorMessage, SessionService } from '../core/session.service';

interface Item { id: string; boqCode: string; code: string; name: string; unit: string; value: string; budget: string | null; actual: string; remaining: string | null; over: boolean }
interface Boq { items: Item[]; totals: { actual: string; linked: string; unlinked: string; budget: string; value: string } }
interface Project { id: string | null; name: string }

/** تبويب «الموازنة مقابل الفعلي»: بنود مقايسة المشروع المختار، والموازنة بتتعدّل في مكانها */
@Component({
  selector: 'app-cost-analysis',
  imports: [FormsModule],
  template: `
    @if (error()) { <div class="alert alert-error" role="alert">{{ error() }}</div> }
    <div class="filters-bar"><label>المشروع <select class="input" id="caProject" [ngModel]="project()" (ngModelChange)="pick($event)">
      @for (r of projects(); track r.id) { <option [value]="r.id">{{ r.name }}</option> } @empty { <option value="">مفيش مشاريع</option> }
    </select></label></div>
    @if (boq(); as b) {
      <div class="table-wrap">
        <table class="data-table" id="caBoq">
          <thead><tr><th>البند</th><th>قيمة البند للعميل</th><th>الموازنة</th><th>الفعلي</th><th>المتبقي</th></tr></thead>
          <tbody>
            @for (i of b.items; track i.id) {
              <tr [class.ca-over]="i.over">
                <td>{{ i.boqCode }} — {{ i.code }} {{ i.name }}</td><td>{{ money(i.value) }}</td>
                <td>@if (canEdit) { <input class="input ca-budget" inputmode="decimal" aria-label="موازنة البند" [value]="trim(i.budget)" (change)="save(i, $any($event.target).value)"> } @else { {{ i.budget === null ? '—' : money(i.budget) }} }</td>
                <td>{{ money(i.actual) }}</td><td>{{ i.remaining === null ? '—' : money(i.remaining) }}</td>
              </tr>
            } @empty { <tr><td colspan="5" style="text-align:center;padding:16px;">المشروع ده مالوش مقايسة سارية.</td></tr> }
          </tbody>
          <tfoot><tr><th>الإجمالي</th><th>{{ money(b.totals.value) }}</th><th>{{ money(b.totals.budget) }}</th><th>{{ money(b.totals.linked) }}</th><th></th></tr></tfoot>
        </table>
      </div>
      <p class="page-sub" id="caUnlinked">تكلفة المشروع كلها {{ money(b.totals.actual) }}، منها من غير بند: {{ money(b.totals.unlinked) }}</p>
    }
  `,
  styles: `
    .ca-budget { max-width:140px; }
    .ca-over td { background:rgba(180,35,24,.07); }
  `,
})
export class CostAnalysisComponent implements OnInit {
  private readonly http = inject(HttpClient);
  readonly canEdit = inject(SessionService).can('costs', 'edit');
  /** المشروع اللي اتداس عليه في جدول المشاريع */
  readonly projectId = input('');

  readonly projects = signal<Project[]>([]);
  readonly boq = signal<Boq | null>(null);
  readonly project = signal('');
  readonly error = signal('');
  readonly money = formatCost;

  constructor() { effect(() => { const id = this.projectId(); if (id) untracked(() => void this.pick(id)); }); }
  ngOnInit(): void { void this.load(); }
  trim(v: string | null): string { return v === null ? '' : v.replace(/\.?0+$/, ''); }

  async load(): Promise<void> {
    try {
      this.projects.set((await firstValueFrom(this.http.get<{ rows: Project[] }>('/api/v1/project-cost/analysis'))).rows.filter((r) => r.id));
      if (!this.project() && this.projects().length) await this.pick(this.projects()[0].id!);
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر تحميل المشاريع')); }
  }

  private seq = 0;
  async pick(id: string): Promise<void> {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.project.set(id); this.boq.set(null); this.error.set('');
    if (!id) return;
    try { const d = await firstValueFrom(this.http.get<Boq>(`/api/v1/project-cost/boq?projectId=${encodeURIComponent(id)}`)); if (my === this.seq) this.boq.set(d); }
    catch (err) { if (my === this.seq) this.error.set(errorMessage(err, 'تعذّر تحميل البنود')); }
  }

  async save(item: Item, value: string): Promise<void> {
    try {
      await firstValueFrom(this.http.put(`/api/v1/project-cost/boq/${encodeURIComponent(item.id)}/budget`, { budget: value.trim() }));
      await this.pick(this.project());
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر حفظ الموازنة')); }
  }
}
