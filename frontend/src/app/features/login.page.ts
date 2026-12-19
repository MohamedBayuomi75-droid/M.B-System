import { HttpClient } from '@angular/common/http';
import { Component, DestroyRef, ElementRef, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { timeout } from 'rxjs';
import { BrandService } from '../core/brand.service';
import { errorCode, errorMessage, SessionService } from '../core/session.service';

/** حالة المهندس: cover = كلمة المرور مخفية، peek = ظاهرة */
type Mood = 'idle' | 'look' | 'cover' | 'peek' | 'sad' | 'happy' | 'code';
/** آخر مستخدم دخل من الجهاز ده — للعرض بس، ومفيهوش كلمة مرور ولا توكن */
interface LastUser { username: string; name: string; roleLabel: string }
const LAST_KEY = 'mb.lastUser';
const DOOR_MS = 900;
const PING_MS = 15000;

const readLast = (): LastUser | null => {
  try { const v = JSON.parse(localStorage.getItem(LAST_KEY) || 'null'); return typeof v?.username === 'string' && typeof v.name === 'string' ? v : null; } catch { return null; }
};
const hour = new Date().getHours();

@Component({
  selector: 'app-login',
  imports: [FormsModule],
  template: `
    <div class="lg" [class.open]="mood() === 'happy'" (pointermove)="follow($event)">
      <aside>
        <div class="brand">
          <span class="logo"><img [src]="brand.logoUrl()" alt="" /></span>
          @if (brand.company(); as company) {
            <h1>{{ company }}</h1><p class="sys" dir="ltr">M.B System</p>
          } @else { <h1 dir="ltr">M.B System</h1> }
          <p>منصة متكاملة لإدارة المقاولات · المشاريع · المقايسات · المستخلصات · المخازن · المعدات · الموارد البشرية · الحسابات</p>
          <ul><li>كل عملية متسجلة باسم صاحبها ووقتها</li><li>المستند المرحَّل لا يتغيّر، وتصحيحه بقيد عكسي</li><li>صلاحيات مخصصة لكل مستخدم</li></ul>
        </div>
        <svg viewBox="0 0 240 150" aria-hidden="true">
          <circle cx="34" cy="28" r="13" [attr.fill]="night ? '#e9e6d8' : '#f2c14e'" />
          <path class="crane" d="M200 118V22H128M200 22h24M200 40l-30-18" />
          <g class="hook"><path d="M140 23v28" stroke="#f6efdf" /><rect x="129" y="51" width="22" height="13" rx="2" fill="#c96f45" /></g>
          <path class="bridge" d="M12 118Q66 38 120 118Q174 38 228 118" />
          <path class="cables" d="M39 118V84M66 118V78M93 118V84M147 118V84M174 118V78" />
          <rect y="118" width="240" height="32" fill="#10261c" /><path class="road" d="M0 135H240" />
          <g class="car" fill="#f2c14e"><rect x="196" y="122" width="34" height="13" rx="4" /><rect x="203" y="115" width="17" height="9" rx="3" /><circle cx="204" cy="136" r="4" fill="#000" /><circle cx="222" cy="136" r="4" fill="#000" /></g>
          <rect x="66" y="100" width="6" height="30" fill="#f6efdf" /><path class="bar" d="M69 104H16" />
        </svg>
      </aside>
      <main>
        <svg class="doodle" aria-hidden="true">
          <defs>
            <pattern id="mb-doodles" width="160" height="160" patternUnits="userSpaceOnUse">
              <path d="M12 34q0-20 20-20t20 20zM8 34h48M28 14v10h8V14M92 60V14h44M92 14l-10 12h10M120 14v18M114 32h12v9h-12zM84 60h18M10 72h44v26H10zM10 85h44M32 72v13M22 85v13M43 85v13M76 100l10-26h6l10 26zM72 100h34M82 88h14M118 82h26v20h-26zM144 88h9l5 8v6h-14M121 108h10M143 108h10M14 148l38-30 8 10-38 30zM26 139l4 5M34 132l4 5M42 126l4 5M92 126a10 10 0 0 0 13 13l18 17 7-7-18-17a10 10 0 0 0-13-13l7 8-6 7zM142 40l8 8m0-8-8 8M66 140h10m-5-5v10M64 52h4M146 142h4" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#mb-doodles)" />
        </svg>
        <section class="card" [class.shake]="mood() === 'sad'">
          <p class="net" [attr.data-net]="net()">{{ net() === 'up' ? 'متصل بالسيرفر' : net() === 'down' ? 'السيرفر مش متاح' : '' }}</p>
          <svg #eng class="eng" viewBox="0 0 200 180" [attr.data-mood]="mood()" aria-hidden="true">
            <ellipse cx="100" cy="171" rx="46" ry="6" fill="#e9e0c8" />
            <circle cx="100" cy="108" r="56" fill="#e6b48a" /><circle cx="100" cy="105" r="53" fill="#f5cda6" />
            <path d="M50 84q50-16 100 0v6q-50-13-100 0z" fill="#e6b48a" />
            <path class="brow l" d="M69 95q11-7 22-2" /><path class="brow r" d="M109 93q11-5 22 2" />
            <g class="lid">
              <ellipse cx="80" cy="111" rx="10" ry="11" fill="#fff" /><ellipse cx="120" cy="111" rx="10" ry="11" fill="#fff" />
              <g class="pupils" [style.transform]="eyes()">
                <circle cx="80" cy="112" r="6.5" fill="#33241b" /><circle cx="120" cy="112" r="6.5" fill="#33241b" />
                <circle cx="83" cy="109" r="2.3" fill="#fff" /><circle cx="123" cy="109" r="2.3" fill="#fff" />
              </g>
            </g>
            <circle cx="66" cy="130" r="8" fill="#f09c86" opacity=".5" /><circle cx="134" cy="130" r="8" fill="#f09c86" opacity=".5" />
            <path class="mouth" [class.laugh]="mood() === 'happy'" [attr.d]="mouth()" />
            @if (mood() === 'happy') { <path class="teeth" d="M84 136q16 3 32 0l-3 6q-13 3-26 0z" fill="#fff" /> }
            <g class="helmet">
            <path d="M45 84C45 6 155 6 155 84z" fill="#f2b407" /><path d="M129 30c18 12 26 32 26 54h-18c0-22-2-42-8-54z" fill="#dc9d00" />
            <path d="M62 70q3-34 28-44-14 18-15 44z" fill="#ffd75e" /><rect x="89" y="17" width="22" height="62" rx="9" fill="#ffc61f" />
            <rect x="34" y="77" width="132" height="14" rx="7" fill="#dc9d00" /><rect x="34" y="77" width="132" height="6" rx="3" fill="#ffc61f" />
            </g>
            <g class="hand l"><circle cx="50" cy="212" r="19" fill="#e6b48a" /><circle cx="50" cy="210" r="16" fill="#f5cda6" /></g>
            <g class="hand r"><circle cx="150" cy="212" r="19" fill="#e6b48a" /><circle cx="150" cy="210" r="16" fill="#f5cda6" /></g>
          </svg>
          <p class="say" role="status">{{ say() }}</p>
          <h2>تسجيل الدخول</h2>
          <p class="hint">أدخل بياناتك للمتابعة إلى النظام</p>
          <form (ngSubmit)="submit()" id="loginForm" novalidate>
            <label for="username">المستخدم</label>
            <input #userBox name="username" id="username" [(ngModel)]="username" autocomplete="username" dir="auto" required (focus)="onUser()" (input)="onUser()" (blur)="rest()" />
            @if (last(); as u) {
              @if (u.username === username) {
                <div class="chip">
                  <b>{{ u.name.charAt(0) }}</b>
                  @if (u.name === u.roleLabel) { <span>متابعة كـ {{ u.name }}</span> } @else { <span>{{ u.name }}<small>{{ u.roleLabel }}</small></span> }
                  <button type="button" (click)="forget(); userBox.focus()">حساب تاني</button>
                </div>
              }
            }
            <label for="password">كلمة المرور</label>
            <div class="pw">
              <input name="password" id="password" [type]="show() ? 'text' : 'password'" [(ngModel)]="password" autocomplete="current-password" dir="ltr" required
                (focus)="onPassword()" (input)="onPassword()" (blur)="rest()" (keydown)="checkCaps($event)" (keyup)="checkCaps($event)" />
              <button type="button" (click)="toggleShow()" [attr.aria-pressed]="show()">{{ show() ? 'إخفاء' : 'إظهار' }}</button>
            </div>
            @if (caps()) { <p class="warn">⚠️ زرار Caps Lock شغّال</p> }
            @if (arabic()) { <p class="warn">⚠️ لوحة المفاتيح عربي</p> }
            @if (needOtp()) {
              <label for="otp">كود التحقق (6 أرقام) أو كود استرداد</label>
              <input name="otp" id="otp" [(ngModel)]="otp" autocomplete="one-time-code" inputmode="numeric" dir="ltr" maxlength="16" />
            }
            <div class="err" id="loginError" role="alert">{{ error() }}</div>
            <button class="go" type="submit" id="loginBtn" [disabled]="busy()">{{ mood() === 'happy' ? '✓ أهلاً بيك' : busy() ? 'لحظة…' : 'دخول' }}</button>
          </form>
          <p class="foot">بياناتك لا تُرفع لأي خادم خارجي</p>
        </section>
      </main>
    </div>`,
  styles: `
    .lg { display: flex; min-height: 100vh; color: #1b4332; }
    aside { flex: 0 0 31%; min-width: 320px; box-sizing: border-box; padding: 40px 48px; display: flex; flex-direction: column; justify-content: center; gap: 28px; color: #f6efdf; background: linear-gradient(160deg, #1b4332, #145230 60%, #123d27); }
    aside h1 { margin: 20px 0 8px; font-size: 34px; line-height: 1.35; text-align: right; }
    aside .sys { margin: -4px 0 8px; font-size: 14px; text-align: right; opacity: .8; }
    aside p, aside li { font-size: 15px; line-height: 1.9; }
    aside ul { padding-inline-start: 18px; }
    aside svg { width: 100%; max-width: 420px; }
    .logo { display: inline-block; padding: 8px; border-radius: 22px; background: rgba(255,255,255,.14); }
    .logo img { display: block; width: 90px; height: 90px; object-fit: contain; padding: 4px; box-sizing: border-box; background: #fff; border-radius: 16px; }
    .crane, .bridge, .cables, .road, .bar { fill: none; }
    .crane { stroke: #e8b04b; stroke-width: 3; }
    .bridge { stroke: #9fc6e8; stroke-width: 4; stroke-dasharray: 340; animation: draw 1.8s ease-out; }
    .cables { stroke: #9fc6e8; stroke-width: 1.5; }
    .road { stroke: #f6efdf; stroke-width: 3; stroke-dasharray: 16 12; animation: road 1s linear infinite; }
    .hook { animation: hook 3s ease-in-out infinite alternate; }
    .bar { stroke: #d9534f; stroke-width: 6; stroke-dasharray: 10 4; transform-origin: 69px 104px; transition: transform .35s; }
    .car { transition: transform .8s ease-in; }
    .open .bar { transform: rotate(75deg); }
    .open .car { transform: translateX(-240px); }
    main { position: relative; flex: 1; display: flex; align-items: center; justify-content: center; padding: 24px 16px; background: radial-gradient(circle at 90% 0, #eae7d9, #f6f1e5 55%); }
    .doodle { position: absolute; inset: 0; width: 100%; height: 100%; fill: none; stroke: #e0a800; stroke-opacity: .32; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; pointer-events: none; }
    .doodle rect { stroke: none; }
    .card { position: relative; width: 100%; max-width: 524px; box-sizing: border-box; padding: 20px 32px; background: #fffdf8; border: 1px solid #ddd0b0; border-radius: 22px; box-shadow: 0 18px 50px rgba(60,50,20,.1); animation: rise .5s ease-out; }
    .shake { animation: shake .4s; }
    .net { min-height: 18px; margin: 0; font-size: 12px; text-align: left; color: #6b624c; }
    .net[data-net=up]::after, .net[data-net=down]::after { content: ''; display: inline-block; width: 9px; height: 9px; margin-inline-start: 6px; border-radius: 50%; background: #2e9e5b; }
    .net[data-net=down] { color: #a32d2d; }
    .net[data-net=down]::after { background: #c0392b; }
    .eng { display: block; width: 136px; margin: -6px auto 0; }
    .pupils { transition: transform .12s; }
    .lid { transform-origin: 100px 111px; animation: blink 4s infinite; }
    .brow { fill: none; stroke: #4a3022; stroke-width: 4.5; stroke-linecap: round; transform-box: fill-box; transform-origin: center; }
    .brow, .hand { transition: transform .4s cubic-bezier(.3, 1.5, .6, 1); }
    .mouth { fill: none; stroke: #8a3f2b; stroke-width: 4.5; stroke-linecap: round; stroke-linejoin: round; }
    .mouth.laugh { fill: #8a3f2b; stroke-width: 3; }
    .helmet { transition: transform .4s cubic-bezier(.3, 1.5, .6, 1); transform-origin: 100px 84px; }
    [data-mood=happy] .helmet { transform: translateY(-15px) rotate(9deg); }
    [data-mood=happy] .hand.r { transform: translate(6px, -134px); }
    [data-mood=look] .brow, [data-mood=cover] .brow { transform: translateY(-5px); }
    [data-mood=cover] .hand.l, [data-mood=peek] .hand.l { transform: translate(30px, -101px); }
    [data-mood=cover] .hand.r, [data-mood=peek] .hand.r { transform: translate(-30px, -101px); }
    [data-mood=peek] .hand.l { transform: translate(30px, -78px); }
    [data-mood=peek] .brow.l { transform: translateY(-8px) rotate(-12deg); }
    [data-mood=sad] .brow.l { transform: translateY(-2px) rotate(-18deg); }
    [data-mood=sad] .brow.r { transform: translateY(-2px) rotate(18deg); }
    [data-mood=happy] .brow { transform: translateY(-7px); }
    .say { margin: 0; min-height: 22px; text-align: center; font-size: 13px; color: #6b624c; }
    h2 { margin: 6px 0; font-size: 26px; line-height: 1.5; }
    .hint { margin: 0 0 14px; color: #6b624c; font-size: 14px; line-height: 1.6; }
    form { display: flex; flex-direction: column; gap: 6px; }
    label { font-size: 14px; font-weight: 700; color: #6b624c; margin-top: 6px; }
    input { width: 100%; box-sizing: border-box; height: 50px; padding: 0 16px; font: inherit; color: #1b4332; background: #fff; border: 1px solid #d9ccb0; border-radius: 14px; text-align: right; transition: box-shadow .2s, border-color .2s; }
    input:focus { outline: none; border-color: #1b4332; box-shadow: 0 0 0 3px rgba(27,67,50,.18); }
    .pw { position: relative; }
    .pw input { padding-left: 84px; }
    button { font: inherit; cursor: pointer; border: 0; }
    .pw button, .chip button { background: #efe5cc; color: #5c5340; border-radius: 9px; padding: 4px 10px; font-size: 13px; }
    .pw button { position: absolute; left: 9px; top: 10px; height: 30px; }
    .chip { display: flex; align-items: center; gap: 8px; align-self: flex-start; padding: 5px 8px; background: #f1e8d3; border: 1px solid #ddd0b0; border-radius: 30px; font-size: 13px; font-weight: 700; }
    .chip small { display: block; font-weight: 400; color: #6b624c; }
    .chip b { width: 30px; height: 30px; border-radius: 50%; display: grid; place-items: center; background: #1b4332; color: #fff; }
    .warn { margin: 0; font-size: 13px; color: #8a5a00; }
    .err { min-height: 20px; font-size: 13px; color: #a32d2d; }
    .go { height: 54px; border-radius: 14px; background: #1b4332; color: #fff; font-weight: 700; font-size: 17px; transition: transform .15s, background .2s; }
    .go:hover:not(:disabled) { background: #24573f; }
    .go:active:not(:disabled) { transform: scale(.98); }
    .go:disabled { cursor: progress; }
    .foot { margin: 16px 0 0; padding-top: 14px; border-top: 1px solid #ddd0b0; text-align: center; font-size: 13px; color: #6b624c; }
    @keyframes blink { 0%, 93%, 100% { transform: scaleY(1); } 96% { transform: scaleY(.08); } }
    @keyframes draw { from { stroke-dashoffset: 340; } }
    @keyframes road { to { stroke-dashoffset: -28; } }
    @keyframes hook { to { transform: translateY(26px); } }
    @keyframes rise { from { opacity: 0; transform: translateY(16px); } }
    @keyframes shake { 25% { transform: translateX(-9px); } 75% { transform: translateX(9px); } }
    @media (max-width: 860px) {
      .lg { flex-direction: column; }
      aside { flex: none; min-width: 0; padding: 20px; text-align: center; }
      aside h1 { text-align: center; margin: 10px 0 0; font-size: 28px; }
      aside .sys { text-align: center; }
      aside ul, aside svg { display: none; }
      main { align-items: flex-start; }
      .card { padding: 18px; }
    }
    @media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }
  `,
})
export class LoginPage {
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly http = inject(HttpClient);
  readonly brand = inject(BrandService);
  readonly last = signal(readLast());
  username = this.last()?.username ?? ''; password = ''; otp = '';
  readonly needOtp = signal(false);
  readonly busy = signal(false);
  readonly show = signal(false);
  readonly caps = signal(false);
  readonly arabic = signal(false);
  readonly mood = signal<Mood>('idle');
  readonly error = signal(this.route.snapshot.queryParamMap.get('expired') ? 'انتهت الجلسة — سجّل الدخول مرة أخرى' : '');
  readonly night = hour >= 18 || hour < 6;
  readonly net = signal<'unknown' | 'up' | 'down'>('unknown');
  private readonly gaze = signal('');
  private readonly eng = viewChild<ElementRef<SVGElement>>('eng');

  constructor() {
    this.ping();
    const timer = setInterval(() => this.ping(), PING_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  /** الاسم الأول لصاحب الخانة لو هو آخر واحد دخل من الجهاز؛ «عبد الله» و«أبو بكر» اسم واحد */
  private firstName(): string {
    const u = this.last();
    if (!u || u.username !== this.username || u.name === u.roleLabel) return 'هندسة';
    const [a, b] = u.name.trim().split(/\s+/);
    return (a === 'عبد' || a === 'أبو') && b ? `${a} ${b}` : a || 'هندسة';
  }
  say(): string {
    return {
      idle: `${hour < 12 ? 'صباح الخير' : 'مساء الخير'} يا ${this.firstName()} 👋`, look: 'شايفك… كمّل 👀', cover: 'مش باصص، اكتب براحتك 🙈',
      peek: 'ببص من تحت لتحت 😄', sad: 'في حاجة غلط، جرّب تاني 😅', happy: 'أهلاً بيك، مكتبك جاهز 🎉', code: 'محتاج كود التحقق 🔐',
    }[this.mood()];
  }
  mouth(): string {
    return { sad: 'M86 144q14-11 28 0', happy: 'M79 133q21 4 42 0-4 24-21 24t-21-24z' }[this.mood() as 'sad' | 'happy'] ?? 'M84 137q16 13 32 0';
  }
  eyes(): string {
    if (this.mood() === 'look') return `translate(${Math.max(-4, 4 - this.username.length / 2)}px, 4px)`;
    if (this.mood() === 'peek') return 'translate(-3px, 2px)';
    return this.mood() === 'idle' ? this.gaze() : '';
  }
  follow(e: PointerEvent) {
    const box = this.eng()?.nativeElement.getBoundingClientRect();
    if (!box || this.mood() !== 'idle') return;
    const dx = e.clientX - box.x - box.width / 2, dy = e.clientY - box.y - box.height * 0.6;
    const d = Math.hypot(dx, dy) || 1, k = Math.min(4, d / 20);
    this.gaze.set(`translate(${((dx / d) * k).toFixed(1)}px, ${((dy / d) * k).toFixed(1)}px)`);
  }
  /** الخانة سابت التركيز: يرجع يتابع الماوس */
  rest() { if (['look', 'cover', 'peek'].includes(this.mood())) this.mood.set('idle'); }
  ping() {
    this.http.get('/api/health').pipe(timeout(5000)).subscribe({ next: () => this.net.set('up'), error: () => this.net.set('down') });
  }

  onUser() { this.mood.set('look'); }
  onPassword() { this.arabic.set(/[؀-ۿ]/.test(this.password)); this.mood.set(this.show() ? 'peek' : 'cover'); }
  toggleShow() { this.show.update((v) => !v); this.onPassword(); }
  checkCaps(e: Event) { if (e instanceof KeyboardEvent) this.caps.set(e.getModifierState('CapsLock')); }
  forget() {
    try { localStorage.removeItem(LAST_KEY); } catch { /* التخزين مقفول */ }
    this.last.set(null); this.username = ''; this.mood.set('idle');
  }
  private remember() {
    const me = this.session.me();
    if (!me) return;
    const u: LastUser = { username: me.username, name: me.name, roleLabel: me.roleLabel };
    try { localStorage.setItem(LAST_KEY, JSON.stringify(u)); } catch { /* التخزين مقفول */ }
  }

  async submit() {
    if (!this.username.trim() || !this.password) { this.error.set('اكتب اسم المستخدم وكلمة المرور'); return; }
    this.busy.set(true); this.error.set(''); this.mood.set('idle');
    try {
      await this.session.login(this.username.trim(), this.password, this.needOtp() ? this.otp.trim() : undefined);
      this.remember();
      this.mood.set('happy');
      // مهلة قصيرة لحركة البوابة؛ تتلغي لو الجهاز طالب تقليل الحركة
      if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) await new Promise((r) => setTimeout(r, DOOR_MS));
      await this.router.navigateByUrl(this.route.snapshot.queryParamMap.get('next') || '/');
    } catch (e) {
      const code = errorCode(e);
      if (code === 'OTP_REQUIRED' || code === 'OTP_INVALID') {
        this.needOtp.set(true); this.otp = '';
        this.mood.set(code === 'OTP_REQUIRED' ? 'code' : 'sad');
        this.error.set(code === 'OTP_REQUIRED' ? 'أدخل كود التحقق من تطبيق المصادقة على موبايلك' : errorMessage(e));
      } else { this.mood.set('sad'); this.error.set(errorMessage(e, 'تعذر تسجيل الدخول')); this.password = ''; }
    } finally { this.busy.set(false); }
  }
}
