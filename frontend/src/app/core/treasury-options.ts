import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { formatMoney } from './money';

/** الخزنة أو البنك في قوايم الدفع والتحصيل. `available` بترجع null للي مايسجّلش حركة فلوس */
export interface TreasuryOption { id: string; code: string; name: string; kind: string; kindLabel: string; available: string | null }

/** « — المتاح 1,200.00» — نفس الصيغة في كل الشاشات */
export const availableText = (v: string | null | undefined): string => (v === null || v === undefined ? '' : ` — المتاح ${formatMoney(v)}`);
export const treasuryText = (t: { name: string; available?: string | null }): string => t.name + availableText(t.available);

/** من غير صلاحية القايمة بتفضل فاضية، والسيرفر هو اللي بيقرر */
export async function loadTreasuryOptions(http: HttpClient): Promise<TreasuryOption[]> {
  try { return (await firstValueFrom(http.get<{ rows: TreasuryOption[] }>('/api/v1/gl/treasuries/options'))).rows; } catch { return []; }
}
