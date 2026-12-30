import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../auth/auth.types';
import { Money } from '../common/money';
import { TransactionRunner } from '../common/transaction';
import { GeneralExpensesExtrasRepository } from './general-expenses-extras.repository';
import { GxBatchDto, GxBudgetDto, GxRecurringActiveDto, GxRecurringDto, GxRecurringGenerateDto } from './general-expenses-extras.dto';
import { GeneralExpensesRepository } from './general-expenses.repository';
import { GeneralExpensesService } from './general-expenses.service';

const bad = (message: string, code = 'VALIDATION') => new BadRequestException({ statusCode: 400, code, message });
const forbid = (message: string, code = 'FORBIDDEN') => new ForbiddenException({ statusCode: 403, code, message });
const money = (v: unknown) => Money.of(String(v ?? '0')).toFixed();
const isFinanceApprover = (u: AuthUser) => u.role === 'admin' || u.role === 'financeManager';

/**
 * ملحقات المصروف العام (مرحلة ح): ميزانية البند السنوية (تحذير بس مش منع)، والمصروفات المتكررة (قالب بيولّد **مسودة** لكل شهر بإجراء صريح،
 * ومرة واحدة لكل شهر — مفيش توليد تلقائي ولا اعتماد تلقائي)، والإدخال بالدفعة (كله أو ولا حاجة).
 */
@Injectable()
export class GeneralExpensesExtrasService {
  constructor(private readonly repo: GeneralExpensesExtrasRepository, private readonly core: GeneralExpensesRepository, private readonly gx: GeneralExpensesService, private readonly tx: TransactionRunner) {}

  // ---------- الميزانية
  async budgets(year?: number) {
    const y = year ?? new Date().getFullYear();
    const rows = await this.repo.budgets(y);
    return {
      year: y,
      rows: rows.map((r) => {
        const rem = Money.of(r.amount).minus(r.used);
        return { accountId: r.account_id, code: r.code, name: r.name, budget: money(r.amount), used: money(r.used), remaining: rem.toFixed(), over: rem.isNegative() };
      }),
    };
  }
  async setBudget(u: AuthUser, dto: GxBudgetDto) {
    if (!isFinanceApprover(u)) throw forbid('تحديد ميزانية البند للمدير المالي أو الأدمن بس');
    const v = Money.of(dto.amount);
    if (v.isNegative()) throw bad('الميزانية مابتبقاش سالبة');
    const item = await this.core.item(dto.accountId);
    if (!item || item.type !== 'expense' || item.child_count > 0) throw bad('الميزانية على بند مصروف تحليلي من الدليل');
    await this.tx.run(async (em) => {
      const before = await this.repo.budgetOf(dto.accountId, dto.year, em);
      await this.repo.upsertBudget(em, dto.accountId, dto.year, v.toFixed(), u.id);
      await this.core.addEvent(em, 'general-expense.budget-changed', `budget:${dto.accountId}:${dto.year}`, { accountId: dto.accountId, year: dto.year, before, after: v.toFixed() }, u.id);
    });
    return this.budgets(dto.year);
  }

  // ---------- المتكررة
  private inCodes(r: { account_code?: string }, codes?: string): boolean { return !codes || codes.split(',').some((c) => String(r.account_code).startsWith(c)); }
  async recurring(codes?: string) {
    const rows = (await this.repo.recurringList()).filter((r) => this.inCodes(r, codes));
    return { rows: rows.map((r) => ({ id: r.id, name: r.name, accountId: r.account_id, accountCode: r.account_code, accountName: r.account_name, description: r.description, amount: money(r.amount_s), dayOfMonth: r.day_of_month,
      projectId: r.project_id, costCenterId: r.cost_center_id, payMethod: r.pay_method, creditAccountId: r.credit_account_id, partyName: r.party_name, active: r.active, lastMonth: r.last_month ?? null })) };
  }
  private asExpense(r: { account_id: string; description: string; amount_s?: string; amount?: string; project_id: string | null; cost_center_id: string | null; pay_method: string; credit_account_id: string | null; party_name: string; day_of_month: number }, month: string, name: string) {
    return { expenseDate: `${month}-${String(r.day_of_month).padStart(2, '0')}`, description: `${r.description} — ${month}`, accountId: r.account_id, projectId: r.project_id ?? undefined, costCenterId: r.cost_center_id ?? undefined,
      partyName: r.party_name || name, docType: 'none', payMethod: r.pay_method, creditAccountId: r.credit_account_id ?? undefined, lines: [{ description: r.description, quantity: '1', unitPrice: money(r.amount_s ?? r.amount) }] };
  }
  async createRecurring(u: AuthUser, dto: GxRecurringDto) {
    const id = randomUUID();
    await this.tx.run(async (em) => {
      // نفس تحقق المصروف العادي على شهر تجريبي، من غير ما نحفظ حاجة (الـ rollback بالاستثناء)
      const probe = this.asExpense({ account_id: dto.accountId, description: dto.description, amount: dto.amount, project_id: dto.projectId ?? null, cost_center_id: dto.costCenterId ?? null, pay_method: dto.payMethod, credit_account_id: dto.creditAccountId ?? null, party_name: '', day_of_month: dto.dayOfMonth }, '2000-01', dto.name);
      await this.gx.validateDraft(em, u, { ...probe, partyName: dto.partyName }); // القالب الجديد مابياخدش اسمه بدل الطرف؛ القديم بس
      await this.repo.insertRecurring(em, { id, name: dto.name.trim(), account_id: dto.accountId, description: dto.description.trim(), amount: Money.of(dto.amount).toFixed(), day_of_month: dto.dayOfMonth,
        project_id: dto.projectId || null, cost_center_id: dto.costCenterId || null, pay_method: dto.payMethod, credit_account_id: dto.payMethod === 'credit' ? dto.creditAccountId : null, party_name: (dto.partyName || '').trim(), created_by: u.id });
      await this.core.addEvent(em, 'general-expense.recurring-created', id, { id, name: dto.name }, u.id);
    });
    return (await this.recurring()).rows.find((r) => r.id === id);
  }
  async setRecurringActive(u: AuthUser, id: string, dto: GxRecurringActiveDto) {
    await this.tx.run(async (em) => {
      if (!(await this.repo.recurringOne(id, em))) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المصروف المتكرر غير موجود' });
      await this.repo.setRecurringActive(em, id, dto.active);
      await this.core.addEvent(em, 'general-expense.recurring-toggled', id, { id, active: dto.active }, u.id);
    });
    return (await this.recurring()).rows.find((r) => r.id === id);
  }
  /** بيولّد مسودة لكل متكرر شغّال للشهر (مرة واحدة لكل شهر). كل واحد في معاملته، وفشل واحد مابيوقفش الباقي */
  async generate(u: AuthUser, dto: GxRecurringGenerateDto) {
    const list = (await this.repo.recurringList()).filter((r) => r.active && (!dto.recurringId || r.id === dto.recurringId) && this.inCodes(r, dto.codes));
    if (dto.recurringId && !list.length) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المصروف المتكرر غير موجود أو موقوف' });
    const created: { recurringId: string; expenseId: string }[] = [], skipped: { recurringId: string; reason: string }[] = [], failed: { recurringId: string; reason: string }[] = [];
    for (const r of list) {
      try {
        let eid = '';
        await this.tx.run(async (em) => {
          if (await this.repo.runExists(r.id, dto.month, em)) { eid = ''; return; }
          eid = await this.gx.createIn(em, u, this.asExpense(r as never, dto.month, r.name));
          await this.repo.insertRun(em, r.id, dto.month, eid, u.id);
        });
        if (eid) created.push({ recurringId: r.id, expenseId: eid }); else skipped.push({ recurringId: r.id, reason: 'اتولّد قبل كده للشهر ده' });
      } catch (e) {
        if (e instanceof ForbiddenException) throw e;
        failed.push({ recurringId: r.id, reason: String((e as { response?: { message?: string }; message?: string }).response?.message ?? (e as Error).message) });
      }
    }
    return { month: dto.month, created, skipped, failed };
  }

  // ---------- الإدخال بالدفعة
  async batch(u: AuthUser, dto: GxBatchDto) {
    const ids: string[] = [];
    await this.tx.run(async (em) => { for (const [i, it] of dto.items.entries()) { try { ids.push(await this.gx.createIn(em, u, it)); } catch (e) { if (e instanceof BadRequestException || e instanceof ForbiddenException) throw this.at(e, i + 1); throw e; } } });
    return { created: ids.length, ids };
  }
  private at(e: BadRequestException | ForbiddenException, n: number) {
    const r = e.getResponse() as { code?: string; message?: string; statusCode?: number };
    const body = { ...r, message: `السطر ${n}: ${r.message ?? ''}`, row: n };
    return e instanceof ForbiddenException ? new ForbiddenException(body) : new BadRequestException(body);
  }
}
