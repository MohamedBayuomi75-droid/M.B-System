import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { Money } from '../common/money';
import type { RecordChangeDto } from '../data/data.dto';
import { DataService } from '../data/data.service';
import { beforeOpening } from '../data/opening-lock';
import { monthEnd } from '../gl/accruals';
import type { J } from '../gl/gl-rules';
import { GlService } from '../gl/gl.service';
import { CHEQUE, TRANSFER } from '../gl/payment-lines';
import { cairoTodayIso } from '../parties/parties.service';
import { lastMonth, monthFigures, nameOf, openAdvance, plain } from './dues-month';
import type { Ctx, PKind } from './dues-rules';
import type { RefundDto } from './dues.dto';
import { DuesRepository } from './dues.repository';
import { DuesService, uid } from './dues.service';

const PAYS = 'workerPayments';
const bad = (message: string, code = 'VALIDATION') => new BadRequestException({ statusCode: 400, code, message });
const less = (a: Money, b: Money) => (a.cmp(b) <= 0 ? a : b);

/** اللي ينفع يرجع من الشخص: السلفة المفتوحة، أو كل اللي واخده فوق مستحقاته لو أكبر. بأرقام دلوقتي وأرقام شهر الاسترداد، الأقل فيهم (مايرجّعش سلفة لسه ماخدهاش) */
export function refundable(c: Ctx, kind: PKind, p: J, month: string, last: string): { max: Money; advance: Money } {
  const at = (ym: string, open: boolean) => {
    const advance = openAdvance(c, kind, p, open ? undefined : ym).max0(), over = monthFigures(c, kind, p, ym, open).left.neg().max0();
    return { advance, max: advance.cmp(over) >= 0 ? advance : over };
  };
  const now = at(last, true), then = month < last ? at(month, false) : now;
  return { max: less(now.max, then.max).round(2), advance: less(now.advance, then.advance).round(2) };
}

/** استرداد فلوس من شخص (نافذة التحصيل): بيقفل السلفة المفتوحة الأول، واللي بعدها زيادة كان واخدها فوق مستحقاته — كل جزء بسجله وقيده */
@Injectable()
export class DuesRefundService {
  constructor(private readonly dues: DuesService, private readonly data: DataService, private readonly repo: DuesRepository, private readonly gl: GlService) {}

  async refund(u: AuthUser, dto: RefundDto) {
    this.dues.assert(u, 'add');
    const { personType: kind, personId, date } = dto, amount = Money.of(dto.amount), month = date.slice(0, 7);
    if (date > monthEnd(month)) throw bad('التاريخ غير صحيح');
    if (amount.isZero()) throw bad('اكتب المبلغ');
    if (dto.method === CHEQUE) throw bad('الاسترداد من شخص نقدي أو بتحويل بنكي بس');
    const treasuryId = await this.gl.resolveTreasury(dto.treasuryId);
    if (dto.method === TRANSFER && treasuryId && (await this.gl.treasuryKind(treasuryId)) !== 'bank') throw bad('التحويل البنكي بيدخل حساب بنك — اختار البنك مش الخزنة');
    const batchId = uid(), ids: string[] = [];
    let advance = Money.zero();
    await this.data.sync(u, { changes: [] }, {
      before: async (qr) => {
        const c = await this.dues.ctx(qr.manager), p = c.people[kind].find((x) => x.id === personId);
        if (!p) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'الشخص غير موجود — حدّث الصفحة' });
        if (c.opening && date < c.opening.date) throw beforeOpening(c.opening.date);
        const can = refundable(c, kind, p, month, lastMonth(c, cairoTodayIso())), name = nameOf(kind, p);
        if (amount.cmp(can.max) > 0) throw new ConflictException({ statusCode: 409, code: 'OVER_BALANCE', max: can.max.toFixed(2),
          message: can.max.isZero() ? `«${name}» مالهوش سلفة مفتوحة ولا واخد زيادة في التاريخ ده` : `المبلغ أكبر من اللي على «${name}» (${can.max.toFixed(2)}) — مايترجّعش أكتر منه` });
        advance = less(amount, can.advance);
        const reference = (dto.reference ?? '').trim(), notes = (dto.notes ?? '').trim();
        return [{ amount: advance, isAdvance: true, payCategory: 'استرداد سلفة' }, { amount: amount.minus(advance), isAdvance: false, payCategory: 'استرداد زيادة' }].filter((x) => !x.amount.isZero()).map((x) => {
          const id = uid(); ids.push(id);
          return { collection: PAYS, id, op: 'upsert', baseRev: 0, set: { id, personType: kind, personId, workerId: kind === 'worker' ? personId : '', type: 'refund', date, notes, scope: 'self', isExtra: false, extrasAmount: 0, salaryAmount: 0, linkedBonusId: '',
            batchId, batchNo: ids.length, ...(treasuryId ? { treasuryId } : {}), ...(dto.method ? { method: dto.method } : {}), ...(reference ? { transferRef: reference } : {}), ...x, amount: Number(x.amount.toFixed(2)) } } as RecordChangeDto;
        });
      },
      after: async (qr, res) => {
        if (res.conflicts.length) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'البيانات اتعدّلت من مستخدم تاني — حدّث الصفحة' });
        for (const id of ids) await this.repo.addEvent(qr.manager, 'refunded', id, { id, batchId, total: plain(amount) }, u.id);
      },
    });
    return { ids, total: plain(amount), advance: plain(advance), due: plain(amount.minus(advance)) };
  }
}
