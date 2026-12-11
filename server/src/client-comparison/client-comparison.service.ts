import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import { compareItems } from './client-comparison-rules';
import { ClientComparisonRepository } from './client-comparison.repository';

export const PAGE = 'clients.comparison';
const err = (s: number, code: string, message: string) => ({ statusCode: s, code, message });

/** المقارنة وربط السلسلة (13م.6ز) — قراءة بس: حصر ← مقايسة ← عقد ← مستخلصات ← تحصيلات */
@Injectable()
export class ClientComparisonService {
  constructor(private readonly repo: ClientComparisonRepository) {}
  private assert(u: AuthUser) {
    if (!u.permissions.manageUsers && !hasPagePermission(u.permissions, PAGE, 'view')) throw new ForbiddenException(err(403, 'FORBIDDEN', 'مالكش صلاحية على المقارنة'));
  }
  private inScope(u: AuthUser, projectId: string | null) { return u.role === 'admin' || !u.projectScope || (!!projectId && u.projectScope.includes(projectId)); }

  async options(u: AuthUser, customerId?: string) {
    this.assert(u);
    const customers = await this.repo.customers();
    if (!customerId) return { customers, contracts: [], surveys: [], boqs: [] };
    const sc = (x: { project_id: string | null }) => this.inScope(u, x.project_id);
    return { customers,
      contracts: (await this.repo.contracts(customerId)).filter(sc).map((c) => ({ id: c.id, code: c.code, title: c.title ?? '' })),
      surveys: (await this.repo.surveys(customerId)).filter(sc).map((s) => ({ id: s.id, code: s.code })),
      boqs: (await this.repo.boqs(customerId)).filter(sc).map((b) => ({ id: b.id, code: b.code, title: b.title ?? '' })) };
  }

  async compare(u: AuthUser, q: { contractId?: string; surveyId?: string; boqId?: string }) {
    this.assert(u);
    const survey = q.surveyId ? await this.repo.survey(q.surveyId) : null;
    const boq = q.boqId ? await this.repo.boq(q.boqId) : null;
    const contract = q.contractId ? await this.repo.contract(q.contractId) : null;
    if ((q.surveyId && !survey) || (q.boqId && !boq) || (q.contractId && !contract)) throw new NotFoundException(err(404, 'NOT_FOUND', 'المستند غير موجود'));
    for (const d of [survey, boq, contract]) if (d && !this.inScope(u, d.project_id)) throw new NotFoundException(err(404, 'NOT_FOUND', 'المستند غير موجود'));
    const cust = [survey, boq, contract].filter(Boolean).map((d) => d!.customer_id);
    if (new Set(cust).size > 1) throw new BadRequestException(err(400, 'CUSTOMER_MISMATCH', 'المستندات المختارة لعملاء مختلفين'));
    const cmp = compareItems(survey ? await this.repo.surveyItems(survey.id) : [], boq ? await this.repo.boqItems(boq.id) : []);
    const chain = contract ? await this.repo.chain(contract.id) : null;
    return { ...cmp,
      nodes: { survey: survey?.code ?? null, boq: boq?.code ?? null, contract: contract?.code ?? null, certs: chain?.certs ?? 0, collections: chain?.collections ?? 0 },
      contract: contract ? { code: contract.code, currentValue: Money.of(contract.current_value).round().toFixed() } : null,
      chain: chain ? { payable: Money.of(chain.payable).round().toFixed(), retained: Money.of(chain.retained).round().toFixed(), collected: Money.of(chain.collected).round().toFixed(),
        outstanding: Money.of(chain.payable).minus(chain.collected).round().toFixed() } : null };
  }
}
