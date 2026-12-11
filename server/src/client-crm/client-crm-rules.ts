import { Money } from '../common/money';

/** قواعد CRM (13م.6ز) — دوال نقية بـ Money، من غير JS Number */
export const STAGES = ['عميل محتمل', 'تواصل', 'عرض سعر', 'تفاوض', 'ترسية', 'خسارة', 'فوز'] as const;
export const CHANNELS = ['اتصال', 'واتساب', 'بريد', 'اجتماع', 'زيارة', 'أخرى'] as const;
export const codeOf = (p: 'OP' | 'AC', y: number, n: number) => `${p}-${y}-${String(n).padStart(5, '0')}`;
export const year = (d: Date = new Date()) => d.getUTCFullYear();
export const todayISO = (d: Date = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** الفرصة «مفتوحة» في المسار لو مش خسارة ولا فوز */
export const isOpen = (stage: string) => stage !== 'خسارة' && stage !== 'فوز';

export interface OppLite { stage: string; expected_value: string }
/** ملخص المسار: عدد وقيمة لكل مرحلة، وقيمة المسار المفتوح، وعدد الفوز (الفرص الملغية مستبعدة قبل الاستدعاء) */
export function pipeline(rows: OppLite[]) {
  const byStage = STAGES.map((s) => {
    const r = rows.filter((x) => x.stage === s);
    return { stage: s, count: r.length, value: Money.sum(r.map((x) => x.expected_value)).round().toFixed() };
  });
  const open = rows.filter((x) => isOpen(x.stage));
  return { byStage, total: rows.length, pipelineValue: Money.sum(open.map((x) => x.expected_value)).round().toFixed(), wins: rows.filter((x) => x.stage === 'فوز').length };
}
/** متابعة مستحقة: تاريخها اليوم أو قبله وماتنجزتش */
export const isDue = (next: string | null, doneAt: unknown, today: string) => !!next && !doneAt && next <= today;
