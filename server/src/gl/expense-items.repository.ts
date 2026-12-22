import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import type { J } from './gl-rules';

/** طبقة الوصول لخصائص بنود المصروفات (جدول gl_expense_items) */
@Injectable()
export class ExpenseItemsRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private m(em?: EntityManager) { return em ?? this.ds.manager; }

  all(em?: EntityManager): Promise<J[]> { return this.m(em).query(`SELECT * FROM gl_expense_items`); }
  async one(accountId: string, em?: EntityManager, lock = false): Promise<J | null> {
    return (await this.m(em).query(`SELECT * FROM gl_expense_items WHERE account_id = $1${lock ? ' FOR UPDATE' : ''}`, [accountId]))[0] ?? null;
  }
  async insert(em: EntityManager, r: J): Promise<void> {
    await em.query(`INSERT INTO gl_expense_items (account_id, cost_type, manual_entry, requires_project, requires_attachment, splittable, max_amount, updated_by)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (account_id) DO NOTHING`,
    [r.account_id, r.cost_type, r.manual_entry, r.requires_project, r.requires_attachment, r.splittable, r.max_amount ?? null, r.updated_by ?? null]);
  }
  async update(em: EntityManager, accountId: string, set: J, by: string): Promise<void> {
    const keys = Object.keys(set);
    await em.query(`UPDATE gl_expense_items SET ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')}${keys.length ? ', ' : ''}row_version = row_version + 1, updated_by = $2, updated_at = now() WHERE account_id = $1`,
      [accountId, by, ...keys.map((k) => set[k])]);
  }
}
