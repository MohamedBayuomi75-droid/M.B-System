import { Money } from '../common/money';

export type CashSection = 'operating' | 'investing' | 'financing';
export const CASH_SECTIONS: [CashSection, string][] = [['operating', 'التدفقات من أنشطة التشغيل'], ['investing', 'التدفقات من أنشطة الاستثمار'], ['financing', 'التدفقات من أنشطة التمويل']];

/** سطور القايمة بترتيب العرض: [المفتاح، الاسم، النشاط، بادئات أكواد الحساب المقابل]. أطول بادئة هي اللي بتكسب */
const LINES: [string, string, CashSection, string[]][] = [
  ['clients', 'المتحصّل من العملاء', 'operating', ['122', '1214', '2241', '2245', '2271', '41', '4218']],
  ['otherIncome', 'إيرادات أخرى', 'operating', ['42']],
  ['suppliers', 'المدفوع للموردين والخامات', 'operating', ['2211', '2214', '1243', '123', '511', '517']],
  ['subcontractors', 'المدفوع لمقاولي الباطن', 'operating', ['2212', '2213', '1249', '514']],
  ['people', 'المدفوع للعمال والموظفين', 'operating', ['2221', '2222', '2224', '2121', '1241', '1242', '512', '5211', '611']],
  ['equipment', 'المدفوع للمعدات والسيارات', 'operating', ['2223', '513', '5213']],
  ['projectCosts', 'تكاليف المشروعات الأخرى', 'operating', ['5']],
  ['admin', 'المصروفات العمومية والإدارية', 'operating', ['6', '1246', '2242']],
  ['taxes', 'الضرايب والتأمينات الاجتماعية', 'operating', ['223', '1247', '1248', '2261', '66']],
  ['deposits', 'تأمينات وغطا خطابات الضمان', 'operating', ['1244', '1245', '125', '2243']],
  ['other', 'حركات تشغيلية أخرى', 'operating', ['']],
  ['assets', 'شراء وبيع أصول ثابتة', 'investing', ['11', '2216', '4211', '6511']],
  ['loans', 'القروض والتسهيلات وفوايدها', 'financing', ['211', '2122', '225', '2246', '6411']],
  ['capital', 'رأس المال وجاري المالك', 'financing', ['3', '2244']],
];
const PARTY_LINE: Record<string, string> = { customer: 'clients', supplier: 'suppliers', subcontractor: 'subcontractors', worker: 'people', driver: 'people', supervisor: 'people', employee: 'people', equipment: 'equipment' };
export const CASH_LINES = LINES.map(([key, name, section]) => ({ key, name, section }));

/** سطر القايمة لحساب مقابل. الشيكات (1214 و2214) بتروح لنوع الطرف لو مكتوب على السطر، أو لحساب الالتزام اللي الشيك سدّده لو معروف (`settles`: مورد أصل، أو مصروف آجل) */
export function cashLineOf(code: string, partyType?: string | null, settles?: string | null): string {
  if (settles && code.startsWith('2214')) return cashLineOf(settles);
  if (partyType && (code.startsWith('1214') || code.startsWith('2214')) && PARTY_LINE[partyType]) return PARTY_LINE[partyType];
  let best = '', len = -1;
  for (const [key, , , prefixes] of LINES) for (const p of prefixes) if (code.startsWith(p) && p.length > len) { best = key; len = p.length; }
  return best;
}

export interface CashEntry { accountId: string; code: string; partyType?: string | null; settles?: string | null; /** مدين − دائن */ net: Money; cash: boolean }
/**
 * الطريقة المباشرة: صافي النقدية في القيد بيتوزّع على الحسابات المقابلة في الجهة التانية بنسبة مبالغها (آخر سطر بياخد فرق التقريب).
 * تحويل بين خزنتين صافيه صفر فمش تدفق. الموجب = داخل، والسالب = خارج.
 */
export function allocateCash(entries: CashEntry[]): { accountId: string; line: string; amount: Money }[] {
  const cash = entries.filter((e) => e.cash).reduce((a, e) => a.plus(e.net), Money.zero());
  if (cash.isZero()) return [];
  const inflow = !cash.isNegative();
  const side = entries.filter((e) => !e.cash && !e.net.isZero() && e.net.isNegative() === inflow).map((e) => ({ e, size: e.net.abs() }));
  const total = side.reduce((a, x) => a.plus(x.size), Money.zero());
  if (total.isZero()) return [];
  let left = cash;
  return side.map(({ e, size }, i) => {
    const amount = i === side.length - 1 ? left : cash.times(size).div(total).round();
    left = left.minus(amount);
    return { accountId: e.accountId, line: cashLineOf(e.code, e.partyType, e.settles), amount };
  });
}
