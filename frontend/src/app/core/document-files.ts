import { HttpClient, HttpParams } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { errorMessage } from './session.service';

/** ملفات المستندات: الفحص المبدئي قبل الرفع، والتنزيل، والعرض الآمن. السيرفر هو الحكم (النوع من محتوى الملف والحجم) */
export const DOC_ACCEPT = '.pdf,.jpg,.jpeg,.png,.docx,.xlsx';
export const MAX_FILE_MB = 25;
export function fileProblem(file: File): string {
  if (!/\.(pdf|jpe?g|png|docx|xlsx)$/i.test(file.name)) return 'نوع الملف غير مسموح (PDF/JPG/PNG/DOCX/XLSX)';
  if (file.size > MAX_FILE_MB * 1024 * 1024) return `حجم الملف أكبر من ${MAX_FILE_MB}MB`;
  return file.size === 0 ? 'الملف فاضي' : '';
}
export const sizeText = (n: number): string => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

const PREVIEW_MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', pdf: 'application/pdf' };
/** النوع اللي المتصفح بيعرضه جوه نافذة المعاينة؛ فاضي = تنزيل بس (Word/Excel) */
export const previewMime = (kind: string): string => PREVIEW_MIME[kind] ?? '';

export const fetchFile = (http: HttpClient, id: string, preview = false): Promise<Blob> =>
  firstValueFrom(http.get(`/api/attachments/${id}/content`, { responseType: 'blob', params: preview ? { preview: '1' } : {} }));
export async function downloadFile(http: HttpClient, id: string, filename: string): Promise<void> {
  const url = URL.createObjectURL(await fetchFile(http, id));
  const a = document.createElement('a'); a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
/** رفع مستند على سجله؛ `replaces` = إصدار أحدث بنفس رقم المستند */
export function uploadFile<T = { id: string; docNo: string | null }>(http: HttpClient, collection: string, recordId: string, file: File, replaces?: string): Promise<T> {
  const data = new FormData(); data.append('file', file, file.name);
  let params = new HttpParams().set('collection', collection).set('recordId', recordId);
  if (replaces) params = params.set('replaces', replaces);
  return firstValueFrom(http.post<T>('/api/attachments', data, { params }));
}
/** رفع ملفات نافذة الإدخال بعد ما السجل اتحفظ. بيرجّع رسالة بالملفات اللي ماترفعتش (السجل نفسه محفوظ)، وفاضي لو كله تمام */
export async function uploadAll(http: HttpClient, collection: string, recordId: string, files: File[] | undefined): Promise<string> {
  const failed: string[] = [];
  for (const f of files ?? []) { try { await uploadFile(http, collection, recordId, f); } catch (e) { failed.push(`${f.name}: ${errorMessage(e, 'تعذر الرفع')}`); } }
  return failed.length ? `اتحفظ، لكن المرفق ماترفعش — ${failed.join(' — ')}` : '';
}
