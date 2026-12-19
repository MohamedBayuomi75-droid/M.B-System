import { HttpClient, HttpParams } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

/** حالة القيد لمستند: القيد الأصلي وقيد العكس لو فيه */
export interface JournalRef { id: string; number: string | null; status: string }
export interface JournalState { journal: JournalRef | null; reversal: JournalRef | null }
const STATUS: Record<string, string> = { draft: 'مسودة', submitted: 'مرسل للاعتماد', approved: 'معتمد', posted: 'مرحَّل' };

/**
 * يجيب حالة القيود لمستندات من نوع واحد (عمود «القيد»). بيرجّع {} لو المستخدم ماعندوش صلاحية الترحيل (403) أو حصل خطأ —
 * العمود اختياري والصلاحية بتتفرض على السيرفر.
 */
export async function loadJournalStates(http: HttpClient, docType: string, ids: string[]): Promise<Record<string, JournalState>> {
  const out: Record<string, JournalState> = {};
  for (let i = 0; i < ids.length; i += 200) {
    try { Object.assign(out, await firstValueFrom(http.get<Record<string, JournalState>>('/api/v1/gl/posting/status', { params: new HttpParams().set('docType', docType).set('ids', ids.slice(i, i + 200).join(',')) }))); }
    catch { return {}; }
  }
  return out;
}
/** نص الخلية: «رقم القيد · الحالة» أو «لسه ما اترحّلش»، ومعاه العكس لو فيه */
export function journalLabel(s: JournalState | undefined): string {
  if (!s) return '';
  const one = (j: JournalRef) => `${j.number ?? 'مسودة'} · ${STATUS[j.status] ?? j.status}`;
  if (!s.journal && !s.reversal) return 'لسه ما اترحّلش';
  return [s.journal ? one(s.journal) : '', s.reversal ? `عكس: ${one(s.reversal)}` : ''].filter(Boolean).join(' / ');
}
