import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { AskService } from './ask.service';
import { errorCode } from './session.service';

/** إلغاء بسبب: الطريق الوحيد للمستند المرحَّل (قيده بيتعكس في نفس الخطوة). بترجع false لو المستخدم رجع في كلامه */
export async function cancelWithReason(http: HttpClient, ask: AskService, url: string, rev: number, title: string, text?: string): Promise<boolean> {
  const reason = await ask.reason(title, { text, ok: 'إلغاء المستند' });
  if (!reason) return false;
  await firstValueFrom(http.post(`${url}/cancel`, { rev, reason }, { headers: new HttpHeaders({ 'Idempotency-Key': `cancel-${crypto.randomUUID()}` }) }));
  return true;
}

/** حذف عادي؛ ولو المستند طلع مرحَّل بيعرض الإلغاء بسبب بدل ما يقف. بترجع رسالة النجاح أو فاضي لو مفيش حاجة حصلت */
export async function deleteOrCancel(http: HttpClient, ask: AskService, url: string, rev: number): Promise<string> {
  try {
    await firstValueFrom(http.delete(url, { params: new HttpParams().set('rev', String(rev)) }));
    return 'تم الحذف';
  } catch (err) {
    if (errorCode(err) !== 'POSTED') throw err;
    const done = await cancelWithReason(http, ask, url, rev, 'المستند ده مرحَّل', 'المستند المرحَّل مابيتمسحش. الإلغاء بيعكس قيده في الدفتر، والسبب بيتسجّل.');
    return done ? 'اتلغى وقيده اتعكس' : '';
  }
}
