import { ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { TYPES, labelOf, matches } from './client-archive-rules';
import { ClientArchiveRepository } from './client-archive.repository';

export const PAGE = 'clients.archive';
const err = (s: number, code: string, message: string) => ({ statusCode: s, code, message });

/** أرشيف العملاء (13م.6ح) — بدل «أرشيف العملاء والمشاريع» القديمة: كل مرفقات مستندات العملاء في مكان واحد، قراءة بس (الرفع بيتم عبر /api/attachments بصلاحية المستند) */
@Injectable()
export class ClientArchiveService {
  constructor(private readonly repo: ClientArchiveRepository) {}
  private assert(u: AuthUser) {
    if (!u.permissions.manageUsers && !hasPagePermission(u.permissions, PAGE, 'view')) throw new ForbiddenException(err(403, 'FORBIDDEN', 'مالكش صلاحية على أرشيف العملاء'));
  }
  private inScope(u: AuthUser, projectId: string | null) { return u.role === 'admin' || !u.projectScope || (!!projectId && u.projectScope.includes(projectId)); }

  async list(u: AuthUser, f: { customerId?: string; type?: string; q?: string }) {
    this.assert(u);
    const names = new Map((await this.repo.customers()).map((c) => [c.id, c.name]));
    const all = (await this.repo.attachments()).filter((r) => r.collection === 'clients.customers' ? !u.projectScope || u.role === 'admin' : this.inScope(u, r.project_id));
    const counts: Record<string, number> = {};
    for (const r of all) counts[labelOf(r.collection)] = (counts[labelOf(r.collection)] ?? 0) + 1;
    const items = all
      .filter((r) => (!f.customerId || r.customer_id === f.customerId) && (!f.type || labelOf(r.collection) === f.type))
      .filter((r) => matches(f.q ?? '', r.filename, r.doc_label, names.get(r.customer_id ?? ''), labelOf(r.collection)))
      .map((r) => ({ attachmentId: r.att_id, collection: r.collection, entity: labelOf(r.collection), docId: r.doc_id, docLabel: r.doc_label, customerId: r.customer_id, customerName: names.get(r.customer_id ?? '') ?? r.customer_id,
        filename: r.filename, kind: r.kind, size: Number(r.size_bytes), createdAt: r.created_at, version: r.version }));
    return { items, counts, total: all.length };
  }

  async options(u: AuthUser) {
    this.assert(u);
    const pages = u.permissions.pages;
    const docs = (await this.repo.docs()).filter((d) => this.inScope(u, d.project_id))
      .filter((d) => u.permissions.manageUsers || !!pages[TYPES.find((t) => t.collection === d.collection)!.page]?.edit)
      .map((d) => ({ collection: d.collection, docId: d.doc_id, label: d.doc_label, customerId: d.customer_id }));
    return { customers: await this.repo.customers(), types: TYPES.map((t) => t.label), docs, canUpload: docs.length > 0 };
  }
}
