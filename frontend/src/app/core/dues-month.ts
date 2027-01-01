import { HttpClient, HttpHeaders } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { formatMoney, formatQty } from './money';
import { amountOf, cash, rounded } from './pay-check';

/** كشف مستحقات الشهر زي ما السيرفر بيرجّعه (dues/month): نفس الأرقام في جدول الشهر ونافذة الدفع */
export type PersonKind = 'employee' | 'worker' | 'supervisor' | 'driver' | 'equipment';
export interface DuesMonthRow {
  kind: PersonKind; id: string; code: string; name: string; departmentId: string; departmentName: string; supervisorId: string; supervisorName: string; /** اسم المشروع المكتوب في ملفه */ project: string; gone: boolean; stopped: boolean;
  days: number; absent: number; hours: number; prev: string; due: string; extras: string; advances: string; penalty: string; paid: string; left: string;
  /** نافذة الدفع: المستحق قبل السلفة · السلفة المفتوحة عليه · الخصم الافتراضي منها · الصافي بعده */
  gross: string; advance: string; deduct: string; payable: string;
}
export interface DuesMonthMove {
  id: string; rev: number; src: 'pay' | 'empPen' | 'cost' | 'expense'; /** refund = رجّعه لنا، ومبلغه بالسالب */ type: 'pay' | 'advance' | 'refund' | 'bonus' | 'penalty'; kind: PersonKind; personId: string; name: string; date: string; amount: string; item: string; notes: string; reference: string;
  treasury: string; method: string; /** تاريخ ارتداد الشيك · اللي اتخصم من السلفة مع الدفعة · عمولة التحويل */ bounced: string; deducted: string; fee: string; batchId: string; /** السجل اللي عليه المرفقات */ files: string; filesCount: number; cancelled: boolean; reason: string; cancelledAt: string;
}
export interface DuesMonth {
  month: string; label: string; last: string; today: string; openingDate: string; editable: boolean; from: string; to: string; payDate: string; rows: DuesMonthRow[]; log: { rows: DuesMonthMove[]; total: string };
}
export const PERSON_KINDS: readonly { id: PersonKind; one: string; many: string }[] = [
  { id: 'employee', one: 'موظف', many: 'الموظفون' }, { id: 'worker', one: 'عامل', many: 'العمال' }, { id: 'supervisor', one: 'مشرف', many: 'المشرفون' }, { id: 'driver', one: 'سائق', many: 'السائقون' }, { id: 'equipment', one: 'معدة مؤجرة', many: 'المعدات المؤجرة' },
];
export const personKind = (k: string): string => PERSON_KINDS.find((x) => x.id === k)?.one ?? '';
export const personKey = (r: { kind: string; id: string }): string => `${r.kind}:${r.id}`;
/** 3 أشخاص / شخصين / 12 شخص */
export const peopleCount = (n: number): string => (n === 1 ? 'شخص واحد' : n === 2 ? 'شخصين' : n > 10 ? `${n} شخص` : `${n} أشخاص`);
/** الشهر اللي قبل أو بعد: 2026-12 + 1 = 2027-01 */
export function shiftMonth(ym: string, by: number): string { const n = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + by; return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`; }
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
export const monthName = (ym: string): string => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

export const loadDuesMonth = (http: HttpClient, month = ''): Promise<DuesMonth> => firstValueFrom(http.get<DuesMonth>('/api/v1/dues/month', { params: month ? { month } : {} }));
export interface PayManyBody {
  month: string; date: string; items: { personType: string; personId: string; amount: string; /** خصم من السلفة المفتوحة */ deduct?: string }[]; type?: 'due' | 'advance'; advance?: boolean;
  treasuryId?: string; method?: string; reference?: string; chequeBank?: string; chequeDue?: string; bankFee?: string; notes?: string;
}
export interface PaidMany { ids: string[]; people: number; total: string; advance: string; deducted: string; bankFee: string }
export const payMany = (http: HttpClient, body: PayManyBody): Promise<PaidMany> =>
  firstValueFrom(http.post<PaidMany>('/api/v1/dues/pay-many', body, { headers: new HttpHeaders({ 'Idempotency-Key': `dues-many-${crypto.randomUUID()}` }) }));

// ---------------- أرقام سطر الشخص في الشهر: نفسها في الكشف وفي نافذة «إزاي اتحسب الباقي»
const some = (v: string) => rounded(v) > 0n;
/** أيام الحضور والغياب، أو ساعات المعدة */
export function workText(r: DuesMonthRow): string {
  if (r.kind === 'equipment' && r.hours) return `${formatQty(r.hours)} ${r.hours >= 3 && r.hours <= 10 ? 'ساعات' : 'ساعة'}`;
  const days = (n: number) => `${formatQty(n)} ${n >= 3 && n <= 10 ? 'أيام' : 'يوم'}`;
  return [r.days ? days(r.days) : '', r.absent ? `غياب ${days(r.absent)}` : ''].filter(Boolean).join(' · ') || '—';
}
/** اللي لسه عليك من باقي الشهر: باقي شهر قديم ممكن يكون اتسوّى في شهر بعده، فمابيتدفعش مرتين */
export function owedOf(d: DuesMonth, r: DuesMonthRow): bigint { const left = rounded(r.left); return left <= 0n ? 0n : d.editable ? amountOf(r.payable) : left; }
/** الجزء من باقي الشهر اللي اتسوّى في شهور بعده */
export function laterOf(d: DuesMonth, r: DuesMonthRow): bigint { const left = rounded(r.left); return left > 0n ? left - owedOf(d, r) : 0n; }
export function settledText(d: DuesMonth, r: DuesMonthRow): string { const x = laterOf(d, r); return x <= 0n ? '' : owedOf(d, r) ? `اتسوّى منه ${cash(x)} بعد الشهر ده` : 'اتسوّى بعد الشهر ده'; }
export const moveName = (x: DuesMonthMove): string => ({ pay: 'صرف', advance: x.src === 'expense' ? 'مصروف' : 'سلفة', refund: 'استرداد', bonus: 'بدل', penalty: 'خصم' })[x.type];
/** تفاصيل الصرف: شيك، والمخصوم من السلفة، والعمولة */
export const moveMore = (x: DuesMonthMove): string => [x.type === 'refund' ? 'دخلت لنا' : '', x.method === 'شيك' ? (x.bounced ? 'شيك مرتد' : 'شيك') : '', some(x.deducted) ? `واتخصم ${formatMoney(x.deducted)} من السلفة` : '', some(x.fee) ? `وعمولة ${formatMoney(x.fee)}` : ''].filter(Boolean).join(' · ');
