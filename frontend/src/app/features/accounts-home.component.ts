import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, input, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { formatCostShort } from '../core/money';
import { NavService } from '../core/nav.service';
import { SessionService } from '../core/session.service';
import { SECTION_LOOK } from './board-look';
import { Board, BoardsComponent } from './boards.component';

/* eslint-disable @typescript-eslint/no-explicit-any */
type R = any;
/** [المسار، مفتاح الصلاحية، الاسم] */
type Link = [string, string, string];
interface Screen { id: string; icon: string; title: string; sub: string; links: Link[]; count?: [page: string, unit: string] }

const SETTINGS: Link[] = [['/accounting/accounts', 'gl.accounts', '📚 دليل الحسابات'], ['/accounting/cost-centers', 'gl.costCenters', '🎯 مراكز التكلفة'], ['/accounting/periods', 'gl.periods', '🗓️ الفترات المالية والإقفال']];
/** 9 شاشات. `count`: العدد من أعداد لوحات الأقسام (نفس الطلب، من غير طلب زيادة) */
const SCREENS: Screen[] = [
  { id: 'expenses', icon: '💸', title: 'المصروفات العمومية والإدارية', sub: 'مصروفات الشركة والإدارة: تسجيل واعتماد وسداد', links: [['/expenses', 'expenses', 'المصروفات']], count: ['expenses', 'مصروف'] },
  { id: 'banks', icon: '🏦', title: 'الخزائن والبنوك والشيكات', sub: 'الأرصدة والسندات والشيكات والتحويلات', links: [['/hub/banks', 'hub.banks', 'الخزاين والبنوك']] },
  { id: 'parties', icon: '⚖️', title: 'الذمم (لنا وعلينا)', sub: 'حسابات العملاء والموردين والمستحقات', links: [['/receivables', 'gl.openItems', 'الذمم وأعمارها'], ['/client-accounts', 'clients.accounts', 'حسابات العملاء'], ['/suppliers', 'ledger.suppliers', 'الموردين'], ['/hub/payments', 'hub.payments', 'المستحقات']] },
  { id: 'costs', icon: '🧮', title: 'تكاليف المشروعات والتشغيل والعُهد', sub: 'تكاليف المواقع والمعدات وعُهد المشرفين', links: [['/costs', 'costs', 'التكاليف والعُهد']], count: ['costs', 'تكلفة'] },
  { id: 'revenue', icon: '📥', title: 'الإيرادات والفوترة', sub: 'المستخلصات والتحصيل', links: [['/revenue', 'hub.revenue', 'الإيرادات']], count: ['clients.invoices', 'مستخلص'] },
  { id: 'assets', icon: '🛡️', title: 'الأصول الثابتة وخطابات الضمان', sub: 'سجل الأصول والإهلاك الشهري، وخطابات الضمان الصادرة والواردة', links: [['/accounting/assets', 'hub.assets', 'الأصول وخطابات الضمان']], count: ['clients.guarantees', 'خطاب صادر'] },
  { id: 'journals', icon: '✍️', title: 'القيود اليومية', sub: 'القيود اليدوية وقيود المستندات', links: [['/accounting/journals', 'gl.journals', 'القيود']] },
  { id: 'ledger', icon: '📚', title: 'الدفتر وميزان المراجعة', sub: 'كشف الحساب والميزان والمطابقة', links: [['/hub/ledger', 'hub.ledger', 'الدفتر العام'], ['/accounting/reports', 'gl.reports', 'دفتر الأستاذ والميزان']] },
  { id: 'statements', icon: '📑', title: 'القوائم المالية والمركز المالي', sub: 'الدخل والميزانية والتدفقات النقدية والمركز المالي', links: [['/accounting/statements', 'gl.statements', 'القوائم المالية']] },
];

/** الصفحة الرئيسية لقسم المحاسبة: إعدادات فوق، 4 أرقام من السيرفر، تنبيه غير المرحّل، وبعدها 9 شاشات */
@Component({
  selector: 'app-accounts-home',
  imports: [RouterLink, BoardsComponent],
  styles: [`
    .ah-bar { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0; }
    .ah-nums { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px; margin-bottom: 12px; }
    .ah-alert { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 12px; }
  `],
  template: `
    <app-boards [icon]="look[0]" heading="المحاسبة والحسابات" [sub]="look[1]" [boards]="boards()">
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
          <span><strong>{{ d.unposted.count }} مستند معتمد من غير قيد مرحَّل</strong> — الأرقام فوق ناقصاهم ({{ unpostedText() }})</span>
          @if (canPost) { <a class="btn btn-primary btn-sm" id="ahPostLink" routerLink="/accounting/posting">راجع المستندات المتخطّاة ←</a> }
        </div>
      }
    }
    @if (error()) { <div class="alert alert-danger" id="ahError">{{ error() }}</div> }
    </app-boards>`,
})
export class AccountsHomeComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly session = inject(SessionService);
  private readonly nav = inject(NavService);
  readonly counts = input<Record<string, number>>({});
  readonly look = SECTION_LOOK['accounts'];
  readonly money = formatCostShort;
  readonly d = signal<R>(null);
  readonly error = signal('');
  readonly settings = SETTINGS.filter((l) => this.session.can(l[1], 'view'));
  readonly canPost = this.session.can('gl.posting', 'view');
  /** نفس ظهور القايمة: صفحات القسم من NavService، والباقي بصلاحية الصفحة */
  private readonly allowed = computed(() => {
    const s = this.nav.sections().find((x) => x.id === 'accounts');
    return new Set(s ? this.nav.pagesOf(s).map((p) => p.key) : []);
  });
  readonly boards = computed(() => {
    const ok = this.allowed(), n = this.counts();
    return SCREENS.flatMap((s): Board[] => {
      const links = s.links.filter((l) => ok.has(l[1]) || this.nav.visible(l[1]));
      if (!links.length) return [];
      return [{ key: s.id, icon: s.icon, label: s.title, sub: s.sub, path: links[0][0], count: s.count && n[s.count[0]], unit: s.count?.[1],
        chips: links.length > 1 ? links.map((l) => ({ key: l[1], label: l[2], path: l[0], count: n[l[1]] })) : [] }];
    });
  });
  readonly unpostedText = computed(() => (this.d()?.unposted.types ?? []).map((t: R) => `${t.label}: ${t.count}`).join('، '));

  async ngOnInit() {
    if (!this.session.can('gl.reports', 'view')) return;
    try { this.d.set(await firstValueFrom(this.http.get<R>('/api/v1/gl/accounts-home'))); }
    catch { this.error.set('تعذر تحميل أرقام المحاسبة — حدّث الصفحة'); }
  }
}
