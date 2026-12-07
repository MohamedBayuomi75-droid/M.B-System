import { HttpErrorResponse, HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { tap } from 'rxjs';

/**
 * 12.6 (إعادة المحاولة من الشاشة): كل طلب حفظ عليه «Idempotency-Key». لو الطلب فشل **ونتيجته مش معروفة** (مفيش رد من الشبكة، أو خطأ من
 * السيرفر 5xx، أو «لسه بيتنفذ») والمستخدم ضغط حفظ تاني على **نفس البيانات بالظبط**، بنبعت **نفس المفتاح** — فلو العملية الأولى كانت اتسجّلت
 * السيرفر بيرجّع نفس الرد من غير ما يسجّلها مرتين، ولو ماكانتش اتسجّلت بتتنفذ عادي.
 *  - الحفظ الناجح بيمسح المفتاح، فالحفظ اللي بعده (حتى بنفس البيانات) مفتاحه جديد.
 *  - الخطأ الأكيد (4xx: بيانات غلط أو صلاحية أو تعارض) بيمسحه كمان (السيرفر مسحه).
 *  - «النتيجة مش معروفة» (IDEMPOTENCY_UNKNOWN: السيرفر وقع والعملية شغّالة) بيمسحه: المستخدم بيحدّث ويتأكد الأول، والمحاولة الجاية بمفتاح جديد.
 *  - المفاتيح في الذاكرة بس (مش في التخزين)، ولحد 200 عملية.
 */
const pending = new Map<string, string>();
const MAX = 200;
export const retryKeyInterceptor: HttpInterceptorFn = (req, next) => {
  const given = req.headers.get('Idempotency-Key');
  if (!given) return next(req);
  const sig = `${req.method} ${req.urlWithParams}\n${JSON.stringify(req.body ?? null)}`;
  const key = pending.get(sig) ?? given;
  pending.delete(sig);
  pending.set(sig, key); // الأحدث في الآخر
  if (pending.size > MAX) pending.delete(pending.keys().next().value as string);
  return next(key === given ? req : req.clone({ setHeaders: { 'Idempotency-Key': key } })).pipe(tap({
    next: (e) => { if (e instanceof HttpResponse) pending.delete(sig); },
    error: (e: HttpErrorResponse) => {
      const code = (e.error as { code?: string } | null)?.code;
      const unknown = e.status === 0 || e.status >= 500 || code === 'IDEMPOTENCY_IN_PROGRESS';
      if (!unknown) pending.delete(sig);
    },
  }));
};
/** للاختبار بس */
export const resetRetryKeys = () => pending.clear();
