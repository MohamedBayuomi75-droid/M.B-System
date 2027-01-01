import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { bouncedOn } from '../gl/cheque-sql';

export type Tx = EntityManager;
export type Table = 'subcontractors' | 'subcontractor_contracts' | 'subcontractor_certificates' | 'subcontractor_payments';
export interface PartyRow { id: string; code: string; name: string; specialty: string | null; phone: string | null; address: string | null; tax_id: string | null; notes: string | null; active: boolean; rev: number }
export interface ContractRow { id: string; code: string; subcontractor_id: string; project_id: string; title: string; contract_date: string; retention_pct: string; total_value: string; notes: string | null; status: string; rev: number; created_by: string }
export interface ItemRow { id: string; contract_id: string; item_no: number; description: string; unit: string; qty: string; price: string; executed: string }
export interface CertRow {
  id: string; code: string; contract_id: string; subcontractor_id: string; project_id: string; cert_no: number; cert_date: string; retention_pct: string; withholding_pct: string; vat_pct: string;
  tax_unapproved: boolean; works: string; retention_amount: string; withholding_amount: string; vat_amount: string; payable: string; status: string;
  approval_request_id: string | null; cancel_reason: string | null; notes: string | null; rev: number; created_by: string;
}
export interface PaymentRow {
  id: string; code: string; subcontractor_id: string; kind: 'pay' | 'retention' | 'refund'; /** فيها جزء مقدم فوق المستحق بموافقة */ advance: boolean; pay_date: string; amount: string; method: string | null; treasury_id: string | null;
  transfer_ref: string | null; cheque_bank: string | null; cheque_due: string | null; notes: string | null; status: string; cancel_reason: string | null; rev: number; created_by: string; project_id: string | null;
  bank_fee: string; /** تاريخ ارتداد الشيك (من قايمة الدفعات بس) */ bounced_on?: string | null;
}
export interface LineRow { item_id: string; item_no: number; description: string; unit: string; contract_qty: string; previous: string; qty: string; price: string; value: string }

/** طبقة الوصول لمقاولي الباطن — SQL بس */
@Injectable()
export class SubcontractorsRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private m(em?: Tx) { return em ?? this.ds.manager; }

  async get<T>(table: Table, id: string, em?: Tx, lock = false): Promise<T | null> {
    const date = table === 'subcontractor_contracts' ? ', contract_date::text AS contract_date' : table === 'subcontractor_certificates' ? ', cert_date::text AS cert_date' : table === 'subcontractor_payments' ? ', pay_date::text AS pay_date' : '';
    return (await this.m(em).query(`SELECT *${date} FROM ${table} WHERE id::text = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]))[0] ?? null;
  }
  newId(em: Tx): Promise<string> { return em.query(`SELECT gen_random_uuid() AS id`).then((r) => r[0].id); }
  /** في شيك حي بنفس الرقم لنفس المقاول؟ */
  async chequeExists(em: Tx, subcontractorId: string, no: string): Promise<boolean> {
    return (await em.query(`SELECT 1 FROM subcontractor_payments WHERE subcontractor_id = $1 AND method = 'شيك' AND status <> 'ملغي' AND btrim(coalesce(transfer_ref, '')) = $2 LIMIT 1`, [subcontractorId, no])).length > 0;
  }
  async insert(em: Tx, table: string, c: Record<string, unknown>): Promise<void> {
    const k = Object.keys(c);
    await em.query(`INSERT INTO ${table} (${k.join(', ')}) VALUES (${k.map((_, i) => `$${i + 1}`).join(', ')})`, k.map((x) => c[x]));
  }
  async update(em: Tx, table: Table, id: string, set: Record<string, unknown>): Promise<void> {
    const k = Object.keys(set);
    await em.query(`UPDATE ${table} SET ${k.map((x, i) => `${x} = $${i + 2}, `).join('')}rev = rev + 1, updated_at = now() WHERE id = $1`, [id, ...k.map((x) => set[x])]);
  }

  parties(): Promise<PartyRow[]> { return this.ds.query(`SELECT * FROM subcontractors ORDER BY active DESC, name LIMIT 2000`); }
  async nameTaken(name: string, exceptId: string | null, em: Tx): Promise<boolean> {
    return (await em.query(`SELECT 1 FROM subcontractors WHERE lower(btrim(name)) = lower(btrim($1)) AND ($2::text IS NULL OR id::text <> $2)`, [name, exceptId])).length > 0;
  }
  contracts(subcontractorId?: string, em?: Tx): Promise<ContractRow[]> {
    return this.m(em).query(`SELECT *, contract_date::text AS contract_date FROM subcontractor_contracts WHERE ($1::text IS NULL OR subcontractor_id::text = $1) ORDER BY created_at DESC LIMIT 1000`, [subcontractorId ?? null]);
  }
  /** البنود السارية ومعاها المنفّذ من المستخلصات المعتمدة */
  items(contractId: string, em?: Tx): Promise<ItemRow[]> {
    return this.m(em).query(`SELECT i.id, i.contract_id, i.item_no, i.description, i.unit, i.qty, i.price,
        coalesce((SELECT sum(l.qty) FROM subcontractor_certificate_lines l JOIN subcontractor_certificates c ON c.id = l.certificate_id WHERE l.item_id = i.id AND c.status = 'معتمد'), 0)::numeric(18,5)::text AS executed
      FROM subcontractor_contract_items i WHERE i.contract_id = $1 AND i.active ORDER BY i.item_no`, [contractId]);
  }
  async retireItems(em: Tx, contractId: string): Promise<void> { await em.query(`UPDATE subcontractor_contract_items SET active = false WHERE contract_id = $1`, [contractId]); }
  certificates(contractId?: string): Promise<CertRow[]> {
    return this.ds.query(`SELECT *, cert_date::text AS cert_date FROM subcontractor_certificates WHERE ($1::text IS NULL OR contract_id::text = $1) ORDER BY created_at DESC LIMIT 1000`, [contractId ?? null]);
  }
  /** سطور المستخلص: «السابق» = المعتمد من المستخلصات الأقدم */
  lines(certificateId: string, em?: Tx): Promise<LineRow[]> {
    return this.m(em).query(`SELECT i.id AS item_id, i.item_no, i.description, i.unit, i.qty AS contract_qty, l.qty, l.price, l.value,
        coalesce((SELECT sum(p.qty) FROM subcontractor_certificate_lines p JOIN subcontractor_certificates pc ON pc.id = p.certificate_id
          WHERE p.item_id = i.id AND pc.status = 'معتمد' AND pc.cert_no < c.cert_no), 0)::numeric(18,5)::text AS previous
      FROM subcontractor_certificate_lines l JOIN subcontractor_contract_items i ON i.id = l.item_id JOIN subcontractor_certificates c ON c.id = l.certificate_id
      WHERE l.certificate_id = $1 ORDER BY i.item_no`, [certificateId]);
  }
  async clearLines(em: Tx, certificateId: string): Promise<void> { await em.query(`DELETE FROM subcontractor_certificate_lines WHERE certificate_id = $1`, [certificateId]); }
  async countCerts(contractId: string, statuses: string[], em: Tx): Promise<number> {
    return (await em.query(`SELECT count(*)::int AS n FROM subcontractor_certificates WHERE contract_id = $1 AND status = ANY($2)`, [contractId, statuses]))[0].n;
  }
  async laterLive(contractId: string, certNo: number, em: Tx): Promise<number> {
    return (await em.query(`SELECT count(*)::int AS n FROM subcontractor_certificates WHERE contract_id = $1 AND cert_no > $2 AND status NOT IN ('ملغي','مرفوض')`, [contractId, certNo]))[0].n;
  }
  async nextNo(em: Tx, contractId: string): Promise<number> {
    return (await em.query(`SELECT (coalesce(max(cert_no), 0) + 1)::int AS n FROM subcontractor_certificates WHERE contract_id = $1`, [contractId]))[0].n;
  }
  /** خامات اتصرفت من المخزن للمقاول (قيمة الحركة = الكمية × التكلفة المثبّتة) */
  async materials(subcontractorId?: string, em?: Tx): Promise<{ subcontractor_id: string; id: string; date: string; item: string; qty: string; value: string }[]> {
    return this.m(em).query(`SELECT m.data->>'subcontractorId' AS subcontractor_id, m.id, coalesce(m.data->>'date', '') AS date, coalesce(i.data->>'name', m.data->>'itemId') AS item,
        (m.data->>'qty')::numeric::text AS qty, round((m.data->>'qty')::numeric * coalesce((m.data->>'unitCost')::numeric, 0), 6)::text AS value
      FROM legacy_records m LEFT JOIN legacy_records i ON i.collection = 'warehouses.items' AND i.id = m.data->>'itemId'
      WHERE m.collection = 'warehouses.movements' AND m.deleted_at IS NULL AND m.data->>'type' = 'out' AND m.data->>'subcontractorId' IS NOT NULL
        AND ($1::text IS NULL OR m.data->>'subcontractorId' = $1) ORDER BY 3, m.id`, [subcontractorId ?? null]);
  }
  payments(subcontractorId?: string, em?: Tx): Promise<PaymentRow[]> {
    return this.m(em).query(`SELECT p.*, p.pay_date::text AS pay_date, ${bouncedOn('subcontractor-payment', 'p.id')}::text AS bounced_on FROM subcontractor_payments p WHERE ($1::text IS NULL OR p.subcontractor_id::text = $1) ORDER BY p.created_at DESC, p.code DESC LIMIT 5000`, [subcontractorId ?? null]);
  }
  /** مستخلصات مقاول واحد (كلها) — جوه المعاملة */
  partyCerts(subcontractorId: string, em?: Tx): Promise<CertRow[]> {
    return this.m(em).query(`SELECT *, cert_date::text AS cert_date FROM subcontractor_certificates WHERE subcontractor_id::text = $1 ORDER BY created_at`, [subcontractorId]);
  }
  projects(): Promise<{ id: string; name: string }[]> {
    return this.ds.query(`SELECT id, coalesce(data->>'name', id) AS name FROM legacy_records WHERE collection = 'projects' AND deleted_at IS NULL ORDER BY 2 LIMIT 2000`);
  }
}
