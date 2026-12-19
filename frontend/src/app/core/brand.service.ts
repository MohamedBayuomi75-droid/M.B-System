import { HttpClient } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

const KEY = 'mb.company';
const read = (): string => { try { return localStorage.getItem(KEY) ?? ''; } catch { return ''; } };

/**
 * اسم الشركة (من الإعدادات العامة) لعرضه جنب اسم النظام. بعد الدخول بيتقرا من السيرفر (GET /api/v1/brand لأي مستخدم)،
 * وبيتحفظ على الجهاز بس عشان صفحة الدخول تعرضه قبل ما حد يدخل (من غير ما نفتح بيانات الشركة لحد مسجّل خروج).
 */
@Injectable({ providedIn: 'root' })
export class BrandService {
  private readonly http = inject(HttpClient);
  readonly company = signal(read());
  /** بيتغيّر لما اللوجو يترفع/يتمسح عشان المتصفح يجيب الصورة الجديدة */
  private readonly stamp = signal(0);
  /** لوجو الشركة (الأصلي لو مفيش لوجو مرفوع) — متاح من غير تسجيل دخول */
  readonly logoUrl = computed(() => '/api/v1/brand/logo' + (this.stamp() ? '?v=' + this.stamp() : ''));

  constructor() { this.applyFavicon(); }

  /** بعد رفع/مسح لوجو: الصورة والأيقونة يتحدّثوا فورًا */
  logoChanged(): void { this.stamp.set(Date.now()); this.applyFavicon(); }

  private applyFavicon(): void {
    try {
      let l = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (!l) { l = document.createElement('link'); l.rel = 'icon'; document.head.appendChild(l); }
      l.type = 'image/png'; l.href = this.logoUrl();
    } catch { /* مفيش DOM */ }
  }

  async refresh(): Promise<void> {
    try {
      const r = await firstValueFrom(this.http.get<{ companyName?: string }>('/api/v1/brand'));
      const name = (r.companyName ?? '').trim();
      this.company.set(name);
      try { if (name) localStorage.setItem(KEY, name); else localStorage.removeItem(KEY); } catch { /* التخزين مقفول */ }
    } catch { /* السيرفر مش متاح: نسيب آخر اسم معروف */ }
  }
}
