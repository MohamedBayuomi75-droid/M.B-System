import { HttpClient } from '@angular/common/http';
import { Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { errorMessage } from '../core/session.service';
import { LegacyToast } from './legacy-toast';

interface Company { companyName: string; companyChairman: string; companyManager: string; companyEmail: string; companyPhone: string; companyTaxId: string; companyAddress: string; workDaysPerMonth: number; rev: number }
interface Doc { code: string; label: string }
interface ReqDocs { kinds: Record<string, { docs: Doc[]; source: 'custom' | 'empty' | 'default' }> }

const KINDS: [string, string][] = [['employee', 'موظفين'], ['worker', 'عمال'], ['supervisor', 'مشرفين'], ['driver', 'سائقين'], ['equipment', 'معدات ومركبات'], ['resigned', 'المستقيلين']];
/** تبويبات الإعدادات القديمة اللي مش هنا، ورايحة فين (13م.0) */
const ELSEWHERE: [string, string][] = [
  ['الأمان ووضع القراية بس', 'الصلاحيات بقت على السيرفر لكل مستخدم (شاشة المستخدمين). «عرض فقط» = دور'],
  ['النسخ الاحتياطي والتخزين والتحديث والشبكة', 'على السيرفر (النسخ اليومية المشفّرة H-4 والتقرير الأسبوعي). مالهاش لازمة على الويب'],
  ['سجل التدقيق', 'التقارير ← سجل التدقيق'],
  ['الاستيراد والتصدير والتعديلات المخصصة', 'بيتعملوا في 13م.5 (التصدير المشترك وتعديل التخطيط)'],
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
  imports: [FormsModule],
  template: `
    <div class="page settings-page" id="settingsPage">
      <div style="margin-bottom:16px;">
        <h2 class="page-title" style="margin:0;">إعدادات النظام الموحد</h2>
        <p class="page-sub" style="margin:4px 0 0;">بيانات الشركة · أوراق العمل المطلوبة</p>
      </div>
      <div class="settings-tabs" id="settingsTabs" role="tablist">
        <button type="button" class="settings-tab set-tab" [class.active]="tab() === 'company'" data-panel="company" role="tab" (click)="tab.set('company')"><span class="st-ico">🏢</span>الشركة</button>
        <button type="button" class="settings-tab set-tab" [class.active]="tab() === 'reqdocs'" data-panel="reqdocs" role="tab" (click)="tab.set('reqdocs')"><span class="st-ico">📋</span>أوراق العمل</button>
        <button type="button" class="settings-tab set-tab" [class.active]="tab() === 'other'" data-panel="other" role="tab" (click)="tab.set('other')"><span class="st-ico">ℹ️</span>باقي الإعدادات</button>
      </div>
      @if (error()) { <div class="err" role="alert" id="settingsError">{{ error() }}</div> }

      @if (tab() === 'company' && company(); as c) {
        <div class="settings-panel" data-panel="company">
          <form class="settings-card" id="companyForm" (ngSubmit)="saveCompany()">
            <div class="section-title" style="margin-top:0;">بيانات الشركة</div>
            <div class="form-grid form-grid-2">
              <label>اسم الشركة<input class="input" id="setCompany" name="companyName" [(ngModel)]="c.companyName" /></label>
              <label>رئيس مجلس الإدارة<input class="input" id="setChairman" name="companyChairman" placeholder="رئيس مجلس إدارة الشركة" [(ngModel)]="c.companyChairman" /></label>
              <label>مدير الشركة<input class="input" id="setManager" name="companyManager" placeholder="يظهر في التوقيع على الكشوف" [(ngModel)]="c.companyManager" /></label>
              <label>إيميل الشركة<input class="input" id="setEmail" name="companyEmail" type="email" dir="ltr" placeholder="info@company.com" [(ngModel)]="c.companyEmail" /></label>
              <label>الهاتف<input class="input" id="setPhone" name="companyPhone" [(ngModel)]="c.companyPhone" /></label>
              <label>الرقم الضريبي<input class="input" id="setTaxId" name="companyTaxId" [(ngModel)]="c.companyTaxId" /></label>
              <label>أيام العمل شهرياً<input class="input" id="setWorkDays" name="workDaysPerMonth" type="number" min="1" max="31" step="1" [(ngModel)]="c.workDaysPerMonth" /></label>
              <label style="grid-column:1/-1;">العنوان<input class="input" id="setAddress" name="companyAddress" placeholder="عنوان الشركة بالكامل" [(ngModel)]="c.companyAddress" /></label>
            </div>
            <p class="page-sub" style="margin:10px 0 0;">«أيام العمل شهرياً» بتدخل في حساب أجر اليوم في المستحقات (الشهري ÷ أيام العمل). أي تغيير بيبان في الحساب من ساعتها.</p>
            <div class="btn-row" style="margin-top:14px;"><button class="btn btn-primary" type="submit" id="btnSaveSettings" [disabled]="busy()">💾 حفظ الإعدادات</button></div>
          </form>
        </div>
      }

      @if (tab() === 'reqdocs' && docs(); as d) {
        <div class="settings-panel" data-panel="reqdocs">
          <div class="settings-card">
            <div class="section-title" style="margin-top:0;">أوراق العمل المطلوبة</div>
            <p style="font-size:13px;color:var(--ink-soft);margin-bottom:12px;">حدّد الأوراق المطلوبة لكل نوع (وملف المستقيلين). البرنامج يكتب ملاحظات «ناقص: …» تلقائياً حسب القائمة المناسبة.</p>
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
  private readonly toast = new LegacyToast();
  readonly kinds = KINDS; readonly elsewhere = ELSEWHERE;
  readonly tab = signal<'company' | 'reqdocs' | 'other'>('company');
  readonly company = signal<Company | null>(null); readonly docs = signal<ReqDocs | null>(null);
  readonly kind = signal('employee'); readonly editing = signal(-1);
  readonly busy = signal(false); readonly error = signal('');
  newName = ''; editLabel = '';

  ngOnInit() { void this.load(); }
  list(): Doc[] { return this.docs()?.kinds[this.kind()]?.docs ?? []; }
  async load() {
    try {
      const [c, d] = await Promise.all([firstValueFrom(this.http.get<Company>('/api/v1/settings/company')), firstValueFrom(this.http.get<ReqDocs>('/api/v1/settings/required-docs'))]);
      this.company.set(c); this.docs.set(d); this.error.set('');
    } catch (e) { this.error.set(errorMessage(e, 'تعذر تحميل الإعدادات')); }
  }
  async saveCompany() {
    const c = this.company(); if (!c) return;
    const days = Math.trunc(Number(c.workDaysPerMonth));
    if (!(days >= 1 && days <= 31)) { this.error.set('أيام العمل شهرياً من 1 لـ 31'); return; }
    this.busy.set(true); this.error.set('');
    try {
      this.company.set(await firstValueFrom(this.http.put<Company>('/api/v1/settings/company', { ...c, workDaysPerMonth: days })));
      this.toast.show('تم حفظ الإعدادات');
    } catch (e) { this.error.set(errorMessage(e, 'تعذر الحفظ')); } finally { this.busy.set(false); }
  }

  pickKind(k: string) { this.kind.set(k); this.editing.set(-1); }
  private async saveList(next: Doc[], msg: string) {
    this.error.set('');
    try { this.docs.set(await firstValueFrom(this.http.put<ReqDocs>(`/api/v1/settings/required-docs/${this.kind()}`, { docs: next }))); this.editing.set(-1); this.toast.show(msg); return true; }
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
    try { this.docs.set(await firstValueFrom(this.http.post<ReqDocs>(`/api/v1/settings/required-docs/${this.kind()}/reset`, {}))); this.toast.show('تمت الاستعادة'); }
    catch (e) { this.error.set(errorMessage(e, 'تعذر الاستعادة')); }
  }
}
