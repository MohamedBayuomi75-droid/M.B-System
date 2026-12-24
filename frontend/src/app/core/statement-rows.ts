/* eslint-disable @typescript-eslint/no-explicit-any */
import { diff6 } from './money6';
/** صفوف القوائم المالية جاهزة للعرض والتصدير: الأرقام كلها من السيرفر، وعمود «التغيّر» بس بيتحسب هنا بنفس الدقة */
export interface StatementRow { kind: 'head' | 'row' | 'total' | 'net'; label: string; id?: string; code?: string; amount?: string; previous?: string; change?: string }
type P = any;

const line = (kind: StatementRow['kind'], label: string, amount?: string, previous?: string, extra: Partial<StatementRow> = {}): StatementRow =>
  ({ kind, label, amount, previous, change: previous === undefined ? undefined : diff6(amount, previous), ...extra });
const section = (title: string, totalLabel: string, id: string, s: P): StatementRow[] => [
  line('head', title), ...(s.groups as P[]).map((g) => line('row', `${g.code} — ${g.name}`, g.total, g.previous, { code: g.code })), line('total', totalLabel, s.total, s.previous, { id })];

/** الإيرادات (4) − تكاليف المشروعات (5) = مجمل ربح المشروعات، ثم − المصروفات العمومية والإدارية (6) = صافي الربح */
export function incomeRows(f: P): StatementRow[] {
  const c = f.income.companyLayout, loss = String(c.netProfit).startsWith('-');
  return [
    ...section('الإيرادات', 'إجمالي الإيرادات', 'glIsRevenue', c.revenue),
    ...section('تكاليف المشروعات (مجموعة 5)', 'إجمالي تكاليف المشروعات', 'glIsCosts', c.costs),
    line('net', String(c.grossProfit).startsWith('-') ? 'مجمل خسارة المشروعات (4 − 5)' : 'مجمل ربح المشروعات (4 − 5)', c.grossProfit, c.previous?.grossProfit, { id: 'glIsGross' }),
    ...section('المصروفات العمومية والإدارية (مجموعة 6)', 'إجمالي المصروفات العمومية والإدارية', 'glIsExpenses', c.expenses),
    line('net', loss ? 'صافي الخسارة' : 'صافي الربح', c.netProfit, c.previous?.netProfit, { id: 'glIsNet' }),
  ];
}
export function balanceRows(b: P): StatementRow[] {
  return [
    ...section('الأصول', 'إجمالي الأصول', 'glBsAssets', b.assets), ...section('الالتزامات', 'إجمالي الالتزامات', 'glBsLiabilities', b.liabilities), ...section('حقوق الملكية', 'إجمالي حقوق الملكية', 'glBsEquity', b.equity),
    line('row', 'ربح / خسارة لسه ماتقفلتش', b.unclosedProfit, b.previous?.unclosedProfit, { id: 'glBsUnclosed' }),
    line('net', 'إجمالي الالتزامات وحقوق الملكية', b.totalLiabilitiesAndEquity, b.previous?.totalLiabilitiesAndEquity, { id: 'glBsRight' }),
  ];
}
export function cashRows(c: P): StatementRow[] {
  const cap = (k: string) => 'glCf' + k[0].toUpperCase() + k.slice(1);
  return [
    ...(c.sections as P[]).flatMap((s) => [line('head', s.name), ...(s.lines as P[]).map((l) => line('row', l.name, l.amount, l.previous, { code: l.key })), line('total', `صافي ${s.name}`, s.total, s.previous, { id: cap(s.key) })]),
    line('net', 'صافي التغيّر في النقدية', c.netChange, c.previous?.netChange, { id: 'glCfNet' }),
    line('row', 'رصيد النقدية أول الفترة', c.opening, c.previous?.opening, { id: 'glCfOpening' }),
    line('net', 'رصيد النقدية آخر الفترة', c.closing, c.previous?.closing, { id: 'glCfClosing' }),
  ];
}
/** نفس الفترة من السنة اللي فاتت (29 فبراير بيبقى 28) */
export function lastYear(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return '';
  return `${String(+date.slice(0, 4) - 1).padStart(4, '0')}${date.slice(4) === '-02-29' ? '-02-28' : date.slice(4)}`;
}
