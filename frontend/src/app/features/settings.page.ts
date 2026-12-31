import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { BrandService } from '../core/brand.service';
import { DmyPipe } from '../core/display.pipes';
import { checkLogoFile, logoToPngBase64 } from '../core/logo-image';
import { errorMessage } from '../core/session.service';
import { CfDef, CfInputComponent } from './custom-fields';
import { LegacyToast } from './legacy-toast';

interface Company { companyName: string; companyChairman: string; companyManager: string; companyEmail: string; companyPhone: string; companyTaxId: string; companyAddress: string; rev: number }
interface WorkRules { rev: number; today: string; minFrom: string | null; minReason: string; suggestedFrom: string; workDaysPerMonth: { current: number; base: number; history: { from: string; value: number }[] } }
interface Doc { code: string; label: string }
interface ReqDocs { rev: { byKind: number; empty: number }; kinds: Record<string, { docs: Doc[]; source: 'custom' | 'empty' | 'default' }> }

const KINDS: [string, string][] = [['employee', 'موظفين'], ['worker', 'عمال'], ['supervisor', 'مشرفين'], ['driver', 'سائقين'], ['equipment', 'المعدات والمركبات'], ['resigned', 'المستقيلين']];
/** تبويبات الإعدادات القديمة اللي مش هنا، ورايحة فين (13م.0) */
const ELSEWHERE: [string, string][] = [
  ['الأمان ووضع القراية بس', 'الصلاحيات بقت على السيرفر لكل مستخدم (شاشة المستخدمين). «عرض فقط» = دور'],
  ['النسخ الاحتياطي والتخزين والتحديث والشبكة', 'على السيرفر (النسخ اليومية المشفّرة H-4 والتقرير الأسبوعي). مالهاش لازمة على الويب'],
  ['سجل التدقيق', 'التقارير ← سجل التدقيق'],
  ['الاستيراد والتصدير والتعديلات المخصصة', 'الاستيراد: أزرار «📥 استيراد» في العملاء والمخازن والحضور والإجازات. التصدير: زرار Excel في الصفحات. التعديلات المخصصة: التبويب اللي فوق'],
  ['إعدادات الموردين والعملاء والمخازن', 'مع موديولاتها (13م.3 و13م.6)'],
  ['منطقة الخطر (مسح كل البيانات)', 'اتشالت. مفيش مسح كامل من الشاشة، والرجوع بيبقى من النسخ'],
];

/**
 * الإعدادات العامة (13م.1، DEC-0156) — بنفس شكل صفحة الإعدادات القديمة (pages-backup.js: settings-tabs/settings-panel/settings-card).
 * التبويبات: الشركة، وأوراق العمل. الكتابة في نفس مستندات الواجهة القديمة (settings وrequiredDocsByKind وrequiredDocsEmpty)،
 * فالحسابات (أيام العمل في المستحقات، و«ناقص: …» في الأشخاص) بتقرا نفس القيم. لمدير النظام بس (على السيرفر).
 */
@Component({
  selector: 'app-settings',
  imports: [FormsModule, CfInputComponent, DmyPipe],
  template: `
    <div class="page settings-page" id="settingsPage">
      <div class="page-header"><div>
        <h2 class="page-title" style="margin:0;">إعدادات M.B System</h2>
        <p class="page-sub" style="margin:4px 0 0;">بيانات الشركة وأوراق العمل المطلوبة</p>
      </div></div>
      <div class="tk-tabs" id="settingsTabs" role="tablist">
        <button type="button" class="set-tab" [class.active]="tab() === 'company'" data-panel="company" role="tab" (click)="tab.set('company')">الشركة</button>
        <button type="button" class="set-tab" [class.active]="tab() === 'reqdocs'" data-panel="reqdocs" role="tab" (click)="tab.set('reqdocs')">أوراق العمل</button>
        <button type="button" class="set-tab" [class.active]="tab() === 'custom'" data-panel="custom" role="tab" (click)="openCustom()">تعديلات مخصصة</button>
        <button type="button" class="set-tab" [class.active]="tab() === 'other'" data-panel="other" role="tab" (click)="tab.set('other')">باقي الإعدادات</button>
      </div>
      @if (error()) { <div class="err" role="alert" id="settingsError">{{ error() }}</div> }

      @if (tab() === 'company' && company(); as c) {
        <div class="settings-panel" data-panel="company">
          <div class="settings-card" id="logoCard">
            <div class="section-title" style="margin-top:0;">لوجو الشركة</div>
            <div style="display:flex;align-items:center;gap:16px;flex-wrap:wrap;">
              <img id="logoPreview" [src]="brand.logoUrl()" alt="لوجو الشركة" style="width:96px;height:96px;object-fit:contain;border:1px solid #ddd;border-radius:10px;background:#fff;" />
              <div>
                <div class="btn-row">
                  <button type="button" class="btn btn-primary" id="btnPickLogo" [disabled]="busy()" (click)="logoFile.click()">🖼 تغيير اللوجو</button>
                  <button type="button" class="btn btn-outline" id="btnResetLogo" [disabled]="busy()" (click)="resetLogo()">رجوع للوجو الأصلي</button>
                </div>
                <input #logoFile type="file" id="logoFile" accept="image/png,image/jpeg,image/webp" hidden (change)="pickLogo($event)" />
                <p class="page-sub" style="margin:8px 0 0;">PNG أو JPG أو WebP (حتى 5 ميجا). بيتصغّر لمربع 256 بكسل. بيظهر في الترويسة وصفحة الدخول وأيقونة المتصفح وأعلى التقارير المطبوعة. أيقونة سطح المكتب بتتحدّث بإعادة تشغيل «⬇ أيقونة سطح المكتب».</p>
              </div>
            </div>
          </div>
          <form class="settings-card" id="companyForm" (ngSubmit)="saveCompany()">
            <div class="section-title" style="margin-top:0;">بيانات الشركة</div>
            <div class="form-grid form-grid-2">
              <label>اسم الشركة<input class="input" id="setCompany" name="companyName" [(ngModel)]="c.companyName" /></label>
              <label>رئيس مجلس الإدارة<input class="input" id="setChairman" name="companyChairman" placeholder="رئيس مجلس إدارة الشركة" [(ngModel)]="c.companyChairman" /></label>
              <label>مدير الشركة<input class="input" id="setManager" name="companyManager" placeholder="يظهر في التوقيع على الكشوف" [(ngModel)]="c.companyManager" /></label>
              <label>إيميل الشركة<input class="input" id="setEmail" name="companyEmail" type="email" dir="ltr" placeholder="info@company.com" [(ngModel)]="c.companyEmail" /></label>
              <label>الهاتف<input class="input" id="setPhone" name="companyPhone" [(ngModel)]="c.companyPhone" /></label>
              <label>الرقم الضريبي<input class="input" id="setTaxId" name="companyTaxId" [(ngModel)]="c.companyTaxId" /></label>
              <label style="grid-column:1/-1;">العنوان<input class="input" id="setAddress" name="companyAddress" placeholder="عنوان الشركة بالكامل" [(ngModel)]="c.companyAddress" /></label>
            </div>
            <div class="btn-row" style="margin-top:14px;"><button class="btn btn-primary" type="submit" id="btnSaveSettings" [disabled]="busy()">💾 حفظ الإعدادات</button></div>
          </form>
          @if (rules(); as r) {
            <form class="settings-card" id="workDaysForm" (ngSubmit)="saveWorkDays()">
              <div class="section-title" style="margin-top:0;">أيام العمل الشهرية</div>
              <div class="alert alert-warning" id="workDaysWarn" role="note">⚠️ الرقم ده بيدخل في حساب خصم الغياب في المستحقات (الشهري ÷ أيام العمل). التغيير بيبدأ من تاريخ السريان، والشهور اللي قبله بتفضل بالرقم القديم.</div>
              <div class="form-grid" style="margin-top:12px;">
                <label>الساري دلوقتي<input class="input" id="workDaysNow" name="now" [value]="r.workDaysPerMonth.current + ' يوم'" readonly /></label>
                <label>القيمة الجديدة *<input class="input" id="setWorkDays" name="workDaysPerMonth" type="number" min="1" max="31" step="1" [(ngModel)]="workDays" /></label>
                <label>تاريخ السريان *<select class="input" id="setWorkDaysFrom" name="workDaysFrom" [(ngModel)]="workDaysFrom">@for (d of months(); track d) { <option [value]="d">{{ d | dmy }}</option> }</select></label>
              </div>
              @if (r.minFrom) { <p class="page-sub" id="workDaysMin" style="margin:10px 0 0;">أقدم تاريخ مسموح {{ r.minFrom | dmy }}: {{ r.minReason }}.</p> }
              @if (r.workDaysPerMonth.history.length) {
                <table class="data-table" id="workDaysHistory" style="margin-top:12px;"><thead><tr><th>من تاريخ</th><th>أيام العمل الشهرية</th></tr></thead>
                  <tbody><tr><td>من البداية</td><td>{{ r.workDaysPerMonth.base }}</td></tr>@for (h of r.workDaysPerMonth.history; track h.from) { <tr><td>{{ h.from | dmy }}</td><td>{{ h.value }}</td></tr> }</tbody></table>
              }
              <div class="btn-row" style="margin-top:14px;"><button class="btn btn-primary" type="submit" id="btnSaveWorkDays" [disabled]="busy()">حفظ أيام العمل</button></div>
            </form>
          }
        </div>
      }

      @if (tab() === 'reqdocs' && docs(); as d) {
        <div class="settings-panel" data-panel="reqdocs">
          <div class="settings-card">
            <div class="section-title" style="margin-top:0;">أوراق العمل المطلوبة</div>
            <p style="font-size:13px;color:var(--ink-soft);margin-bottom:12px;">حدّد الأوراق المطلوبة لكل نوع (وملف المستقيلين). البرنامج يكتب ملاحظات «ناقص: …» تلقائياً حسب القائمة المناسبة. لو حد تاني عدّل نفس القائمة وانت فاتحها، الحفظ بيقف ويطلب منك تحدّث الصفحة.</p>
            <div class="btn-row" style="margin-bottom:12px;flex-wrap:wrap;gap:6px;" id="reqDocsKindTabs">
              @for (k of kinds; track k[0]) { <button type="button" class="btn btn-sm req-kind-tab" [class.btn-primary]="kind() === k[0]" [class.btn-outline]="kind() !== k[0]" [attr.data-kind]="k[0]" (click)="pickKind(k[0])">{{ k[1] }}</button> }
            </div>
            <div id="reqDocsListBox" [attr.data-source]="d.kinds[kind()].source">
              @if (list().length) {
                <div style="display:flex;flex-direction:column;gap:6px;">
                  @for (x of list(); track $index; let i = $index) {
                    <div class="req-doc-row" style="display:flex;gap:8px;align-items:center;padding:8px 10px;background:var(--paper-2,#f6f5f1);border-radius:8px;border:1px solid var(--line);">
                      @if (editing() === i) {
                        <input class="input req-doc-edit" style="flex:1;" [ngModel]="x.label" (ngModelChange)="editLabel = $event" (keydown.enter)="commitEdit(i)" />
                        <button type="button" class="btn btn-primary btn-sm btn-req-save" (click)="commitEdit(i)">حفظ</button>
                      } @else {
                        <span style="flex:1;font-weight:600;" class="req-doc-label">{{ x.label }}</span>
                        <button type="button" class="btn btn-outline btn-sm btn-req-edit" style="padding:0 8px;" (click)="startEdit(i, x)">تعديل</button>
                        <button type="button" class="btn btn-outline btn-sm btn-req-del" style="padding:0 8px;color:#b91c1c;" (click)="remove(i)">حذف</button>
                      }
                    </div>
                  }
                </div>
              } @else { <p style="color:var(--ink-soft);" id="reqDocsEmpty">لا أوراق — أضف ورقة أو استعد الافتراضي</p> }
            </div>
            <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap;">
              <input class="input" id="reqDocNewName" placeholder="اسم ورقة جديدة..." style="flex:1;min-width:180px;" [(ngModel)]="newName" (keydown.enter)="add()" />
              <button type="button" class="btn btn-primary btn-sm" id="btnReqDocAdd" (click)="add()">+ إضافة</button>
              <button type="button" class="btn btn-outline btn-sm" id="btnReqDocReset" (click)="resetKind()">استعادة الافتراضي</button>
            </div>
          </div>
        </div>
      }

      @if (tab() === 'custom') {
        <div class="settings-panel" data-panel="custom" id="cfPanel">
          <div class="settings-card">
            <div class="section-title" style="margin-top:0;">خانات مخصصة للنماذج</div>
            <p class="page-sub" style="margin:0 0 10px;">أضف خانات إضافية لنموذج العميل أو المورد (نص / رقم / تاريخ / قايمة، ومطلوبة أو لا). الخانة ماتتمسحش، وتتعطّل بس. الاسم والنوع ثابتين بعد الحفظ حتى ما تضيعش القيم القديمة. الخانات للعرض والبحث والتقارير بس، ومابتدخلش في أي حساب مالي.</p>
            <div class="btn-row" style="gap:6px;margin-bottom:10px;">
              @for (e of cfEntities(); track e.id) { <button type="button" class="btn btn-sm cf-ent" [class.btn-primary]="cfEnt() === e.id" [class.btn-outline]="cfEnt() !== e.id" [attr.data-ent]="e.id" (click)="cfEnt.set(e.id)">{{ e.label }}</button> }
            </div>
            <table class="data-table" id="cfTable">
              <thead><tr><th>اسم الخانة</th><th>النوع</th><th>مطلوبة</th><th>الاختيارات (للقايمة، بفاصلة)</th><th>فعّالة</th></tr></thead>
              <tbody>
                @for (f of cfFields(); track $index; let i = $index) {
                  <tr class="cf-row">
                    <td>@if (f.id) { {{ f.label }} } @else { <input class="input cf-label" [(ngModel)]="f.label" placeholder="اسم الخانة" /> }</td>
                    <td>@if (f.id) { {{ typeLabel(f.type) }} } @else { <select class="input cf-type" [(ngModel)]="f.type">@for (t of cfTypes; track t[0]) { <option [value]="t[0]">{{ t[1] }}</option> }</select> }</td>
                    <td><input type="checkbox" class="cf-req" [(ngModel)]="f.required" [disabled]="!f.active" /></td>
                    <td>@if (f.type === 'list') { <input class="input cf-opts" [ngModel]="f.options.join('، ')" (ngModelChange)="f.options = splitOpts($event)" placeholder="أ، ب، ج" /> } @else { — }</td>
                    <td><input type="checkbox" class="cf-active" [(ngModel)]="f.active" /></td>
                  </tr>
                } @empty { <tr><td colspan="5" style="color:var(--ink-soft);">لا خانات معرّفة لهذا النوع بعد</td></tr> }
              </tbody>
            </table>
            <div class="btn-row" style="margin-top:10px;gap:6px;">
              <button type="button" class="btn btn-outline btn-sm" id="cfAdd" (click)="cfAdd()">+ خانة جديدة</button>
              <button type="button" class="btn btn-primary btn-sm" id="cfSave" [disabled]="busy()" (click)="cfSave()">حفظ</button>
            </div>
          </div>
          <div class="settings-card" id="cfPreview">
            <div class="section-title" style="margin-top:0;">معاينة حيّة (بالشكل اللي هتظهر بيه في النموذج)</div>
            <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px;">
              @for (f of cfPreview(); track $index) {
                <label class="cf-prev">{{ f.label }}@if (f.required) { <b style="color:#b91c1c;"> *</b> }<app-cf-input [x]="{ label: f.label, value: '' }" [defs]="[f]" /></label>
              } @empty { <span style="color:var(--ink-soft);font-size:13px;">اكتب اسم خانة عشان تظهر هنا</span> }
            </div>
          </div>
        </div>
      }

      @if (tab() === 'other') {
        <div class="settings-panel" data-panel="other">
          <div class="settings-card">
            <div class="section-title" style="margin-top:0;">باقي تبويبات الإعدادات القديمة</div>
            <table class="data-table" id="settingsElsewhere">
              <thead><tr><th>التبويب</th><th>مكانه دلوقتي</th></tr></thead>
              <tbody>@for (r of elsewhere; track r[0]) { <tr><td>{{ r[0] }}</td><td>{{ r[1] }}</td></tr> }</tbody>
            </table>
          </div>
        </div>
      }
    </div>`,
})
export class SettingsPage implements OnInit {
  private readonly http = inject(HttpClient);
  protected readonly brand = inject(BrandService);
  private readonly toast = new LegacyToast();
  readonly kinds = KINDS; readonly elsewhere = ELSEWHERE;
  readonly tab = signal<'company' | 'reqdocs' | 'custom' | 'other'>('company');
  readonly cfTypes: [string, string][] = [['text', 'نص'], ['number', 'رقم'], ['date', 'تاريخ'], ['list', 'قايمة']];
  readonly cfEntities = signal<{ id: string; label: string; fields: CfDef[] }[]>([]);
  readonly cfEnt = signal('customers'); private cfRev = 0;
  cfFields(): CfDef[] { return this.cfEntities().find((e) => e.id === this.cfEnt())?.fields ?? []; }
  cfPreview(): CfDef[] { return this.cfFields().filter((f) => f.active && f.label.trim()).map((f) => ({ ...f, label: f.label.trim() })); }
  typeLabel(t: string) { return this.cfTypes.find((x) => x[0] === t)?.[1] ?? t; }
  splitOpts(v: string) { return v.split(/[,،]/).map((x) => x.trim()).filter(Boolean); }
  cfAdd() { this.cfFields().push({ label: '', type: 'text', required: false, options: [], active: true }); this.cfEntities.update((x) => [...x]); }
  async openCustom() {
    this.tab.set('custom'); this.error.set('');
    try { const d = await firstValueFrom(this.http.get<{ rev: number; entities: { id: string; label: string; fields: CfDef[] }[] }>('/api/v1/settings/custom-fields')); this.cfRev = d.rev; this.cfEntities.set(d.entities); }
    catch (e) { this.error.set(errorMessage(e, 'تعذر تحميل التعديلات المخصصة')); }
  }
  async cfSave() {
    const fields = this.cfFields().filter((f) => f.id || f.label.trim());
    this.busy.set(true); this.error.set('');
    try {
      const d = await firstValueFrom(this.http.put<{ rev: number; entities: { id: string; label: string; fields: CfDef[] }[] }>(`/api/v1/settings/custom-fields/${this.cfEnt()}`, { rev: this.cfRev, fields }));
      this.cfRev = d.rev; this.cfEntities.set(d.entities); this.toast.show('تم حفظ التعديلات المخصصة');
    } catch (e) { this.error.set(errorMessage(e, 'تعذر الحفظ')); } finally { this.busy.set(false); }
  }
  readonly rules = signal<WorkRules | null>(null); workDays: number | null = null; workDaysFrom = '';
  /** أول كل شهر من أقدم تاريخ مسموح (أو سنة فاتت) لحد سنة قدام */
  readonly months = computed(() => {
    const r = this.rules(); if (!r) return [];
    const [y, m] = r.today.split('-').map(Number), out: string[] = [];
    for (let i = -12; i <= 12; i++) { const n = y * 12 + m - 1 + i, d = `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}-01`; if (!r.minFrom || d >= r.minFrom) out.push(d); }
    if (!out.includes(r.suggestedFrom)) out.push(r.suggestedFrom);
    return out.sort();
  });
  private setRules(r: WorkRules) { this.rules.set(r); this.workDays = r.workDaysPerMonth.current; this.workDaysFrom = r.suggestedFrom; }
  readonly company = signal<Company | null>(null); readonly docs = signal<ReqDocs | null>(null);
  readonly kind = signal('employee'); readonly editing = signal(-1);
  readonly busy = signal(false); readonly error = signal('');
  newName = ''; editLabel = '';

  ngOnInit() { void this.load(); }
  list(): Doc[] { return this.docs()?.kinds[this.kind()]?.docs ?? []; }
  async load() {
    try {
      const [w, c, d] = await Promise.all([firstValueFrom(this.http.get<WorkRules>('/api/v1/settings/work-rules')), firstValueFrom(this.http.get<Company>('/api/v1/settings/company')), firstValueFrom(this.http.get<ReqDocs>('/api/v1/settings/required-docs'))]);
      this.setRules(w); this.company.set(c); this.docs.set(d); this.error.set('');
    } catch (e) { this.error.set(errorMessage(e, 'تعذر تحميل الإعدادات')); }
  }
  async saveCompany() {
    const c = this.company(); if (!c) return;
    this.busy.set(true); this.error.set('');
    try {
      this.company.set(await firstValueFrom(this.http.put<Company>('/api/v1/settings/company', this.companyBody(c))));
      this.setRules(await firstValueFrom(this.http.get<WorkRules>('/api/v1/settings/work-rules'))); // نفس المستند: النسخة اتغيّرت
      this.toast.show('تم حفظ الإعدادات');
      void this.brand.refresh();
    } catch (e) { this.error.set(errorMessage(e, 'تعذر الحفظ')); } finally { this.busy.set(false); }
  }
  /** أيام العمل بتترجع مع البيانات للعرض بس — مابتتبعتش من هنا */
  private companyBody(c: Company): Company { const { workDaysPerMonth: _omit, ...rest } = c as Company & { workDaysPerMonth?: number }; return rest; }
  async saveWorkDays() {
    const r = this.rules(); if (!r) return;
    const days = Number(this.workDays);
    if (!Number.isInteger(days) || days < 1 || days > 31) { this.error.set('أيام العمل الشهرية رقم صحيح من 1 لـ 31'); return; }
    if (!this.workDaysFrom) { this.error.set('اختار تاريخ السريان'); return; }
    this.busy.set(true); this.error.set('');
    try {
      this.setRules(await firstValueFrom(this.http.put<WorkRules>('/api/v1/settings/work-rules', { rev: r.rev, from: this.workDaysFrom, workDaysPerMonth: days })));
      this.company.set(await firstValueFrom(this.http.get<Company>('/api/v1/settings/company')));
      this.toast.show('تم حفظ أيام العمل من تاريخ السريان');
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

  pickKind(k: string) { this.kind.set(k); this.editing.set(-1); }
  private async saveList(next: Doc[], msg: string) {
    this.error.set('');
    try { this.docs.set(await firstValueFrom(this.http.put<ReqDocs>(`/api/v1/settings/required-docs/${this.kind()}`, { docs: next, rev: this.docs()!.rev }))); this.editing.set(-1); this.toast.show(msg); return true; }
    catch (e) { this.error.set(errorMessage(e, 'تعذر الحفظ')); return false; }
  }
  async add() {
    const name = this.newName.trim();
    if (!name) { this.toast.show('اكتب اسم الورقة'); return; }
    if (this.list().some((d) => d.label === name)) { this.toast.show('موجودة مسبقاً'); return; }
    if (await this.saveList([...this.list(), { code: '', label: name }], 'تمت الإضافة')) this.newName = '';
  }
  remove(i: number) { return this.saveList(this.list().filter((_, j) => j !== i), 'تم الحذف'); }
  startEdit(i: number, x: Doc) { this.editLabel = x.label; this.editing.set(i); }
  commitEdit(i: number) {
    const name = this.editLabel.trim(); if (!name) return;
    return this.saveList(this.list().map((d, j) => (j === i ? { ...d, label: name } : d)), 'تم التعديل');
  }
  async resetKind() {
    if (!confirm('استعادة القائمة الافتراضية لهذا النوع؟')) return;
    this.error.set('');
    try { this.docs.set(await firstValueFrom(this.http.post<ReqDocs>(`/api/v1/settings/required-docs/${this.kind()}/reset`, { rev: this.docs()!.rev }))); this.toast.show('تمت الاستعادة'); }
    catch (e) { this.error.set(errorMessage(e, 'تعذر الاستعادة')); }
  }
}
