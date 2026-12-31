import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

export interface BankLine { id: string; number: string; date: string; description: string; source_type: string | null; debit: string; credit: string; matched_at: Date | null; matched_by: string | null }
export interface StatementBalance { date: string; balance: string; saved_at: Date; saved_by: string }
const WHO = (a: string) => `coalesce(nullif(${a}.name, ''), ${a}.username, '')`;

/** المطابقة البنكية (SQL بس). بيقرا القيود المرحّلة، ومابيكتبش غير في جدولين المطابقة */
@Injectable()
export class BankRecRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private m(em?: EntityManager) { return em ?? this.ds.manager; }

  async bank(id: string): Promise<{ id: string; name: string; kind: string; account_id: string } | null> { return (await this.ds.query(`SELECT id, name, kind, account_id FROM treasuries WHERE id = $1`, [id]))[0] ?? null; }
  lines(accountId: string, from: string | null, to: string | null): Promise<BankLine[]> {
    return this.ds.query(`SELECT l.id::text AS id, j.number, to_char(j.date, 'YYYY-MM-DD') AS date, coalesce(nullif(l.description, ''), j.description) AS description, j.source_type, l.debit::text AS debit, l.credit::text AS credit, m.matched_at, CASE WHEN m.id IS NULL THEN NULL ELSE ${WHO('u')} END AS matched_by
      FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id LEFT JOIN bank_line_matches m ON m.line_id = l.id AND m.unmatched_at IS NULL LEFT JOIN users u ON u.id = m.matched_by
      WHERE j.status = 'posted' AND l.account_id = $1 AND ($2::date IS NULL OR j.date >= $2::date) AND ($3::date IS NULL OR j.date <= $3::date) ORDER BY j.date, j.number, l.line_no`, [accountId, from, to]);
  }
  /** رصيد حساب البنك في الدفاتر لحد يوم معيّن */
  async closing(accountId: string, to: string | null): Promise<string> {
    return (await this.ds.query(`SELECT coalesce(sum(l.debit - l.credit), 0)::text AS n FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id WHERE j.status = 'posted' AND l.account_id = $1 AND ($2::date IS NULL OR j.date <= $2::date)`, [accountId, to]))[0].n;
  }
  /** سطور مرحّلة في حساب البنك ده بالظبط */
  async posted(accountId: string, ids: string[], em: EntityManager): Promise<string[]> {
    return (await em.query(`SELECT l.id::text AS id FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id WHERE l.id = ANY($1::bigint[]) AND l.account_id = $2 AND j.status = 'posted'`, [ids, accountId])).map((r: { id: string }) => r.id);
  }
  /** بترجع اللي اتعلّم فعلاً: المتعلّم قبل كده بيفضل بتاريخه وصاحبه */
  async match(em: EntityManager, treasuryId: string, ids: string[], by: string): Promise<string[]> {
    return (await em.query(`INSERT INTO bank_line_matches (line_id, treasury_id, matched_by) SELECT x, $2, $3 FROM unnest($1::bigint[]) AS x ON CONFLICT (line_id) WHERE unmatched_at IS NULL DO NOTHING RETURNING line_id::text AS id`, [ids, treasuryId, by])).map((r: { id: string }) => r.id);
  }
  async unmatch(em: EntityManager, treasuryId: string, ids: string[], by: string): Promise<string[]> {
    const [rows] = await em.query(`UPDATE bank_line_matches SET unmatched_at = now(), unmatched_by = $3 WHERE line_id = ANY($1::bigint[]) AND treasury_id = $2 AND unmatched_at IS NULL RETURNING line_id::text AS id`, [ids, treasuryId, by]);
    return rows.map((r: { id: string }) => r.id);
  }
  /** آخر رصيد اتحفظ: ليوم معيّن، أو أحدث يوم */
  async balance(treasuryId: string, day: string | null, em?: EntityManager): Promise<StatementBalance | null> {
    return (await this.m(em).query(`SELECT to_char(b.statement_date, 'YYYY-MM-DD') AS date, b.balance::text AS balance, b.saved_at, ${WHO('u')} AS saved_by FROM bank_statement_balances b LEFT JOIN users u ON u.id = b.saved_by
      WHERE b.treasury_id = $1 AND ($2::date IS NULL OR b.statement_date = $2::date) ORDER BY b.statement_date DESC, b.id DESC LIMIT 1`, [treasuryId, day]))[0] ?? null;
  }
  async saveBalance(em: EntityManager, treasuryId: string, day: string, balance: string, by: string): Promise<void> {
    await em.query(`INSERT INTO bank_statement_balances (treasury_id, statement_date, balance, saved_by) VALUES ($1, $2::date, $3, $4)`, [treasuryId, day, balance, by]);
  }
}
