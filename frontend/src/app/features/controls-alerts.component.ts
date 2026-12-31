import { HttpClient } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AlertPeriodsService } from '../core/alert-periods.service';
import { errorMessage } from '../core/session.service';
import { LegacyToast } from './legacy-toast';

interface Answer { thresholds: Record<string, number>; limits: Record<string, { min: number; max: number; label: string }>; defaults: Record<string, number> }
const GROUPS: { title: string; keys: string[] }[] = [
  { title: 'مدد الانتهاء والاستحقاق', keys: ['archiveSoonDays', 'archiveLaterDays', 'docSoonDays', 'guaranteeSoonDays', 'chequeSoonDays', 'invoiceDueDays'] },
  { title: 'حدود المتابعة', keys: ['budgetWarnPct', 'supplierAgeDays', 'approvalDays'] },
];

/** «التنبيهات»: كل المدد والحدود في مكان واحد. مركز التنبيهات والأرشيف والضمانات والشيكات والفواتير بيقروا منها */
@Component({
  selector: 'app-controls-alerts',
  imports: [FormsModule, RouterLink],
  template: `
    @if (error()) { <div class="err" role="alert" id="ctlError">{{ error() }}</div> }
    @if (d(); as d) {
      <form id="alertsForm" (ngSubmit)="save()">
        @for (g of groups; track g.title) {
          <div class="settings-card">
            <div class="section-title" style="margin-top:0;">{{ g.title }}</div>
            <div class="set-grid">
              @for (k of g.keys; track k) {
                <label>{{ d.limits[k].label }} *<input class="input" type="number" step="1" [id]="'th_' + k" [name]="k" [min]="d.limits[k].min" [max]="d.limits[k].max" [(ngModel)]="edit[k]" /><small>الأساسي {{ d.defaults[k] }}</small></label>
              }
            </div>
          </div>
        }
        <div class="btn-row" style="margin-top:14px;"><button type="submit" class="btn btn-primary" id="thSave" [disabled]="busy()">حفظ التنبيهات</button><a class="btn btn-outline" routerLink="/alerts">فتح مركز التنبيهات</a></div>
      </form>
    }`,
})
export class ControlsAlertsComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly periods = inject(AlertPeriodsService);
  private readonly toast = new LegacyToast();
  readonly groups = GROUPS; readonly d = signal<Answer | null>(null); readonly busy = signal(false); readonly error = signal('');
  edit: Record<string, number | null> = {};
  ngOnInit() { void this.load(); }
  async load() {
    try { const d = await firstValueFrom(this.http.get<Answer>('/api/v1/alerts/thresholds')); this.edit = { ...d.thresholds }; this.d.set(d); }
    catch (e) { this.error.set(errorMessage(e, 'تعذر تحميل التنبيهات')); }
  }
  async save() {
    const d = this.d()!;
    for (const k of GROUPS.flatMap((g) => g.keys)) {
      const v = this.edit[k], l = d.limits[k];
      if (v === null || !Number.isInteger(v) || v < l.min || v > l.max) { this.error.set(`${l.label}: رقم صحيح من ${l.min} لـ ${l.max}`); return; }
    }
    if (this.edit['archiveLaterDays']! < this.edit['archiveSoonDays']!) { this.error.set('التنبيه المبكر للأرشيف لازم يساوي مدة القريب أو يزيد عنها'); return; }
    this.busy.set(true); this.error.set('');
    try { await firstValueFrom(this.http.put('/api/v1/alerts/thresholds', this.edit)); await this.load(); void this.periods.load(); this.toast.show('تم حفظ التنبيهات، واتحسبت من جديد'); }
    catch (e) { this.error.set(errorMessage(e, 'تعذر الحفظ')); } finally { this.busy.set(false); }
  }
}
