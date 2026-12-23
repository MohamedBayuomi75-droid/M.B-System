import { Money } from '../common/money';

/** أعمار الديون: 0–30 / 31–60 / 61–90 / أكتر من 90 يوم */
export type Bucket = 'd30' | 'd60' | 'd90' | 'over';
export interface Dated { date: string; dueDate: string | null; amount: string }

const days = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000);

/** العمر من تاريخ الاستحقاق لو متسجّل، وإلا من تاريخ المستند. «متأخر» = عدّى استحقاقه، أو (من غير استحقاق) عمره أكتر من 30 */
export function bucketOf(asOf: string, date: string, dueDate: string | null): { age: number; bucket: Bucket; overdue: boolean } {
  const age = Math.max(0, days(asOf, dueDate || date));
  const bucket: Bucket = age <= 30 ? 'd30' : age <= 60 ? 'd60' : age <= 90 ? 'd90' : 'over';
  return { age, bucket, overdue: dueDate ? age > 0 : age > 30 };
}

/** المبلغ اللي مش مربوط بمستند بيقفل الأقدم الأول؛ اللي يزيد رصيد دائن للطرف */
export function fifo<T extends Dated>(items: T[], unallocated: string): { rows: T[]; credit: string } {
  let left = Money.of(unallocated);
  const rows: T[] = [];
  for (const it of [...items].sort((a, b) => a.date.localeCompare(b.date))) {
    let open = Money.of(it.amount);
    if (left.cmp('0') > 0 && open.cmp('0') > 0) {
      const used = left.cmp(open.toFixed()) >= 0 ? open : left;
      open = open.minus(used); left = left.minus(used);
    }
    if (open.cmp('0') > 0) rows.push({ ...it, amount: open.toFixed() });
  }
  return { rows, credit: (left.cmp('0') > 0 ? left : Money.zero()).toFixed() };
}

export function summarize(rows: { amount: string; bucket: Bucket }[]) {
  const sum = (b?: Bucket) => Money.sum(rows.filter((r) => !b || r.bucket === b).map((r) => r.amount)).toFixed();
  return { total: sum(), d30: sum('d30'), d60: sum('d60'), d90: sum('d90'), over: sum('over') };
}
