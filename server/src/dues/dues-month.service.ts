import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { memoResult } from '../common/coalesce';
import { dmy } from '../common/date-only';
import { Money } from '../common/money';
import type { RecordChangeDto } from '../data/data.dto';
import { DataService } from '../data/data.service';
import { monthEnd } from '../gl/accruals';
import { FundsService } from '../gl/funds.service';
import { GlService } from '../gl/gl.service';
import { PartyActiveService } from '../party-status/party-active.service';
import { cairoTodayIso } from '../parties/parties.service';
import { ADVANCE_ITEM, cancelledMoves, inBooks, lastMonth, monthCards, monthLabel, MonthMove, monthMoves, monthRows, monthStart, nameOf, payableOf, plain } from './dues-month';
import { MonthQuery, PayManyDto } from './dues.dto';
import { DuesRepository } from './dues.repository';
import { DuesService, uid } from './dues.service';

const PAYS = 'workerPayments';
const bad = (message: string, code = 'VALIDATION') => new BadRequestException({ statusCode: 400, code, message });
const egp = (v: Money) => `${Number(v.toFixed(2)).toLocaleString('en-US', { maximumFractionDigits: 2 })} ج.م`;
/** المبلغ في سجل الصرف رقم بالقرش (شكل السجلات القديمة) — التحويل على الحد بس، والحساب كله Money */
const jsonNumber = (v: Money): number => Number(v.toFixed(2));

/** كشف مستحقات الشهر والدفع لكذا شخص مرة واحدة (القواعد في dues-month.ts) — بنفس سجلات الصرف وقيودها */
@Injectable()
export class DuesMonthService {
  constructor(private readonly dues: DuesService, private readonly data: DataService, private readonly repo: DuesRepository, private readonly gl: GlService, private readonly funds: FundsService, private readonly partyActive: PartyActiveService) {}

  private assertMonth(month: string, last: string) {
    if (month > last) throw bad(`شهر ${monthLabel(month)} لسه ماجاش — آخر شهر ينفع هو ${monthLabel(last)}`, 'MONTH_AHEAD');
  }

  async month(u: AuthUser, q: MonthQuery) {
    this.dues.assert(u, 'view');
    const c = await this.dues.ctx(), today = cairoTodayIso(), last = lastMonth(c, today), month = q.month || last;
    this.assertMonth(month, last);
    const { rows, cards, moves } = memoResult(c, `month|${month}|${last}`, () => { const r = monthRows(c, month, last); return { rows: r, cards: monthCards(r), moves: monthMoves(c, month) }; });
    const [stopped, treasuries, trashed] = await Promise.all([this.partyActive.stopped(), this.gl.treasuryNames(), this.repo.cancelledPayments()]);
    const reasons = new Map(trashed.map((x) => [x.id, x]));
    const gone = cancelledMoves(c, month, trashed);
    // المرفقات على أول سجل لسه شغّال في العملية المجمّعة (نفس قاعدة النقل وقت الإلغاء)
    const owner = new Map<string, MonthMove>();
    for (const x of moves) if (x.batchId && (owner.get(x.batchId)?.batchNo ?? Infinity) > x.batchNo) owner.set(x.batchId, x);
    const filesOf = (x: MonthMove) => (x.batchId ? owner.get(x.batchId)?.id ?? x.id : x.id);
    const counts = await this.repo.fileCounts(PAYS, [...new Set([...moves, ...gone].filter((x) => x.src === 'pay').map(filesOf))]);
    const view = ({ batchNo, treasuryId, ...x }: MonthMove, cancelled = false) => {
      const t = treasuries.get(treasuryId), files = filesOf({ batchNo, treasuryId, ...x });
      return { ...x, treasury: t?.name ?? '', method: !t ? '' : t.kind === 'bank' ? 'تحويل بنكي' : 'نقدي', files: x.src === 'pay' ? files : '', filesCount: x.src === 'pay' ? counts.get(files) ?? 0 : 0, cancelled,
        reason: cancelled ? reasons.get(x.id)?.reason ?? '' : '', cancelledAt: cancelled ? reasons.get(x.id)?.at ?? '' : '' };
    };
    const log = [...moves.map((x) => view(x)), ...gone.map((x) => view(x, true))].sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name, 'ar') || a.id.localeCompare(b.id));
    const od = c.opening?.date ?? '';
    return {
      month, label: monthLabel(month), last, today, openingDate: od, editable: inBooks(c, month), from: monthStart(c, month), to: monthEnd(month), payDate: od > today ? od : today,
      rows: rows.map((r) => ({ ...r, stopped: stopped.has(`${r.kind}:${r.id}`) })), cards,
      log: { rows: log, total: plain(Money.sum(moves.filter((x) => x.src === 'pay' && (x.type === 'pay' || x.type === 'advance')).map((x) => x.amount))) },
    };
  }

  /**
   * الدفع لكذا شخص: كل اللي في القايمة أو ولا حد (معاملة واحدة، وفحص المتاح على الإجمالي). اللي في حدود الباقي صرف مستحقات،
   * والزيادة بس هي اللي سلفة (محتاجة advance) — سجل لكل جزء، وكلهم بنفس الشهر ونفس رقم العملية.
   */
  async payMany(u: AuthUser, dto: PayManyDto) {
    this.dues.assert(u, 'add');
    const { month, date } = dto, asAdvance = dto.type === 'advance';
    if (date > monthEnd(date.slice(0, 7))) throw bad('التاريخ غير صحيح');
    if (month > date.slice(0, 7)) throw bad(`تاريخ الدفع (${dmy(date)}) قبل شهر ${monthLabel(month)} — اختار الشهر اللي بتدفع عنه أو عدّل التاريخ`, 'MONTH_AFTER_DATE');
    if (dto.items.some((i) => Money.of(i.amount).isZero())) throw bad('فيه شخص مبلغه صفر. اكتب المبلغ أو شيله من القايمة.');
    const key = (i: { personType: string; personId: string }) => `${i.personType}:${i.personId}`;
    if (new Set(dto.items.map(key)).size !== dto.items.length) throw bad('فيه شخص متكرر في القايمة');
    const treasuryId = await this.gl.resolveTreasury(dto.treasuryId), stopped = await this.partyActive.stopped();
    const batchId = uid(), ids: string[] = [], advanced = new Set<string>();
    let total = Money.zero(), ahead = Money.zero();
    await this.data.sync(u, { changes: [] }, {
      before: async (qr) => {
        const c = await this.dues.ctx(qr.manager), last = lastMonth(c, cairoTodayIso());
        this.assertMonth(month, last);
        if (!inBooks(c, month)) throw bad(`شهر ${monthLabel(month)} قبل تاريخ الأرصدة الافتتاحية (${dmy(c.opening!.date)}) — الباقي منه محسوب في «باقي سابق» في ${monthLabel(c.opening!.date.slice(0, 7))}، فادفعه من هناك`, 'BEFORE_OPENING');
        const lines = dto.items.map((i) => {
          const p = c.people[i.personType].find((x) => x.id === i.personId);
          if (!p) throw bad('فيه شخص في القايمة مش موجود — حدّث الصفحة');
          const name = nameOf(i.personType, p);
          if (stopped.has(key(i))) throw new ConflictException({ statusCode: 409, code: 'PARTY_INACTIVE', message: `«${name}» موقوف — أعد تفعيله الأول` });
          const amount = Money.of(i.amount), payable = payableOf(c, i.personType, p, month, last), excess = amount.minus(payable).max0();
          return { kind: i.personType, id: i.personId, name, amount, payable, excess };
        });
        const over = lines.filter((l) => !l.excess.isZero());
        if (over.length && !asAdvance && !dto.advance) throw new ConflictException({ statusCode: 409, code: 'OVER_BALANCE',
          message: over.length === 1 ? `المبلغ أكبر من الباقي لـ «${over[0].name}» (${egp(over[0].payable)}) — الزيادة ${egp(over[0].excess)} لازم تتسجّل سلفة` : `فيه ${over.length} أشخاص مبلغهم أكبر من الباقي ليهم — الزيادة لازم تتسجّل سلفة`,
          people: over.map((l) => ({ personType: l.kind, personId: l.id, name: l.name, payable: plain(l.payable), excess: plain(l.excess) })) });
        total = Money.sum(lines.map((l) => l.amount)); ahead = Money.sum(lines.map((l) => l.excess));
        if (treasuryId) await this.funds.assertTreasury(qr.manager, treasuryId, total);
        const now = new Date().toISOString(), reference = (dto.reference ?? '').trim(), notes = (dto.notes ?? '').trim();
        return lines.flatMap((l) => {
          const rec = (amount: Money, set: Record<string, unknown>) => {
            const id = uid(); ids.push(id);
            return { collection: PAYS, id, op: 'upsert', baseRev: 0, set: { id, personType: l.kind, personId: l.id, workerId: l.kind === 'worker' ? l.id : '', type: 'pay', date, amount: jsonNumber(amount), notes, isExtra: false, extrasAmount: 0, linkedBonusId: '', scope: 'self',
              forMonth: month, batchId, batchNo: ids.length, ...(reference ? { transferRef: reference } : {}), ...(treasuryId ? { treasuryId } : {}), ...set } } as RecordChangeDto;
          };
          const own = l.amount.minus(l.excess), out: RecordChangeDto[] = [];
          if (!own.isZero()) out.push(rec(own, asAdvance ? { payCategory: ADVANCE_ITEM, payKind: 'advance', salaryAmount: 0 }
            : { payCategory: `مستحقات ${monthLabel(month)}`, payKind: l.kind === 'employee' ? 'salary' : 'daily', salaryAmount: l.kind === 'employee' ? jsonNumber(own) : 0 }));
          if (!l.excess.isZero()) { out.push(rec(l.excess, { payCategory: ADVANCE_ITEM, payKind: 'advance', salaryAmount: 0, isAdvance: true, advanceApprovedBy: u.username || u.id, advanceApprovedAt: now })); advanced.add(ids[ids.length - 1]); }
          return out;
        });
      },
      after: async (qr, res) => {
        if (res.conflicts.length) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'البيانات اتعدّلت من مستخدم تاني — حدّث الصفحة' });
        for (const id of ids) await this.repo.addEvent(qr.manager, advanced.has(id) ? 'advance' : 'paid', id, { id, batchId, month, mode: 'pay-many', total: plain(total) }, u.id);
      },
    });
    return { batchId, month, people: dto.items.length, total: plain(total), advance: plain(ahead), ids };
  }
}
