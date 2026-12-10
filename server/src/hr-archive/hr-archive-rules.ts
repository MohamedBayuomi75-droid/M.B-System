/**
 * 13م.4د (DEC-0156 م-2): أرشيف الموارد البشرية وسلته — منقول من renderer/core/pages-archive.js وhelpers.js (collectArchiveFolders) — دوال صافية.
 * المجلد = كيان (موظف/عامل/مشرف/سائق/معدة/مشروع) ومرفقاته القديمة (`attachments` جواه + مستندات personDocuments)، والمرفقات الجديدة من جدول المرفقات.
 */
import { smartMatch } from '../common/smart-search';
import { J } from '../hr-ops/hr-ops-rules';
import { entityDepartmentId } from '../workers/worker-rules';

export type { J };
export const ARCH_KINDS = [
  { id: 'employee', label: 'الموظفين', icon: '👔', coll: 'employees', plural: 'employees' },
  { id: 'supervisor', label: 'المشرفون', icon: '👷', coll: 'supervisors', plural: 'supervisors' },
  { id: 'worker', label: 'العمال', icon: '🧑‍🔧', coll: 'workers', plural: 'workers' },
  { id: 'driver', label: 'السائقون', icon: '🧑‍🚒', coll: 'drivers', plural: 'drivers' },
  { id: 'equipment', label: 'المعدات والمركبات', icon: '🚜', coll: 'equipment', plural: 'equipment' },
  { id: 'project', label: 'المشاريع', icon: '🏗️', coll: 'projects', plural: '' },
] as const;
export type ArchKind = (typeof ARCH_KINDS)[number]['id'];
export const ARCH_KIND_IDS = ARCH_KINDS.map((k) => k.id) as unknown as ArchKind[];
export const archKind = (id: string) => ARCH_KINDS.find((k) => k.id === id);
export const archKindLabel = (id: string) => archKind(id)?.label || id;
export const deptIdOf = (e: J): string => String(entityDepartmentId(e) || '');

export interface FolderFile { name: string; source: string; date: string; path: string }

/** مستندات الشخص (personDocuments) بنفس نوعه (أو من غير نوع) */
export function docsOf(personDocuments: J[], kind: string, personId: string): J[] {
  return personDocuments.filter((d) => d && d.personId === personId && (!d.kind || d.kind === kind));
}
/** ملفات المجلد القديمة: مرفقات الكيان ثم مرفقات مستنداته من غير تكرار المسار (collectArchiveFolders) */
export function legacyFiles(ent: J, docs: J[]): FolderFile[] {
  const toFile = (a: J, source: string): FolderFile => ({ name: String(a.name || a.storedName || 'ملف'), source, date: String(a.addedAt || a.date || ''), path: String(a.path || '') });
  const out: FolderFile[] = [];
  for (const a of (Array.isArray(ent?.attachments) ? ent.attachments : []) as J[]) if (a) out.push(toFile(a, String(a.fromDoc || a.note || 'مرفق مباشر')));
  const seen = new Set(out.map((f) => f.path).filter(Boolean));
  for (const d of docs) {
    for (const a of (Array.isArray(d.attachments) ? d.attachments : []) as J[]) {
      if (!a) continue;
      if (a.path && seen.has(String(a.path))) continue;
      if (a.path) seen.add(String(a.path));
      out.push(toFile(a, String(d.title || d.docType || 'مستند')));
    }
  }
  return out;
}
/** بحث المجلدات بالاسم أو الكود (smartMatch زي القديمة) */
export function matchFolder(e: J, q: string): boolean {
  const s = String(q || '').trim().toLowerCase();
  if (!s) return true;
  return smartMatch(String(e.name || ''), s) || smartMatch(String(e.code || ''), s);
}
/** عنصر السلة (movePersonFolderToTrash) — بنحفظ مرفقات الكيان والمستندات كاملة عشان الاسترجاع يرجّع كل حاجة */
export function trashEntry(id: string, kind: string, ent: J, files: J[], docs: J[], sectionName: string, nowIso: string): J {
  return { id, kind, personId: ent.id, name: String(ent.name || ent.code || ent.id || ''), code: String(ent.code || ''), sectionName, attachments: files, personDocuments: docs, deletedAt: nowIso };
}
/** مرفقات الاسترجاع: اللي مسارها مش موجود في الكيان بس (زي القديمة) */
export function mergeAttachments(current: J[], restored: J[]): J[] {
  const out = current.slice();
  for (const a of restored) {
    if (a && a.path && out.some((x) => x && x.path === a.path)) continue;
    out.push({ ...a });
  }
  return out;
}
