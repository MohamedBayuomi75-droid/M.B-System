import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { treasuryText } from '../core/treasury-options';
import { fmtDate } from '../core/legacy-format';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { errorMessage, SessionService } from '../core/session.service';
import { PageToolsComponent } from './client-tools';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
const API = '/api/v1/cheques';
const money = (v: unknown) => Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const OUTCOME: Record<string, string> = { cleared: 'اتحصّل / اتصرف', bounced: 'ارتد' };

/**
 * الشيكات (قسم المحاسبة): بيان الشيكات الواردة تحت التحصيل والصادرة تحت الصرف، وإشعارات البنك.
 * اختيار شيك أو أكتر ← إشعار واحد (اتحصّل/اتصرف أو ارتد)؛ القيد بيترحّل لوحده مع تسجيل الإشعار (بعد اعتماد القالب).
 * كل الحساب والصلاحية على السيرفر (صلاحية «الخزائن والبنوك»).
 */
@Component({
  selector: 'app-gl-cheques',
  imports: [FormsModule, RouterLink, PageToolsComponent],
  template: `
    <div class="page">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
        <div><a class="page-back" routerLink="/hub/banks" style="font-size:12.5px;color:var(--ink-soft);text-decoration:none;">→ الخزائن والبنوك</a>
          <h2 class="page-title" style="margin:0;">الشيكات</h2>
          <p class="page-sub" style="margin:4px 0 0;">واردة تحت التحصيل · صادرة تحت الصرف · إشعارات البنك (اتحصّل/اتصرف أو ارتد)</p></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">@if (can('add')) { <a class="btn btn-primary btn-sm" id="chqAddIn" routerLink="/client-collections" [queryParams]="{ add: 1, method: 'شيك' }">+ شيك وارد (تحصيل عميل)</a> <a class="btn btn-outline btn-sm" id="chqAddOut" routerLink="/supplier-payments" [queryParams]="{ add: 1, method: 'شيك' }">+ شيك صادر (دفعة مورد)</a> }<app-page-tools /></div>
      </div>
      <p class="page-sub" id="chqHint" style="margin:-6px 0 12px;font-size:12.5px;">الشيك بيتسجّل مع التحصيل أو الدفعة (طريقة «شيك») وبيظهر هنا تحت التحصيل/الصرف لحد ما يجي إشعار البنك. اكتب رقم الشيك في خانة المرجع.</p>
      @if (error()) { <div class="err" role="alert" id="chqError">{{ error() }}</div> }
      @if (done()) { <div class="ok" role="status" id="chqDone" style="background:#e8f5e9;border:1px solid #a5d6a7;padding:8px 12px;border-radius:8px;margin-bottom:10px;">{{ done() }}</div> }
      @for (dir of dirs; track dir) {
        @if (pend()[dir]; as d) {
          <div class="card" style="padding:14px;margin-bottom:14px;" [attr.id]="'chqPanel-' + dir">
            <h3 style="margin:0 0 8px;">{{ dir === 'in' ? 'شيكات واردة تحت التحصيل' : 'شيكات صادرة تحت الصرف' }}</h3>
            <div class="table-wrap"><table class="data-table chq-pending" [attr.id]="'chqPending-' + dir">
              <thead><tr>@if (can('add')) { <th></th> }<th>المستند</th><th>رقم الشيك / المرجع</th><th>البنك</th><th>الاستحقاق</th><th>النوع</th><th>الطرف</th><th>التاريخ</th><th>المبلغ</th></tr></thead>
              <tbody>
                @for (r of d.rows; track r.sourceType + r.sourceId) {
                  <tr>@if (can('add')) { <td><input type="checkbox" class="chq-pick" [checked]="picked().has(key(r))" (change)="toggle(r, dir)"></td> }
                    <td style="font-family:monospace;">{{ r.code }}@if (r.depositDate) { <br><span class="badge badge-muted chq-deposited">في البنك من {{ fmtDate(r.depositDate) }}</span> @if (can('edit')) { <button type="button" class="btn btn-outline btn-sm chq-undeposit" (click)="undeposit(r)">رجّعه الخزنة</button> } }</td><td style="font-family:monospace;">{{ r.ref || '—' }}</td><td>{{ r.bank || '—' }}</td><td [style.color]="overdue(r) ? 'var(--danger,#b3261e)' : null">{{ fmtDate(r.due) || '—' }}@if (overdue(r)) { <span class="badge badge-err">متأخر</span> } @else if (soon(r)) { <span class="badge badge-warn">خلال 7 أيام</span> }</td><td>{{ r.sourceTypeLabel }}</td><td>{{ r.partyName }}</td><td>{{ fmtDate(r.date) }}</td><td style="text-align:left;">{{ m(r.amount) }}</td></tr>
                } @empty { <tr><td [attr.colspan]="can('add') ? 9 : 8" style="text-align:center;color:var(--ink-soft);padding:24px;">مفيش شيكات {{ dir === 'in' ? 'تحت التحصيل' : 'تحت الصرف' }}</td></tr> }
              </tbody>
              <tfoot><tr><td [attr.colspan]="can('add') ? 8 : 7" style="font-weight:700;">الإجمالي ({{ d.totals.count }} شيك)</td><td class="chq-total" style="text-align:left;font-weight:700;">{{ m(d.totals.amount) }}</td></tr></tfoot>
            </table></div>
            @if (can('add') && picked().size && pickDir() === dir) {
              <div id="chqForm" style="border-top:1px solid var(--line,#ddd);margin-top:12px;padding-top:12px;">
                <h4 style="margin:0 0 8px;">إشعار بنك — {{ picked().size }} شيك بإجمالي {{ m(pickedTotal()) }}</h4>
                <div class="form-grid cols3">
                  <label>نتيجة الشيكات<select id="chqOutcome" class="input" [(ngModel)]="f.outcome">
                    <option value="cleared">{{ dir === 'in' ? 'اتحصّل (دخل البنك)' : 'اتصرف (خرج من البنك)' }}</option>
                    <option value="bounced">ارتد</option>
                  </select></label>
                  <label>التاريخ *<input id="chqDate" class="input" type="date" [(ngModel)]="f.date"></label>
                  @if (f.outcome === 'cleared') {
                    <label>{{ dir === 'in' ? 'البنك (المتاح)' : 'بنك الدفعة (المتاح)' }}<select id="chqTreasury" class="input" [(ngModel)]="f.treasuryId">
                      <option value="">{{ dir === 'in' ? '— البنك —' : '— بنك الدفعة —' }}</option>
                      @for (t of treasuries(); track t.id) { <option [value]="t.id">{{ treasuryText(t) }}</option> }
                    </select></label>
                  }
                </div>
                <label class="gx-f fx-notes">ملاحظات<textarea id="chqNotes" class="input" rows="3" placeholder="اختياري" [(ngModel)]="f.notes"></textarea></label>
                <div class="btn-row" style="margin-top:10px;">
                  <button type="button" class="btn btn-primary btn-sm" id="chqSave" [disabled]="saving() || !f.date" (click)="save()">تسجيل الإشعار</button>
                </div>
                @if (dir === 'in') {
                  <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:10px;">
                    <span style="font-size:12.5px;">أو سجّل إيداعهم في البنك للتحصيل:</span>
                    <select id="chqDepBank" class="input" [(ngModel)]="f.depositBankId"><option value="">— البنك —</option>@for (t of treasuries(); track t.id) { @if (t.kind === 'bank') { <option [value]="t.id">{{ treasuryText(t) }}</option> } }</select>
                    <button type="button" class="btn btn-outline btn-sm" id="chqDeposit" [disabled]="saving() || !f.date || !f.depositBankId" (click)="deposit()">إيداع</button>
                  </div>
                }
                <p style="font-size:12px;color:var(--ink-soft);margin:8px 0 0;">قيد الإشعار بيترحّل لوحده مع التسجيل.</p>
              </div>
            }
          </div>
        }
      }
      <div class="card" style="padding:14px;margin-bottom:14px;" id="chqPanel-bounced">
        <h3 style="margin:0 0 4px;">شيكات مرتدة — متابعة ({{ bounced().length }}) · {{ m(bouncedTotal()) }}</h3>
        <p class="page-sub" style="margin:0 0 8px;">الشيك الوارد المرتد بيرجّع الدين على العميل، والصادر المرتد بيرجّع التزامك للطرف. حصّل أو ادفع بطريقة تانية، وسجّل ده من الأزرار.</p>
        <div class="table-wrap"><table class="data-table" id="chqBounced">
          <thead><tr><th>الإشعار</th><th>الاتجاه</th><th>المستند</th><th>الطرف</th><th>تاريخ الارتداد</th><th>من (يوم)</th><th>المبلغ</th><th></th></tr></thead>
          <tbody>
            @for (r of bounced(); track r.id) {
              <tr><td style="font-family:monospace;">{{ r.noticeCode }}</td><td>{{ r.direction === 'in' ? 'وارد' : 'صادر' }}</td><td>{{ r.sourceCode }}</td><td>{{ r.partyName }}</td><td>{{ fmtDate(r.date) }}</td><td [style.color]="age(r) > 30 ? 'var(--danger,#b3261e)' : null">{{ age(r) }}</td><td style="text-align:left;">{{ m(r.amount) }}</td>
                <td>@if (can('add')) {
                  @if (r.direction === 'in') { <a class="btn btn-outline btn-sm chq-recollect" routerLink="/client-collections" [queryParams]="{ add: 1, method: 'تحويل بنكي' }">تحصيل بديل</a> }
                  @else { <a class="btn btn-outline btn-sm chq-repay" routerLink="/accounting/pay" [queryParams]="{ method: 'تحويل بنكي' }">دفع بديل</a> }
                }</td></tr>
            } @empty { <tr><td colspan="8" style="text-align:center;color:var(--ink-soft);padding:18px;">مفيش شيكات مرتدة 👌</td></tr> }
          </tbody>
        </table></div>
      </div>
      <div class="card" style="padding:14px;" id="chqPanel-notices">
        <h3 style="margin:0 0 8px;">دفتر الإشعارات</h3>
        <div class="table-wrap"><table class="data-table" id="chqNotices">
          <thead><tr><th>الإشعار</th><th>الاتجاه</th><th>النتيجة</th><th>المستند</th><th>الطرف</th><th>التاريخ</th><th>المبلغ</th><th>الحالة</th><th></th></tr></thead>
          <tbody>
            @for (r of notices(); track r.id) {
              <tr [attr.data-notice]="r.noticeId" [attr.data-doc]="r.id"><td style="font-family:monospace;">{{ r.noticeCode }}</td><td>{{ r.direction === 'in' ? 'وارد' : 'صادر' }}</td><td>{{ outcome(r.outcome) }}</td><td>{{ r.sourceCode }}</td><td>{{ r.partyName }}</td><td>{{ fmtDate(r.date) }}</td><td style="text-align:left;">{{ m(r.amount) }}</td>
                <td><span class="badge {{ r.status === 'مسجّل' ? 'badge-ok' : 'badge-muted' }}">{{ r.status }}</span></td>
                <td>@if (can('edit') && r.status === 'مسجّل') { <button type="button" class="btn btn-outline btn-sm chq-cancel" (click)="cancel(r)">إلغاء الإشعار</button> }</td></tr>
            } @empty { <tr><td colspan="9" style="text-align:center;color:var(--ink-soft);padding:24px;">مفيش إشعارات لسه</td></tr> }
          </tbody>
        </table></div>
      </div>
    </div>`,
})
export class GlChequesPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  readonly dirs: ('in' | 'out')[] = ['in', 'out'];
  soon(r: { due?: string }): boolean { const d = new Date(); const t = d.toISOString().slice(0, 10); d.setDate(d.getDate() + 7); return !!r.due && r.due >= t && r.due <= d.toISOString().slice(0, 10); }
  overdue(r: { due?: string }): boolean { return !!r.due && r.due < new Date().toISOString().slice(0, 10); }
  readonly pend = signal<Record<string, P>>({});
  readonly pickDir = signal<'in' | 'out' | ''>('');
  readonly error = signal('');
  readonly done = signal('');
  readonly saving = signal(false);
  readonly notices = signal<P[]>([]);
  readonly bounced = computed(() => this.notices().filter((r) => r.outcome === 'bounced' && r.status === 'مسجّل'));
  readonly bouncedTotal = computed(() => this.bounced().reduce((t, r) => t + Number(r.amount), 0));
  age(r: { date: string }): number { return Math.max(0, Math.floor((Date.now() - Date.parse(r.date)) / 86400000)); }
  readonly treasuries = signal<P[]>([]);
  readonly picked = signal<Map<string, P>>(new Map());
  readonly pickedTotal = computed(() => [...this.picked().values()].reduce((s, r) => s + Number(r.amount), 0));
  f: P = { outcome: 'cleared', date: new Date().toISOString().slice(0, 10), treasuryId: '', notes: '' };
  m = money; fmtDate = fmtDate; treasuryText = treasuryText;
  outcome = (o: string) => OUTCOME[o] ?? o;
  can = (a: 'add' | 'edit') => this.session.can('gl.treasury', a);
  key = (r: P) => `${r.sourceType}:${r.sourceId}`;

  async ngOnInit() {
    try { this.treasuries.set((await firstValueFrom(this.http.get<{ rows: P[] }>('/api/v1/gl/treasuries/options'))).rows); } catch { this.treasuries.set([]); }
    await this.load();
  }
  async load() {
    try {
      const [i, o, n] = await Promise.all([this.http.get<P>(`${API}/pending?direction=in`), this.http.get<P>(`${API}/pending?direction=out`), this.http.get<{ rows: P[] }>(`${API}/notices`)].map((x) => firstValueFrom(x)));
      this.pend.set({ in: i, out: o }); this.notices.set((n as P).rows);
    } catch (e) { this.error.set(errorMessage(e)); }
  }
  toggle(r: P, dir: 'in' | 'out') {
    const m = this.pickDir() === dir ? new Map(this.picked()) : new Map<string, P>();
    if (m.has(this.key(r))) m.delete(this.key(r)); else m.set(this.key(r), r);
    this.pickDir.set(m.size ? dir : ''); this.f = { ...this.f, outcome: 'cleared', treasuryId: '' }; this.picked.set(m);
  }
  private idem() { return { headers: new HttpHeaders({ 'Idempotency-Key': `chq-${crypto.randomUUID()}` }) }; }
  async save() {
    this.saving.set(true); this.error.set(''); this.done.set('');
    try {
      const body = { outcome: this.f.outcome, date: this.f.date, treasuryId: this.f.outcome === 'cleared' && this.f.treasuryId ? this.f.treasuryId : undefined, notes: this.f.notes || undefined,
        items: [...this.picked().values()].map((r) => ({ sourceType: r.sourceType, sourceId: r.sourceId })) };
      const r = await firstValueFrom(this.http.post<P>(`${API}/notices`, body, this.idem()));
      this.done.set(`اتسجّل الإشعار ${r.code} — ${r.count} شيك بإجمالي ${money(r.total)}`);
      this.picked.set(new Map()); this.pickDir.set(''); this.f = { ...this.f, outcome: 'cleared', treasuryId: '', notes: '' }; await this.load();
    } catch (e) { this.error.set(errorMessage(e)); } finally { this.saving.set(false); }
  }
  async deposit() {
    this.saving.set(true); this.error.set(''); this.done.set('');
    try {
      const items = [...this.picked().values()].map((r) => ({ sourceType: r.sourceType, sourceId: r.sourceId }));
      const r = await firstValueFrom(this.http.post<P>(`${API}/deposits`, { date: this.f.date, treasuryId: this.f.depositBankId, items }, this.idem()));
      this.done.set(`اتسجّل إيداع ${r.count} شيك في البنك`); this.picked.set(new Map()); this.pickDir.set(''); await this.load();
    } catch (e) { this.error.set(errorMessage(e)); } finally { this.saving.set(false); }
  }
  async undeposit(r: P) {
    this.error.set(''); this.done.set('');
    try { await firstValueFrom(this.http.post(`${API}/deposits/${encodeURIComponent(r.sourceId)}/cancel`, {}, this.idem())); this.done.set(`الشيك ${r.code} رجع الخزنة`); await this.load(); } catch (e) { this.error.set(errorMessage(e)); }
  }
  async cancel(r: P) {
    const reason = window.prompt('سبب إلغاء الإشعار (3 حروف على الأقل)') ?? '';
    if (reason.trim().length < 3) return;
    this.error.set(''); this.done.set('');
    try { await firstValueFrom(this.http.post(`${API}/notices/${r.noticeId}/cancel`, { reason }, this.idem())); this.done.set(`اتلغى الإشعار ${r.noticeCode}`); await this.load(); } catch (e) { this.error.set(errorMessage(e)); }
  }
}
