import type { Params } from '@angular/router';

/**
 * روابط التلات صفحات اللي اتدمجت في «الذمم والمدفوعات» (/receivables): كل رابط قديم أو محفوظ بيفتح مكانه الجديد بنفس اللي كان محدده.
 * معاملات الصفحة الموحّدة: tab، وtype للجهة، وonly وperson في كشف الشهر، وpart وparty والتاريخ في السجل، وshow لورقة حركة، وpay أو collect لنافذة السند.
 */
const KINDS: Record<string, string> = { workers: 'worker', supervisors: 'supervisor', drivers: 'driver', employees: 'employee', equipment: 'equipment' };
const some = (q: Params, ...keys: string[]): Params => Object.fromEntries(keys.filter((k) => q[k]).map((k) => [k, q[k]]));

/** مستحقات الأفراد والمعدات */
export function fromDues(q: Params): Params {
  const only = KINDS[q['kind']];
  return { tab: 'payable', type: 'people', ...(only ? { only } : {}), ...(only && q['focus'] ? { person: `${only}:${q['focus']}` } : {}), ...(only && q['pay'] ? { pay: '1', kind: only } : {}) };
}
/** دفعات الموردين */
export function fromSupplierPayments(q: Params): Params {
  if (q['add']) return { tab: 'payable', type: 'suppliers', pay: '1', kind: 'supplier', ...(q['supplierId'] ? { party: q['supplierId'] } : {}), ...some(q, 'method') };
  return { tab: 'log', part: 'suppliers', ...(q['open'] ? { show: `supplier-payment:${q['open']}` } : {}), ...(q['supplierId'] ? { party: `supplier:${q['supplierId']}` } : {}), ...some(q, 'from', 'to') };
}
/** تحصيلات العملاء */
export function fromCollections(q: Params): Params {
  if (q['add']) return { tab: 'receivable', collect: '1', kind: 'client', ...some(q, 'method') };
  return { tab: 'log', part: 'collections', ...(q['focus'] ? { show: `client-collection:${q['focus']}` } : {}) };
}
