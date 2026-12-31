import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { bouncedOn } from '../gl/cheque-sql';

export type Tx = EntityManager;
export interface AssetRow {
  id: string; code: string; name: string; category: string; acquire_date: string; cost: string; salvage: string; life_months: number | null; annual_rate: string | null; depreciation_from: string; opening_accumulated: string;
  cost_center_id: string; project_id: string | null; equipment_id: string | null; fund: string; treasury_id: string | null; supplier_id: string | null; reference: string | null; notes: string | null; status: string; rev: number;
  created_by: string; created_at: Date; updated_by: string | null; approved_by: string | null; approved_at: Date | null; reject_reason: string | null; cancel_reason: string | null;
  /** مجمع الأقساط المعتمدة، والأقساط اللي بانتظار الاعتماد */
  depreciated: string; dep_pending: string; last_month: string | null;
  cc_code: string; cc_name: string; cc_kind: string; equipment_name: string | null; supplier_name: string | null; treasury_name: string | null; disposal: { id: string; kind: string; status: string; rev: number } | null;
}
export interface RunRow { id: string; code: string; month: string; run_date: string; total: string; notes: string | null; status: string; rev: number; created_by: string; approved_by: string | null; reject_reason: string | null; cancel_reason: string | null; assets: number; journal: string | null }
export interface LineRow { asset_id: string; month: string; amount: string; category: string; side: 'ops' | 'admin'; cost_center_id: string; project_id: string | null; asset_code: string; asset_name: string; cc_name: string }
export interface DisposalRow {
  id: string; code: string; asset_id: string; kind: string; disposal_date: string; proceeds: string; treasury_id: string | null; treasury_name: string | null; buyer: string | null; reason: string | null; cost: string; accumulated: string; status: string; rev: number;
  created_by: string; approved_by: string | null; reject_reason: string | null; cancel_reason: string | null; journal: string | null;
}
export interface PaymentRow {
  id: string; code: string; asset_id: string | null; supplier_id: string; pay_date: string; amount: string; treasury_id: string; reference: string | null; notes: string | null; status: string; rev: number; created_by: string; approved_by: string | null;
  reject_reason: string | null; cancel_reason: string | null; asset_code: string | null; asset_name: string | null; project_id: string | null; supplier_name: string | null; treasury_name: string | null; journal: string | null;
  method: string | null; cheque_bank: string | null; cheque_due: string | null; bank_fee: string; bounced_on: string | null;
}
export type Table = 'fixed_assets' | 'depreciation_runs' | 'fixed_asset_disposals' | 'asset_payments';
const JOURNAL = (type: string, id: string) => `(SELECT j.number FROM gl_journals j WHERE j.source_type = '${type}' AND j.source_id = ${id}::text AND j.status = 'posted')`;
const ASSET = `SELECT a.*, a.acquire_date::text AS acquire_date, c.code AS cc_code, c.name AS cc_name, c.kind AS cc_kind, coalesce(d.done, 0)::text AS depreciated, coalesce(d.waiting, 0)::text AS dep_pending, d.last_month,
    coalesce(q.data->>'name', q.data->>'typeLabel', q.data->>'code') AS equipment_name, s.data->>'name' AS supplier_name, t.name AS treasury_name,
    (SELECT jsonb_build_object('id', x.id, 'kind', x.kind, 'status', x.status, 'rev', x.rev) FROM fixed_asset_disposals x WHERE x.asset_id = a.id AND x.status IN ('بانتظار الاعتماد', 'معتمد')) AS disposal
  FROM fixed_assets a JOIN cost_centers c ON c.id = a.cost_center_id LEFT JOIN treasuries t ON t.id::text = a.treasury_id
  LEFT JOIN legacy_records q ON q.collection = 'equipment' AND q.id = a.equipment_id LEFT JOIN legacy_records s ON s.collection = 'ledger.suppliers' AND s.id = a.supplier_id
  LEFT JOIN LATERAL (SELECT sum(l.amount) FILTER (WHERE r.status = 'معتمد') AS done, sum(l.amount) FILTER (WHERE r.status <> 'معتمد') AS waiting, max(l.month) AS last_month
    FROM depreciation_lines l JOIN depreciation_runs r ON r.id = l.run_id WHERE l.asset_id = a.id AND l.live) d ON true`;
const RUN = `SELECT r.*, r.run_date::text AS run_date, (SELECT count(DISTINCT l.asset_id)::int FROM depreciation_lines l WHERE l.run_id = r.id) AS assets, ${JOURNAL('asset-depreciation', 'r.id')} AS journal FROM depreciation_runs r`;
const DISPOSAL = `SELECT x.*, x.disposal_date::text AS disposal_date, t.name AS treasury_name, ${JOURNAL('asset-disposal', 'x.id')} AS journal FROM fixed_asset_disposals x LEFT JOIN treasuries t ON t.id::text = x.treasury_id`;
const PAYMENT = `SELECT p.*, p.pay_date::text AS pay_date, p.amount::text AS amount, p.cheque_due::text AS cheque_due, p.bank_fee::text AS bank_fee, ${bouncedOn('asset-payment', 'p.id')}::text AS bounced_on, a.code AS asset_code, a.name AS asset_name, a.project_id, s.data->>'name' AS supplier_name, t.name AS treasury_name, ${JOURNAL('asset-payment', 'p.id')} AS journal
  FROM asset_payments p LEFT JOIN fixed_assets a ON a.id = p.asset_id LEFT JOIN legacy_records s ON s.collection = 'ledger.suppliers' AND s.id = p.supplier_id LEFT JOIN treasuries t ON t.id::text = p.treasury_id`;

/** طبقة الوصول للأصول الثابتة — SQL بس */
@Injectable()
export class FixedAssetsRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private m(em?: Tx) { return em ?? this.ds.manager; }

  /** عمليات الإهلاك والبيع بتتعمل ورا بعض، فمفيش تشغيلين لنفس الشهر في نفس اللحظة */
  async lock(em: Tx): Promise<void> { await em.query(`SELECT pg_advisory_xact_lock(hashtext('fixed-assets'))`); }
  assets(em?: Tx): Promise<AssetRow[]> { return this.m(em).query(`${ASSET} ORDER BY a.code DESC`); }
  async asset(id: string, em?: Tx): Promise<AssetRow | null> {
    if (em) await em.query(`SELECT 1 FROM fixed_assets WHERE id::text = $1 FOR UPDATE`, [id]);
    return (await this.m(em).query(`${ASSET} WHERE a.id::text = $1`, [id]))[0] ?? null;
  }
  /** الشهور اللي ليها قسط شغّال لكل أصل: الأصل ← (الشهر ← القسط) */
  async liveMonths(em?: Tx, assetId?: string): Promise<Map<string, Map<string, string>>> {
    const out = new Map<string, Map<string, string>>();
    for (const r of await this.m(em).query(`SELECT asset_id, month, amount::text AS amount FROM depreciation_lines WHERE live${assetId ? ' AND asset_id::text = $1' : ''}`, assetId ? [assetId] : [])) (out.get(r.asset_id) ?? out.set(r.asset_id, new Map()).get(r.asset_id)!).set(r.month, r.amount);
    return out;
  }
  /** تواريخ الاستبعاد المنتظرة أو المعتمدة */
  async disposalDates(em?: Tx): Promise<Map<string, string>> {
    return new Map((await this.m(em).query(`SELECT asset_id, disposal_date::text AS d FROM fixed_asset_disposals WHERE status IN ('بانتظار الاعتماد', 'معتمد')`)).map((r: { asset_id: string; d: string }) => [r.asset_id, r.d]));
  }
  async openingDate(em?: Tx): Promise<string | null> { return (await this.m(em).query(`SELECT to_char(min(as_of), 'YYYY-MM-DD') AS d FROM gl_opening_sets WHERE status = 'posted'`))[0]?.d ?? null; }
  async center(id: string, em?: Tx): Promise<{ id: string; kind: string; active: boolean; project_id: string | null } | null> { return (await this.m(em).query(`SELECT id, kind, active, project_id FROM cost_centers WHERE id = $1`, [id]))[0] ?? null; }
  centers(): Promise<{ id: string; code: string; name: string; kind: string; projectId: string | null }[]> {
    return this.ds.query(`SELECT id, code, name, kind, project_id AS "projectId" FROM cost_centers WHERE active ORDER BY array_position(ARRAY['equipment', 'admin', 'shared', 'project', 'supply', 'other'], kind), code`);
  }
  async exists(collection: 'equipment' | 'ledger.suppliers', id: string, em?: Tx): Promise<boolean> { return (await this.m(em).query(`SELECT 1 FROM legacy_records WHERE collection = $1 AND id = $2 AND deleted_at IS NULL`, [collection, id])).length > 0; }
  names(collection: 'equipment' | 'ledger.suppliers'): Promise<{ id: string; name: string }[]> {
    return this.ds.query(`SELECT id, concat_ws(' — ', coalesce(nullif(data->>'name', ''), nullif(data->>'typeLabel', ''), id), nullif(data->>'plate', '')) AS name FROM legacy_records WHERE collection = $1 AND deleted_at IS NULL ORDER BY 2 LIMIT 3000`, [collection]);
  }
  /** المعدة ليها بطاقة أصل شغّالة تانية؟ */
  async equipmentTaken(equipmentId: string, exceptId: string | null, em: Tx): Promise<string | null> {
    return (await em.query(`SELECT code FROM fixed_assets WHERE equipment_id = $1 AND status IN ('بانتظار الاعتماد', 'نشط') AND ($2::text IS NULL OR id::text <> $2)`, [equipmentId, exceptId]))[0]?.code ?? null;
  }
  linkedEquipment(): Promise<{ equipment_id: string }[]> { return this.ds.query(`SELECT equipment_id FROM fixed_assets WHERE equipment_id IS NOT NULL AND status IN ('بانتظار الاعتماد', 'نشط')`); }
  async userNames(ids: (string | null)[]): Promise<Map<string, string>> {
    return new Map((await this.ds.query(`SELECT id::text AS id, coalesce(nullif(name, ''), username) AS name FROM users WHERE id::text = ANY($1)`, [ids.filter(Boolean)])).map((r: { id: string; name: string }) => [r.id, r.name]));
  }
  async acquisitionJournal(id: string): Promise<string | null> { return (await this.ds.query(`SELECT ${JOURNAL('asset-acquisition', '$1')} AS n`, [id]))[0].n; }

  /** تشغيلات الإهلاك وسدادات الموردين المنتظرة الاعتماد: عدد التشغيلات، ومشروع كل سداد (للنطاق) */
  async pendingDocs(): Promise<{ runs: number; payments: (string | null)[] }> {
    const [r] = await this.ds.query(`SELECT (SELECT count(*)::int FROM depreciation_runs WHERE status = 'بانتظار الاعتماد') AS runs, (SELECT coalesce(json_agg(a.project_id), '[]') FROM asset_payments p LEFT JOIN fixed_assets a ON a.id = p.asset_id WHERE p.status = 'بانتظار الاعتماد') AS payments`);
    return r;
  }

  // ---------- تشغيلات الإهلاك
  runs(): Promise<RunRow[]> { return this.ds.query(`${RUN} ORDER BY r.month DESC, r.code DESC LIMIT 500`); }
  async run(id: string, em?: Tx): Promise<RunRow | null> {
    if (em) await em.query(`SELECT 1 FROM depreciation_runs WHERE id::text = $1 FOR UPDATE`, [id]);
    return (await this.m(em).query(`${RUN} WHERE r.id::text = $1`, [id]))[0] ?? null;
  }
  lines(runId: string): Promise<LineRow[]> {
    return this.ds.query(`SELECT l.*, l.amount::text AS amount, a.code AS asset_code, a.name AS asset_name, c.name AS cc_name FROM depreciation_lines l JOIN fixed_assets a ON a.id = l.asset_id JOIN cost_centers c ON c.id = l.cost_center_id WHERE l.run_id::text = $1 ORDER BY a.code, l.month`, [runId]);
  }
  assetLines(assetId: string): Promise<{ month: string; amount: string; run: string; status: string; journal: string | null }[]> {
    return this.ds.query(`SELECT l.month, l.amount::text AS amount, r.code AS run, r.status, ${JOURNAL('asset-depreciation', 'r.id')} AS journal FROM depreciation_lines l JOIN depreciation_runs r ON r.id = l.run_id WHERE l.asset_id::text = $1 AND l.live ORDER BY l.month`, [assetId]);
  }
  async addLines(em: Tx, runId: string, rows: Omit<LineRow, 'asset_code' | 'asset_name' | 'cc_name'>[]): Promise<void> {
    await em.query(`INSERT INTO depreciation_lines (run_id, asset_id, month, amount, category, side, cost_center_id, project_id) SELECT $1, x.asset_id, x.month, x.amount, x.category, x.side, x.cost_center_id, x.project_id
      FROM jsonb_to_recordset($2::jsonb) AS x(asset_id uuid, month text, amount numeric, category text, side text, cost_center_id text, project_id text)`, [runId, JSON.stringify(rows)]);
  }
  async retireLines(em: Tx, runId: string): Promise<void> { await em.query(`UPDATE depreciation_lines SET live = false WHERE run_id::text = $1`, [runId]); }
  /** أصل من أصول التشغيل له قسط أحدث في تشغيل تاني، أو عليه بيع/استبعاد */
  async laterMoves(runId: string, em: Tx): Promise<string | null> {
    return (await em.query(`SELECT a.code FROM (SELECT asset_id, max(month) AS month FROM depreciation_lines WHERE run_id::text = $1 AND live GROUP BY 1) m JOIN fixed_assets a ON a.id = m.asset_id
      WHERE EXISTS (SELECT 1 FROM depreciation_lines l WHERE l.asset_id = m.asset_id AND l.live AND l.run_id::text <> $1 AND l.month > m.month)
         OR EXISTS (SELECT 1 FROM fixed_asset_disposals d WHERE d.asset_id = m.asset_id AND d.status IN ('بانتظار الاعتماد', 'معتمد')) ORDER BY 1 LIMIT 1`, [runId]))[0]?.code ?? null;
  }

  // ---------- البيع والاستبعاد
  disposals(assetId: string): Promise<DisposalRow[]> { return this.ds.query(`${DISPOSAL} WHERE x.asset_id::text = $1 ORDER BY x.created_at DESC`, [assetId]); }
  async disposal(id: string, em?: Tx): Promise<DisposalRow | null> {
    if (em) await em.query(`SELECT 1 FROM fixed_asset_disposals WHERE id::text = $1 FOR UPDATE`, [id]);
    return (await this.m(em).query(`${DISPOSAL} WHERE x.id::text = $1`, [id]))[0] ?? null;
  }

  // ---------- سداد التزامات الشراء بالآجل (2216)
  payments(assetId?: string): Promise<PaymentRow[]> { return this.ds.query(`${PAYMENT}${assetId ? ' WHERE p.asset_id::text = $1' : ''} ORDER BY p.created_at DESC LIMIT 2000`, assetId ? [assetId] : []); }
  async payment(id: string, em?: Tx): Promise<PaymentRow | null> {
    if (em) await em.query(`SELECT 1 FROM asset_payments WHERE id::text = $1 FOR UPDATE`, [id]);
    return (await this.m(em).query(`${PAYMENT} WHERE p.id::text = $1`, [id]))[0] ?? null;
  }
  async hasPayments(assetId: string, em: Tx): Promise<boolean> { return (await em.query(`SELECT 1 FROM asset_payments WHERE asset_id::text = $1 AND status IN ('بانتظار الاعتماد', 'معتمد') LIMIT 1`, [assetId])).length > 0; }

  newId(em: Tx): Promise<string> { return em.query(`SELECT gen_random_uuid() AS id`).then((r) => r[0].id); }
  async insert(em: Tx, table: Table, c: Record<string, unknown>): Promise<void> {
    const k = Object.keys(c);
    await em.query(`INSERT INTO ${table} (${k.join(', ')}) VALUES (${k.map((_, i) => `$${i + 1}`).join(', ')})`, k.map((x) => c[x]));
  }
  async update(em: Tx, table: Table, id: string, set: Record<string, unknown>): Promise<void> {
    const k = Object.keys(set);
    await em.query(`UPDATE ${table} SET ${k.map((x, i) => `${x} = $${i + 2}, `).join('')}rev = rev + 1, updated_at = now() WHERE id = $1`, [id, ...k.map((x) => set[x])]);
  }
  async addEvent(em: Tx, type: string, id: string, payload: Record<string, unknown>, by: string): Promise<void> {
    const [{ n }] = await em.query(`SELECT count(*)::int AS n FROM integration_events WHERE aggregate_type = 'fixed-asset' AND aggregate_id = $1`, [id]);
    await em.query(`INSERT INTO integration_events (event_type, aggregate_type, aggregate_id, idempotency_key, payload, created_by) VALUES ($1, 'fixed-asset', $2, $3, $4::jsonb, $5) ON CONFLICT (idempotency_key) DO NOTHING`,
      [type, id, `${type}:${id}:${n + 1}`, JSON.stringify(payload), by]);
  }
}
