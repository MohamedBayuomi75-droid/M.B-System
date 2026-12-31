import { HttpClient, HttpHeaders } from '@angular/common/http';
import { AskService } from '../core/ask.service';
import { Component, computed, EventEmitter, inject, Input, OnInit, Output, signal } from '@angular/core';
import { loadTreasuryOptions, TreasuryOption, treasuryText } from '../core/treasury-options';
import { fmtDate } from '../core/legacy-format';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { formatMoney } from '../core/money';
import { errorMessage, SessionService } from '../core/session.service';

interface Invoice { id: string; rev: number; code: string; kind: string; customerName: string | null; projectName: string | null; date: string; description: string; amount: string; settlement: 'cash' | 'credit'; status: string; collected: string; remaining: string; posted: boolean }
interface Named { id: string; name: string }

const KINDS = [['equipment_rent', 'تأجير معدات للغير'], ['material_sale', 'بيع خامات فائضة'], ['supervision', 'إشراف / صيانة'], ['misc', 'إيراد متنوع']] as const;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());

/** فواتير الإيرادات من غير المقاولات: مسودة ← اعتماد (شخص تاني) ← ترحيل بالقالب. الآجل بينزل في «الذمم — لينا» */
@Component({
  selector: 'app-revenue-other',
  imports: [FormsModule, RouterLink],
  template: `
    @if (canAdd) { <button type="button" class="btn btn-primary btn-sm" id="riAdd" (click)="openForm()">+ فاتورة إيراد</button> }
    <a class="btn btn-outline btn-sm" id="riOpenItems" routerLink="/receivables" [queryParams]="{ tab: 'receivable' }">تحصيل الآجل (الذمم)</a>
    @if (error()) { <div class="alert alert-error" role="alert">{{ error() }}</div> }
    @if (form()) {
      <form class="ri-form" id="riForm" (ngSubmit)="save()">
        <label>النوع <select class="input" id="riKind" name="kind" [(ngModel)]="f.kind" (ngModelChange)="f.accountId = ''">@for (k of kinds; track k[0]) { <option [value]="k[0]">{{ k[1] }}</option> }</select></label>
        <label>العميل <select class="input" id="riCustomer" name="customer" [(ngModel)]="f.customerId" required><option value="">اختار…</option>@for (c of customers(); track c.id) { <option [value]="c.id">{{ c.name }}</option> }</select></label>
        <label>المشروع (اختياري) <select class="input" id="riProject" name="project" [(ngModel)]="f.projectId"><option value="">— من غير —</option>@for (p of projects; track p.id) { <option [value]="p.id">{{ p.name }}</option> }</select></label>
        <label>التاريخ <input class="input" type="date" id="riDate" name="date" [(ngModel)]="f.date" required></label>
        <label>المبلغ <input class="input" id="riAmount" name="amount" inputmode="decimal" [(ngModel)]="f.amount" required></label>
        <label>السداد <select class="input" id="riSettlement" name="settlement" [(ngModel)]="f.settlement"><option value="credit">آجل</option><option value="cash">نقدي / بنكي</option></select></label>
        @if (f.settlement === 'cash') {
          <label>الخزنة / البنك <select class="input" id="riTreasury" name="treasury" [(ngModel)]="f.treasuryId"><option value="">اختار…</option>@for (t of treasuries(); track t.id) { <option [value]="t.id">{{ treasuryText(t) }}</option> }</select></label>
        } @else {
          <label>الاستحقاق (اختياري) <input class="input" type="date" id="riDue" name="due" [(ngModel)]="f.dueDate"></label>
        }
        @if (accountsOf().length > 1) {
          <label>حساب الإيراد <select class="input" id="riAccount" name="account" [(ngModel)]="f.accountId"><option value="">الافتراضي</option>@for (a of accountsOf(); track a.id) { <option [value]="a.id">{{ a.code }} {{ a.name }}</option> }</select></label>
        }
        @if (f.kind === 'material_sale') {
          <label>الصنف <select class="input" id="riItem" name="item" [(ngModel)]="f.itemId"><option value="">اختار…</option>@for (i of items(); track i.id) { <option [value]="i.id">{{ i.name }}</option> }</select></label>
          <label>المخزن <select class="input" id="riLocation" name="location" [(ngModel)]="f.locationId"><option value="">اختار…</option>@for (l of locations(); track l.id) { <option [value]="l.id">{{ l.name }}</option> }</select></label>
          <label>الكمية <input class="input" id="riQty" name="qty" inputmode="decimal" [(ngModel)]="f.qty"></label>
        }
        <label class="ri-wide fx-notes">البيان <textarea class="input" id="riDesc" name="description" rows="4" [(ngModel)]="f.description" required></textarea></label>
        <div class="ri-wide"><button type="submit" class="btn btn-primary btn-sm" id="riSave" [disabled]="busy()">حفظ مسودة</button> <button type="button" class="btn btn-outline btn-sm" (click)="form.set(false)">إلغاء</button></div>
      </form>
    }
    <div class="table-wrap">
      <table class="table" id="riTable">
        <thead><tr><th>الرقم</th><th>التاريخ</th><th>النوع / البيان</th><th>العميل</th><th>المبلغ</th><th>المتبقي</th><th>الحالة</th><th></th></tr></thead>
        <tbody>
          @for (r of rows(); track r.id) {
            <tr [attr.data-doc]="r.id"><td>{{ r.code }}</td><td>{{ fmtDate(r.date) }}</td><td>{{ kindLabel(r.kind) }} — {{ r.description }}</td><td>{{ r.customerName }}</td><td>{{ money(r.amount) }}</td>
              <td>{{ r.settlement === 'cash' ? 'نقدي' : money(r.remaining) }}</td><td>{{ r.status }}{{ r.posted ? ' · مرحَّل' : '' }}</td>
              <td>@if (canEdit && r.status === 'مسودة') { <button type="button" class="btn btn-outline btn-sm ri-approve" (click)="approve(r)">اعتماد</button> }
                @if (canEdit && r.status !== 'ملغي' && !r.posted) { <button type="button" class="btn btn-outline btn-sm ri-cancel" (click)="cancel(r)">إلغاء</button> }</td></tr>
          } @empty { <tr><td colspan="8" style="text-align:center;padding:24px;">مفيش فواتير إيراد لسه.</td></tr> }
        </tbody>
      </table>
    </div>`,
  styles: `
    .ri-form { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:14px 16px; margin:12px 0; }
    @media (max-width:900px) { .ri-form { grid-template-columns:repeat(2,minmax(0,1fr)); } }
    @media (max-width:560px) { .ri-form { grid-template-columns:minmax(0,1fr); } }
    .ri-form label { display:flex; flex-direction:column; gap:4px; }
    .ri-wide { grid-column:1/-1; }
    .table-wrap { margin-top:12px; }
  `,
})
export class RevenueOtherComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly ask = inject(AskService);
  private readonly session = inject(SessionService);

  @Input() projects: Named[] = [];
  @Output() readonly changed = new EventEmitter<void>();

  readonly kinds = KINDS;
  readonly canAdd = this.session.can('gl.journals', 'add');
  readonly canEdit = this.session.can('gl.journals', 'edit');
  readonly rows = signal<Invoice[]>([]);
  readonly error = signal('');
  readonly form = signal(false);
  readonly busy = signal(false);
  readonly customers = signal<Named[]>([]);
  readonly treasuries = signal<TreasuryOption[]>([]);
  readonly items = signal<Named[]>([]);
  readonly locations = signal<Named[]>([]);
  private readonly accounts = signal<Record<string, { id: string; code: string; name: string }[]>>({});
  f = this.blank();

  private idem() { return { headers: new HttpHeaders({ 'Idempotency-Key': `ri-${crypto.randomUUID()}` }) }; }

  ngOnInit(): void { void this.load(); }

  money(v: string): string { return formatMoney(v); }
  readonly fmtDate = fmtDate; readonly treasuryText = treasuryText;
  kindLabel(k: string): string { return KINDS.find((x) => x[0] === k)?.[1] ?? k; }
  accountsOf() { return this.accounts()[this.f.kind] ?? []; }

  private blank() { return { kind: 'equipment_rent' as string, customerId: '', projectId: '', date: today(), dueDate: '', description: '', amount: '', settlement: 'credit', treasuryId: '', accountId: '', itemId: '', locationId: '', qty: '' }; }

  private async load(): Promise<void> {
    try { this.rows.set((await firstValueFrom(this.http.get<{ rows: Invoice[] }>('/api/v1/revenue-invoices'))).rows); }
    catch (err) { this.error.set(errorMessage(err, 'تعذّر تحميل الفواتير')); }
  }

  async openForm(): Promise<void> {
    this.f = this.blank(); this.error.set(''); this.form.set(true);
    try {
      const o = await firstValueFrom(this.http.get<{ accounts: Record<string, { id: string; code: string; name: string }[]>; customers: Named[]; items: Named[]; locations: Named[] }>('/api/v1/revenue-invoices/options'));
      this.accounts.set(o.accounts); this.customers.set(o.customers); this.items.set(o.items); this.locations.set(o.locations);
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر تحميل القوايم')); }
    // من غير صلاحية الخزائن القايمة بتفضل فاضية، والسيرفر بيرفض البيع النقدي من غير خزنة
    this.treasuries.set(await loadTreasuryOptions(this.http));
  }

  async save(): Promise<void> {
    const f = this.f, sale = f.kind === 'material_sale';
    await this.run(async () => {
      await firstValueFrom(this.http.post('/api/v1/revenue-invoices', {
        kind: f.kind, customerId: f.customerId, projectId: f.projectId || undefined, date: f.date, description: f.description, amount: String(f.amount).trim(), settlement: f.settlement,
        treasuryId: f.settlement === 'cash' ? f.treasuryId || undefined : undefined, dueDate: f.settlement === 'credit' ? f.dueDate || undefined : undefined, accountId: f.accountId || undefined,
        itemId: sale ? f.itemId || undefined : undefined, locationId: sale ? f.locationId || undefined : undefined, qty: sale ? String(f.qty).trim() || undefined : undefined,
      }, this.idem()));
      this.form.set(false);
    });
  }

  async approve(r: Invoice): Promise<void> {
    await this.run(() => firstValueFrom(this.http.post(`/api/v1/revenue-invoices/${r.id}/approve`, { rev: r.rev }, this.idem())));
  }

  async cancel(r: Invoice): Promise<void> {
    const reason = await this.ask.reason('إلغاء الفاتورة'); if (!reason) return;
    await this.run(() => firstValueFrom(this.http.post(`/api/v1/revenue-invoices/${r.id}/cancel`, { rev: r.rev, reason: reason.trim() }, this.idem())));
  }

  private async run(job: () => Promise<unknown>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true); this.error.set('');
    try { await job(); await this.load(); this.changed.emit(); }
    catch (err) { this.error.set(errorMessage(err, 'تعذّر الحفظ')); }
    finally { this.busy.set(false); }
  }
}
