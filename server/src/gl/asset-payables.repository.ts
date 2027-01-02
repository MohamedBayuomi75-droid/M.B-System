import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { MANUAL_ENTRY, OPENING_ENTRY } from '../common/opening-entries';
import { stands } from './cheque-sql';

export interface CreditAsset { id: string; code: string; name: string; supplier_id: string; project_id: string | null; date: string; cost: string }
export interface AssetPaid { asset_id: string | null; supplier_id: string; paid: string; pending: string; before_opening: string }

/** التزامات شراء الأصول (2216): الأصول الآجلة، ودفعاتها، والرصيد الافتتاحي والقيود اليدوية على الحساب — قراءة بس */
@Injectable()
export class AssetPayablesRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private m(em?: EntityManager) { return em ?? this.ds.manager; }

  assets(asOf: string, em?: EntityManager): Promise<CreditAsset[]> {
    return this.m(em).query(`SELECT id::text AS id, code, name, supplier_id, project_id, acquire_date::text AS date, cost::text AS cost FROM fixed_assets
      WHERE fund = 'credit' AND status IN ('نشط', 'مستبعد', 'مباع') AND acquire_date <= $1::date ORDER BY acquire_date, code`, [asOf]);
  }
  /** المعتمد لحد التاريخ (من غير اللي شيكه ارتدّ لحد نفس التاريخ)، والمنتظر الاعتماد (أياً كان تاريخه)، واللي قبل الأرصدة الافتتاحية */
  payments(asOf: string, od: string | null, em?: EntityManager): Promise<AssetPaid[]> {
    return this.m(em).query(`SELECT p.asset_id::text AS asset_id, p.supplier_id, coalesce(sum(p.amount) FILTER (WHERE p.status = 'معتمد' AND p.pay_date <= $1::date AND ${stands('asset-payment', 'p.id', '$1')}), 0)::text AS paid,
        coalesce(sum(p.amount) FILTER (WHERE p.status = 'بانتظار الاعتماد'), 0)::text AS pending, coalesce(sum(p.amount) FILTER (WHERE p.status = 'معتمد' AND p.pay_date < $2::date), 0)::text AS before_opening
      FROM asset_payments p WHERE p.status IN ('معتمد', 'بانتظار الاعتماد') GROUP BY 1, 2`, [asOf, od]);
  }
  /** رصيد كل مورد على 2216 من القيد الافتتاحي (دائن موجب)، ومن القيود اليدوية والسندات (مدين موجب = سداد من برّه المستندات) */
  ledger(asOf: string, em?: EntityManager): Promise<{ supplier_id: string; opening: string; manual: string }[]> {
    return this.m(em).query(`SELECT l.party_id AS supplier_id, coalesce(sum(l.credit - l.debit) FILTER (WHERE ${OPENING_ENTRY}), 0)::text AS opening,
        coalesce(sum(l.debit - l.credit) FILTER (WHERE ${MANUAL_ENTRY} AND o.source_type IS NULL), 0)::text AS manual
      FROM gl_journal_lines l JOIN gl_journals j ON j.id = l.journal_id JOIN gl_accounts a ON a.id = l.account_id LEFT JOIN gl_journals o ON o.id = j.reversal_of
      WHERE a.system_key = 'ap.assets' AND j.status = 'posted' AND j.date <= $1::date AND l.party_type = 'supplier' GROUP BY 1`, [asOf]);
  }
  async openingDate(em?: EntityManager): Promise<string | null> { return (await this.m(em).query(`SELECT to_char(min(as_of), 'YYYY-MM-DD') AS d FROM gl_opening_sets WHERE status = 'posted'`))[0]?.d ?? null; }
  suppliers(em?: EntityManager): Promise<{ id: string; name: string }[]> { return this.m(em).query(`SELECT id, coalesce(nullif(data->>'name', ''), id) AS name FROM legacy_records WHERE collection = 'ledger.suppliers'`); }
}
