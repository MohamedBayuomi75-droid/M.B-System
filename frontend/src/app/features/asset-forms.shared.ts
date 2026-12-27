import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { fmtDate } from '../core/legacy-format';
import { formatCost } from '../core/money';
import { TreasuryOption } from '../core/treasury-options';
import { MbOption } from './mb-select.component';

/** مشترك بين تبويبات «الأصول الثابتة وخطابات الضمان»: شكل النوافذ ومفتاح التكرار ورفع المرفق */
export const ASSET_FORM_STYLES = `
  .gx-row { margin-bottom: 12px; }
  .gx-f { display: flex; flex-direction: column; gap: 6px; font-size: 13px; font-weight: 700; color: var(--ink); min-width: 0; }
  .gx-amt { display: flex; gap: 6px; align-items: center; } .gx-amt .input { flex: 1; min-width: 0; } .gx-amt select.input { flex: 0 0 45%; }
  .gx-hint { margin: 0 0 12px; font-size: 12.5px; }
  .fa-acts { display: flex; flex-wrap: nowrap; align-items: center; gap: 4px; }
  .fa-info { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 8px 16px; margin-bottom: 14px; font-size: 13px; }
  .fa-info b { display: block; color: var(--ink-soft); font-size: 12px; font-weight: 600; }
  .fa-wait { display: flex; flex-direction: column; gap: 6px; margin-top: 6px; font-size: 12.5px; }
  .fa-wait span { color: #8f5b00; font-weight: 700; }
  @media (max-width: 560px) { .modal .modal-body .form-grid.gx-row { grid-template-columns: minmax(0, 1fr) !important; } }
`;
export const idem = () => ({ headers: new HttpHeaders({ 'Idempotency-Key': `ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}` }) });
export const dateText = (v: string): string => fmtDate(v) || 'يوم/شهر/سنة';
export const todayIso = (): string => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const treasuryChoices = (rows: TreasuryOption[]): MbOption[] => rows.map((t) => ({ value: t.id, label: t.name + (t.available == null ? '' : ` (المتاح ${formatCost(t.available)})`), group: t.kindLabel }));
export const nameChoices = (rows: { id: string; name: string }[] | undefined, empty?: string): MbOption[] => [...(empty ? [{ value: '', label: empty }] : []), ...(rows ?? []).map((r) => ({ value: r.id, label: r.name }))];
export const pickFile = (form: { file: File | null }, ev: Event): void => { form.file = (ev.target as HTMLInputElement).files?.[0] ?? null; };
export async function uploadFor(http: HttpClient, collection: string, recordId: string, file: File): Promise<void> {
  const data = new FormData(); data.append('file', file, file.name);
  await firstValueFrom(http.post('/api/attachments', data, { params: new HttpParams().set('collection', collection).set('recordId', recordId) }));
}
/** تنبيه التاريخ اللي قبل الأرصدة الافتتاحية المرحَّلة؛ فاضي = التاريخ تمام. السيرفر بيرفضه برضه */
export const beforeOpeningText = (opening: string | null | undefined, date: string, hint = ''): string => (opening && date && date < opening ? `التاريخ قبل الأرصدة الافتتاحية (${fmtDate(opening)}) — اختار تاريخ من ${fmtDate(opening)} أو بعده${hint}` : '');
/** العدد مع «أصل» بصيغته الصح */
export const assetsText = (n: number): string => (n === 1 ? 'أصل واحد' : n === 2 ? 'أصلين' : n % 100 >= 3 && n % 100 <= 10 ? `${n} أصول` : `${n} أصل`);
/** سبب إلزامي (رفض أو إلغاء)؛ null = المستخدم رجع */
export const askReason = (what: string): string | null => { const r = prompt(what); return r === null ? null : r.trim(); };
