import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { AskService } from '../core/ask.service';
import { plain } from '../core/legacy-format';
import { formatMoney } from '../core/money';
import { errorMessage } from '../core/session.service';
import { LegacyToast } from './legacy-toast';
import { MbOption, MbSelectComponent } from './mb-select.component';

type Mode = 'ALL' | 'ANY' | 'N_OF_M';
interface Level { mode: Mode; requiredCount: number | null; approvers: { type: 'ROLE' | 'USER'; ref: string; name: string | null }[]; people: number }
interface Flow { id: string; version: number; amountFrom: string | null; amountTo: string | null; allowSelfApproval: boolean; allowSameApproverAcrossLevels: boolean; sodExceptionRef: string | null; levels: Level[] }
interface Warning { code: 'NO_PATH' | 'RANGE_GAP' | 'NO_ACTIVE_APPROVER' | 'SINGLE_APPROVER' | 'SOD_OFF'; from?: string | null; to?: string | null }
interface Path { code: string; name: string; usedIn: string; byAmount: boolean; sodMandatory: boolean; workflows: Flow[]; warnings: Warning[] }
interface Paths { canEdit: boolean; users: { id: string; name: string; role: string }[]; paths: Path[] }
interface FormLevel { mode: Mode; requiredCount: number | null; approvers: string[] }
interface Form { path: Path; from: string; to: string; self: boolean; same: boolean; ref: string; levels: FormLevel[] }

const MODES: [Mode, string][] = [['ANY', 'أي واحد منهم'], ['ALL', 'كلهم'], ['N_OF_M', 'عدد معيّن منهم']];

/** «مسارات الاعتماد والحدود»: مين بيعتمد كل نوع مستند، وحد اعتماد المصروفات، وحد المرفق الإجباري — كلهم في مكان واحد */
@Component({
  selector: 'app-controls-approvals',
  imports: [FormsModule, MbSelectComponent],
  template: `
    @if (error()) { <div class="err" role="alert" id="ctlError">{{ error() }}</div> }
    @if (limits(); as l) {
      <div class="settings-card" id="limitsCard">
        <div class="section-title" style="margin-top:0;">حدود المصروفات</div>
        <div class="set-grid set-2">
          <form class="set-line" (ngSubmit)="saveLimit()">
            <label>حد اعتماد المدير المالي (ج.م)<input class="input" id="limApprove" name="approve" inputmode="decimal" dir="ltr" [(ngModel)]="l.approve" [disabled]="!l.canSet" /><small>المصروف بالمبلغ ده أو أكتر يعتمده المدير المالي أو مدير النظام بس. صفر = من غير حد</small></label>
            @if (l.canSet) { <button type="submit" class="btn btn-primary" id="limApproveSave" [disabled]="busy()">حفظ</button> }
          </form>
          <form class="set-line" (ngSubmit)="saveAttach()">
            <label>حد المرفق الإجباري (ج.م)<input class="input" id="limAttach" name="attach" inputmode="decimal" dir="ltr" [(ngModel)]="l.attach" [disabled]="!l.canSet" /><small>المصروف بالمبلغ ده أو أكتر لازم له إيصال أو فاتورة. صفر = من غير حد</small></label>
            @if (l.canSet) { <button type="submit" class="btn btn-primary" id="limAttachSave" [disabled]="busy()">حفظ</button> }
          </form>
        </div>
      </div>
    }
    @if (data(); as d) {
      <div class="settings-card" id="pathsCard">
        <div class="section-title" style="margin-top:0;">مسارات الاعتماد</div>
        <p class="page-sub" style="margin:0 0 12px;">التعديل بيطبّق على الطلبات الجديدة. الطلبات اللي اتبعتت قبله بتكمّل على مسارها القديم.@if (!d.canEdit) { التعديل لمدير النظام بس. }</p>
        <div class="table-wrap">
          <table class="data-table" id="pathsTable">
            <thead><tr><th>المستند</th><th>القيمة</th><th>المعتمدون بالترتيب</th><th>الحالة</th>@if (d.canEdit) { <th>إجراء</th> }</tr></thead>
            <tbody>
              @for (p of d.paths; track p.code) {
                @for (w of flows(p); track $index; let i = $index) {
                  <tr [attr.data-path]="p.code" [attr.data-warnings]="i === 0 ? codes(p) : null">
                    <td>@if (i === 0) { <b>{{ p.name }}</b><div class="set-dim">{{ p.usedIn }}</div> }</td>
                    <td>@if (w) { {{ range(p, w) }} } @else { — }</td>
                    <td>@if (w) { @for (l of w.levels; track $index) { <div>@if (w.levels.length > 1) { {{ $index + 1 }}. }{{ levelText(l) }}</div> } } @else { — }</td>
                    <td>@if (i === 0) { @for (x of p.warnings; track $index) { <div class="set-warn" [attr.data-w]="x.code" [class.bad]="x.code !== 'SINGLE_APPROVER'">{{ warnText(x) }}</div> } @empty { <span class="badge badge-ok">شغّال</span> } }</td>
                    @if (d.canEdit) { <td>@if (w) { <button type="button" class="btn btn-outline btn-sm path-edit" (click)="open(p, w)">تعديل</button> }
                      @if (i === 0 && (!w || gap(p))) { <button type="button" class="btn btn-outline btn-sm path-new" (click)="open(p, null)">{{ w ? 'نطاق جديد' : 'إنشاء المسار' }}</button> }</td> }
                  </tr>
                }
              }
            </tbody>
          </table>
        </div>
      </div>
    }

    @if (form(); as f) {
      <div class="modal-overlay arc-modal" id="pathModal">
        <form class="modal modal-wide" id="pathForm" (ngSubmit)="save()">
          <div class="modal-header"><h3>مسار اعتماد: {{ f.path.name }}</h3><button type="button" class="modal-close" aria-label="إغلاق" (click)="form.set(null)">×</button></div>
          <div class="modal-body">
            @if (f.path.byAmount) {
              <div class="form-grid">
                <label>من قيمة (ج.م)<input class="input" type="text" id="pfFrom" name="from" inputmode="decimal" dir="ltr" placeholder="من الأول" [(ngModel)]="f.from" /></label>
                <label>لحد قيمة (ج.م)<input class="input" type="text" id="pfTo" name="to" inputmode="decimal" dir="ltr" placeholder="من غير حد" [(ngModel)]="f.to" /></label>
              </div>
              <p class="page-sub">لو النطاق متداخل مع نطاق شغّال، الجديد بيحل محله.</p>
            }
            @for (l of f.levels; track l; let i = $index) {
              <div class="path-level" [attr.data-level]="i + 1">
                <div class="path-level-h"><b>المستوى {{ i + 1 }}</b>@if (f.levels.length > 1) { <button type="button" class="btn btn-outline btn-sm lvl-del" (click)="f.levels.splice(i, 1)">حذف المستوى</button> }</div>
                <div class="set-lb"><span>مين يعتمد *</span><mb-select [name]="'ap' + i" [multiple]="true" [search]="true" [inputId]="'pfApp' + i" ariaLabel="المعتمدون" placeholder="اختار دور أو مستخدم" [options]="approverOptions()" [(ngModel)]="l.approvers" /></div>
                <div class="form-grid">
                  <div class="set-lb"><span>المطلوب *</span><mb-select [name]="'md' + i" [inputId]="'pfMode' + i" ariaLabel="المطلوب" [options]="modes" [(ngModel)]="l.mode" /></div>
                  @if (l.mode === 'N_OF_M') { <label>العدد *<input class="input" type="number" min="1" max="50" step="1" [id]="'pfCount' + i" [name]="'ct' + i" [(ngModel)]="l.requiredCount" /></label> }
                </div>
              </div>
            }
            <button type="button" class="btn btn-outline btn-sm" id="pfAddLevel" [disabled]="f.levels.length >= 10" (click)="f.levels.push({ mode: 'ANY', requiredCount: null, approvers: [] })">+ مستوى بعده</button>
            <div class="section-title" style="margin-top:16px;">فصل المهام</div>
            @if (f.path.sodMandatory) { <p class="page-sub" id="pfSodFixed">فصل المهام إلزامي للنوع ده: اللي قدّم المستند مايعتمدوش، ونفس الشخص مايعتمدش في مستويين.</p> }
            @else {
              <label class="set-check"><input type="checkbox" id="pfSelf" name="self" [(ngModel)]="f.self" /> مقدّم الطلب يقدر يعتمد مستنده بنفسه</label>
              <label class="set-check"><input type="checkbox" id="pfSame" name="same" [(ngModel)]="f.same" /> نفس الشخص يقدر يعتمد في أكتر من مستوى</label>
              @if (f.self || f.same) {
                <div class="alert alert-danger" id="pfSodWarn" role="alert">تحذير: الحفظ كده بيلغي فصل المهام في «{{ f.path.name }}». شخص واحد هيقدر يقدّم المستند ويعتمده من غير ما حد تاني يراجعه.</div>
                <label>مرجع موافقة الإدارة على الاستثناء *<input class="input" type="text" id="pfRef" name="ref" maxlength="300" placeholder="رقم القرار أو تاريخه" [(ngModel)]="f.ref" /></label>
              }
            }
            @if (formError()) { <div class="err" role="alert" id="pfError">{{ formError() }}</div> }
          </div>
          <div class="modal-footer"><button type="submit" class="btn btn-primary" id="pfSave" [disabled]="busy()">حفظ المسار</button></div>
        </form>
      </div>
    }`,
})
export class ControlsApprovalsComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly ask = inject(AskService);
  private readonly toast = new LegacyToast();
  readonly data = signal<Paths | null>(null); readonly limits = signal<{ approve: string; attach: string; canSet: boolean } | null>(null);
  readonly form = signal<Form | null>(null); readonly busy = signal(false); readonly error = signal(''); readonly formError = signal('');
  readonly roles = signal<{ key: string; label: string }[]>([]);
  readonly modes: MbOption[] = MODES.map(([value, label]) => ({ value, label }));
  readonly approverOptions = computed<MbOption[]>(() => [
    ...this.roles().filter((r) => r.key !== 'custom').map((r) => ({ value: `ROLE:${r.key}`, label: r.label, group: 'الأدوار' })),
    ...(this.data()?.users ?? []).map((u) => ({ value: `USER:${u.id}`, label: u.name, sub: this.roleLabel(u.role), group: 'المستخدمون' })),
  ]);
  ngOnInit() { void this.load(); void this.loadLimits(); }
  async load() {
    try {
      const [d, r] = await Promise.all([firstValueFrom(this.http.get<Paths>('/api/v1/approvals/config/paths')), firstValueFrom(this.http.get<{ key: string; label: string }[]>('/api/roles'))]);
      this.roles.set(r); this.data.set(d);
    } catch (e) { this.error.set(errorMessage(e, 'تعذر تحميل مسارات الاعتماد')); }
  }
  /** الحدّين بيتقروا من مكانهم الأصلي (المصروفات)؛ اللي مالوش صلاحية عليها مابيشوفش الكارت */
  private async loadLimits() {
    try {
      const o = await firstValueFrom(this.http.get<{ approvalLimit: string; attachThreshold: string; canSetLimit: boolean }>('/api/v1/general-expenses/options'));
      this.limits.set({ approve: this.short(o.approvalLimit), attach: this.short(o.attachThreshold), canSet: o.canSetLimit });
    } catch { /* من غير صلاحية المصروفات */ }
  }
  /** 5000.000000 ← 5000 */
  private short(v: string) { return String(v ?? '0').replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, ''); }
  roleLabel(k: string) { return this.roles().find((r) => r.key === k)?.label ?? k; }
  flows(p: Path): (Flow | null)[] { return p.workflows.length ? p.workflows : [null]; }
  codes(p: Path) { return p.warnings.map((w) => w.code).join(' '); }
  gap(p: Path) { return p.warnings.some((w) => w.code === 'RANGE_GAP'); }
  private readonly amount = (v: string) => formatMoney(v);
  range(p: Path, w: Flow) {
    if (!p.byAmount || (w.amountFrom === null && w.amountTo === null)) return 'كل القيم';
    return w.amountTo === null ? `من ${this.amount(w.amountFrom!)}` : w.amountFrom === null ? `لحد ${this.amount(w.amountTo)}` : `من ${this.amount(w.amountFrom)} لحد ${this.amount(w.amountTo)}`;
  }
  levelText(l: Level) {
    const who = l.approvers.map((a) => (a.type === 'ROLE' ? this.roleLabel(a.ref) : a.name ?? 'مستخدم موقوف')).join('، ');
    return l.approvers.length === 1 && l.mode === 'ANY' ? who : `${l.mode === 'ALL' ? 'كل' : l.mode === 'ANY' ? 'أي واحد من' : `${l.requiredCount} من`}: ${who}`;
  }
  warnText(w: Warning) {
    if (w.code === 'NO_PATH') return 'مفيش مسار: الإرسال للاعتماد هيترفض';
    if (w.code === 'RANGE_GAP') return w.to ? `من غير مسار: من ${this.amount(w.from!)} لحد ${this.amount(w.to)}` : `من غير مسار: أكتر من ${this.amount(w.from!)}`;
    if (w.code === 'NO_ACTIVE_APPROVER') return 'مستوى مفيهوش معتمد شغّال كفاية';
    if (w.code === 'SOD_OFF') return 'فصل المهام ملغي';
    return 'معتمد واحد بس: لو غاب المستند يقف';
  }
  open(p: Path, w: Flow | null) {
    this.formError.set('');
    const gap = p.warnings.find((x) => x.code === 'RANGE_GAP');
    this.form.set(w
      ? { path: p, from: w.amountFrom ? this.short(w.amountFrom) : '', to: w.amountTo ? this.short(w.amountTo) : '', self: w.allowSelfApproval, same: w.allowSameApproverAcrossLevels, ref: w.sodExceptionRef ?? '', levels: w.levels.map((l) => ({ mode: l.mode, requiredCount: l.requiredCount, approvers: l.approvers.map((a) => `${a.type}:${a.ref}`) })) }
      : { path: p, from: gap?.from ? this.short(gap.from) : '', to: gap?.to ? this.short(gap.to) : '', self: false, same: false, ref: '', levels: [{ mode: 'ANY', requiredCount: null, approvers: [] }] });
  }
  async save() {
    const f = this.form(); if (!f) return;
    if (f.levels.some((l) => !l.approvers.length)) { this.formError.set('كل مستوى محتاج معتمد واحد على الأقل'); return; }
    if (f.levels.some((l) => l.mode === 'N_OF_M' && !(Number(l.requiredCount) >= 1))) { this.formError.set('اكتب العدد المطلوب في المستوى'); return; }
    const off = !f.path.sodMandatory && (f.self || f.same);
    if (off && f.ref.trim().length < 3) { this.formError.set('اكتب مرجع موافقة الإدارة على إلغاء فصل المهام'); return; }
    if (off && !(await this.ask.confirm({ title: 'إلغاء فصل المهام؟', text: `شخص واحد هيقدر يقدّم «${f.path.name}» ويعتمده من غير مراجعة حد تاني. التغيير بيتسجّل باسمك في سجل التدقيق.`, ok: 'أيوه، ألغي فصل المهام', danger: true }))) return;
    const amount = (v: string) => plain(v) || undefined;
    this.busy.set(true); this.formError.set('');
    try {
      await firstValueFrom(this.http.put(`/api/v1/approvals/config/paths/${f.path.code}`, {
        ...(f.path.byAmount ? { amountFrom: amount(f.from), amountTo: amount(f.to) } : {}),
        ...(f.path.sodMandatory ? {} : { allowSelfApproval: f.self, allowSameApproverAcrossLevels: f.same, ...(off ? { sodExceptionRef: f.ref.trim() } : {}) }),
        levels: f.levels.map((l) => ({ mode: l.mode, ...(l.mode === 'N_OF_M' ? { requiredCount: Number(l.requiredCount) } : {}), approvers: l.approvers.map((a) => ({ type: a.slice(0, 4), ref: a.slice(5) })) })),
      }));
      this.form.set(null); this.toast.show('تم حفظ مسار الاعتماد'); await this.load();
    } catch (e) { this.formError.set(errorMessage(e, 'تعذر حفظ المسار')); } finally { this.busy.set(false); }
  }
  private async limit(run: () => Promise<unknown>) {
    this.busy.set(true); this.error.set('');
    try { await run(); this.toast.show('تم حفظ الحد'); await this.loadLimits(); } catch (e) { this.error.set(errorMessage(e, 'تعذر الحفظ')); } finally { this.busy.set(false); }
  }
  saveLimit() { return this.limit(() => firstValueFrom(this.http.put('/api/v1/general-expenses/approval-limit', { limit: plain(this.limits()!.approve) || '0' }))); }
  saveAttach() { return this.limit(() => firstValueFrom(this.http.post('/api/v1/expenses/settings', { attachThreshold: plain(this.limits()!.attach) || '0' }))); }
}
