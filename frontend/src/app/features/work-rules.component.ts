import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { DmyPipe } from '../core/display.pipes';
import { plain } from '../core/legacy-format';
import { errorMessage } from '../core/session.service';
import { LegacyToast } from './legacy-toast';

interface Dated<T> { current: T; base: T; history: { from: string; value: T }[] }
type SalaryMode = 'fixed' | 'deductAbsence';
interface WorkRules {
  rev: number; today: string; minFrom: string | null; minReason: string; suggestedFrom: string;
  workDaysPerMonth: Dated<number>; employeeSalaryMode: Dated<SalaryMode>; equipmentIdlePercent: Dated<number>;
  defaultLeaveDays: number; leaveExcludeFridays: boolean; retirementAge: number; defaultFuelPrice: string;
}
const MODE: Record<SalaryMode, string> = { fixed: 'ثابت، من غير خصم غياب', deductAbsence: 'بيتخصم منه أيام الغياب' };

/** «قواعد العمل»: اللي بيغيّر فلوس بتاريخ سريان، والباقي بيسري فورًا. القيم من السيرفر، والحسابات بتقراها منه */
@Component({
  selector: 'app-work-rules',
  imports: [FormsModule, DmyPipe],
  template: `
    @if (error()) { <div class="err" role="alert" id="settingsError">{{ error() }}</div> }
    @if (rules(); as r) {
      <div class="settings-panel" data-panel="rules">
        <form class="settings-card" id="workDaysForm" (ngSubmit)="saveDated()">
          <div class="section-title" style="margin-top:0;">قواعد الحساب (بتاريخ سريان)</div>
          <div class="alert alert-warning" id="workDaysWarn" role="note">القواعد دي بتدخل في المستحقات والتكاليف. التغيير بيبدأ من تاريخ السريان، والشهور اللي قبله بتفضل بالقاعدة القديمة.</div>
          <div class="set-grid" style="margin-top:12px;">
            <label>أيام العمل الشهرية *<input class="input" id="setWorkDays" name="workDaysPerMonth" type="number" min="1" max="31" step="1" [(ngModel)]="f.workDays" /><small id="workDaysNow">الساري دلوقتي: {{ r.workDaysPerMonth.current }} يوم</small></label>
            <label>المرتب الشهري للموظف *<select class="input" id="setSalaryMode" name="employeeSalaryMode" [(ngModel)]="f.mode"><option value="fixed">{{ mode.fixed }}</option><option value="deductAbsence">{{ mode.deductAbsence }}</option></select><small>الساري دلوقتي: {{ mode[r.employeeSalaryMode.current] }}</small></label>
            <label>تكلفة يوم توقف المعدة (% من يوميتها) *<input class="input" id="setIdle" name="equipmentIdlePercent" type="number" min="0" max="100" step="1" [(ngModel)]="f.idle" /><small>الساري دلوقتي: {{ r.equipmentIdlePercent.current }}%</small></label>
            <label>تاريخ السريان *<select class="input" id="setWorkDaysFrom" name="workDaysFrom" [(ngModel)]="f.from">@for (d of months(); track d) { <option [value]="d">{{ d | dmy }}</option> }</select>@if (r.minFrom) { <small id="workDaysMin">أقدم تاريخ مسموح {{ r.minFrom | dmy }}: {{ r.minReason }}.</small> }</label>
          </div>
          <div class="btn-row" style="margin-top:14px;"><button class="btn btn-primary" type="submit" id="btnSaveWorkDays" [disabled]="busy()">حفظ من تاريخ السريان</button></div>
          @if (history().length) {
            <div class="table-wrap" style="margin-top:14px;"><table class="data-table" id="workDaysHistory"><thead><tr><th>القاعدة</th><th>من تاريخ</th><th>القيمة</th></tr></thead>
              <tbody>@for (h of history(); track $index) { <tr><td>{{ h.name }}</td><td>{{ h.from ? (h.from | dmy) : 'من البداية' }}</td><td>{{ h.value }}</td></tr> }</tbody></table></div>
          }
        </form>
        <form class="settings-card" id="instantRulesForm" (ngSubmit)="saveInstant()">
          <div class="section-title" style="margin-top:0;">الإجازات والمعاش والوقود (بتسري فورًا)</div>
          <div class="set-grid">
            <label>رصيد الإجازات السنوي (يوم) *<input class="input" id="setLeaveDays" name="defaultLeaveDays" type="number" min="1" max="365" step="1" [(ngModel)]="f.leave" /><small>للي مالوش رصيد خاص في ملفه</small></label>
            <label>سن المعاش *<input class="input" id="setRetire" name="retirementAge" type="number" min="40" max="80" step="1" [(ngModel)]="f.retire" /><small>بيظهر بيه تنبيه قرب المعاش</small></label>
            <label>سعر لتر الوقود الافتراضي (ج.م)<input class="input" id="setFuel" name="defaultFuelPrice" inputmode="decimal" dir="ltr" [(ngModel)]="f.fuel" /><small>في يومية المعدة الجديدة. فاضي = من غير سعر</small></label>
            <label class="set-check set-wide"><input type="checkbox" id="setNoFridays" name="leaveExcludeFridays" [(ngModel)]="f.noFridays" /> أيام الجمعة مابتتحسبش من الإجازة</label>
          </div>
          <div class="btn-row" style="margin-top:14px;"><button class="btn btn-primary" type="submit" id="btnSaveInstant" [disabled]="busy()">حفظ</button></div>
        </form>
      </div>
    }`,
})
export class WorkRulesComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly toast = new LegacyToast();
  readonly mode = MODE;
  readonly rules = signal<WorkRules | null>(null); readonly busy = signal(false); readonly error = signal('');
  f = { workDays: null as number | null, mode: 'fixed' as SalaryMode, idle: null as number | null, from: '', leave: null as number | null, retire: null as number | null, fuel: '', noFridays: false };
  /** أول كل شهر من أقدم تاريخ مسموح (أو سنة فاتت) لحد سنة قدام */
  readonly months = computed(() => {
    const r = this.rules(); if (!r) return [];
    const [y, m] = r.today.split('-').map(Number), out: string[] = [];
    for (let i = -12; i <= 12; i++) { const n = y * 12 + m - 1 + i, d = `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}-01`; if (!r.minFrom || d >= r.minFrom) out.push(d); }
    if (!out.includes(r.suggestedFrom)) out.push(r.suggestedFrom);
    return out.sort();
  });
  readonly history = computed(() => {
    const r = this.rules(); if (!r) return [];
    const rows = <T>(name: string, d: Dated<T>, show: (v: T) => string) => (d.history.length ? [{ name, from: '', value: show(d.base) }, ...d.history.map((h) => ({ name, from: h.from, value: show(h.value) }))] : []);
    return [...rows('أيام العمل الشهرية', r.workDaysPerMonth, (v) => `${v} يوم`), ...rows('المرتب الشهري للموظف', r.employeeSalaryMode, (v) => MODE[v]), ...rows('تكلفة يوم توقف المعدة', r.equipmentIdlePercent, (v) => `${v}%`)];
  });
  async ngOnInit() { try { this.set(await firstValueFrom(this.http.get<WorkRules>('/api/v1/settings/work-rules'))); } catch (e) { this.error.set(errorMessage(e, 'تعذر تحميل قواعد العمل')); } }
  private set(r: WorkRules) {
    this.rules.set(r);
    this.f = { workDays: r.workDaysPerMonth.current, mode: r.employeeSalaryMode.current, idle: r.equipmentIdlePercent.current, from: r.suggestedFrom, leave: r.defaultLeaveDays, retire: r.retirementAge, fuel: r.defaultFuelPrice, noFridays: r.leaveExcludeFridays };
  }
  private async put(body: object, ok: string) {
    this.busy.set(true); this.error.set('');
    try { this.set(await firstValueFrom(this.http.put<WorkRules>('/api/v1/settings/work-rules', { rev: this.rules()!.rev, ...body }))); this.toast.show(ok); }
    catch (e) { this.error.set(errorMessage(e, 'تعذر الحفظ')); } finally { this.busy.set(false); }
  }
  private bad(v: number | null, min: number, max: number, name: string): boolean {
    if (v !== null && Number.isInteger(v) && v >= min && v <= max) return false;
    this.error.set(`${name} رقم صحيح من ${min} لـ ${max}`); return true;
  }
  saveDated() {
    const { workDays, mode, idle, from } = this.f;
    if (this.bad(workDays, 1, 31, 'أيام العمل الشهرية') || this.bad(idle, 0, 100, 'نسبة التوقف')) return;
    if (!from) { this.error.set('اختار تاريخ السريان'); return; }
    return this.put({ from, workDaysPerMonth: workDays, employeeSalaryMode: mode, equipmentIdlePercent: idle }, 'تم الحفظ من تاريخ السريان');
  }
  saveInstant() {
    const { leave, retire, fuel, noFridays } = this.f;
    if (this.bad(leave, 1, 365, 'رصيد الإجازات') || this.bad(retire, 40, 80, 'سن المعاش')) return;
    return this.put({ defaultLeaveDays: leave, retirementAge: retire, leaveExcludeFridays: noFridays, defaultFuelPrice: plain(fuel) }, 'تم حفظ القواعد');
  }
}
