import { Injectable } from '@nestjs/common';
import type { Tx } from './funds.repository';
import { Money } from '../common/money';
import { AssetPayablesRepository } from './asset-payables.repository';
import { fifo, UNDATED } from './open-items-rules';

/** المتبقي على 2216 لمورد وأصل (`assetId` فاضي = رصيد افتتاحي). `available` = المتبقي ناقص السدادات اللي بانتظار الاعتماد */
export interface AssetPayable { supplierId: string; supplierName: string; assetId: string | null; assetCode: string; assetName: string; projectId: string | null; date: string; total: string; remaining: string; pending: string; available: string }

/**
 * المتبقي من التزامات شراء الأصول بالآجل — مصدر واحد للذمم «علينا» ولفحص السداد.
 *  - الأصل: التكلفة ناقص السدادات المعتمدة. - الرصيد الافتتاحي: اللي في القيد الافتتاحي وماغطّاش أصول قديمة مسجّلة.
 *  - سند صرف أو قيد يدوي على 2216 باسم المورد بيقفل الأقدم الأول.
 */
@Injectable()
export class AssetPayablesService {
  constructor(private readonly repo: AssetPayablesRepository) {}

  private async load(asOf: string, em?: Tx) {
    const posted = await this.repo.openingDate(em), od = posted && posted <= asOf ? posted : null;
    const [assets, pays, ledger] = await Promise.all([this.repo.assets(asOf, em), this.repo.payments(asOf, od, em), this.repo.ledger(asOf, em)]);
    const byAsset = new Map(pays.filter((p) => p.asset_id).map((p) => [p.asset_id!, p])), book = new Map(ledger.map((l) => [l.supplier_id, l]));
    return [...new Set([...assets.map((a) => a.supplier_id), ...book.keys()])].map((id) => {
      const mine = assets.filter((a) => a.supplier_id === id);
      // الأصول القديمة (قبل القطع) محسوبة جوه الافتتاحي، فمابتتعدّش مرتين
      const old = od ? Money.sum(mine.filter((a) => a.date < od).map((a) => Money.of(a.cost).minus(byAsset.get(a.id)?.before_opening ?? '0').toFixed())) : Money.zero();
      return { id, mine, old, book: book.get(id), byAsset, onOpening: pays.find((p) => !p.asset_id && p.supplier_id === id) };
    });
  }
  /** الأصول الآجلة من قبل تاريخ القطع اللي القيد الافتتاحي ناقصها: الناقص لكل مورد */
  async outsideOpening(asOf: string): Promise<Map<string, Money>> {
    return new Map((await this.load(asOf)).map((s) => [s.id, s.old.minus(s.book?.opening ?? '0').max0()] as const).filter(([, v]) => !v.isZero()));
  }

  async open(asOf = '9999-12-31', em?: Tx): Promise<AssetPayable[]> {
    const [suppliers, names] = await Promise.all([this.load(asOf, em), this.repo.suppliers(em)]), name = new Map(names.map((x) => [x.id, x.name]));
    const out: AssetPayable[] = [];
    for (const { id, mine, old, book: l, byAsset, onOpening: p } of suppliers) {
      const base = { supplierId: id, supplierName: name.get(id) ?? id };
      const rows = mine.map((a) => {
        const on = byAsset.get(a.id);
        return { ...base, assetId: a.id as string | null, assetCode: a.code, assetName: a.name, projectId: a.project_id, date: a.date, dueDate: null, total: Money.of(a.cost).toFixed(), amount: Money.of(a.cost).minus(on?.paid ?? '0').toFixed(), pending: on?.pending ?? '0' };
      });
      const manual = Money.of(l?.manual ?? '0'), total = Money.of(l?.opening ?? '0').minus(old).max0().plus(manual.neg().max0()), rest = total.minus(p?.paid ?? '0');
      if (!rest.isZero()) rows.push({ ...base, assetId: null, assetCode: '—', assetName: 'رصيد افتتاحي', projectId: null, date: UNDATED, dueDate: null, total: total.toFixed(), amount: rest.toFixed(), pending: p?.pending ?? '0' });
      for (const { amount, dueDate: _d, ...r } of fifo(rows, manual.max0().toFixed()).rows) out.push({ ...r, remaining: amount, pending: Money.of(r.pending).toFixed(), available: Money.of(amount).minus(r.pending).max0().toFixed() });
    }
    return out;
  }
  async one(supplierId: string, assetId: string | null, em?: Tx): Promise<AssetPayable | null> {
    return (await this.open(undefined, em)).find((r) => r.supplierId === supplierId && r.assetId === assetId) ?? null;
  }
}
