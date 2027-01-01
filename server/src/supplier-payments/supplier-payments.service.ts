import { PartyStatusService } from '../party-status/party-status.service';
import { deepFreeze, sharedRows } from '../common/coalesce';
import { bucket } from '../common/indexed';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { FundsService } from '../gl/funds.service';
import { GlService } from '../gl/gl.service';
import { CHEQUE, TRANSFER } from '../gl/payment-lines';
import { paymentTerms } from '../gl/payment-terms';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomBytes } from 'node:crypto';
import { DataSource, EntityManager, QueryRunner } from 'typeorm';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import type { DocChangeDto, RecordChangeDto } from '../data/data.dto';
import { DataService } from '../data/data.service';
import { NumberingService } from '../numbering/numbering.service';
import { Inv, paidByInvoice, returnedByInvoice, Supplier } from '../supplier-invoices/invoice-rules';
import { CancelPaymentDto, ClassifyPaymentDto, CreatePaymentDto, LinkPaymentDto, ListPaymentsQuery, StatementQuery, UpdatePaymentDto } from './supplier-payments.dto';
import { balanceDiff, directionOf, filterPayments, Pay, statementF05 } from './payment-rules';
import { supplierDue } from './supplier-due';

const COLL = 'ledger.payments';
const s = (v: unknown) => (v == null ? '' : String(v));
interface Rec { id: string; data: Record<string, any>; rev: number } // eslint-disable-line @typescript-eslint/no-explicit-any
/** مبلغ (نص عشري) ← رقم JSON بنفس شكل الواجهة القديمة، بس لو بيتمثّل بالظبط (15 رقم) */
function jsonNumber(x: Money): number {
  const t = x.toString();
  if (t.replace(/[.-]/g, '').replace(/^0+/, '').length > 15) throw new UnprocessableEntityException({ statusCode: 422, code: 'PRECISION_LIMIT', message: 'المبلغ أطول من اللي يتخزّن بدقة' });
  return Number(t);
}
const amt = (v: unknown) => Money.fromNumberUnsafe(Number(v) || 0);
const egp = (v: Money) => `${Number(v.toFixed(2)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م`;
/** اللي هيخرج للمورد أكتر من المستحق له: مابيتسجّلش غير بتأكيد إنه دفعة مقدمة (زي سلفة الموظفين) */
function overBalance(name: string, net: Money, amount: Money): ConflictException {
  const owed = net.max0(), excess = amount.minus(owed);
  return new ConflictException({ statusCode: 409, code: 'OVER_BALANCE', owed: owed.toFixed(), excess: excess.toFixed(),
    message: `المبلغ ${egp(amount)} أكبر من المستحق لـ «${name}» (${egp(owed)}) — الزيادة ${egp(excess)} لازم تتأكد إنها دفعة مقدمة على حسابه` });
}

/**
 * دفعات الموردين والتخصيص والرصيد (7.3.4، DEC-0113).
 *  - الإضافة زي النافذة القديمة: دفعة عامة، أو موزّعة (سجل لكل فاتورة بنفس batchId + الباقي بالفرق الدقيق، س1)، و**من غير تجاوز** باقي الفاتورة (B-72).
 *  - رقم داخلي سنوي `PV-` للدفعة كلها (NO_GAPS)، و`paymentNo` لكل سجل من نفس العدّاد العام بتاع الواجهة القديمة (settings.nextPaymentNo) في نفس المعاملة.
 *  - حدث `supplier-payment.posted` مرة واحدة للدفعة (DEC-0104). مفيش قيود محاسبية.
 *  - التعديل سجل واحد زي القديم (س2). ومراجعة الدفعات من غير اتجاه دفعة بدفعة (B-53).
 *  - الرصيد وكشف الحساب بقاعدة F-05، ومعاهم الرصيد بالطريقة الحالية وعلامة الفرق (DEC-0113 د-2).
 */
const BAL_MEMO = new Map<string, { deps: unknown[]; v: ReturnType<typeof balanceDiff> }>();
@Injectable()
export class SupplierPaymentsService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly data: DataService, private readonly numbering: NumberingService, private readonly gl: GlService, private readonly funds: FundsService, private readonly partyStatus: PartyStatusService) {}

  private all(c: string, qr?: { manager: EntityManager }): Promise<Rec[]> {
    return sharedRows(this.ds, c, qr?.manager) as Promise<Rec[]>; // 12.5ج: نفس كاش الصفوف المشترك (متجمّد — للقراية بس)
  }
  private async doc(key: string, qr: QueryRunner): Promise<{ data: Record<string, unknown>; rev: number }> {
    const [r] = await qr.query(`SELECT data, rev FROM docs WHERE key = $1`, [key]);
    return { data: (r?.data && typeof r.data === 'object' ? r.data : {}) as Record<string, unknown>, rev: r?.rev ?? 0 };
  }
  private assert(u: AuthUser, action: 'view' | 'add' | 'edit' | 'delete') {
    const ok = action === 'view' ? ['ledger.payments', 'ledger.suppliers'].some((p) => hasPagePermission(u.permissions, p, 'view')) : hasPagePermission(u.permissions, 'ledger.payments', action);
    if (!ok) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: action === 'delete' ? '🔒 ماعندكش صلاحية إلغاء الدفعات' : action === 'edit' ? '🔒 ماعندكش صلاحية تعديل الدفعات' : action === 'add' ? '🔒 ماعندكش صلاحية إضافة دفعات' : 'ليس لديك صلاحية على الدفعات' });
  }

  private view(p: Pay, rev: number, sups: Map<string, Supplier>, invs: Map<string, Inv>) {
    const inv = p.invoiceId ? invs.get(p.invoiceId) : undefined;
    return { ...p, rev, supplierName: s(sups.get(p.supplierId)?.name), invoiceNo: inv ? s(inv.invoiceNo) : '', unclassified: !directionOf(p) };
  }

  async list(u: AuthUser, q: ListPaymentsQuery) {
    this.assert(u, 'view');
    const [pays, sups, invs] = await Promise.all([this.all(COLL), this.all('ledger.suppliers'), this.all('ledger.invoices')]);
    const sm = new Map<string, Supplier>(sups.map((x) => [x.id, { ...x.data, id: x.id }]));
    const im = new Map<string, Inv>(invs.map((x) => [x.id, { ...x.data, id: x.id }]));
    const revs = new Map(pays.map((x) => [x.id, x.rev]));
    const rows = filterPayments(pays.map((x) => ({ ...x.data, id: x.id })), q, sm, im);
    return {
      // الشيك اللي ارتدّ ظاهر في القايمة، ومش محسوب في المدفوع
      totals: { count: rows.length, total: rows.reduce((a, b) => a + (b.chequeBounced ? 0 : Number(b.amount || 0)), 0) },
      years: [...new Set(pays.map((p) => s(p.data.date).slice(0, 4)).filter(Boolean))].sort((a, b) => b.localeCompare(a)),
      methods: [...new Set(pays.map((p) => s(p.data.method)).filter(Boolean))],
      unclassifiedCount: pays.filter((p) => !directionOf(p.data)).length,
      rows: rows.map((p) => this.view(p, revs.get(p.id) ?? 0, sm, im)),
    };
  }

  async get(u: AuthUser, id: string) {
    this.assert(u, 'view');
    const [pays, sups, invs] = await Promise.all([this.all(COLL), this.all('ledger.suppliers'), this.all('ledger.invoices')]);
    const r = pays.find((x) => x.id === id);
    if (!r) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'الدفعة غير موجودة' });
    const sm = new Map<string, Supplier>(sups.map((x) => [x.id, { ...x.data, id: x.id }]));
    const im = new Map<string, Inv>(invs.map((x) => [x.id, { ...x.data, id: x.id }]));
    const batch = r.data.batchId ? pays.filter((x) => x.data.batchId === r.data.batchId) : [r];
    const events = await this.ds.query(`SELECT event_type AS type, idempotency_key AS key FROM integration_events WHERE aggregate_type = 'supplier-payment' AND aggregate_id = $1 ORDER BY seq`, [s(r.data.batchId) || id]);
    return { ...this.view({ ...r.data, id }, r.rev, sm, im), batch: batch.map((x) => this.view({ ...x.data, id: x.id }, x.rev, sm, im)), events };
  }

  /** المستحق للمورد دلوقتي بعد الدفعات اللي على الحساب (قاعدة شاشة «علينا»): الصافي، والفواتير المفتوحة الأقدم الأول */
  async due(u: AuthUser, supplierId: string) {
    this.assert(u, 'view');
    const { name, net, onAccount, docs } = await this.owed(supplierId);
    return { supplierId, name, net: net.toFixed(), onAccount: onAccount.toFixed(), docs };
  }
  private async owed(supplierId: string, em?: EntityManager, exceptPaymentId?: string) {
    const at = em && { manager: em };
    const [sups, invs, pays] = await Promise.all([this.all('ledger.suppliers', at), this.all('ledger.invoices', at), this.all(COLL, at)]);
    const sp = sups.find((x) => x.id === supplierId);
    if (!sp) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المورد غير موجود' });
    const of = (xs: Rec[]) => xs.filter((x) => x.data.supplierId === supplierId && x.id !== exceptPaymentId).map((x) => ({ ...x.data, id: x.id }));
    return { name: s(sp.data.name), ...supplierDue({ ...sp.data, id: sp.id }, of(invs), of(pays)) };
  }
  /** الحفظ من مسار المزامنة: بعد الطلب كله، مايبقاش فيه مورد واخد أكتر من حقه بسبب دفعة في الطلب ده (المقدمة ليها نافذتها) */
  async assertWithinDue(em: EntityManager, writes: { collection: string; id: string; before: Record<string, unknown> | null; after: Record<string, unknown> }[]): Promise<void> {
    const pays = writes.filter((w) => w.collection === COLL && w.after.direction === 'pay');
    if (!pays.length) return;
    // الدفاتر بتتقرا وتترتّب على الموردين مرة واحدة للطلب كله، مهما كان عدد الموردين اللي فيه
    const colls = ['ledger.suppliers', 'ledger.invoices', COLL], books = await Promise.all(colls.map((c) => this.all(c, { manager: em })));
    const arrange = (after: boolean) => books.map((rows, i) => {
      const m = new Map(rows.map((r) => [r.id, r.data])), by = new Map<string, Pay[]>();
      if (after) for (const w of writes) if (w.collection === colls[i]) m.set(w.id, w.after);
      for (const [id, data] of m) { const k = i ? s(data.supplierId) : id, of = by.get(k); if (of) of.push({ ...data, id } as Pay); else by.set(k, [{ ...data, id } as Pay]); }
      return by;
    });
    const before = arrange(false), final = arrange(true);
    for (const supplierId of new Set(pays.map((w) => s(w.after.supplierId)))) {
      const net = (by: Map<string, Pay[]>[]) => {
        const [sp, invs, old] = by.map((m) => m.get(supplierId) ?? []);
        return { name: s(sp[0]?.name), net: Money.of(statementF05({ ...sp[0], id: supplierId }, invs, old).closing) };
      };
      const now = net(final), was = net(before).net;
      if (now.net.isNegative() && now.net.cmp(was) < 0) {
        const added = Money.sum(pays.filter((w) => w.after.supplierId === supplierId).map((w) => amt(w.after.amount).minus(w.before?.supplierId === supplierId && w.before.direction === 'pay' ? amt(w.before.amount) : amt(0)).toFixed()));
        throw overBalance(now.name, now.net.plus(added), added);
      }
    }
  }

  /** الفواتير اللي ليها باقي للمورد (نفس قايمة النافذة: مش مرتجع، مش ملغية، الباقي > 0.009، الأحدث الأول) */
  async openInvoices(u: AuthUser, supplierId: string, keepPaymentId?: string) {
    this.assert(u, 'view');
    const [invs, pays] = await Promise.all([this.all('ledger.invoices'), this.all(COLL)]);
    const keep = keepPaymentId ? pays.find((p) => p.id === keepPaymentId) : undefined;
    const paid = paidByInvoice(pays.filter((p) => p.id !== keepPaymentId).map((p) => p.data));
    const returned = returnedByInvoice(invs.map((i) => i.data)); // D-0020: الباقي = الصافي − المرتجعات − المدفوع
    return invs.filter((i) => i.data.supplierId === supplierId && !i.data.isReturn && !i.data.cancelled)
      .map((i) => ({ id: i.id, invoiceNo: s(i.data.invoiceNo), date: s(i.data.date), netInvoice: i.data.netInvoice, remaining: amt(i.data.netInvoice).minus(amt(returned.get(i.id) ?? 0)).minus(amt(paid.get(i.id) ?? 0)).toFixed() }))
      .filter((i) => Number(i.remaining) > 0.009 || (keep && keep.data.invoiceId === i.id))
      .sort((a, b) => b.date.localeCompare(a.date));
  }

  /** شيكات سداد ارتدّت: باقي فواتيرها لسه يكفيها؟ الدفعة العامة (على الحساب) مالهاش فاتورة تتدفع مرتين */
  async stillOwed(em: EntityManager, ids: string[]): Promise<boolean> {
    const [invs, pays] = await Promise.all([this.all('ledger.invoices', { manager: em }), this.all(COLL, { manager: em })]);
    const paid = paidByInvoice(pays.map((p) => p.data)), returned = returnedByInvoice(invs.map((i) => i.data)), need = new Map<string, Money>();
    for (const p of pays) if (ids.includes(p.id) && p.data.invoiceId) need.set(s(p.data.invoiceId), (need.get(s(p.data.invoiceId)) ?? Money.zero()).plus(amt(p.data.amount)));
    return invs.every((i) => !need.has(i.id) || amt(i.data.netInvoice).minus(amt(returned.get(i.id) ?? 0)).minus(amt(paid.get(i.id) ?? 0)).cmp(need.get(i.id)!) >= 0);
  }

  async create(u: AuthUser, dto: CreatePaymentDto) {
    this.assert(u, 'add');
    await this.partyStatus.assertActive('supplier', dto.supplierId);
    const total = Money.of(dto.amount);
    if (!total.cmp('0') || total.isNegative()) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'أدخل مبلغاً صحيحاً' });
    const allocs = dto.general ? [] : (dto.allocations ?? []).filter((a) => Money.of(a.amount).cmp('0') > 0);
    if (new Set(allocs.map((a) => a.invoiceId)).size !== allocs.length) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'الفاتورة متكررة في التوزيع' });
    const allocated = Money.sum(allocs.map((a) => a.amount));
    if (allocated.cmp(total) > 0) throw new BadRequestException({ statusCode: 400, code: 'OVER_ALLOCATED', message: 'مجموع التوزيع أكبر من المبلغ الإجمالي' });
    const treasuryId = await this.gl.resolveTreasury(dto.treasuryId); // 10.3 (د-8)
    // عمولة التحويل على اللي بندفعه بس؛ التحصيل من المورد بيدخل صافي
    const { cheque, fee } = paymentTerms({ method: dto.method ?? 'نقدي', kind: dto.direction === 'pay' ? await this.gl.treasuryKind(treasuryId) : null, chequeNo: dto.transferRef, bankFee: dto.bankFee });
    if (cheque && !(treasuryId && dto.direction === 'pay')) {
      const no = s(dto.transferRef).trim();
      const dup = (await this.all(COLL)).some((x) => s(x.data.supplierId) === dto.supplierId && s(x.data.method) === 'شيك' && s(x.data.transferRef).trim() === no);
      if (dup) throw new ConflictException({ statusCode: 409, code: 'DUPLICATE_CHEQUE', message: 'رقم الشيك ده متسجّل قبل كده لنفس المورد' });
    }
    const batchId = `pbatch_${Date.now().toString(36)}${randomBytes(3).toString('hex')}`;
    const notes = s(dto.notes).trim();
    const base = { supplierId: dto.supplierId, date: dto.date, method: dto.method ?? 'نقدي', direction: dto.direction, transferRef: s(dto.transferRef).trim(),
      chequeBank: (dto.method ?? 'نقدي') === 'شيك' ? s(dto.chequeBank).trim() : '', chequeDue: (dto.method ?? 'نقدي') === 'شيك' ? s(dto.chequeDue) : '',
      extraFields: (dto.extraFields ?? []).map((x) => ({ label: x.label.trim() || 'خانة', value: x.value.trim() })).filter((x) => x.value), batchId, attachments: [] as unknown[] };
    // نفس سجلات الحفظ القديم (modals.js): سجل لكل فاتورة بترتيبها + الباقي، أو سجل واحد للدفعة العامة
    const parts: { invoiceId: string; amount: Money; notes: string }[] = allocs.length
      ? allocs.map((a) => ({ invoiceId: a.invoiceId, amount: Money.of(a.amount), notes }))
      : [{ invoiceId: '', amount: total, notes }];
    const rest = total.minus(allocated);
    if (allocs.length && rest.cmp('0') > 0) parts.push({ invoiceId: '', amount: rest, notes: (notes ? `${notes} — ` : '') + 'متبقي غير موزع' });
    const ids = parts.map(() => `pay_${Date.now().toString(36)}${randomBytes(4).toString('hex')}`);
    let pv = '';
    await this.data.sync(u, { changes: [] }, {
      before: async (qr) => {
        if (dto.direction === 'pay' && cheque) await this.funds.assertChequeFree(qr.manager, { treasuryId }, base.transferRef);
        else if (dto.direction === 'pay') await this.funds.assertTreasury(qr.manager, treasuryId, total.plus(fee));
        if (!(await qr.query(`SELECT 1 FROM legacy_records WHERE collection = 'ledger.suppliers' AND id = $1 AND deleted_at IS NULL`, [dto.supplierId])).length) throw new BadRequestException({ statusCode: 400, code: 'UNKNOWN_SUPPLIER', message: 'اختر المورد' });
        if (allocs.length) {
          const [invs, pays] = await Promise.all([this.all('ledger.invoices', qr), this.all(COLL, qr)]);
          const paid = paidByInvoice(pays.map((p) => p.data));
          const returned = returnedByInvoice(invs.map((i) => i.data));
          for (const a of allocs) {
            const inv = invs.find((i) => i.id === a.invoiceId);
            if (!inv || inv.data.supplierId !== dto.supplierId || inv.data.isReturn || inv.data.cancelled) throw new BadRequestException({ statusCode: 400, code: 'BAD_INVOICE', message: 'الفاتورة لازم تكون لنفس المورد، ومش مرتجع، ومش ملغية' });
            const remaining = amt(inv.data.netInvoice).minus(amt(returned.get(inv.id) ?? 0)).minus(amt(paid.get(inv.id) ?? 0));
            if (Money.of(a.amount).cmp(remaining) > 0) throw new BadRequestException({ statusCode: 400, code: 'OVER_INVOICE_REMAINING', message: `المبلغ أكبر من باقي الفاتورة ${s(inv.data.invoiceNo)} (B-72)` });
          }
        }
        if (dto.direction === 'pay' && !dto.advance) {
          const { name, net } = await this.owed(dto.supplierId, qr.manager);
          if (total.cmp(net.max0()) > 0) throw overBalance(name, net, total);
        }
        const year = dto.date.slice(0, 4);
        pv = `PV-${year}-${String(await this.numbering.issue(qr.manager, `supplier-payment:${year}`, 'supplier-payment', batchId, u.id)).padStart(5, '0')}`;
        const st = await this.doc('settings', qr);
        let n = Number(st.data.nextPaymentNo) || 1;
        const records: RecordChangeDto[] = parts.map((p, k) => ({ collection: COLL, id: ids[k], op: 'upsert', baseRev: 0,
          set: { id: ids[k], paymentNo: n++, supplierId: base.supplierId, date: base.date, invoiceId: p.invoiceId, method: base.method, amount: jsonNumber(p.amount), direction: base.direction,
            transferRef: base.transferRef, chequeBank: base.chequeBank, chequeDue: base.chequeDue, extraFields: base.extraFields, notes: p.notes, batchId, attachments: base.attachments, internalNo: pv, ...(treasuryId ? { treasuryId } : {}), ...(k === 0 && !fee.isZero() ? { bankFee: jsonNumber(fee) } : {}) } } as RecordChangeDto));
        const docs: DocChangeDto[] = [{ key: 'settings', op: 'patch', baseRev: st.rev, set: { nextPaymentNo: n } } as DocChangeDto];
        return { records, docs };
      },
      after: async (qr, res) => {
        if (res.conflicts.length) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'تعذّر الحفظ — حدّث الصفحة', reason: res.conflicts[0].reason });
        const payload = { batchId, internalNo: pv, supplierId: dto.supplierId, date: dto.date, direction: dto.direction, method: base.method, amount: total.toFixed(),
          allocations: allocs.map((a) => ({ invoiceId: a.invoiceId, amount: Money.of(a.amount).toFixed() })), unallocated: (allocs.length ? rest : total).toFixed(), currency: 'EGP' };
        await qr.query(`INSERT INTO integration_events (event_type, aggregate_type, aggregate_id, idempotency_key, payload, created_by) VALUES ('supplier-payment.posted', 'supplier-payment', $1, $2, $3::jsonb, $4)
          ON CONFLICT (idempotency_key) DO NOTHING`, [batchId, `supplier-payment.posted:${batchId}`, JSON.stringify(payload), u.id]);
      },
    });
    return this.get(u, ids[0]);
  }

  /** تعديل سجل واحد زي القديم (س2): المبلغ، والاتجاه، والربط بفاتورة واحدة أو من غير — من غير تجاوز باقي الفاتورة (B-72) */
  async update(u: AuthUser, id: string, dto: UpdatePaymentDto) {
    this.assert(u, 'edit');
    await this.partyStatus.assertActive('supplier', dto.supplierId);
    const total = Money.of(dto.amount);
    if (!total.cmp('0')) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'أدخل مبلغاً صحيحاً' });
    const invoiceId = s(dto.invoiceId);
    await this.data.sync(u, { changes: [] }, {
      before: async (qr) => {
        const pays = await this.all(COLL, qr);
        const cur = pays.find((p) => p.id === id);
        if (!cur) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'الدفعة غير موجودة' });
        if (invoiceId) {
          const invs = await this.all('ledger.invoices', qr);
          const inv = invs.find((i) => i.id === invoiceId);
          const same = cur.data.invoiceId === invoiceId;
          if (!inv || inv.data.supplierId !== dto.supplierId || inv.data.isReturn || (inv.data.cancelled && !same)) throw new BadRequestException({ statusCode: 400, code: 'BAD_INVOICE', message: 'الفاتورة لازم تكون لنفس المورد، ومش مرتجع، ومش ملغية' });
          const paid = paidByInvoice(pays.filter((p) => p.id !== id).map((p) => p.data));
          const returned = returnedByInvoice(invs.map((i) => i.data));
          if (total.cmp(amt(inv.data.netInvoice).minus(amt(returned.get(inv.id) ?? 0)).minus(amt(paid.get(inv.id) ?? 0))) > 0) throw new BadRequestException({ statusCode: 400, code: 'OVER_INVOICE_REMAINING', message: `المبلغ أكبر من باقي الفاتورة ${s(inv.data.invoiceNo)} (B-72)` });
        }
        // تعديل بيزوّد اللي خارج للمورد: نفس سقف الدفعة الجديدة (المستحق من غير الدفعة دي)
        const had = cur.data.direction === 'pay' && cur.data.supplierId === dto.supplierId ? amt(cur.data.amount) : amt(0);
        if (dto.direction === 'pay' && !dto.advance && total.cmp(had) > 0) {
          const { name, net } = await this.owed(dto.supplierId, qr.manager, id);
          if (total.cmp(net.max0()) > 0) throw overBalance(name, net, total);
        }
        // التعديل: الزيادة بس هي اللي محتاجة رصيد (القديم محسوب في الملتزم)
        if (dto.direction === 'pay' && (dto.method ?? s(cur.data.method)) !== 'شيك') {
          const more = total.minus(cur.data.direction === 'pay' && s(cur.data.method) !== 'شيك' ? amt(cur.data.amount) : amt(0));
          if (more.cmp('0') > 0) await this.funds.assertTreasury(qr.manager, s(cur.data.treasuryId), more);
        }
        const method = dto.method ?? s(cur.data.method), outgoing = dto.direction === 'pay', no = s(dto.transferRef).trim();
        if (outgoing && method === CHEQUE && (s(cur.data.method) !== CHEQUE || s(cur.data.transferRef).trim() !== no)) {
          paymentTerms({ method, kind: await this.gl.treasuryKind(s(cur.data.treasuryId), qr.manager), chequeNo: no });
          await this.funds.assertChequeFree(qr.manager, { treasuryId: s(cur.data.treasuryId) }, no);
        }
        return [{ collection: COLL, id, op: 'upsert', baseRev: dto.rev, ...(cur.data.bankFee && !(outgoing && method === TRANSFER) ? { unset: ['bankFee'] } : {}), set: { supplierId: dto.supplierId, date: dto.date, method, direction: dto.direction,
          amount: jsonNumber(total), invoiceId, transferRef: s(dto.transferRef).trim(), notes: s(dto.notes).trim(),
          chequeBank: (dto.method ?? s(cur.data.method)) === 'شيك' ? s(dto.chequeBank).trim() : '', chequeDue: (dto.method ?? s(cur.data.method)) === 'شيك' ? s(dto.chequeDue) : '',
          extraFields: (dto.extraFields ?? []).map((x) => ({ label: x.label.trim() || 'خانة', value: x.value.trim() })).filter((x) => x.value) } } as RecordChangeDto];
      },
      after: async (_qr, res) => {
        const c = res.conflicts[0];
        if (c || res.applied.some((a) => a.id === id && a.overwrote?.length)) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'الدفعة اتعدّلت من مستخدم تاني — حدّث الصفحة' });
      },
    });
    return this.get(u, id);
  }

  /** ربط دفعة مسجّلة على الحساب بفاتورة: الفاتورة بتتقفل بيها، والمستحق للمورد وقيد الدفعة المرحَّل ما بيتغيّروش (الاتنين على نفس الحساب) */
  async link(u: AuthUser, id: string, dto: LinkPaymentDto) {
    this.assert(u, 'edit');
    await this.data.sync(u, { changes: [] }, {
      posted: { relabel: true },
      before: async (qr) => {
        const [pays, invs] = await Promise.all([this.all(COLL, qr), this.all('ledger.invoices', qr)]), cur = pays.find((p) => p.id === id);
        if (!cur) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'الدفعة غير موجودة' });
        if (cur.rev !== dto.rev) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'الدفعة اتعدّلت من مستخدم تاني — حدّث الصفحة' });
        if (directionOf(cur.data) !== 'pay' || cur.data.invoiceId || cur.data.chequeBounced) throw new ConflictException({ statusCode: 409, code: 'NOT_ON_ACCOUNT', message: 'الربط لدفعة سارية مسجّلة على حساب المورد بس' });
        const inv = invs.find((i) => i.id === dto.invoiceId);
        if (!inv || inv.data.supplierId !== cur.data.supplierId || inv.data.isReturn || inv.data.cancelled) throw new BadRequestException({ statusCode: 400, code: 'BAD_INVOICE', message: 'الفاتورة لازم تكون لنفس المورد، ومش مرتجع، ومش ملغية' });
        const left = amt(inv.data.netInvoice).minus(amt(returnedByInvoice(invs.map((i) => i.data)).get(inv.id) ?? 0)).minus(amt(paidByInvoice(pays.map((p) => p.data)).get(inv.id) ?? 0));
        if (amt(cur.data.amount).cmp(left) > 0) throw new BadRequestException({ statusCode: 400, code: 'OVER_INVOICE_REMAINING', message: `الدفعة ${egp(amt(cur.data.amount))} أكبر من باقي الفاتورة ${s(inv.data.invoiceNo)} (${egp(left)})` });
        return [{ collection: COLL, id, op: 'upsert', baseRev: dto.rev, set: { invoiceId: inv.id } } as RecordChangeDto];
      },
      after: async (_qr, res) => { if (res.conflicts.length) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'الدفعة اتعدّلت من مستخدم تاني — حدّث الصفحة' }); },
    });
    return this.get(u, id);
  }

  /**
   * إلغاء السند كله بسبب (كل سجلاته بنفس رقم PV): بيروح السلة ورقمه بيفضل محجوز «ملغي»، والفواتير بيرجع باقيها.
   * ده الطريق الوحيد للدفعة المرحَّلة — وقيدها بيتعكس معاها تلقائي.
   */
  async cancel(u: AuthUser, id: string, dto: CancelPaymentDto) {
    this.assert(u, 'delete');
    const reason = s(dto.reason).trim();
    if (!reason) throw new BadRequestException({ statusCode: 400, code: 'REASON_REQUIRED', message: 'سبب الإلغاء إلزامي' });
    let group: Rec[] = [], batchId = '';
    await this.data.sync(u, { changes: [] }, {
      posted: { cancel: true, reason },
      before: async (qr) => {
        const pays = await this.all(COLL, qr);
        const cur = pays.find((p) => p.id === id);
        if (!cur) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'الدفعة غير موجودة' });
        if (cur.rev !== dto.rev) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'الدفعة اتعدّلت من مستخدم تاني — حدّث الصفحة' });
        batchId = s(cur.data.batchId);
        group = batchId ? pays.filter((p) => p.data.batchId === batchId) : [cur];
        const settled = await qr.query(`SELECT 1 FROM cheque_settlements WHERE source_type = 'supplier-payment' AND source_id = ANY($1) AND status = 'مسجّل' LIMIT 1`, [group.map((p) => p.id)]);
        if (settled.length) throw new ConflictException({ statusCode: 409, code: 'HAS_SETTLEMENT', message: 'الشيك له إشعار صرف أو ارتداد مسجّل — الغِ الإشعار الأول من صفحة الشيكات' });
        const numbered = batchId ? await qr.query(`SELECT 1 FROM document_numbers WHERE document_type = 'supplier-payment' AND document_id = $1 AND status = 'issued'`, [batchId]) : [];
        if (numbered.length) await this.numbering.cancel(qr.manager, 'supplier-payment', batchId, u.id, reason);
        return group.map((p) => ({ collection: COLL, id: p.id, op: 'delete', baseRev: p.rev }) as RecordChangeDto);
      },
      after: async (qr, res) => {
        if (res.conflicts.length) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'الدفعة اتعدّلت من مستخدم تاني — حدّث الصفحة' });
        const key = batchId || id;
        await qr.query(`INSERT INTO integration_events (event_type, aggregate_type, aggregate_id, idempotency_key, payload, created_by) VALUES ('supplier-payment.cancelled', 'supplier-payment', $1, $2, $3::jsonb, $4)
          ON CONFLICT (idempotency_key) DO NOTHING`, [key, `supplier-payment.cancelled:${key}`, JSON.stringify({ ids: group.map((p) => p.id), internalNo: s(group[0]?.data.internalNo), reason }), u.id]);
      },
    });
    return { id, cancelled: group.length };
  }

  /** الدفعات من غير اتجاه (B-53): القايمة، وتحديد اتجاه دفعة واحدة كل مرة (مفيش تصنيف جماعي) */
  async unclassified(u: AuthUser) {
    return (await this.list(u, {})).rows.filter((p) => p.unclassified);
  }
  async classify(u: AuthUser, id: string, dto: ClassifyPaymentDto) {
    this.assert(u, 'edit');
    await this.data.sync(u, { changes: [] }, {
      before: async (qr) => {
        const cur = (await this.all(COLL, qr)).find((p) => p.id === id);
        if (!cur) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'الدفعة غير موجودة' });
        if (directionOf(cur.data)) throw new ConflictException({ statusCode: 409, code: 'ALREADY_CLASSIFIED', message: 'الدفعة ليها اتجاه — التعديل من نافذة الدفعة' });
        return [{ collection: COLL, id, op: 'upsert', baseRev: dto.rev, set: { direction: dto.direction } } as RecordChangeDto];
      },
      after: async (_qr, res) => { if (res.conflicts.length) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'الدفعة اتعدّلت من مستخدم تاني — حدّث الصفحة' }); },
    });
    return this.get(u, id);
  }

  private async ledger(supplierId?: string) {
    const [sups, invs, pays] = await Promise.all([this.all('ledger.suppliers'), this.all('ledger.invoices'), this.all(COLL)]);
    const rowsOf = (xs: Rec[], sid: string): Rec[] => bucket(xs, 'supplier', (x: Rec) => [x.data.supplierId], sid).filter((x) => x.data.supplierId === sid);
    const by = (xs: Rec[], sid: string): Pay[] => rowsOf(xs, sid).map((x) => ({ ...x.data, id: x.id })); // 11.8: من فهرس بالمورد
    const invNo = new Map(invs.map((i) => [i.id, s(i.data.invoiceNo)]));
    return { sups: supplierId ? sups.filter((x) => x.id === supplierId) : sups, inv: (sid: string) => by(invs, sid), pay: (sid: string) => by(pays, sid).map((p) => ({ ...p, _ref: p.invoiceId ? invNo.get(p.invoiceId) : '-' })),
      invRows: (sid: string) => rowsOf(invs, sid), payRows: (sid: string) => rowsOf(pays, sid) };
  }
  /** كشف الحساب بـ F-05 (نفس حركات الرصيد) + الرصيد بالطريقة الحالية للعلامة */
  async statement(u: AuthUser, supplierId: string, q: StatementQuery) {
    this.assert(u, 'view');
    const L = await this.ledger(supplierId);
    const sp = L.sups[0];
    if (!sp) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المورد غير موجود' });
    const sup = { ...sp.data, id: sp.id };
    return { supplier: { id: sp.id, name: s(sp.data.name), taxId: s(sp.data.taxId) }, ...statementF05(sup, L.inv(sp.id), L.pay(sp.id), q.from ?? '', q.to ?? ''), ...balanceDiff(sup, L.inv(sp.id), L.pay(sp.id)) };
  }
  /** الأرصدة لكل الموردين: F-05 + الحالية + الفرق وأسبابه (DEC-0105، 7.3.6) */
  async balances(u: AuthUser) {
    this.assert(u, 'view');
    const L = await this.ledger();
    // lastActivity: لترتيب «آخر نشاط» في شاشة الموردين (supplierListView القديمة: أحدث تاريخ فاتورة أو دفعة)
    const last = (sid: string) => ([...L.inv(sid), ...L.pay(sid)] as Pay[]).reduce((m, x) => { const d = s(x.date).slice(0, 10); return d > m ? d : m; }, '');
    return L.sups.map((sp) => ({ supplierId: sp.id, name: s(sp.data.name), lastActivity: last(sp.id), ...this.diffOf(sp, L) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }
  /**
   * 12.5ج (D-0025): رصيد المورد (balanceDiff) بيتساب زي ما هو بين نسخ البيانات لو صف المورد وفواتيره ومدفوعاته (بالهوية وبنفس الترتيب)
   * هي هي — فالحفظ لمورد مابيعيدش حساب كل الموردين. الصفوف المشتركة ثابتة الهوية لحد ما تتغير.
   */
  private diffOf(sp: Rec, L: Awaited<ReturnType<SupplierPaymentsService['ledger']>>) {
    const deps: unknown[] = [sp, '|i', ...L.invRows(sp.id), '|p', ...L.payRows(sp.id)];
    const hit = BAL_MEMO.get(sp.id);
    if (hit && hit.deps.length === deps.length && hit.deps.every((x, i) => x === deps[i])) return hit.v;
    const v = deepFreeze(balanceDiff({ ...sp.data, id: sp.id }, L.inv(sp.id), L.pay(sp.id)));
    BAL_MEMO.set(sp.id, { deps, v });
    if (BAL_MEMO.size > 20000) BAL_MEMO.delete(BAL_MEMO.keys().next().value as string);
    return v;
  }
}
