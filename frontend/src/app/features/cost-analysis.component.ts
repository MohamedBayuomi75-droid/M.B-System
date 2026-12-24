import { HttpClient } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';

import { formatMoney } from '../core/money';
import { errorMessage, SessionService } from '../core/session.service';

interface Item { id: string; boqCode: string; code: string; name: string; unit: string; value: string; budget: string | null; actual: string; remaining: string | null; over: boolean }
interface Boq { items: Item[]; totals: { actual: string; linked: string; unlinked: string; budget: string; value: string } }
interface ProjectRow { id: string; name: string; cost: string; share: string; withShare: string; ledger: string; difference: string }
interface Analysis { pool: string; rows: ProjectRow[] }

/** الموازنة مقابل الفعلي لكل بند مقايسة، وتوزيع المصاريف الإدارية (عرض بس)، ومطابقة التكلفة مع الأستاذ */
@Component({
  selector: 'app-cost-analysis',
  imports: [FormsModule],
  template: `
    @if (error()) { <div class="alert alert-error" role="alert">{{ error() }}</div> }
    @if (data(); as a) {
      <div class="ca-row">
        <label class="ca-check"><input type="checkbox" id="caShare" [(ngModel)]="withShare"> وزّع المصاريف الإدارية على المشاريع (عرض بس، من غير قيود): {{ money(a.pool) }}</label>
      </div>
      <div class="table-wrap">
        <table class="table" id="caProjects">
          <thead><tr><th>المشروع</th><th>التكلفة (كل المصادر)</th>@if (withShare) { <th>نصيب الإدارية</th><th>الإجمالي بعد التوزيع</th> }<th>المرحّل في الأستاذ</th><th>الفرق</th></tr></thead>
          <tbody>
            @for (r of a.rows; track r.id) {
              <tr><td><button type="button" class="ca-link" (click)="pick(r.id)">{{ r.name }}</button></td><td>{{ money(r.cost) }}</td>
                @if (withShare) { <td>{{ money(r.share) }}</td><td>{{ money(r.withShare) }}</td> }
                <td>{{ money(r.ledger) }}</td><td>{{ money(r.difference) }}</td></tr>
            } @empty { <tr><td colspan="6" style="text-align:center;padding:16px;">مفيش مشاريع.</td></tr> }
          </tbody>
        </table>
      </div>
      <p class="page-sub">الفرق = تكلفة التشغيل اللي لسه ماترحّلتش للأستاذ (أو قيود يدوية على المشروع). دوس على اسم المشروع تشوف بنود مقايسته.</p>
      <h3 class="ca-sub">الموازنة مقابل الفعلي</h3>
      <select class="input" id="caProject" [ngModel]="project()" (ngModelChange)="pick($event)">
        <option value="">— اختر المشروع —</option>
        @for (r of a.rows; track r.id) { <option [value]="r.id">{{ r.name }}</option> }
      </select>
      @if (boq(); as b) {
        <div class="table-wrap">
          <table class="table" id="caBoq">
            <thead><tr><th>البند</th><th>قيمة البند للعميل</th><th>الموازنة</th><th>الفعلي</th><th>المتبقي</th></tr></thead>
            <tbody>
              @for (i of b.items; track i.id) {
                <tr [class.ca-over]="i.over">
                  <td>{{ i.boqCode }} — {{ i.code }} {{ i.name }}</td><td>{{ money(i.value) }}</td>
                  <td>@if (canEdit) { <input class="input ca-budget" inputmode="decimal" [value]="trim(i.budget)" (change)="save(i, $any($event.target).value)"> } @else { {{ i.budget === null ? '—' : money(i.budget) }} }</td>
                  <td>{{ money(i.actual) }}</td><td>{{ i.remaining === null ? '—' : money(i.remaining) }}</td>
                </tr>
              } @empty { <tr><td colspan="5" style="text-align:center;padding:16px;">المشروع ده مالوش مقايسة سارية.</td></tr> }
            </tbody>
            <tfoot><tr><th>الإجمالي</th><th>{{ money(b.totals.value) }}</th><th>{{ money(b.totals.budget) }}</th><th>{{ money(b.totals.linked) }}</th><th></th></tr></tfoot>
          </table>
        </div>
        <p class="page-sub" id="caUnlinked">تكلفة المشروع كلها {{ money(b.totals.actual) }}، منها من غير بند: {{ money(b.totals.unlinked) }}</p>
      }
    }
  `,
  styles: `
    .ca-row { margin:8px 0; }
    .ca-check { display:flex; gap:8px; align-items:center; }
    .ca-sub { font-size:15px; margin:14px 0 8px; }
    .ca-link { background:none; border:0; padding:0; font:inherit; color:inherit; text-decoration:underline; cursor:pointer; }
    .ca-budget { max-width:140px; }
    .ca-over td { background:rgba(180,35,24,.07); }
  `,
})
export class CostAnalysisComponent implements OnInit {
  private readonly http = inject(HttpClient);
  readonly canEdit = inject(SessionService).can('costs', 'edit');

  readonly data = signal<Analysis | null>(null);
  readonly boq = signal<Boq | null>(null);
  readonly project = signal('');
  readonly error = signal('');
  withShare = false;

  ngOnInit(): void { void this.load(); }

  money(v: string): string { return formatMoney(v); }
  trim(v: string | null): string { return v === null ? '' : v.replace(/\.?0+$/, ''); }

  async load(): Promise<void> {
    try { this.data.set(await firstValueFrom(this.http.get<Analysis>('/api/v1/project-cost/analysis'))); }
    catch (err) { this.error.set(errorMessage(err, 'تعذّر تحميل التحليل')); }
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
