import { ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import type { SpendQuery } from './gl.dto';
import { RevenueRepository } from './revenue.repository';
import { SpendRepository } from './spend.repository';

/** المستحق والمدفوع لكل فرع. «لسه عليك» = مستحق المستندات اللي سدادها متتبَّع ناقص المدفوع منها. */
@Injectable()
export class SpendService {
  constructor(private readonly repo: SpendRepository, private readonly revenue: RevenueRepository) {}

  async summary(u: AuthUser, q: SpendQuery) {
    if (!hasPagePermission(u.permissions, 'gl.reports', 'view')) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية تقارير المحاسبة' });
    const root = q.side === 'cost' ? '5' : '6';
    const [rows, families, projects] = await Promise.all([this.repo.rows(root, q.from || null, q.to || null, q.projectId || null), this.repo.families(root), this.revenue.projects()]);
    const add = (list: typeof rows, key: 'due' | 'paid') => list.reduce((a, r) => a.plus(String(r[key] ?? '0')), Money.zero());
    const tracked = rows.filter((r) => r.paid !== null);
    return {
      totals: {
        due: add(rows, 'due').toFixed(), paid: add(rows, 'paid').toFixed(),
        outstanding: add(tracked, 'due').minus(add(tracked, 'paid')).toFixed(),
        unposted: add(rows.filter((r) => !r.posted), 'due').toFixed(),
      },
      cards: families.map((f) => {
        const list = rows.filter((r) => String(r.accountCode).startsWith(f.code));
        return { code: f.code, name: f.name, due: add(list, 'due').toFixed(), count: list.length };
      }),
      rows, projects,
    };
  }
}
