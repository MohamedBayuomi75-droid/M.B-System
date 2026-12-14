import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';

import { errorMessage } from '../core/session.service';
import { AttachmentsPanelComponent } from './attachments-panel.component';

export interface PathStep { key: string; label: string; optional: boolean; stance: boolean; status: string; startDate: string; endDate: string; dueDate: string; responsible: string; notes: string; skipReason: string; rejectReason: string; needsAttach?: boolean; comments: StepComment[]; files: number; legacyFiles: { id?: string; name?: string; storedName?: string; date?: string }[] }
export interface StepComment { id: string; at: string; user: string; text: string; deletedAt?: string }
export interface PathStage { key: string; label: string; exclusive: boolean; steps: PathStep[] }
export interface PathEvent { id: string; at: string; action: string; label: string; note?: string; user: string; stepKey?: string }
export interface ProjectPath { rev: number; stageKey: string; stepKey: string; status: string; tenderStance: string; rejectReason: string; stages: PathStage[]; history: PathEvent[]; departments: { id: string; name: string }[]; employees: { name: string; departmentId: string }[] }

const LABEL: Record<string, string> = { pending: 'لم تبدأ', in_progress: 'قيد التنفيذ', done: 'تمت', skipped: 'متخطاة', rejected: 'مرفوضة', late: 'متأخرة' };
const COLOR: Record<string, string> = { pending: '#d6d3cb', in_progress: '#d97706', done: '#1B4332', skipped: '#9ca3af', rejected: '#b91c1c', late: '#b91c1c' };
const settled = (s: PathStep) => s.status === 'done' || s.status === 'skipped';

/** مسار المشروع التفاعلي (project-path.js القديمة): الخط الأفقي بالمراحل، وكروت خطوات المرحلة، ونافذة تفاصيل الخطوة. القواعد كلها في السيرفر. */
@Component({
  selector: 'app-project-path-track',
  imports: [FormsModule, AttachmentsPanelComponent],
  template: `
    @if (path(); as pt) {
      <div id="pdPath" class="card" style="padding:10px;margin-bottom:10px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div>مسار المشروع: <span class="badge badge-info" id="pdStatus">{{ pt.status }}</span> <span class="badge badge-muted">{{ currentLabel() }}</span>
            @if (pt.tenderStance === 'rejected') { <span class="badge badge-danger">العرض مرفوض: {{ pt.rejectReason }}</span> }
            @if (pt.tenderStance === 'accepted') { <span class="badge badge-ok">العرض مقبول</span> }
          </div>
          <div class="btn-row" style="align-items:center;">
            @if (canEdit() && pt.status !== 'مكتمل' && pt.status !== 'ملغي') { <button type="button" class="btn btn-primary btn-sm" id="pdAdvance" (click)="advance()">◀ إتمام الخطوة الحالية</button> }
            <button type="button" class="btn btn-outline btn-sm" id="pdHistoryBtn" (click)="showHistory.set(!showHistory())">🕘 السجل</button>
            <span style="display:inline-block;width:110px;height:6px;border-radius:3px;background:#e5e7eb;overflow:hidden;"><span style="display:block;height:100%;background:#1B4332;" [style.width.%]="progress()"></span></span>
            <strong id="pdProgress">{{ progress() }}%</strong>
          </div>
        </div>
        <div style="display:flex;align-items:flex-start;overflow-x:auto;padding:12px 2px 4px;">
          @for (st of pt.stages; track st.key; let i = $index) {
            <button type="button" class="pd-stage" [attr.data-stage]="st.key" (click)="selected.set(st.key)" style="background:none;border:0;cursor:pointer;min-width:96px;text-align:center;font:inherit;">
              <span style="display:inline-flex;width:30px;height:30px;border-radius:50%;align-items:center;justify-content:center;font-weight:700;border:2px solid;"
                [style.borderColor]="current().key === st.key ? '#C9A227' : '#d6d3cb'" [style.background]="stageDone(st) ? '#1B4332' : current().key === st.key ? '#fdf3d7' : '#fff'" [style.color]="stageDone(st) ? '#fff' : '#333'">{{ i + 1 }}</span>
              <span style="display:block;font-size:11px;" [style.fontWeight]="current().key === st.key ? 700 : 400">{{ st.label }}</span>
            </button>
            @for (sp of st.steps; track sp.key) {
              <button type="button" class="pd-dot" [attr.data-step]="sp.key" [attr.data-status]="sp.status" [title]="sp.label + ' — ' + label(sp.status)" (click)="open(st, sp)" style="background:none;border:0;cursor:pointer;min-width:76px;text-align:center;font:inherit;">
                <span style="display:inline-block;width:14px;height:14px;margin-top:8px;border-radius:50%;" [style.background]="color(sp.status)" [style.outline]="pt.stepKey === sp.key ? '3px solid #f4d37a' : 'none'"></span>
                <span style="display:block;font-size:10.5px;color:var(--ink-soft);">{{ sp.label }}</span>
              </button>
            }
          }
        </div>
        @if (showHistory()) {
          <ul id="pdHistory" style="margin:6px 0 0;padding-inline-start:18px;max-height:180px;overflow:auto;font-size:12px;">
            @for (h of pt.history; track h.id) { <li>{{ h.at.slice(0, 10) }} — {{ h.action }} — {{ h.label }}@if (h.note) { ({{ h.note }}) } <small>{{ h.user }}</small></li> } @empty { <li>لا يوجد سجل بعد</li> }
          </ul>
        }
      </div>
      @if (error() && !step()) { <div class="err" role="alert" id="pdPathError">{{ error() }}</div> }
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:6px;">
        <div class="section-title" style="margin:0;">📁 {{ stage().label }} <small>({{ settledCount(stage()) }} / {{ stage().steps.length }} خطوات منتهية)</small></div>
        @if (canEdit() && !stage().exclusive) { <button type="button" class="btn btn-outline btn-sm" id="pdSkipStage" (click)="skipStage()">↷ تخطي المرحلة</button> }
      </div>
      <div id="pdSteps" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px;margin-bottom:14px;">
        @for (sp of stage().steps; track sp.key; let i = $index) {
          <div class="card pd-step" [attr.data-step]="sp.key" [attr.data-status]="sp.status" style="padding:10px;" [style.borderInlineStart]="'4px solid ' + color(sp.status)">
            <div style="font-weight:700;">{{ i + 1 }}. {{ sp.label }}@if (sp.optional) { <small> (اختيارية)</small> }</div>
            <div style="font-size:12px;color:var(--ink-soft);">{{ label(sp.status) }}@if (pt.stepKey === sp.key) { — الخطوة الحالية }</div>
            <div style="font-size:12px;margin:4px 0;">📅 {{ sp.startDate || '—' }} · 🏁 {{ sp.endDate || '—' }} · 👤 {{ sp.responsible || '—' }}@if (sp.files) { · <span class="pd-files">📎 {{ sp.files }}</span> }@if (commentCount(sp)) { · <span class="pd-comments">💬 {{ commentCount(sp) }}</span> }</div>
            @if (sp.skipReason) { <div style="font-size:12px;">سبب التخطي: {{ sp.skipReason }}</div> }
            <div class="btn-row">
              @if (canEdit()) {
                @if (sp.stance) {
                  @if (sp.status !== 'done') { <button type="button" class="btn btn-primary btn-sm pd-accept" (click)="act({ action: 'accept', stepKey: sp.key })">قبول العرض</button> }
                  @if (sp.status !== 'rejected' && sp.status !== 'done') { <button type="button" class="btn btn-danger btn-sm pd-reject" (click)="reject(sp.key)">رفض</button> }
                } @else if (!isSettled(sp)) {
                  @if (pt.stepKey !== sp.key) { <button type="button" class="btn btn-outline btn-sm pd-start" (click)="act({ action: 'start', stepKey: sp.key })">▶ بدء</button> }
                  <button type="button" class="btn btn-primary btn-sm pd-complete" (click)="complete(sp.key)">✓ إتمام</button>
                  <button type="button" class="btn btn-outline btn-sm pd-skip" (click)="skip(sp.key)">↷ تخطي</button>
                }
                @if (isSettled(sp) || sp.status === 'rejected') { <button type="button" class="btn btn-outline btn-sm pd-reopen" (click)="act({ action: 'reopen', stepKey: sp.key })">إعادة فتح</button> }
              }
              <button type="button" class="btn btn-outline btn-sm pd-details" (click)="open(stage(), sp)">تفاصيل</button>
            </div>
          </div>
        }
      </div>
    }
    @if (step(); as sp) {
      <div class="modal-overlay" id="stepModal" (click)="onOverlay($event)">
        <div class="modal" role="dialog" aria-modal="true" style="max-width:640px;">
          <div class="modal-header"><h3>تفاصيل الخطوة — {{ sp.label }} <small>({{ label(sp.status) }})</small></h3><button class="modal-close" (click)="close()">×</button></div>
          <div class="modal-body">
            <div class="form-grid form-grid-2">
              <label>تاريخ البداية<input class="input" type="date" id="stStart" [(ngModel)]="form.startDate" [disabled]="!canEdit()"></label>
              <label>تاريخ النهاية<input class="input" type="date" id="stEnd" [(ngModel)]="form.endDate" [disabled]="!canEdit()"></label>
              <label>القسم<select class="input" id="stDept" [(ngModel)]="dept" [disabled]="!canEdit()"><option value="">كل الأقسام</option>@for (d of path()!.departments; track d.id) { <option [value]="d.id">{{ d.name }}</option> }</select></label>
              <label>المسؤول عن التنفيذ<input class="input" id="stResp" list="stPeople" [(ngModel)]="form.responsible" [disabled]="!canEdit()" placeholder="اختر موظفًا أو اكتب الاسم" autocomplete="off"></label>
              <datalist id="stPeople">@for (e of people(); track $index) { <option [value]="e.name"></option> }</datalist>
            </div>
            <div class="section-title" style="font-size:14px;margin:10px 0 4px;">💬 ملاحظة / تعليق</div>
            @if (canEdit()) {
              <textarea class="input" rows="2" id="stComment" [(ngModel)]="comment" placeholder="اكتب ملاحظة أو تعليقًا على هذه الخطوة..."></textarea>
              <button type="button" class="btn btn-primary btn-sm" id="stAddComment" style="margin:4px 0;" (click)="addComment()">➕ إضافة تعليق</button>
            }
            <ul id="stComments" style="margin:0;padding-inline-start:18px;max-height:150px;overflow:auto;font-size:12.5px;">
              @for (c of comments(); track c.id) {
                <li [style.opacity]="c.deletedAt ? 0.55 : 1"><span [style.textDecoration]="c.deletedAt ? 'line-through' : 'none'">{{ c.text }}</span> <small>👤 {{ c.user }} — {{ c.at.slice(0, 10) }}</small>
                  @if (canEdit()) {
                    @if (c.deletedAt) { <button type="button" class="btn btn-outline btn-sm pd-cm-restore" (click)="act({ action: 'restoreComment', stepKey: sp.key, commentId: c.id })">استرجاع</button> }
                    @else { <button type="button" class="btn btn-outline btn-sm pd-cm-del" title="حذف التعليق (يمكن استرجاعه)" (click)="act({ action: 'deleteComment', stepKey: sp.key, commentId: c.id })">🗑</button> }
                  }
                </li>
              }
              @if (sp.notes) { <li>{{ sp.notes }} <small>(ملاحظة سابقة)</small></li> }
              @if (!sp.notes && !comments().length) { <li>لا توجد تعليقات بعد</li> }
            </ul>
            <app-attachments collection="project-steps" [recordId]="projectId() + ':' + sp.key" [canEdit]="canEdit()" [legacyDocs]="sp.legacyFiles" />
            @if (sp.needsAttach) { <div style="font-size:12px;color:var(--ink-soft);">المرفق إلزامي لإتمام هذه الخطوة.</div> }
            <div class="section-title" style="font-size:14px;margin:10px 0 4px;">آخر التغييرات على الخطوة</div>
            <ul style="margin:0;padding-inline-start:18px;max-height:130px;overflow:auto;font-size:12px;">
              @for (h of stepHistory(); track h.id) { <li>{{ h.at.slice(0, 10) }} — {{ h.action }}@if (h.note) { ({{ h.note }}) } <small>{{ h.user }}</small></li> } @empty { <li>لا يوجد</li> }
            </ul>
            @if (error()) { <div class="err" role="alert" id="stError">{{ error() }}</div> }
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" (click)="close()">إغلاق</button>
            @if (canEdit()) {
              <button type="button" class="btn btn-primary" id="stSave" (click)="save()">💾 حفظ البيانات</button>
              @if (!sp.stance && !isSettled(sp)) {
                <button type="button" class="btn btn-outline" (click)="saveThen('skip', sp.key)">↷ تخطي</button>
                <button type="button" class="btn btn-primary" id="stDone" (click)="saveThen('complete', sp.key)">✓ إتمام</button>
              }
            }
          </div>
        </div>
      </div>
    }`,
})
export class ProjectPathTrackComponent implements OnInit {
  private readonly http = inject(HttpClient);
  readonly projectId = input.required<string>();
  readonly canEdit = input(false);
  /** بيتبعت بعد التحميل وبعد كل إجراء (الجدول الزمني وأرقام التنفيذ) */
  readonly changed = output<ProjectPath>();
  readonly path = signal<ProjectPath | null>(null);
  readonly selected = signal('');
  readonly step = signal<PathStep | null>(null);
  readonly showHistory = signal(false);
  readonly error = signal('');
  form = { startDate: '', endDate: '', responsible: '' };
  dept = '';
  comment = '';
  /** المسؤولين المقترحين: موظفين القسم المختار (أو الكل) */
  people() { const all = this.path()!.employees; return this.dept ? all.filter((e) => e.departmentId === this.dept) : all; }
  commentCount = (s: PathStep) => s.comments.filter((c) => !c.deletedAt).length + (s.notes ? 1 : 0);
  comments() { return [...(this.step()?.comments ?? [])].reverse(); }

  readonly current = computed(() => { const p = this.path()!; return p.stages.find((s) => s.key === p.stageKey) ?? p.stages[0]; });
  readonly stage = computed(() => this.path()!.stages.find((s) => s.key === this.selected()) ?? this.current());
  readonly currentLabel = computed(() => this.current().steps.find((s) => s.key === this.path()!.stepKey)?.label ?? this.current().label);
  readonly progress = computed(() => { const all = this.path()!.stages.flatMap((s) => s.steps); return all.length ? Math.round((all.filter(settled).length / all.length) * 100) : 0; });
  readonly stepHistory = computed(() => this.path()?.history.filter((h) => h.stepKey === this.step()?.key).slice(0, 10) ?? []);

  label = (s: string) => LABEL[s] || s;
  color = (s: string) => COLOR[s] || '#d6d3cb';
  isSettled = settled;
  stageDone = (s: PathStage) => s.steps.every((x) => settled(x) || (x.optional && x.status === 'pending')) && s.steps.some(settled);
  settledCount = (s: PathStage) => s.steps.filter(settled).length;

  private url() { return `/api/v1/projects/${encodeURIComponent(this.projectId())}/path`; }
  private set(p: ProjectPath) { this.path.set(p); this.changed.emit(p); }
  ngOnInit() {
    this.reload();
  }
  open(st: PathStage, sp: PathStep) {
    this.selected.set(st.key); this.error.set('');
    this.form = { startDate: sp.startDate, endDate: sp.endDate, responsible: sp.responsible };
    this.dept = this.path()!.employees.find((e) => e.name === sp.responsible)?.departmentId ?? '';
    this.comment = '';
    this.step.set(sp);
  }
  /** إعادة التحميل عشان عدد المرفقات على الكارت */
  close() { this.step.set(null); this.error.set(''); this.reload(); }
  private reload() { void firstValueFrom(this.http.get<ProjectPath>(this.url())).then((p) => this.set(p)).catch((e) => this.error.set(errorMessage(e, 'تعذر تحميل المسار'))); }
  onOverlay(ev: MouseEvent) { if (ev.target === ev.currentTarget) this.close(); }

  async act(body: Record<string, unknown>): Promise<boolean> {
    this.error.set('');
    try {
      this.set(await firstValueFrom(this.http.post<ProjectPath>(this.url(), { rev: this.path()!.rev, ...body })));
      const open = this.step();
      if (open) this.step.set(this.path()!.stages.flatMap((s) => s.steps).find((s) => s.key === open.key) ?? null);
      return true;
    } catch (e) { this.error.set(errorMessage(e, 'تعذّر تنفيذ الإجراء')); return false; }
  }
  async addComment() { if (await this.act({ action: 'comment', stepKey: this.step()!.key, note: this.comment })) this.comment = ''; }
  /** زي القديمة: الحفظ بياخد التعليق المكتوب ولسه متضافش */
  private async saveData(): Promise<boolean> {
    if (this.comment.trim()) { await this.addComment(); if (this.error()) return false; }
    return this.act({ action: 'data', stepKey: this.step()!.key, data: { ...this.form } });
  }
  async save() { if (await this.saveData()) this.close(); }
  async saveThen(action: 'complete' | 'skip', key: string) {
    if (!(await this.saveData())) return;
    if (action === 'complete') await this.complete(key); else await this.skip(key);
  }
  /** تحذير التسليم (تحذير مش منع) قبل التسليم الابتدائي/النهائي */
  private async handoverOk(stepKey: string): Promise<boolean> {
    if (stepKey !== 'prelim_hand' && stepKey !== 'final_hand') return true;
    try {
      const r = await firstValueFrom(this.http.get<{ warning?: string | null }>('/api/v1/field-items/handover-check', { params: new HttpParams().set('projectId', this.projectId()).set('step', stepKey) }));
      if (r.warning) return confirm(`${r.warning}\n\nتكمّل رغم التحذير؟`);
    } catch { /* مفيش صلاحية على البنود: التحذير مش متاح */ }
    return true;
  }
  async complete(k: string) { if (await this.handoverOk(k)) await this.act({ action: 'complete', stepKey: k }); }
  async advance() { if (await this.handoverOk(this.path()!.stepKey)) await this.act({ action: 'advance' }); }
  async skip(k: string) { const reason = prompt('سبب التخطي (إلزامي)'); if (reason !== null) await this.act({ action: 'skip', stepKey: k, reason }); }
  async skipStage() { const reason = prompt('سبب تخطي المرحلة (إلزامي)'); if (reason !== null) await this.act({ action: 'skipStage', stageKey: this.stage().key, reason }); }
  async reject(k: string) { const reason = prompt('سبب الرفض (إلزامي)'); if (reason !== null) await this.act({ action: 'reject', stepKey: k, reason }); }
}
