import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { NavService } from '../core/nav.service';
import { SessionService } from '../core/session.service';
import { money } from './supplier-extras.shared';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;
/** [المسار، مفتاح الصلاحية، الاسم] */
type Link = [string, string, string];
interface Screen { id: string; icon: string; title: string; sub: string; links: Link[]; note?: string }

const SETTINGS: Link[] = [['/accounting/accounts', 'gl.accounts', '📚 دليل الحسابات'], ['/accounting/cost-centers', 'gl.costCenters', '🎯 مراكز التكلفة'], ['/accounting/periods', 'gl.periods', '🗓️ الفترات المالية والإقفال']];
/** 9 شاشات في 3 صفوف. اللي شاشته الموحّدة لسه ماتبنتش بيودّي للصفحات الموجودة */
const ROWS: Screen[][] = [
  [
    { id: 'expenses', icon: '💸', title: 'المصروفات العمومية والإدارية', sub: 'مصروفات الشركة والإدارة: تسجيل واعتماد وسداد', links: [['/expenses', 'expenses', 'المصروفات']] },
    { id: 'banks', icon: '🏦', title: 'الخزائن والبنوك والشيكات', sub: 'الأرصدة والسندات والشيكات والتحويلات', links: [['/hub/banks', 'hub.banks', 'الخزاين والبنوك']] },
    { id: 'parties', icon: '⚖️', title: 'الذمم (لنا وعلينا)', sub: 'حسابات العملاء والموردين والمستحقات', links: [['/receivables', 'gl.reports', 'الذمم وأعمارها'], ['/client-accounts', 'clients.accounts', 'حسابات العملاء'], ['/suppliers', 'ledger.suppliers', 'الموردين'], ['/hub/payments', 'hub.payments', 'المستحقات']] },
  ],
  [
    { id: 'costs', icon: '🧮', title: 'تكاليف المشاريع والعُهد', sub: 'تكاليف المواقع والمعدات وعُهد المشرفين', links: [['/costs', 'costs', 'التكاليف والعُهد']] },
    { id: 'revenue', icon: '📥', title: 'الإيرادات والفوترة', sub: 'المستخلصات والتحصيل', links: [['/revenue', 'hub.revenue', 'الإيرادات']] },
    { id: 'assets', icon: '🛡️', title: 'الأصول الثابتة وخطابات الضمان', sub: 'خطابات الضمان وتأمينات العقود', links: [['/client-guarantees', 'clients.guarantees', 'خطابات الضمان']], note: 'سجل الأصول الثابتة والإهلاك لسه ما اتبناش' },
  ],
  [
    { id: 'journals', icon: '✍️', title: 'القيود اليومية', sub: 'القيود اليدوية والترحيل من المستندات', links: [['/accounting/journals', 'gl.journals', 'القيود'], ['/accounting/posting', 'gl.posting', 'الترحيل']] },
    { id: 'ledger', icon: '📚', title: 'الدفتر وميزان المراجعة', sub: 'كشف الحساب والميزان والمطابقة', links: [['/hub/ledger', 'hub.ledger', 'الدفتر العام'], ['/accounting/reports', 'gl.reports', 'ميزان المراجعة']] },
    { id: 'statements', icon: '📑', title: 'القوائم المالية والمركز المالي', sub: 'الدخل والميزانية والمركز المالي', links: [['/accounting/statements', 'gl.statements', 'القوائم المالية'], ['/financial-position', 'gl.position', 'المركز المالي']] },
  ],
];

/** الصفحة الرئيسية لقسم المحاسبة: إعدادات فوق، 4 أرقام من السيرفر، تنبيه غير المرحّل، وبعدها 9 شاشات */
@Component({
  selector: 'app-accounts-home',
  imports: [RouterLink],
  styles: [`
    .ah-bar { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0; }
    .ah-nums { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px; margin-bottom: 12px; }
    .ah-alert { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 12px; }
    .ah-row { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin-bottom: 12px; }
    .ah-card { display: flex; flex-direction: column; gap: 6px; padding: 14px; background: #fffdf8; border: 1px solid #d8cdb4; border-radius: 12px; }
    .ah-card h3 { margin: 0; font-size: 15px; }
    .ah-card h3 a { color: inherit; text-decoration: none; }
    .ah-card small { color: var(--ink-soft); }
    .ah-links { display: flex; flex-wrap: wrap; gap: 6px; margin-top: auto; }
    @media (max-width: 900px) { .ah-row { grid-template-columns: 1fr; } }
  `],
  template: `
    @if (settings.length) {
      <div class="ah-bar" id="ahSettings">@for (l of settings; track l[0]) { <a class="btn btn-outline btn-sm" [routerLink]="l[0]">{{ l[2] }}</a> }</div>
    }
    @if (d(); as d) {
      <div class="ah-nums" id="ahNumbers">
        <div class="stat-card" data-num="cash"><div class="num" [title]="d.cash">{{ money(d.cash) }}</div><div class="lbl">إجمالي النقدية (خزائن وبنوك)</div></div>
        <div class="stat-card" data-num="receivable"><div class="num" [title]="d.receivable">{{ money(d.receivable) }}</div><div class="lbl">مستحق لنا</div></div>
        <div class="stat-card debt" data-num="payable"><div class="num" [title]="d.payable">{{ money(d.payable) }}</div><div class="lbl">مستحق علينا</div></div>
        <div class="stat-card" data-num="net"><div class="num" [title]="d.month.net">{{ money(d.month.net) }}</div><div class="lbl">صافي نتيجة الشهر</div></div>
      </div>
      <p class="page-sub" style="margin:0 0 10px;">الأرقام من القيود المرحَّلة بس. صافي الشهر = إيراد {{ money(d.month.revenue) }} − تكلفة {{ money(d.month.cost) }} − مصروف {{ money(d.month.expense) }}</p>
      @if (d.unposted.count) {
        <div class="alert alert-danger ah-alert" id="ahUnposted">
          <span><strong>{{ d.unposted.count }} مستند معتمد لسه مش مرحَّل</strong> — الأرقام فوق ناقصاهم ({{ unpostedText() }})</span>
          @if (canPost) { <a class="btn btn-primary btn-sm" id="ahPostLink" routerLink="/accounting/posting">ترحيل المستندات ←</a> }
        </div>
      }
    }
    @if (error()) { <div class="alert alert-danger" id="ahError">{{ error() }}</div> }
    <div id="sectionBoards">
      @for (row of rows(); track $index) {
        <div class="ah-row">
          @for (s of row; track s.id) {
            <div class="ah-card" [attr.data-screen]="s.id">
              <h3><a [routerLink]="s.links[0][0]">{{ s.icon }} {{ s.title }}</a></h3>
              <small>{{ s.sub }}</small>
              @if (s.note) { <small>{{ s.note }}</small> }
              <div class="ah-links">@for (l of s.links; track l[0]) { <a class="btn btn-outline btn-sm" [routerLink]="l[0]">{{ l[2] }}</a> }</div>
            </div>
          }
        </div>
      }
    </div>`,
})
export class AccountsHomeComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  private readonly nav = inject(NavService);
  readonly money = money;
  readonly d = signal<R>(null);
  readonly error = signal('');
  readonly settings = SETTINGS.filter((l) => this.session.can(l[1], 'view'));
  readonly canPost = this.session.can('gl.posting', 'view');
  /** نفس ظهور القايمة: صفحات القسم من NavService، والباقي بصلاحية الصفحة */
  private readonly allowed = computed(() => {
    const s = this.nav.sections().find((x) => x.id === 'accounts');
    return new Set(s ? this.nav.pagesOf(s).map((p) => p.key) : []);
  });
  readonly rows = computed(() => {
    const ok = this.allowed();
    return ROWS.map((row) => row.map((s) => ({ ...s, links: s.links.filter((l) => ok.has(l[1]) || this.session.can(l[1], 'view')) })).filter((s) => s.links.length)).filter((row) => row.length);
  });
  readonly unpostedText = computed(() => (this.d()?.unposted.types ?? []).map((t: R) => `${t.label}: ${t.count}`).join('، '));

  async ngOnInit() {
    if (!this.session.can('gl.reports', 'view')) return;
    try { this.d.set(await firstValueFrom(this.http.get<R>('/api/v1/gl/accounts-home'))); }
    catch { this.error.set('تعذر تحميل أرقام المحاسبة — حدّث الصفحة'); }
  }
}
