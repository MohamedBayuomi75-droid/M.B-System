import { HttpClient } from '@angular/common/http';
import { Component, computed, HostListener, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AppNotification, NotificationList } from '../core/models';

interface Alerts { totals: { total: number; danger: number; warn: number }; rows: { key: string; level: string; subject: string; title: string; link: { path: string; query?: Record<string, string> } }[] }

/**
 * جرس الإشعارات المخزّنة (المرحلة 5) — تحديث كل دقيقة، والإرسال بالبريد مؤجل للمرحلة 12.
 * بكلاسات الواجهة القديمة (DEC-0093: الترويسة بشكل القديمة): زرار vc-btn، والعدد nav-badge، والقايمة لوحة بسيطة.
 */
@Component({
  selector: 'app-notifications-bell',
  imports: [RouterLink],
  template: `
    <span style="position:relative;display:inline-flex;">
      <button type="button" class="vc-btn" id="bellBtn" aria-label="التنبيهات والإشعارات" [attr.aria-expanded]="open()" (click)="toggle($event)">
        🔔<span id="bellBadge" [attr.data-unread]="unread()">@if (count()) { <span class="nav-badge">{{ count() > 99 ? '99+' : count() }}</span> }</span>
      </button>
      @if (open()) {
        <div class="bell-panel" role="menu" (click)="$event.stopPropagation()">
          @if (alerts(); as a) {
            @if (a.totals.total) {
              <a class="bell-head" id="bellAlerts" routerLink="/alerts" (click)="close()"><b>التنبيهات ({{ n(a.totals.total) }})</b>
                <span>@if (a.totals.danger) { <em data-lvl="danger">🔴 {{ n(a.totals.danger) }} محتاج تصرف</em> } @if (a.totals.warn) { <em data-lvl="warn">🟠 {{ n(a.totals.warn) }} تحذير</em> }</span></a>
              @for (r of a.rows; track r.key) {
                <a class="bell-note" [attr.data-alert]="r.level" [routerLink]="r.link.path" [queryParams]="r.link.query" (click)="close()"><b>{{ r.level === 'danger' ? '🔴' : '🟠' }} {{ r.subject }}</b><br /><small>{{ r.title }}</small></a>
              }
              <div class="bell-head"><b>الإشعارات</b></div>
            }
          }
          @for (n of items(); track n.id) {
            <div class="bell-note" [class.unread]="!n.readAt" [attr.data-kind]="n.kind"><b>{{ n.title }}</b><br /><small>{{ n.body }}</small></div>
          } @empty { <div class="bell-note" style="color:var(--ink-soft);">مفيش إشعارات</div> }
          @if (unread()) { <button type="button" class="btn btn-outline btn-sm" id="markAllRead" style="width:100%;margin-top:6px;" (click)="readAll()">تعليم الكل كمقروء</button> }
        </div>
      }
    </span>`,
  styles: [`
    .bell-panel { position: absolute; top: calc(100% + 6px); inset-inline-end: 0; z-index: 900; width: 330px; max-height: 70vh; overflow: auto;
      background: var(--card, #fff); border: 1px solid var(--line, #e3dfd3); border-radius: 12px; box-shadow: 0 10px 30px rgba(0,0,0,.12); padding: 8px; }
    .bell-note { padding: 8px 10px; border-bottom: 1px solid var(--line, #e3dfd3); font-size: 13px; text-align: start; }
    a.bell-note, a.bell-head { display: block; color: inherit; text-decoration: none; }
    a.bell-note:hover { background: var(--paper-2, #efe7d3); }
    .bell-head { padding: 8px 10px; font-size: 13px; text-align: start; }
    .bell-head em { font-style: normal; font-size: 12px; margin-inline-end: 8px; }
    .bell-note.unread { background: var(--paper-2, #efe7d3); }
  `],
})
export class NotificationsBellComponent implements OnInit, OnDestroy {
  private readonly http = inject(HttpClient);
  readonly items = signal<AppNotification[]>([]); readonly unread = signal(0); readonly open = signal(false);
  readonly alerts = signal<Alerts | null>(null);
  /** العدد على الجرس: التنبيهات + الإشعارات اللي ما اتقرتش */
  readonly count = computed(() => (this.alerts()?.totals.total ?? 0) + this.unread());
  n(v: number) { return v.toLocaleString('ar-EG'); }
  private timer?: ReturnType<typeof setInterval>;
  ngOnInit() { void this.load(); this.timer = setInterval(() => void this.load(), 60_000); }
  ngOnDestroy() { clearInterval(this.timer); }
  toggle(e: Event) { e.stopPropagation(); this.open.update((v) => !v); if (this.open()) void this.load(); }
  @HostListener('document:click') close() { this.open.set(false); }
  async load() {
    try { const r = await firstValueFrom(this.http.get<NotificationList>('/api/v1/notifications')); this.items.set(r.items); this.unread.set(r.unread); } catch { /* الجرس مش حرج */ }
    try { this.alerts.set(await firstValueFrom(this.http.get<Alerts>('/api/v1/alerts'))); } catch { /* من غير صلاحية أو السيرفر مش متاح */ }
  }
  async readAll() { await firstValueFrom(this.http.post('/api/v1/notifications/all/read', {})); await this.load(); }
}
