/**
 * الصفحات الرئيسية (hubs) في قسم «المحاسبة والحسابات»: كل صفحة رئيسية بتفتح على لوحات الصفحات اللي تخصها.
 * `moved`: الصفحة كانت في القايمة الجانبية وبقت جوه الصفحة الرئيسية بس (للاختبار: كل صفحة ليها مكان واحد في القايمة).
 * `ref`: رابط لصفحة مكانها الأصلي في قسم تاني.
 */
export interface HubChild { key: string; moved?: boolean; ref?: boolean; hidden?: boolean; label?: string }
export interface HubDef { id: string; key: string; label: string; icon: string; sub: string; children: HubChild[] }

export const HUBS: readonly HubDef[] = [
  { id: 'revenue', key: 'hub.revenue', label: 'الإيرادات', icon: '📥', sub: 'التحصيلات وحسابات العملاء والمستخلصات',
    children: [{ key: 'clients.collections', moved: true }, { key: 'clients.accounts', moved: true }, { key: 'clients.invoices', ref: true }, { key: 'clients.guarantees', ref: true }] },
  { id: 'payments', key: 'hub.payments', label: 'المستحقات', icon: '💳', sub: 'مستحقات العمال والمعدات ومقاولي الباطن (الدفع نفسه من الخزاين والبنوك)',
    children: [{ key: 'workerDues', moved: true }, { key: 'subcontractors.home', ref: true }] },
  { id: 'banks', key: 'hub.banks', label: 'الخزاين والبنوك', icon: '🏦', sub: 'الحسابات والشيكات والتحويلات والدفع لأي طرف والمطابقة البنكية',
    children: [{ key: 'gl.treasury', moved: true, label: 'الحسابات والأرصدة والسندات' }, { key: 'gl.cheques', moved: true }, { key: 'gl.transfers', moved: true }, { key: 'gl.pay', moved: true }, { key: 'gl.bankrec', moved: true }, { key: 'ledger.payments', moved: true, hidden: true }] },
  { id: 'ledger', key: 'hub.ledger', label: 'الدفتر العام', icon: '📚', sub: 'الدليل والفترات والقيود والترحيل والمطابقة',
    children: ['gl.accounts', 'gl.costCenters', 'gl.periods', 'gl.opening', 'gl.posting', 'gl.activation', 'gl.reconciliation'].map((key) => ({ key, moved: true })) },
];
export const HUB_BY_KEY = new Map(HUBS.map((h) => [h.key, h]));
/** الصفحات اللي اتنقلت جوه صفحة رئيسية (مش في القايمة الجانبية) */
export const HUB_MOVED_KEYS: readonly string[] = HUBS.flatMap((h) => h.children.filter((c) => c.moved).map((c) => c.key));
export const hubOfPage = (key: string): HubDef | undefined => HUBS.find((h) => h.children.some((c) => c.moved && c.key === key));
