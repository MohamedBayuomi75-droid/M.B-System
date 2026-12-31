import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { DmyPipe } from '../core/display.pipes';
import { fmtStamp } from '../core/legacy-format';
import { errorMessage } from '../core/session.service';
import { LegacyToast } from './legacy-toast';

interface Series { label: string; pattern: string; example: string; gapless: boolean; counters: { scope: string; year: string | null; last: number }[] }
interface Status {
  version: string; canBackup: boolean;
  backup: { automatic: boolean; state: string | null; checkedAt: string | null; problems: string[]; lastFull: string | null; lastRestoreTest: string | null; manual: { at: string; by: string | null; rows: number } | null };
  constants: { openingDate: string | null; fiscalYear: { year: number; start: string; end: string; closedPeriods: number; periods: number; current: boolean } | null; currency: string };
  numbering: { series: Series[]; other: { scope: string; last: number }[] };
}
interface Audit { checked: number; gaps: number; rows: { scope: string; label: string; year: string | null; missing: number[] }[] }

/** «حالة النظام والنسخ الاحتياطي»: قراية بس، ومعاها النسخة اليدوية المشفّرة وفحص فجوات الترقيم */
@Component({
  selector: 'app-controls-system',
  imports: [FormsModule, RouterLink, DmyPipe],
  template: `
    @if (error()) { <div class="err" role="alert" id="ctlError">{{ error() }}</div> }
    @if (s(); as d) {
      <div class="settings-card" id="backupCard">
        <div class="section-title" style="margin-top:0;">النسخ الاحتياطي</div>
        <div class="sys-facts">
          <div id="bkState" [attr.data-state]="d.backup.automatic ? d.backup.state : 'off'"><span>النسخ التلقائي</span><b>{{ !d.backup.automatic ? 'مش متفعّل على الجهاز ده' : d.backup.state === 'ok' ? 'شغّال' : 'محتاج تدخّل' }}</b></div>
          <div id="bkFull"><span>آخر نسخة كاملة تلقائية</span><b>{{ stamp(d.backup.lastFull) }}</b></div>
          <div id="bkTest"><span>آخر اختبار استرجاع</span><b>{{ stamp(d.backup.lastRestoreTest) }}</b></div>
          <div id="bkManual"><span>آخر نسخة يدوية</span><b>{{ d.backup.manual ? stamp(d.backup.manual.at) : '—' }}</b>@if (d.backup.manual?.by; as by) { <small>{{ by }}</small> }</div>
        </div>
        @if (d.backup.problems.length) { <div class="alert alert-danger" id="bkProblems" role="alert">@for (p of d.backup.problems; track p) { <div>{{ p }}</div> }</div> }
        @if (d.canBackup) { <div class="btn-row" style="margin-top:14px;"><button type="button" class="btn btn-primary" id="btnBackup" [disabled]="busy()" (click)="bk = { a: '', b: '' }; bkError.set(''); asking.set(true)">إنشاء نسخة الآن</button></div> }
      </div>

      <div class="settings-card" id="constCard">
        <div class="section-title" style="margin-top:0;">ثوابت البرنامج</div>
        <div class="sys-facts">
          <div id="cOpening"><span>تاريخ أول المدة</span><b>{{ d.constants.openingDate ? (d.constants.openingDate | dmy) : 'لسه مااترحّلش' }}</b></div>
          <div id="cYear"><span>السنة المالية</span><b>{{ d.constants.fiscalYear?.year ?? 'مفيش سنة' }}</b>@if (d.constants.fiscalYear; as y) { <small>{{ y.closedPeriods === y.periods ? 'مقفولة' : 'مفتوحة' }}، مقفول {{ y.closedPeriods }} من {{ y.periods }} شهر</small> }</div>
          <div id="cCurrency"><span>العملة</span><b>{{ d.constants.currency }}</b></div>
          <div><span>إصدار البرنامج</span><b dir="ltr">{{ d.version }}</b></div>
        </div>
        <div class="btn-row" style="margin-top:14px;"><a class="btn btn-outline" id="lnkPeriods" routerLink="/accounting/periods">الفترات المالية</a><a class="btn btn-outline" id="lnkOpening" routerLink="/accounting/opening">الأرصدة الافتتاحية</a></div>
      </div>

      <div class="settings-card" id="numCard">
        <div class="section-title" style="margin-top:0;">ترقيم المستندات</div>
        <div class="btn-row" style="margin-bottom:12px;"><button type="button" class="btn btn-outline" id="btnGaps" [disabled]="busy()" (click)="audit()">فحص فجوات الترقيم</button></div>
        @if (gaps(); as g) {
          <div class="alert" [class.alert-success]="!g.gaps" [class.alert-danger]="g.gaps" id="gapsResult" [attr.data-gaps]="g.gaps" role="status">
            @if (!g.gaps) { الترقيم سليم: اتفحص {{ g.checked }} عدّاد ومفيش رقم ناقص. }
            @else { @for (r of missing(); track r.scope) { <div>{{ r.label }}{{ r.year ? ' ' + r.year : '' }}: ناقص {{ r.missing.slice(0, 20).join('، ') }}{{ r.missing.length > 20 ? ' وغيرهم' : '' }}</div> } }
          </div>
        }
        <div class="table-wrap">
          <table class="data-table" id="numTable">
            <thead><tr><th>المستند</th><th>الشكل</th><th>مثال</th><th>آخر رقم</th><th>من غير فجوات</th></tr></thead>
            <tbody>
              @for (x of d.numbering.series; track $index) { <tr><td>{{ x.label }}</td><td><bdi dir="ltr">{{ x.pattern }}</bdi></td><td><bdi dir="ltr">{{ x.example }}</bdi></td><td>{{ lastOf(x) }}</td><td>{{ x.gapless ? 'أيوه' : 'لأ' }}</td></tr> }
              @for (x of d.numbering.other; track x.scope) { <tr><td>عدّاد تاني</td><td><bdi dir="ltr">{{ x.scope }}</bdi></td><td>—</td><td>{{ x.last }}</td><td>—</td></tr> }
            </tbody>
          </table>
        </div>
      </div>
    } @else if (!error()) { <p>جاري التحميل…</p> }

    @if (asking()) {
      <div class="modal-overlay arc-modal" id="backupModal">
        <form class="modal arc-narrow" id="backupForm" (ngSubmit)="backup()">
          <div class="modal-header"><h3>إنشاء نسخة احتياطية الآن</h3><button type="button" class="modal-close" aria-label="إغلاق" (click)="asking.set(false)">×</button></div>
          <div class="modal-body">
            <p style="margin:0 0 12px;">هينزل ملف واحد مشفّر فيه كل بيانات البرنامج والمرفقات. اختار كلمة مرور للملف واحفظها في مكان أمين: من غيرها الملف مابيتفتحش، والبرنامج مابيحتفظش بيها.</p>
            <label>كلمة مرور الملف (12 حرف على الأقل) *<input class="input" id="bkPass" name="bkPass" type="password" autocomplete="new-password" [(ngModel)]="bk.a" /></label>
            <label style="display:block;margin-top:12px;">كلمة المرور تاني *<input class="input" id="bkPass2" name="bkPass2" type="password" autocomplete="new-password" [(ngModel)]="bk.b" /></label>
            @if (bkError()) { <div class="err" role="alert" id="bkError">{{ bkError() }}</div> }
          </div>
          <div class="modal-footer"><button type="submit" class="btn btn-primary" id="bkGo" [disabled]="busy()">{{ busy() ? 'جاري التجهيز…' : 'إنشاء وتنزيل' }}</button></div>
        </form>
      </div>
    }`,
})
export class ControlsSystemComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly toast = new LegacyToast();
  readonly s = signal<Status | null>(null); readonly gaps = signal<Audit | null>(null);
  readonly busy = signal(false); readonly error = signal(''); readonly asking = signal(false); readonly bkError = signal('');
  bk = { a: '', b: '' };
  readonly missing = computed(() => (this.gaps()?.rows ?? []).filter((r) => r.missing.length));
  readonly stamp = (v: string | null) => (v ? fmtStamp(v) || '—' : '—');
  ngOnInit() { void this.load(); }
  async load() { try { this.s.set(await firstValueFrom(this.http.get<Status>('/api/v1/system/status'))); } catch (e) { this.error.set(errorMessage(e, 'تعذر تحميل حالة النظام')); } }
  lastOf(x: Series) { return x.counters.map((c) => (c.year ? `${c.last} (${c.year})` : String(c.last))).join('، ') || 'لسه مابدأش'; }
  async audit() {
    this.busy.set(true); this.error.set('');
    try { this.gaps.set(await firstValueFrom(this.http.get<Audit>('/api/v1/system/numbering/audit'))); } catch (e) { this.error.set(errorMessage(e, 'تعذر فحص الترقيم')); } finally { this.busy.set(false); }
  }
  async backup() {
    if (this.bk.a.length < 12) { this.bkError.set('كلمة مرور الملف 12 حرف على الأقل'); return; }
    if (this.bk.a !== this.bk.b) { this.bkError.set('الكلمتين مش زي بعض'); return; }
    this.busy.set(true); this.bkError.set('');
    try {
      const r = await firstValueFrom(this.http.post('/api/v1/system/backup', { password: this.bk.a }, { responseType: 'blob', observe: 'response' }));
      const url = URL.createObjectURL(r.body!), a = document.createElement('a');
      a.href = url; a.download = r.headers.get('Content-Disposition')?.match(/filename="?([^";]+)/)?.[1] ?? 'M.B-System.mbbak';
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
      this.asking.set(false); this.toast.show('النسخة نزلت. احفظها على فلاشة أو جهاز تاني، ومعاها كلمة مرورها', 7000); await this.load();
    } catch (e) { this.bkError.set(await this.blobMessage(e)); } finally { this.bk = { a: '', b: '' }; this.busy.set(false); }
  }
  /** رد الغلط راجع ملف لأن الطلب نفسه بينزّل ملف: بنقرا الرسالة من جواه */
  private async blobMessage(e: unknown): Promise<string> {
    const body = (e as { error?: unknown }).error;
    if (body instanceof Blob) { try { const m = JSON.parse(await body.text()).message; if (m) return Array.isArray(m) ? m.join('، ') : String(m); } catch { /* مش JSON */ } }
    return errorMessage(e, 'تعذر إنشاء النسخة');
  }
}
