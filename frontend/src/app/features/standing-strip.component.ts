import { NgTemplateOutlet } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { Params, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { fmtDate } from '../core/legacy-format';
import { formatMoney } from '../core/money';
import { countText } from '../core/open-parties';
import { amountOf, cash } from '../core/pay-check';
import { errorMessage, SessionService } from '../core/session.service';

interface Total { total: string; held: string }
interface Pending { count: number; total: string }
interface Standing { month: string; asOf: string; receivable: Total | null; payable: Total | null; net: string | null; cheques: { in: Pending; out: Pending }; waiting: { count: number; in: string; out: string } }

/**
 * المركز الكلي فوق تبويبات «الذمم والمدفوعات»: إجمالي لنا، وإجمالي علينا، والصافي، والشيكات اللي لسه تحت التحصيل أو الصرف، والحركات المستنية اعتماد.
 * الأرقام من السيرفر بنفس شهر الصفحة، وكل مستخدم بيشوف اللي ليه صلاحية عليه بس. والضغط على الرقم بيفتح تفاصيله.
 */
@Component({
  selector: 'app-standing-strip',
  imports: [NgTemplateOutlet, RouterLink],
  styles: [`
    .st { margin:0 0 14px; } .st-asof { margin:0 0 6px; font-size:12.5px; color:#57513f; }
    .st-row { display:flex; flex-wrap:wrap; gap:1px; border:1px solid #d8cdaf; border-radius:16px; overflow:hidden; background:#e8dfc8; }
    .st-cell { display:flex; flex:1 1 190px; flex-direction:column; align-items:flex-start; gap:3px; box-sizing:border-box; min-width:0; min-height:84px; padding:12px 16px; border:0; background:#fffdf7; font:inherit; color:inherit; text-align:start; text-decoration:none; }
    a.st-cell, button.st-cell { cursor:pointer; } a.st-cell:hover, button.st-cell:hover { background:#faf5e6; } .st-cell:focus-visible { outline:2px solid #8f6d12; outline-offset:-2px; }
    .st-cell span { font-size:13px; font-weight:700; color:#6b6555; } .st-cell b { font-size:20px; line-height:1.3; font-variant-numeric:tabular-nums; } .st-cell small { font-size:12.5px; color:#57513f; font-variant-numeric:tabular-nums; }
    .st-in b { color:#1d6b34; } .st-out b { color:#9b2c2c; }
    @media (max-width:640px) { .st-cell { flex-basis:calc(50% - 1px); min-height:0; padding:10px 12px; } .st-cell b { font-size:17px; } }
  `],
  template: `
    @if (error()) { <div class="alert alert-error" role="alert" id="stError">{{ error() }}</div> }
    @else {
      <section class="st" id="standing" aria-label="المركز الكلي">
        <p class="st-asof" id="stAsOf">{{ asOf() }}</p>
        <div class="st-row">
          @if (shown().receivable; as x) { <button type="button" class="st-cell st-in" id="stIn" (click)="go.emit({ tab: 'receivable' })"><span>إجمالي لنا</span>&ngsp;<b>{{ num(x.total) }}</b>@if (some(x.held)) {&ngsp;<small>منه محتجز ضمان {{ num(x.held) }}</small> }</button> }
          @if (shown().payable; as x) { <button type="button" class="st-cell st-out" id="stOut" (click)="go.emit({ tab: 'payable' })"><span>إجمالي علينا</span>&ngsp;<b>{{ num(x.total) }}</b>@if (some(x.held)) {&ngsp;<small>منه محتجز ضمان {{ num(x.held) }}</small> }</button> }
          @if (shown().net; as n) { <div class="st-cell" id="stNet"><span>الصافي</span>&ngsp;<b>{{ net(n) }}</b>@if (netText(n); as t) {&ngsp;<small>{{ t }}</small> }</div> }
          @if (treasury) { <a class="st-cell" id="stCheques" routerLink="/accounting/treasury" [queryParams]="{ tab: 'cheques' }"><ng-container [ngTemplateOutlet]="cheques" /></a> }
          @else { <button type="button" class="st-cell" id="stCheques" (click)="go.emit({ tab: 'log', status: 'pending' })"><ng-container [ngTemplateOutlet]="cheques" /></button> }
          <button type="button" class="st-cell" id="stWaiting" (click)="go.emit({ tab: 'log', status: 'waiting' })"><span>بانتظار الاعتماد</span>
            @if (current(); as d) {
              @if (d.waiting.count) {&ngsp;<b>{{ count(d.waiting.count) }}</b>@if (some(d.waiting.in)) {&ngsp;<small>مقبوضات {{ money(d.waiting.in) }}</small> }@if (some(d.waiting.out)) {&ngsp;<small>مدفوعات {{ money(d.waiting.out) }}</small> } } @else {&ngsp;<small>مفيش</small> }
            } @else {&ngsp;<b>…</b> }</button>
        </div>
      </section>
    }
    <ng-template #cheques><span>شيكات معلّقة</span>
      @if (current(); as d) {
        @if (d.cheques.in.count) {&ngsp;<small>واردة تحت التحصيل ({{ d.cheques.in.count }}) <strong>{{ money(d.cheques.in.total) }}</strong></small> }
        @if (d.cheques.out.count) {&ngsp;<small>صادرة تحت الصرف ({{ d.cheques.out.count }}) <strong>{{ money(d.cheques.out.total) }}</strong></small> }
        @if (!d.cheques.in.count && !d.cheques.out.count) {&ngsp;<small>مفيش</small> }
      } @else {&ngsp;<b>…</b> }</ng-template>`,
})
export class StandingStripComponent {
  private readonly http = inject(HttpClient);
  /** شهر الصفحة؛ فاضي = آخر شهر */
  readonly month = input('');
  readonly go = output<Params>();
  readonly treasury = inject(SessionService).can('gl.treasury');
  readonly money = formatMoney;
  readonly error = signal('');
  private readonly data = signal<Standing | null>(null);
  /** أرقام شهر ماتظهرش والصفحة على شهر تاني؛ والخانات نفسها بتفضل مكانها */
  readonly current = computed(() => { const d = this.data(); return d && (!this.month() || d.month === this.month()) ? d : null; });
  readonly shown = computed(() => { const d = this.data(); return d ?? { receivable: null, payable: null, net: null }; });
  readonly asOf = computed(() => { const d = this.current(); return d ? `المركز لحد ${fmtDate(d.asOf)}${d.net === null ? ' (اللي ليك صلاحية عليه بس)' : ''}` : 'المركز …'; });
  num(v: string): string { return this.current() ? formatMoney(v) : '…'; }
  some(v: string): boolean { return !!this.current() && amountOf(v) > 0n; }
  net(v: string): string { const n = amountOf(v); return this.current() ? cash(n < 0n ? -n : n) : '…'; }
  netText(v: string): string { const n = this.current() ? amountOf(v) : 0n; return n > 0n ? 'لصالح الشركة' : n < 0n ? 'علينا أكتر من اللي لنا' : ''; }
  count(n: number): string { return countText(n, ['حركة', 'حركتين', 'حركات']); }

  /** طلب واحد في المرة: اللي بعده بيستناه ويشوف لسه محتاج يسأل ولا لأ، فآخر شهر مابيتطلبش مرتين (باسمه وبـ last) */
  private job: Promise<void> = Promise.resolve();
  constructor() { effect(() => { this.month(); untracked(() => { this.job = this.job.then(() => (this.current() ? undefined : this.fetch())); }); }); }
  /** بعد أي دفع أو تحصيل */
  load(): Promise<void> { return (this.job = this.job.then(() => this.fetch())); }
  private async fetch(): Promise<void> {
    try { this.data.set(await firstValueFrom(this.http.get<Standing>(`/api/v1/gl/open-items/standing?month=${this.month() || 'last'}`))); this.error.set(''); }
    catch (err) { this.data.set(null); this.error.set(errorMessage(err, 'تعذّر تحميل المركز الكلي')); }
  }
}
