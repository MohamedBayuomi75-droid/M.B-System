import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { fmtDate } from '../core/legacy-format';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { errorMessage } from '../core/session.service';
import type { ToolsSpec } from './client-tools';

/* eslint-disable @typescript-eslint/no-explicit-any */
type P = any;
const money = (v: unknown) => Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** خانتين عرض بس: الحساب نفسه بالأرقام الصحيحة بعد التقريب لست خانات (مفيش تخزين هنا) */
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * تبويب «المطابقة البنكية» في الخزائن والبنوك والشيكات: قارن رصيد كشف البنك برصيد حساب البنك في الدفاتر.
 * ورقة عمل للمراجعة بس (من غير تخزين): بتعرض الفرق والشيكات اللي لسه ما اتحصّلتش/ما اتصرفتش اللي بتفسّر جزء من الفروق.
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
  readonly banks = signal<P[]>([]);
  readonly bankId = signal('');
  readonly stmt = signal('');
  readonly error = signal('');
  readonly pendOut = signal<P>({ rows: [], totals: { amount: '0' } });
  readonly pendIn = signal<P>({ rows: [], totals: { amount: '0' } });
  m = money; fmtDate = fmtDate;
  readonly bank = computed(() => this.banks().find((b) => b.id === this.bankId()) ?? null);
  readonly stmtNum = computed<number | null>(() => { const s = this.stmt().replace(/[,\s]/g, ''); if (!s || !/^-?\d+(\.\d+)?$/.test(s)) return null; return Number(s); });
  readonly diff = computed<number | null>(() => { const b = this.bank(); const s = this.stmtNum(); return b && s !== null ? round6(s - Number(b.balance || 0)) : null; });
  readonly out = computed(() => ({ rows: this.pendOut().rows as P[], total: this.pendOut().totals.amount }));
  readonly inn = computed(() => ({ rows: this.pendIn().rows as P[], total: this.pendIn().totals.amount }));

  toolsSpec(): ToolsSpec | null {
    const b = this.bank(); if (!b) return null;
    const list = (label: string, rows: P[]) => rows.map((r) => [label, r.code, r.ref, r.partyName, r.due, r.amount]);
    return { title: `المطابقة البنكية — ${b.name}`, file: 'المطابقة-البنكية.xlsx', numCols: [5], head: ['البند', 'المستند', 'رقم الشيك', 'الطرف', 'الاستحقاق', 'المبلغ'],
      rows: [['رصيد الدفاتر', '', '', '', '', b.balance], ['رصيد كشف البنك', '', '', '', '', this.stmtNum() ?? ''], ['الفرق (الكشف − الدفاتر)', '', '', '', '', this.diff() ?? ''], ...list('شيك صادر لسه ما اتصرفش', this.out().rows), ...list('شيك وارد لسه ما اتحصّلش', this.inn().rows)] };
  }

  async ngOnInit() {
    try {
      const [t, o, i] = await Promise.all([this.http.get<P>('/api/v1/gl/treasuries'), this.http.get<P>('/api/v1/cheques/pending?direction=out'), this.http.get<P>('/api/v1/cheques/pending?direction=in')].map((x) => firstValueFrom(x)));
      this.banks.set(((t as P).rows as P[]).filter((r) => /بنك/.test(`${r.kindLabel} ${r.kind}`))); this.pendOut.set(o); this.pendIn.set(i);
    } catch (e) { this.error.set(errorMessage(e)); }
  }
}
