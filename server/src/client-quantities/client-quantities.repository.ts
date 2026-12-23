import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import type { ItemOut } from './client-quantities-rules';

export type Tx = EntityManager;
export type Kind = 'boq' | 'survey';
/** أسماء الجداول من قايمة ثابتة (مش من مدخلات المستخدم) */
const T = { boq: { head: 'client_boqs', items: 'client_boq_items', fk: 'boq_id' }, survey: { head: 'client_surveys', items: 'client_survey_items', fk: 'survey_id' } } as const;

export interface HeadRow { id: string; code: string; customer_id: string; project_id: string | null; title?: string; notes: string | null; survey_ids?: string[]; work_type?: string | null; location?: string | null;
  contract_id?: string | null; contract_link?: string | null; officer?: string | null; supervisor?: string | null; exec_date?: string | null; status: string; total: string; cancel_reason: string | null; rev: number; created_by: string | null; created_at: Date; updated_at: Date }
export interface ItemRow { line_no: number; code: string | null; name: string | null; unit: string | null; method?: string; length?: string | null; width?: string | null; height?: string | null; count_n?: string | null;
  qty: string; price: string; total: string; notes?: string | null; is_header?: boolean }

/** طبقة الوصول للمقايسات وأعمال الحصر — SQL بس */
@Injectable()
export class ClientQuantitiesRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private m(em?: Tx) { return em ?? this.ds.manager; }

  list(k: Kind, f: { customerId?: string; status?: string }): Promise<HeadRow[]> {
    const w: string[] = []; const p: unknown[] = [];
    if (f.customerId) { p.push(f.customerId); w.push(`customer_id = $${p.length}`); }
    if (f.status) { p.push(f.status); w.push(`status = $${p.length}`); }
    return this.ds.query(`SELECT * FROM ${T[k].head} ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY created_at DESC LIMIT 500`, p);
  }
  async get(k: Kind, id: string, em?: Tx, lock = false): Promise<HeadRow | null> {
    return (await this.m(em).query(`SELECT * FROM ${T[k].head} WHERE id::text = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]))[0] ?? null;
  }
  items(k: Kind, id: string, em?: Tx): Promise<ItemRow[]> { return this.m(em).query(`SELECT * FROM ${T[k].items} WHERE ${T[k].fk} = $1 ORDER BY line_no`, [id]); }
  newId(em: Tx): Promise<string> { return em.query(`SELECT gen_random_uuid() AS id`).then((r) => r[0].id); }
  async insert(em: Tx, k: Kind, id: string, h: Record<string, unknown>): Promise<void> {
    const cols = Object.keys(h);
    await em.query(`INSERT INTO ${T[k].head} (id, ${cols.join(', ')}) VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')})`, [id, ...cols.map((c) => h[c])]);
  }
  async update(em: Tx, k: Kind, id: string, set: Record<string, unknown>): Promise<void> {
    const c = Object.keys(set);
    await em.query(`UPDATE ${T[k].head} SET ${c.map((x, i) => `${x} = $${i + 2}`).join(', ')}, rev = rev + 1, updated_at = now() WHERE id = $1`, [id, ...c.map((x) => set[x])]);
  }
  /** استبدال البنود كلها جوه نفس معاملة التعديل (الأصل محفوظ في سجل التدقيق) */
  async replaceItems(em: Tx, k: Kind, id: string, items: ItemOut[]): Promise<void> {
    const old: { id: string; code: string | null; name: string | null }[] = k === 'boq' ? await em.query(`SELECT id::text AS id, code, name FROM client_boq_items WHERE boq_id = $1 ORDER BY line_no`, [id]) : [];
    const keyOf = (x: { code?: string | null; name?: string | null }) => `${x.code ?? ''}|${x.name ?? ''}`;
    const takeId = (x: { code?: string | null; name?: string | null }): string | null => {
      const at = old.findIndex((o) => keyOf(o) === keyOf(x));
      return at < 0 ? null : old.splice(at, 1)[0].id;
    };
    await em.query(`DELETE FROM ${T[k].items} WHERE ${T[k].fk} = $1`, [id]);
    let n = 0;
    for (const i of items) {
      n += 1;
      if (k === 'boq') await em.query(`INSERT INTO client_boq_items (boq_id, line_no, code, name, unit, qty, price, total, id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8, coalesce($9::uuid, gen_random_uuid()))`, [id, n, i.code, i.name, i.unit, i.qty, i.price, i.total, takeId(i)]);
      else await em.query(`INSERT INTO client_survey_items (survey_id, line_no, code, name, unit, method, length, width, height, count_n, qty, price, total, notes, is_header) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [id, n, i.code, i.name, i.unit, i.method, i.length, i.width, i.height, i.countN, i.qty, i.price, i.total, i.notes, i.isHeader]);
    }
  }
  async exists(collection: 'clients.customers' | 'projects', id: string): Promise<boolean> {
    return (await this.ds.query(`SELECT 1 FROM legacy_records WHERE collection = $1 AND id = $2 AND deleted_at IS NULL`, [collection, id])).length > 0;
  }
  async names(collection: 'clients.customers' | 'projects'): Promise<{ id: string; name: string }[]> {
    return this.ds.query(`SELECT id, COALESCE(data->>'name', data->>'title', id) AS name FROM legacy_records WHERE collection = $1 AND deleted_at IS NULL ORDER BY 2 LIMIT 2000`, [collection]);
  }
  /** أكواد الحصر الموجودة لنفس العميل (للربط بالمقايسة) */
  async surveyCodes(customerId: string): Promise<string[]> {
    return (await this.ds.query(`SELECT code FROM client_surveys WHERE customer_id = $1 AND status <> 'ملغي'`, [customerId])).map((r: { code: string }) => r.code);
  }

  /** عقود سارية للعميل (والمشروع لو محدد) — لقرار الربط التلقائي: بيتربط بس لو فيه عقد واحد بالظبط */
  async activeContracts(customerId: string, projectId: string | null, em?: Tx): Promise<{ id: string; code: string }[]> {
    return this.m(em).query(`SELECT id, code FROM client_contracts WHERE customer_id = $1 AND status = 'ساري' AND ($2::text IS NULL OR project_id = $2) ORDER BY created_at LIMIT 2`, [customerId, projectId]);
  }
  contract(id: string, em?: Tx): Promise<{ id: string; code: string; customer_id: string; project_id: string | null; status: string }[]> {
    return this.m(em).query(`SELECT id, code, customer_id, project_id, status FROM client_contracts WHERE id::text = $1`, [id]);
  }
  async contractCodes(ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const r: { id: string; code: string }[] = await this.ds.query(`SELECT id, code FROM client_contracts WHERE id = ANY($1::uuid[])`, [ids]);
    return new Map(r.map((x) => [x.id, x.code]));
  }
  unlinkedBoqs(em?: Tx): Promise<HeadRow[]> { return this.m(em).query(`SELECT * FROM client_boqs WHERE contract_id IS NULL AND status <> 'ملغي' ORDER BY created_at LIMIT 1000`); }
}
