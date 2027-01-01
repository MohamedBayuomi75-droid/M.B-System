import { PersonChangeComponent } from './person-change.component';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { formatCost } from '../core/money';

import { errorMessage } from '../core/session.service';
import { AttachmentsPanelComponent } from './attachments-panel.component';
import { PageToolsComponent } from './client-tools';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;
const LIST: Record<string, { path: string; page: string; coll: string }> = {
  worker: { path: '/workers', page: 'workers', coll: 'workers' }, supervisor: { path: '/supervisors', page: 'supervisors', coll: 'supervisors' },
  driver: { path: '/drivers', page: 'drivers', coll: 'drivers' }, employee: { path: '/employees', page: 'employees', coll: 'employees' },
};
/** fmtMoney / fmtDate (helpers.js) */
const fmtNum = (v: unknown) => (Number(v) || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
const fmtMoney = (v: unknown) => formatCost(v as string | number);
const fmtDate = (v: unknown) => { const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${Number(m[3])}/${Number(m[2])}/${m[1]}` : v ? String(v) : ''; };
const INS: Record<string, string> = { insured: 'مؤمن عليه', uninsured: 'غير مؤمن عليه', pending: 'قيد التسجيل' };
const ST: Record<string, string> = { valid: 'سارية', active: 'سارية', expired: 'منتهية' };

/**
 * صفحة الشخص (personDetail / employeeDetail) — 13م.4أ، DEC-0156 م-2، بنفس شكل pages-person-detail.js: كارت البيانات بأعمدته التلاتة،
 * والتنبيهات (إخفاء/إظهار) والملاحظات اليدوية، والمستندات، والحساب المالي بفتراته وحالة استلام القبض والجداول التلاتة.
 * الكل من `/api/v1/person-page` (نفس سجلات الشخص — ق-2). التعديل من نافذة القايمة (`?open=`)، والصرف والخصم من شاشة المستحقات،
 * وطباعة الكشف من الشاشة الكاملة لحد 13م.5 (ق-4).
 */
@Component({
  selector: 'app-person-page',
  imports: [FormsModule, RouterLink, AttachmentsPanelComponent, PageToolsComponent, PersonChangeComponent],
  template: `
    @if (error()) { <div class="alert alert-danger" id="pdError">{{ error() }}</div> }
    @if (d(); as d) {
      @let p = d.person;
      <div class="page eq-detail-page person-detail-page" id="personPage" [attr.data-kind]="d.kind">
        <div class="eq-detail-head">
          <div>
            <h2 class="page-title" style="margin:8px 0 0;">{{ p.name }} <span style="font-size:14px;color:var(--ink-soft);">{{ p.code }}</span></h2>
            <p class="page-sub" style="margin:4px 0 0;">{{ d.kindLabel }} · {{ d.view.statusLabel }}</p>
          </div>
          <div class="eq-detail-actions btn-row">
            @if (d.can.edit) { <button type="button" class="btn btn-outline" id="btnPersonChange" (click)="changing.set(true)">🔁 طلب تغيير وظيفي</button> }
            @if (changing()) { <mb-person-change [kind]="kind" [personId]="id" (closed)="changing.set(false); load()" /> }
            @if (d.can.edit) { <a class="btn btn-primary" id="btnPersonDetEdit" [routerLink]="[list().path]" [queryParams]="{ open: p.id }">تعديل البيانات</a> }
          </div>
        </div>

        <section class="settings-card pd-info" id="pdInfo">
          <div class="pd-info-head"><span class="pd-avatar">{{ (p.name || '؟').trim().charAt(0) }}</span>
            <div><div class="pd-name">{{ p.name }}</div><div class="pd-meta"><span class="pd-chip">{{ d.kindLabel }}</span><span class="pd-chip">{{ p.code || '—' }}</span><span class="pd-chip ok">{{ d.view.statusLabel }}</span></div></div></div>
          <div class="pd-info-cols">
            @for (col of cols(); track col.h) {
              <div class="pd-col"><h5>{{ col.h }}</h5>
                @for (f of col.f; track f.k) { <div class="pd-f" [attr.data-f]="f.k"><span class="pd-f-ico">{{ f.i }}</span><div><em>{{ f.k }}</em><b>{{ f.v || '—' }}@if (f.chip) { <span class="pd-chip" [class.bad]="f.bad" [class.ok]="f.ok"> {{ f.chip }}</span> }</b></div></div> }
              </div>
            }
          </div>
        </section>

        <div class="pd-grid2">
          <div class="settings-card person-notes-card pn-compact" id="pdNotes">
            <div class="pn-title">الملاحظات والتنبيهات</div>
            <div class="pn-split">
              <div class="pn-col">
                <div class="pn-block pn-active">
                  <div class="pn-block-h"><span>تنبيهات البرنامج</span><span class="pn-badge">{{ d.issues.length }}</span></div>
                  @if (d.issues.length) {
                    <div class="pn-list" id="pdIssues">@for (i of d.issues; track i) { <div class="pn-item"><span class="pn-dot">•</span><span class="pn-txt">{{ i }}</span><button type="button" class="pn-btn btn-dismiss-issue" [disabled]="!d.can.edit || busy()" (click)="act('dismiss', i)">إخفاء</button></div> }</div>
                  } @else { <div class="pn-empty ok">✓ لا تنبيهات</div> }
                </div>
                <div class="pn-block pn-hidden">
                  <div class="pn-block-h"><span>تنبيهات مخفاة</span><span class="pn-badge muted">{{ d.dismissed.length }}</span></div>
                  @if (d.dismissed.length) {
                    <div class="pn-list" id="pdDismissed">@for (t of d.dismissed; track $index) { <div class="pn-item"><span class="pn-dot">•</span><span class="pn-txt muted">{{ t }}</span><button type="button" class="pn-btn restore btn-restore-issue" [disabled]="!d.can.edit || busy()" (click)="act('restore', t)">إظهار</button></div> }</div>
                  } @else { <div class="pn-empty">لا تنبيهات مخفاة</div> }
                </div>
              </div>
              <div class="pn-col">
                <div class="pn-block pn-manual">
                  <div class="pn-block-h"><span>ملاحظات يدوية</span><span class="pn-badge muted">{{ d.notesLog.length }}</span></div>
                  <div id="personDetNotesLog" class="pn-list">
                    @for (n of d.notesLog; track n.id + $index) { <div class="pn-item"><span class="pn-dot">•</span><span class="pn-txt">{{ n.text }}</span><button type="button" class="pn-btn del btn-person-del-note" [attr.data-nid]="n.id" [disabled]="!d.can.edit || busy()" (click)="delNote(n.id)">حذف</button></div> }
                    @empty { <div class="pn-empty">لا ملاحظات</div> }
                  </div>
                  <div class="pn-add">
                    <input class="input" id="personDetNewNote" placeholder="أضف ملاحظة..." [(ngModel)]="note" [disabled]="!d.can.edit" (keyup.enter)="addNote()">
                    <button type="button" class="btn btn-primary btn-sm" id="btnPersonDetSaveNote" [disabled]="!d.can.edit || busy()" (click)="addNote()">حفظ</button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <section class="settings-card pd-docs" id="pdDocs">
            <div class="pd-card-h"><span>📎 المستندات والمرفقات</span><span class="pn-badge">{{ d.documents.length }}</span></div>
            <div class="pd-doc-list">
              @for (i of d.documents; track $index) {
                <div class="pd-doc"><span class="pd-doc-ico">{{ icon(i.name) }}</span><div class="pd-doc-b"><b [title]="i.name">{{ i.name }}</b><span>{{ i.src || '—' }}@if (i.date) { · {{ fmtDate(i.date) }} }</span></div>
                  @if (i.expiry) { <span class="pd-chip" [class.bad]="i.expiry < d.today" [class.ok]="i.expiry >= d.today">{{ i.expiry < d.today ? 'منتهي' : 'ساري حتى' }} {{ fmtDate(i.expiry) }}</span> }</div>
              } @empty { <div class="pn-empty">لا مرفقات</div> }
            </div>
            <app-attachments [collection]="list().coll" [recordId]="p.id" [canEdit]="d.can.edit" />
          </section>
        </div>

        @if (d.finance; as f) {
          <section class="settings-card pf-card" id="personFin">
            <div class="pf-head">
              <div class="section-title" style="margin:0;">💰 الحساب المالي — {{ rangeLabel() }}</div>
              <div class="pf-pers">@for (x of pers; track x.v) { <button type="button" class="ac-pill pf-per" [class.is-on]="period === x.v" [attr.data-per]="x.v" (click)="setPeriod(x.v)">{{ x.l }}</button> }</div>
            </div>
            <div class="pf-range" [class.is-on]="period === 'custom'">
              <span>📆 فترة مخصّصة:</span>
              <label>من <input type="date" class="input" id="pfFrom" [(ngModel)]="from"></label>
              <label>إلى <input type="date" class="input" id="pfTo" [(ngModel)]="to"></label>
              <button type="button" class="btn btn-outline btn-sm" id="btnPfApply" (click)="applyRange()">تطبيق</button>
                          </div>
            <div class="pf-receipt {{ f.status.cls }}" id="pfReceipt">
              <div class="pf-rc-main"><span class="pf-rc-ico">{{ f.status.ico }}</span><div><div class="pf-rc-t">حالة استلام القبض</div><div class="pf-rc-s">{{ f.status.txt }}</div>
                <div class="pf-rc-d">@if (f.lastPayment) { آخر استلام: {{ fmtDate(f.lastPayment.date) }} — {{ fmtMoney(f.lastPayment.amount) }} } @else { لا يوجد صرف مسجّل في هذه الفترة }</div></div></div>
              <div class="pf-rc-bar"><div class="pf-bar"><span [style.width.%]="f.pct"></span></div><div class="pf-bar-l"><span>مستلم {{ fmtMoney(f.paid) }}</span><b>{{ f.pct }}%</b><span>متبقي {{ fmtMoney(max0(f.remaining)) }}</span></div></div>
              @if (d.can.pay) {
                <div class="pf-actions">
                  <a class="btn btn-primary btn-sm" id="btnPfPay" [routerLink]="['/receivables']" [queryParams]="{ pay: 1, kind: d.kind, party: id }">＋ تسجيل صرف / استلام</a>
                  <a class="btn btn-outline btn-sm" id="btnPfPen" routerLink="/receivables" [queryParams]="{ tab: 'payable', type: 'people', only: d.kind, person: d.kind + ':' + id, add: 1 }">＋ بدل / خصم / سلفة</a>
                </div>
              }
            </div>
            <div class="pf-tiles" id="pfTiles">
              @for (x of tiles(f); track x.k) { <div class="pf-tile {{ x.cls }}" [attr.data-tile]="x.k"><span class="pf-ico">{{ x.i }}</span><div><em>{{ x.l }}</em><b>{{ fmtMoney(x.v) }}</b></div></div> }
            </div>
            <div class="pf-tables">
              <div class="pf-box" id="pfExpenses"><h5>🧮 المصاريف ({{ f.expensesList.length }})</h5>
                <app-page-tools table="#pfExpenses table" title="كشف المصاريف — {{ p.name }}" file="كشف-المصاريف.xlsx" />
                @if (f.expensesList.length) { <div class="table-wrap"><table class="data-table"><thead><tr><th>التاريخ</th><th>البند</th><th>المشروع</th><th>المبلغ</th></tr></thead><tbody>@for (e of f.expensesList; track e.id) { <tr><td>{{ fmtDate(e.date) }}</td><td>{{ e.item }}</td><td>{{ e.project || '—' }}</td><td>{{ fmtMoney(e.amount) }}</td></tr> }</tbody></table></div> }
                @else { <div class="pn-empty">لا مصاريف في هذه الفترة</div> }
              </div>
              <div class="pf-box" id="pfCosts"><h5>🧾 التكاليف ({{ f.costsList.length }})</h5>
                <app-page-tools table="#pfCosts table" title="كشف التكاليف — {{ p.name }}" file="كشف-التكاليف.xlsx" />
                @if (f.costsList.length) { <div class="table-wrap"><table class="data-table"><thead><tr><th>التاريخ</th><th>البند</th><th>المشروع</th><th>المبلغ</th></tr></thead><tbody>@for (c of f.costsList; track c.id) { <tr><td>{{ fmtDate(c.date) }}</td><td>{{ c.item }}</td><td>{{ c.project || '—' }}</td><td>{{ fmtMoney(c.amount) }}</td></tr> }</tbody></table></div> }
                @else { <div class="pn-empty">لا تكاليف في هذه الفترة</div> }
              </div>
              <div class="pf-box" id="pfPays"><h5>💵 سجل الصرف والاستلام ({{ f.payments.length }})</h5>
                <app-page-tools table="#pfPays table" title="كشف سجل الصرف والاستلام — {{ p.name }}" file="كشف-الصرف-والاستلام.xlsx" />
                @if (f.payments.length) { <div class="table-wrap"><table class="data-table"><thead><tr><th>التاريخ</th><th>البند</th><th>المبلغ</th><th>ملاحظات</th></tr></thead><tbody>@for (x of f.payments.slice(0, 15); track x.id) { <tr><td>{{ fmtDate(x.date) }}</td><td>{{ x.item }}</td><td>{{ fmtMoney(x.amount) }}</td><td>{{ x.notes }}</td></tr> }</tbody></table></div> }
                @else { <div class="pn-empty">لا صرف مسجّل</div> }
              </div>
            </div>
          </section>
        }
      </div>
    } @else if (!error()) { <p>جاري التحميل…</p> }
  `,
})
export class PersonPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  readonly d = signal<R>(null); readonly error = signal(''); readonly busy = signal(false);
  kind = 'worker'; id = ''; note = '';
  readonly changing = signal(false);
  period = 'month'; from = ''; to = '';
  readonly pers = [{ v: 'month', l: 'الشهر الحالي' }, { v: 'prev', l: 'الشهر السابق' }, { v: 'year', l: 'السنة' }, { v: 'all', l: 'الكل' }];
  readonly list = signal(LIST['worker']);
  fmtMoney = fmtMoney; fmtDate = fmtDate;
  max0 = (v: unknown) => Math.max(0, Number(v) || 0);

  ngOnInit() {
    this.route.paramMap.subscribe((m) => {
      this.kind = m.get('kind') || 'worker'; this.id = m.get('id') || '';
      this.list.set(LIST[this.kind] ?? LIST['worker']);
      void this.load();
    });
  }
  private seq = 0;
  async load() {
    const my = ++this.seq; // رد متأخر من فلتر سابق مايكتبش فوق الأحدث
    let params = new HttpParams().set('period', this.period);
    if (this.period === 'custom') { if (this.from) params = params.set('from', this.from); if (this.to) params = params.set('to', this.to); }
    try {
      const d = await firstValueFrom(this.http.get<R>(`/api/v1/person-page/${encodeURIComponent(this.kind)}/${encodeURIComponent(this.id)}`, { params }));
      if (my !== this.seq) return;
      this.d.set(d); this.error.set('');
      if (this.period !== 'custom') { this.from = d.range.from; this.to = d.range.to; }
      // زرار «كشف حساب» في القايمة بيفتح على الحساب المالي
      if (this.route.snapshot.fragment === 'personFin') setTimeout(() => document.getElementById('personFin')?.scrollIntoView(), 50);
    } catch (e) { if (my === this.seq) this.error.set(errorMessage(e, 'السجل غير موجود')); }
  }
  setPeriod(v: string) { this.period = v; void this.load(); }
  applyRange() {
    if (this.from && this.to && this.from > this.to) { this.error.set('تاريخ البداية بعد النهاية'); return; }
    this.period = 'custom'; void this.load();
  }
  rangeLabel() {
    const r = this.d()?.range; if (!r) return '';
    return r.period === 'custom' ? `من ${r.from ? fmtDate(r.from) : 'البداية'} إلى ${r.to ? fmtDate(r.to) : 'اليوم'}` : r.label;
  }

  private async write(fn: () => Promise<unknown>) {
    this.busy.set(true);
    try { await fn(); await this.load(); } catch (e) { this.error.set(errorMessage(e, 'تعذر الحفظ')); } finally { this.busy.set(false); }
  }
  private url(s = '') { return `/api/v1/person-page/${encodeURIComponent(this.kind)}/${encodeURIComponent(this.id)}${s}`; }
  addNote() {
    const text = this.note.trim();
    if (!text) { this.error.set('اكتب ملاحظة'); return; }
    void this.write(async () => { await firstValueFrom(this.http.post(this.url('/notes'), { text })); this.note = ''; });
  }
  delNote(nid: string) { void this.write(() => firstValueFrom(this.http.delete(this.url(`/notes/${encodeURIComponent(nid)}`)))); }
  act(kind: 'dismiss' | 'restore', text: string) { void this.write(() => firstValueFrom(this.http.post(this.url(`/${kind}`), { text }))); }

  icon(n: string) { return /pdf/i.test(n) ? '📕' : /\.(png|jpe?g|gif|webp)$/i.test(n) ? '🖼️' : /\.(docx?|rtf)$/i.test(n) ? '📘' : /\.(xlsx?|csv)$/i.test(n) ? '📗' : '📄'; }
  tiles(f: R) {
    return [
      ...(f.opening !== undefined ? [{ k: 'opening', i: '📂', l: `رصيد أول المدة (${fmtDate(f.openingDate)})`, v: f.opening, cls: '' }] : []),
      { k: 'due', i: '📅', l: 'المستحق الأساسي', v: f.due, cls: '' }, { k: 'bonus', i: '➕', l: 'بدلات ومكافآت', v: f.bonus, cls: 'plus' },
      { k: 'costs', i: '🧾', l: 'التكاليف (مستحقة له)', v: f.costs, cls: 'plus' }, { k: 'expenses', i: '🧮', l: 'المصاريف (تُخصم)', v: f.expenses, cls: 'minus' },
      { k: 'penalty', i: '⚠️', l: 'الخصومات والجزاءات', v: f.penalty, cls: 'minus' }, { k: 'paid', i: '💵', l: 'المدفوع / المستلم', v: f.paid, cls: 'ok' },
      { k: 'remaining', i: '📌', l: 'المتبقي', v: f.remaining, cls: Number(f.remaining) > 0 ? 'warn' : 'ok' },
    ];
  }
  /** personInfoCardHtml: الأعمدة التلاتة حسب النوع */
  cols() {
    const d = this.d(); if (!d) return [];
    const p = d.person, k = d.kind, v = d.view;
    const exp = (x: string) => (x ? { v: fmtDate(x), chip: x < d.today ? 'منتهية' : 'سارية', bad: x < d.today, ok: x >= d.today } : { v: '' });
    const personal = [
      { i: '🎂', k: 'تاريخ الميلاد', v: fmtDate(p.birthDate), chip: v.age != null ? `${v.age} سنة` : '' }, { i: '🪪', k: 'الرقم القومي', v: p.nationalId || p.nid },
      { i: '📞', k: 'الهاتف', v: p.phone }, { i: '✉️', k: 'البريد', v: p.email }, { i: '📍', k: 'العنوان', v: p.address },
    ];
    const work: R[] = [{ i: '🏢', k: 'القسم', v: v.departmentName }];
    if (k === 'employee') work.push({ i: '💼', k: 'الوظيفة', v: p.position }, { i: '💵', k: 'الراتب', v: 'salary' in p ? fmtMoney(p.salary) : '' }, { i: '📅', k: 'تاريخ التعيين', v: fmtDate(p.hireDate) }, { i: '🏖️', k: 'رصيد الإجازة', v: d.leaveBalance ?? '' });
    else if (k === 'supervisor') work.push({ i: '💵', k: 'اليومية / الراتب', v: 'dailyWage' in p || 'salary' in p ? fmtMoney(p.dailyWage || p.salary) : '' }, { i: '🏗️', k: 'المشروع', v: p.project }, { i: '📅', k: 'تاريخ التعيين', v: fmtDate(p.hireDate) });
    else work.push({ i: '🛠️', k: 'المهنة', v: p.job || p.profession || p.position }, { i: '💵', k: 'اليومية', v: 'dailyWage' in p ? fmtMoney(p.dailyWage || p.wage) : '' }, { i: '👷', k: 'المشرف', v: v.supervisorName }, { i: '🏗️', k: 'المشروع', v: p.project }, { i: '📅', k: 'تاريخ التعيين', v: fmtDate(p.hireDate) });
    work.push({ i: '📝', k: 'نوع العقد', v: p.contractType }, { i: '📑', k: 'حالة العقد', v: p.contractStatus });
    if (p.resignedAt) work.push({ i: '🚪', k: 'تاريخ الاستقالة', v: fmtDate(p.resignedAt) });
    if (p.retiredAt) work.push({ i: '🏖️', k: 'تاريخ الإحالة للمعاش', v: fmtDate(p.retiredAt) });
    if (p.retireDeferredUntil) work.push({ i: '🔄', k: 'تجديد بعد سن المعاش حتى', v: fmtDate(p.retireDeferredUntil) });
    const docs = [
      { i: '🛡️', k: 'حالة التأمين', v: INS[p.insuranceStatus] || p.insuranceStatus }, { i: '🪪', k: 'حالة البطاقة', v: ST[p.idCardStatus] || p.idCardStatus },
      { i: '🚗', k: 'حالة الرخصة', v: ST[p.licenseStatus] || p.licenseStatus }, { i: '🪪', k: 'انتهاء البطاقة', ...exp(p.idCardExpiry) },
      { i: '🚗', k: 'انتهاء الرخصة', ...exp(p.licenseExpiry) }, { i: '🛡️', k: 'الرقم التأميني', v: p.insuranceNumber },
    ];
    return [{ h: '👤 بيانات شخصية', f: personal }, { h: '💼 بيانات وظيفية', f: work }, { h: '🛡️ الوثائق والتأمين', f: docs }];
  }
}
