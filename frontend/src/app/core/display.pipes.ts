import { Pipe, PipeTransform } from '@angular/core';
import { fmtDate } from './legacy-format';
import { formatMoney } from './money';

/** عرض المبلغ بخانتين وأرقام إنجليزية (التخزين والحساب 6 خانات على السيرفر) */
@Pipe({ name: 'amount' })
export class AmountPipe implements PipeTransform {
  transform(v: unknown): string { return v === null || v === undefined || v === '' ? '—' : /^-?\d+(\.\d+)?$/.test(String(v)) ? formatMoney(v as string | number) : String(v); }
}

/** عرض التاريخ يوم/شهر/سنة */
@Pipe({ name: 'day' })
export class DayPipe implements PipeTransform {
  transform(v: unknown): string { return fmtDate(String(v ?? '')); }
}
