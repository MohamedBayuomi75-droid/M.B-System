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

/** تاريخ بخانتين: يوم/شهر/سنة (01/02/2027) — للإعدادات والضرائب وتواريخ السريان */
export const dmy2 = (v: unknown): string => String(v ?? '').replace(/^(\d{4})-(\d{2})-(\d{2}).*$/, '$3/$2/$1');
@Pipe({ name: 'dmy' })
export class DmyPipe implements PipeTransform {
  transform(v: unknown): string { return dmy2(v); }
}
