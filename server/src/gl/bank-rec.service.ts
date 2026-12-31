import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import { TransactionRunner } from '../common/transaction';
import type { BankMatchDto, BankRecQuery, BankStatementBalanceDto, BankUnmatchDto } from './bank-rec.dto';
import { BankRecRepository, StatementBalance } from './bank-rec.repository';
import { sourceLabel } from './posting-templates';

const bad = (message: string, code = 'VALIDATION') => new BadRequestException({ statusCode: 400, code, message });
const realDay = (d: string) => { const x = new Date(`${d}T00:00:00Z`); return !Number.isNaN(x.getTime()) && x.toISOString().slice(0, 10) === d; };

/**
 * المطابقة البنكية: علامة «موجود في كشف البنك» على سطور القيود المرحّلة، ورصيد الكشف في يوم معيّن.
 * علامة مراجعة بس: القيود وأرصدة الدفتر ومطابقة الأستاذ مابتتلمسش.
 */
@Injectable()
export class BankRecService {
  constructor(private readonly repo: BankRecRepository, private readonly tx: TransactionRunner, private readonly audit: AuditService) {}

  private async bank(id: string) {
    const b = await this.repo.bank(id);
    if (!b) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'الحساب البنكي غير موجود' });
    if (b.kind !== 'bank') throw bad('المطابقة لحسابات البنوك بس', 'NOT_BANK');
    return b;
  }
  private days(...d: (string | undefined)[]) { if (d.some((x) => x && !realDay(x))) throw bad('التاريخ مش صح', 'BAD_DATE'); }
  private balanceView(b: StatementBalance | null) { return b ? { date: b.date, balance: Money.of(b.balance).toFixed(), savedAt: b.saved_at, savedBy: b.saved_by } : null; }

  async view(u: AuthUser, id: string, q: BankRecQuery) {
    this.days(q.from, q.to);
    const b = await this.bank(id), can = hasPagePermission(u.permissions, 'gl.statements', 'view');
    const [lines, closing, balance, latest] = await Promise.all([can ? this.repo.lines(b.account_id, q.from ?? null, q.to ?? null) : [], can ? this.repo.closing(b.account_id, q.to ?? null) : null, q.to ? this.repo.balance(id, q.to) : null, this.repo.balance(id, null)]);
    return {
      bank: { id: b.id, name: b.name }, canLines: can, canEdit: hasPagePermission(u.permissions, 'gl.treasury', 'edit'), closing: closing === null ? null : Money.of(closing).toFixed(),
      rows: lines.map((l) => ({ lineId: l.id, number: l.number, date: l.date, description: l.description, sourceLabel: sourceLabel(l.source_type), debit: Money.of(l.debit).toFixed(), credit: Money.of(l.credit).toFixed(), matched: !!l.matched_at, matchedAt: l.matched_at, matchedBy: l.matched_by })),
      balance: this.balanceView(balance), latest: this.balanceView(latest),
    };
  }
  async match(u: AuthUser, id: string, dto: BankMatchDto, req: Request) {
    const b = await this.bank(id), ids = [...new Set(dto.lineIds)];
    const done = await this.tx.run(async (em) => {
      if ((await this.repo.posted(b.account_id, ids, em)).length !== ids.length) throw bad('فيه سطر مش من القيود المرحّلة على البنك ده — حدّث الصفحة', 'NOT_BANK_LINE');
      return this.repo.match(em, id, ids, u.id);
    });
    if (done.length) await this.audit.record({ action: 'bank-rec.match', userId: u.id, username: u.username, entity: 'treasuries', entityId: id, details: { bank: b.name, lines: done }, req });
    return { changed: done.length };
  }
  async unmatch(u: AuthUser, id: string, dto: BankUnmatchDto, req: Request) {
    const b = await this.bank(id);
    const done = await this.tx.run((em) => this.repo.unmatch(em, id, [...new Set(dto.lineIds)], u.id));
    if (done.length) await this.audit.record({ action: 'bank-rec.unmatch', userId: u.id, username: u.username, entity: 'treasuries', entityId: id, details: { bank: b.name, lines: done, reason: dto.reason?.trim() || null }, req });
    return { changed: done.length };
  }
  async saveBalance(u: AuthUser, id: string, dto: BankStatementBalanceDto, req: Request) {
    this.days(dto.date);
    const b = await this.bank(id), next = Money.of(dto.balance).toFixed();
    const before = await this.tx.run(async (em) => {
      const cur = await this.repo.balance(id, dto.date, em);
      if (cur && Money.of(cur.balance).cmp(next) === 0) return undefined;
      await this.repo.saveBalance(em, id, dto.date, next, u.id);
      return cur ? Money.of(cur.balance).toFixed() : null;
    });
    if (before !== undefined) await this.audit.record({ action: 'bank-rec.balance', userId: u.id, username: u.username, entity: 'treasuries', entityId: id, details: { bank: b.name, date: dto.date, before, after: next }, req });
    return this.balanceView(await this.repo.balance(id, dto.date));
  }
}
