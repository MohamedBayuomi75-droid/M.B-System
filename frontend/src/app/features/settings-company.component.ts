import { HttpClient } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { BrandService } from '../core/brand.service';
import { dmy2 } from '../core/display.pipes';
import { checkLogoFile, logoToPngBase64 } from '../core/logo-image';
import { errorMessage } from '../core/session.service';
import { expiryText } from './archive.shared';
import { LegacyToast } from './legacy-toast';

interface Company {
  companyName: string; companyNameEn: string; companyCommercialRegister: string; companyChairman: string; companyManager: string; companyEmail: string;
  companyPhone: string; companyTaxId: string; companyAddress: string; companyPrintFooter: string; rev: number;
}
interface Paper { folder: 'register' | 'tax-card'; docNo: string | null; title: string | null; expiryDate: string | null; daysLeft: number | null; status: 'missing' | 'no-date' | 'valid' | 'expired' | 'soon' | 'later' }
const PAPER_NAME = { register: 'ملف السجل التجاري', 'tax-card': 'ملف البطاقة الضريبية' };

/** «الهوية والطباعة»: اللوجو وبيانات الشركة اللي بتطلع في ترويسة وتذييل كل ورقة مطبوعة */
@Component({
  selector: 'app-settings-company',
  imports: [FormsModule, RouterLink],
  template: `
    @if (error()) { <div class="err" role="alert" id="settingsError">{{ error() }}</div> }
    <div class="settings-panel" data-panel="company">
      <div class="settings-card" id="logoCard">
        <div class="section-title" style="margin-top:0;">لوجو الشركة</div>
        <div class="set-logo">
          <img id="logoPreview" [src]="brand.logoUrl()" alt="لوجو الشركة" />
          <div>
            <div class="btn-row">
              <button type="button" class="btn btn-primary" id="btnPickLogo" [disabled]="busy()" (click)="logoFile.click()">تغيير اللوجو</button>
              <button type="button" class="btn btn-outline" id="btnResetLogo" [disabled]="busy()" (click)="resetLogo()">رجوع للوجو الأصلي</button>
            </div>
            <input #logoFile type="file" id="logoFile" accept="image/png,image/jpeg,image/webp" hidden (change)="pickLogo($event)" />
            <p class="page-sub" style="margin:8px 0 0;">PNG أو JPG أو WebP (حتى 5 ميجا)، وبيتصغّر لمربع 256 بكسل. بيظهر في الترويسة وصفحة الدخول وأيقونة المتصفح وأعلى التقارير المطبوعة. أيقونة سطح المكتب بتتحدّث بإعادة تنزيلها.</p>
          </div>
        </div>
      </div>
      @if (company(); as c) {
        <form class="settings-card" id="companyForm" (ngSubmit)="save()">
          <div class="section-title" style="margin-top:0;">بيانات الشركة</div>
          <p class="page-sub" style="margin:0 0 12px;">البيانات دي بتطلع في كل ورقة مطبوعة. الخانة الفاضية مابتظهرش ومابتسيبش مكان.</p>
          <div class="set-grid">
            <label>اسم الشركة<input class="input" id="setCompany" name="companyName" [(ngModel)]="c.companyName" /></label>
            <label>الاسم الإنجليزي<input class="input" id="setCompanyEn" name="companyNameEn" dir="ltr" [(ngModel)]="c.companyNameEn" /></label>
            <label>الهاتف<input class="input" id="setPhone" name="companyPhone" dir="ltr" [(ngModel)]="c.companyPhone" /></label>
            <div class="set-f"><label>السجل التجاري<input class="input" id="setRegister" name="companyCommercialRegister" dir="ltr" [(ngModel)]="c.companyCommercialRegister" /></label>
              @if (paper('register'); as p) { <a class="set-paper" [attr.data-paper]="p.folder" [attr.data-status]="p.status" [routerLink]="['/archive/folder', 'company:' + p.folder]">{{ paperText(p) }}</a> }</div>
            <div class="set-f"><label>الرقم الضريبي<input class="input" id="setTaxId" name="companyTaxId" dir="ltr" [(ngModel)]="c.companyTaxId" /></label>
              @if (paper('tax-card'); as p) { <a class="set-paper" [attr.data-paper]="p.folder" [attr.data-status]="p.status" [routerLink]="['/archive/folder', 'company:' + p.folder]">{{ paperText(p) }}</a> }</div>
            <label>إيميل الشركة<input class="input" id="setEmail" name="companyEmail" type="email" dir="ltr" placeholder="info@company.com" [(ngModel)]="c.companyEmail" /></label>
            <label>رئيس مجلس الإدارة<input class="input" id="setChairman" name="companyChairman" [(ngModel)]="c.companyChairman" /></label>
            <label>مدير الشركة<input class="input" id="setManager" name="companyManager" [(ngModel)]="c.companyManager" /></label>
            <label>العنوان<input class="input" id="setAddress" name="companyAddress" [(ngModel)]="c.companyAddress" /></label>
            <label class="set-wide">تذييل الطباعة<textarea class="input" id="setFooter" name="companyPrintFooter" rows="3" maxlength="500" placeholder="سطر أو أكتر بيظهر آخر كل ورقة مطبوعة" [(ngModel)]="c.companyPrintFooter"></textarea></label>
          </div>
          <div class="btn-row" style="margin-top:14px;"><button class="btn btn-primary" type="submit" id="btnSaveSettings" [disabled]="busy()">حفظ بيانات الشركة</button></div>
        </form>
      }
    </div>`,
})
export class SettingsCompanyComponent implements OnInit {
  private readonly http = inject(HttpClient);
  protected readonly brand = inject(BrandService);
  private readonly toast = new LegacyToast();
  readonly company = signal<Company | null>(null); readonly papers = signal<Paper[]>([]);
  readonly busy = signal(false); readonly error = signal('');
  async ngOnInit() {
    try { this.company.set(await firstValueFrom(this.http.get<Company>('/api/v1/settings/company'))); } catch (e) { this.error.set(errorMessage(e, 'تعذر تحميل الإعدادات')); }
    try { this.papers.set((await firstValueFrom(this.http.get<{ papers: Paper[] }>('/api/v1/settings/company-papers'))).papers); } catch { /* حالة الملفات إضافة للعرض */ }
  }
  paper(folder: Paper['folder']) { return this.papers().find((p) => p.folder === folder); }
  paperText(p: Paper): string {
    const name = PAPER_NAME[p.folder];
    if (p.status === 'missing') return `${name}: مش مرفوع في أرشيف الشركة`;
    if (p.status === 'no-date') return `${name}: مرفوع من غير تاريخ انتهاء`;
    return `${name}: ${p.status === 'expired' ? 'منتهي' : 'ساري'} لحد ${dmy2(p.expiryDate)} (${expiryText(p.daysLeft!)})`;
  }
  async save() {
    const c = this.company(); if (!c) return;
    this.busy.set(true); this.error.set('');
    try {
      // أيام العمل بترجع مع البيانات للعرض بس، ومابتتبعتش من هنا
      const { workDaysPerMonth: _omit, ...body } = c as Company & { workDaysPerMonth?: number };
      this.company.set(await firstValueFrom(this.http.put<Company>('/api/v1/settings/company', body)));
      this.toast.show('تم حفظ بيانات الشركة'); void this.brand.refresh();
    } catch (e) { this.error.set(errorMessage(e, 'تعذر الحفظ')); } finally { this.busy.set(false); }
  }
  async pickLogo(ev: Event) {
    const input = ev.target as HTMLInputElement; const f = input.files?.[0]; input.value = '';
    if (!f) return;
    const bad = checkLogoFile(f); if (bad) { this.error.set(bad); return; }
    this.busy.set(true); this.error.set('');
    try {
      const png = await logoToPngBase64(f);
      await firstValueFrom(this.http.put('/api/v1/settings/logo', { png }));
      this.brand.logoChanged(); this.toast.show('تم تغيير اللوجو');
    } catch (e) { this.error.set(errorMessage(e, 'تعذر رفع اللوجو')); } finally { this.busy.set(false); }
  }
  async resetLogo() {
    this.busy.set(true); this.error.set('');
    try { await firstValueFrom(this.http.delete('/api/v1/settings/logo')); this.brand.logoChanged(); this.toast.show('رجع اللوجو الأصلي'); }
    catch (e) { this.error.set(errorMessage(e, 'تعذر الرجوع للوجو الأصلي')); } finally { this.busy.set(false); }
  }
}
