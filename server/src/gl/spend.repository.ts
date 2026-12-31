import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { stands } from './cheque-sql';
import type { J } from './gl-rules';

/**
 * صفحتي المصروفات (مجموعة 6) والتكاليف (مجموعة 5)، قراءة بس: المصروفات المعتمدة بمستندها وسدادها، وأي مبلغ مرحَّل على
 * حسابات المجموعة من مصدر تاني. المدفوع مقدماً بيتحسب من قيود إهلاكه بس، فمايتعدّش مرتين.
 */
@Injectable()
export class SpendRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  rows(root: '5' | '6', from: string | null, to: string | null, projectId: string | null): Promise<J[]> {
    return this.ds.query(
      `WITH doc AS (
        SELECT g.id, g.expense_date, g.code, g.description, g.project_id, g.total, g.pay_method, a.code AS account_code, a.name AS account_name,
          (SELECT coalesce(sum(p.amount), 0) FROM general_expense_payments p WHERE p.expense_id = g.id AND p.status = 'مسجّلة' AND ${stands('expense-payment', 'p.id')}) AS settled,
          EXISTS (SELECT 1 FROM gl_journals j WHERE j.source_type = 'expense-item' AND j.source_id = g.id::text AND j.status = 'posted') AS posted
        FROM general_expenses g JOIN gl_accounts a ON a.id = g.account_id
        WHERE g.status = 'معتمد' AND g.prepaid_months IS NULL AND a.code LIKE $4
      ), r AS (
        -- مستند موزّع على مشروعات: مع فلتر المشروع بيظهر نصيب المشروع بس
        SELECT d.expense_date AS d, d.account_code, d.account_name, d.code, d.description AS title, coalesce(al.project_id, d.project_id) AS project_id,
          coalesce(al.amount, d.total) AS due,
          CASE WHEN d.pay_method <> 'credit' THEN coalesce(al.amount, d.total) WHEN al.amount IS NULL THEN d.settled END AS paid, d.posted
        FROM doc d LEFT JOIN general_expense_allocations al ON al.expense_id = d.id AND al.project_id = $3
        UNION ALL
        SELECT j.date, a.code, a.name, j.number, coalesce(nullif(l.description, ''), j.description), cc.project_id, l.debit - l.credit, NULL::numeric, true
        FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id JOIN gl_accounts a ON a.id = l.account_id
        LEFT JOIN cost_centers cc ON cc.id = l.cost_center_id
        WHERE j.status = 'posted' AND a.code LIKE $4 AND coalesce(j.source_type, '') NOT IN ('expense-item', 'year-closing')
          AND NOT EXISTS (SELECT 1 FROM gl_journals o WHERE o.id = j.reversal_of AND o.source_type IN ('expense-item', 'year-closing'))
      )
      SELECT to_char(r.d, 'YYYY-MM-DD') AS date, r.account_code AS "accountCode", r.account_name AS "accountName", r.code, r.title,
        p.data->>'name' AS project, r.due::numeric(20,6)::text AS due, r.paid::numeric(20,6)::text AS paid, r.posted
      FROM r LEFT JOIN legacy_records p ON p.collection = 'projects' AND p.id = r.project_id AND p.deleted_at IS NULL
      WHERE ($1::date IS NULL OR r.d >= $1::date) AND ($2::date IS NULL OR r.d <= $2::date) AND ($3::text IS NULL OR r.project_id = $3)
      ORDER BY r.d DESC, r.code DESC`,
      [from, to, projectId, root + '%'],
    );
  }
  /** فروع المجموعة اللي بتتعرض كروت: 511.. و521 للتكاليف، و61.. للمصروفات */
  families(root: '5' | '6'): Promise<{ code: string; name: string }[]> {
    return this.ds.query(`SELECT code, name FROM gl_accounts WHERE code ~ $1 ORDER BY code`, [root === '5' ? '^5[0-9]{2}$' : '^6[0-9]$']);
  }
}
