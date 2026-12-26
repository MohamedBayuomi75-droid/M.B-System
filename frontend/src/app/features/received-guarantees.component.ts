import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { fmtDate } from '../core/legacy-format';
import { formatCost } from '../core/money';
import { errorMessage } from '../core/session.service';
import { loadTreasuryOptions, TreasuryOption } from '../core/treasury-options';
import { ASSET_FORM_STYLES, askReason, dateText, idem, nameChoices, pickFile, todayIso, treasuryChoices, uploadFor } from './asset-forms.shared';
import { DocAttachComponent, PageToolsComponent, ToolsSpec } from './client-tools';
import { LegacyToast } from './legacy-toast';
import { MbSelectComponent } from './mb-select.component';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;
const API = '/api/v1/received-guarantees';

/** خطابات الضمان الواردة من مقاولي الباطن والموردين: متابعة وتنبيهات من غير قيود، إلا لو الخطاب اتسيّل لصالحنا */
@Component({
  selector: 'app-received-guarantees',
  imports: [FormsModule, DocAttachComponent, PageToolsComponent, MbSelectComponent],
  styles: [ASSET_FORM_STYLES],
  template: `
    <div id="rgPage">
      @if (error()) { <div class="alert alert-danger" id="rgError">{{ error() }}</div> }
      @if (data(); as d) {
        <div class="stats-row" style="margin-bottom:12px;" data-cu="1">
          <div class="stat-card"><div class="num" id="rgLive">{{ money(d.totals.live) }}</div><div class="lbl">سارية ({{ d.totals.liveCount }})</div></div>
          <div class="stat-card"><div class="num" id="rgSoon">{{ d.totals.soon }}</div><div class="lbl">تنتهي خلال 30 يوم</div></div>
          <div class="stat-card debt"><div class="num" id="rgExpired">{{ money(d.totals.expired) }}</div><div class="lbl">منتهية ({{ d.totals.expiredCount }})</div></div>
          <div class="stat-card"><div class="num" id="rgLiq">{{ money(d.totals.liquidated) }}</div><div class="lbl">اتسيّلت لصالحنا</div></div>
        </div>
        <div class="filters-bar">
          <input type="search" class="input" id="rgQ" placeholder="بحث بالكود أو الطرف أو رقم الخطاب…" [ngModel]="q()" (ngModelChange)="q.set($event)" />
          <select class="input" id="rgStatus" [ngModel]="status()" (ngModelChange)="status.set($event)"><option value="">كل الحالات</option>@for (s of statuses; track s) { <option [value]="s">{{ s }}</option> }</select>
          <app-page-tools [spec]="toolsSpec()" />
          <button type="button" class="btn btn-primary" id="btnNewRg" [disabled]="!o()?.can?.add" (click)="openNew()">+ خطاب وارد</button>
        </div>
        <div class="table-wrap"><table class="data-table" id="rgTable">
          <thead><tr><th>الكود</th><th>من</th><th>النوع</th><th>المشروع</th><th>رقم الخطاب / البنك</th><th>المبلغ</th><th>الإصدار</th><th>الانتهاء</th><th>الحالة</th><th></th></tr></thead>
          <tbody>
            @for (g of rows(); track g.id) {
              <tr [attr.data-rg]="g.id"><td>{{ g.code }}</td><td>{{ g.partyName || '—' }}<div style="font-size:.8em;color:var(--ink-soft);">{{ g.partyTypeLabel }}</div></td><td>{{ g.type }}</td><td>{{ g.projectName || '—' }}</td><td>{{ g.letterNo || '—' }}<div style="font-size:.8em;color:var(--ink-soft);">{{ g.bank }}</div></td>
                <td><b>{{ money(g.amount) }}</b></td><td>{{ fmtDate(g.issueDate) }}</td><td>{{ g.expiryDate ? fmtDate(g.expiryDate) : '—' }}@if (g.daysLeft !== null && g.daysLeft >= 0 && g.daysLeft <= 30) { <small style="color:#d97706;"> (باقي {{ g.daysLeft }} يوم)</small> }</td><td class="rg-st">{{ g.effectiveStatus }}</td>
                <td><div class="fa-acts">
                  <app-doc-attach collection="received-guarantees" [recordId]="g.id" [canEdit]="!!o()?.can?.edit && g.status !== 'ملغي'" />
                  @if (g.status === 'ساري' && !g.pendingEvent && o()?.can?.edit) {
                    <button type="button" class="btn btn-outline btn-sm rg-edit" (click)="openEdit(g)">تعديل</button>
                    <button type="button" class="btn btn-outline btn-sm rg-renew" (click)="openAction(g, 'renew')">تمديد</button>
                    <button type="button" class="btn btn-outline btn-sm rg-return" (click)="openAction(g, 'return')">رد الخطاب</button>
                    <button type="button" class="btn btn-outline btn-sm rg-liquidate" (click)="openAction(g, 'liquidate')">تسييل لصالحنا</button>
                    <button type="button" class="btn btn-outline btn-sm rg-cancel" [disabled]="busy()" (click)="cancel(g)">إلغاء</button>
                  }
                </div>
                @if (g.pendingEvent; as e) { <div class="fa-wait"><span>تسييل {{ money(e.extra) }} بانتظار الاعتماد — {{ e.treasuryName }}</span><div class="fa-acts">
                  @if (e.can.approve) { <button type="button" class="btn btn-primary btn-sm ge-approve" [disabled]="busy()" (click)="decide(e, 'approve')">اعتماد</button> }
                  @if (e.can.reject) { <button type="button" class="btn btn-outline btn-sm ge-reject" [disabled]="busy()" (click)="decide(e, 'reject')">رفض</button> }
                  @if (e.can.cancel) { <button type="button" class="btn btn-outline btn-sm ge-cancel" [disabled]="busy()" (click)="decide(e, 'cancel')">إلغاء الحركة</button> }
                </div></div> }
                @if (g.status === 'مسيَّل' && o()?.can?.edit) { <div class="fa-acts" style="margin-top:6px;"><button type="button" class="btn btn-outline btn-sm rg-undo" [disabled]="busy()" (click)="undo(g)">إلغاء التسييل</button></div> }
                </td></tr>
            } @empty { <tr><td colspan="10" style="text-align:center;color:var(--ink-soft);padding:24px;">لا توجد خطابات واردة</td></tr> }
          </tbody>
        </table></div>
      } @else if (!error()) { <p>جاري التحميل…</p> }
    </div>

    @if (f(); as fm) {
      <div class="modal-overlay" id="rgModal" (click)="f.set(null)">
        <div class="modal" style="max-width:860px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>{{ fm.id ? 'تعديل ' + fm.code : 'خطاب ضمان وارد' }}</h3><button type="button" class="modal-close" (click)="f.set(null)">×</button></div>
          <div class="modal-body">
            <div class="form-grid gx-row">
              <label class="gx-f">من *<select class="input" id="rgfKind" [(ngModel)]="fm.partyType" (ngModelChange)="fm.partyId = ''" [disabled]="!!fm.id"><option value="subcontractor">مقاول باطن</option><option value="supplier">مورد</option></select></label>
              <div class="gx-f"><span>{{ fm.partyType === 'supplier' ? 'المورد' : 'مقاول الباطن' }} *</span><mb-select inputId="rgfParty" [search]="true" ariaLabel="الطرف" placeholder="اختر الطرف" [options]="fm.partyType === 'supplier' ? suppliers() : subs()" [(ngModel)]="fm.partyId" [disabled]="!!fm.id" /></div>
              <div class="gx-f"><span>المشروع</span><mb-select inputId="rgfProj" [search]="true" ariaLabel="المشروع" [options]="projects()" [(ngModel)]="fm.projectId" /></div>
            </div>
            <div class="form-grid gx-row">
              <label class="gx-f">النوع *<select class="input" id="rgfType" [(ngModel)]="fm.type">@for (t of o()?.types ?? []; track t) { <option [value]="t">{{ t }}</option> }</select></label>
              <label class="gx-f">رقم الخطاب<input class="input" id="rgfLetter" [(ngModel)]="fm.letterNo" /></label>
              <label class="gx-f">البنك المصدر<input class="input" id="rgfBank" [(ngModel)]="fm.bank" /></label>
            </div>
            <div class="form-grid gx-row">
              <label class="gx-f">المبلغ *<input class="input" id="rgfAmount" type="number" min="0" step="any" [(ngModel)]="fm.amount" /></label>
              <label class="gx-f">تاريخ الإصدار *<input class="input gx-date" id="rgfIssue" type="date" [attr.data-text]="dateText(fm.issueDate)" [(ngModel)]="fm.issueDate" /></label>
              <label class="gx-f">تاريخ الانتهاء<input class="input gx-date" id="rgfExpiry" type="date" [attr.data-text]="dateText(fm.expiryDate)" [(ngModel)]="fm.expiryDate" /></label>
            </div>
            <div class="form-grid gx-row">
              <label class="gx-f">ملاحظات<input class="input" id="rgfNotes" [(ngModel)]="fm.notes" /></label>
              @if (!fm.id) { <div class="gx-f"><span>صورة الخطاب</span><div class="gx-amt"><label class="btn btn-outline btn-sm" style="margin:0;display:inline-flex;flex-direction:row;">📎 اختيار ملف<input type="file" id="rgfFile" hidden accept=".pdf,.jpg,.jpeg,.png,.docx,.xlsx" (change)="pickFile(fm, $event)" /></label><small>{{ fm.file?.name || 'لم يتم اختيار ملف' }}</small></div></div> }
            </div>
            <p class="page-sub gx-hint">سجل متابعة بس: مابيعملش قيد ومابيأثرش على الخزنة، إلا لو سيّلت الخطاب لصالح الشركة.</p>
          </div>
          <div class="modal-footer"><button type="button" class="btn btn-outline" (click)="f.set(null)">إلغاء</button><button type="button" class="btn btn-primary" id="btnSaveRg" [disabled]="busy()" (click)="save()">حفظ</button></div>
        </div>
      </div>
    }
    @if (act(); as a) {
      <div class="modal-overlay" id="rgActModal" (click)="act.set(null)">
        <div class="modal" style="max-width:720px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>{{ a.title }} — {{ a.g.code }}</h3><button type="button" class="modal-close" (click)="act.set(null)">×</button></div>
          <div class="modal-body">
            <div class="form-grid gx-row">
              <label class="gx-f">{{ a.kind === 'renew' ? 'تاريخ الانتهاء الجديد' : 'التاريخ' }} *<input class="input gx-date" id="rgaDate" type="date" [attr.data-text]="dateText(a.date)" [(ngModel)]="a.date" /></label>
              @if (a.kind === 'liquidate') {
                <label class="gx-f">المبلغ المحصّل *<input class="input" id="rgaAmount" type="number" min="0" step="any" [(ngModel)]="a.amount" /></label>
                <div class="gx-f"><span>الخزنة / البنك المستلم (المتاح) *</span><mb-select inputId="rgaTr" [search]="true" ariaLabel="الخزنة أو البنك" placeholder="اختر الخزنة أو البنك" [options]="treasuries()" [(ngModel)]="a.treasuryId" /></div>
                <label class="gx-f">حساب الإيراد<select class="input" id="rgaAcc" [(ngModel)]="a.accountKey">@for (x of o()?.incomeAccounts ?? []; track x.key) { <option [value]="x.key">{{ x.label }}</option> }</select></label>
              }
            </div>
            <label class="gx-f">ملاحظات<input class="input" id="rgaNote" [(ngModel)]="a.note" /></label>
          </div>
          <div class="modal-footer"><button type="button" class="btn btn-outline" (click)="act.set(null)">إلغاء</button><button type="button" class="btn btn-primary" id="btnRgAct" [disabled]="busy()" (click)="runAction()">تأكيد</button></div>
        </div>
      </div>
    }`,
})
export class ReceivedGuaranteesComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly toast = new LegacyToast();
  readonly data = signal<R>(null); readonly o = signal<R>(null); readonly tr = signal<TreasuryOption[]>([]); readonly f = signal<R>(null); readonly act = signal<R>(null);
  readonly error = signal(''); readonly busy = signal(false); readonly q = signal(''); readonly status = signal('');
  readonly statuses = ['ساري', 'قرب الانتهاء', 'منتهي', 'مردود', 'مسيَّل', 'ملغي'];
  money = formatCost; fmtDate = fmtDate; dateText = dateText; pickFile = pickFile;
  readonly suppliers = computed(() => nameChoices(this.o()?.suppliers)); readonly subs = computed(() => nameChoices(this.o()?.subcontractors)); readonly projects = computed(() => nameChoices(this.o()?.projects, '— بدون —')); readonly treasuries = computed(() => treasuryChoices(this.tr()));
  readonly rows = computed<R[]>(() => {
    const q = this.q().trim().toLowerCase(), s = this.status();
    return (this.data()?.items ?? []).filter((g: R) => (!s || (s === 'قرب الانتهاء' ? g.daysLeft !== null && g.daysLeft >= 0 && g.daysLeft <= 30 : g.effectiveStatus === s)) && (!q || [g.code, g.partyName, g.letterNo, g.bank, g.projectName].some((v) => String(v ?? '').toLowerCase().includes(q))));
  });

  async ngOnInit() { try { this.o.set(await firstValueFrom(this.http.get<R>(`${API}/options`))); } catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل الخطابات')); return; } await this.load(); }
  async load() {
    void loadTreasuryOptions(this.http).then((r) => this.tr.set(r));
    try { this.data.set(await firstValueFrom(this.http.get<R>(API))); this.error.set(''); } catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل الخطابات')); }
  }
  private async run(job: () => Promise<unknown>, okText: string, fail: string): Promise<boolean> {
    this.busy.set(true);
    try { await job(); this.toast.show(okText); await this.load(); return true; } catch (err) { this.toast.show(errorMessage(err, fail)); return false; } finally { this.busy.set(false); }
  }
  openNew() { this.f.set({ partyType: 'subcontractor', partyId: '', projectId: '', type: this.o()?.types?.[0], letterNo: '', bank: '', amount: '', issueDate: todayIso(), expiryDate: '', notes: '', file: null }); }
  openEdit(g: R) { this.f.set({ ...g, projectId: g.projectId ?? '', letterNo: g.letterNo ?? '', bank: g.bank ?? '', expiryDate: g.expiryDate ?? '', notes: g.notes ?? '', file: null }); }
  async save() {
    const f = this.f(), str = (v: unknown) => String(v ?? '').trim();
    if (!f.partyId) { this.toast.show('اختر الطرف'); return; }
    if (!str(f.amount)) { this.toast.show('أدخل المبلغ'); return; }
    const body: R = { type: f.type, amount: str(f.amount), issueDate: f.issueDate, projectId: f.projectId, letterNo: str(f.letterNo), bank: str(f.bank), notes: str(f.notes), ...(f.expiryDate ? { expiryDate: f.expiryDate } : {}) };
    const ok = await this.run(async () => {
      const r: R = await firstValueFrom(f.id ? this.http.patch(`${API}/${f.id}`, { ...body, rev: f.rev }) : this.http.post(API, { ...body, partyType: f.partyType, partyId: f.partyId }, idem()));
      if (f.file) await uploadFor(this.http, 'received-guarantees', r.id, f.file).catch((err) => this.toast.show('الخطاب اتحفظ، لكن ' + errorMessage(err, 'المرفق ماترفعش')));
    }, 'تم الحفظ', 'تعذّر الحفظ');
    if (ok) this.f.set(null);
  }
  openAction(g: R, kind: 'renew' | 'return' | 'liquidate') { this.act.set({ g, kind, title: { renew: 'تمديد', return: 'رد الخطاب لصاحبه', liquidate: 'تسييل لصالح الشركة' }[kind], date: kind === 'renew' ? '' : todayIso(), amount: g.amount.replace(/\.?0+$/, ''), treasuryId: '', accountKey: 'income.compensation', note: '' }); }
  async runAction() {
    const a = this.act(), note = String(a.note).trim();
    if (!a.date) { this.toast.show('حدد التاريخ'); return; }
    if (a.kind === 'liquidate' && !a.treasuryId) { this.toast.show('اختر الخزنة أو البنك'); return; }
    const body: R = { rev: a.g.rev, ...(note ? { note } : {}), ...(a.kind === 'renew' ? { newExpiry: a.date } : { date: a.date }), ...(a.kind === 'liquidate' ? { amount: String(a.amount ?? ''), treasuryId: a.treasuryId, accountKey: a.accountKey } : {}) };
    if (await this.run(() => firstValueFrom(this.http.post(`${API}/${a.g.id}/${a.kind}`, body, idem())), a.kind === 'liquidate' ? 'اتسجّل التسييل وبانتظار الاعتماد' : 'تم', 'تعذّر التنفيذ')) this.act.set(null);
  }
  async decide(e: R, verb: 'approve' | 'reject' | 'cancel') {
    const body: R = { rev: e.rev };
    if (verb !== 'approve') { const why = askReason(verb === 'reject' ? 'سبب الرفض؟' : 'سبب إلغاء الحركة؟'); if (why === null) return; body.reason = why; }
    await this.run(() => firstValueFrom(this.http.post(`/api/v1/guarantee-events/${e.id}/${verb}`, body, idem())), 'تم', 'العملية ماتمّتش');
  }
  /** إلغاء تسييل معتمد: قيد عكسي والخطاب يرجع ساري */
  async undo(g: R) {
    const d: R = await firstValueFrom(this.http.get<R>(`${API}/${g.id}`)).catch(() => null), e = d?.events?.find((x: R) => x.kind === 'liquidate' && x.status === 'معتمد');
    if (!e?.can?.cancel) { this.toast.show('إلغاء حركة معتمدة محتاج صلاحية «إلغاء»'); return; }
    await this.decide(e, 'cancel');
  }
  async cancel(g: R) { const reason = askReason('سبب إلغاء الخطاب؟'); if (reason === null) return; await this.run(() => firstValueFrom(this.http.post(`${API}/${g.id}/cancel`, { rev: g.rev, reason }, idem())), 'تم الإلغاء', 'تعذّر الإلغاء'); }
  toolsSpec = (): ToolsSpec => ({ title: 'خطابات الضمان الواردة', file: 'خطابات-الضمان-الواردة.xlsx', head: ['الكود', 'الطرف', 'النوع', 'المشروع', 'رقم الخطاب', 'البنك', 'المبلغ', 'الإصدار', 'الانتهاء', 'الحالة'], numCols: [6],
    rows: this.rows().map((g: R) => [g.code, g.partyName ?? '', g.type, g.projectName ?? '', g.letterNo ?? '', g.bank ?? '', g.amount, g.issueDate, g.expiryDate ?? '', g.effectiveStatus]) });
}
