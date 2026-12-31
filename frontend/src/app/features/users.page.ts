import { HttpClient } from '@angular/common/http';
import { fmtStamp } from '../core/legacy-format';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { DocAction, PageAction, PagePerm } from '../core/models';
import { errorMessage, SessionService } from '../core/session.service';
import { pageLabel } from '../core/page-labels';
import { permissionGroups } from '../core/permission-groups';
import { AskService } from '../core/ask.service';
import { LegacyToast } from './legacy-toast';
import { UserSessionsComponent } from './user-sessions.component';

interface PageOverride extends PagePerm { page: string }
interface User {
  id: string; username: string; name: string; role: string; active: boolean; mustChangePassword: boolean;
  editData: boolean; deleteData: boolean; manageUsers: boolean; projectScope: string[] | null; pages: PageOverride[];
  twoFactorEnabled: boolean; lockedUntil: string | null; lastLoginAt: string | null; createdAt: string;
}
interface Role { key: string; label: string; permissions: { editData: boolean; deleteData: boolean; manageUsers: boolean; pages: Record<string, PagePerm> } }
type Tri = '' | 'grant' | 'deny';
interface Form {
  id?: string; username: string; name: string; password: string; role: string; active: boolean;
  editData: boolean; deleteData: boolean; manageUsers: boolean; matrix: Record<string, PagePerm>;
  docActions: Record<DocAction, Tri>; projects: string[];
}
/** أدوار شغلها على مشاريع بعينها: السيرفر بيرفضها من غير مشروع واحد على الأقل */
const NEEDS_PROJECT = ['projectManager', 'safetyQuality'];

const ACTIONS: PageAction[] = ['view', 'add', 'edit', 'delete'];
const DOC_ACTIONS: [DocAction, string][] = [['approve', 'اعتماد'], ['reject', 'رفض'], ['print', 'طباعة'], ['export', 'تصدير'], ['pay', 'صرف'], ['cancel', 'إلغاء'], ['post', 'ترحيل']];
const NONE: PagePerm = { view: false, add: false, edit: false, delete: false };
const same = (a: PagePerm, b: PagePerm) => ACTIONS.every((k) => !!a[k] === !!b[k]);
const initials = (u: User) => { const n = (u.name || u.username || '?').trim(); const p = n.split(/\s+/).filter(Boolean); return (p.length >= 2 ? p[0][0] + p[1][0] : n.slice(0, 2)).toUpperCase(); };
const dt = (s: string | null) => fmtStamp(s) || '—';

/**
 * المستخدمون والصلاحيات (13م.1، DEC-0156) — نفس شكل الواجهة القديمة (pages-users.js): كروت، ونموذج بمصفوفة صلاحيات الصفحات، ودليل الأدوار.
 * على API السيرفر الموجود (/api/users، manageUsers). الفروق المقصودة عن القديمة:
 *  - مفيش «حذف» مستخدم: «إيقاف» بدل الحذف عشان سجل التدقيق والقيود فاضلة باسمه (السيرفر مالوش حذف).
 *  - اسم المستخدم مابيتغيّرش بعد الإنشاء (هوية الدخول والتدقيق).
 *  - «إدارة الشبكة» اتشالت: الشبكة بقت السيرفر نفسه.
 *  - أفعال المستندات (اعتماد/رفض/طباعة/...) من المرحلة 5 بقت في نفس النموذج.
 * الحماية كلها على السيرفر: آخر أدمن نشط مايتوقفش ولا يتخفّض، ومنح manageUsers للأدمن بس، والإيقاف بيقفل جلساته فورًا.
 */
@Component({
  selector: 'app-users',
  imports: [FormsModule, UserSessionsComponent],
  template: `
    <div class="page" id="usersPage">
      <div class="page-header"><div><h2 class="page-title">المستخدمون والصلاحيات</h2>
      <p class="page-sub">كل مستخدم بيشوف الصفحات حسب صلاحياته. الصلاحيات بتتطبّق على السيرفر.</p></div></div>
      <div class="tk-tabs" id="usersTabs" role="tablist">
        @for (t of tabs; track t[0]) { <button type="button" class="set-tab" [class.active]="tab() === t[0]" [attr.data-panel]="t[0]" role="tab" [attr.aria-selected]="tab() === t[0]" (click)="tab.set(t[0])">{{ t[1] }}</button> }
      </div>
      @if (tab() === 'sessions') { <app-user-sessions /> }
      @if (tab() === 'users') {

      <div class="users-hero">
        <div class="users-stat"><div class="us-label">إجمالي المستخدمين</div><div class="us-num" id="usTotal">{{ users().length }}</div></div>
        <div class="users-stat"><div class="us-label">نشط</div><div class="us-num" id="usActive">{{ activeCount() }}</div></div>
        <div class="users-stat"><div class="us-label">مديرو النظام</div><div class="us-num" id="usAdmins">{{ adminCount() }}</div></div>
        <div class="users-stat"><div class="us-label">مقفول مؤقتًا</div><div class="us-num" id="usLocked">{{ lockedCount() }}</div></div>
      </div>

      <div class="users-toolbar">
        <input class="input search-box" id="usersSearchInput" placeholder="بحث بالاسم أو اسم المستخدم أو الدور..." [ngModel]="q()" (ngModelChange)="q.set($event)" />
        <button type="button" class="btn btn-primary" id="btnAddUser" (click)="startNew()">+ مستخدم جديد</button>
      </div>
      @if (loadError()) { <div class="err" role="alert" id="usersLoadError">{{ loadError() }}</div> }

      @if (filtered().length) {
        <div class="user-cards" id="usersCardsGrid">
          @for (u of filtered(); track u.id) {
            <div class="user-card" [attr.data-user]="u.username">
              <div class="user-card-top">
                <div class="user-avatar" [class.inactive]="!u.active">{{ initials(u) }}</div>
                <div class="user-meta">
                  <div class="uname">{{ u.name || u.username }}</div>
                  <div class="ulogin" dir="ltr">&#64;{{ u.username }}</div>
                  <div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
                    <span class="role-badge" [class]="'role-badge ' + u.role">{{ roleLabel(u.role) }}</span>
                    <span class="status-dot" [class.off]="!u.active">{{ u.active ? 'نشط' : 'موقوف' }}</span>
                    @if (isLocked(u)) { <span class="status-dot off" data-locked>مقفول لحد {{ dt(u.lockedUntil) }}</span> }
                  </div>
                </div>
              </div>
              <div style="font-size:12.5px;color:var(--ink-soft);">آخر دخول: {{ dt(u.lastLoginAt) }}@if (u.mustChangePassword) { · لازم يغيّر كلمة المرور }</div>
              <div class="user-card-actions">
                <button type="button" class="btn btn-outline btn-sm btn-edit-user" (click)="open(u)">⚙️ صلاحيات</button>
                <button type="button" class="btn btn-outline btn-sm btn-reset-pass" (click)="startReset(u)">🔑 كلمة المرور</button>
                @if (u.twoFactorEnabled && me()?.role === 'admin' && u.id !== me()?.id) { <button type="button" class="btn btn-outline btn-sm btn-reset-2fa" (click)="reset2fa(u)">تصفير التحقق بخطوتين</button> }
                @if (u.id !== me()?.id) {
                  <button type="button" class="btn btn-outline btn-sm btn-toggle-user" [style.color]="u.active ? '#b91c1c' : ''" [style.border-color]="u.active ? '#f1c0c0' : ''" (click)="toggle(u)">{{ u.active ? 'إيقاف' : 'تفعيل' }}</button>
                }
              </div>
            </div>
          }
        </div>
      } @else {
        <div class="users-empty" id="usersEmpty"><div style="font-size:36px;margin-bottom:8px;">🔍</div><p style="margin:0;font-weight:700;">لا نتائج{{ q() ? ' للبحث' : '' }}</p></div>
      }

      }
      @if (tab() === 'roles') {
      <div class="users-guide" id="rolesGuide">
        @for (r of roles(); track r.key) {
          @if (r.key !== 'custom') { <div class="users-guide-item" [attr.data-role]="r.key"><strong>{{ r.label }}</strong>{{ roleSummary(r) }}</div> }
        }
        <div class="users-guide-item" data-role="custom"><strong>مخصّص</strong>تختار كل صفحة وصلاحية يدوياً من زر الصلاحيات</div>
      </div>
      }
    </div>

    @if (form(); as f) {
      <div class="modal-overlay" id="appModal">
        <div class="modal modal-wide">
          <form id="userForm" (ngSubmit)="save()">
            <div class="modal-header"><h3>{{ f.id ? 'تعديل صلاحيات المستخدم' : 'مستخدم جديد' }}</h3><button type="button" class="modal-close" (click)="close()">×</button></div>
            <div class="modal-body">
              <div class="form-grid form-grid-2">
                <label>اسم المستخدم *<input class="input" id="uUser" name="username" dir="ltr" autocomplete="off" [(ngModel)]="f.username" [readonly]="!!f.id" /></label>
                <label>الاسم الظاهر<input class="input" id="uName" name="name" [(ngModel)]="f.name" /></label>
                @if (!f.id) { <label>كلمة المرور *<input class="input" id="uPass" placeholder="10 حروف على الأقل" name="password" type="password" autocomplete="new-password" [(ngModel)]="f.password" /></label> }
                <label>الدور
                  <select class="input" id="uRole" name="role" [ngModel]="f.role" (ngModelChange)="pickRole(f, $event)">
                    @for (r of roles(); track r.key) { <option [value]="r.key">{{ r.label }}</option> }
                  </select>
                </label>
                <label style="display:flex;align-items:center;gap:8px;padding-top:22px;"><input type="checkbox" id="uActive" name="active" [(ngModel)]="f.active" [disabled]="f.id === me()?.id" /> حساب نشط</label>
              </div>
              @if (f.role !== 'admin') {
                <div class="section-title" style="margin-top:14px;">المشاريع المسموحة@if (needsProject(f)) { <b style="color:#b91c1c;"> *</b> }</div>
                <p class="page-sub" style="margin-top:0;" id="uProjectsHint">{{ needsProject(f) ? 'الدور ده لازم يتحدد له مشروع واحد على الأقل، وبيشوف مشاريعه بس.' : 'من غير اختيار = كل المشاريع.' }} المختار: <b>{{ f.projects.length || (needsProject(f) ? 0 : 'الكل') }}</b></p>
                <input class="input" id="uProjSearch" name="projQ" placeholder="بحث في المشاريع..." autocomplete="off" [ngModel]="projQ()" (ngModelChange)="projQ.set($event)" />
                <div id="uProjects" class="pick-list" role="group" aria-label="المشاريع المسموحة">
                  @for (p of shownProjects(); track p.id) {
                    <label><input type="checkbox" class="proj-cb" [attr.data-project]="p.id" [checked]="f.projects.includes(p.id)" (change)="toggleProject(f, p.id)" /> {{ p.name }}</label>
                  } @empty { <span class="pick-empty">{{ projects().length ? 'مفيش مشروع بالاسم ده' : 'لسه مفيش مشاريع متسجلة' }}</span> }
                </div>
              }
              <div class="section-title" style="margin-top:14px;">صلاحيات عامة</div>
              <div style="display:flex;flex-wrap:wrap;gap:14px;margin-bottom:12px;font-size:13px;">
                <label style="display:flex;align-items:center;gap:6px;"><input type="checkbox" id="uEditData" name="editData" [(ngModel)]="f.editData" /> تعديل البيانات</label>
                <label style="display:flex;align-items:center;gap:6px;"><input type="checkbox" id="uDeleteData" name="deleteData" [(ngModel)]="f.deleteData" /> حذف البيانات</label>
                <label style="display:flex;align-items:center;gap:6px;"><input type="checkbox" id="uManageUsers" name="manageUsers" [(ngModel)]="f.manageUsers" /> إدارة المستخدمين</label>
              </div>
              <div class="section-title">صلاحيات الصفحات</div>
              <input class="input perm-search" id="permSearch" name="permSearch" placeholder="ابحث باسم الصفحة أو القسم..." [ngModel]="permQ()" (ngModelChange)="permQ.set($event)" />
              <div class="perm-matrix-wrap">
                <table class="data-table" id="permMatrix">
                  <thead><tr><th>الصفحة</th><th>عرض</th><th>إضافة</th><th>تعديل</th><th>حذف</th></tr></thead>
                  <tbody>
                    @for (g of permGroups(); track g.id) {
                    <tr class="perm-group" [attr.data-group]="g.id"><th colspan="5" scope="rowgroup">{{ g.label }}</th></tr>
                    @for (k of g.keys; track k) {
                      <tr [attr.data-page]="k">
                        <td>{{ pageLabel(k) }}</td>
                        @for (a of actions; track a) { <td style="text-align:center;"><input type="checkbox" class="perm-cb" [attr.data-page]="k" [attr.data-act]="a" [name]="'p_' + k + '_' + a" [(ngModel)]="f.matrix[k][a]" /></td> }
                      </tr>
                    }
                    } @empty { <tr><td colspan="5" class="set-dim" id="permNone">مفيش صفحة بالاسم ده</td></tr> }
                  </tbody>
                </table>
              </div>
              @if (f.id && f.role !== 'admin') {
                <div class="section-title">أفعال المستندات</div>
                <p class="page-sub" style="margin-top:0;">«افتراضي» = ممنوع لأي دور غير مدير النظام. الاعتماد مايتعملش على مستند المستخدم نفسه عمله.</p>
                <div class="form-grid form-grid-2" id="docActions">
                  @for (d of docActions; track d[0]) {
                    <label>{{ d[1] }}<select class="input" [name]="'da_' + d[0]" [attr.data-doc-action]="d[0]" [(ngModel)]="f.docActions[d[0]]"><option value="">افتراضي</option><option value="grant">مسموح</option><option value="deny">ممنوع</option></select></label>
                  }
                </div>
              }
              @if (error()) { <div class="err" role="alert" id="userError">{{ error() }}</div> }
            </div>
            <div class="modal-footer">
              <button type="submit" class="btn btn-primary" id="btnSaveUser" [disabled]="busy()">حفظ</button>
            </div>
          </form>
        </div>
      </div>
    }

    @if (reset(); as r) {
      <div class="modal-overlay" id="resetModal">
        <div class="modal">
          <form id="resetForm" (ngSubmit)="doReset()">
            <div class="modal-header"><h3>كلمة مرور جديدة — {{ r.user.name || r.user.username }}</h3><button type="button" class="modal-close" (click)="close()">×</button></div>
            <div class="modal-body">
              <label>كلمة المرور الجديدة (10 حروف على الأقل)<input class="input" id="rPass" name="rpass" type="password" autocomplete="new-password" [(ngModel)]="r.password" /></label>
              <label style="display:flex;align-items:center;gap:8px;margin-top:10px;"><input type="checkbox" id="rMust" name="rmust" [(ngModel)]="r.mustChange" /> يغيّرها أول ما يدخل</label>
              <p class="page-sub">جلساته المفتوحة بتتقفل.</p>
              @if (error()) { <div class="err" role="alert" id="resetError">{{ error() }}</div> }
            </div>
            <div class="modal-footer">
              <button type="submit" class="btn btn-primary" id="btnDoReset" [disabled]="busy()">حفظ</button>
            </div>
          </form>
        </div>
      </div>
    }`,
})
export class UsersPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  private readonly toast = new LegacyToast();
  private readonly ask = inject(AskService);
  readonly tabs = [['users', 'المستخدمون'], ['roles', 'الأدوار والصلاحيات'], ['sessions', 'الجلسات النشطة']] as const;
  readonly tab = signal<'users' | 'roles' | 'sessions'>('users');
  readonly me = this.session.me;
  readonly users = signal<User[]>([]); readonly roles = signal<Role[]>([]);
  readonly form = signal<Form | null>(null); readonly reset = signal<{ user: User; password: string; mustChange: boolean } | null>(null);
  readonly projects = signal<{ id: string; name: string }[]>([]); readonly projQ = signal('');
  readonly shownProjects = computed(() => { const q = this.projQ().trim().toLowerCase(); return q ? this.projects().filter((p) => p.name.toLowerCase().includes(q)) : this.projects(); });
  readonly q = signal(''); readonly busy = signal(false); readonly error = signal(''); readonly loadError = signal('');
  readonly actions = ACTIONS; readonly docActions = DOC_ACTIONS;
  readonly initials = initials; readonly dt = dt;
  readonly pageKeys = computed(() => this.me()?.pages ?? []);
  readonly activeCount = computed(() => this.users().filter((u) => u.active).length);
  readonly adminCount = computed(() => this.users().filter((u) => u.role === 'admin').length);
  readonly lockedCount = computed(() => this.users().filter((u) => this.isLocked(u)).length);
  readonly filtered = computed(() => {
    const q = this.q().trim().toLowerCase();
    return q ? this.users().filter((u) => [u.username, u.name, u.role, this.roleLabel(u.role)].join(' ').toLowerCase().includes(q)) : this.users();
  });

  ngOnInit() { void this.load(); }
  async load() {
    try {
      const [u, r, p] = await Promise.all([firstValueFrom(this.http.get<User[]>('/api/users')), firstValueFrom(this.http.get<Role[]>('/api/roles')), firstValueFrom(this.http.get<{ id: string; name: string }[]>('/api/users/project-options'))]);
      this.users.set(u); this.roles.set(r); this.projects.set(p); this.loadError.set('');
    } catch (e) { this.loadError.set(errorMessage(e, 'تعذر تحميل المستخدمين')); }
  }
  roleLabel(k: string) { return this.roles().find((r) => r.key === k)?.label ?? k; }
  readonly pageLabel = pageLabel;
  readonly permQ = signal('');
  /** الصفحات متجمّعة بأقسام القايمة، والبحث بيفلتر العرض بس (الاختيارات المستخبية بتفضل زي ما هي) */
  readonly permGroups = computed(() => permissionGroups(this.pageKeys(), this.permQ()));
  isLocked(u: User) { return !!u.lockedUntil && new Date(u.lockedUntil).getTime() > Date.now(); }
  roleSummary(r: Role) {
    const pages = Object.entries(r.permissions.pages).filter(([, p]) => p.view).map(([k]) => this.pageLabel(k));
    const ro = !r.permissions.editData && !r.permissions.deleteData;
    return `${r.permissions.manageUsers ? 'كل الصفحات + المستخدمين' : `${pages.length} صفحة`}${ro ? ' — عرض بس' : ''}`;
  }
  private template(role: string) { return this.roles().find((r) => r.key === role)?.permissions; }
  private matrixFrom(role: string, overrides: PageOverride[]) {
    const t = this.template(role)?.pages ?? {};
    const m: Record<string, PagePerm> = {};
    for (const k of this.pageKeys()) m[k] = { ...NONE, ...(t[k] ?? {}) };
    for (const o of overrides) if (m[o.page]) m[o.page] = { view: o.view, add: o.add, edit: o.edit, delete: o.delete };
    return m;
  }
  private blankDoc(): Record<DocAction, Tri> { return { approve: '', reject: '', print: '', export: '', pay: '', cancel: '', post: '' }; }

  needsProject(f: Form) { return NEEDS_PROJECT.includes(f.role); }
  toggleProject(f: Form, id: string) { f.projects = f.projects.includes(id) ? f.projects.filter((x) => x !== id) : [...f.projects, id]; }

  startNew() {
    this.error.set(''); this.projQ.set('');
    const role = 'viewer'; const t = this.template(role);
    this.form.set({ username: '', name: '', password: '', role, active: true, editData: !!t?.editData, deleteData: !!t?.deleteData, manageUsers: !!t?.manageUsers, matrix: this.matrixFrom(role, []), docActions: this.blankDoc(), projects: [] });
  }
  async open(u: User) {
    this.error.set(''); this.projQ.set('');
    const f: Form = { id: u.id, username: u.username, name: u.name, password: '', role: u.role, active: u.active, editData: u.editData, deleteData: u.deleteData, manageUsers: u.manageUsers, matrix: this.matrixFrom(u.role, u.pages), docActions: this.blankDoc(), projects: [...(u.projectScope ?? [])] };
    try {
      if (u.role !== 'admin') {
        const da = await firstValueFrom(this.http.get<{ grants: { action: string; scope: string; allowed: boolean }[] }>(`/api/users/${u.id}/doc-actions`));
        for (const g of da.grants) if (g.scope === '*' && g.action in f.docActions) f.docActions[g.action as DocAction] = g.allowed ? 'grant' : 'deny';
      }
    } catch { /* العرض من غير أفعال المستندات أحسن من مفيش */ }
    this.form.set(f);
  }
  /** نفس القديمة (applyRoleTemplate): تغيير الدور بيرجّع الصلاحيات لقالبه، و«مخصّص» بيسيب اللي متعلّم */
  pickRole(f: Form, role: string) {
    f.role = role;
    if (role === 'custom') return;
    const t = this.template(role); if (!t) return;
    f.editData = t.editData; f.deleteData = t.deleteData; f.manageUsers = t.manageUsers; f.matrix = this.matrixFrom(role, []);
  }
  close() { this.permQ.set(''); this.form.set(null); this.reset.set(null); this.error.set(''); }

  async save() {
    const f = this.form(); if (!f) return;
    const username = f.username.trim();
    if (!f.id && !username) { this.error.set('اسم المستخدم مطلوب'); return; }
    if (!f.id && !f.password) { this.error.set('كلمة المرور مطلوبة'); return; }
    if (this.needsProject(f) && !f.projects.length) { this.error.set('اختار مشروع واحد على الأقل للدور ده'); return; }
    // التخصيصات = الصفحات اللي مختلفة عن قالب الدور بس
    const t = this.template(f.role)?.pages ?? {};
    const pages = this.pageKeys().filter((k) => !same(f.matrix[k], { ...NONE, ...(t[k] ?? {}) })).map((k) => ({ page: k, ...f.matrix[k] }));
    const body: Record<string, unknown> = { name: f.name.trim() || username, role: f.role, active: f.active, editData: f.editData, deleteData: f.deleteData, manageUsers: f.manageUsers, pages, projectScope: f.role === 'admin' || !f.projects.length ? null : f.projects };
    this.busy.set(true); this.error.set('');
    try {
      if (f.id) {
        if (f.id === this.me()?.id) delete body['active'];
        await firstValueFrom(this.http.patch(`/api/users/${f.id}`, body));
        // مدير النظام عنده كل الأفعال (السيرفر بيرفض تخصيصه)
        if (f.role !== 'admin') {
          const da: Record<string, boolean | null> = {};
          for (const [k] of DOC_ACTIONS) da[k] = f.docActions[k] === 'grant' ? true : f.docActions[k] === 'deny' ? false : null;
          await firstValueFrom(this.http.put(`/api/users/${f.id}/doc-actions`, da));
        }
      } else {
        await firstValueFrom(this.http.post('/api/users', { ...body, username, password: f.password, mustChangePassword: true }));
      }
      this.form.set(null); await this.load();
      this.toast.show(f.id ? 'تم حفظ بيانات المستخدم' : 'تمت إضافة المستخدم — هيغيّر كلمة المرور أول دخول');
    } catch (e) { this.error.set(errorMessage(e, 'تعذر الحفظ')); } finally { this.busy.set(false); }
  }

  startReset(u: User) { this.error.set(''); this.reset.set({ user: u, password: '', mustChange: true }); }
  async doReset() {
    const r = this.reset(); if (!r) return;
    if (!r.password) { this.error.set('كلمة المرور مطلوبة'); return; }
    this.busy.set(true); this.error.set('');
    try {
      await firstValueFrom(this.http.post(`/api/users/${r.user.id}/reset-password`, { newPassword: r.password, mustChangePassword: r.mustChange }));
      this.reset.set(null); await this.load(); this.toast.show('تم تغيير كلمة المرور');
    } catch (e) { this.error.set(errorMessage(e, 'تعذر تغيير كلمة المرور')); } finally { this.busy.set(false); }
  }

  /** لمدير النظام بس، والسيرفر بيسجّلها في سجل التدقيق */
  async reset2fa(u: User) {
    if (!(await this.ask.confirm({ title: `تصفير التحقق بخطوتين لـ ${u.name || u.username}؟`, text: 'الكود القديم وأكواد الطوارئ هتتلغى، وجلساته هتتقفل، وهيفعّل التحقق من جديد. اعملها بعد ما تتأكد إن اللي طالبها هو صاحب الحساب.', ok: 'تصفير', danger: true }))) return;
    try { await firstValueFrom(this.http.post(`/api/users/${u.id}/2fa/reset`, {})); await this.load(); this.toast.show('تم تصفير التحقق بخطوتين'); }
    catch (e) { this.loadError.set(errorMessage(e, 'تعذر التصفير')); }
  }

  async toggle(u: User) {
    if (u.active && !(await this.ask.confirm({ title: `إيقاف ${u.name || u.username}؟`, text: 'مش هيقدر يدخل، وجلساته المفتوحة هتتقفل فورًا. تقدر تفعّله تاني في أي وقت.', ok: 'إيقاف', danger: true }))) return;
    try { await firstValueFrom(this.http.patch(`/api/users/${u.id}`, { active: !u.active })); await this.load(); this.toast.show(u.active ? 'تم إيقاف المستخدم' : 'تم تفعيل المستخدم'); }
    catch (e) { this.loadError.set(errorMessage(e, 'تعذر التغيير')); }
  }
}
