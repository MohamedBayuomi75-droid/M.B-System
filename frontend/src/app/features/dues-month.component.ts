import { HttpClient } from '@angular/common/http';
import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DuesMonth, DuesMonthRow, laterOf, loadDuesMonth, monthName, owedOf, PERSON_KINDS, personKey, personKind, settledText, workText } from '../core/dues-month';
import { fmtDate } from '../core/legacy-format';
import { formatMoney } from '../core/money';
import { amountOf, cash, exact, rounded, typed } from '../core/pay-check';
import { searchKey } from '../core/search-key';
import { errorMessage, SessionService } from '../core/session.service';
import type { ToolsSpec } from './client-tools';
import { DuesAddComponent } from './dues-add.component';
import { PAY_CARDS, PAY_STYLES } from './pay-styles';
import { PayPeopleComponent } from './pay-people.component';
import { PersonMonthComponent } from './person-month.component';

type State = 'left' | 'done' | 'all';

/**
 * كشف الشهر جوه «علينا»: كل اللي ليهم فلوس عن شهر واحد (موظفين وعمال ومشرفين وسواقين ومعدات مؤجرة) في جدول واحد، والدفع لأكتر من شخص مرة واحدة.
 * الباقي = باقي سابق + المستحق + البدلات − السلف − الخصم − المدفوع، والحساب كله من السيرفر.
 * السلفة بتفضل مفتوحة لحد ما تتخصم وقت الدفع بالمبلغ المكتوب، فاللي سلفته مغطّية مستحقه بيفضل ظاهر عشان يتسوّى (من غير فلوس).
 */
@Component({
  selector: 'app-dues-month',
  imports: [FormsModule, PayPeopleComponent, DuesAddComponent, PersonMonthComponent],
  styles: [PAY_STYLES, PAY_CARDS, `
    :host { display: block; }
    .dm-done { margin: 0 0 12px; padding: 10px 14px; border-radius: 10px; background: #eaf5ec; color: #1d6b34; font-weight: 700; }
    .dm-lock { margin: 0 0 12px; padding: 10px 14px; border-radius: 10px; background: #fdf3dc; color: #6a4a00; }
    .dm-kinds { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; } .dm-kinds .btn-primary { background: #2b2620 !important; border-color: #2b2620 !important; color: #fff !important; }
    .dm-n { opacity: .7; font-weight: 600; margin-inline-start: 2px; }
    .dm-flt { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; margin-bottom: 14px; }
    .dm-flt label { display: grid; gap: 5px; align-content: start; font-size: 12.5px; font-weight: 700; color: #57513f; }
    .dm-flt .input { width: 100%; box-sizing: border-box; }
    .dm-num { font-variant-numeric: tabular-nums; white-space: nowrap; }
    .dm-ck { width: 40px; text-align: center; }
    .dm-ck input { width: 19px; height: 19px; accent-color: #8a6a1c; cursor: pointer; }
    .dm-link { appearance: none; border: 0; background: none; padding: 0; font: inherit; color: inherit; cursor: pointer; text-align: start; }
    .dm-link:hover strong { text-decoration: underline; text-underline-offset: 3px; }
    .dm-name small, .dm-pay small { display: block; margin-top: 2px; font-size: 11.5px; color: #6b6555; font-weight: 500; white-space: nowrap; }
    .dm-pay .input { width: 112px; height: 38px; min-height: 0; box-sizing: border-box; font-weight: 700; font-variant-numeric: tabular-nums; }
    .dm-act .btn { white-space: nowrap; font-size: 12px; }
    .dm-minus { color: #8e2626 !important; }
    .dm-empty { padding: 44px 20px; border: 1px dashed #cdbf98; border-radius: 16px; text-align: center; color: #57513f; background: #fffdf8; }
    .dm-bar { position: fixed; bottom: 18px; left: 50%; transform: translateX(-50%); z-index: 40; display: flex; align-items: center; gap: 12px; max-width: calc(100vw - 24px); box-sizing: border-box; padding: 10px 14px 10px 10px; border-radius: 18px; background: #2b2620; color: #fff; font-size: 15px; box-shadow: 0 14px 34px rgba(43, 38, 32, .35); }
    .dm-bar b { font-variant-numeric: tabular-nums; color: #f3dda0; } .dm-bar span { padding-inline: 8px; white-space: nowrap; }
    .dm-bar .btn { min-height: 42px; padding: 0 20px; border-radius: 12px; font-weight: 700; white-space: nowrap; }
    .dm-bar .btn-outline { border: 1px solid #6b6048 !important; background: none !important; color: #fff !important; }
    .dm-bar .btn-gold { border: 0; background: #e0b84c; color: #2b2620; } .dm-bar .btn-gold:hover { background: #ecc862; }
    .dm-room { height: 84px; }
    #dmTable tr.dm-on td { background: #f5ebc8 !important; }
    #dmTable .dm-left small { display: block; white-space: normal; font-size: 11.5px; color: #6b6555; font-weight: 500; }
    @media screen and (max-width: 1000px) {
      #dmTable tr.dm-on { background: #f5ebc8; border-color: #b08a2e; }
      #dmTable tr:not(.dm-on) td.dm-pay { display: none; } #dmTable td.dm-left { flex-wrap: wrap; } #dmTable td.dm-left small { width: 100%; } #dmTable td.dm-pay { flex-wrap: wrap; } #dmTable td.dm-pay .input { width: 150px; height: 44px; } #dmTable td.dm-pay small { width: 100%; }
    }
    @media (max-width: 900px) { .dm-flt { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 640px) {
      .dm-bar { left: 12px; right: 12px; transform: none; flex-wrap: wrap; justify-content: center; } .dm-bar .btn { flex: 1; } .dm-bar span { width: 100%; text-align: center; } .dm-room { height: 140px; }
    }
  `],
  template: `
    @if (error()) { <div class="pay-bad" role="alert" id="dmError">{{ error() }}</div> }
    @if (done()) { <p class="dm-done" role="status" id="dmDone">{{ done() }}</p> }
    @if (current(); as d) {
      @if (!d.editable) { <p class="dm-lock" id="dmLock">شهر {{ d.label }} قبل تاريخ الأرصدة الافتتاحية ({{ fmtDate(d.openingDate) }})، فهو للعرض بس. الباقي منه محسوب في «باقي سابق» في {{ monthName(d.openingDate.slice(0, 7)) }}، ومن هناك بيتدفع.</p> }
        <div class="dm-kinds no-print" role="group" aria-label="الفئة">
          @for (k of kinds(); track k.id) { <button type="button" class="btn btn-sm" [attr.data-kind]="k.id" [class.btn-primary]="kind() === k.id" [class.btn-outline]="kind() !== k.id" [attr.aria-pressed]="kind() === k.id" (click)="kind.set(k.id)">{{ k.label }} <span class="dm-n">{{ k.count }}</span></button> }
        </div>
        <div class="dm-flt no-print">
          <label>بحث <input class="input" type="search" id="dmQ" placeholder="الاسم أو الكود" [ngModel]="q()" (ngModelChange)="q.set($event)"></label>
          <label>القسم <select class="input" id="dmDept" [ngModel]="dept()" (ngModelChange)="dept.set($event)"><option value="">كل الأقسام</option>@for (x of depts(); track x) { <option [value]="x">{{ x }}</option> }</select></label>
          <label>المشرف <select class="input" id="dmSup" [ngModel]="sup()" (ngModelChange)="sup.set($event)"><option value="">كل المشرفين</option>@for (x of sups(); track x.id) { <option [value]="x.id">{{ x.name }}</option> }</select></label>
          <label>المشروع <select class="input" id="dmProject" [ngModel]="project()" (ngModelChange)="project.set($event)"><option value="">كل المشروعات</option>@for (x of projects(); track x) { <option [value]="x">{{ x }}</option> }</select></label>
          <label>الحالة <select class="input" id="dmState" [ngModel]="state()" (ngModelChange)="state.set($event)"><option value="left">ليهم باقي</option><option value="done">اتدفع بالكامل</option><option value="all">الكل</option></select></label>
        </div>
        <div class="stats-row" id="dmCards">
          <div class="stat-card"><div class="num">{{ cards().due }}</div><div class="lbl">المستحق والبدلات</div>@if (cards().prev; as p) { <small>{{ p }}</small> }</div>
          <div class="stat-card"><div class="num">{{ cards().advances }}</div><div class="lbl">السلف</div></div>
          <div class="stat-card"><div class="num">{{ cards().penalty }}</div><div class="lbl">الخصومات</div></div>
          <div class="stat-card"><div class="num">{{ cards().paid }}</div><div class="lbl">المدفوع</div></div>
          <div class="stat-card debt"><div class="num" id="dmLeft">{{ cards().left }}</div><div class="lbl">الباقي عليك</div>@if (cards().ahead; as a) { <small>غير {{ a }} سلف مقدّمة</small> }@if (cards().settled; as x) { <small>غير {{ x }} اتسوّت بعد الشهر ده</small> }</div>
        </div>
        @if (rows().length) {
          @if (canPay() && payables().length) { <label class="pay-all no-print"><input type="checkbox" id="dmAllCards" [checked]="allOn()" (change)="pickAll($any($event.target).checked); $event.stopPropagation()"> علّم على الكل ({{ payables().length }})</label> }
          <div class="table-wrap"><table class="data-table pay-cards" id="dmTable">
            <thead><tr>
              @if (canPay()) { <th class="dm-ck no-print"><input type="checkbox" id="dmAll" aria-label="علّم على الكل" [checked]="allOn()" [disabled]="!payables().length" (change)="pickAll($any($event.target).checked); $event.stopPropagation()"></th> }
              <th>الاسم</th><th>الحضور</th><th>باقي سابق</th><th>المستحق</th><th>بدلات</th><th>سلف</th><th>خصم</th><th>المدفوع</th><th>الباقي</th>
              @if (canPay()) { <th class="no-print">هيتدفع دلوقتي</th><th class="no-print"></th> }
            </tr></thead>
            <tbody>
              @for (r of rows(); track key(r)) {
                <tr [attr.data-id]="key(r)" [class.dm-on]="picked().has(key(r))">
                  @if (canPay()) { <td class="dm-ck pay-pick no-print">@if (some(r.gross) && !r.stopped) { <input type="checkbox" [attr.data-ck]="key(r)" [attr.aria-label]="'علّم على ' + r.name" [checked]="picked().has(key(r))" (change)="pick(r, $any($event.target).checked); $event.stopPropagation()"> }</td> }
                  <td class="dm-name pay-top"><button type="button" class="dm-link" title="إزاي اتحسب الباقي" (click)="who.set(key(r)); done.set('')"><strong>{{ r.name }}</strong></button><small>{{ sub(r) }}</small></td>
                  <td class="dm-num">{{ work(r) }}</td>
                  <td class="dm-num">{{ dash(r.prev) }}</td><td class="dm-num">{{ dash(r.due) }}</td><td class="dm-num">{{ dash(r.extras) }}</td><td class="dm-num" [class.dm-minus]="some(r.advances)">{{ dash(r.advances) }}</td><td class="dm-num" [class.dm-minus]="some(r.penalty)">{{ dash(r.penalty) }}</td><td class="dm-num">{{ dash(r.paid) }}</td>
                  <td class="dm-num dm-left">@if (sign(r.left); as s) { <strong [class.dm-minus]="s < 0">{{ money(r.left) }}</strong>@if (settled(r) || cover(r); as x) { <small>{{ x }}</small> } } @else if (cover(r); as x) { <small class="dm-cover">{{ x }}</small> } @else if (some(r.paid) || some(r.due)) { <span class="dues-paid-badge">✓ اتدفع</span> } @else { — }</td>
                  @if (canPay()) {
                    <td class="dm-pay pay-full no-print">@if (picked().get(key(r)); as t) { <input class="input" inputmode="decimal" autocomplete="off" [attr.data-amt]="key(r)" [attr.aria-label]="'المبلغ لـ ' + r.name" [value]="t" (input)="type(r, $any($event.target).value)" (change)="tidy(r); $event.stopPropagation()">@if (hint(r, t); as h) { <small [class.dm-minus]="h.over">{{ h.text }}</small> } } @else { — }</td>
                    <td class="dm-act pay-full no-print">@if (!r.stopped) { <button type="button" class="btn btn-outline btn-sm dm-add" (click)="adding.set(key(r))">＋ بدل / خصم / سلفة</button> }</td>
                  }
                </tr>
              }
            </tbody>
          </table></div>
        } @else { <div class="dm-empty" id="dmEmpty">{{ d.rows.length ? 'مفيش حد بالفلاتر دي.' : 'لسه مفيش موظفين ولا عمال ولا معدات متسجّلين.' }}</div> }

      @if (picked().size && !paying() && !adding() && !who()) {
        <div class="dm-room no-print"></div>
        <div class="dm-bar no-print" id="dmBar" role="status">
          <span>اتعلّم على <b>{{ picked().size }}</b> — الإجمالي <b id="dmPicked">{{ pickedTotal() }}</b></span>
          <button type="button" class="btn btn-outline" id="dmClear" (click)="clear()">مسح التحديد</button><button type="button" class="btn btn-gold" id="dmPay" (click)="done.set(''); paying.set(true)">💵 دفع المحدد</button>
        </div>
      }
      @if (paying()) { <app-pay-people [sheet]="d" [start]="picked()" (closed)="paying.set(false)" (saved)="paying.set(false); clear(); finished($event)" /> }
      @if (row(adding()); as r) { <app-dues-add [sheet]="d" [person]="r" (closed)="adding.set('')" (saved)="adding.set(''); finished($event)" /> }

      @if (row(who()); as r) { <app-person-month [sheet]="d" [person]="r" (closed)="who.set('')" (changed)="clear(); finished($event)" /> }
    } @else if (!error()) { <p class="pay-hint">جاري التحميل…</p> }`,
})
export class DuesMonthComponent {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  private readonly canAdd = this.session.can('workerDues', 'add');
  /** الشهر واحد للصفحة كلها، وبيتغيّر من فوق الجدول */
  readonly month = input.required<string>();
  /** من رابط: فئة بعينها، أو شخص تتفتح نافذته (النوع:المعرّف) */
  readonly only = input('');
  readonly person = input('');
  /** الرابط طالب نافذة البدل أو الخصم للشخص ده، مش كشفه */
  readonly add = input(false);
  /** اتسجّل دفع أو بدل أو إلغاء: باقي الصفحة بتحدّث أرقامها */
  readonly changed = output<void>();
  readonly fmtDate = fmtDate; readonly money = formatMoney; readonly monthName = monthName; readonly key = personKey; readonly work = workText;

  readonly data = signal<DuesMonth | null>(null);
  readonly error = signal('');
  readonly done = signal('');
  readonly kind = signal('all'); readonly q = signal(''); readonly dept = signal(''); readonly sup = signal(''); readonly project = signal(''); readonly state = signal<State>('left');
  /** المتعلّم عليهم والمبلغ المكتوب لكل واحد */
  readonly picked = signal<ReadonlyMap<string, string>>(new Map());
  readonly paying = signal(false); readonly adding = signal(''); readonly who = signal('');
  /** أرقام شهر مايظهرش تحت اسم شهر تاني لحد ما أرقامه توصل */
  readonly current = computed(() => { const d = this.data(); return d?.month === this.month() ? d : null; });

  constructor() {
    // رجع للشهر اللي أرقامه لسه موجودة: رد الشهر اللي سابه مايكتبش فوقها
    effect(() => { this.month(); untracked(() => { if (this.current()) this.seq++; else if (this.month()) { this.clear(); this.done.set(''); this.adding.set(''); this.who.set(''); void this.load(true); } }); });
    effect(() => { const k = this.only(); untracked(() => this.kind.set(k || 'all')); });
    // بعد تأثير الشهر: نافذة الشخص اللي الرابط جه عشانه، ومابتتفتحش تاني مع تغيير الشهر
    effect(() => { const p = this.person(), add = this.add() && this.canAdd; untracked(() => { if (p) { this.who.set(add ? '' : p); this.adding.set(add ? p : ''); } }); });
  }

  private seq = 0;
  async load(fresh = false): Promise<void> {
    const my = ++this.seq;
    try {
      const d = await loadDuesMonth(this.http, this.month());
      if (my !== this.seq) return;
      this.data.set(d); this.error.set('');
      if (fresh) this.state.set(d.editable ? 'left' : 'all');
    } catch (err) { if (my === this.seq) { this.data.set(null); this.error.set(errorMessage(err, 'تعذّر تحميل مستحقات الشهر')); } }
  }
  async finished(text: string): Promise<void> { this.changed.emit(); await this.load(); this.done.set(text); }

  // ---------------- الجدول
  sign(v: string): -1 | 0 | 1 { const n = rounded(v); return n < 0n ? -1 : n > 0n ? 1 : 0; }
  some(v: string): boolean { return this.sign(v) > 0; }
  dash(v: string): string { return this.sign(v) ? formatMoney(v) : '—'; }
  sub(r: DuesMonthRow): string { return [r.code, personKind(r.kind), r.departmentName || r.supervisorName].filter(Boolean).join(' · ') + (r.stopped ? ' · موقوف' : ''); }
  /** لسه فيه حاجة تتدفع أو تتسوّى من السلفة في الشهر ده */
  private open(r: DuesMonthRow): boolean { return this.data()?.editable ? amountOf(r.gross) > 0n : rounded(r.left) > 0n; }
  /** سلفته مغطّية مستحقه كله: مفيش فلوس تتدفع، بس لسه محتاج يتخصم منها */
  cover(r: DuesMonthRow): string { return this.data()?.editable && amountOf(r.gross) > 0n && amountOf(r.payable) === 0n ? `مستحقه ${formatMoney(r.gross)} يتخصم من سلفته` : ''; }
  private owed(r: DuesMonthRow): bigint { return owedOf(this.data()!, r); }
  private later(r: DuesMonthRow): bigint { return laterOf(this.data()!, r); }
  settled(r: DuesMonthRow): string { return settledText(this.data()!, r); }
  private match(r: DuesMonthRow, kind = this.kind(), state = this.state()): boolean {
    const q = searchKey(this.q()), open = this.open(r);
    return (kind === 'all' || r.kind === kind) && (!q || searchKey(`${r.name} ${r.code}`).includes(q)) && (!this.dept() || r.departmentName === this.dept()) && (!this.project() || r.project === this.project()) && (!this.sup() || r.supervisorId === this.sup() || (r.kind === 'supervisor' && r.id === this.sup()))
      && (state === 'all' || (state === 'left' ? open : !open && (this.some(r.paid) || this.some(r.due) || this.later(r) > 0n)));
  }
  private readonly all = computed(() => this.current()?.rows ?? []);
  readonly rows = computed(() => this.all().filter((r) => this.match(r)));
  readonly kinds = computed(() => [{ id: 'all', label: 'الكل' }, ...PERSON_KINDS.map((k) => ({ id: k.id as string, label: k.many }))].map((k) => ({ ...k, count: this.all().filter((r) => this.match(r, k.id)).length })));
  private names(of: (r: DuesMonthRow) => string): string[] { return [...new Set(this.all().map(of).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ar')); }
  readonly depts = computed(() => this.names((r) => r.departmentName));
  /** المشروع المكتوب في ملف كل واحد */
  readonly projects = computed(() => this.names((r) => r.project));
  /** المشرفين اللي تحتهم ناس؛ والاختيار بيجيب المشرف نفسه وعماله ومعداته، فيتدفع لهم مرة واحدة */
  readonly sups = computed(() => [...new Map(this.all().filter((r) => r.supervisorId && r.supervisorName).map((r) => [r.supervisorId, r.supervisorName]))].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'ar')));
  readonly cards = computed(() => {
    const xs = this.all().filter((r) => this.match(r, undefined, 'all')), sum = (f: (r: DuesMonthRow) => bigint) => xs.reduce((a, r) => a + f(r), 0n);
    const prev = sum((r) => amountOf(r.prev)), ahead = sum((r) => { const n = amountOf(r.left); return n < 0n ? -n : 0n; }), settled = sum((r) => this.later(r));
    return { due: cash(prev + sum((r) => amountOf(r.due) + amountOf(r.extras))), prev: prev > 0n ? `منهم ${cash(prev)} باقي سابق` : prev < 0n ? `بعد خصم ${cash(-prev)} سلف سابقة` : '', advances: cash(sum((r) => amountOf(r.advances))), penalty: cash(sum((r) => amountOf(r.penalty))), paid: cash(sum((r) => amountOf(r.paid))),
      left: cash(sum((r) => this.owed(r))), ahead: ahead ? cash(ahead) : '', settled: settled ? cash(settled) : '' };
  });
  row(key: string): DuesMonthRow | null { return key ? this.all().find((r) => personKey(r) === key) ?? null : null; }

  // ---------------- التحديد
  readonly canPay = computed(() => this.canAdd && !!this.data()?.editable);
  readonly payables = computed(() => this.rows().filter((r) => !r.stopped && this.some(r.gross)));
  readonly allOn = computed(() => this.payables().length > 0 && this.payables().every((r) => this.picked().has(personKey(r))));
  readonly pickedTotal = computed(() => cash([...this.picked().values()].reduce((a, t) => a + (typed(t) ?? 0n), 0n)));
  private change(f: (m: Map<string, string>) => void) { this.picked.update((m) => { const x = new Map(m); f(x); return x; }); }
  pick(r: DuesMonthRow, on: boolean) { this.done.set(''); this.change((m) => { if (on) m.set(personKey(r), exact(amountOf(r.payable))); else m.delete(personKey(r)); }); }
  pickAll(on: boolean) { this.done.set(''); this.change((m) => this.payables().forEach((r) => { const k = personKey(r); if (!on) m.delete(k); else if (!m.has(k)) m.set(k, exact(amountOf(r.payable))); })); }
  type(r: DuesMonthRow, text: string) { this.change((m) => m.set(personKey(r), text || ' ')); }
  /** بعد الكتابة: المبلغ بخانتين، والفاضي أو الصفر بيشيل العلامة (إلا اللي هيتخصم من سلفته: الصفر معناه من غير فلوس) */
  tidy(r: DuesMonthRow) { this.change((m) => { const k = personKey(r), n = typed(m.get(k)); if (n || (n === 0n && this.some(r.deduct))) m.set(k, exact(n)); else if (n === 0n || !(m.get(k) ?? '').trim()) m.delete(k); }); }
  clear() { this.picked.set(new Map()); }
  hint(r: DuesMonthRow, text: string): { text: string; over: boolean } | null {
    const n = typed(text), can = amountOf(r.payable); if (n === null) return { text: 'المبلغ مكتوب غلط', over: true };
    const cut = this.some(r.deduct) ? `بعد خصم ${formatMoney(r.deduct)} من السلفة` : '', with_ = (t: string) => [cut, t].filter(Boolean).join('، ');
    if (n > can) return { text: with_(`منهم ${cash(n - can)} سلفة`), over: true };
    if (n < can) return { text: with_(`هيفضل ${cash(can - n)}`), over: false };
    return cut ? { text: cut, over: false } : null;
  }

  toolsSpec(): ToolsSpec {
    const label = this.data()?.label ?? '';
    return { title: `كشف مستحقات ${label}`, file: `كشف-مستحقات-${label.replace(/\s+/g, '-')}.xlsx`, numCols: [5, 6, 7, 8, 9, 10, 11], head: ['الكود', 'الاسم', 'الفئة', 'القسم', 'الحضور', 'باقي سابق', 'المستحق', 'بدلات', 'سلف', 'خصم', 'المدفوع', 'الباقي'],
      rows: this.rows().map((r) => [r.code, r.name, personKind(r.kind), r.departmentName, workText(r), r.prev, r.due, r.extras, r.advances, r.penalty, r.paid, r.left]) };
  }
}
