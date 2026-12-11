import { HttpHeaders } from '@angular/common/http';

/** مفتاح Idempotency لكل عملية إنشاء/إلغاء (نفس الضغطة المكررة = نفس النتيجة) */
export const idemKey = () => ({ headers: new HttpHeaders({ 'Idempotency-Key': `ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}` }) });
export const METHODS = ['يدوي', 'حجم', 'مساحة', 'طول', 'عدد'];
export const emptyItem = () => ({ code: '', name: '', unit: 'م3', method: 'يدوي', qty: '', price: '', length: '', width: '', height: '', count: '', notes: '', isHeader: false });

/** تحويل بند الشاشة لجسم الـ API (الحقول الفاضية بتتشال، والأرقام نصوص) */
export function itemBody(i: Record<string, any>, survey: boolean): Record<string, any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const o: Record<string, any> = {}; // eslint-disable-line @typescript-eslint/no-explicit-any
  for (const k of ['code', 'name', 'unit', 'price', 'qty']) if (String(i[k] ?? '').trim()) o[k] = String(i[k]).trim();
  if (survey) {
    o['method'] = i['method'];
    for (const k of ['length', 'width', 'height', 'count', 'notes']) if (String(i[k] ?? '').trim()) o[k] = String(i[k]).trim();
    if (i['isHeader']) o['isHeader'] = true;
  }
  return o;
}
