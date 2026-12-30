import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../auth/auth.types';
import { sharedRows } from '../common/coalesce';
import { arBase } from '../common/collate';
import { inProjectScope } from '../data/policy';
import { deptIdOf, docsOf, legacyFiles } from '../hr-archive/hr-archive-rules';
import { DocumentOwners } from './document-owners';
import type { OldFileDto } from './documents.dto';
import { COMPANY_FOLDERS, CUSTOMER_DOCS, FolderKind, HUB_BOARD, KIND_COLLECTION, paperLabel, PERSON_KINDS } from './folder-rules';

export interface NamedFolder { key: string; name: string; code: string; /** اسم القسم (الأفراد) */ group: string }
type J = Record<string, unknown>;
interface Rec { id: string; data: J }
const s = (v: unknown) => (v == null ? '' : String(v).trim());
const hasOld = (d: J) => Array.isArray(d.attachments) && d.attachments.length > 0;

/** مصدر مجلدات الأرشيف المركزي: بيانات النظام نفسها والمجلدات اليدوية، وأسامي الملفات القديمة المتسجّلة من نسخة سطح المكتب */
@Injectable()
export class FolderSource {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly owners: DocumentOwners) {}
  private rows(c: string): Promise<Rec[]> { return sharedRows(this.ds, c) as Promise<Rec[]>; }

  /** كل مجلدات النوع في نطاق مشروعات المستخدم */
  async entities(user: AuthUser, kind: FolderKind): Promise<NamedFolder[]> {
    const byName = (a: NamedFolder, b: NamedFolder) => arBase(a.name, b.name);
    if (kind === 'company') return COMPANY_FOLDERS.map((f) => ({ key: `company:${f.id}`, name: f.label, code: '', group: '' }));
    if (kind === 'subcontractor') {
      const rows: { id: string; code: string; name: string; projects: string[] }[] = await this.ds.query(
        `SELECT p.id::text AS id, p.code, p.name, ARRAY(SELECT DISTINCT c.project_id FROM subcontractor_contracts c WHERE c.subcontractor_id = p.id) AS projects FROM subcontractors p`);
      const scope = user.role === 'admin' ? null : user.projectScope;
      return rows.filter((r) => !scope || r.projects.some((p) => scope.includes(p))).map((r) => ({ key: `subcontractor:${r.id}`, name: r.name, code: r.code, group: '' })).sort(byName);
    }
    const board = HUB_BOARD[kind];
    if (board) {
      return (await this.rows(`${board.hub}.archiveFolders`)).filter((r) => r.data.board === board.board && !r.data.autoKey)
        .map((r) => ({ key: `${kind}:${r.id}`, name: s(r.data.name) || r.id, code: s(r.data.code), group: '' })).sort(byName);
    }
    const collection = KIND_COLLECTION[kind]!, person = PERSON_KINDS.includes(kind);
    const departments = new Map((person ? await this.rows('departments') : []).map((d) => [d.id, s(d.data.name)]));
    return (await this.rows(collection)).filter((r) => inProjectScope(user, collection, { ...r.data, id: r.id }))
      .map(({ id, data: d }) => ({ key: `${kind}:${id}`, name: s(d.name) || s(d.typeLabel) || s(d.code) || id, code: s(d.code) || s(d.plate), group: person ? departments.get(deptIdOf(d)) ?? '' : '' })).sort(byName);
  }

  /** أسامي الملفات القديمة لكل مجلد، بنفس صلاحية قراءة مستندات السجل. الملف نفسه على جهاز سطح المكتب */
  async oldFiles(user: AuthUser, kind: FolderKind, folders: NamedFolder[]): Promise<Map<string, OldFileDto[]>> {
    const collection = KIND_COLLECTION[kind], out = new Map<string, OldFileDto[]>();
    if (!collection || kind === 'safety') return out; // مجلد السلامة على نفس سجل المشروع
    const ids = new Set(folders.map((f) => f.key.slice(kind.length + 1)));
    const docs = (await this.rows('personDocuments')).filter((r) => ids.has(s(r.data.personId)) && hasOld(r.data));
    const allowedDocs = await this.readable(user, 'personDocuments', docs);
    const withDocs = new Set(allowedDocs.map((r) => s(r.data.personId)));
    const records = (await this.rows(collection)).filter((r) => ids.has(r.id) && (hasOld(r.data) || withDocs.has(r.id)));
    const all = allowedDocs.map((r): J => ({ ...r.data, id: r.id }));
    for (const { id, data } of await this.readable(user, collection, records)) {
      const own = kind === 'supplier' && hasOld(data) ? { ...data, attachments: (data.attachments as J[]).filter(Boolean).map((a) => ({ ...a, fromDoc: paperLabel(a) })) } : data;
      const files = legacyFiles(own, docsOf(all, kind, id)).map(({ name, source, date }) => ({ name, source, date }));
      if (files.length) out.set(`${kind}:${id}`, files);
    }
    return out;
  }
  private async readable(user: AuthUser, collection: string, rows: Rec[]): Promise<Rec[]> {
    if (!rows.length) return [];
    const owners = await this.owners.load(user, collection, rows.map((r) => r.id));
    return rows.filter((r) => this.owners.allows(user, collection, owners.get(r.id), 'read'));
  }

  /** مستندات العميل اللي ينفع يترفع عليها (من غير الملغي)، الأحدث الأول. أسماء الجداول والأعمدة من قايمة ثابتة */
  async customerDocs(customerId: string): Promise<{ collection: string; id: string; label: string }[]> {
    const out: { collection: string; id: string; label: string }[] = [];
    for (const [collection, x] of Object.entries(CUSTOMER_DOCS)) {
      const rows: { id: string; code: string; title: string | null }[] = await this.ds.query(
        `SELECT id::text AS id, code, ${x.title ?? 'NULL::text'} AS title FROM ${x.table} WHERE customer_id::text = $1 AND status <> 'ملغي' ORDER BY created_at DESC LIMIT 500`, [customerId]);
      out.push(...rows.map((r) => ({ collection, id: r.id, label: [`${x.one} ${r.code}`, s(r.title)].filter(Boolean).join(' — ') })));
    }
    return out;
  }
}
