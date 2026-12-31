import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { CmpItem } from './client-comparison-rules';

export interface Head { id: string; code: string; customer_id: string; project_id: string | null; title?: string | null; status: string }
export interface ContractRef extends Head { current_value: string }

/** قراءة بس لمقارنة الحصر بالمقايسة وسلسلة العقد — SQL هنا */
@Injectable()
export class ClientComparisonRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  customers(): Promise<{ id: string; name: string }[]> {
    return this.ds.query(`SELECT id, coalesce(data->>'name', id) AS name FROM legacy_records WHERE collection = 'clients.customers' AND deleted_at IS NULL ORDER BY 2 LIMIT 5000`);
  }
  surveys(customerId: string): Promise<Head[]> { return this.ds.query(`SELECT id, code, customer_id, project_id, status FROM client_surveys WHERE customer_id = $1 AND status <> 'ملغي' ORDER BY created_at DESC LIMIT 500`, [customerId]); }
  boqs(customerId: string): Promise<Head[]> { return this.ds.query(`SELECT id, code, customer_id, project_id, title, status FROM client_boqs WHERE customer_id = $1 AND status <> 'ملغي' ORDER BY created_at DESC LIMIT 500`, [customerId]); }
  contracts(customerId: string): Promise<ContractRef[]> { return this.ds.query(`SELECT id, code, customer_id, project_id, title, status, current_value FROM client_contracts WHERE customer_id = $1 AND status <> 'ملغي' ORDER BY created_at DESC LIMIT 500`, [customerId]); }
  async survey(id: string): Promise<Head | null> { return (await this.ds.query(`SELECT id, code, customer_id, project_id, status FROM client_surveys WHERE id::text = $1`, [id]))[0] ?? null; }
  async boq(id: string): Promise<Head | null> { return (await this.ds.query(`SELECT id, code, customer_id, project_id, title, status FROM client_boqs WHERE id::text = $1`, [id]))[0] ?? null; }
  async contract(id: string): Promise<ContractRef | null> { return (await this.ds.query(`SELECT id, code, customer_id, project_id, title, status, current_value FROM client_contracts WHERE id::text = $1`, [id]))[0] ?? null; }
  surveyItems(id: string): Promise<CmpItem[]> { return this.ds.query(`SELECT code, name, qty, total, is_header FROM client_survey_items WHERE survey_id::text = $1 ORDER BY line_no`, [id]); }
  boqItems(id: string): Promise<CmpItem[]> { return this.ds.query(`SELECT code, name, qty, total FROM client_boq_items WHERE boq_id::text = $1 ORDER BY line_no`, [id]); }
  /** سلسلة العقد: المستخلصات المعتمدة (صافي مستحق) والتحصيلات المسجّلة المربوطة بيها */
  async chain(contractId: string): Promise<{ certs: number; payable: string; retained: string; collections: number; collected: string }> {
    const c = (await this.ds.query(`SELECT count(*)::int AS n, coalesce(sum(payable), 0)::text AS payable FROM client_certificates WHERE contract_id::text = $1 AND status IN ('معتمد','محصّل جزئياً','محصّل')`, [contractId]))[0];
    const r = (await this.ds.query(`SELECT cumulative_retention::text AS s FROM (SELECT retention_amount AS cumulative_retention FROM client_certificates WHERE contract_id::text = $1 AND status IN ('معتمد','محصّل جزئياً','محصّل') ORDER BY cert_no DESC LIMIT 1) x`, [contractId]))[0];
    const k = (await this.ds.query(`SELECT count(*)::int AS n, coalesce(sum(k.amount + k.difference), 0)::text AS amount FROM client_collections k JOIN client_certificates c ON c.id = k.certificate_id WHERE c.contract_id::text = $1 AND k.status = 'مسجّل'`, [contractId]))[0];
    return { certs: c.n, payable: c.payable, retained: r?.s ?? '0', collections: k.n, collected: k.amount };
  }
}
