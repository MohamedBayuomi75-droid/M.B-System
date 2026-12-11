/** أرشيف العملاء (13م.6ح): أنواع المستندات اللي مرفقاتها بتتجمّع، وتصفية البحث (دوال نقية) */
export const TYPES = [
  { collection: 'client-contracts', label: 'عقد', page: 'clients.contracts' }, { collection: 'client-certificates', label: 'مستخلص', page: 'clients.invoices' },
  { collection: 'client-collections', label: 'تحصيل', page: 'clients.collections' }, { collection: 'client-guarantees', label: 'ضمان', page: 'clients.guarantees' },
  { collection: 'client-boqs', label: 'مقايسة', page: 'clients.boqs' }, { collection: 'client-surveys', label: 'حصر', page: 'clients.workSurveys' },
] as const;
export const CUSTOMER_COLLECTION = 'clients.customers';
export const labelOf = (collection: string) => (collection === CUSTOMER_COLLECTION ? 'عميل' : TYPES.find((t) => t.collection === collection)?.label ?? collection);
const norm = (v: unknown) => String(v ?? '').toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim();
export const matches = (q: string, ...fields: unknown[]) => !q.trim() || norm(fields.join(' ')).includes(norm(q));
