/** أشكال ردود السجل المركزي (`/api/v1/documents`) */
export interface ArchiveDoc {
  id: string; docNo: string | null; prefix: string; version: number; filename: string; kind: string; size: number; title: string | null; docType: string | null; issueDate: string | null; expiryDate: string | null;
  date: string; collection: string; recordId: string; source: string; owner: string; folders: string[]; protected: boolean; can: { edit: boolean; trash: boolean }; createdAt: string; deletedAt: string | null; deletedBy: string | null;
}
export interface DocPage { total: number; page: number; pageSize: number; docTypes: string[]; items: ArchiveDoc[] }
export interface ArchiveOverview { sections: { id: string; prefix: string; docs: number }[]; total: number; trash: number }
export interface Folder { key: string; name: string; code: string; docs: number; lastDate: string | null }
export interface FolderTarget { collection: string; recordId: string | null; label: string; sub: string; autoKey: string | null }
export interface FolderDetail { key: string; kind: string; name: string; code: string; docs: number; subs: { id: string; label: string; docs: number }[]; targets: FolderTarget[] }

export const DOCS_API = '/api/v1/documents';
/** «3 مستندات»، «مستند واحد» */
export const docsText = (n: number): string => (n === 0 ? 'مفيش مستندات' : n === 1 ? 'مستند واحد' : n === 2 ? 'مستندين' : n % 100 >= 3 && n % 100 <= 10 ? `${n} مستندات` : `${n} مستند`);
