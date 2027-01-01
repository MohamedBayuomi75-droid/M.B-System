import { HttpClient } from '@angular/common/http';
import { Component, computed, effect, inject, input, output, signal, untracked, WritableSignal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { PERSON_KINDS } from '../core/dues-month';
import { fmtDate } from '../core/legacy-format';
import { formatMoney } from '../core/money';
import { payExtra, rounded } from '../core/pay-check';
import { LogRow, stateText } from '../core/payment-paper';
import { errorMessage } from '../core/session.service';
import type { ToolsSpec } from './client-tools';
import { PAY_CARDS } from './pay-styles';
import { PaymentViewComponent } from './payment-view.component';

interface Named { id: string; name: string }
interface Data { rows: LogRow[]; count: number; page: number; pages: number; totals: { in: string; out: string; net: string; pendingIn: string; pendingOut: string; fees: string }; parts: { id: string; label: string }[]; treasuries: Named[]; projects: Named[] }
/** اللي السجل بيبدأ عليه من الرابط: فلاتره، وطرف واحد («نوع:رقم»)، وحركة تتفتح ورقتها على طول («نوع:رقم») */
export interface LogStart { part?: string; partyType?: string; party?: string; method?: string; status?: string; from?: string; to?: string; show?: string }
const METHODS = ['نقدي', 'تحويل بنكي', 'شيك', 'دفعة مقدمة'];
const STATES = [{ id: '', label: 'السارية' }, { id: 'pending', label: 'شيكات لسه ما اتصرفتش' }, { id: 'bounced', label: 'شيكات مرتدة' }, { id: 'waiting', label: 'بانتظار الاعتماد' }, { id: 'cancelled', label: 'الملغية' }];
const NONE = { q: '', direction: '', part: '', partyType: '', party: '', method: '', treasury: '', project: '', status: '', from: '', to: '' };
/** القوايم اللي مفيش فلوس اتحركت فيها: عددها بس، من غير إجماليات (واحد، اتنين، من 3 لـ 10، وأكتر) */
const OUTSIDE: Record<string, { words: readonly [string, string, string, string]; until?: string }> = {
  cancelled: { words: ['حركة ملغية واحدة', 'حركتين ملغيتين', 'حركات ملغية', 'حركة ملغية'] },
  bounced: { words: ['شيك مرتد واحد', 'شيكين مرتدين', 'شيكات مرتدة', 'شيك مرتد'] },
  waiting: { words: ['مستند واحد بانتظار الاعتماد', 'مستندين بانتظار الاعتماد', 'مستندات بانتظار الاعتماد', 'مستند بانتظار الاعتماد'], until: ' لحد ما يتعتمد من صفحته: «عرض» وبعدها «فتح المستند في صفحته»' },
};

/**
 * سجل المدفوعات والمقبوضات: كل فلوس دخلت أو خرجت من مستندات الأقسام في مكان واحد. «عرض» بيفتح ورقة الحركة بمرفقاتها وطباعتها، و«إلغاء» بسبب للي ينفع يتلغي.
 * الأرقام والصلاحيات من السيرفر. الملغية والمرتدة والمستنية الاعتماد كل واحدة قايمة لوحدها، وبرّه الإجماليات.
 */
@Component({
  selector: 'app-payments-log',
  imports: [FormsModule, PaymentViewComponent],
  template: `
    <div class="pl-flt no-print" id="plFilters">
      <label class="pl-q">بحث <input class="input" type="search" id="plQ" placeholder="الطرف أو رقم المستند أو الشيك" [(ngModel)]="f.q" (ngModelChange)="search()"></label>
      <label>النوع <select class="input" id="plDir" [(ngModel)]="f.direction" (ngModelChange)="load()"><option value="">صرف وقبض</option><option value="out">صرف</option><option value="in">قبض</option></select></label>
      @if (kinds().length > 1) { <label>نوع الجهة <select class="input" id="plPart" [ngModel]="f.partyType ? f.part + ':' + f.partyType : f.part" (ngModelChange)="ofKind($event)"><option value="">كل الجهات</option>@for (k of kinds(); track k.id) { <option [value]="k.id">{{ k.label }}</option> }</select></label> }
      <label>طريقة الدفع <select class="input" id="plMethod" [(ngModel)]="f.method" (ngModelChange)="load()"><option value="">كل طرق الدفع</option>@for (m of methods; track m) { <option [value]="m">{{ m }}</option> }</select></label>
      <label>الخزنة / البنك <select class="input" id="plTreasury" [(ngModel)]="f.treasury" (ngModelChange)="load()"><option value="">كل الخزن والبنوك</option>@for (t of treasuries(); track t.id) { <option [value]="t.id">{{ t.name }}</option> }</select></label>
      <label>المشروع <select class="input" id="plProject" [(ngModel)]="f.project" (ngModelChange)="load()"><option value="">كل المشروعات</option>@for (p of projects(); track p.id) { <option [value]="p.id">{{ p.name }}</option> }</select></label>
      <label>الحالة <select class="input" id="plStatus" [(ngModel)]="f.status" (ngModelChange)="load()">@for (s of states; track s.id) { <option [value]="s.id">{{ s.label }}</option> }</select></label>
      <label>من <input class="input" type="date" id="plFrom" [(ngModel)]="f.from" (ngModelChange)="load()"></label>
      <label>إلى <input class="input" type="date" id="plTo" [(ngModel)]="f.to" (ngModelChange)="load()"></label>
    </div>
    @if (f.party) { <p class="pl-one no-print"><span class="pl-party" id="plParty">حركات {{ data()?.rows?.[0]?.partyName || 'الطرف ده' }} بس&ngsp;<button type="button" id="plPartyClear" aria-label="كل الأطراف" (click)="f.party = ''; load()">×</button></span></p> }
    @if (error()) { <div class="alert alert-error" role="alert" id="plError">{{ error() }}</div> }
    @if (done()) { <p class="pl-done" role="status" id="plDone">{{ done() }}</p> }
    @if (data(); as d) {
      @if (outside()) { @if (note(); as t) { <p class="pl-note" id="plNote">{{ t }}</p> } }
      @else {
        <div class="stats-row pl-cards" id="plCards">
          <div class="stat-card"><div class="num" data-cu="1" id="plIn">{{ money(d.totals.in) }}</div><div class="lbl">مقبوضات (دخلت لنا)</div>@if (some(d.totals.pendingIn)) { <div class="stat-note" id="plPendIn">منها {{ money(d.totals.pendingIn) }} شيكات لسه ما اتحصّلتش</div> }</div>
          <div class="stat-card debt"><div class="num" data-cu="1" id="plOut">{{ money(d.totals.out) }}</div><div class="lbl">مدفوعات (خرجت مننا)</div>@if (some(d.totals.pendingOut)) { <div class="stat-note" id="plPendOut">منها {{ money(d.totals.pendingOut) }} شيكات لسه ما اتصرفتش</div> }@if (some(d.totals.fees)) { <div class="stat-note" id="plFees">غير {{ money(d.totals.fees) }} عمولات بنكية</div> }</div>
          <div class="stat-card stat-key"><div class="num" data-cu="1" id="plNet">{{ money(d.totals.net) }}</div><div class="lbl">الصافي</div></div>
          <div class="stat-card"><div class="num" data-cu="1" id="plCount">{{ d.count.toLocaleString('en-US') }}</div><div class="lbl">عدد الحركات</div></div>
        </div>
      }
      <div class="table-wrap"><table class="data-table pay-cards" id="plTable">
        <thead><tr><th>المستند</th><th>التاريخ</th><th>الطرف</th><th>النوع</th><th>طريقة الدفع</th><th>المرجع / البيان</th><th>مقبوض</th><th>مدفوع</th><th>الحالة</th><th></th></tr></thead>
        <tbody>
          @for (r of d.rows; track r.sourceType + r.sourceId) {
            <tr [attr.data-src]="r.sourceType" [attr.data-id]="r.sourceId" [class.pl-off]="r.state === 'bounced' || r.state === 'cancelled'">
              <td class="pl-code">{{ r.code || '—' }}</td><td>{{ fmtDate(r.date) || '—' }}</td><td>{{ r.partyName || '—' }}</td><td>{{ r.kindLabel }}</td>
              <td><span>{{ r.method || '—' }}@if (r.treasuryName) { <small class="pl-more">{{ r.treasuryName }}</small> }</span></td><td>{{ r.ref || '—' }}</td>
              <td class="pl-num">{{ r.direction === 'in' ? money(r.amount) : '' }}</td><td class="pl-num">@if (r.direction === 'out') { <span>{{ money(r.amount) }}@if (payExtra({ bankFee: r.fee }); as t) { <small class="pl-more">{{ t }}</small> }</span> }</td>
              <td>@switch (r.state) { @case ('cancelled') { <span>ملغية{{ r.cancelledAt ? ' يوم ' + fmtDate(r.cancelledAt) : '' }}{{ r.reason ? ' — ' + r.reason : '' }}</span> } @case ('bounced') { <span class="badge badge-err" title="مش محسوب في الإجمالي">شيك مرتد</span> } @case ('pending') { <span class="badge badge-warn">{{ stateText(r) }}</span> } @case ('waiting') { <span class="badge badge-warn">{{ stateText(r) }}</span> } @default { <span class="badge badge-ok">تم</span> } }</td>
              <td class="pay-full pl-act"><button type="button" class="btn btn-outline btn-sm pl-view" (click)="show(r)">عرض</button>@if (r.cancel) { <button type="button" class="btn btn-outline btn-sm pl-cancel" (click)="show(r, true)">إلغاء</button> }</td>
            </tr>
          } @empty { <tr><td class="pay-full" colspan="10" style="text-align:center;padding:24px;">{{ empty() }}</td></tr> }
        </tbody>
      </table></div>
      @if (d.pages > 1) {
        <div class="pl-pager no-print" id="plPager">
          <button type="button" class="btn btn-outline btn-sm" id="plPrev" [disabled]="d.page <= 1" (click)="load(d.page - 1)">السابق</button>
          <span>صفحة {{ d.page }} من {{ d.pages }}</span>
          <button type="button" class="btn btn-outline btn-sm" id="plNext" [disabled]="d.page >= d.pages" (click)="load(d.page + 1)">التالي</button>
        </div>
      }
    }
    @if (viewing(); as v) { <app-payment-view [type]="v.type" [id]="v.id" [cancelling]="v.cancel" (closed)="viewing.set(null)" (changed)="changed($event)" (failed)="viewing.set(null); error.set($event)" /> }`,
  styles: [PAY_CARDS, `
    .pl-flt { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 10px 12px; margin-bottom: 14px; }
    .pl-flt label { display: grid; gap: 5px; align-content: start; font-size: 12.5px; font-weight: 700; color: #57513f; } .pl-flt .input { width: 100%; min-width: 0; box-sizing: border-box; } .pl-q { grid-column: span 2; }
    @media (max-width: 1000px) { .pl-flt { grid-template-columns: repeat(3, minmax(0, 1fr)); } .pl-q { grid-column: 1 / -1; } } @media (max-width: 640px) { .pl-flt { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    .pl-one { margin: 0 0 12px; }
    .pl-cards { margin-bottom: 12px; }
    .stat-note { font-size: 11.5px; }
    .pl-code, .pl-num { white-space: nowrap; font-variant-numeric: tabular-nums; }
    .pl-more { display: block; font-size: 11.5px; color: #6b6555; }
    .pl-off { opacity: .7; }
    .pl-act { white-space: nowrap; } .pl-act .btn + .btn { margin-inline-start: 6px; }
    .pl-note { margin: 0 0 12px; font-size: 13px; color: #57513f; }
    .pl-done { margin: 0 0 12px; padding: 10px 14px; border-radius: 10px; background: #eaf5ec; color: #1d6b34; font-weight: 700; }
    .pl-party { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 999px; background: #fdf3dc; color: #6a4a00; font-size: 13px; font-weight: 700; }
    .pl-party button { border: 0; background: none; font-size: 18px; line-height: 1; color: inherit; cursor: pointer; }
    .pl-pager { display: flex; gap: 12px; align-items: center; justify-content: center; margin-top: 12px; }
  `],
})
export class PaymentsLogComponent {
  private readonly http = inject(HttpClient);
  readonly start = input<LogStart>({});
  /** حركة اتلغت أو اتربطت من هنا */
  readonly touched = output<void>();
  readonly methods = METHODS; readonly states = STATES;
  readonly fmtDate = fmtDate; readonly money = formatMoney; readonly payExtra = payExtra; readonly stateText = stateText;
  readonly data = signal<Data | null>(null);
  /** المعروض قايمة من غير فلوس اتحركت (زي ما اتحمّلت، مش زي ما الفلتر لسه بيتغيّر) */
  readonly outside = signal('');
  readonly note = computed(() => { const o = OUTSIDE[this.outside()], n = this.data()?.count ?? 0; return o && n ? `${n === 1 ? o.words[0] : n === 2 ? o.words[1] : `${n.toLocaleString('en-US')} ${o.words[n <= 10 ? 2 : 3]}`}، برّه كل الإجماليات${o.until ?? ''}.` : ''; });
  readonly empty = computed(() => `مفيش ${OUTSIDE[this.outside()]?.words[2] ?? 'مدفوعات ولا مقبوضات'} بالفلاتر دي.`);
  /** «نوع الجهة»: أجزاء السجل اللي المستخدم بيشوفها، وتحت الأفراد كل فئة لوحدها. القيمة = الجزء، أو «الجزء:نوع الشخص» */
  readonly kinds = computed(() => (this.data()?.parts ?? []).flatMap((p) => [p, ...(p.id === 'dues' ? PERSON_KINDS.map((k) => ({ id: `dues:${k.id}`, label: `\u00a0\u00a0\u00a0${k.many}` })) : [])]));
  /** كل الخزن والمشروعات اللي ظهرت لحد دلوقتي: المختار مايختفيش من القايمة لما الفلاتر تضيّق السجل */
  readonly treasuries = signal<Named[]>([]); readonly projects = signal<Named[]>([]);
  readonly error = signal('');
  /** آخر حركة اتلغت؛ بتختفي مع أول تغيير في الفلاتر */
  readonly done = signal('');
  readonly viewing = signal<{ type: string; id: string; cancel: boolean } | null>(null);
  f = { ...NONE };

  constructor() {
    effect(() => {
      const { show, method, ...rest } = this.start(), given = Object.fromEntries(Object.entries(rest).filter(([, v]) => v));
      untracked(() => {
        this.f = { ...NONE, ...given, method: METHODS.includes(method ?? '') ? method! : '' };
        const at = show?.indexOf(':') ?? -1;
        this.viewing.set(at > 0 ? { type: show!.slice(0, at), id: show!.slice(at + 1), cancel: false } : null);
        void this.load();
      });
    });
  }

  some(v: string): boolean { return rounded(v) > 0n; }
  ofKind(v: string): void { const [part, partyType = ''] = v.split(':'); this.f.part = part; this.f.partyType = partyType; void this.load(); }
  private keep(list: WritableSignal<Named[]>, more: Named[]): void { list.update((xs) => [...new Map([...xs, ...more].map((x) => [x.id, x])).values()].sort((a, b) => a.name.localeCompare(b.name, 'ar'))); }
  show(r: LogRow, cancel = false): void { this.done.set(''); this.error.set(''); this.viewing.set({ type: r.sourceType, id: r.sourceId, cancel }); }
  async changed(text: string): Promise<void> { this.touched.emit(); if (text) this.viewing.set(null); await this.load(this.data()?.page); this.done.set(text); }

  private timer?: ReturnType<typeof setTimeout>;
  search(): void { clearTimeout(this.timer); this.timer = setTimeout(() => void this.load(), 250); }
  private get(page: number): Promise<Data> {
    const params = Object.fromEntries(Object.entries({ ...this.f, page: String(page) }).filter(([, v]) => v));
    return firstValueFrom(this.http.get<Data>('/api/v1/gl/payments-log', { params }));
  }
  private seq = 0;
  async load(page = 1): Promise<void> {
    const my = ++this.seq, outside = OUTSIDE[this.f.status] ? this.f.status : ''; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    this.done.set('');
    try {
      const d = await this.get(page);
      if (my !== this.seq) return;
      this.keep(this.treasuries, d.treasuries); this.keep(this.projects, d.projects);
      this.data.set(d); this.outside.set(outside); if (!this.viewing()) this.error.set('');
    } catch (err) { if (my !== this.seq) return; this.data.set(null); this.error.set(errorMessage(err, 'تعذّر تحميل السجل')); }
  }

  private spec(rows: LogRow[]): ToolsSpec {
    return { title: `سجل المدفوعات والمقبوضات${this.outside() ? ` — ${STATES.find((s) => s.id === this.outside())!.label}` : ''}`, file: 'سجل-المدفوعات-والمقبوضات.xlsx', numCols: [7, 8, 9], head: ['المستند', 'التاريخ', 'النوع', 'الطرف', 'طريقة الدفع', 'الخزنة / البنك', 'المرجع / البيان', 'مقبوض', 'مدفوع', 'عمولة بنكية', 'الحالة'],
      rows: rows.map((r) => [r.code, r.date, r.kindLabel, r.partyName, r.method, r.treasuryName, r.ref, r.direction === 'in' ? r.amount : '', r.direction === 'out' ? r.amount : '', this.some(r.fee) ? r.fee : '', [stateText(r), r.reason].filter(Boolean).join(' — ')]) };
  }
  private readonly shown = computed(() => this.spec(this.data()?.rows ?? []));
  toolsSpec(): ToolsSpec { return this.shown(); }
  /** التصدير بكل الصفحات بنفس الفلاتر، مش الصفحة المعروضة بس */
  readonly allRows = async (): Promise<ToolsSpec> => {
    const rows: LogRow[] = [];
    for (let page = 1, pages = 1; page <= pages; page++) { const d = await this.get(page); rows.push(...d.rows); pages = d.pages; }
    return this.spec(rows);
  };
}
