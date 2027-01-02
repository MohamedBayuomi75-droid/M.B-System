import { Money } from '../common/money';
import { J, normalSideOf } from './gl-rules';

/** اللي محتاج نظرة في ميزان المراجعة (من الرصيد الختامي لكل حساب تحليلي) — المبالغ موجبة، والناحية جنبها */
interface Alert { accountId: string; code: string; name: string; amount: string; side: 'debit' | 'credit'; reason: string }
export interface TrialBalanceAlerts {
  /** الحساب الوسيط للأرصدة الافتتاحية (3151): لازم يوصل لصفر لما الافتتاحي يكمل */ openingAccount: Alert | null;
  /** أصل رصيده دائن أو التزام رصيده مدين */ reversed: Alert[];
  /** ربح (أو خسارة بالسالب) سنين قبل الفترة، لسه على حسابات الإيرادات والمصروفات لأن السنة ماتقفلتش */ unclosed: { profit: string } | null;
}
export const NO_ALERTS: TrialBalanceAlerts = { openingAccount: null, reversed: [], unclosed: null };

/** ليه الرصيد بيتقلب — أول بادئة تطابق كود الحساب */
const WHY: [string[], string][] = [
  [['222'], 'اتصرف قبل اعتماد استحقاق الشهر، وبيتظبط لما «استحقاقات الشهر» تتعتمد من «الفترات المالية والإقفال»'],
  [['1214', '2214'], 'إشعار شيك اترحّل من غير قيد الشيك نفسه'],
  [['121'], 'المنصرف أكتر من الموجود: فيه مقبوضات أو رصيد افتتاحي لسه ماتسجّلوش'],
  [['122'], 'اتحصّل أكتر من المستخلصات والفواتير المرحّلة: فيه مستخلص أو رصيد افتتاحي ناقص، أو دفعة مقدمة'],
  [['123'], 'اتصرفت خامات أكتر من اللي دخل المخزن في القيود: فيه إضافة أو رصيد افتتاحي ناقص'],
  [['124'], 'اتخصم أو اترد أكتر من اللي اتصرف مقدم أو سلفة: فيه صرف أو رصيد افتتاحي ناقص'],
  [['221', '224'], 'اتدفع أكتر من المسجّل عليك: فيه فاتورة أو رصيد افتتاحي ناقص، أو دفعة مقدمة'],
  [['223'], 'اتورّد أكتر من المستحق المرحَّل: فيه فاتورة أو استحقاق لسه ماتسجّلش'],
];
const why = (code: string) => WHY.find(([codes]) => codes.some((c) => code.startsWith(c)))?.[1] ?? 'راجع حركته في دفتر الأستاذ';
const OPENING_WHY = {
  credit: 'الأصول اللي دخلت الافتتاحي أكتر من الالتزامات، والفرق ده رأس مال أو أرباح سابقة لسه ماتسجّلوش فيه',
  debit: 'الالتزامات اللي دخلت الافتتاحي أكتر من الأصول: فيه أصول ناقصة منه (نقدية، عملاء، مخزون، أصول ثابتة) أو خسائر سابقة',
};

/** `net`: افتتاحي وختامي كل حساب تحليلي (مدين موجب). الفرق اللي بيتعرض 0.00 مش تنبيه */
export function trialBalanceAlerts(accounts: J[], net: Map<string, { open: Money; close: Money }>): TrialBalanceAlerts {
  const out: TrialBalanceAlerts = { openingAccount: null, reversed: [], unclosed: null }, results: Money[] = [];
  for (const a of accounts) {
    const x = net.get(a.id); if (!x) continue;
    if (a.type === 'revenue' || a.type === 'expense') { results.push(x.open); continue; }
    if (x.close.round(2).isZero()) continue;
    const side = x.close.isNegative() ? 'credit' as const : 'debit' as const, alert = { accountId: a.id, code: a.code, name: a.name, amount: x.close.abs().toFixed(2), side };
    if (a.system_key === 'equity.opening') out.openingAccount = { ...alert, reason: OPENING_WHY[side] };
    else if (a.type !== 'equity' && side !== normalSideOf(a.type, a.code)) out.reversed.push({ ...alert, reason: why(a.code) });
  }
  const profit = Money.sum(results).neg();
  if (!profit.round(2).isZero()) out.unclosed = { profit: profit.toFixed(2) };
  return out;
}
