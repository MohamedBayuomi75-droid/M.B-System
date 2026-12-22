import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import type { J } from '../gl/gl-rules';

/** ميزانية البند والمصروفات المتكررة (مرحلة ح) */
@Injectable()
export class GeneralExpensesExtrasRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private m(em?: EntityManager) { return em ?? this.ds.manager; }

  /** الملتزم على البند في السنة = بانتظار الاعتماد + معتمد (المسودة والملغي والمرفوض لأ) */
  private static readonly USED = `coalesce((SELECT sum(g.total) FROM general_expenses g WHERE g.account_id = b.account_id AND g.status IN ('بانتظار الاعتماد', 'معتمد') AND extract(year FROM g.expense_date) = b.year), 0)`;
  budgets(year: number): Promise<J[]> {
    return this.ds.query(`SELECT b.account_id, a.code, a.name, b.year, b.amount::text AS amount, ${GeneralExpensesExtrasRepository.USED}::text AS used FROM general_expense_budgets b JOIN gl_accounts a ON a.id = b.account_id WHERE b.year = $1 AND b.amount > 0 ORDER BY a.code`, [year]);
  }
  async budgetOf(accountId: string, year: number, em?: EntityManager): Promise<string | null> {
    const r = await this.m(em).query(`SELECT amount::text AS amount FROM general_expense_budgets WHERE account_id = $1 AND year = $2 AND amount > 0`, [accountId, year]);
    return r[0]?.amount ?? null;
  }
  async usedOf(accountId: string, year: number, excludeId: string | null, em?: EntityManager): Promise<string> {
    return (await this.m(em).query(`SELECT coalesce(sum(total), 0)::text AS s FROM general_expenses WHERE account_id = $1 AND status IN ('بانتظار الاعتماد', 'معتمد') AND extract(year FROM expense_date) = $2 AND ($3::uuid IS NULL OR id <> $3::uuid)`, [accountId, year, excludeId]))[0].s;
  }
  async upsertBudget(em: EntityManager, accountId: string, year: number, amount: string, by: string): Promise<void> {
    await em.query(`INSERT INTO general_expense_budgets (account_id, year, amount, updated_by) VALUES ($1, $2, $3, $4) ON CONFLICT (account_id, year) DO UPDATE SET amount = EXCLUDED.amount, updated_by = EXCLUDED.updated_by, updated_at = now()`, [accountId, year, amount, by]);
  }

  recurringList(): Promise<J[]> {
    return this.ds.query(`SELECT r.*, r.amount::text AS amount_s, a.code AS account_code, a.name AS account_name, (SELECT max(month) FROM general_expense_recurring_runs x WHERE x.recurring_id = r.id) AS last_month FROM general_expense_recurring r JOIN gl_accounts a ON a.id = r.account_id ORDER BY r.created_at, r.name`);
  }
  async recurringOne(id: string, em?: EntityManager): Promise<J | null> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    return (await this.m(em).query(`SELECT r.*, r.amount::text AS amount_s FROM general_expense_recurring r WHERE r.id = $1`, [id]))[0] ?? null;
  }
  async insertRecurring(em: EntityManager, r: J): Promise<void> {
    await em.query(`INSERT INTO general_expense_recurring (id, name, account_id, description, amount, day_of_month, project_id, cost_center_id, pay_method, credit_account_id, party_name, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [r.id, r.name, r.account_id, r.description, r.amount, r.day_of_month, r.project_id, r.cost_center_id, r.pay_method, r.credit_account_id, r.party_name, r.created_by]);
  }
  async setRecurringActive(em: EntityManager, id: string, active: boolean): Promise<void> {
    await em.query(`UPDATE general_expense_recurring SET active = $2, updated_at = now() WHERE id = $1`, [id, active]);
  }
  async runExists(recurringId: string, month: string, em?: EntityManager): Promise<boolean> {
    return (await this.m(em).query(`SELECT 1 FROM general_expense_recurring_runs WHERE recurring_id = $1 AND month = $2`, [recurringId, month])).length > 0;
  }
  async insertRun(em: EntityManager, recurringId: string, month: string, expenseId: string, by: string): Promise<void> {
    await em.query(`INSERT INTO general_expense_recurring_runs (recurring_id, month, expense_id, created_by) VALUES ($1, $2, $3, $4)`, [recurringId, month, expenseId, by]);
  }
}
