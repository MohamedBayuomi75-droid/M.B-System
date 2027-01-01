/** منتهي، أو قريب، أو تنبيه مبكر (المدد من الضوابط والنظام ← التنبيهات) */
export type ExpiryState = 'expired' | 'soon' | 'later';
export interface ExpirySummary { today: string; soonDays: number; laterDays: number; expired: number; soon: number; later: number; sections: { id: string; expired: number; soon: number; later: number }[] }

/** أشكال ردود السجل المركزي (`/api/v1/documents`) */
export interface ArchiveDoc {
  id: string; docNo: string | null; prefix: string; version: number; filename: string; kind: string; size: number; title: string | null; docType: string | null; issueDate: string | null; expiryDate: string | null; expiry: ExpiryState | null; daysLeft: number | null;
  date: string; collection: string; recordId: string; source: string; owner: string; folders: string[]; protected: boolean; can: { edit: boolean; trash: boolean }; createdAt: string; deletedAt: string | null; deletedBy: string | null;
}
export interface DocPage { total: number; page: number; pageSize: number; docTypes: string[]; items: ArchiveDoc[] }
export interface ArchiveOverview { sections: { id: string; prefix: string; docs: number }[]; total: number; trash: number }
export interface Folder { key: string; name: string; code: string; docs: number; lastDate: string | null; /** القسم (الأفراد) */ group: string; /** أسامي ملفات قديمة من نسخة سطح المكتب */ oldFiles: number }
export interface FolderList { items: Folder[]; create: { hub: string; board: string } | null }
export interface FolderTarget { collection: string; recordId: string | null; label: string; sub: string; autoKey: string | null }
export interface FolderDetail { key: string; kind: string; name: string; code: string; docs: number; subs: { id: string; label: string; docs: number }[]; targets: FolderTarget[]; oldFiles: { name: string; source: string; date: string }[]; manage: { hub: string; id: string } | null }

export const DOCS_API = '/api/v1/documents';
export const daysText = (n: number) => (n === 1 ? 'يوم' : n === 2 ? 'يومين' : `${n} ${n <= 10 ? 'أيام' : 'يوم'}`);
export const expiryText = (days: number): string => (days < 0 ? `انتهى من ${daysText(-days)}` : days === 0 ? 'ينتهي النهاردة' : `باقي ${daysText(days)}`);
/** نفس حساب السيرفر (files/expiry.ts) بيوم القاهرة، لمرفقات السجل نفسه، بالمدد اللي جاية منه؛ من غيرها الأيام بس */
export function expiryOf(date: string | null, per: { archiveSoonDays: number; archiveLaterDays: number } | null, today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' })): { state: ExpiryState | null; days: number } | null {
  if (!date) return null;
  const days = Math.round((Date.parse(date) - Date.parse(today)) / 86400000);
  return { days, state: days < 0 ? 'expired' : !per ? null : days <= per.archiveSoonDays ? 'soon' : days <= per.archiveLaterDays ? 'later' : null };
}
/** «3 مستندات»، «مستند واحد» */
export const docsText = (n: number): string => (n === 0 ? 'مفيش مستندات' : n === 1 ? 'مستند واحد' : n === 2 ? 'مستندين' : n % 100 >= 3 && n % 100 <= 10 ? `${n} مستندات` : `${n} مستند`);
