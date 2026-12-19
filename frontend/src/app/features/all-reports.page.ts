import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { SessionService } from '../core/session.service';

interface Rep { label: string; desc: string; path: string; icon: string; page?: string; admin?: boolean }
interface Sec { id: string; label: string; icon: string; reps: Rep[] }

/** كل تقارير النظام في مكان واحد (D5): بتتجمّع بالقسم، وكل مستخدم بيشوف بس اللي صلاحيته تسمح بيها (السيرفر هو اللي بيفرض). */
export const ALL_REPORTS: Sec[] = [
  { id: 'projects', label: 'المشاريع والعملاء', icon: '🏗️', reps: [
    { label: 'تقرير المشاريع', desc: 'الموقف والتنفيذ والتأخير والتكلفة والميزانية والربحية لكل مشروع', path: '/reports/projects', icon: '📊', page: 'projects' },
    { label: 'تقارير العملاء والمشاريع', desc: 'العملاء والعقود والمستخلصات والتحصيلات والمقايسات', path: '/client-reports', icon: '🧾', page: 'clients.reports' },
    { label: 'المقارنة وربط السلاسل', desc: 'مقارنة المقايسة بالعقد والحصر والمستخلصات', path: '/client-comparison', icon: '⚖️', page: 'clients.comparison' },
    { label: 'المواقع (قبل المشروع)', desc: 'مواقع وفرص بحالاتها وتحويلها لمشاريع', path: '/sites', icon: '📍', page: 'projects' },
  ] },
  { id: 'suppliers', label: 'الموردين', icon: '🚚', reps: [
    { label: 'تقرير الموردين', desc: 'الرصيد وأعمار الفواتير المفتوحة وحركة الفترة لكل مورد', path: '/reports/suppliers', icon: '📈', page: 'ledger.reports' },
    { label: 'تقارير الموردين الدورية', desc: 'تقارير ربع سنوية وإشعارات الخصم والمرتجعات', path: '/supplier-reports', icon: '🗓️', page: 'ledger.reports' },
  ] },
  { id: 'hr', label: 'الموارد البشرية والعمالة', icon: '👷', reps: [
    { label: 'تقارير الموارد البشرية', desc: 'الأقسام والحضور والإجازات والأوراق الناقصة', path: '/hr-reports', icon: '🧑‍💼', page: 'reports' },
    { label: 'تقرير العمالة', desc: 'الحضور والأجر في الفترة والمستحق والمصروف والرصيد', path: '/reports/labor', icon: '🛠️', page: 'workers' },
    { label: 'تقرير المعدات', desc: 'الحالة وأيام وساعات التشغيل والوقود والتكلفة لكل معدة', path: '/reports/equipment', icon: '🚜', page: 'equipment' },
  ] },
  { id: 'wh', label: 'المخازن', icon: '📦', reps: [
    { label: 'تقارير المخازن', desc: 'الرصيد والحد الأدنى وحركة الفترة لكل صنف ومخزن', path: '/reports/warehouses', icon: '🏬', page: 'warehouses.reports' },
  ] },
  { id: 'fin', label: 'الحسابات والمالية', icon: '💰', reps: [
    { label: 'تقارير الحسابات', desc: 'المصروفات والإيرادات والضرائب', path: '/accounts-reports', icon: '🧮', page: 'accounts.reports' },
    { label: 'القوائم والتقارير المالية', desc: 'ميزان المراجعة وقائمة الدخل والميزانية', path: '/accounting/reports', icon: '📑', page: 'gl.reports' },
    { label: 'كشوف الحسابات', desc: 'كشف حساب أي طرف: مورد، عميل، مقاول، مشرف، عامل، معدة، حساب أستاذ', path: '/account-statements', icon: '📄', page: 'reports.statements' },
    { label: 'مطابقة الحسابات', desc: 'مطابقة الأستاذ مع الدفاتر الفرعية', path: '/accounting/reconciliation', icon: '🔍', page: 'gl.reconciliation' },
  ] },
  { id: 'sys', label: 'الرقابة', icon: '🛡️', reps: [
    { label: 'سجل التدقيق', desc: 'مين عمل إيه وإمتى (للمدير بس)', path: '/reports/audit', icon: '🕵️', admin: true },
    { label: 'مركز التنبيهات', desc: 'الميزانية والمستحقات القديمة والاعتمادات المتأخرة', path: '/alerts', icon: '🔔' },
  ] },
];

@Component({
  selector: 'app-all-reports',
  imports: [FormsModule, RouterLink],
  template: `
    <div class="page" id="allReportsPage">
      <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:12px;">
        <div><h2 class="page-title" style="margin:0;">📚 التقارير الشاملة</h2><p class="page-sub" style="margin:4px 0 0;">كل تقارير النظام في مكان واحد — بحسب صلاحياتك</p></div>
        <input type="search" class="input" id="arSearch" placeholder="ابحث عن تقرير…" [(ngModel)]="q" (ngModelChange)="query.set($event)" style="max-width:280px;align-self:center;" />
      </div>
      @if (favs().length && !query()) {
        <div class="section-title" data-sec="fav">⭐ المفضلة</div>
        <div class="cat-grid" id="arFavs" style="margin-bottom:14px;">
          @for (r of favs(); track r.path) {
            <a class="cat-card ar-card" [routerLink]="r.path" [attr.data-path]="r.path" style="text-decoration:none;color:inherit;"><div class="cname">{{ r.icon }} {{ r.label }}</div></a>
          }
        </div>
      }
      @for (s of visible(); track s.id) {
        <div class="section-title" [attr.data-sec]="s.id">{{ s.icon }} {{ s.label }}</div>
        <div class="cat-grid" style="margin-bottom:14px;">
          @for (r of s.reps; track r.path) {
            <a class="cat-card ar-card" [routerLink]="r.path" [attr.data-path]="r.path" style="text-decoration:none;color:inherit;position:relative;">
              <button type="button" class="ar-star" [attr.data-star]="r.path" [attr.aria-pressed]="isFav(r.path)" [title]="isFav(r.path) ? 'شيل من المفضلة' : 'ضيف للمفضلة'" (click)="toggleFav($event, r.path)" style="position:absolute;inset-block-start:6px;inset-inline-end:8px;background:none;border:0;cursor:pointer;font-size:16px;">{{ isFav(r.path) ? '⭐' : '☆' }}</button>
              <div class="cname">{{ r.icon }} {{ r.label }}</div>
              <div class="cinfo"><span>{{ r.desc }}</span></div>
            </a>
          }
        </div>
      } @empty {
        <p id="arEmpty" style="color:var(--ink-soft);">{{ query() ? 'مفيش تقرير مطابق للبحث' : 'مفيش تقارير متاحة لصلاحياتك' }}</p>
      }
    </div>`,
})
export class AllReportsPage {
  private readonly session = inject(SessionService);
  q = ''; readonly query = signal('');
  /** المفضلة محفوظة في المتصفح ده بس (مش على السيرفر) */
  private readonly favSet = signal<string[]>(this.loadFavs());
  private loadFavs(): string[] { try { const v = JSON.parse(localStorage.getItem('arFav') ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; } }
  isFav(p: string) { return this.favSet().includes(p); }
  toggleFav(ev: Event, p: string) {
    ev.preventDefault(); ev.stopPropagation();
    const n = this.isFav(p) ? this.favSet().filter((x) => x !== p) : [...this.favSet(), p];
    this.favSet.set(n); try { localStorage.setItem('arFav', JSON.stringify(n)); } catch { /* */ }
  }
  readonly favs = computed(() => { const all = ALL_REPORTS.flatMap((s) => s.reps).filter((r) => this.allowed(r)); return this.favSet().map((p) => all.find((r) => r.path === p)).filter((r): r is Rep => !!r); });
  private readonly norm = (v: string) => v.toLowerCase().replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
  private allowed(r: Rep) {
    if (r.admin) return this.session.me()?.role === 'admin';
    return !r.page || this.session.can(r.page);
  }
  readonly visible = computed(() => {
    const n = this.norm(this.query().trim());
    return ALL_REPORTS.map((s) => ({ ...s, reps: s.reps.filter((r) => this.allowed(r) && (!n || this.norm(`${r.label} ${r.desc} ${s.label}`).includes(n))) })).filter((s) => s.reps.length);
  });
}
