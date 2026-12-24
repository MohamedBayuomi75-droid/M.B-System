import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { errorCode } from './session.service';

/** إلغاء بسبب: الطريق الوحيد للمستند المرحَّل (قيده بيتعكس من «الترحيل من المستندات»). بترجع false لو المستخدم رجع في كلامه */
export async function cancelWithReason(http: HttpClient, url: string, rev: number, question: string): Promise<boolean> {
  const reason = (window.prompt(question) ?? '').trim();
  if (!reason) return false;
  await firstValueFrom(http.post(`${url}/cancel`, { rev, reason }, { headers: new HttpHeaders({ 'Idempotency-Key': `cancel-${crypto.randomUUID()}` }) }));
  return true;
}

/** حذف عادي؛ ولو المستند طلع مرحَّل بيعرض الإلغاء بسبب بدل ما يقف. بترجع رسالة النجاح أو فاضي لو مفيش حاجة حصلت */
export async function deleteOrCancel(http: HttpClient, url: string, rev: number): Promise<string> {
  try {
    await firstValueFrom(http.delete(url, { params: new HttpParams().set('rev', String(rev)) }));
    return 'تم الحذف';
  } catch (err) {
    if (errorCode(err) !== 'POSTED') throw err;
    const done = await cancelWithReason(http, url, rev, 'المستند ده مرحَّل في الدفتر، فمابيتمسحش. لو عايز تلغيه بقيد عكسي اكتب سبب الإلغاء:');
    return done ? 'اتلغى — اعمل القيد العكسي من «الترحيل من المستندات»' : '';
  }
}
