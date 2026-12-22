/** إيقاف/أرشفة الأطراف (13م.8ب): الأنواع ومصادرها وصلاحياتها — مفيش حذف نهائي لسجل تاريخي أبداً. */
export type PartyKind = 'supplier' | 'customer' | 'worker' | 'supervisor' | 'driver' | 'employee' | 'project' | 'item' | 'location';
export const KINDS: PartyKind[] = ['supplier', 'customer', 'worker', 'supervisor', 'driver', 'employee', 'project', 'item', 'location'];
export const KIND_META: Record<PartyKind, { collection: string; page: string; label: string }> = {
  supplier: { collection: 'ledger.suppliers', page: 'ledger.suppliers', label: 'المورد' },
  customer: { collection: 'clients.customers', page: 'clients.customers', label: 'العميل' },
  worker: { collection: 'workers', page: 'workers', label: 'العامل' },
  supervisor: { collection: 'supervisors', page: 'supervisors', label: 'المشرف' },
  driver: { collection: 'drivers', page: 'drivers', label: 'السائق' },
  employee: { collection: 'employees', page: 'employees', label: 'الموظف' },
  project: { collection: 'projects', page: 'projects', label: 'المشروع' },
  item: { collection: 'warehouses.items', page: 'warehouses.home', label: 'الصنف' },
  location: { collection: 'warehouses.locations', page: 'warehouses.home', label: 'المخزن' },
};
export const isKind = (k: string): k is PartyKind => (KINDS as string[]).includes(k);
/** مشروع منتهي/متوقف/ملغي = مفيش شغل مفتوح عليه */
export const PROJECT_TERMINAL = ['مكتمل', 'متوقف', 'ملغي', 'completed', 'paused', 'cancelled'];
