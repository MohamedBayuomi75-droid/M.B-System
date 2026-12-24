import { ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import type { RevenueQuery } from './gl.dto';
import { RevenueRepository } from './revenue.repository';

/** اللي بيشوفوا صفحة الإيرادات في القايمة */
export const REVENUE_PAGES = ['gl.reports', 'clients.collections', 'clients.accounts'] as const;
const FAMILIES: [string, string][] = [['411', 'المقاولات'], ['412', 'تأجير المعدات'], ['413', 'التوريد والخامات'], ['414', 'الخدمات الهندسية'], ['421', 'إيرادات أخرى']];

/**
 * صفحة الإيرادات: المستحق (صافي المستند على العميل) والمحصّل لكل مصدر إيراد.
 * «لسه عند العملاء» = الفرق على المستندات اللي تحصيلها متتبَّع، و«لسه مش مرحَّل» = مستحق مستندات معتمدة ماترحّلتش.
 */
@Injectable()
export class RevenueService {
  constructor(private readonly repo: RevenueRepository) {}

  async summary(u: AuthUser, q: RevenueQuery) {
    if (!REVENUE_PAGES.some((p) => hasPagePermission(u.permissions, p, 'view'))) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية على الإيرادات' });
    // محدود النطاق بيشوف مشروعاته بس، والإيراد اللي جاي من قيود الدفتر لأصحاب تقارير المحاسبة بس
    const scope = u.role === 'admin' ? null : u.projectScope ?? null, ledger = hasPagePermission(u.permissions, 'gl.reports', 'view');
    const from = q.from || null, to = q.to || null, projectId = q.projectId || null;
    const [rows, all, changeOrders] = await Promise.all([this.repo.rows(from, to, projectId, scope, ledger), this.repo.projects(), this.repo.changeOrders(from, to, projectId, scope)]);
    const projects = scope ? all.filter((p) => scope.includes(String(p.id))) : all;
    const add = (list: typeof rows, key: 'due' | 'collected') => list.reduce((a, r) => a.plus(String(r[key] ?? '0')), Money.zero());
    const due = add(rows, 'due');
    const collected = add(rows, 'collected');
    // «لسه عند العملاء» = مستحق المستخلصات ناقص كل تحصيلاتها وتحصيلات العملاء الحرة؛ التوريد والقيود اليدوية تحصيلها مش متتبَّع فمابتتحسبش
    const tracked = rows.filter((r) => r.collected !== null);
    return {
      totals: {
        due: due.toFixed(), collected: collected.toFixed(),
        outstanding: add(tracked, 'due').minus(add(tracked, 'collected')).toFixed(),
        unposted: add(rows.filter((r) => !r.posted && r.family !== ''), 'due').toFixed(),
      },
      cards: FAMILIES.map(([code, name]) => {
        const list = rows.filter((r) => r.family === code);
        return { code, name, due: add(list, 'due').toFixed(), count: list.length };
      }),
      rows, projects, changeOrders,
    };
  }
}
