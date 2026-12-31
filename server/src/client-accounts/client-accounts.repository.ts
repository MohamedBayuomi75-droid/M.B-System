import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { CertLite } from './client-accounts-rules';

export interface CertRow extends CertLite { id: string; code: string; cert_date: string }
export interface CollRow { id: string; code: string; customer_id: string; project_id: string | null; collection_date: string; amount: string; method: string; /** الباقي اللي اتقفل مع التحصيل، وحسابه */ difference: string; difference_kind: string | null }
export interface ContractLite { id: string; customer_id: string; project_id: string | null; current_value: string }
export interface Counted { customer_id: string; project_id: string | null }

/** قراءة بس (تجميعات كشف الحساب والتقارير) — SQL هنا */
@Injectable()
export class ClientAccountsRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  /** العملاء مع الرصيد الافتتاحي المسجّل على بطاقة العميل */
  customers(): Promise<{ id: string; name: string; opening: string }[]> {
    return this.ds.query(`SELECT id, coalesce(data->>'name', id) AS name, coalesce(nullif(data->>'openingBalance', ''), '0') AS opening FROM legacy_records WHERE collection = 'clients.customers' AND deleted_at IS NULL ORDER BY 2 LIMIT 5000`);
  }
  projectNames(): Promise<{ id: string; name: string }[]> {
    return this.ds.query(`SELECT id, coalesce(data->>'name', id) AS name FROM legacy_records WHERE collection = 'projects' AND deleted_at IS NULL`);
  }
  async customer(id: string): Promise<{ id: string; name: string; opening: string } | null> {
    return (await this.ds.query(`SELECT id, coalesce(data->>'name', id) AS name, coalesce(nullif(data->>'openingBalance', ''), '0') AS opening FROM legacy_records WHERE collection = 'clients.customers' AND id = $1 AND deleted_at IS NULL`, [id]))[0] ?? null;
  }
  /** المستخلصات المعتمدة (معتمد/محصّل جزئياً/محصّل) */
  certs(customerId?: string): Promise<CertRow[]> {
    return this.ds.query(`SELECT id, code, customer_id, contract_id::text AS contract_id, project_id, cert_no, cert_date::text AS cert_date, payable, retention_amount FROM client_certificates WHERE status IN ('معتمد','محصّل جزئياً','محصّل') ${customerId ? 'AND customer_id = $1' : ''} ORDER BY cert_date, cert_no`, customerId ? [customerId] : []);
  }
  collections(customerId?: string): Promise<CollRow[]> {
    return this.ds.query(`SELECT id, code, customer_id, project_id, collection_date::text AS collection_date, amount, method, difference, difference_kind FROM client_collections WHERE status = 'مسجّل' ${customerId ? 'AND customer_id = $1' : ''} ORDER BY collection_date, code`, customerId ? [customerId] : []);
  }
  contracts(): Promise<ContractLite[]> { return this.ds.query(`SELECT id, customer_id, project_id, current_value FROM client_contracts WHERE status <> 'ملغي'`); }
  boqs(): Promise<Counted[]> { return this.ds.query(`SELECT customer_id, project_id FROM client_boqs WHERE status <> 'ملغي'`); }
  surveys(): Promise<Counted[]> { return this.ds.query(`SELECT customer_id, project_id FROM client_surveys WHERE status <> 'ملغي'`); }
}
