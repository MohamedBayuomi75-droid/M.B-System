import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export interface AlertPeriods { docSoonDays: number; archiveSoonDays: number; archiveLaterDays: number; guaranteeSoonDays: number; chequeSoonDays: number; invoiceDueDays: number }

/** مدد قرب الانتهاء من السيرفر (الضوابط والنظام ← التنبيهات). مصدر واحد للشاشات؛ null = لسه ماوصلتش */
@Injectable({ providedIn: 'root' })
export class AlertPeriodsService {
  private readonly http = inject(HttpClient);
  readonly value = signal<AlertPeriods | null>(null);
  async load(): Promise<void> {
    try { this.value.set(await firstValueFrom(this.http.get<AlertPeriods>('/api/v1/alerts/periods'))); } catch { /* من غير المدد: التاريخ بيظهر من غير تصنيف */ }
  }
}
