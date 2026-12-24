import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { J } from './gl-rules';

/** صفحة المركز المالي (قراءة بس): أرصدة القيود المرحّلة لحد تاريخ، لكل حساب وطرف */
@Injectable()
export class PositionRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  /** إيراد (4) وتكلفة (5) ومصروف (6) المرحَّلين في الفترة، من غير قيود الإقفال السنوي */
  periodResult(from: string, to: string): Promise<J[]> {
    return this.ds.query(
      `SELECT left(a.code, 1) AS root, sum(l.debit - l.credit)::numeric(20,6)::text AS net
      FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id JOIN gl_accounts a ON a.id = l.account_id
      WHERE j.status = 'posted' AND j.date BETWEEN $1::date AND $2::date AND left(a.code, 1) IN ('4', '5', '6') AND coalesce(j.source_type, '') <> 'year-closing'
      GROUP BY 1`,
      [from, to],
    );
  }

  /** صافي (مدين − دائن) لكل حساب وطرف؛ حسابات 4 و5 و6 داخلة عشان أرباح الفترة اللي لسه ماتقفلتش */
  balances(asOf: string | null): Promise<J[]> {
    return this.ds.query(
      `SELECT a.code, a.name, CASE WHEN l.party_type = 'subcontractor' THEN (SELECT s.name FROM subcontractors s WHERE s.id::text = l.party_id) ELSE (SELECT r.data->>'name' FROM legacy_records r WHERE r.id = l.party_id AND r.deleted_at IS NULL AND r.collection = CASE l.party_type
          WHEN 'supplier' THEN 'ledger.suppliers' WHEN 'customer' THEN 'clients.customers'
          WHEN 'equipment' THEN 'equipment' ELSE l.party_type || 's' END LIMIT 1) END AS party,
        sum(l.debit - l.credit)::numeric(20,6)::text AS net
      FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id JOIN gl_accounts a ON a.id = l.account_id
      WHERE j.status = 'posted' AND ($1::date IS NULL OR j.date <= $1::date)
      GROUP BY a.code, a.name, l.party_type, l.party_id
      HAVING sum(l.debit - l.credit) <> 0
      ORDER BY a.code`,
      [asOf],
    );
  }
}
