import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { cairoTodayIso } from '../parties/parties.service';
import { Money } from '../common/money';
import { PositionRepository } from './position.repository';
import { PositionService } from './position.service';
import { PostingService } from './posting.service';

/** الأرقام الأربعة فوق صفحة المحاسبة: نفس تقسيم المركز المالي، عشان الرقمين مايختلفوش */
@Injectable()
export class AccountsHomeService {
  constructor(private readonly position: PositionService, private readonly repo: PositionRepository, private readonly posting: PostingService) {}

  async summary(u: AuthUser) {
    const [numbers, unposted] = await Promise.all([this.numbers(u), this.posting.pending()]);
    return { ...numbers, unposted };
  }
  async numbers(u: AuthUser) {
    const today = cairoTodayIso(), from = `${today.slice(0, 7)}-01`;
    const [pos, result] = await Promise.all([this.position.summary(u, {}), this.repo.periodResult(from, today)]);
    const group = (side: string) => pos.groups.find((g) => g.side === side)!;
    const cash = Money.sum(group('cash').cards.filter((c) => c.key !== 'cheques').map((c) => c.amount));
    const net = (root: string) => Money.of(String(result.find((r) => r.root === root)?.net ?? '0'));
    const revenue = Money.zero().minus(net('4')), cost = net('5'), expense = net('6');
    return {
      cash: cash.toFixed(), receivable: group('receivable').total, payable: group('payable').total,
      month: { from, to: today, revenue: revenue.toFixed(), cost: cost.toFixed(), expense: expense.toFixed(), net: revenue.minus(cost).minus(expense).toFixed() },
    };
  }
}
