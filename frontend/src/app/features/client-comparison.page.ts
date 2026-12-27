import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { errorMessage } from '../core/session.service';
import { money } from './supplier-extras.shared';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;
const API = '/api/v1/client-comparison';

/**
 * مقارنة المقايسة بالمنفّذ (13م.6ز، DEC-0156 م-4) — بدل «المقارنة» القديمة (comparison.js). قراءة بس:
 * حصر ← مقايسة ← عقد ← مستخلصات ← تحصيلات، والمقارنة بند بند (بالكود وإلا بالاسم) بحسابات Money من السيرفر.
 */
@Component({
  selector: 'app-client-comparison',
  imports: [FormsModule],
  template: `
    <div class="page" id="cmpPage">
      <h2 class="page-title" style="margin:0 0 4px;">⚖️ مقارنة المقايسة بالمنفّذ</h2>
      <p class="page-sub" style="margin:0 0 14px;">حصر ← مقايسة / عقد ← مستخلصات ← تحصيلات</p>
      @if (error()) { <div class="alert alert-danger" id="cmpError">{{ error() }}</div> }
      <div class="card" style="padding:12px;margin-bottom:12px;display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:8px;">
        <label>العميل<select class="input" id="cmpCust" [(ngModel)]="customerId" (ngModelChange)="pickCustomer()"><option value="">— اختر —</option>@for (c of o()?.customers ?? []; track c.id) { <option [value]="c.id">{{ c.name }}</option> }</select></label>
        <label>العقد<select class="input" id="cmpContract" [(ngModel)]="contractId" (ngModelChange)="run()"><option value="">— بدون —</option>@for (c of o()?.contracts ?? []; track c.id) { <option [value]="c.id">{{ c.code }} — {{ c.title }}</option> }</select></label>
        <label>الحصر<select class="input" id="cmpSurvey" [(ngModel)]="surveyId" (ngModelChange)="run()"><option value="">— بدون —</option>@for (s of o()?.surveys ?? []; track s.id) { <option [value]="s.id">{{ s.code }}</option> }</select></label>
        <label>المقايسة<select class="input" id="cmpBoq" [(ngModel)]="boqId" (ngModelChange)="run()"><option value="">— بدون —</option>@for (b of o()?.boqs ?? []; track b.id) { <option [value]="b.id">{{ b.code }}{{ b.title ? ' — ' + b.title : '' }}</option> }</select></label>
      </div>
      @if (res(); as r) {
        <div style="display:flex;gap:6px;align-items:stretch;flex-wrap:wrap;margin-bottom:12px;" id="cmpChain">
          <div class="stat-card" style="flex:1;min-width:90px;"><div class="lbl">حصر</div><b>{{ r.nodes.survey || '—' }}</b></div><span style="align-self:center;">←</span>
          <div class="stat-card" style="flex:1;min-width:90px;"><div class="lbl">مقايسة</div><b>{{ r.nodes.boq || '—' }}</b></div><span style="align-self:center;">←</span>
          <div class="stat-card" style="flex:1;min-width:90px;"><div class="lbl">عقد</div><b>{{ r.nodes.contract || '—' }}</b></div><span style="align-self:center;">←</span>
          <div class="stat-card" style="flex:1;min-width:90px;"><div class="lbl">مستخلصات</div><b id="cmpCerts">{{ r.nodes.certs }}</b></div><span style="align-self:center;">←</span>
          <div class="stat-card" style="flex:1;min-width:90px;"><div class="lbl">تحصيلات</div><b id="cmpColls">{{ r.nodes.collections }}</b></div>
        </div>
        <div class="stats-row" style="margin-bottom:12px;">
          <div class="stat-card"><div class="num" id="cmpSVal">{{ money(r.sum.sVal) }}</div><div class="lbl">قيمة الحصر</div></div>
          <div class="stat-card"><div class="num" id="cmpBVal">{{ money(r.sum.bVal) }}</div><div class="lbl">قيمة المقايسة</div></div>
          <div class="stat-card"><div class="num" id="cmpDVal">{{ money(r.sum.dVal) }}</div><div class="lbl">فرق (حصر − مقايسة)</div></div>
          @if (r.contract) { <div class="stat-card"><div class="num" id="cmpContractVal">{{ money(r.contract.currentValue) }}</div><div class="lbl">قيمة العقد</div></div> }
          @if (r.chain) {
            <div class="stat-card"><div class="num" id="cmpPayable">{{ money(r.chain.payable) }}</div><div class="lbl">مستخلصات معتمدة</div></div>
            <div class="stat-card"><div class="num" id="cmpCollected">{{ money(r.chain.collected) }}</div><div class="lbl">محصّل</div></div>
            <div class="stat-card"><div class="num" id="cmpOutstanding">{{ money(r.chain.outstanding) }}</div><div class="lbl">متبقي</div></div>
            <div class="stat-card"><div class="num" id="cmpRetained">{{ money(r.chain.retained) }}</div><div class="lbl">محتجز</div></div>
          }
        </div>
        <div class="table-wrap"><table class="data-table" id="cmpTable">
          <thead><tr><th>كود</th><th>البند</th><th>كمية حصر</th><th>قيمة حصر</th><th>كمية مقايسة</th><th>قيمة مقايسة</th><th>فرق كمية</th><th>فرق قيمة</th><th>الحالة</th></tr></thead>
          <tbody>
            @for (x of r.rows; track x.key) {
              <tr [style.background]="x.state !== 'مطابق' ? 'rgba(217,119,6,.07)' : ''" [attr.data-key]="x.key">
                <td>{{ x.code }}</td><td>{{ x.label }}</td><td>{{ x.sQty }}</td><td>{{ money(x.sVal) }}</td><td>{{ x.bQty }}</td><td>{{ money(x.bVal) }}</td><td>{{ x.dQty }}</td><td>{{ money(x.dVal) }}</td><td class="cmp-state">{{ x.state }}</td>
              </tr>
            } @empty { <tr><td colspan="9" style="text-align:center;color:var(--ink-soft);padding:24px;">اختر حصر و/أو مقايسة للمقارنة</td></tr> }
          </tbody>
        </table></div>
      }
    </div>`,
})
export class ClientComparisonPage implements OnInit {
  private readonly http = inject(HttpClient);
  readonly o = signal<R>(null); readonly res = signal<R>(null); readonly error = signal('');
  customerId = ''; contractId = ''; surveyId = ''; boqId = '';
  money = money;

  async ngOnInit() {
    try { this.o.set(await firstValueFrom(this.http.get<R>(`${API}/options`))); } catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل المقارنة')); }
  }
  private optSeq = 0;
  async pickCustomer() {
    const my = ++this.optSeq; this.seq++; // رد متأخر من عميل سابق مايكتبش فوق الأحدث
    this.contractId = ''; this.surveyId = ''; this.boqId = ''; this.res.set(null); this.error.set('');
    try { const o = await firstValueFrom(this.http.get<R>(`${API}/options`, { params: this.customerId ? new HttpParams().set('customerId', this.customerId) : undefined })); if (my === this.optSeq) this.o.set(o); }
    catch (err) { if (my === this.optSeq) this.error.set(errorMessage(err, 'تعذر تحميل بيانات العميل')); }
  }
  private seq = 0;
  async run() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.error.set('');
    if (!this.contractId && !this.surveyId && !this.boqId) { this.res.set(null); return; }
    let p = new HttpParams();
    if (this.contractId) p = p.set('contractId', this.contractId);
    if (this.surveyId) p = p.set('surveyId', this.surveyId);
    if (this.boqId) p = p.set('boqId', this.boqId);
    try { const d = await firstValueFrom(this.http.get<R>(API, { params: p })); if (my === this.seq) this.res.set(d); } catch (err) { if (my === this.seq) this.error.set(errorMessage(err, 'تعذرت المقارنة')); }
  }
}
