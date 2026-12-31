import { HttpClient } from '@angular/common/http';
import { Component, computed, effect, inject, OnInit, signal, untracked } from '@angular/core';
import { AskService } from '../core/ask.service';
import { fmtDate, fmtStamp } from '../core/legacy-format';
import { amountOf, cash, exact } from '../core/pay-check';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { errorMessage, SessionService } from '../core/session.service';
import type { ToolsSpec } from './client-tools';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
const money = (v: unknown) => Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** سطر من حركة البنك في الدفاتر: key = رقم سطر القيد في السيرفر، وحالة المطابقة محفوظة هناك */
interface Move { key: string; date: string; number: string; text: string; source: string; into: string; out: string; matched: boolean; who: string }
/** خانتين عرض بس: الحساب نفسه بالأرقام الصحيحة بعد التقريب لست خانات (الرصيد بيتحفظ زي ما اتكتب، نص مش رقم) */
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * تبويب «المطابقة البنكية» في الخزائن والبنوك والشيكات: قارن رصيد كشف البنك برصيد حساب البنك في الدفاتر.
 * علامة السطر ورصيد الكشف بيتحفظوا في السيرفر بصاحبهم وتاريخهم، والقيود نفسها مابتتغيّرش. وبتعرض الفرق والشيكات اللي لسه ما اتحصّلتش/ما اتصرفتش اللي بتفسّر جزء من الفروق،
 * وحركات البنك في الدفاتر سطر بسطر (التحويل سطر وعمولته سطر، زي كشف البنك) عشان تتعلّم على الكشف.
 * الشيك الصادر مش بيخرج من حساب البنك في الدفاتر إلا لما إشعار البنك يتسجّل (أوراق الدفع)، والوارد مش بيدخله إلا بإشعار التحصيل.
 */
@Component({
  selector: 'app-gl-bankrec',
  imports: [FormsModule],
  template: `
    <div id="brPage">
      <p class="page-sub" style="margin:0 0 12px;">قارن رصيد كشف البنك برصيد الحساب في الدفاتر. المطابقة بتتحفظ، ومابتغيّرش القيود.</p>
      @if (error()) { <div class="err" role="alert" id="brError">{{ error() }}</div> }
      <div class="card" style="padding:14px;margin-bottom:14px;">
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end;">
          <div class="field"><label>حساب البنك</label>
            <select id="brBank" class="input" [ngModel]="bankId()" (ngModelChange)="bankId.set($event)"><option value="">— اختار البنك —</option>@for (b of banks(); track b.id) { <option [value]="b.id">{{ b.name }}</option> }</select></div>
          <div class="field"><label>رصيد كشف البنك (من البنك)</label><input id="brStmt" class="input" type="text" inputmode="decimal" dir="ltr" placeholder="0.00" [ngModel]="stmt()" (ngModelChange)="stmt.set($event); typed = true"></div>
          @if (bank() && canEdit()) { <button type="button" class="btn btn-primary" id="brSave" [disabled]="busy() || stmtNum() === null || !to()" (click)="saveBalance()">حفظ رصيد {{ fmtDate(to()) }}</button> }
        </div>
        @if (bank() && savedText(); as s) { <p class="page-sub" id="brSaved" style="margin:10px 0 0;">{{ s }}</p> }
      </div>
      @if (bank(); as b) {
        <div class="stat-row" style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px;">
          <div class="stat-card"><div class="num" id="brBook">{{ m(b.balance) }}</div><div class="lbl">رصيد الدفاتر (قيود مرحّلة)</div></div>
          <div class="stat-card"><div class="num" id="brStmtShown">{{ stmtNum() === null ? '—' : m(stmtNum()) }}</div><div class="lbl">رصيد الكشف</div></div>
          <div class="stat-card"><div class="num" id="brDiff" [style.color]="diff() === null ? null : diff() === 0 ? 'var(--ok,#1b6e3a)' : 'var(--danger,#b3261e)'">{{ diff() === null ? '—' : m(diff()) }}</div><div class="lbl">الفرق (الكشف − الدفاتر)</div></div>
        </div>
        @if (diff() !== null) {
          <div class="card" id="brVerdict" style="padding:12px;margin-bottom:14px;" [style.background]="diff() === 0 ? '#e8f5e9' : '#fff4e5'">
            @if (diff() === 0) { <b>مطابق ✔</b> — رصيد الكشف يساوي رصيد الدفاتر. }
            @else { <b>فيه فرق {{ m(diff()) }}</b> — راجع: رسوم أو عمولات بنكية مش مسجّلة، تحويلات أو إيداعات في الكشف مش مسجّلة، أو إشعارات شيكات اتأخر تسجيلها (الجداول اللي تحت). سجّل اللازم بسند قبض أو صرف أو إشعار شيك وارجع قارن. }
          </div>
        }
        @if (canLines) {
          <div class="card" style="padding:14px;margin-bottom:14px;" id="brMoves">
            <h3 style="margin:0 0 8px;">حركات البنك في الدفاتر</h3>
            <p class="page-sub" style="margin:0 0 8px;">علّم كل سطر لقيته في كشف البنك، والعلامة بتتحفظ باسمك وتاريخها. التحويل سطر وعمولته سطر لوحدها، زي ما البنك بيكتبهم. اللي يفضل من غير علامة هو سبب الفرق.</p>
            <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end;margin-bottom:10px;">
              <div class="field"><label>من</label><input id="brFrom" class="input" type="date" [ngModel]="from()" (ngModelChange)="from.set($event)"></div>
              <div class="field"><label>إلى</label><input id="brTo" class="input" type="date" [ngModel]="to()" (ngModelChange)="to.set($event)"></div>
              <div class="field"><label>عرض</label><select id="brShow" class="input" [ngModel]="show()" (ngModelChange)="show.set($event)"><option value="">كل السطور</option><option value="no">غير مطابق</option><option value="yes">مطابَق</option></select></div>
            </div>
            <div class="table-wrap"><table class="data-table" id="brLines" data-saved>
              <thead><tr><th class="no-sort"><input type="checkbox" id="brAll" aria-label="علّم كل السطور" [checked]="allSeen()" [disabled]="!shown().length || !canEdit() || busy()" (change)="tickAll($event)"></th><th>التاريخ</th><th>القيد</th><th>البيان</th><th>النوع</th><th>داخل البنك</th><th>خارج من البنك</th><th>المطابقة</th></tr></thead>
              <tbody>
                @for (r of shown(); track r.key) {
                  <tr [style.background]="r.matched ? '#eef7ef' : null"><td><input type="checkbox" class="br-tick" [attr.aria-label]="'موجود في كشف البنك: ' + r.text" [checked]="r.matched" [disabled]="!canEdit() || busy()" (change)="tick(r, $event)"></td>
                    <td>{{ fmtDate(r.date) }}</td><td style="font-family:monospace;">{{ r.number }}</td><td>{{ r.text }}</td><td>{{ r.source }}</td><td>{{ r.into ? m(r.into) : '' }}</td><td>{{ r.out ? m(r.out) : '' }}</td><td class="br-state">{{ r.matched ? 'مطابَق' : 'غير مطابق' }}@if (r.who) { <small class="fld-hint" style="display:block;">{{ r.who }}</small> }</td></tr>
                } @empty { <tr><td colspan="8" style="text-align:center;color:var(--ink-soft);">{{ moves().length ? 'مفيش سطور بالحالة دي' : 'مفيش حركات في الفترة دي' }}</td></tr> }
              </tbody>
            </table></div>
            @if (moves().length) {
              <p class="page-sub" id="brSeen" style="margin:10px 0 0;">مطابَق {{ seenCount() }} من {{ moves().length }}. رصيد الدفاتر يوم {{ fmtDate(to()) }} {{ m(closing()) }}، ومن غير السطور اللي مش مطابَقة <b id="brExpected">{{ cash(expected()) }}</b>@if (gap(); as g) { : {{ g }} }</p>
            }
          </div>
        }
        <div class="card" style="padding:14px;margin-bottom:14px;">
          <h3 style="margin:0 0 8px;">شيكات صادرة لسه ما اتصرفتش ({{ out().rows.length }}) — {{ m(out().total) }}</h3>
          <p class="page-sub" style="margin:0 0 8px;">لما البنك يصرفها سجّل «إشعار بنك» من تبويب «حافظة الشيكات»، وتنزل من حساب البنك في الدفاتر.</p>
          <div class="table-wrap"><table class="data-table" id="brOut"><thead><tr><th>المستند</th><th>رقم الشيك</th><th>الطرف</th><th>الاستحقاق</th><th>المبلغ</th></tr></thead><tbody>
            @for (r of out().rows; track r.sourceId) { <tr><td style="font-family:monospace;">{{ r.code }}</td><td style="font-family:monospace;">{{ r.ref || '—' }}</td><td>{{ r.partyName }}</td><td>{{ fmtDate(r.due) || '—' }}</td><td>{{ m(r.amount) }}</td></tr> } @empty { <tr><td colspan="5" style="text-align:center;color:var(--ink-soft);">مفيش</td></tr> }
          </tbody></table></div>
        </div>
        <div class="card" style="padding:14px;">
          <h3 style="margin:0 0 8px;">شيكات واردة لسه ما اتحصّلتش ({{ inn().rows.length }}) — {{ m(inn().total) }}</h3>
          <p class="page-sub" style="margin:0 0 8px;">لما البنك يحصّلها سجّل «إشعار بنك» ويدخل حساب البنك في الدفاتر.</p>
          <div class="table-wrap"><table class="data-table" id="brIn"><thead><tr><th>المستند</th><th>رقم الشيك</th><th>الطرف</th><th>الاستحقاق</th><th>المبلغ</th></tr></thead><tbody>
            @for (r of inn().rows; track r.sourceId) { <tr><td style="font-family:monospace;">{{ r.code }}</td><td style="font-family:monospace;">{{ r.ref || '—' }}</td><td>{{ r.partyName }}</td><td>{{ fmtDate(r.due) || '—' }}</td><td>{{ m(r.amount) }}</td></tr> } @empty { <tr><td colspan="5" style="text-align:center;color:var(--ink-soft);">مفيش</td></tr> }
          </tbody></table></div>
        </div>
      }
    </div>`,
})
export class GlBankrecPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly ask = inject(AskService);
  readonly canLines = inject(SessionService).can('gl.statements');
  readonly canEdit = signal(false);
  readonly busy = signal(false);
  /** المستخدم كتب في خانة الرصيد: المحفوظ مايكتبش فوقها */
  typed = false;
  private readonly saved = signal<{ balance: P; latest: P }>({ balance: null, latest: null });
  readonly savedText = computed(() => {
    const { balance: b, latest: l } = this.saved(), by = (x: P) => `${x.savedBy ? ` — ${x.savedBy}` : ''}، ${fmtStamp(x.savedAt)}`;
    if (b) return `المحفوظ ليوم ${fmtDate(b.date)}: ${cash(amountOf(b.balance))}${by(b)}`;
    return l ? `مفيش رصيد محفوظ ليوم ${fmtDate(this.to())}. آخر محفوظ ${fmtDate(l.date)}: ${cash(amountOf(l.balance))}${by(l)}` : '';
  });
  readonly banks = signal<P[]>([]);
  readonly bankId = signal('');
  readonly stmt = signal('');
  readonly error = signal('');
  readonly pendOut = signal<P>({ rows: [], totals: { amount: '0' } });
  readonly pendIn = signal<P>({ rows: [], totals: { amount: '0' } });
  m = money; fmtDate = fmtDate; cash = cash;
  private readonly day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
  readonly from = signal(`${this.day.slice(0, 8)}01`);
  readonly to = signal(this.day);
  readonly moves = signal<Move[]>([]);
  readonly closing = signal('0');
  readonly show = signal<'' | 'yes' | 'no'>('');
  readonly shown = computed(() => { const s = this.show(); return s ? this.moves().filter((r) => r.matched === (s === 'yes')) : this.moves(); });
  readonly seenCount = computed(() => this.moves().filter((r) => r.matched).length);
  readonly allSeen = computed(() => !!this.shown().length && this.shown().every((r) => r.matched));
  /** رصيد الدفاتر لو شلنا السطور اللي البنك لسه ما كتبهاش: المفروض يساوي رصيد الكشف */
  readonly expected = computed(() => this.moves().filter((r) => !r.matched).reduce((a, r) => a - amountOf(r.into) + amountOf(r.out), amountOf(this.closing())));
  readonly gap = computed(() => { const s = this.stmtNum(); if (s === null) return ''; const d = amountOf(String(round6(s))) - this.expected(); return d ? `لسه فيه فرق ${cash(d)} عن الكشف` : 'قد رصيد الكشف ✔'; });
  readonly bank = computed(() => this.banks().find((b) => b.id === this.bankId()) ?? null);
  readonly stmtNum = computed<number | null>(() => { const s = this.stmt().replace(/[,\s]/g, ''); if (!s || !/^-?\d+(\.\d+)?$/.test(s)) return null; return Number(s); });
  readonly diff = computed<number | null>(() => { const b = this.bank(); const s = this.stmtNum(); return b && s !== null ? round6(s - Number(b.balance || 0)) : null; });
  readonly out = computed(() => ({ rows: this.pendOut().rows as P[], total: this.pendOut().totals.amount }));
  readonly inn = computed(() => ({ rows: this.pendIn().rows as P[], total: this.pendIn().totals.amount }));

  private seq = 0;
  constructor() {
    effect(() => { this.bankId(); untracked(() => { this.typed = false; this.stmt.set(''); this.saved.set({ balance: null, latest: null }); }); });
    effect(() => { const id = this.bank()?.id as string | undefined, from = this.from(), to = this.to(); untracked(() => void this.loadMoves(id, from, to)); });
  }
  private async loadMoves(id: string | undefined, from: string, to: string): Promise<void> {
    const my = ++this.seq; // رد متأخر لفترة أو بنك سابق مايكتبش فوق الأحدث
    if (!id) { this.moves.set([]); return; }
    try {
      const d = await firstValueFrom(this.http.get<P>(`/api/v1/gl/bank-rec/${id}`, { params: { ...(from ? { from } : {}), ...(to ? { to } : {}) } }));
      if (my !== this.seq) return;
      this.canEdit.set(d.canEdit); this.saved.set({ balance: d.balance, latest: d.latest });
      if (!this.typed) this.stmt.set(d.balance ? d.balance.balance.replace(/(\.\d\d)0+$/, '$1') : '');
      const value = (v: string) => (amountOf(v) ? v : '');
      this.moves.set((d.rows as P[]).map((r) => ({ key: r.lineId, date: r.date, number: r.number, text: r.description, source: r.sourceLabel, into: value(r.debit), out: value(r.credit), matched: r.matched, who: r.matched ? `${r.matchedBy || ''}، ${fmtStamp(r.matchedAt)}` : '' })));
      this.closing.set(d.closing ?? '0'); this.error.set('');
    } catch (e) { if (my !== this.seq) return; this.moves.set([]); this.error.set(errorMessage(e)); }
  }
  async tick(r: Move, ev: Event): Promise<void> { await this.mark([r], !r.matched); this.sync(ev, () => !!this.moves().find((x) => x.key === r.key)?.matched); }
  async tickAll(ev: Event): Promise<void> { const on = !this.allSeen(); await this.mark(this.shown().filter((r) => r.matched !== on), on); this.sync(ev, () => this.allSeen()); }
  /** المربع بيرجع للحالة المحفوظة لو المستخدم رجع في كلامه أو الحفظ فشل */
  private sync(ev: Event, on: () => boolean): void { (ev.target as HTMLInputElement).checked = on(); }
  /** تعليم أو فك. الفك بيسأل الأول وبيتسجّل بسببه، والمطابقة القديمة بتفضل في السجل */
  private async mark(rows: Move[], on: boolean): Promise<void> {
    const id = this.bankId(); if (!rows.length || !id) return;
    const body: P = { lineIds: rows.map((r) => r.key) };
    if (!on) {
      const reason = await this.ask.reason(rows.length === 1 ? 'فك مطابقة السطر' : `فك مطابقة ${rows.length} سطور`, { text: 'الفك بيتسجّل باسمك في سجل التدقيق.', ok: 'فك المطابقة', optional: true });
      if (reason === null) return;
      if (reason) body.reason = reason;
    }
    await this.write(`${id}/${on ? 'match' : 'unmatch'}`, body);
  }
  async saveBalance(): Promise<void> { if (await this.write(`${this.bankId()}/balance`, { date: this.to(), balance: this.stmt().replace(/[,\s]/g, '') })) this.typed = false; }
  private async write(path: string, body: P): Promise<boolean> {
    this.busy.set(true); this.error.set('');
    try { await firstValueFrom(this.http.post(`/api/v1/gl/bank-rec/${path}`, body)); await this.loadMoves(this.bankId(), this.from(), this.to()); return true; }
    catch (e) { this.error.set(errorMessage(e)); return false; } finally { this.busy.set(false); }
  }

  toolsSpec(): ToolsSpec | null {
    const b = this.bank(); if (!b) return null;
    const list = (label: string, rows: P[]) => rows.map((r) => [label, r.code, r.ref, r.partyName, r.due, r.amount]);
    return { title: `المطابقة البنكية — ${b.name}`, file: 'المطابقة-البنكية.xlsx', numCols: [5], head: ['البند', 'المستند', 'رقم الشيك', 'الطرف', 'الاستحقاق', 'المبلغ'],
      rows: [['رصيد الدفاتر', '', '', '', '', b.balance], ['رصيد كشف البنك', '', '', '', '', this.stmtNum() ?? ''], ['الفرق (الكشف − الدفاتر)', '', '', '', '', this.diff() ?? ''], ...this.moves().filter((r) => !r.matched).map((r) => ['حركة في الدفاتر غير مطابقة', r.number, '', r.text, r.date, r.into ? r.into : `-${r.out}`]), ...list('شيك صادر لسه ما اتصرفش', this.out().rows), ...list('شيك وارد لسه ما اتحصّلش', this.inn().rows)] };
  }

  async ngOnInit() {
    try {
      const [t, o, i] = await Promise.all([this.http.get<P>('/api/v1/gl/treasuries'), this.http.get<P>('/api/v1/cheques/pending?direction=out'), this.http.get<P>('/api/v1/cheques/pending?direction=in')].map((x) => firstValueFrom(x)));
      this.banks.set(((t as P).rows as P[]).filter((r) => /بنك/.test(`${r.kindLabel} ${r.kind}`))); this.pendOut.set(o); this.pendIn.set(i);
    } catch (e) { this.error.set(errorMessage(e)); }
  }
}
