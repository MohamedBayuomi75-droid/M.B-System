import { Component } from '@angular/core';
import { ParamMap } from '@angular/router';
import { AccountingBase, GL_HEAD_END, GL_HEAD_START, GL_IMPORTS, GL_MODALS } from './accounting.base';

/** المحاسبة العامة — دفتر الأستاذ (بالحساب أو الطرف أو مركز التكلفة) وميزان المراجعة */
@Component({
  selector: 'app-gl-reports',
  imports: [...GL_IMPORTS],
  template: GL_HEAD_START + `` + GL_HEAD_END + `
      @switch (tab()) {
        @case ('reports') {
          <div class="tk-tabs no-print" id="glRepTabs">
            <button type="button" class="tab-btn" data-tab="tb" [class.active]="rtab() === 'tb'" (click)="showReport('tb')">ميزان المراجعة</button>
            <button type="button" class="tab-btn" data-tab="ledger" [class.active]="rtab() === 'ledger'" (click)="showReport('ledger')">دفتر الأستاذ</button>
          </div>
          @if (rtab() === 'tb') {
            <div class="filters-bar" id="glRepFilters">
              <input type="search" class="input" id="glTbSearch" placeholder="بحث بالكود أو اسم الحساب..." style="min-width:200px;" [(ngModel)]="rf.q" (ngModelChange)="load()">
              <select id="glTbLevel" class="input" [(ngModel)]="rf.level" (ngModelChange)="load()"><option value="">تفصيلي (كل حساب)</option><option value="1">المستوى 1 (المجموعات)</option><option value="2">المستوى 2</option><option value="3">المستوى 3</option><option value="4">المستوى 4</option></select>
              <label style="font-size:13px;">من <input type="date" class="input" id="glRepFrom" [(ngModel)]="rf.from" (ngModelChange)="load()"></label>
              <label style="font-size:13px;">لحد <input type="date" class="input" id="glRepTo" [(ngModel)]="rf.to" (ngModelChange)="load()"></label>
              <select id="glRepCc" class="input" [(ngModel)]="rf.costCenterId" (ngModelChange)="load()"><option value="">كل مراكز التكلفة</option>@for (c of jopts()?.costCenters || []; track c.id) { <option [value]="c.id">{{ c.code }} — {{ c.name }}</option> }</select>
            </div>
            @if (tb(); as b) {
              @if (b.alerts.openingAccount || b.alerts.reversed.length) {
                <div class="gl-note" role="alert" id="glTbAlerts">
                  @if (b.alerts.openingAccount; as x) { <div id="glTbOpening"><strong>{{ x.code }} — {{ x.name }} عليه {{ money(x.amount) }} {{ sideLabel(x.side) }}، والمفروض 0.00.</strong> {{ x.reason }}.</div> }
                  @if (b.alerts.reversed.length) { <div id="glTbReversed"><strong>حسابات رصيدها عكس طبيعتها ({{ b.alerts.reversed.length }}):</strong>
                    <ul>@for (x of b.alerts.reversed; track x.accountId) { <li [attr.data-code]="x.code"><a href="#" (click)="$event.preventDefault(); openStatement(x.accountId)">{{ x.code }} — {{ x.name }}</a>: {{ money(x.amount) }} {{ sideLabel(x.side) }} — {{ x.reason }}.</li> }</ul></div> }
                </div>
              }
              @if (b.alerts.unclosed; as u) { <p class="page-sub" id="glTbUnclosed" style="margin:0 0 10px;">الافتتاحي فيه {{ u.profit.startsWith('-') ? 'خسارة' : 'ربح' }} من قبل الفترة {{ money(u.profit.replace('-', '')) }} لسه على حسابات الإيرادات والمصروفات، لأن سنتها ماتقفلتش. «قيد إقفال السنة» من «الفترات المالية والإقفال» بينقله للأرباح المحتجزة.</p> }
              <div class="section-title">ميزان المراجعة <span class="badge {{ b.balanced ? 'badge-ok' : 'badge-err' }}" id="glTbBalanced">{{ b.balanced ? 'متوازن' : 'مش متوازن' }}</span></div>
              <div style="margin-bottom:8px;"><app-page-tools [spec]="tbSpec(b)" /></div>
              <div class="table-wrap"><table class="data-table" id="glTbTable">
                <thead><tr><th rowspan="2">الكود</th><th rowspan="2">الحساب</th><th colspan="2">الافتتاحي</th><th colspan="2">الحركة</th><th colspan="2">الختامي</th></tr><tr><th>مدين</th><th>دائن</th><th>مدين</th><th>دائن</th><th>مدين</th><th>دائن</th></tr></thead>
                <tbody>
                  @for (r of b.rows; track r.accountId) {
                    <tr [attr.data-code]="r.code"><td style="font-family:monospace;"><a href="#" class="tb-acc" [attr.data-code]="r.code" title="افتح دفتر الأستاذ" (click)="$event.preventDefault(); openStatement(r.accountId)">{{ r.code }}</a></td><td>{{ r.name }}</td>
                      <td>{{ money(r.openDebit) }}</td><td>{{ money(r.openCredit) }}</td><td>{{ money(r.debit) }}</td><td>{{ money(r.credit) }}</td><td>{{ money(r.closeDebit) }}</td><td>{{ money(r.closeCredit) }}</td></tr>
                  } @empty { <tr><td colspan="8" style="text-align:center;color:var(--ink-soft);padding:24px;">{{ b.filter.q ? 'مفيش حساب بالكود أو الاسم ده فيه حركة' : 'لا قيود مرحّلة في الفترة دي' }}</td></tr> }
                </tbody>
                <tfoot>
                  @if (b.shownTotals; as t) { <tr style="font-weight:700;" id="glTbShown"><td colspan="2">إجمالي نتيجة البحث</td><td>{{ money(t.openDebit) }}</td><td>{{ money(t.openCredit) }}</td><td>{{ money(t.debit) }}</td><td>{{ money(t.credit) }}</td><td>{{ money(t.closeDebit) }}</td><td>{{ money(t.closeCredit) }}</td></tr> }
                  <tr style="font-weight:700;" id="glTbTotals"><td colspan="2">{{ b.shownTotals ? 'إجمالي الميزان كله' : 'الإجمالي' }}</td><td>{{ money(b.totals.openDebit) }}</td><td>{{ money(b.totals.openCredit) }}</td><td>{{ money(b.totals.debit) }}</td><td>{{ money(b.totals.credit) }}</td><td>{{ money(b.totals.closeDebit) }}</td><td>{{ money(b.totals.closeCredit) }}</td></tr>
                </tfoot>
              </table></div>
            }
          } @else {
            <div class="filters-bar" id="glLedFilters">
              <select id="glLedAccount" class="input" style="max-width:300px;" [(ngModel)]="lf.accountId" (ngModelChange)="loadLedger()"><option value="">كل الحسابات</option>
                @if (ledgerExtra(); as a) { <option [value]="a.id">{{ a.code }} — {{ a.name }}</option> }
                @for (a of jopts()?.accounts || []; track a.id) { <option [value]="a.id">{{ a.code }} — {{ a.name }}</option> }</select>
              <select id="glLedPartyType" class="input" [(ngModel)]="lf.partyType" (ngModelChange)="pickPartyType()"><option value="">كل الأطراف</option>@for (t of jopts()?.partyTypes || []; track t.code) { <option [value]="t.code">{{ t.label }}</option> }</select>
              @if (lf.partyType) { <select id="glLedParty" class="input" style="max-width:240px;" [(ngModel)]="lf.partyId" (ngModelChange)="loadLedger()"><option value="">— اختر {{ partyLabel(lf.partyType) }} —</option>@for (p of partiesOf(lf.partyType); track p.id) { <option [value]="p.id">{{ (p.code ? p.code + ' — ' : '') + p.name }}</option> }</select> }
              <select id="glLedCc" class="input" style="max-width:240px;" [(ngModel)]="lf.costCenterId" (ngModelChange)="loadLedger()"><option value="">كل مراكز التكلفة</option>@for (c of jopts()?.costCenters || []; track c.id) { <option [value]="c.id">{{ c.code }} — {{ c.name }}</option> }</select>
              <label style="font-size:13px;">من <input type="date" class="input" id="glLedFrom" [(ngModel)]="rf.from" (ngModelChange)="loadLedger()"></label>
              <label style="font-size:13px;">لحد <input type="date" class="input" id="glLedTo" [(ngModel)]="rf.to" (ngModelChange)="loadLedger()"></label>
            </div>
            @if (st(); as s) {
              <div class="section-title" id="glStTitle">دفتر أستاذ {{ ledgerTitle(s) }} @if (s.account) { <span style="font-weight:600;font-size:12px;color:var(--ink-soft);">({{ s.account.typeLabel }}{{ s.account.includesChildren ? '، شامل الفروع' : '' }})</span> }</div>
              <div style="margin-bottom:8px;"><app-page-tools [spec]="ledgerSpec(s)" /></div>
              <div class="table-wrap"><table class="data-table" id="glStTable">
                <thead><tr><th>التاريخ</th><th>القيد</th><th>البيان</th><th>المستند الأصلي</th><th>الحساب</th><th>الطرف</th><th>مركز التكلفة</th><th>مدين</th><th>دائن</th><th>الرصيد ({{ s.normalSide === 'debit' ? 'مدين' : 'دائن' }})</th></tr></thead>
                <tbody>
                  <tr style="font-weight:700;"><td colspan="9">الرصيد الافتتاحي</td><td id="glStOpening">{{ money(s.opening) }}</td></tr>
                  @for (r of s.rows; track $index) {
                    <tr class="gl-led-row" [attr.data-journal]="r.journalId" style="cursor:pointer;" title="افتح القيد" (click)="openJournalDetail(r.journalId)">
                      <td>{{ fmtDate(r.date) }}</td><td style="font-family:monospace;white-space:nowrap;"><a href="#" class="led-journal" (click)="$event.preventDefault(); $event.stopPropagation(); openJournalDetail(r.journalId)">{{ r.number }}</a></td><td>{{ r.description }}</td>
                      <td>@if (hasSource(r)) { <a href="#" class="led-source" (click)="$event.preventDefault(); $event.stopPropagation(); openRowSource(r)">{{ r.sourceLabel }}</a> } @else { {{ r.sourceLabel || 'قيد يدوي' }} }</td>
                      <td>{{ r.accountCode }} — {{ r.accountName }}</td><td>{{ r.party || '—' }}</td><td>{{ r.costCenter || '—' }}</td><td>{{ money(r.debit) }}</td><td>{{ money(r.credit) }}</td><td>{{ money(r.balance) }}</td></tr>
                  } @empty { <tr><td colspan="10" style="text-align:center;color:var(--ink-soft);padding:24px;">مفيش حركة مرحّلة في الفترة دي</td></tr> }
                </tbody>
                <tfoot><tr style="font-weight:700;"><td colspan="7">الإجمالي والرصيد الختامي</td><td>{{ money(s.totals.debit) }}</td><td>{{ money(s.totals.credit) }}</td><td id="glStClosing">{{ money(s.closing) }}</td></tr></tfoot>
              </table></div>
            } @else if (!error()) { <p class="muted" id="glLedHint" style="padding:18px 4px;">اختار حساب أو طرف أو مركز تكلفة، وهتظهر حركته برصيدها الجاري.</p> }
          }
        }
      }
    </div>` + GL_MODALS,
})
export class GlReportsPage extends AccountingBase {
  /** `?account=` أو `?partyType=&partyId=` أو `?costCenterId=`: دفتر الأستاذ مباشرةً */
  protected override readQuery(q: ParamMap): void {
    const v = (k: string) => q.get(k) || '';
    this.rf.from = v('from'); this.rf.to = v('to');
    this.lf = { accountId: v('account'), partyType: v('partyType'), partyId: v('partyId'), costCenterId: v('costCenterId') };
    if (this.lf.partyType) void this.loadParties(this.lf.partyType);
    if (this.lf.accountId || this.lf.partyId || this.lf.costCenterId || v('view') === 'ledger') this.rtab.set('ledger');
    else if (!this.rf.from && !this.rf.to) this.rf.from = `${new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date()).slice(0, 4)}-01-01`; // الميزان: من أول السنة، واللي قبلها في الافتتاحي
  }
  sideLabel(side: string) { return side === 'debit' ? 'مدين' : 'دائن'; }
  /** الجدولين رأسهم من صفين أو فيهم صفوف مدموجة، فالتصدير من البيانات نفسها */
  tbSpec(b: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
    const K = ['openDebit', 'openCredit', 'debit', 'credit', 'closeDebit', 'closeCredit'];
    return { title: 'ميزان المراجعة', file: 'ميزان-المراجعة.xlsx', head: ['الكود', 'الحساب', 'افتتاحي مدين', 'افتتاحي دائن', 'حركة مدين', 'حركة دائن', 'ختامي مدين', 'ختامي دائن'],
      rows: b.rows.map((r: any) => [r.code, r.name, ...K.map((k) => r[k])]), numCols: [2, 3, 4, 5, 6, 7], total: ['', 'الإجمالي', ...K.map((k) => (b.shownTotals || b.totals)[k])] }; // eslint-disable-line @typescript-eslint/no-explicit-any
  }
  ledgerSpec(s: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
    return { title: `دفتر أستاذ ${this.ledgerTitle(s)}`.replace(/[\\/?*[\]:]/g, ' '), file: 'دفتر-الأستاذ.xlsx', head: ['التاريخ', 'القيد', 'البيان', 'المستند الأصلي', 'كود الحساب', 'الحساب', 'الطرف', 'مركز التكلفة', 'مدين', 'دائن', 'الرصيد'], numCols: [8, 9, 10],
      rows: [['', '', 'الرصيد الافتتاحي', '', '', '', '', '', '', '', s.opening], ...s.rows.map((r: any) => [r.date, r.number, r.description, r.sourceLabel || 'قيد يدوي', r.accountCode, r.accountName, r.party, r.costCenter, r.debit, r.credit, r.balance])], // eslint-disable-line @typescript-eslint/no-explicit-any
      total: ['', '', 'الإجمالي والرصيد الختامي', '', '', '', '', '', s.totals.debit, s.totals.credit, s.closing] };
  }
}
