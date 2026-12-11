import { ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { CostsService } from '../costs/costs.service';
import { projectRow, totals } from './accounts-reports-rules';
import { AccountsReportsRepository } from './accounts-reports.repository';

export const PAGE = 'accounts.reports';
const err = (s: number, code: string, message: string) => ({ statusCode: s, code, message });

/**
 * تقارير الحسابات (13م.6ح) — بدل «تقارير الحسابات» القديمة. قراءة بس: إيراد/تحصيل/متبقي/محتجز لكل مشروع من جداول العملاء الجديدة بـ Money،
 * والتكلفة والهامش من خدمة تكلفة المشروع بس لو المستخدم عنده صلاحية التكاليف (غير كده بتتعرض «—» بدل 403). مفيش حساب مالي مكرر.
 */
@Injectable()
export class AccountsReportsService {
  constructor(private readonly repo: AccountsReportsRepository, private readonly costs: CostsService) {}
  private assert(u: AuthUser) {
    if (!u.permissions.manageUsers && !hasPagePermission(u.permissions, PAGE, 'view')) throw new ForbiddenException(err(403, 'FORBIDDEN', 'مالكش صلاحية على تقارير الحسابات'));
  }
  private inScope(u: AuthUser, projectId: string | null) { return u.role === 'admin' || !u.projectScope || (!!projectId && u.projectScope.includes(projectId)); }

  async summary(u: AuthUser) {
    this.assert(u);
    const names = await this.repo.names();
    let cost: Record<string, { total: unknown }> | null = null;
    try { cost = (await this.costs.byProject(u)) as Record<string, { total: unknown }>; } catch (e) { if (!(e instanceof ForbiddenException)) throw e; }
    const rows = (await this.repo.perProject()).filter((r) => r.project_id && this.inScope(u, r.project_id))
      .map((r) => projectRow(r, names.get(r.project_id!) ?? r.project_id!, cost ? String(cost[r.project_id!]?.total ?? '0') : null))
      .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    return { rows, totals: totals(rows), costAvailable: cost !== null, note: 'الهامش = المستخلصات المعتمدة − تكلفة المشروع (من تقرير التكاليف) — تقريبي لحد ما المحاسبة العامة (القوائم المالية) تحل محله' };
  }
}
