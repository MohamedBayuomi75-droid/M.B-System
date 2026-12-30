import { inject, Injectable, isDevMode, signal } from '@angular/core';
import { NavigationError, Router } from '@angular/router';
import { SwUpdate } from '@angular/service-worker';

const EVERY = 60_000, TRIED = 'mbUpdateTried';
/** اسم النسخة من صفحة البداية: ملف الكود وملف التنسيق وكل واحد فيه بصمته. فاضي في وضع التطوير أو لو الرد مش صفحة البرنامج */
export function buildOf(html: string): string {
  const js = /\bmain-[A-Z0-9]{8}\.js/.exec(html)?.[0];
  return js ? `${js}|${/\bstyles-[A-Z0-9]{8}\.css/.exec(html)?.[0] ?? ''}` : '';
}

/**
 * النسخة الجديدة من البرنامج: بنسأل السيرفر كل دقيقة ولما الشباك يرجع قدام المستخدم. لو حد لسه فاتح وما لمسش حاجة بتظهر على طول، ولو شغّال بيظهر شريط وهو اللي يختار.
 * بتشتغل كمان على الأجهزة اللي بتفتح بعنوان الشبكة (http)، حيث المتصفح مابيشغّلش الـ service worker.
 */
@Injectable({ providedIn: 'root' })
export class AppUpdates {
  private readonly sw = inject(SwUpdate, { optional: true });
  private readonly router = inject(Router);
  /** فيه نسخة جديدة مستنية المستخدم */
  readonly ready = signal(false);
  current = buildOf(document.documentElement.outerHTML);
  touched = false;
  reload = () => document.location.reload();
  private found = '';
  private skipped = '';
  private busy = false;

  start() {
    if (isDevMode() || !this.current) return;
    const touch = () => { this.touched = true; };
    for (const e of ['pointerdown', 'keydown']) window.addEventListener(e, touch, { capture: true, once: true });
    setInterval(() => void this.check(), EVERY);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) void this.check(); });
    // صفحة ملفها اتشال مع النسخة القديمة: نفتحها من النسخة الجديدة بدل ما الضغطة ماتعملش حاجة
    this.router.events.subscribe((e) => {
      if (e instanceof NavigationError && /dynamically imported module|module script/i.test(String((e.error as Error)?.message))) void this.openFromNew(e.url);
    });
    void this.check();
  }

  async check() {
    if (this.busy) return;
    this.busy = true;
    try {
      const next = await this.served();
      if (!next || next === this.current || next === this.skipped) return;
      if (next !== this.found) { await this.fetchNew(); this.found = next; }
      if (!this.touched && sessionStorage.getItem(TRIED) !== next) this.go(); else this.ready.set(true);
    } finally { this.busy = false; }
  }
  /** زرار «عرض التحديث». لو النسخة القديمة رجعت بعد محاولة سابقة بنشيل النسخة المحفوظة في المتصفح الأول */
  async apply() {
    if (sessionStorage.getItem(TRIED) === this.found) for (const r of (await navigator.serviceWorker?.getRegistrations()) ?? []) await r.unregister();
    this.go();
  }
  later() { this.skipped = this.found; this.ready.set(false); }

  private go() { sessionStorage.setItem(TRIED, this.found); this.reload(); }
  private async served() {
    try {
      const r = await fetch('index.html', { cache: 'no-store', headers: { 'ngsw-bypass': '1' } }); // من السيرفر نفسه، مش من المحفوظ في المتصفح
      return r.ok ? buildOf(await r.text()) : '';
    } catch { return ''; } // السيرفر واقف أو بيتشغّل: المرة الجاية
  }
  /** ملفات النسخة الجديدة بتنزل الأول، فالتحديث بيفتح عليها مباشرة */
  private async fetchNew() {
    if (!this.sw?.isEnabled || !navigator.serviceWorker?.controller) return;
    await Promise.race([this.sw.checkForUpdate().catch(() => false), new Promise((r) => setTimeout(r, 30_000))]);
  }
  private async openFromNew(url: string) {
    const next = await this.served();
    if (!next || next === this.current) return;
    await this.fetchNew();
    document.location.assign(document.baseURI.replace(/\/$/, '') + url);
  }
}
