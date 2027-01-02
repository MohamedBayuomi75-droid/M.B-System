import { ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import type { PositionQuery } from './gl.dto';
import { PositionRepository } from './position.repository';

export type PositionSide = 'cash' | 'receivable' | 'asset' | 'payable' | 'equity';
type Side = PositionSide;
/** [المفتاح، الاسم، المجموعة، بادئات الأكواد، الصفحة، ومكانه جواها]. أول بند بادئته تطابق بياخد الحساب، فالبنود العامة في آخر كل قسم */
const BUCKETS: [string, string, Side, string[], string, Record<string, string>?][] = [
  ['banks', 'البنوك', 'cash', ['1213'], '/accounting/treasury'],
  ['cheques', 'شيكات تحت التحصيل', 'cash', ['1214'], '/accounting/cheques'],
  ['cash', 'الخزن', 'cash', ['121'], '/accounting/treasury'],
  ['retention', 'محتجز الضمان', 'receivable', ['1223'], '/client-guarantees'],
  ['customers', 'العملاء', 'receivable', ['122'], '/client-accounts'],
  ['advances', 'سلف الأشخاص', 'receivable', ['1241', '1242'], '/receivables', { tab: 'receivable', type: 'advances' }],
  ['prepayments', 'دفعات مقدمة', 'receivable', ['1243', '1249'], '/accounting/reports'],
  ['inventory', 'المخزون', 'asset', ['123'], '/warehouses'],
  ['otherReceivable', 'مدينون وتأمينات', 'receivable', ['12'], '/accounting/reports'],
  ['fixed', 'الأصول الثابتة (بالصافي)', 'asset', ['111', '112'], '/accounting/assets'],
  ['wip', 'مشروعات تحت التنفيذ وأصول أخرى', 'asset', ['1'], '/accounting/reports'],
  ['suppliers', 'الموردين', 'payable', ['2211', '2214'], '/accounting/reports'],
  ['subcontractors', 'مقاولي الباطن', 'payable', ['2212', '2213'], '/subcontractors'],
  ['staff', 'العمال والموظفين والمعدات', 'payable', ['222'], '/receivables', { tab: 'payable', type: 'people' }],
  ['taxes', 'ضرايب وتأمينات', 'payable', ['223'], '/accounting/reports'],
  ['loans', 'قروض وبنوك', 'payable', ['211', '225'], '/accounting/reports'],
  ['clientAdvances', 'دفعات مقدمة من العملاء', 'payable', ['2241'], '/client-accounts'],
  ['otherPayable', 'دائنون ومخصصات', 'payable', ['2'], '/accounting/reports'],
  ['capital', 'رأس المال والاحتياطيات', 'equity', ['3'], '/accounting/reports'],
  ['profit', 'أرباح لسه ماتقفلتش', 'equity', ['4', '5', '6'], '/accounting/reports'],
];
const bucketOf = (code: string) => BUCKETS.find((b) => b[3].some((p) => code.startsWith(p)));
/** كارت الحساب في المركز المالي والمجموعة بتاعته */
export const positionCard = (code: string): { key: string; side: PositionSide } | null => { const b = bucketOf(code); return b ? { key: b[0], side: b[2] } : null; };
const SIDES: [Side, string][] = [['cash', 'معاك'], ['receivable', 'ليك عند الغير'], ['asset', 'أصول الشركة'], ['payable', 'عليك للغير'], ['equity', 'رأس المال والأرباح']];
const DEBIT: Side[] = ['cash', 'receivable', 'asset'];

/** معاك + ليك + الأصول − عليك = رأس المال والأرباح. الإشارة بطبيعة المجموعة، والمجمّع (112) بينزل من الأصل */
@Injectable()
export class PositionService {
  constructor(private readonly repo: PositionRepository) {}

  async summary(u: AuthUser, q: PositionQuery) {
    if (!hasPagePermission(u.permissions, 'gl.reports', 'view')) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية تقارير المحاسبة' });
    const rows = await this.repo.balances(q.asOf || null);
    const cards = BUCKETS.map(([key, name, side, , path, query]) => {
      const lines = rows.filter((r) => bucketOf(String(r.code))?.[0] === key).map((r) => {
        const net = Money.of(String(r.net));
        return { code: String(r.code), name: String(r.name), party: (r.party as string | null) ?? null, amount: DEBIT.includes(side) ? net : Money.zero().minus(net) };
      });
      const amount = lines.reduce((a, l) => a.plus(l.amount), Money.zero());
      return { key, name, side, path, query, amount, lines: lines.map((l) => ({ ...l, amount: l.amount.toFixed() })) };
    });
    const total = (side: Side) => cards.filter((c) => c.side === side).reduce((a, c) => a.plus(c.amount), Money.zero());
    const net = total('cash').plus(total('receivable')).plus(total('asset')).minus(total('payable'));
    return {
      asOf: q.asOf || null,
      groups: SIDES.map(([side, name]) => ({ side, name, total: total(side).toFixed(), cards: cards.filter((c) => c.side === side).map((c) => ({ ...c, amount: c.amount.toFixed() })) })),
      net: net.toFixed(),
      balanced: net.eq(total('equity')),
    };
  }
}
