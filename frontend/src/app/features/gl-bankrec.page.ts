import { HttpClient } from '@angular/common/http';
import { Component, computed, effect, inject, OnInit, signal, untracked } from '@angular/core';
import { fmtDate } from '../core/legacy-format';
import { amountOf, cash, exact } from '../core/pay-check';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { errorMessage, SessionService } from '../core/session.service';
import type { ToolsSpec } from './client-tools';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
const money = (v: unknown) => Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** سطر من حركة البنك في الدفاتر: key ثابت مهما الفترة اتغيّرت (القيد ورقم السطر فيه) */
interface Move { key: string; date: string; number: string; text: string; source: string; into: string; out: string }
/** خانتين عرض بس: الحساب نفسه بالأرقام الصحيحة بعد التقريب لست خانات (مفيش تخزين هنا) */
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * تبويب «المطابقة البنكية» في الخزائن والبنوك والشيكات: قارن رصيد كشف البنك برصيد حساب البنك في الدفاتر.
 * ورقة عمل للمراجعة بس (من غير تخزين): بتعرض الفرق والشيكات اللي لسه ما اتحصّلتش/ما اتصرفتش اللي بتفسّر جزء من الفروق،
 * وحركات البنك في الدفاتر سطر بسطر (التحويل سطر وعمولته سطر، زي كشف البنك) عشان تتعلّم على الكشف.
 * الشيك الصادر مش بيخرج من حساب البنك في الدفاتر إلا لما إشعار البنك يتسجّل (أوراق الدفع)، والوارد مش بيدخله إلا بإشعار التحصيل.
 */
@Component({
  selector: 'app-gl-bankrec',
  imports: [FormsModule],
  template: `
    <div id="brPage">
      <p class="page-sub" style="margin:0 0 12px;">قارن رصيد كشف البنك برصيد الحساب في الدفاتر. ورقة مراجعة بس، ومفيش حاجة بتتخزن.</p>
      @if (error()) { <div class="err" role="alert" id="brError">{{ error() }}</div> }
      <div class="card" style="padding:14px;margin-bottom:14px;">
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end;">
          <div class="field"><label>حساب البنك</label>
            <select id="brBank" class="input" [ngModel]="bankId()" (ngModelChange)="bankId.set($event)"><option value="">— اختار البنك —</option>@for (b of banks(); track b.id) { <option [value]="b.id">{{ b.name }}</option> }</select></div>
          <div class="field"><label>رصيد كشف البنك (من البنك)</label><input id="brStmt" class="input" type="text" inputmode="decimal" dir="ltr" placeholder="0.00" [ngModel]="stmt()" (ngModelChange)="stmt.set($event)"></div>
        </div>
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
            <p class="page-sub" style="margin:0 0 8px;">علّم كل سطر لقيته في كشف البنك. التحويل سطر وعمولته سطر لوحدها، زي ما البنك بيكتبهم. اللي يفضل من غير علامة هو سبب الفرق.</p>
            <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end;margin-bottom:10px;">
              <div class="field"><label>من</label><input id="brFrom" class="input" type="date" [ngModel]="from()" (ngModelChange)="from.set($event)"></div>
              <div class="field"><label>إلى</label><input id="brTo" class="input" type="date" [ngModel]="to()" (ngModelChange)="to.set($event)"></div>
            </div>
            <div class="table-wrap"><table class="data-table" id="brLines">
              <thead><tr><th class="no-sort"><input type="checkbox" id="brAll" aria-label="علّم كل السطور" [checked]="allSeen()" [disabled]="!moves().length" (change)="tickAll()"></th><th>التاريخ</th><th>القيد</th><th>البيان</th><th>النوع</th><th>داخل البنك</th><th>خارج من البنك</th></tr></thead>
              <tbody>
                @for (r of moves(); track r.key) {
                  <tr [style.background]="seen().has(r.key) ? '#eef7ef' : null"><td><input type="checkbox" class="br-tick" [attr.aria-label]="'موجود في كشف البنك: ' + r.text" [checked]="seen().has(r.key)" (change)="tick(r.key)"></td>
                    <td>{{ fmtDate(r.date) }}</td><td style="font-family:monospace;">{{ r.number }}</td><td>{{ r.text }}</td><td>{{ r.source }}</td><td>{{ r.into ? m(r.into) : '' }}</td><td>{{ r.out ? m(r.out) : '' }}</td></tr>
                } @empty { <tr><td colspan="7" style="text-align:center;color:var(--ink-soft);">مفيش حركات في الفترة دي</td></tr> }
              </tbody>
            </table></div>
            @if (moves().length) {
              <p class="page-sub" id="brSeen" style="margin:10px 0 0;">متعلّم {{ seenCount() }} من {{ moves().length }}. رصيد الدفاتر يوم {{ fmtDate(to()) }} {{ m(closing()) }}، ومن غير السطور اللي مش متعلّمة <b id="brExpected">{{ cash(expected()) }}</b>@if (gap(); as g) { : {{ g }} }</p>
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
  readonly canLines = inject(SessionService).can('gl.statements');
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
  readonly seen = signal<ReadonlySet<string>>(new Set());
  readonly seenCount = computed(() => this.moves().filter((r) => this.seen().has(r.key)).length);
  readonly allSeen = computed(() => !!this.moves().length && this.seenCount() === this.moves().length);
  /** رصيد الدفاتر لو شلنا السطور اللي البنك لسه ما كتبهاش: المفروض يساوي رصيد الكشف */
  readonly expected = computed(() => this.moves().filter((r) => !this.seen().has(r.key)).reduce((a, r) => a - amountOf(r.into) + amountOf(r.out), amountOf(this.closing())));
  readonly gap = computed(() => { const s = this.stmtNum(); if (s === null) return ''; const d = amountOf(String(round6(s))) - this.expected(); return d ? `لسه فيه فرق ${cash(d)} عن الكشف` : 'قد رصيد الكشف ✔'; });
  readonly bank = computed(() => this.banks().find((b) => b.id === this.bankId()) ?? null);
  readonly stmtNum = computed<number | null>(() => { const s = this.stmt().replace(/[,\s]/g, ''); if (!s || !/^-?\d+(\.\d+)?$/.test(s)) return null; return Number(s); });
  readonly diff = computed<number | null>(() => { const b = this.bank(); const s = this.stmtNum(); return b && s !== null ? round6(s - Number(b.balance || 0)) : null; });
  readonly out = computed(() => ({ rows: this.pendOut().rows as P[], total: this.pendOut().totals.amount }));
  readonly inn = computed(() => ({ rows: this.pendIn().rows as P[], total: this.pendIn().totals.amount }));

  private seq = 0;
  constructor() {
    effect(() => { this.bankId(); untracked(() => this.seen.set(new Set())); });
    effect(() => { const id = this.bank()?.accountId as string | undefined, from = this.from(), to = this.to(); untracked(() => void this.loadMoves(id, from, to)); });
  }
  private async loadMoves(accountId: string | undefined, from: string, to: string): Promise<void> {
    const my = ++this.seq; // رد متأخر لفترة أو بنك سابق مايكتبش فوق الأحدث
    if (!accountId || !this.canLines) { this.moves.set([]); return; }
    try {
      const d = await firstValueFrom(this.http.get<P>(`/api/v1/gl/reports/statement/${accountId}`, { params: { ...(from ? { from } : {}), ...(to ? { to } : {}) } }));
      if (my !== this.seq) return;
      const nth = new Map<string, number>(), value = (v: string) => (amountOf(v) ? v : '');
      this.moves.set((d.rows as P[]).map((r) => { const n = nth.get(r.journalId) ?? 0; nth.set(r.journalId, n + 1); return { key: `${r.journalId}:${n}`, date: r.date, number: r.number, text: r.description, source: r.sourceLabel, into: value(r.debit), out: value(r.credit) }; }));
      this.closing.set(d.closing); this.error.set('');
    } catch (e) { if (my !== this.seq) return; this.moves.set([]); this.error.set(errorMessage(e)); }
  }
  tick(key: string): void { this.seen.update((s) => { const n = new Set(s); if (!n.delete(key)) n.add(key); return n; }); }
  tickAll(): void { const all = this.allSeen(), keys = this.moves().map((r) => r.key); this.seen.update((s) => { const n = new Set(s); for (const k of keys) if (all) n.delete(k); else n.add(k); return n; }); }

  toolsSpec(): ToolsSpec | null {
    const b = this.bank(); if (!b) return null;
    const list = (label: string, rows: P[]) => rows.map((r) => [label, r.code, r.ref, r.partyName, r.due, r.amount]);
    return { title: `المطابقة البنكية — ${b.name}`, file: 'المطابقة-البنكية.xlsx', numCols: [5], head: ['البند', 'المستند', 'رقم الشيك', 'الطرف', 'الاستحقاق', 'المبلغ'],
      rows: [['رصيد الدفاتر', '', '', '', '', b.balance], ['رصيد كشف البنك', '', '', '', '', this.stmtNum() ?? ''], ['الفرق (الكشف − الدفاتر)', '', '', '', '', this.diff() ?? ''], ...this.moves().filter((r) => !this.seen().has(r.key)).map((r) => ['حركة في الدفاتر مش متعلّمة في الكشف', r.number, '', r.text, r.date, r.into ? r.into : `-${r.out}`]), ...list('شيك صادر لسه ما اتصرفش', this.out().rows), ...list('شيك وارد لسه ما اتحصّلش', this.inn().rows)] };
  }

  async ngOnInit() {
    try {
      const [t, o, i] = await Promise.all([this.http.get<P>('/api/v1/gl/treasuries'), this.http.get<P>('/api/v1/cheques/pending?direction=out'), this.http.get<P>('/api/v1/cheques/pending?direction=in')].map((x) => firstValueFrom(x)));
      this.banks.set(((t as P).rows as P[]).filter((r) => /بنك/.test(`${r.kindLabel} ${r.kind}`))); this.pendOut.set(o); this.pendIn.set(i);
    } catch (e) { this.error.set(errorMessage(e)); }
  }
}
