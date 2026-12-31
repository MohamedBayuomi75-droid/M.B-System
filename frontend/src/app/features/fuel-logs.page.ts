import { HttpClient, HttpParams } from '@angular/common/http';
import { AskService } from '../core/ask.service';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { fmtDate } from '../core/legacy-format';
import { buildRows, exportReport } from '../core/report-export';
import { errorMessage, SessionService } from '../core/session.service';
import { DocAttachComponent } from './client-tools';
import { LegacyToast } from './legacy-toast';
import { money } from './supplier-extras.shared';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;
const PAGE = 50;

/** ضرب نصّين عشريين بدون float (6 خانات HALF_UP) — للتعبئة التلقائية للتكلفة بس؛ الحساب المعتمد على السيرفر (Money) */
export function mulDec(a: string, b: string): string {
  const parse = (s: string): bigint | null => {
    const t = String(s ?? '').trim();
    if (!/^\d+(\.\d{0,6})?$/.test(t)) return null;
    const [i, f = ''] = t.split('.');
    return BigInt(i + f.padEnd(6, '0'));
  };
  const x = parse(a), y = parse(b);
  if (x === null || y === null) return '';
  const p = x * y; const q = p / 1000000n; const r = p % 1000000n;
  const v = q + (r >= 500000n ? 1n : 0n);
  const s = v.toString().padStart(7, '0');
  return `${s.slice(0, -6)}.${s.slice(-6)}`.replace(/\.?0+$/, '') || '0';
}

/**
 * صرف الوقود (fuel) — 13م.4د، DEC-0156 م-2، بنفس شكل openFuelModal + renderEquipmentFuelTable (pages-ops.js / pages-equipment.js):
 * جدول سجلات الوقود (الأحدث أولًا) بفلتر المعدة والفترة والبحث والإجماليات، و«⛽ صرف وقود» (المعدة، التاريخ، المشروع، السائق، اللترات، الساعات،
 * سعر اللتر، التكلفة)، والحذف، وExcel. البيانات من `/api/v1/fuel` (نفس سجلات fuelLogs). التكلفة = لترات × سعر بـ Money على السيرفر.
 */
@Component({
  selector: 'app-fuel-logs',
  imports: [FormsModule, DocAttachComponent],
  template: `
    <div class="page" id="fuelPage">
      <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
        <div><h2 class="page-title" style="margin:0;">⛽ صرف الوقود</h2><p class="page-sub" style="margin:4px 0 0;">سجل الوقود المصروف للمعدات والمركبات</p></div>
        <div class="btn-row">
          <button type="button" class="btn btn-outline btn-sm" id="flExport" (click)="exportXlsx()">تصدير Excel</button>
          <button type="button" class="btn btn-outline btn-sm no-print" id="flPrint" (click)="print()">🖨️ طباعة</button>
          <button type="button" class="btn btn-primary" id="btnAddFuel" [disabled]="!d()?.can?.add" (click)="openNew()">⛽ صرف وقود</button>
        </div>
      </div>
      <div class="filters-bar">
        <select id="flFilterEq" class="input" [(ngModel)]="equipmentId" (ngModelChange)="apply()"><option value="">كل المعدات</option>@for (e of eqOptions(); track e.id) { <option [value]="e.id">{{ e.name }}</option> }</select>
        <input type="date" id="flFrom" class="input" [(ngModel)]="from" title="من" />
        <input type="date" id="flTo" class="input" [(ngModel)]="to" title="إلى" />
        <input type="search" id="flQ" class="input" placeholder="بحث باسم المعدة / المشروع..." style="min-width:180px;" [(ngModel)]="q" (keydown.enter)="apply()" />
        <button type="button" class="btn btn-outline btn-sm" id="flApply" (click)="apply()">تطبيق</button>
      </div>
      @if (error()) { <div class="alert alert-danger" id="flError">{{ error() }}</div> }
      @if (d(); as d) {
        <div class="stats-row" style="margin-bottom:12px;">
          <div class="stat-card"><div class="num" id="flCount">{{ d.totals.count }}</div><div class="lbl">سجلات</div></div>
          <div class="stat-card"><div class="num" id="flLitersTotal">{{ num(d.totals.liters) }}</div><div class="lbl">إجمالي اللترات</div></div>
          <div class="stat-card"><div class="num" id="flCostTotal">{{ money(d.totals.cost) }}</div><div class="lbl">إجمالي التكلفة</div></div>
        </div>
        <div class="table-wrap"><table class="data-table" id="flTable">
          <thead><tr><th>التاريخ</th><th>المعدة</th><th>المشروع</th><th>السائق</th><th>لتر</th><th>ساعات</th><th>التكلفة</th><th></th></tr></thead>
          <tbody>
            @for (f of rows(); track f.id) {
              <tr [attr.data-fl]="f.id">
                <td>{{ fmtDate(f.date) }}</td><td>{{ f.equipmentName }}</td><td>{{ f.project }}</td><td>{{ f.driverName }}</td>
                <td>{{ num(f.liters) }}</td><td>{{ num(f.hours) }}</td><td>{{ money(f.cost) }}</td>
                <td style="white-space:nowrap;"><app-doc-attach collection="fuelLogs" [recordId]="f.id" [canEdit]="canFiles" /> <button type="button" class="btn btn-outline btn-sm btn-del-fl" [attr.data-id]="f.id" [disabled]="!d.can.delete || busy()" (click)="del(f)">حذف</button></td>
              </tr>
            } @empty { <tr><td colspan="8" style="text-align:center;color:var(--ink-soft);padding:24px;">لا سجلات وقود — اضغط «صرف وقود»</td></tr> }
          </tbody>
        </table></div>
        @if (pages() > 1) {
          <div class="btn-row" id="flPager" style="justify-content:center;margin-top:10px;">
            <button type="button" class="btn btn-outline btn-sm" [disabled]="pg === 0" (click)="pg = pg - 1">السابق</button>
            <span style="font-weight:700;">{{ pg + 1 }} / {{ pages() }}</span>
            <button type="button" class="btn btn-outline btn-sm" [disabled]="pg >= pages() - 1" (click)="pg = pg + 1">التالي</button>
          </div>
        }
      } @else if (!error()) { <p>جاري التحميل…</p> }
    </div>

    @if (f(); as fm) {
      <div class="modal-overlay" id="flModal">
        <div class="modal" style="max-width:640px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>صرف وقود</h3><button type="button" class="modal-close" (click)="f.set(null)">×</button></div>
          <div class="modal-body"><div class="form-grid form-grid-2">
            <label>المعدة *<select class="input" id="flEq" [(ngModel)]="fm.equipmentId" (ngModelChange)="pickEq()"><option value="">— اختر —</option>@for (e of opts()?.equipment ?? []; track e.id) { <option [value]="e.id">{{ e.name }}{{ e.code ? ' — ' + e.code : '' }}</option> }</select></label>
            <label>التاريخ<input class="input" id="flDate" type="date" [(ngModel)]="fm.date" /></label>
            <label>المشروع<input class="input" id="flProject" list="flProjList" [(ngModel)]="fm.project" placeholder="اكتب أو اختر مشروعاً..." autocomplete="off" /></label>
            <datalist id="flProjList">@for (p of opts()?.projects ?? []; track p) { <option [value]="p"></option> }</datalist>
            <label>السائق<select class="input" id="flDrv" [(ngModel)]="fm.driverId"><option value="">اختياري...</option>@for (r of opts()?.drivers ?? []; track r.id) { <option [value]="r.id">{{ r.name }}</option> }</select></label>
            <label>الكمية (لتر) *<input class="input" id="flLitersIn" inputmode="decimal" [(ngModel)]="fm.liters" (ngModelChange)="recalc()" placeholder="0" /></label>
            <label>ساعات التشغيل<input class="input" id="flHours" inputmode="decimal" [(ngModel)]="fm.hours" placeholder="0" /></label>
            <label>سعر اللتر<input class="input" id="flPrice" inputmode="decimal" [(ngModel)]="fm.pricePerLiter" (ngModelChange)="recalc()" placeholder="0" /></label>
            <label>التكلفة<input class="input" id="flCost" inputmode="decimal" [(ngModel)]="fm.cost" (ngModelChange)="fm.touched = true" placeholder="0" /></label>
            <label style="grid-column:1/-1;">ملاحظات<textarea class="input" id="flNotes" rows="3" [(ngModel)]="fm.notes"></textarea></label>
          </div></div>
          <div class="modal-footer">
            <button type="button" class="btn btn-primary" id="btnSaveFl" [disabled]="busy()" (click)="save()">حفظ</button>
          </div>
        </div>
      </div>
    }`,
})
export class FuelLogsPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly ask = inject(AskService);
  private readonly session = inject(SessionService);
  readonly canFiles = this.session.can('equipment', 'edit') || this.session.can('drivers', 'edit');
  private readonly route = inject(ActivatedRoute);
  private readonly toast = new LegacyToast();
  readonly d = signal<R>(null); readonly opts = signal<R>(null); readonly error = signal(''); readonly busy = signal(false);
  readonly eqOptions = signal<R[]>([]);
  readonly f = signal<R>(null);
  equipmentId = ''; from = ''; to = ''; q = ''; pg = 0;
  fmtDate = fmtDate; money = money;
  num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: 6 }) : '0'; };

  async ngOnInit() {
    await this.load();
    if (this.route.snapshot.queryParamMap.get('add') && this.d()?.can?.add) await this.openNew();
  }
  rows() { return (this.d()?.list ?? []).slice(this.pg * PAGE, (this.pg + 1) * PAGE); }
  pages() { return Math.ceil((this.d()?.list?.length ?? 0) / PAGE); }
  apply() { this.pg = 0; void this.load(); }
  private seq = 0;
  async load() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    let p = new HttpParams().set('q', this.q);
    if (this.equipmentId) p = p.set('equipmentId', this.equipmentId);
    if (this.from) p = p.set('from', this.from);
    if (this.to) p = p.set('to', this.to);
    try {
      const r = await firstValueFrom(this.http.get<R>('/api/v1/fuel', { params: p }));
      if (my !== this.seq) return;
      this.d.set(r);
      if (!this.eqOptions().length) this.eqOptions.set([...new Map((r.list as R[]).map((x) => [x.equipmentId, { id: x.equipmentId, name: x.equipmentName }])).values()]);
    } catch (err) { if (my === this.seq) this.error.set(errorMessage(err, 'تعذر تحميل سجل الوقود')); }
  }
  async openNew() {
    try { this.opts.set(await firstValueFrom(this.http.get<R>('/api/v1/fuel/options'))); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذر التحميل')); return; }
    this.f.set({ equipmentId: '', date: this.opts().today, project: '', driverId: '', liters: '', hours: '', pricePerLiter: '', cost: '', notes: '', touched: false });
  }
  /** تغيير المعدة: سعر الوقود ومشروعها (زي flEq.onchange في القديمة) */
  pickEq() {
    const f = this.f(); const e = (this.opts()?.equipment ?? []).find((x: R) => x.id === f?.equipmentId);
    if (!f || !e) return;
    if (e.fuelPrice) f.pricePerLiter = e.fuelPrice;
    if (e.project) f.project = e.project;
    this.recalc();
  }
  /** التكلفة التلقائية = لترات × سعر (لو المستخدم ماكتبهاش بإيده) */
  recalc() { const f = this.f(); if (!f || f.touched) return; f.cost = f.pricePerLiter && f.liters ? mulDec(String(f.liters), String(f.pricePerLiter)) : ''; }
  async save() {
    const f = this.f(); if (!f) return;
    if (!f.equipmentId) { this.toast.show('اختر المعدة'); return; }
    if (!(Number(f.liters) > 0)) { this.toast.show('أدخل الكمية'); return; }
    const body: R = { equipmentId: f.equipmentId, date: f.date || undefined, project: f.project || undefined, driverId: f.driverId || undefined, liters: String(f.liters).trim(), notes: f.notes || undefined };
    if (String(f.hours).trim()) body.hours = String(f.hours).trim();
    if (String(f.pricePerLiter).trim()) body.pricePerLiter = String(f.pricePerLiter).trim();
    if (f.touched && String(f.cost).trim()) body.cost = String(f.cost).trim();
    this.busy.set(true);
    try { await firstValueFrom(this.http.post('/api/v1/fuel', body)); this.f.set(null); this.toast.show('تم تسجيل الوقود'); await this.load(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذّر الحفظ')); }
    finally { this.busy.set(false); }
  }
  async del(x: R) {
    if (!(await this.ask.confirm({ title: 'حذف سجل الوقود؟', text: `سجل يوم ${x.date ?? ''}`.trim(), ok: 'حذف', danger: true }))) return;
    this.busy.set(true);
    try { await firstValueFrom(this.http.delete(`/api/v1/fuel/${x.id}`)); this.toast.show('تم'); await this.load(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذّر الحذف')); }
    finally { this.busy.set(false); }
  }
  async exportXlsx() {
    const l = this.d()?.list ?? [];
    const head = ['التاريخ', 'المعدة', 'المشروع', 'السائق', 'لتر', 'ساعات', 'سعر اللتر', 'التكلفة'];
    try {
      const b = buildRows(head, l.map((x: R) => [x.date, x.equipmentName, x.project, x.driverName, x.liters, x.hours, x.pricePerLiter, x.cost]), [4, 5, 6, 7]);
      await exportReport({ title: 'صرف الوقود', sheet: 'الوقود', file: 'صرف-الوقود.xlsx', head, rows: b.rows, decimals: b.decimals, wide: [1, 2, 3] });
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر التصدير')); }
  }
  print() { window.print(); }
}
