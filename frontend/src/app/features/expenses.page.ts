import { backStep } from '../core/back-step';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { fmtDate } from '../core/legacy-format';

import { buildRows, exportReport } from '../core/report-export';
import { errorMessage } from '../core/session.service';
import { LegacyToast } from './legacy-toast';
import { CostSummaryComponent } from './cost-summary.component';
import { money } from './supplier-extras.shared';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;
const PAGE = 50;

/**
 * المصاريف (expenses) — 13م.4ج، DEC-0156 م-2، بنفس شكل pages-ops.js بمستوياته التلاتة: لوحات الفئات الخمسة (ومعاها «التكاليف الشاملة»)،
 * ولوحات أقسام الفئة (إضافة/تعديل/حذف قسم)، والجدول بالفلاتر والإجمالي. نافذة المصروف بالبنود (والمعدات بنافذة المعدة: قسم المعدة)،
 * و«إدارة البنود»، و«تفاصيل المصروف»، والحذف، وExcel. البيانات من `/api/v1/expenses` (نفس السجلات).
 */
@Component({
  selector: 'app-expenses',
  imports: [FormsModule, RouterLink, CostSummaryComponent],
  template: `
    <div class="page" id="expensesPage">
      @if (error()) { <div class="alert alert-danger" id="expError">{{ error() }}</div> }
      @if (d(); as d) {
        @if (!tab) {
          <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:18px;">
            <div><h2 class="page-title" style="margin:0;">المصاريف</h2><p class="page-sub" style="margin:4px 0 0;">اختر فئة للدخول وإدارة المصاريف والأقسام</p></div>
          </div>
          <app-cost-summary idPrefix="exp" grandLabel="إجمالي المصاريف (كل الفئات)" [items]="d.boards" [grand]="sumTotal(d.boards)" (pick)="step.push(() => openTab($event))" />
          <div class="board-grid exp-kind-boards">
            <a class="board-card" id="expCompBoard" routerLink="/costs" [queryParams]="{ view: 'comprehensive' }"><div class="board-card-icon">📊</div><div class="board-card-title">التكاليف الشاملة</div><div class="board-card-meta"><span>كل المصادر + الموردين + المخازن</span></div></a>
            @for (b of d.boards; track b.id) {
              <button type="button" class="board-card exp-kind-board" [attr.data-exp-tab]="b.id" (click)="step.push(() => openTab(b.id))">
                <div class="board-card-icon">{{ b.icon }}</div><div class="board-card-title">{{ b.label }}</div>
                <div class="board-card-meta"><span>{{ b.count }} سجل</span><span class="board-card-amt">{{ money(b.total) }}</span></div>
              </button>
            }
          </div>
        } @else if (!d.tab) { <p>جاري التحميل…</p> } @else if (!showAll) {
          <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
            <div>
              <h2 class="page-title" style="margin:10px 0 0;">{{ d.tab?.label }}</h2>
              <p class="page-sub" style="margin:4px 0 0;">أقسام المصاريف — اضغط لوحة للدخول أو أضف قسماً جديداً</p>
            </div>
            <div class="btn-row page-header-actions">
              <button type="button" class="btn btn-outline btn-sm" id="btnExpAddSec" [disabled]="!d.can.add" (click)="secOpen('add')">إضافة قسم</button>
              <button type="button" class="btn btn-outline btn-sm" id="btnExpRenSec" [disabled]="!d.can.edit" (click)="secOpen('rename')">تعديل قسم</button>
              <button type="button" class="btn btn-outline btn-sm" id="btnExpDelSec" [disabled]="!d.can.delete" (click)="secOpen('delete')">حذف قسم</button>
              @if (d.tab?.kind === 'equipment') { <a class="btn btn-outline" id="btnExpFuel" routerLink="/fuel-logs" [queryParams]="{ add: 1 }">⛽ صرف وقود</a> }
              <button type="button" class="btn btn-primary" id="btnAddExp" [disabled]="!d.can.add" (click)="openForm(null)">+ مصروف</button>
            </div>
          </div>
          <div class="board-grid exp-sec-boards">
            <button type="button" class="board-card exp-sec-board" data-exp-sec="" data-show-all="1" (click)="step.push(() => openSection(''))"><div class="board-card-icon">📂</div><div class="board-card-title">الكل</div>
              <div class="board-card-meta"><span>{{ d.all.count }} سجل</span><span class="board-card-amt">{{ money(d.all.total) }}</span></div></button>
            @for (s of d.sectionBoards; track s.name) {
              <button type="button" class="board-card exp-sec-board" [attr.data-exp-sec]="s.name" (click)="step.push(() => openSection(s.name))"><div class="board-card-icon">{{ s.icon }}</div><div class="board-card-title">{{ s.name }}</div>
                <div class="board-card-meta"><span>{{ s.count }} سجل</span><span class="board-card-amt">{{ money(s.total) }}</span></div></button>
            }
          </div>
        } @else {
          <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
            <div>
              <h2 class="page-title" style="margin:10px 0 0;" id="expTitle">{{ section ? '📁 ' + section : '📂 كل ' + d.tab?.label }}</h2>
              <p class="page-sub" style="margin:4px 0 0;">{{ d.tab?.label }} — الأقسام من إضافتك</p>
            </div>
            <div class="btn-row page-header-actions">
              <button type="button" class="btn btn-outline btn-sm" id="expExport" (click)="exportXlsx()">تصدير Excel</button>
              <button type="button" class="btn btn-outline btn-sm no-print" id="expPrint" (click)="print()">🖨️ طباعة</button>
              @if (d.tab?.kind === 'equipment') { <a class="btn btn-outline" id="btnExpFuel" routerLink="/fuel-logs" [queryParams]="{ add: 1 }">⛽ صرف وقود</a> }
              <button type="button" class="btn btn-primary" id="btnAddExp" [disabled]="!d.can.add" (click)="openForm(null)">+ مصروف</button>
            </div>
          </div>
          <div class="filters-bar filters-bar-inline" style="margin-bottom:12px;">
            <input type="search" id="expQName" class="input" [placeholder]="'بحث باسم ' + d.tab?.personLabel + '...'" [(ngModel)]="qName" (keydown.enter)="apply()" />
            <input type="search" id="expQType" class="input" placeholder="بحث ببند المصروف..." [(ngModel)]="qType" (keydown.enter)="apply()" />
            <label style="font-size:13px;">من <input type="date" id="expFrom" class="input" [(ngModel)]="from" /></label>
            <label style="font-size:13px;">إلى <input type="date" id="expTo" class="input" [(ngModel)]="to" /></label>
            <button type="button" class="btn btn-outline btn-sm" id="expApply" (click)="apply()">تطبيق</button>
          </div>
          <div class="stats-row">
            <div class="stat-card debt"><div class="num" id="expTotal">{{ money(d.total) }}</div><div class="lbl">الإجمالي</div></div>
            <div class="stat-card"><div class="num" id="expCount">{{ d.count }}</div><div class="lbl">عدد السجلات</div></div>
          </div>
          <div class="table-wrap"><table class="data-table" id="expTable">
            <thead><tr><th>التاريخ</th><th>{{ d.tab?.personLabel }}</th><th>بند المصروف</th><th>المبلغ</th><th>القسم</th><th>المشروع</th><th>البيان</th><th></th></tr></thead>
            <tbody>
              @for (e of rows(); track e.id) {
                <tr [attr.data-exp]="e.id">
                  <td>{{ fmtDate(e.date) }}</td><td><strong>{{ e.name }}</strong></td><td>{{ e.type }}</td><td><strong>{{ money(e.amount) }}</strong></td>
                  <td>{{ e.section || '—' }}</td><td>{{ e.project || '—' }}</td><td>{{ e.notes }}</td>
                  <td><div class="row-actions">
                    <button type="button" class="icon-btn btn-view-exp" [attr.data-id]="e.id" title="عرض" (click)="view(e.id)">👁️</button>
                                        <button type="button" class="btn btn-outline btn-sm btn-xls-exp" [attr.data-id]="e.id" title="تصدير إكسيل" (click)="exportOne(e.id)">إكسيل</button>
                    <button type="button" class="icon-btn btn-edit-exp" [attr.data-id]="e.id" title="تعديل" [disabled]="!d.can.edit" (click)="openForm(e.id)">✏️</button>
                    <button type="button" class="icon-btn icon-del btn-del-exp" [attr.data-id]="e.id" title="حذف" [disabled]="!d.can.delete || busy()" (click)="del(e.id)">🗑️</button>
                  </div></td>
                </tr>
              } @empty { <tr><td colspan="8" style="text-align:center;color:var(--ink-soft);padding:28px;">لا مصاريف — اضغط «+ مصروف»</td></tr> }
            </tbody>
          </table></div>
          @if (pages() > 1) {
            <div class="btn-row" id="expPager" style="justify-content:center;margin-top:10px;">
              <button type="button" class="btn btn-outline btn-sm" [disabled]="pg === 0" (click)="pg = pg - 1">السابق</button>
              <span style="font-weight:700;">{{ pg + 1 }} / {{ pages() }}</span>
              <button type="button" class="btn btn-outline btn-sm" [disabled]="pg >= pages() - 1" (click)="pg = pg + 1">التالي</button>
            </div>
          }
        }
      } @else if (!error()) { <p>جاري التحميل…</p> }
    </div>

    @if (f(); as fm) {
      <div class="modal-overlay" id="expModal" (click)="f.set(null)">
        <div class="modal" style="max-width:720px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>{{ fm.kind === 'equipment' ? (fm.id ? 'تعديل مصروف معدة/مركبة' : 'مصروف معدة / مركبة') : (fm.id ? 'تعديل مصروف' : 'إضافة مصروف') }}</h3><button type="button" class="modal-close" (click)="f.set(null)">×</button></div>
          <div class="modal-body">
            <div class="form-grid form-grid-2">
              <label>{{ opts()?.personLabel }} *<select class="input" id="exPerson" [(ngModel)]="fm.personId"><option value="">— اختر —</option>@for (p of opts()?.people ?? []; track p.id) { <option [value]="p.id">{{ p.name }}{{ p.code ? ' — ' + p.code : '' }}</option> }</select></label>
              <label>التاريخ *<input class="input" id="exDate" type="date" [(ngModel)]="fm.date" /></label>
              <label>نوع المصاريف<select class="input" id="exSection" [(ngModel)]="fm.section"><option value="">— بدون —</option>@for (s of opts()?.sections ?? []; track s) { <option [value]="s">{{ s }}</option> }</select></label>
              @if (fm.kind === 'equipment') {
                <label>القسم<select class="input" id="vexpDept" [(ngModel)]="fm.departmentId"><option value="">— بدون قسم —</option>@for (x of opts()?.departments ?? []; track x.id) { <option [value]="x.id">{{ x.name }}</option> }</select></label>
              }
              <label>المشروع<input class="input" id="exProj" list="exProjList" [(ngModel)]="fm.project" placeholder="اكتب أو اختر مشروعاً..." autocomplete="off" /></label>
              <datalist id="exProjList">@for (p of opts()?.projects ?? []; track p) { <option [value]="p"></option> }</datalist>
            </div>
            <div class="section-title" style="margin-top:14px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
              <span>بنود المصروف</span>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="btn btn-outline btn-sm" id="btnExAddLine" (click)="fm.lines.push({ item: '', amount: '' })">+ بند</button>
                <button type="button" class="btn btn-outline btn-sm" id="btnExManageItems" [disabled]="!d()?.can?.edit" (click)="mgr.set({ kind: fm.kind, add: '', rows: itemRows() })">إدارة البنود</button>
              </div>
            </div>
            <datalist id="exItemList">@for (it of opts()?.items ?? []; track it) { <option [value]="it"></option> }</datalist>
            <div id="exLines">
              @for (l of fm.lines; track $index) {
                <div class="ex-line" style="display:grid;grid-template-columns:1fr minmax(140px,200px) 36px;gap:8px;align-items:start;margin-bottom:8px;">
                  <input class="input ex-item" list="exItemList" autocomplete="off" [(ngModel)]="l.item" placeholder="اختر أو اكتب بند المصروف..." />
                  <input class="input ex-amt" type="number" min="0" step="0.01" [(ngModel)]="l.amount" placeholder="المبلغ" />
                  <button type="button" class="icon-btn icon-del ex-del-line" title="حذف" (click)="delLine(fm, $index)">🗑️</button>
                </div>
              }
            </div>
            <div style="margin-top:12px;font-weight:800;font-size:16px;">الإجمالي: <span id="exTotal">{{ lineTotal(fm) }}</span> ج.م</div>
            <label style="display:block;margin-top:12px;">ملاحظات<textarea class="input" id="exNotes" rows="4" [(ngModel)]="fm.notes" placeholder="اكتب الملاحظات هنا..."></textarea></label>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" (click)="f.set(null)">إلغاء</button>
            <button type="button" class="btn btn-primary" id="btnSaveEx" [disabled]="busy()" (click)="save()">حفظ</button>
          </div>
        </div>
      </div>
    }

    @if (mgr(); as m) {
      <div class="modal-overlay" id="expItemsModal" style="z-index:10001;" (click)="mgr.set(null)">
        <div class="modal" style="max-width:520px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>إدارة بنود {{ m.kind === 'equipment' ? 'مصاريف معدات ومركبات' : 'المصاريف' }}</h3><button type="button" class="modal-close" (click)="mgr.set(null)">×</button></div>
          <div class="modal-body">
            <p style="font-size:13px;color:var(--ink-soft);margin:0 0 10px;">اقتراحات خاصة بهذه الفئة فقط.</p>
            <label>إضافة بند<div style="display:flex;gap:8px;"><input class="input" id="pItemNew" [(ngModel)]="m.add" placeholder="اسم البند..." /><button type="button" class="btn btn-primary btn-sm" id="btnAddPItem" (click)="itemOp(m, 'add', m.add)">إضافة</button></div></label>
            <div id="pItemList" style="max-height:320px;overflow:auto;margin-top:12px;">
              @for (r of m.rows; track r.orig) {
                <div class="pitem-row" [attr.data-item]="r.orig" style="display:flex;gap:6px;align-items:center;padding:6px 4px;border-bottom:1px solid var(--line);">
                  <input class="input pitem-edit" [(ngModel)]="r.val" style="flex:1;min-width:0;" />
                  <button type="button" class="btn btn-outline btn-sm btn-save-pitem" (click)="itemOp(m, 'rename', r.orig, r.val)">حفظ</button>
                  <button type="button" class="btn btn-outline btn-sm btn-del-pitem" (click)="itemOp(m, 'remove', r.orig)">حذف</button>
                </div>
              } @empty { <p style="color:var(--ink-soft)">لا بنود محفوظة</p> }
            </div>
          </div>
          <div class="modal-footer"><button type="button" class="btn btn-outline" (click)="mgr.set(null)">إغلاق</button></div>
        </div>
      </div>
    }

    @if (det(); as e) {
      <div class="modal-overlay" id="expDetail" (click)="det.set(null)">
        <div class="modal" style="max-width:620px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>تفاصيل المصروف</h3><button type="button" class="modal-close" (click)="det.set(null)">×</button></div>
          <div class="modal-body">
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;font-size:14px;">
              <div><strong>النوع:</strong> {{ e.kindLabel }}</div><div><strong>الاسم:</strong> {{ e.name }}</div>
              <div><strong>التاريخ:</strong> {{ fmtDate(e.date) }}</div><div><strong>المبلغ:</strong> <span style="font-weight:700;color:var(--debt);" id="expDetAmount">{{ money(e.amount) }}</span></div>
              <div><strong>بند المصروف:</strong> {{ e.type }}</div><div><strong>القسم:</strong> {{ e.section || '—' }}</div>
              <div><strong>المشروع:</strong> {{ e.project || '—' }}</div><div style="grid-column:1/-1;"><strong>البيان:</strong> {{ e.notes || '—' }}</div>
            </div>
            @if (e.lines.length) {
              <div class="section-title">تفصيل البنود</div>
              <table class="data-table" id="expDetLines"><thead><tr><th>البند</th><th>المبلغ</th></tr></thead><tbody>@for (l of e.lines; track $index) { <tr><td>{{ l.item }}</td><td>{{ money(l.amount) }}</td></tr> }</tbody></table>
            }
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" (click)="det.set(null)">إغلاق</button>
            <button type="button" class="btn btn-primary" id="btnExpDetailEdit" [disabled]="!d()?.can?.edit" (click)="det.set(null); openForm(e.id)">تعديل</button>
          </div>
        </div>
      </div>
    }

    @if (sec(); as s) {
      <div class="modal-overlay" id="expSecModal" (click)="sec.set(null)">
        <div class="modal" style="max-width:460px;" (click)="$event.stopPropagation()">
          <div class="modal-header"><h3>{{ s.op === 'add' ? 'إضافة قسم مصاريف' : s.op === 'rename' ? 'تعديل قسم' : 'حذف قسم' }}</h3><button type="button" class="modal-close" (click)="sec.set(null)">×</button></div>
          <div class="modal-body">
            @if (s.op === 'add') { <label>اسم القسم *<input class="input" id="expSecName" [(ngModel)]="s.name" placeholder="مثال: أكل، سكن، تراخيص..." /></label> }
            @else {
              <label>القسم<select class="input" id="expSecOld" [(ngModel)]="s.name">@for (x of d()?.sections ?? []; track x) { <option [value]="x">{{ x }}</option> }</select></label>
              @if (s.op === 'rename') { <label>الاسم الجديد<input class="input" id="expRenNew" [(ngModel)]="s.to" /></label> }
            }
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" (click)="sec.set(null)">إلغاء</button>
            <button type="button" class="btn btn-primary" id="btnDoExpSec" [disabled]="busy()" (click)="secSave()">{{ s.op === 'add' ? 'إضافة' : s.op === 'rename' ? 'حفظ' : 'حذف' }}</button>
          </div>
        </div>
      </div>
    }`,
})
export class ExpensesPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = new LegacyToast();
  readonly d = signal<R>(null);
  readonly opts = signal<R>(null);
  readonly f = signal<R>(null);
  readonly mgr = signal<R>(null);
  readonly det = signal<R>(null);
  readonly sec = signal<R>(null);
  readonly step = backStep(() => ({ tab: this.tab, section: this.section, showAll: this.showAll }), (s) => { this.tab = s.tab; this.section = s.section; this.showAll = s.showAll; this.pg = 0; void this.load(); });
  readonly error = signal('');
  readonly busy = signal(false);
  tab = ''; section = ''; showAll = false; pg = 0;
  qName = ''; qType = ''; from = ''; to = '';
  money = money; fmtDate = fmtDate;

  ngOnInit() {
    const q = this.route.snapshot.queryParamMap;
    this.tab = q.get('tab') || ''; this.section = q.get('section') || ''; this.showAll = !!q.get('section') || q.get('all') === '1';
    void this.load();
  }
  rows() { return (this.d()?.rows ?? []).slice(this.pg * PAGE, (this.pg + 1) * PAGE); }
  pages() { return Math.ceil((this.d()?.rows?.length ?? 0) / PAGE); }
  kind(): string { return this.d()?.tab?.kind || ''; }
  sumTotal(bs: R[]) { return (bs || []).reduce((t: number, b: R) => t + (Number(b.total) || 0), 0); }
  openTab(id: string) { this.tab = id; this.section = ''; this.showAll = false; this.pg = 0; void this.load(); }
  openSection(s: string) { this.section = s; this.showAll = true; this.pg = 0; void this.load(); }
  apply() { this.pg = 0; void this.load(); }
  async load() {
    this.error.set('');
    let p = new HttpParams();
    if (this.tab) p = p.set('tab', this.tab);
    if (this.section) p = p.set('section', this.section);
    for (const [k, v] of [['qName', this.qName], ['qType', this.qType], ['from', this.from], ['to', this.to]] as const) if (v) p = p.set(k, v);
    try { this.d.set(await firstValueFrom(this.http.get<R>('/api/v1/expenses', { params: p }))); }
    catch (err) { this.error.set(errorMessage(err, 'تعذر تحميل المصاريف')); }
  }
  private async loadOpts(kind: string) { this.opts.set(await firstValueFrom(this.http.get<R>('/api/v1/expenses/options', { params: new HttpParams().set('kind', kind) }))); }
  async openForm(id: string | null) {
    try {
      const cur = id ? await firstValueFrom(this.http.get<R>(`/api/v1/expenses/${id}`)) : null;
      const kind = cur?.personKind || this.kind();
      await this.loadOpts(kind);
      this.f.set(cur
        ? { id, kind, personId: cur.personId, date: cur.date, section: cur.section, project: cur.project, notes: cur.notes, departmentId: cur.departmentId, lines: cur.lines.length ? cur.lines.map((l: R) => ({ ...l })) : [{ item: cur.type, amount: cur.amount }] }
        : { id: null, kind, personId: '', date: this.opts().today, section: this.section || this.opts().sections[0] || '', project: '', notes: '', departmentId: '', lines: [{ item: '', amount: '' }] });
    } catch (err) { this.toast.show(errorMessage(err, 'تعذر التحميل')); }
  }
  delLine(fm: R, i: number) { fm.lines.splice(i, 1); if (!fm.lines.length) fm.lines.push({ item: '', amount: '' }); }
  lineTotal(fm: R) { return fm.lines.reduce((a: number, l: R) => a + (Number(l.amount) || 0), 0).toLocaleString('en-US'); }
  async save() {
    const fm = this.f(); if (!fm) return;
    if (!fm.personId) { this.toast.show(fm.kind === 'equipment' ? 'اختر المعدة / المركبة من القائمة' : 'اختر الشخص من القائمة'); return; }
    const body = { personKind: fm.kind, personId: fm.personId, date: fm.date || undefined, section: fm.section, project: fm.project, notes: fm.notes, departmentId: fm.kind === 'equipment' ? fm.departmentId : undefined, lines: fm.lines.map((l: R) => ({ item: String(l.item || ''), amount: l.amount })) };
    this.busy.set(true);
    try {
      const r: R = await firstValueFrom(fm.id ? this.http.patch(`/api/v1/expenses/${fm.id}`, body) : this.http.post('/api/v1/expenses', body));
      this.f.set(null); this.toast.show('تم الحفظ — الإجمالي ' + money(r.amount));
      if (fm.kind === 'equipment') this.step.push(() => { this.section = r.section || ''; this.showAll = true; });
      await this.load();
    } catch (err) { this.toast.show(errorMessage(err, 'تعذر الحفظ')); }
    finally { this.busy.set(false); }
  }
  itemRows() { return (this.opts()?.items ?? []).map((x: string) => ({ orig: x, val: x })); }
  async itemOp(m: R, op: 'add' | 'remove' | 'rename', label: string, to?: string) {
    if (!String(label || '').trim() || (op === 'rename' && !String(to || '').trim())) return;
    try {
      const r: R = await firstValueFrom(this.http.post('/api/v1/expenses/items', { kind: m.kind, op, label, to }));
      this.opts.set({ ...this.opts(), items: r.items });
      this.mgr.set({ ...m, add: op === 'add' ? '' : m.add, rows: this.itemRows() });
      this.toast.show(op === 'add' ? 'تمت الإضافة' : op === 'remove' ? 'تم الحذف' : 'تم الحفظ');
      if (op === 'rename') await this.load();
    } catch (err) { this.toast.show(errorMessage(err, 'تعذر الحفظ')); }
  }
  async view(id: string) {
    try { this.det.set(await firstValueFrom(this.http.get<R>(`/api/v1/expenses/${id}`))); }
    catch (err) { this.toast.show(errorMessage(err, 'المصروف غير موجود')); }
  }
  async del(id: string) {
    if (!confirm('حذف المصروف؟')) return;
    this.busy.set(true);
    try { await firstValueFrom(this.http.delete(`/api/v1/expenses/${id}`)); this.toast.show('تم الحذف'); await this.load(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذر الحذف')); }
    finally { this.busy.set(false); }
  }
  secOpen(op: 'add' | 'rename' | 'delete') {
    const list = this.d()?.sections ?? [];
    if (op !== 'add' && !list.length) { this.toast.show(op === 'rename' ? 'لا أقسام — أضف قسماً أولاً' : 'لا أقسام'); return; }
    this.sec.set({ op, name: op === 'add' ? '' : list[0], to: '' });
  }
  async secSave() {
    const s = this.sec(); if (!s) return;
    if (!String(s.name || '').trim() || (s.op === 'rename' && !String(s.to || '').trim())) { this.toast.show('أدخل الاسم'); return; }
    if (s.op === 'delete' && !confirm('حذف القسم؟')) return;
    this.busy.set(true);
    try { await firstValueFrom(this.http.post('/api/v1/expenses/sections', { tab: this.tab, op: s.op, name: s.name, to: s.to || undefined })); this.sec.set(null); this.toast.show('تم'); await this.load(); }
    catch (err) { this.toast.show(errorMessage(err, 'تعذر الحفظ')); }
    finally { this.busy.set(false); }
  }
  async exportXlsx() {
    const rows = (this.d()?.rows ?? []).map((e: R) => [e.date, e.name, e.type, e.amount, e.section, e.project, e.notes]);
    const head = ['التاريخ', 'الشخص', 'النوع', 'المبلغ', 'القسم', 'المشروع', 'البيان'];
    try { const b = buildRows(head, rows, [3]); await exportReport({ title: 'مصاريف', sheet: 'مصاريف', file: 'مصاريف.xlsx', head, rows: b.rows, decimals: b.decimals, wide: [1, 2, 6] }); }
    catch (err) { this.error.set(errorMessage(err, 'تعذّر التصدير')); }
  }
  print() { window.print(); }
  /** exportExpenseExcel: مصروف واحد ببنوده */
  async exportOne(id: string) {
    try {
      const e: R = await firstValueFrom(this.http.get<R>(`/api/v1/expenses/${id}`));
      await exportReport({ title: `مصروف — ${e.name} — ${e.date}`, sheet: 'مصروف', file: `مصروف-${e.date || id}.xlsx`, head: ['البند', 'المبلغ'], rows: (e.lines.length ? e.lines : [{ item: e.type, amount: e.amount }]).map((l: R) => [l.item, l.amount]), total: ['الإجمالي', e.amount], wide: [0] });
    } catch (err) { this.error.set(errorMessage(err, 'تعذّر التصدير')); }
  }
}
