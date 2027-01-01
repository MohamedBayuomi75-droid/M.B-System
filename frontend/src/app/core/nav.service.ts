import { computed, inject, Injectable } from '@angular/core';
import type { DocLink } from './doc-links';
import { LegacyNavSection } from './legacy-nav';
import { hubOfPage } from './hubs';
import { NAV_SECTIONS } from './nav-sections';
import { PAGE_ROUTES } from './page-routes';
import { SessionService } from './session.service';

export interface NavLink { key: string; label: string; path?: string }
/** صفحات Angular الجديدة اللي مالهاش مقابل في الواجهة القديمة ← القسم اللي بتظهر فيه */
export const EXTRA_PAGES: { id: string; section: string; label: string; path: string; key: string; show: 'all' | 'finance' }[] = [
  { id: 'navControls', section: 'settings', label: 'الضوابط والنظام', path: '/controls', key: '', show: 'finance' },
  { id: 'navJobTitles', section: 'hr', label: 'الوظائف', path: '/job-titles', key: 'departments', show: 'all' },
];
/** معرّفات ثابتة للوحات (للاختبارات) */
const PAGE_IDS: Record<string, string> = { '/projects': 'navProjects', '/workers': 'navWorkers', '/supervisors': 'navSupervisors', '/drivers': 'navDrivers', '/employees': 'navEmployees', '/leaves': 'navLeaves' };

/** أقسام البرنامج وصفحات كل قسم حسب صلاحيات المستخدم — للهيدر ولصفحة لوحات القسم */
@Injectable({ providedIn: 'root' })
export class NavService {
  private readonly session = inject(SessionService);
  /** `permission`: مدخل قايمة تاني لنفس الصفحة بنفس صلاحيتها (مستخلصات مقاولي الباطن) */
  visible(key: string) {
    const r = PAGE_ROUTES.find((p) => p.key === key);
    if (r?.anyOf) return !!this.session.me() && r.anyOf.some((k) => this.session.can(k, 'view'));
    return !!this.session.me() && this.session.can(r?.permission ?? key, 'view');
  }
  /** المستخدم يقدر يفتح المسار ده؟ اللي مالوش سطر في الجدول (زي /warehouses/supply) بصلاحية أقرب صفحة فوقه */
  canOpen(path: string): boolean {
    const r = PAGE_ROUTES.filter((p) => p.path === path || path.startsWith(p.path + '/')).reduce<(typeof PAGE_ROUTES)[number] | null>((best, p) => (best && best.path!.length >= p.path!.length ? best : p), null);
    return !!r && this.visible(r.key);
  }
  /** رابط مستند: بصفحته، واللي مكانه «الذمم والمدفوعات» بأي صفحة من صفحاته هو (المسار نفسه مفتوح لناس أكتر) */
  canFollow(link: DocLink): boolean { return link.pages ? link.pages.some((k) => this.visible(k)) : this.canOpen(link.path); }
  /** الشاشة اللي الصفحة دي جواها (لتمييز القسم الحالي) */
  hubKeyOf(page: string | undefined): string | undefined { return page ? hubOfPage(page) : undefined; }
  finance() { const m = this.session.me(); return !!(m?.permissions?.manageUsers || m?.docActions?.approve || m?.role === 'financeManager'); }

  private link(key: string, label: string): NavLink | null {
    const a = PAGE_ROUTES.find((p) => p.key === key && p.target === 'angular' && !p.pilot);
    return a ? { key, label, path: a.path } : null;
  }
  pagesOf(s: LegacyNavSection): NavLink[] {
    const admin = !!this.session.me()?.permissions?.manageUsers;
    const adminOnly = (k: string) => PAGE_ROUTES.some((p) => p.key === k && p.target === 'angular' && p.manageUsers);
    const pages = s.pages.filter(([k]) => k !== 'hrHome' && this.visible(k) && (admin || !adminOnly(k))).map(([k, l]) => this.link(k, l)).filter((x): x is NavLink => !!x);
    const extra = EXTRA_PAGES.filter((x) => x.section === s.id && (x.show === 'finance' ? this.finance() : this.visible(x.key))).map((x) => ({ key: x.key, label: x.label, path: x.path }));
    return [...pages, ...extra];
  }
  readonly sections = computed(() => (this.session.me() ? NAV_SECTIONS.filter((s) => s.pages.some(([k]) => this.visible(k)) || (s.id === 'settings' && this.finance()) || (s.id === 'hr' && this.visible('departments'))) : []));
  /** زر القسم: أكتر من صفحة = لوحات القسم، وصفحة واحدة = تفتح على طول */
  sectionLink(s: LegacyNavSection): NavLink {
    const pages = this.pagesOf(s);
    if (pages.length > 1 || (s.id === 'archive' && pages.length)) { // الأرشيف: اللوحة فيها البحث المركزي حتى لو قسم واحد
      if (s.id === 'hr') {
        const hrHome = PAGE_ROUTES.find((p) => p.key === 'hrHome' && p.target === 'angular');
        if (hrHome?.path) return { key: 'hrHome', label: s.label, path: hrHome.path };
      }
      return { key: pages[0].key, label: s.label, path: `/section/${s.id}` };
    }
    // «مهامي» زي الديسكتوب: لوحة «الكل» الأول
    if (s.id === 'tasks' && pages[0]) return { key: pages[0].key, label: s.label, path: '/section/tasks' };
    return pages[0] ?? { key: '', label: s.label, path: '/dashboard' };
  }
  pageId(p: NavLink) { return EXTRA_PAGES.find((x) => x.path === p.path)?.id ?? PAGE_IDS[p.path ?? ''] ?? null; }
}
