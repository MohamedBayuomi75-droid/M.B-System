import { HttpClient, HttpHeaders } from '@angular/common/http';
import { AskService } from '../core/ask.service';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { errorMessage, SessionService } from '../core/session.service';
import { DayPipe } from '../core/display.pipes';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
const API = '/api/v1/supply';
const money = (v: unknown) => Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * توريد الخامات لعميل (G8، قسم المخازن): أسعار التوريد للعملاء، والصرفات «توريد لعميل» غير المفوترة، ومستخلصات التوريد (مسودة ← معتمد ← ملغي).
 * الصرف نفسه من شاشة الصرف المخزني (نوع «توريد لعميل»)؛ القيد بيترحّل لوحده مع اعتماد المستخلص (بعد اعتماد القالب).
 * لوحات متتالية (مش تبويبات). كل الحساب والصلاحية على السيرفر (صلاحية «المخازن»).
 */
@Component({
  selector: 'app-supply',
  imports: [FormsModule, RouterLink, DayPipe],
  template: `
    <div class="page">
      <a class="page-back" routerLink="/section/warehouses" style="font-size:12.5px;color:var(--ink-soft);text-decoration:none;">→ المخازن والموردون</a>
      <h2 class="page-title" style="margin:0;">التوريدات</h2>
      <p class="page-sub" style="margin:4px 0 12px;">توريد الخامات للعملاء: أسعار التوريد · صرفات غير مفوترة · مستخلصات التوريد</p>
      @if (can('add')) { <p style="margin:0 0 12px;"><a class="btn btn-primary btn-sm" id="supIssue" routerLink="/warehouses/inventory" [queryParams]="{ tab: 'issue', kind: 'supply' }">⬆️ صرف توريد لعميل</a></p> }
      @if (error()) { <div class="err" role="alert" id="supError">{{ error() }}</div> }
      @if (done()) { <div class="ok" role="status" id="supDone" style="background:#e8f5e9;border:1px solid #a5d6a7;padding:8px 12px;border-radius:8px;margin-bottom:10px;">{{ done() }}</div> }

      <div class="card" style="padding:14px;margin-bottom:14px;" id="supPricesPanel">
        <h3 style="margin:0 0 8px;">أسعار التوريد للعملاء</h3>
        @if (can('add')) {
          <div class="filters-bar" style="gap:8px;flex-wrap:wrap;">
            <select id="spCust" class="input" [(ngModel)]="pf.customerId"><option value="">— العميل —</option>@for (c of customers(); track c.id) { <option [value]="c.id">{{ c.name }}</option> }</select>
            <select id="spItem" class="input" [(ngModel)]="pf.itemId"><option value="">— الصنف —</option>@for (i of items(); track i.id) { <option [value]="i.id">{{ i.code }} {{ i.name }}</option> }</select>
            <input id="spPrice" class="input" inputmode="decimal" placeholder="السعر" [(ngModel)]="pf.price">
            <input id="spFrom" class="input" type="date" [(ngModel)]="pf.validFrom">
            <button type="button" class="btn btn-primary btn-sm" id="spSave" [disabled]="saving()" (click)="savePrice()">+ سعر</button>
          </div>
        }
        <div class="table-wrap"><table class="data-table" id="supPrices">
          <thead><tr><th>العميل</th><th>الصنف</th><th>السعر</th><th>ساري من</th><th>الحالة</th><th></th></tr></thead>
          <tbody>
            @for (p of prices(); track p.id) {
              <tr><td>{{ name(customers(), p.customerId) }}</td><td>{{ name(items(), p.itemId) }}</td><td style="text-align:left;">{{ m(p.price) }}</td><td>{{ p.validFrom | day }}</td><td>{{ p.status }}</td>
                <td>@if (can('edit') && p.status === 'سارية') { <button type="button" class="btn btn-outline btn-sm sp-expire" (click)="expire(p)">إنهاء</button> }</td></tr>
            } @empty { <tr><td colspan="6" style="text-align:center;color:var(--ink-soft);padding:20px;">مفيش أسعار توريد لسه</td></tr> }
          </tbody>
        </table></div>
      </div>

      <div class="card" style="padding:14px;margin-bottom:14px;" id="supNewPanel">
        <h3 style="margin:0 0 8px;">مستخلص توريد جديد</h3>
        <div class="filters-bar" style="gap:8px;flex-wrap:wrap;">
          <select id="sxCust" class="input" [(ngModel)]="xf.customerId"><option value="">— العميل —</option>@for (c of customers(); track c.id) { <option [value]="c.id">{{ c.name }}</option> }</select>
          <select id="sxProject" class="input" [(ngModel)]="xf.projectId"><option value="">— المشروع —</option>@for (p of projects(); track p.id) { <option [value]="p.id">{{ p.name }}</option> }</select>
          <input id="sxDate" class="input" type="date" [(ngModel)]="xf.date">
          <button type="button" class="btn btn-outline btn-sm" id="sxPreview" (click)="preview()">عرض الصرفات غير المفوترة</button>
        </div>
        @if (unbilled(); as u) {
          <div class="table-wrap"><table class="data-table" id="supUnbilled">
            <thead><tr><th>الصرف</th><th>التاريخ</th><th>الكمية</th><th>إيراد العميل</th><th>التكلفة FIFO</th><th>أجرة النقل</th></tr></thead>
            <tbody>
              @for (r of u.rows; track r.id) { <tr><td style="font-family:monospace;">{{ r.id }}</td><td>{{ r.date | day }}</td><td>{{ r.qty }}</td><td style="text-align:left;">{{ m(r.revenue) }}</td><td style="text-align:left;">{{ m(r.cost) }}</td><td style="text-align:left;">{{ m(r.haulFee) }}</td></tr>
              } @empty { <tr><td colspan="6" style="text-align:center;color:var(--ink-soft);padding:20px;">مفيش صرفات توريد غير مفوترة</td></tr> }
            </tbody>
          </table></div>
          @if (u.rows.length && can('add')) { <button type="button" class="btn btn-primary" id="sxCreate" [disabled]="saving()" (click)="createExtract()">إنشاء المستخلص (مسودة) من كل الصرفات</button> }
        }
      </div>

      <div class="card" style="padding:14px;margin-bottom:14px;" id="supReportsPanel">
        <h3 style="margin:0 0 8px;">تقارير التوريد</h3>
        <div class="filters-bar" style="gap:8px;flex-wrap:wrap;">
          <select id="srKind" class="input" [(ngModel)]="rk">@for (r of reports()?.reports ?? []; track r.key) { <option [value]="r.key">{{ r.title }}</option> }</select>
          <input id="srFrom" class="input" type="date" [(ngModel)]="rf"><input id="srTo" class="input" type="date" [(ngModel)]="rt">
          <button type="button" class="btn btn-outline btn-sm" id="srRun" (click)="loadReports()">عرض</button>
        </div>
        @if (curReport(); as r) {
          <div class="table-wrap"><table class="data-table" id="supReport">
            <thead><tr>@for (h of r.head; track h) { <th>{{ h }}</th> }</tr></thead>
            <tbody>@for (row of r.rows; track $index) { <tr>@for (c of row; track $index) { <td>{{ c }}</td> }</tr> } @empty { <tr><td [attr.colspan]="r.head.length" style="text-align:center;color:var(--ink-soft);padding:20px;">لا بيانات في الفترة</td></tr> }</tbody>
          </table></div>
        }
      </div>

      <div class="card" style="padding:14px;" id="supExtractsPanel">
        <h3 style="margin:0 0 8px;">مستخلصات التوريد</h3>
        <div class="table-wrap"><table class="data-table" id="supExtracts">
          <thead><tr><th>الرقم</th><th>العميل</th><th>التاريخ</th><th>صرفات</th><th>الإيراد</th><th>التكلفة</th><th>أجرة النقل</th><th>الهامش</th><th>الحالة</th><th></th></tr></thead>
          <tbody>
            @for (x of extracts(); track x.id) {
              <tr [attr.data-code]="x.code" [attr.data-doc]="x.id"><td style="font-family:monospace;">{{ x.code }}</td><td>{{ name(customers(), x.customerId) }}</td><td>{{ x.date | day }}</td><td>{{ x.count }}</td>
                <td style="text-align:left;">{{ m(x.revenue) }}</td><td style="text-align:left;">{{ m(x.cost) }}</td><td style="text-align:left;">{{ m(x.haulFee) }}</td><td style="text-align:left;">{{ m(x.margin) }}</td><td>{{ x.status }}</td>
                <td>@if (can('edit') && x.status === 'مسودة') { <button type="button" class="btn btn-primary btn-sm sx-approve" (click)="approve(x)">اعتماد</button> }
                  @if (can('edit') && x.status !== 'ملغي') { <button type="button" class="btn btn-outline btn-sm sx-cancel" (click)="cancel(x)">إلغاء</button> }</td></tr>
            } @empty { <tr><td colspan="10" style="text-align:center;color:var(--ink-soft);padding:20px;">مفيش مستخلصات توريد لسه</td></tr> }
          </tbody>
        </table></div>
      </div>
    </div>`,
})
export class SupplyPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly ask = inject(AskService);
  private readonly session = inject(SessionService);
  readonly error = signal(''); readonly done = signal(''); readonly saving = signal(false);
  readonly prices = signal<P[]>([]); readonly extracts = signal<P[]>([]); readonly opts = signal<P>(null); readonly unbilled = signal<P>(null);
  readonly reports = signal<P>(null); rk = 'daily-issues'; rf = ''; rt = '';
  readonly curReport = computed<P>(() => this.reports()?.reports.find((r: P) => r.key === this.rk) ?? this.reports()?.reports[0] ?? null);
  readonly customers = computed<P[]>(() => this.opts()?.customers ?? []);
  readonly items = computed<P[]>(() => this.opts()?.items ?? []);
  readonly projects = computed<P[]>(() => this.opts()?.projects ?? []);
  pf: P = { customerId: '', itemId: '', price: '', validFrom: new Date().toISOString().slice(0, 10) };
  xf: P = { customerId: '', projectId: '', date: new Date().toISOString().slice(0, 10) };
  m = money;
  can = (a: 'add' | 'edit') => this.session.can('warehouses.home', a);
  name = (list: P[], id: string) => list.find((x) => x.id === id)?.name ?? id;
  private idem() { return { headers: new HttpHeaders({ 'Idempotency-Key': `sup-${crypto.randomUUID()}` }) }; }

  async ngOnInit() {
    try { this.opts.set(await firstValueFrom(this.http.get<P>('/api/v1/inventory/options'))); } catch (e) { this.error.set(errorMessage(e)); }
    await this.load(); await this.loadReports();
  }
  async load() {
    try {
      const [p, x] = await Promise.all([firstValueFrom(this.http.get<P[]>(`${API}/prices`)), firstValueFrom(this.http.get<P>(`${API}/extracts`))]);
      this.prices.set(p); this.extracts.set(x.rows);
    } catch (e) { this.error.set(errorMessage(e)); }
  }
  private reportsSeq = 0; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
  async loadReports() { const my = ++this.reportsSeq; try { const d = await firstValueFrom(this.http.get<P>(`${API}/reports`, { params: { ...(this.rf ? { from: this.rf } : {}), ...(this.rt ? { to: this.rt } : {}) } })); if (my === this.reportsSeq) this.reports.set(d); } catch (e) { if (my === this.reportsSeq) this.error.set(errorMessage(e)); } }
  private async run(fn: () => Promise<void>, fallback: string) {
    this.saving.set(true); this.error.set(''); this.done.set('');
    try { await fn(); } catch (e) { this.error.set(errorMessage(e, fallback)); } finally { this.saving.set(false); }
  }
  savePrice() { return this.run(async () => { await firstValueFrom(this.http.post(`${API}/prices`, { ...this.pf }, this.idem())); this.done.set('اتسجّل سعر التوريد'); this.pf = { ...this.pf, price: '' }; await this.load(); }, 'تعذّر حفظ السعر'); }
  expire(p: P) { return this.run(async () => { await firstValueFrom(this.http.post(`${API}/prices/${p.id}/expire`, {}, this.idem())); this.done.set('اتنهى السعر'); await this.load(); }, 'تعذّر إنهاء السعر'); }
  preview() {
    return this.run(async () => {
      if (!this.xf.customerId || !this.xf.projectId) { this.error.set('اختار العميل والمشروع'); return; }
      this.unbilled.set(await firstValueFrom(this.http.get<P>(`${API}/unbilled`, { params: { customerId: this.xf.customerId, projectId: this.xf.projectId, to: this.xf.date } })));
    }, 'تعذّر تحميل الصرفات');
  }
  createExtract() {
    return this.run(async () => {
      const r = await firstValueFrom(this.http.post<P>(`${API}/extracts`, { ...this.xf }, this.idem()));
      this.done.set(`اتسجّل المستخلص ${r.code} — ${r.count} صرف، إيراد ${money(r.revenue)}`); this.unbilled.set(null); await this.load();
    }, 'تعذّر إنشاء المستخلص');
  }
  approve(x: P) { return this.run(async () => { await firstValueFrom(this.http.post(`${API}/extracts/${x.id}/approve`, {}, this.idem())); this.done.set(`اتعتمد المستخلص ${x.code}`); await this.load(); }, 'تعذّر الاعتماد'); }
  async cancel(x: P) {
    const reason = await this.ask.reason('إلغاء المستخلص'); if (!reason) return;
    return this.run(async () => { await firstValueFrom(this.http.post(`${API}/extracts/${x.id}/cancel`, { reason }, this.idem())); this.done.set(`اتلغى المستخلص ${x.code}`); await this.load(); }, 'تعذّر الإلغاء');
  }
}
