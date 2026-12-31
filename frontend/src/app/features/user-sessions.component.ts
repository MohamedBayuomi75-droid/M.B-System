import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AskService } from '../core/ask.service';
import { fmtStamp } from '../core/legacy-format';
import { errorMessage, SessionService } from '../core/session.service';
import { deviceName } from '../core/device-name';
import { LegacyToast } from './legacy-toast';

interface Session { id: string; userId: string; username: string; name: string; role: string; ip: string | null; userAgent: string | null; lastActivityAt: string; expiresAt: string; current: boolean; canRevoke: boolean }

/** «الجلسات النشطة»: كل جهاز مفتوح عليه البرنامج، وإنهاء جلسة واحدة، وخروجي أنا من كل أجهزتي */
@Component({
  selector: 'app-user-sessions',
  imports: [FormsModule],
  template: `
    <div class="users-toolbar">
      <input class="input search-box" id="sessSearch" placeholder="بحث بالاسم أو الجهاز..." [ngModel]="q()" (ngModelChange)="q.set($event)" />
      <button type="button" class="btn btn-outline" id="btnLogoutAll" [disabled]="busy()" (click)="logoutAll()">خروجي من كل الأجهزة</button>
    </div>
    @if (error()) { <div class="err" role="alert" id="sessError">{{ error() }}</div> }
    <div class="table-wrap">
      <table class="data-table" id="sessTable">
        <thead><tr><th>المستخدم</th><th>الجهاز</th><th>عنوان الشبكة</th><th>آخر نشاط</th><th>بتنتهي</th><th>إجراء</th></tr></thead>
        <tbody>
          @for (s of shown(); track s.id) {
            <tr [attr.data-session]="s.id" [attr.data-user]="s.username" [attr.data-current]="s.current">
              <td>{{ s.name || s.username }}</td><td>{{ device(s.userAgent) }}@if (s.current) { <span class="badge badge-ok">الجهاز ده</span> }</td><td><bdi dir="ltr">{{ s.ip || '—' }}</bdi></td>
              <td>{{ stamp(s.lastActivityAt) }}</td><td>{{ stamp(s.expiresAt) }}</td>
              <td>@if (s.canRevoke && !s.current) { <button type="button" class="btn btn-outline btn-sm sess-end" [disabled]="busy()" (click)="end(s)">إنهاء الجلسة</button> } @else { — }</td>
            </tr>
          } @empty { <tr><td colspan="6" class="empty">{{ loaded() ? 'مفيش جلسات مطابقة' : 'جاري التحميل…' }}</td></tr> }
        </tbody>
      </table>
    </div>`,
})
export class UserSessionsComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly ask = inject(AskService);
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);
  private readonly toast = new LegacyToast();
  readonly list = signal<Session[]>([]); readonly loaded = signal(false); readonly busy = signal(false); readonly error = signal(''); readonly q = signal('');
  readonly device = deviceName; readonly stamp = (s: string) => fmtStamp(s).replace(/^(\d+)\/(\d+)\//, (_, d: string, m: string) => `${d.padStart(2, '0')}/${m.padStart(2, '0')}/`) || '—';
  readonly shown = computed(() => { const q = this.q().trim().toLowerCase(); return q ? this.list().filter((s) => [s.name, s.username, deviceName(s.userAgent), s.ip].join(' ').toLowerCase().includes(q)) : this.list(); });
  ngOnInit() { void this.load(); }
  async load() {
    try { this.list.set(await firstValueFrom(this.http.get<Session[]>('/api/users/sessions'))); this.error.set(''); } catch (e) { this.error.set(errorMessage(e, 'تعذر تحميل الجلسات')); }
    this.loaded.set(true);
  }
  async end(s: Session) {
    if (!(await this.ask.confirm({ title: `إنهاء جلسة ${s.name || s.username}؟`, text: `الجهاز: ${deviceName(s.userAgent)}. هيخرج من البرنامج فورًا، ويقدر يدخل تاني بكلمة المرور.`, ok: 'إنهاء الجلسة', danger: true }))) return;
    this.busy.set(true);
    try { await firstValueFrom(this.http.post(`/api/users/sessions/${s.id}/revoke`, {})); this.toast.show('الجلسة انتهت'); await this.load(); }
    catch (e) { this.error.set(errorMessage(e, 'تعذر إنهاء الجلسة')); } finally { this.busy.set(false); }
  }
  async logoutAll() {
    if (!(await this.ask.confirm({ title: 'الخروج من كل الأجهزة؟', text: 'كل الأجهزة المفتوحة بحسابك هتخرج فورًا، والجهاز ده كمان.', ok: 'خروج من كل الأجهزة', danger: true }))) return;
    this.busy.set(true);
    try { await firstValueFrom(this.http.post('/api/auth/logout-all', {})); this.session.clear(); await this.router.navigateByUrl('/login'); }
    catch (e) { this.error.set(errorMessage(e, 'تعذر الخروج')); this.busy.set(false); }
  }
}
