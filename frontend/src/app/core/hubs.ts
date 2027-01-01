/**
 * صفحات جوه شاشة تانية: مالهاش كارت لوحدها، والقسم الحالي في القايمة بيتحدد من الشاشة اللي هي جواها.
 * (لوحات الكروت الوسيطة اتلغت 2026-12-29: كل شاشة بتفتح على طول بتبويباتها)
 */
const INSIDE: Readonly<Record<string, readonly string[]>> = {
  'hub.revenue': ['clients.accounts'],
  'gl.openItems': ['ledger.payments', 'workerDues', 'clients.collections'],
  'archive.supply': ['ledger.archive', 'warehouses.archive'],
};
/** الصفحات اللي جوه شاشة تانية (للاختبار: كل صفحة ليها مكان واحد) */
export const HUB_MOVED_KEYS: readonly string[] = Object.values(INSIDE).flat();
/** مفتاح الشاشة اللي الصفحة جواها */
export const hubOfPage = (key: string): string | undefined => Object.keys(INSIDE).find((k) => INSIDE[k].includes(key));
