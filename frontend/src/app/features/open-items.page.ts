import { HttpClient } from '@angular/common/http';
import { Component, computed, effect, inject, input, model, output, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { DuesMonth, DuesMonthRow, loadDuesMonth, monthName, personKey, shiftMonth } from '../core/dues-month';
import { fmtDate } from '../core/legacy-format';
import { formatMoney } from '../core/money';
import { NavService } from '../core/nav.service';
import { ageText, BUCKETS, docsOf, findLine, findParty, GROUPS, inBucket, lentOf, linesOf, OpenDoc, openLink, OpenParty, openText, partiesOf, Totals, totalsOf } from '../core/open-parties';
import { amountOf, cash, exact } from '../core/pay-check';
import { errorMessage, SessionService } from '../core/session.service';
import type { ToolsSpec } from './client-tools';
import { CollectKind, collectKinds, CollectStart } from './collect-window.component';
import { DuesMonthComponent } from './dues-month.component';
import { PartyItemsComponent } from './party-items.component';
import { PAY_CARDS, PAY_LINKS } from './pay-styles';
import { PayKind, payKinds, PayStart } from './pay-window.component';
import { PersonMonthComponent } from './person-month.component';

type Side = 'receivable' | 'payable';
interface Data { side: Side; month: string; last: string; label: string; asOf: string; ageAt: string; groups: string[]; rows: OpenDoc[]; totals: Omit<Totals, 'due' | 'held'>; held: OpenDoc[]; heldTotal: string; projects: { id: string; name: string }[] }
const CARDS = [{ id: '', label: 'الإجمالي' }, ...BUCKETS] as const;
/** الشرايح اللي فيها محتجز ضمان جنب المستحق */
const WITH_HELD = ['', 'clients', 'subs'];

/**
 * تبويب «علينا» أو «لنا» في الذمم والمدفوعات: كل التزامات الشركة وحقوقها بفئاتها، سطر واحد لكل جهة أو مستند مستند، والدفع والتحصيل والاسترداد من السطر نفسه.
 * الشهر واحد للكل، والأرقام كلها من السيرفر (gl/open-items). «الأفراد والمعدات المؤجرة» بتفتح كشف الشهر نفسه بالدفع الجماعي، فالشخص له رقم واحد في كل مكان.
 */
@Component({
  selector: 'app-open-items',
  imports: [FormsModule, RouterLink, DuesMonthComponent, PartyItemsComponent, PersonMonthComponent],
  styles: [PAY_CARDS, PAY_LINKS, `
    .oi-top { display:flex; flex-wrap:wrap; align-items:center; gap:10px 14px; margin-bottom:12px; }
    .oi-month { display:inline-flex; align-items:center; border:1px solid #d8cdaf; border-radius:14px; background:#fff; overflow:hidden; }
    .oi-month b { min-width:150px; text-align:center; font-size:17px; }
    .oi-month button { width:44px; height:44px; border:0; background:none; font-size:22px; line-height:1; color:#7a5a12; cursor:pointer; }
    .oi-month button:hover:not(:disabled) { background:#faf5e6; } .oi-month button:disabled { color:#cfc6ae; cursor:default; }
    .oi-until { font-size:13px; color:#57513f; }
    .oi-top #oiQ { flex:1 1 220px; max-width:340px; margin-inline-start:auto; } .oi-top #oiProject { flex:0 1 200px; }
    .oi-view { display:inline-flex; border:1px solid #d8cdaf; border-radius:12px; overflow:hidden; background:#fff; } .oi-view button { min-height:44px; padding:0 14px; border:0; background:none; font:inherit; font-size:13.5px; font-weight:700; color:#57513f; cursor:pointer; white-space:nowrap; }
    .oi-view button[aria-pressed='true'] { background:#2b2620; color:#fff; }
    .oi-note { margin:0 0 12px; padding:10px 14px; border-radius:10px; background:#fdf3dc; color:#6a4a00; } .oi-done { margin:0 0 12px; padding:10px 14px; border-radius:10px; background:#eaf5ec; color:#1d6b34; font-weight:700; }
    .oi-types { display:flex; flex-wrap:wrap; gap:8px; margin-bottom:12px; } .oi-types .btn-primary { background:#2b2620 !important; border-color:#2b2620 !important; color:#fff !important; }
    .oi-types span { opacity:.7; font-weight:600; margin-inline-start:2px; }
    .oi-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:10px; margin-bottom:12px; }
    .oi-card { cursor:pointer; font:inherit; color:inherit; text-align:start; } .oi-card.on { outline:2px solid var(--accent, #2563eb); }
    .oi-name { appearance:none; border:0; background:none; padding:0; font:inherit; font-weight:700; color:inherit; cursor:pointer; text-align:start; text-decoration:underline; text-underline-offset:3px; }
    .oi-left { font-variant-numeric:tabular-nums; } .oi-left small { display:block; font-size:12px; color:#8f5b00; }
    @media (max-width:640px) { .oi-month { width:100%; justify-content:space-between; } .oi-top #oiQ, .oi-top #oiProject { flex-basis:100%; max-width:none; } .oi-view { width:100%; } .oi-view button { flex:1; } }
  `],
  template: `
    <div class="oi-top no-print">
      <div class="oi-month" role="group" aria-label="الشهر">
        <button type="button" id="oiPrev" aria-label="الشهر السابق" [disabled]="!month()" (click)="go(-1)">›</button>
        <b id="oiMonth" aria-live="polite">{{ month() ? monthName(month()) : '…' }}</b>
        <button type="button" id="oiNext" aria-label="الشهر التالي" [disabled]="!last() || month() >= last()" (click)="go(1)">‹</button>
      </div>
      @if (until(); as x) { <span class="oi-until" id="oiUntil">{{ x }}</span> }
      @if (!people()) {
        <input class="input" type="search" id="oiQ" aria-label="بحث" placeholder="بحث بالاسم أو الكود أو رقم المستند" [ngModel]="q()" (ngModelChange)="q.set($event)">
        <select class="input" id="oiProject" aria-label="المشروع" [ngModel]="project()" (ngModelChange)="picked.set($event)"><option value="">كل المشروعات</option>@for (p of projects(); track p.id) { <option [value]="p.id">{{ p.name }}</option> }</select>
        @if (!lentOnly()) {
          <div class="oi-view" role="group" aria-label="طريقة العرض"><button type="button" id="oiByParty" [attr.aria-pressed]="!byDoc()" (click)="byDoc.set(false)">تجميع بالجهة</button><button type="button" id="oiByDoc" [attr.aria-pressed]="byDoc()" (click)="byDoc.set(true)">تفصيل بالمستند</button></div>
        }
      }
    </div>
    @if (error()) { <div class="alert alert-error" role="alert" id="oiError">{{ error() }}</div> }
    @if (done()) { <p class="oi-done" role="status" id="oiDone">{{ done() }}</p> }
    @if (types().length) {
      <div class="oi-types no-print" id="oiTypes" role="group" aria-label="الفئة">
        @for (t of types(); track t.id) { <button type="button" class="btn btn-sm" [attr.data-type]="t.id || 'all'" [class.btn-primary]="group() === t.id" [class.btn-outline]="group() !== t.id" [attr.aria-pressed]="group() === t.id" (click)="pick(t.id)">{{ t.label }} <span>{{ t.count }}</span></button> }
      </div>
    }
    @if (people()) {
      @if (month()) { <app-dues-month [month]="month()" [only]="only()" [person]="person()" [add]="add()" (changed)="fetch(); touched.emit()" /> }
    } @else if (!error()) {
      @if (past()) { <p class="oi-note" id="oiPast">ده رصيد آخر {{ monthName(month()) }}. الدفع والتحصيل بيتحسبوا على المستحق دلوقتي.</p> }
      <div class="stats-row oi-grid" id="oiCards">
        @if (lentOnly()) {
          @for (c of lentCards(); track c.label) { <div class="stat-card"><div class="num">{{ c.num }}</div><div class="lbl">{{ c.label }}</div></div> }
        } @else {
          @for (b of cards(); track b.id) { <button type="button" class="stat-card oi-card" [attr.data-bucket]="b.id || null" [class.on]="bucket() === b.id" [attr.aria-pressed]="bucket() === b.id" (click)="bucket.set(b.id)"><div class="num">{{ card(b.id) }}</div><div class="lbl">{{ b.label }}</div></button> }
        }
      </div>
      @if (loose(); as x) { <p class="oi-note" id="oiLoose">{{ x }} مالهاش مشروع متسجّل، فمش ظاهرة مع الفلتر ده.</p> }
      @if (lentOnly()) {
        <div class="table-wrap"><table class="table pay-cards" id="oiLent">
          <thead><tr><th>الاسم</th><th>النوع</th><th>رصيد السلفة</th><th>هتتخصم من مستحقاته</th><th>الباقي عليه</th><th></th></tr></thead>
          <tbody>
            @for (r of lent(); track r.party.key) {
              <tr [attr.data-party]="r.party.key">
                <td class="pay-top"><button type="button" class="oi-name" title="إزاي اتحسب" (click)="open(r.party)">{{ r.party.name }}</button></td><td>{{ r.party.label }}</td><td class="oi-left">{{ dash(r.advance) }}</td><td class="oi-left">{{ dash(r.deduct) }}</td><td class="oi-left"><strong>{{ dash(r.left) }}</strong></td>
                <td class="pay-full">@if (mayCollect(r.doc.action.personType)) { <button type="button" class="btn btn-primary btn-sm oi-pay" (click)="back(r.doc)">استرداد</button> }</td>
              </tr>
            } @empty { <tr><td class="pay-full" colspan="6" style="text-align:center;padding:24px;">{{ empty('مفيش سلف مفتوحة على حد.') }}</td></tr> }
          </tbody>
        </table></div>
      } @else if (byDoc()) {
        <div class="table-wrap"><table class="table pay-cards" id="oiDocs">
          <thead><tr><th>الجهة</th><th>النوع</th><th>المستند</th><th>التاريخ</th><th>العمر</th><th>المشروع</th><th>{{ amountName() }}</th><th></th></tr></thead>
          <tbody>
            @for (x of lines(); track $index) {
              <tr [attr.data-party]="x.party.key">
                <td class="pay-top"><button type="button" class="oi-name" (click)="open(x.party)">{{ x.party.name }}</button></td><td>{{ x.kind }}</td><td>@if (link(x.doc); as l) { <a [routerLink]="l.path" [queryParams]="l.queryParams">{{ x.ref }}</a> } @else { {{ x.ref }} }</td><td>{{ x.date ? fmtDate(x.date) : '—' }}</td><td>{{ x.age || '—' }}</td><td>{{ projectName(x.doc.project) || '—' }}</td>
                <td class="oi-left"><strong>{{ money(x.amount) }}</strong></td>
                <td class="pay-full">@if (todo(x.doc); as t) { <button type="button" class="btn btn-primary btn-sm oi-pay" (click)="actDoc(x.doc)">{{ t }}</button> }</td>
              </tr>
            } @empty { <tr><td class="pay-full" colspan="8" style="text-align:center;padding:24px;">{{ empty() }}</td></tr> }
          </tbody>
        </table></div>
      } @else {
        <div class="table-wrap"><table class="table pay-cards" id="oiTable">
          <thead><tr><th>الجهة</th><th>النوع</th><th>المفتوح</th><th>أقدم مبلغ</th>@if (split()) { <th>المستحق</th><th>محتجز ضمان</th><th>الإجمالي</th> } @else { <th>{{ amountName() }}</th> }<th></th></tr></thead>
          <tbody>
            @for (p of rows(); track p.key) {
              <tr [attr.data-party]="p.key">
                <td class="pay-top"><button type="button" class="oi-name" [title]="isPerson(p) ? 'إزاي اتحسب الباقي' : 'المستندات المفتوحة'" (click)="open(p)">{{ p.name }}</button></td><td>{{ p.label }}</td><td>{{ p.type === 'people' ? current()!.label : openText(p, bucket()) }}</td><td>{{ ageText(p, bucket()) }}</td>
                @if (split()) { <td class="oi-left">{{ dash(inBucket(p, 'due')) }}</td><td class="oi-left">{{ dash(inBucket(p, 'held')) }}</td> }
                <td class="oi-left"><strong>{{ cash(inBucket(p, bucket())) }}</strong>@if (waiting(p); as w) {&ngsp;<small>منه {{ w }} بانتظار الاعتماد</small> }</td>
                <td class="pay-full">@if (todoFor(p); as t) { <button type="button" class="btn btn-primary btn-sm oi-pay" (click)="act(p)">{{ t }}</button> }</td>
              </tr>
            } @empty { <tr><td class="pay-full" [attr.colspan]="split() ? 8 : 6" style="text-align:center;padding:24px;">{{ empty() }}</td></tr> }
          </tbody>
        </table></div>
      }
    }
    @if (shown(); as p) { <app-party-items [party]="p" [todo]="todo" (act)="actDoc($event)" (closed)="opened.set('')" /> }
    @if (who(); as r) { <app-person-month [sheet]="sheetOf()!" [person]="r" (closed)="opened.set('')" (changed)="changed($event)" /> }`,
})
export class OpenItemsComponent {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  private readonly nav = inject(NavService);
  readonly side = input.required<Side>();
  /** الشهر واحد بين «علينا» و«لنا»؛ فاضي = آخر شهر */
  readonly month = model('');
  /** الفئة المختارة (GROUPS)؛ people في «علينا» = كشف الشهر */
  readonly type = model('');
  /** من رابط: فئة في الكشف، وشخص يتفتح كشفه، أو نافذة البدل والخصم بتاعته */
  readonly only = input('');
  readonly person = input('');
  readonly add = input(false);
  /** الدفع والتحصيل وورقة الدفعة نوافذ في الصفحة نفسها، وبيبدأوا من السطر أو المستند ده */
  readonly pay = output<PayStart>();
  readonly collect = output<CollectStart>();
  readonly view = output<{ type: string; id: string }>();
  /** بدل أو خصم أو سلفة أو إلغاء اتسجّل من جوه: إجمالي المركز فوق اتغيّر */
  readonly touched = output<void>();

  readonly monthName = monthName; readonly fmtDate = fmtDate; readonly money = formatMoney; readonly cash = cash; readonly openText = openText; readonly ageText = ageText; readonly inBucket = inBucket;
  readonly q = signal('');
  readonly bucket = signal('');
  readonly byDoc = signal(false);
  readonly error = signal('');
  readonly done = signal('');
  readonly last = signal('');
  private readonly data = signal<Data | null>(null);
  /** أرقام شهر مايظهرش تحت اسم شهر تاني لحد ما أرقامه توصل */
  readonly current = computed(() => { const d = this.data(); return d?.side === this.side() && d.month === this.month() ? d : null; });
  readonly past = computed(() => !!this.current() && this.month() < this.last());
  readonly until = computed(() => { const d = this.current(); return d ? `محسوب لحد ${fmtDate(d.asOf)}${d.ageAt < d.asOf && !this.people() ? '، والأعمار لحد النهارده' : ''}` : ''; });

  /** الفئات اللي المستخدم بيشوفها. فئة واحدة بس: بتتفتح على طول من غير شرايح */
  private readonly groups = computed(() => { const d = this.data(); return d?.side === this.side() ? GROUPS[d.side].filter((g) => d.groups.includes(g.id)) : []; });
  readonly group = computed(() => { const gs = this.groups(), t = this.type(); return gs.length === 1 ? gs[0].id : gs.some((g) => g.id === t) ? t : ''; });
  private readonly canDues = this.session.can('workerDues');
  readonly people = computed(() => this.group() === 'people' && this.canDues);
  readonly lentOnly = computed(() => this.group() === 'advances');
  private readonly sheet = viewChild(DuesMonthComponent);

  private readonly docs = computed(() => { const d = this.current(); return d ? docsOf(d) : []; });
  /** «العملاء» بالمستحق والمحتجز، و«المحتجزات» المحتجز لوحده بأعماره */
  private inGroup(g: string): OpenDoc[] {
    const docs = this.docs(); if (!g) return docs;
    return docs.filter((d) => d.group === g || (g === 'clients' && d.group === 'retention')).map((d) => (g === 'retention' ? { ...d, held: false } : d));
  }
  readonly types = computed(() => {
    const gs = this.groups(); if (gs.length < 2) return [];
    const count = (g: string) => (this.current() ? String((g === 'advances' ? lentOf : partiesOf)(this.inGroup(g)).length) : '…');
    return [{ id: '', label: 'الكل' }, ...gs].map((g) => ({ ...g, count: count(g.id) }));
  });

  // ---------------- المشروع: المستند اللي مالوش مشروع مابيضيعش، بيتقال بمبلغه
  readonly projects = computed(() => this.current()?.projects ?? []);
  readonly picked = signal('');
  readonly project = computed(() => (this.projects().some((p) => p.id === this.picked()) ? this.picked() : ''));
  projectName(id: string | null): string { return (id && this.projects().find((p) => p.id === id)?.name) || ''; }
  private readonly mine = computed(() => this.inGroup(this.group()));
  private readonly chosen = computed(() => { const p = this.project(); return p ? this.mine().filter((d) => d.project === p) : this.mine(); });
  readonly loose = computed(() => { const n = this.project() ? partiesOf(this.mine().filter((d) => !d.project)).reduce((a, p) => a + inBucket(p), 0n) : 0n; return n ? cash(n) : ''; });

  readonly all = computed(() => partiesOf(this.chosen()));
  private readonly found = computed(() => this.all().filter((p) => findParty(p, this.q())));
  readonly rows = computed(() => this.found().filter((p) => inBucket(p, this.bucket()) > 0n));
  readonly lines = computed(() => linesOf(this.chosen(), this.bucket()).filter((l) => findLine(l, this.q())));
  readonly lent = computed(() => lentOf(this.chosen()).filter((r) => findLine({ party: r.party, ref: '' }, this.q())));

  private readonly canHold = computed(() => WITH_HELD.includes(this.group()) && this.groups().some((g) => WITH_HELD.includes(g.id)));
  /** المستحق والمحتجز والإجمالي؛ ومع اختيار شريحة عمر المبلغ اللي فيها بس */
  readonly split = computed(() => this.canHold() && !this.bucket());
  readonly amountName = computed(() => (this.group() === 'retention' || this.bucket() === 'held' ? 'المحتجز' : 'الباقي'));
  readonly cards = computed(() => [...CARDS, ...(this.canHold() ? [{ id: 'held', label: 'محتجز ضمان' }] : [])]);
  /** إجماليات السيرفر، ومع أي فلتر مجموع السطور الظاهرة */
  private readonly totals = computed<Totals | null>(() => {
    const d = this.current(); if (!d) return null;
    if (this.group() || this.project() || this.q().trim()) return totalsOf(this.found());
    return { ...d.totals, due: d.totals.total, held: d.heldTotal, total: exact(amountOf(d.totals.total) + amountOf(d.heldTotal)) };
  });
  card(id: string): string { const t = this.totals(); return t ? formatMoney(t[(id || 'total') as keyof Totals]) : '…'; }
  readonly lentCards = computed(() => {
    const on = !!this.current(), sum = (k: 'advance' | 'deduct' | 'left') => (on ? cash(this.lent().reduce((a, r) => a + r[k], 0n)) : '…');
    return [{ label: 'رصيد السلف', num: sum('advance') }, { label: 'هتتخصم من المستحقات', num: sum('deduct') }, { label: 'الباقي عليهم', num: sum('left') }];
  });
  dash(n: bigint): string { return n ? cash(n) : '—'; }
  empty(none = this.group() ? 'مفيش مبالغ مفتوحة من النوع ده.' : 'مفيش مبالغ مفتوحة.'): string {
    return !this.current() ? 'جاري التحميل…' : (this.lentOnly() ? lentOf(this.mine()) : partiesOf(this.mine())).length ? 'مفيش حاجة بالبحث أو الفلتر ده.' : none;
  }
  isPerson(p: { type: string }): boolean { return p.type === 'people' || p.type === 'advance'; }
  /** سداد أصل مسجّل ولسه مااتعتمدش */
  waiting(p: OpenParty): string { const n = p.docs.reduce((a, d) => a + amountOf(d.pending), 0n); return n ? cash(n) : ''; }
  link(d: OpenDoc) { const l = openLink(d); return l && this.nav.canFollow(l) ? l : null; }

  constructor() {
    effect(() => { this.side(); untracked(() => { this.bucket.set(''); this.q.set(''); this.picked.set(''); this.done.set(''); this.opened.set(''); }); });
    // الأرقام دي موجودة أصلًا: طلب التبويب التاني اللي لسه مارجعش مايكتبش فوقها
    effect(() => { this.side(); this.month(); untracked(() => { if (this.current()) this.seq++; else void this.fetch(); }); });
  }
  go(by: number) { this.done.set(''); this.opened.set(''); this.month.set(shiftMonth(this.month(), by)); }
  pick(type: string) { this.done.set(''); this.bucket.set(''); this.q.set(''); this.type.set(type); }

  private seq = 0;
  async fetch(): Promise<void> {
    const my = ++this.seq; // رد متأخر من شهر سابق مايكتبش فوق الأحدث
    try {
      const d = await firstValueFrom(this.http.get<Data>(`/api/v1/gl/open-items?side=${this.side()}&month=${this.month() || 'last'}`));
      if (my !== this.seq) return;
      this.data.set(d); this.last.set(d.last); this.month.set(d.month); this.error.set('');
    } catch (err) { if (my !== this.seq) return; this.data.set(null); this.error.set(errorMessage(err, 'تعذّر تحميل الذمم')); }
  }
  /** بعد أي دفع أو تحصيل: الجدول والكشف والنافذة المفتوحة */
  async load(): Promise<void> { await Promise.all([this.fetch(), this.sheet()?.load(), this.opened() && this.sheetOf() ? this.loadSheet() : undefined]); }

  // ---------------- نافذة الجهة: المستندات المفتوحة، وللشخص «إزاي اتحسب الباقي» من كشف نفس الشهر
  readonly opened = signal('');
  readonly sheetOf = signal<DuesMonth | null>(null);
  readonly shown = computed(() => { const p = partiesOf(this.mine()).find((x) => x.key === this.opened()); return p && !(this.isPerson(p) && this.canDues) ? p : null; });
  readonly who = computed<DuesMonthRow | null>(() => { const s = this.sheetOf(), k = this.opened(); return k && s?.month === this.month() ? s.rows.find((r) => personKey(r) === k) ?? null : null; });
  open(p: { key: string; type: string }) { this.done.set(''); this.opened.set(p.key); if (this.isPerson(p) && this.canDues) void this.loadSheet(); }
  private async loadSheet(): Promise<void> {
    try { this.sheetOf.set(await loadDuesMonth(this.http, this.month())); }
    catch (err) { this.opened.set(''); this.error.set(errorMessage(err, 'تعذّر تحميل مستحقات الشهر')); }
  }
  async changed(text: string): Promise<void> { this.touched.emit(); await this.load(); this.done.set(text); }

  // ---------------- الدفع والتحصيل والاسترداد، بنفس شرط النافذتين (والسيرفر) لكل نوع
  private readonly payable = new Set<string>(payKinds(this.session).map((k) => k.id));
  private readonly collectable = new Set<string>(collectKinds(this.session).map((k) => k.id));
  mayCollect(kind = ''): boolean { return this.collectable.has(kind); }
  /** اسم الزرار على المستند نفسه. الاسترداد على رصيد الجهة كله، فزراره على السطر المجمّع بس */
  readonly todo = (d: OpenDoc): string => {
    const a = d.action, pays = (kind: string) => this.payable.has(kind);
    switch (a.type) {
      case 'client-collection': return this.mayCollect('client') ? 'تحصيل' : '';
      case 'supplier-refund': return a.paymentId && this.session.can('ledger.payments', 'edit') ? 'ربط بفاتورة' : '';
      case 'sub-retention': return pays('subcontractor') ? 'رد المحتجز' : '';
      case 'supplier-payment': return pays('supplier') ? 'دفع' : '';
      case 'sub-payment': return pays('subcontractor') ? 'دفع' : '';
      case 'expense-payment': return pays('expense') ? 'دفع' : '';
      case 'asset-payment': return pays('asset') && amountOf(d.available ?? d.amount) > 0n ? 'دفع' : '';
      case 'dues': return pays(a.personType ?? '') ? 'دفع' : '';
      default: return '';
    }
  };
  private backKind(p: OpenParty): string { return ({ supplierBack: 'supplier', subBack: 'subcontractor', advance: p.docs[0].action.personType } as Record<string, string | undefined>)[p.type] ?? ''; }
  /** مستندات زرار السطر: المستحق، ولو مفيش (أو المختار «محتجز ضمان») المحتجز */
  private ready(p: OpenParty): OpenDoc[] {
    const on = (held: boolean) => p.docs.filter((d) => !!d.held === held && this.todo(d)), due = this.bucket() === 'held' ? [] : on(false);
    return due.length ? due : on(true);
  }
  todoFor(p: OpenParty): string { const back = this.backKind(p); return back ? (this.mayCollect(back) ? 'استرداد' : '') : this.ready(p).map(this.todo)[0] ?? ''; }
  back(d: OpenDoc): void { this.done.set(''); this.collect.emit({ kind: d.action.personType as CollectKind, party: d.action.personId ?? '' }); }
  /** السطر: كل المستحق للجهة. المصروف والأصل كل واحد مستند بيتدفع لوحده، فلو أكتر من واحد بيتختار من النافذة */
  act(p: OpenParty): void {
    const docs = this.ready(p), projects = [...new Set(docs.map((d) => d.action.projectId || ''))];
    this.done.set('');
    if (this.backKind(p)) this.collect.emit({ kind: this.backKind(p) as CollectKind, party: p.id });
    else if (p.type === 'client') this.collect.emit({ kind: 'client', party: p.id });
    else if (p.type === 'supplier') this.pay.emit({ kind: 'supplier', party: p.id, all: true });
    else if (p.type === 'sub') this.pay.emit({ kind: 'subcontractor', party: p.id, ...(docs[0].held ? { move: 'retention' as const } : {}), ...(projects.length === 1 && projects[0] ? { projectId: projects[0] } : {}) });
    else if (docs.length > 1) this.opened.set(p.key);
    else this.actDoc(docs[0]);
  }
  actDoc(d: OpenDoc): void {
    const a = d.action, at = a.projectId ? { projectId: a.projectId } : {}; this.opened.set(''); this.done.set('');
    if (a.type === 'client-collection') this.collect.emit({ kind: 'client', party: d.partyId, ...(a.certificateId ? { certificateId: a.certificateId } : a.revenueInvoiceId ? { revenueInvoiceId: a.revenueInvoiceId } : {}), ...(a.method ? { method: a.method } : {}) });
    else if (a.type === 'supplier-refund') this.view.emit({ type: 'supplier-payment', id: a.paymentId! });
    else if (a.type === 'supplier-payment') this.pay.emit({ kind: 'supplier', party: d.partyId, invoiceId: a.invoiceId ?? (d.kind === 'opening' ? 'opening' : 'other') });
    // دفعة المقاول على مشروعه مش على مستخلص، فمبلغ السطر اقتراح
    else if (a.type === 'sub-payment') this.pay.emit({ kind: 'subcontractor', party: d.partyId, amount: d.amount, ...at });
    else if (a.type === 'sub-retention') this.pay.emit({ kind: 'subcontractor', party: d.partyId, move: 'retention', amount: d.amount, ...at });
    else if (a.type === 'expense-payment') this.pay.emit({ kind: 'expense', party: a.expenseId ?? '' });
    else if (a.type === 'asset-payment') this.pay.emit({ kind: 'asset', party: a.assetId || `sup:${a.supplierId}` });
    else this.pay.emit({ kind: a.personType as PayKind, party: a.personId ?? '' });
  }

  /** الطباعة والتصدير بنفس اللي على الشاشة */
  toolsSpec(): ToolsSpec {
    const sheet = this.sheet(); if (sheet) return sheet.toolsSpec();
    const side = this.side() === 'receivable' ? 'لنا' : 'علينا', d = this.current(), g = this.groups().length > 1 ? this.groups().find((x) => x.id === this.group())?.label : '';
    const base = { title: ['الذمم', side, g, d?.label].filter(Boolean).join(' — '), file: `الذمم-${side}.xlsx` }, b = this.bucket(), sum = (p: OpenParty, k = b) => exact(inBucket(p, k));
    if (this.lentOnly()) return { ...base, numCols: [3, 4, 5], head: ['الاسم', 'الكود', 'النوع', 'رصيد السلفة', 'هتتخصم من مستحقاته', 'الباقي عليه'], rows: this.lent().map((r) => [r.party.name, r.party.code, r.party.label, exact(r.advance), exact(r.deduct), exact(r.left)]) };
    if (this.byDoc()) return { ...base, numCols: [7], head: ['الجهة', 'الكود', 'النوع', 'المستند', 'التاريخ', 'العمر', 'المشروع', this.amountName()], rows: this.lines().map((x) => [x.party.name, x.party.code, x.kind, x.ref, x.date, x.age, this.projectName(x.doc.project), x.amount]) };
    const amounts = this.split() ? ['المستحق', 'محتجز ضمان', 'الإجمالي'] : [this.amountName()];
    return { ...base, numCols: amounts.map((_, i) => 5 + i), head: ['الجهة', 'الكود', 'النوع', 'المفتوح', 'أقدم مبلغ', ...amounts],
      rows: this.rows().map((p) => [p.name, p.code, p.label, p.type === 'people' ? d!.label : openText(p, b), ageText(p, b), ...(this.split() ? [sum(p, 'due'), sum(p, 'held')] : []), sum(p)]) };
  }
}
