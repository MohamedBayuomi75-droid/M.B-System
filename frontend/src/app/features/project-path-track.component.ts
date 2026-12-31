import { HttpClient, HttpParams } from '@angular/common/http';
import { AskService } from '../core/ask.service';
import { Component, computed, ElementRef, inject, input, OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { DayPipe } from '../core/display.pipes';

import { fmtDate } from '../core/legacy-format';
import { errorMessage } from '../core/session.service';
import { AttachmentsPanelComponent } from './attachments-panel.component';

export interface PathStep { key: string; label: string; optional: boolean; stance: boolean; status: string; startDate: string; endDate: string; dueDate: string; responsible: string; notes: string; skipReason: string; rejectReason: string; needsAttach?: boolean; submittedBy: string; pendingSkip: boolean; returnReason: string; docName: string; dueDays: number; comments: StepComment[]; files: number; legacyFiles: { id?: string; name?: string; storedName?: string; date?: string }[] }
export interface StepComment { id: string; at: string; user: string; text: string; deletedAt?: string }
export interface PathStage { key: string; label: string; exclusive: boolean; enter: boolean; steps: PathStep[] }
export interface PathEvent { id: string; at: string; action: string; label: string; note?: string; user: string; stepKey?: string }
export interface PathDoc { id: string; stepKey: string; stepLabel: string; filename: string; createdAt: string }
interface StepSetting { key: string; label: string; docName: string; days: number | null; responsible: string }
interface StepSettingsView { rev: number; stages: { key: string; label: string; steps: StepSetting[] }[]; employees: { name: string }[] }
export interface ProjectPath { documents: PathDoc[]; canSetSteps: boolean; canApprove: boolean; rev: number; stageKey: string; stepKey: string; status: string; tenderStance: string; rejectReason: string; stages: PathStage[]; history: PathEvent[]; needs: { blocked: { stageKey: string; label: string; count: number }[]; done: boolean; missing: string[]; before: { key: string; label: string; stageKey: string }[]; nextStage: string }; departments: { id: string; name: string }[]; employees: { name: string; departmentId: string }[] }

const LABEL: Record<string, string> = { pending: 'لم تبدأ', in_progress: 'قيد التنفيذ', done: 'مكتملة', skipped: 'تم تخطيها', rejected: 'مرفوضة', late: 'متأخرة', review: 'مستنية اعتماد' };
const BADGE: Record<string, string> = { pending: 'badge-muted', in_progress: 'badge-info', done: 'badge-ok', skipped: 'badge-warn', rejected: 'badge-danger', late: 'badge-danger', review: 'badge-warn' };
const ICON: Record<string, string> = { done: '✓', in_progress: '●', late: '!', rejected: '✕', skipped: '↷', review: '⏳' };
const settled = (s: PathStep) => s.status === 'done' || s.status === 'skipped';

/** مسار المشروع التفاعلي (project-path.js القديمة): الخط الأفقي بالمراحل، وكروت خطوات المرحلة، ونافذة تفاصيل الخطوة. القواعد كلها في السيرفر. */
@Component({
  selector: 'app-project-path-track',
  imports: [FormsModule, AttachmentsPanelComponent, DayPipe],
  template: `
    @if (path(); as pt) {
      <div class="ppt2 card" id="pdPath">
        <div class="ppt-wrap interactive">
          <div class="ppt-head">
            <div class="ppt-head-main">
              <span class="ppt-head-title">مسار المشروع:</span>
              <span class="ppt-head-now" id="pdStatus">{{ current().label }}</span>
              <span class="ppt-head-step">{{ currentLabel() }}</span>
              @if (pt.tenderStance === 'accepted') { <span class="badge badge-ok" id="pdStance">العرض مقبول</span> }
              @if (pt.tenderStance === 'rejected') { <span class="ppt-head-bad" id="pdStance">مرفوض: {{ pt.rejectReason }}</span> }
              @if (pt.canApprove && waiting()) { <span class="badge badge-warn" id="pdWaiting">{{ waiting() }} مستنية اعتمادك</span> }
              @if (late()) { <span class="ppt-head-bad">{{ late() }} متأخرة</span> }
            </div>
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
              @if (canEdit() && pt.status !== 'مكتمل' && pt.status !== 'ملغي') { <button type="button" class="btn btn-primary btn-sm" id="pdAdvance" [disabled]="busy() || pt.needs.blocked.length > 0 || (!pt.canApprove && currentInReview())" [title]="pt.needs.blocked.length ? 'كمّل أو تخطَّ المراحل السابقة الأول' : ''" (click)="advance()">إتمام الخطوة الحالية ◀</button> }
              @if (pt.canSetSteps) { <button type="button" class="btn btn-outline btn-sm" id="pdStepSettings" (click)="openSettings()">⚙️ مدد ومسؤولي الخطوات</button> }
              <button type="button" class="btn btn-outline btn-sm" id="pdHistoryBtn" (click)="showHistory.set(!showHistory())">🕘 السجل</button>
              <div class="ppt-head-pct" title="نسبة تقدّم المسار"><div class="ppt-pct-bar"><i [style.width.%]="progress()"></i></div><span id="pdProgress">{{ progress() }}%</span></div>
            </div>
          </div>
          <div class="ppt-scroll">
            <div class="ppt-track" role="list">
              <div class="ppt-rail" [style.--pp]="progress() + '%'"></div>
              @for (st of pt.stages; track st.key; let i = $index) {
                <div class="ppt-item ppt-stage {{ stageCls(st) }}" role="listitem">
                  <button type="button" class="ppt-node ppt-node-stage pd-stage" [attr.data-stage]="st.key" [title]="st.label" (click)="selected.set(st.key); error.set('')">
                    @switch (stageCls(st)) { @case ('done') { <span class="ppt-check">✓</span> } @case ('skipped') { <span class="ppt-mini-skip">!</span> } @default { <span class="ppt-num">{{ i + 1 }}</span> } }
                  </button>
                  <div class="ppt-label ppt-label-stage">{{ st.label }}</div>
                </div>
                @for (sp of st.steps; track sp.key) {
                  <div class="ppt-item ppt-step has-date {{ stepCls(sp) }}" role="listitem" [class.ppt-stance]="sp.stance">
                    <div class="ppt-step-date" [class.filled]="!!sp.endDate">{{ sp.endDate ? day(sp.endDate) : '—' }}@if (sp.files) { · 📎{{ sp.files }} }</div>
                    <button type="button" class="ppt-node ppt-node-step pd-dot" [attr.data-step]="sp.key" [attr.data-status]="sp.status" [title]="sp.label + ' — ' + label(sp.status)" (click)="open(st, sp)">
                      @switch (stepCls(sp)) { @case ('done') { <span class="ppt-mini-check">✓</span> } @case ('skipped') { <span class="ppt-mini-skip">!</span> } @case ('rejected') { <span class="ppt-mini-reject">✕</span> } @default { <span class="ppt-dot"></span> } }
                    </button>
                    <div class="ppt-label ppt-label-step">{{ sp.label }}</div>
                  </div>
                }
              }
            </div>
          </div>
        </div>
        @if (showHistory()) {
          <ul id="pdHistory" style="margin:6px 0 0;padding-inline-start:18px;max-height:180px;overflow:auto;font-size:12px;">
            @for (h of pt.history; track h.id) { <li>{{ h.at.slice(0, 10) | day }} — {{ h.action }} — {{ h.label }}@if (h.note) { ({{ h.note }}) } <small>{{ h.user }}</small></li> } @empty { <li>لا يوجد سجل بعد</li> }
          </ul>
        }
        @if (error() && !step()) { <div class="err" role="alert" id="pdPathError">{{ error() }}</div> }
        <div class="ppt2-detail">
          <div class="ppt2-stage-bar">
            <div class="ppt2-stage-name">📂 {{ stage().label }} @if (stage().exclusive) { <span class="badge badge-warn">قرار قبول/رفض</span> } <span class="ppt2-stage-count">{{ doneCount(stage()) }} / {{ stage().steps.length }} خطوات منتهية</span></div>
            @if (path()!.canApprove && stageWaiting() > 0) { <button type="button" class="btn btn-primary btn-sm" id="pdApproveStage" (click)="act({ action: 'approve', stageKey: stage().key })">✓ اعتماد كل الخطوات المستنية ({{ stageWaiting() }})</button> }
            @if (canSkipStage()) { <button type="button" class="btn btn-outline btn-sm" id="pdSkipStage" (click)="skipStage()">↷ تخطي المرحلة</button> }
          </div>
          <div class="ppt2-steps" id="pdSteps">
            @for (sp of stage().steps; track sp.key; let i = $index) {
              <div class="ppt2-step pd-step st-{{ sp.status }}" [class.is-current]="pt.stepKey === sp.key" [attr.data-step]="sp.key" [attr.data-status]="sp.status">
                <div class="ppt2-step-main">
                  <span class="ppt2-dot">{{ icon(sp.status) || i + 1 }}</span>
                  <div class="ppt2-step-title"><strong>{{ sp.label }}</strong>
                    <div class="ppt2-step-tags"><span class="badge {{ badge(sp.status) }}">{{ label(sp.status) }}</span>
                      @if (sp.optional) { <span class="badge badge-muted">اختيارية</span> }
                      @if (pt.stepKey === sp.key) { <span class="badge badge-info">الخطوة الحالية</span> }
                    </div>
                  </div>
                </div>
                <div class="ppt2-chips">
                  <span class="ppt2-chip">📅 <small>بداية</small> {{ sp.startDate ? day(sp.startDate) : '—' }}</span>
                  <span class="ppt2-chip">🏁 <small>نهاية</small> {{ sp.endDate ? day(sp.endDate) : '—' }}</span>
                  <span class="ppt2-chip">👤 {{ sp.responsible || '—' }}</span>
                  @if (sp.dueDate) { <span class="ppt2-chip pd-due">⏰ <small>استحقاق</small> {{ day(sp.dueDate) }}</span> }
                  <span class="ppt2-chip" [class.on]="sp.files" [class.pd-files]="sp.files">📎 {{ sp.files }}</span>
                  <span class="ppt2-chip" [class.on]="commentCount(sp)" [class.pd-comments]="commentCount(sp)">💬 {{ commentCount(sp) }}</span>
                </div>
                @if (pt.status !== 'مكتمل' && pt.status !== 'ملغي') {
                  @if (sp.status === 'review') { <div class="ppt2-reason pd-review" style="color:#92400e;">⏳ @if (sp.pendingSkip) { تخطي مستني اعتماد المدير (السبب: {{ sp.skipReason }}) } @else { مستنية اعتماد المدير }  — رفعها {{ sp.submittedBy }}</div> }
                  @if (sp.returnReason) { <div class="ppt2-reason pd-returned" style="color:#b91c1c;">↩ المدير رجّعها: {{ sp.returnReason }}</div> }
                  @if (pt.stepKey === sp.key) {
                    <div class="ppt2-reason pd-alert" style="color:#92400e;">
                      @if (pt.needs.blocked.length) { <div id="pdBlocked">🔒 مقفولة — كمّل الأول: @for (b of pt.needs.blocked; track b.stageKey) { <button type="button" class="btn btn-outline btn-sm pd-blocked" style="margin:2px;" (click)="selected.set(b.stageKey)">{{ b.label }} ({{ b.count }})</button> }</div> }
                      @else {
                        @if (pt.needs.missing.length) { <div>⚠️ مطلوب قبل الإتمام: <b>{{ pt.needs.missing.join('، ') }}</b></div> }
                        @if (pt.needs.before.length) { <div>@if (pt.needs.nextStage) { <span>علشان تدخل «{{ pt.needs.nextStage }}» فاضل كمان:</span> } @else { <span>فاضل كمان:</span> } @for (b of pt.needs.before; track b.key) { <button type="button" class="btn btn-outline btn-sm pd-need" style="margin:2px;" (click)="goTo(b.stageKey, b.key)">{{ b.label }}</button> }</div> }
                      }
                    </div>
                  } @else if (!isSettled(sp) && sp.status !== 'rejected' && sp.status !== 'review' && !sp.files) {
                    <div class="ppt2-reason pd-alert" style="color:#92400e;">⚠️ مطلوب قبل الإتمام: <b>مستند: {{ sp.docName }}</b></div>
                  }
                  @if (sp.status === 'late') { <div class="ppt2-reason pd-late" style="color:#b91c1c;">⏰ متأخرة — كان استحقاقها {{ day(sp.dueDate) }}</div> }
                }
                @if (sp.skipReason) { <div class="ppt2-reason">سبب التخطي: {{ sp.skipReason }}</div> }
                @if (sp.status === 'rejected') { <div class="ppt2-reason">سبب الرفض: {{ sp.rejectReason || pt.rejectReason || '—' }}</div> }
                @if (lastNote(sp); as note) { <div class="ppt2-note">📝 {{ note }}</div> }
                <div class="ppt2-step-actions">
                  @if (canEdit()) {
                    @if (isSettled(sp) || sp.status === 'rejected') { <button type="button" class="btn btn-outline btn-sm pd-reopen" (click)="reopen(sp.key)">↶ إعادة فتح</button> }
                    @else if (sp.status === 'review') {
                      @if (pt.canApprove) {
                        <button type="button" class="btn btn-primary btn-sm pd-approve" (click)="act({ action: 'approve', stepKey: sp.key })">{{ sp.pendingSkip ? '✓ اعتماد التخطي' : '✓ اعتماد' }}</button>
                        <button type="button" class="btn btn-outline btn-sm pd-return" (click)="returnDoc(sp.key)">↩ إرجاع</button>
                      }
                    } @else if (sp.stance) {
                      <button type="button" class="btn btn-primary btn-sm pd-accept" (click)="accept(sp.key)">✓ قبول</button>
                      <button type="button" class="btn btn-outline btn-sm pd-reject" (click)="reject(sp.key)">✕ رفض</button>
                    } @else {
                      @if (i === 0 && stage().key === pt.stages[0].key) { <button type="button" class="btn btn-outline btn-sm pd-start" (click)="act({ action: 'start', stepKey: sp.key })">▶ بدء</button> }
                      <button type="button" class="btn btn-primary btn-sm pd-complete" (click)="complete(sp.key)">✓ إتمام</button>
                      <button type="button" class="btn btn-outline btn-sm pd-skip" (click)="skip(sp.key)">↷ تخطي</button>
                    }
                  }
                  <button type="button" class="btn btn-outline btn-sm pd-details" (click)="open(stage(), sp)">تفاصيل</button>
                </div>
              </div>
            }
          </div>
        </div>
        <div id="pdDocs" style="margin-top:10px;">
          <strong>📁 مستندات المسار ({{ pt.documents.length }})</strong>
          <ul style="margin:6px 0 0;padding-inline-start:18px;font-size:13px;">
            @for (d of pt.documents; track d.id) {
              <li class="pd-doc">{{ d.stepLabel }} — {{ d.filename }} <small>({{ day(d.createdAt.slice(0, 10)) }})</small>
                <button type="button" class="btn btn-outline btn-sm" (click)="download(d)">تنزيل</button></li>
            } @empty { <li>لسه مفيش مستندات مرفوعة</li> }
          </ul>
        </div>
      </div>
    }
    @if (settings(); as sv) {
      <div class="modal-overlay" id="stepSettingsModal">
        <div class="modal" role="dialog" aria-modal="true" style="max-width:720px;">
          <div class="modal-header"><h3>⚙️ مدد ومسؤولي الخطوات</h3><button class="modal-close" (click)="settings.set(null)">×</button></div>
          <div class="modal-body" style="max-height:65vh;overflow:auto;">
            <p style="font-size:12.5px;color:var(--ink-soft);margin:0 0 8px;">بتتطبّق على كل المشاريع. المدة بالأيام من تاريخ بداية الخطوة (فاضية = من غير ميعاد تلقائي)، وأي خطوة بدأت خلاص عدّل ميعادها من تفاصيلها.</p>
            <datalist id="ssPeople">@for (e of sv.employees; track $index) { <option [value]="e.name"></option> }</datalist>
            @for (st of sv.stages; track st.key) {
              <div class="section-title" style="font-size:14px;margin:10px 0 4px;">{{ st.label }}</div>
              @for (s of st.steps; track s.key) {
                <div class="ss-row" [attr.data-step]="s.key" style="display:grid;grid-template-columns:2fr 90px 1.4fr;gap:8px;align-items:center;margin-bottom:4px;">
                  <span>{{ s.label }}<br><small style="color:var(--ink-soft);">{{ s.docName }}</small></span>
                  <input class="input ss-days" type="number" min="0" max="3650" [(ngModel)]="s.days" placeholder="أيام" [attr.aria-label]="'مدة ' + s.label">
                  <input class="input ss-resp" list="ssPeople" [(ngModel)]="s.responsible" placeholder="المسؤول الافتراضي" [attr.aria-label]="'مسؤول ' + s.label" autocomplete="off">
                </div>
              }
            }
            @if (error()) { <div class="err" role="alert">{{ error() }}</div> }
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-primary" id="ssSave" [disabled]="busy()" (click)="saveSettings()">💾 حفظ</button>
          </div>
        </div>
      </div>
    }
    @if (step(); as sp) {
      <div class="modal-overlay" id="stepModal">
        <div class="modal" role="dialog" aria-modal="true" style="max-width:640px;">
          <div class="modal-header"><h3>تفاصيل الخطوة — {{ sp.label }} <small>({{ label(sp.status) }})</small></h3><button class="modal-close" (click)="close()">×</button></div>
          <div class="modal-body">
            <div class="form-grid form-grid-2">
              <label>تاريخ البداية<input class="input" type="date" id="stStart" [(ngModel)]="form.startDate" [disabled]="!canEdit()"></label>
              <label>تاريخ النهاية<input class="input" type="date" id="stEnd" [(ngModel)]="form.endDate" [disabled]="!canEdit()"></label>
              <label>تاريخ الاستحقاق@if (sp.dueDays) { <small> (المدة {{ sp.dueDays }} يوم من البداية)</small> }<input class="input" type="date" id="stDue" [(ngModel)]="form.dueDate" [disabled]="!canEdit()"></label>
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
                <li [style.opacity]="c.deletedAt ? 0.55 : 1"><span [style.textDecoration]="c.deletedAt ? 'line-through' : 'none'">{{ c.text }}</span> <small>👤 {{ c.user }} — {{ c.at.slice(0, 10) | day }}</small>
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
            @if (!isSettled(sp)) { <div style="font-size:12px;color:var(--ink-soft);">المستند المطلوب: <b>{{ sp.docName }}</b> — من غيره الخطوة مش هتتعلّم «مكتملة».</div> }
            <div class="section-title" style="font-size:14px;margin:10px 0 4px;">آخر التغييرات على الخطوة</div>
            <ul style="margin:0;padding-inline-start:18px;max-height:130px;overflow:auto;font-size:12px;">
              @for (h of stepHistory(); track h.id) { <li>{{ h.at.slice(0, 10) | day }} — {{ h.action }}@if (h.note) { ({{ h.note }}) } <small>{{ h.user }}</small></li> } @empty { <li>لا يوجد</li> }
            </ul>
            @if (error()) { <div class="err" role="alert" id="stError">{{ error() }}</div> }
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" (click)="close()">إغلاق</button>
            @if (canEdit()) {
              <button type="button" class="btn btn-primary" id="stSave" (click)="save()">💾 حفظ البيانات</button>
              @if (sp.status === 'review' && path()!.canApprove) { <button type="button" class="btn btn-primary" id="stApprove" (click)="act({ action: 'approve', stepKey: sp.key })">{{ sp.pendingSkip ? '✓ اعتماد التخطي' : '✓ اعتماد' }}</button> }
              @if (sp.stance && !isSettled(sp) && sp.status !== 'rejected' && sp.status !== 'review') { <button type="button" class="btn btn-primary" id="stAccept" (click)="saveThen('accept', sp.key)">✓ قبول</button> }
              @if (!sp.stance && !isSettled(sp) && sp.status !== 'review') {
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
  private readonly ask = inject(AskService);
  readonly projectId = input.required<string>();
  readonly canEdit = input(false);
  /** بيتبعت بعد التحميل وبعد كل إجراء (الجدول الزمني وأرقام التنفيذ) */
  readonly changed = output<ProjectPath>();
  readonly path = signal<ProjectPath | null>(null);
  readonly selected = signal('');
  readonly step = signal<PathStep | null>(null);
  readonly showHistory = signal(false);
  readonly error = signal('');
  form = { startDate: '', endDate: '', dueDate: '', responsible: '' };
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
  badge = (x: string) => BADGE[x] || 'badge-muted';
  icon = (x: string) => ICON[x] || '';
  day = (d: string) => fmtDate(d);
  lastNote = (x: PathStep) => [...x.comments].reverse().find((c) => !c.deletedAt)?.text || x.notes;
  /** من تنبيه الكارت: يعرض مرحلة الخطوة الناقصة ويفتح تفاصيلها */
  goTo(stageKey: string, stepKey: string) { const st = this.path()!.stages.find((x) => x.key === stageKey)!; this.open(st, st.steps.find((x) => x.key === stepKey)!); }
  stageWaiting() { return this.stage().steps.filter((x) => x.status === 'review').length; }
  waiting() { return this.path()!.stages.flatMap((x) => x.steps).filter((x) => x.status === 'review').length; }
  currentInReview() { return this.path()!.stages.flatMap((x) => x.steps).some((x) => x.key === this.path()!.stepKey && x.status === 'review'); }
  async returnDoc(k: string) { const reason = await this.ask.reason('إرجاع المستند', { ok: 'إرجاع' }); if (reason) await this.act({ action: 'returnDoc', stepKey: k, reason }); }
  late() { return this.path()!.stages.flatMap((x) => x.steps).filter((x) => x.status === 'late').length; }
  isSettled = settled;
  doneCount = (x: PathStage) => x.steps.filter((y) => y.status === 'done').length;
  /** pwStageStatus القديمة */
  stageCls(x: PathStage) {
    if (x.steps.some((y) => y.status === 'rejected')) return 'rejected';
    if (x.steps.every(settled)) return x.steps.every((y) => y.status === 'skipped') ? 'skipped' : 'done';
    return this.current().key === x.key ? 'active' : 'pending';
  }
  stepCls(x: PathStep) { return x.status === 'done' || x.status === 'skipped' || x.status === 'rejected' ? x.status : this.path()!.stepKey === x.key ? 'active' : 'pending'; }
  canSkipStage() { const x = this.stage(); return this.canEdit() && !x.exclusive && !x.steps.some((y) => y.stance) && x.steps.some((y) => !settled(y)); }

  private url() { return `/api/v1/projects/${encodeURIComponent(this.projectId())}/path`; }
  private readonly host = inject(ElementRef);
  private shown = '';
  private set(p: ProjectPath) {
    this.path.set(p); this.changed.emit(p);
    if (this.shown !== p.stepKey) { this.shown = p.stepKey; setTimeout(() => this.center(p.stepKey)); }
  }
  private center(stepKey: string) {
    const box = (this.host.nativeElement as HTMLElement).querySelector('.ppt-scroll');
    const node = box?.querySelector(`.ppt-node-step[data-step="${CSS.escape(stepKey)}"]`);
    if (!box || !node) return;
    const b = box.getBoundingClientRect(), n = node.getBoundingClientRect();
    box.scrollBy({ left: n.left + n.width / 2 - (b.left + b.width / 2) });
  }
  ngOnInit() {
    void this.reload();
  }
  open(st: PathStage, sp: PathStep) {
    this.selected.set(st.key); this.error.set('');
    this.form = { startDate: sp.startDate, endDate: sp.endDate, dueDate: sp.dueDate, responsible: sp.responsible };
    this.dept = this.path()!.employees.find((e) => e.name === sp.responsible)?.departmentId ?? '';
    this.comment = '';
    this.step.set(sp);
  }
  /** إعادة التحميل عشان عدد المرفقات على الكارت */
  close() { this.step.set(null); this.error.set(''); void this.reload(); }
  private reload() { return firstValueFrom(this.http.get<ProjectPath>(this.url())).then((p) => this.set(p)).catch((e) => this.error.set(errorMessage(e, 'تعذر تحميل المسار'))); }

  readonly busy = signal(false);
  readonly settings = signal<StepSettingsView | null>(null);
  private readonly settingsUrl = '/api/v1/projects/step-settings';
  async openSettings() {
    this.error.set('');
    try {
      const v = await firstValueFrom(this.http.get<StepSettingsView>(this.settingsUrl));
      v.stages.forEach((st) => st.steps.forEach((s) => { s.days = s.days || null; }));
      this.settings.set(v);
    } catch (e) { this.error.set(errorMessage(e, 'تعذر تحميل الإعدادات')); }
  }
  async saveSettings() {
    const v = this.settings()!;
    this.busy.set(true); this.error.set('');
    try {
      await firstValueFrom(this.http.put(this.settingsUrl, { rev: v.rev, steps: v.stages.flatMap((st) => st.steps).map((s) => ({ key: s.key, days: s.days || 0, responsible: s.responsible })) }));
      this.settings.set(null); await this.reload();
    } catch (e) { this.error.set(errorMessage(e, 'تعذر الحفظ')); } finally { this.busy.set(false); }
  }
  async download(d: PathDoc) {
    try {
      const blob = await firstValueFrom(this.http.get(`/api/attachments/${d.id}/content`, { responseType: 'blob' }));
      const url = URL.createObjectURL(blob), link = document.createElement('a');
      link.href = url; link.download = d.filename; document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { this.error.set(errorMessage(e, 'تعذر التنزيل')); }
  }
  /** إعادة الفتح بترجّع كل اللي بعدها «لم تبدأ» (قاعدة القديمة) — نقول العدد قبل التنفيذ */
  async reopen(key: string) {
    const all = this.path()!.stages.flatMap((s) => s.steps), after = all.slice(all.findIndex((x) => x.key === key) + 1).filter(settled).length;
    if (!after || await this.ask.confirm({ title: 'إعادة فتح الخطوة؟', text: `ده هيلغي إتمام أو تخطي ${after} خطوة بعدها.`, ok: 'إعادة الفتح', danger: true })) await this.act({ action: 'reopen', stepKey: key });
  }
  async act(body: Record<string, unknown>): Promise<boolean> {
    if (this.busy()) return false;
    this.busy.set(true);
    this.error.set('');
    try {
      const was = this.path()!.stageKey;
      this.set(await firstValueFrom(this.http.post<ProjectPath>(this.url(), { rev: this.path()!.rev, ...body })));
      if (this.path()!.stageKey !== was) this.selected.set('');
      const open = this.step();
      if (open) this.step.set(this.path()!.stages.flatMap((s) => s.steps).find((s) => s.key === open.key) ?? null);
      return true;
    } catch (e) {
      if ((e as { status?: number }).status === 409) await this.reload();
      this.error.set(errorMessage(e, 'تعذّر تنفيذ الإجراء')); return false;
    } finally { this.busy.set(false); }
  }
  async addComment() { if (await this.act({ action: 'comment', stepKey: this.step()!.key, note: this.comment })) this.comment = ''; }
  /** زي القديمة: الحفظ بياخد التعليق المكتوب ولسه متضافش */
  private async saveData(): Promise<boolean> {
    if (this.comment.trim()) { await this.addComment(); if (this.error()) return false; }
    return this.act({ action: 'data', stepKey: this.step()!.key, data: { ...this.form } });
  }
  async save() { if (await this.saveData()) this.close(); }
  async saveThen(action: 'complete' | 'skip' | 'accept', key: string) {
    if (!(await this.saveData())) return;
    const rev = this.path()!.rev;
    if (action === 'complete') await this.complete(key); else if (action === 'accept') await this.accept(key); else await this.skip(key);
    if (!this.error() && this.path()!.rev !== rev) this.close();
  }
  /** تحذير التسليم (تحذير مش منع) قبل التسليم الابتدائي/النهائي */
  private async handoverOk(stepKey: string): Promise<boolean> {
    if (stepKey !== 'prelim_hand' && stepKey !== 'final_hand') return true;
    try {
      const r = await firstValueFrom(this.http.get<{ warning?: string | null }>('/api/v1/field-items/handover-check', { params: new HttpParams().set('projectId', this.projectId()).set('step', stepKey) }));
      if (r.warning) return await this.ask.confirm({ title: 'تكمّل رغم التحذير؟', text: r.warning, ok: 'تكملة' });
    } catch { /* مفيش صلاحية على البنود: التحذير مش متاح */ }
    return true;
  }
  /** من غير مستند: نفتح الخطوة على طول علشان يترفع (السيرفر هو اللي بيرفض فعلياً). المرحلة المقفولة رسالتها من السيرفر */
  private needsDoc(k: string): boolean {
    if (this.step()) return false;
    const st = this.path()!.stages.find((s) => s.steps.some((y) => y.key === k));
    const sp = st?.steps.find((y) => y.key === k);
    if (!st || !sp || !st.enter || sp.files || settled(sp)) return false;
    this.open(st, sp);
    this.error.set(`ارفع مستند «${sp.docName}» الأول، وبعدين دوس «إتمام».`);
    return true;
  }
  async accept(k: string) { if (!this.needsDoc(k)) await this.act({ action: 'accept', stepKey: k }); }
  async complete(k: string) { if (!this.needsDoc(k) && await this.handoverOk(k)) await this.act({ action: 'complete', stepKey: k }); }
  async advance() { if (!this.needsDoc(this.path()!.stepKey) && await this.handoverOk(this.path()!.stepKey)) await this.act({ action: 'advance' }); }
  async skip(k: string) { const reason = await this.ask.reason('تخطي الخطوة', { ok: 'تخطي' }); if (reason) await this.act({ action: 'skip', stepKey: k, reason }); }
  async skipStage() { const reason = await this.ask.reason('تخطي المرحلة', { ok: 'تخطي' }); if (reason) await this.act({ action: 'skipStage', stageKey: this.stage().key, reason }); }
  async reject(k: string) { const reason = await this.ask.reason('رفض الخطوة', { ok: 'رفض' }); if (reason) await this.act({ action: 'reject', stepKey: k, reason }); }
}
