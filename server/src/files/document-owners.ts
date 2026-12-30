import { BadRequestException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import type { PageAction } from '../authz/roles';
import { sharedRows } from '../common/coalesce';
import { linkAll, LINK_SOURCES } from '../projects/project-rules';
import { isResignedStatus } from '../workers/worker-rules';
import { COLLECTIONS_MAP } from '../data/collections-map.generated';
import { canRead, canWrite, inProjectScope, projectIdsOf } from '../data/policy';
import { documentPrefix } from './doc-prefix';
import { COMPANY_FOLDERS, CUSTOMER_DOCS, hubKind, PERSON_KINDS, SAFETY_FOLDERS, safetySubOf } from './folder-rules';

/** مستندات العملاء الجديدة اللي تقبل مرفقات: اسم المجموعة (زي مسار الـ API) ← جدولها وصفحة صلاحيتها */
export const CLIENT_DOC_OWNERS: Record<string, { table: string; page: string; noArchive?: boolean }> = {
  'client-contracts': { table: 'client_contracts', page: 'clients.contracts' }, 'client-certificates': { table: 'client_certificates', page: 'clients.invoices' },
  'client-collections': { table: 'client_collections', page: 'clients.collections' }, 'client-guarantees': { table: 'client_guarantees', page: 'clients.guarantees' },
  'client-boqs': { table: 'client_boqs', page: 'clients.boqs' }, 'client-surveys': { table: 'client_surveys', page: 'clients.workSurveys' },
  'general-expenses': { table: 'general_expenses', page: 'expenses' },
  'fixed-assets': { table: 'fixed_assets', page: 'gl.assets', noArchive: true }, 'received-guarantees': { table: 'received_guarantees', page: 'clients.guarantees' },
};
/**
 * مستندات الأشخاص (بطاقات، عقود، جزاءات…) سرية: صلاحية «عرض» بتاعة الربط (مدير المشروع، السلامة) مش كفاية،
 * لازم تعديل صفحة الشخص أو صلاحية أرشيف الموارد البشرية.
 */
const PERSONNEL_OWNERS = new Set(['employees', 'supervisors', 'workers', 'drivers', 'personDocuments', 'resignedArchive', 'performanceReviews', 'leaves', 'employeePenalties', 'workerPenalties', 'payroll']);
/** سجلات مقاولي الباطن اللي تقبل مستندات */
export const SUB_OWNERS = ['subcontractors', 'subcontractor-contracts', 'subcontractor-certificates', 'subcontractor-payments'] as const;

/** نوع سجل معروف للمرفقات (الصلاحيات وفحص السلامة بيسألوا نفس القايمة) */
export const knownOwner = (c: string): boolean => !!CLIENT_DOC_OWNERS[c] || (SUB_OWNERS as readonly string[]).includes(c) || ['gl-journals', 'project-steps', 'stock.adjustments', 'safety.items', 'safety.docs', 'company.docs', 'followUps'].includes(c) || COLLECTIONS_MAP[c] === 'collection';

export type OwnerMode = 'read' | 'write' | 'delete';
type J = Record<string, unknown>;
/** السجل المالك بعد التحميل: `scope` مشروعات فحص النطاق، و`projects` المشروعات اللي مستنداته بتظهر في مجلدها */
export interface OwnerRow { id: string; data: J; status: string | null; scope: string[]; projects: string[]; folders: string[]; name: string; sub: string }

const s = (v: unknown) => (v == null ? '' : String(v).trim());
const deny = (message = 'ليس لديك صلاحية على هذه البيانات', code = 'FORBIDDEN') => new ForbiddenException({ statusCode: 403, code, message });
const missing = (message = 'السجل غير موجود') => new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message });
const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });
const NO_EDIT = 'ليس لديك صلاحية تعديل هذه البيانات';
const NO_DELETE = 'ليس لديك صلاحية النقل للسلة';

/**
 * السجل المالك للمستند: تحميله مرة واحدة لمجموعة معرّفات، وفحص الصلاحية عليه في الذاكرة. نفس الفحص للسجل الواحد (التنزيل والرفع)
 * وللقوايم المجمّعة، فمفيش نسختين من قواعد الصلاحيات.
 */
@Injectable()
export class DocumentOwners {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  async load(user: AuthUser, collection: string, ids: string[]): Promise<Map<string, OwnerRow>> {
    const out = new Map<string, OwnerRow>();
    const put = (id: string, r: Partial<OwnerRow>) => out.set(id, { id, data: {}, status: null, scope: r.projects ?? [], projects: [], folders: [], name: '', sub: '', ...r });
    const clientDoc = CLIENT_DOC_OWNERS[collection];
    if (collection === 'company.docs') {
      for (const f of COMPANY_FOLDERS) if (ids.includes(f.id)) put(f.id, { folders: [`company:${f.id}`], name: f.label });
    } else if (collection === 'safety.docs' || collection === 'project-steps') {
      const project = (id: string) => id.slice(0, id.lastIndexOf(':')), sub = (id: string) => id.slice(id.lastIndexOf(':') + 1);
      const found = await this.legacy('projects', ids.map(project));
      for (const id of ids) {
        const p = found.get(project(id));
        if (!p || !sub(id) || (collection === 'safety.docs' && !SAFETY_FOLDERS.some((f) => f.id === sub(id)))) continue;
        put(id, { data: p, projects: [project(id)], name: s(p.name), folders: collection === 'safety.docs' ? [`safety:${project(id)}`] : [], sub: collection === 'safety.docs' ? sub(id) : '' });
      }
    } else if (collection === 'gl-journals') {
      // مشروعات القيد من مراكز تكلفة سطوره: مستنداته بتظهر في مجلد المشروع للي يقدر يقرا القيد نفسه بس
      const rows = await this.ds.query(`SELECT j.id::text AS id, j.status, j.number, j.description, ARRAY(SELECT DISTINCT cc.project_id FROM gl_journal_lines l JOIN cost_centers cc ON cc.id = l.cost_center_id
        WHERE l.journal_id = j.id AND cc.project_id IS NOT NULL) AS projects FROM gl_journals j WHERE j.id::text = ANY($1)`, [ids]);
      for (const r of rows) put(r.id, { status: r.status, projects: r.projects, name: [r.number, r.description].filter(Boolean).join(' — ') });
    } else if (collection === 'safety.items') {
      for (const r of await this.ds.query(`SELECT id, project_id, status, kind, number, title FROM field_items WHERE id = ANY($1) AND deleted_at IS NULL`, [ids])) {
        put(r.id, { status: r.status, projects: r.project_id ? [r.project_id] : [], name: `${r.number} — ${r.title}`, folders: r.project_id ? [`safety:${r.project_id}`] : [], sub: safetySubOf(r.kind) });
      }
    } else if (collection === 'stock.adjustments') {
      const rows = await this.ds.query(`SELECT a.id::text AS id, a.created_by, a.status, a.reason, a.location_id, a.to_location_id, a.project_id, EXISTS (
        SELECT 1 FROM approval_request_steps x, jsonb_array_elements(x.approvers) y, jsonb_array_elements_text(y->'users') u WHERE x.request_id = a.approval_request_id AND u = $2) AS involved
        FROM stock_adjustments a WHERE a.id::text = ANY($1)`, [ids, user.id]);
      for (const r of rows) put(r.id, { status: r.status, data: { createdBy: r.created_by, involved: r.involved }, name: s(r.reason), projects: r.project_id ? [r.project_id] : [], folders: [r.location_id, r.to_location_id].filter(Boolean).map((x) => `warehouse:${x}`) });
    } else if (collection === 'subcontractors') {
      const rows = await this.ds.query(`SELECT p.id::text AS id, p.name, ARRAY(SELECT DISTINCT c.project_id FROM subcontractor_contracts c WHERE c.subcontractor_id = p.id) AS projects FROM subcontractors p WHERE p.id::text = ANY($1)`, [ids]);
      for (const r of rows) put(r.id, { scope: r.projects, name: r.name, folders: [`subcontractor:${r.id}`] });
    } else if (collection === 'subcontractor-contracts' || collection === 'subcontractor-certificates') {
      const rows = await this.ds.query(`SELECT d.id::text AS id, d.code, d.status, d.project_id, d.subcontractor_id::text AS sub, p.name FROM ${collection.replace('-', '_')} d JOIN subcontractors p ON p.id = d.subcontractor_id WHERE d.id::text = ANY($1)`, [ids]);
      for (const r of rows) put(r.id, { status: r.status, projects: [r.project_id], name: `${r.code} — ${r.name}`, folders: [`subcontractor:${r.sub}`], sub: r.project_id });
    } else if (collection === 'subcontractor-payments') {
      // الدفعة من غير مشروع بنطاق المقاول نفسه (مشروعات عقوده)
      const rows = await this.ds.query(`SELECT d.id::text AS id, d.code, d.status, d.project_id, d.subcontractor_id::text AS sub, p.name, ARRAY(SELECT DISTINCT c.project_id FROM subcontractor_contracts c WHERE c.subcontractor_id = p.id) AS party
        FROM subcontractor_payments d JOIN subcontractors p ON p.id = d.subcontractor_id WHERE d.id::text = ANY($1)`, [ids]);
      for (const r of rows) put(r.id, { status: r.status, scope: r.project_id ? [r.project_id] : r.party, projects: r.project_id ? [r.project_id] : [], name: `${r.code} — ${r.name}`, folders: [`subcontractor:${r.sub}`], sub: 'payments' });
    } else if (clientDoc) {
      const equipment = clientDoc.table === 'fixed_assets' || clientDoc.table === 'general_expenses' ? 'equipment_id::text' : 'NULL::text';
      const customer = CUSTOMER_DOCS[collection] ? 'customer_id::text' : 'NULL::text';
      const rows = await this.ds.query(`SELECT id::text AS id, project_id::text AS project_id, status, code, ${equipment} AS equipment_id, ${customer} AS customer_id FROM ${clientDoc.table} WHERE id::text = ANY($1)`, [ids]);
      for (const r of rows) put(r.id, { status: r.status, projects: r.project_id ? [r.project_id] : [], name: s(r.code), folders: [...(r.equipment_id ? [`equipment:${r.equipment_id}`] : []), ...(r.customer_id ? [`customer:${r.customer_id}`] : [])] });
    } else if (collection === 'dailyTasks' || collection === 'followUps') {
      for (const r of await this.ds.query(`SELECT id, data FROM records WHERE collection = $1 AND id = ANY($2) AND deleted_at IS NULL`, [collection, ids])) put(r.id, { data: r.data ?? {}, name: s(r.data?.title ?? r.data?.task ?? r.data?.text) });
    } else {
      const records = await this.legacy(collection, ids);
      // الفاتورة والدفعة باسم موردها: في العرض والبحث
      const supplierIds = [...new Set([...records.values()].map((d) => s(d.supplierId)).filter(Boolean))];
      const suppliers = supplierIds.length ? await this.legacy('ledger.suppliers', supplierIds) : new Map<string, J>();
      const byName = await this.projectsByName(collection, records);
      for (const [id, data] of records) {
        const scope = projectIdsOf(collection, { ...data, id });
        put(id, { data, scope, projects: [...new Set([...scope, ...(byName.get(id) ?? [])])], folders: legacyFolders(collection, id, data), name: [s(data.name) || s(data.title) || s(data.invoiceNo) || s(data.typeLabel) || s(data.code), s(suppliers.get(s(data.supplierId))?.name)].filter(Boolean).join(' — ') });
      }
    }
    // كل سجل مربوط بمشروع مستنداته بتظهر في مجلد المشروع (بنفس صلاحية السجل)
    for (const r of out.values()) r.folders = [...new Set([...r.folders, ...r.projects.filter(Boolean).map((p) => `project:${p}`)])];
    return out;
  }
  /**
   * السجل اللي شاشته بتحفظ اسم المشروع من غير معرّفه (فاتورة المورد وبند التكلفة): مشروعه بنفس قاعدة ربط المشروعات، والاسم المكرر أو اللي
   * مش مسجّل مابيتربطش. ده للمجلد بس، ونطاق الصلاحية بيفضل من المعرّفات المتخزنة.
   */
  private async projectsByName(collection: string, records: Map<string, J>): Promise<Map<string, string[]>> {
    const fields = LINK_SOURCES.filter(([c]) => c === collection);
    const open = [...records].filter(([, d]) => fields.some(([, name, id]) => s(d[name]) && !s(d[id]))).map(([id, d]) => ({ id, copy: { ...d } }));
    if (!open.length) return new Map();
    linkAll((await sharedRows(this.ds, 'projects')).map((p) => ({ ...p.data, id: p.id })), { [collection]: open.map((x) => x.copy) });
    return new Map(open.map(({ id, copy }) => [id, fields.map(([, , f]) => s(copy[f])).filter(Boolean)]));
  }
  private async legacy(collection: string, ids: string[]): Promise<Map<string, J>> {
    const rows: { id: string; data: J }[] = await this.ds.query(`SELECT id, data FROM legacy_records WHERE collection = $1 AND id = ANY($2) AND deleted_at IS NULL`, [collection, [...new Set(ids)]]);
    return new Map(rows.map((r) => [r.id, r.data ?? {}]));
  }

  /** فحص سجل واحد: بيرمي 403/404/400 زي ما هو */
  async assert(user: AuthUser, collection: string, id: string, mode: OwnerMode): Promise<OwnerRow> {
    // الصلاحية العامة على المجموعة قبل ما نقرا أي سجل (403 قبل 404)
    const row = knownOwner(collection) ? (await this.load(user, collection, [id])).get(id) : undefined;
    this.check(user, collection, row, mode);
    return row!;
  }
  /** نفس الفحص من غير رمي خطأ */
  allows(user: AuthUser, collection: string, row: OwnerRow | undefined, mode: OwnerMode): boolean {
    try {
      this.check(user, collection, row, mode);
      return true;
    } catch (e) {
      if (e instanceof HttpException) return false;
      throw e;
    }
  }
  /** سجل ملغي أو شخص ساب الشغل: مستنداته محفوظة، بس تجديدها مش مطلوب */
  retired(r: OwnerRow): boolean { return ['ملغي', 'ملغاة', 'cancelled'].includes(r.status ?? '') || isResignedStatus(s(r.data.status)); }

  private check(user: AuthUser, collection: string, r: OwnerRow | undefined, mode: OwnerMode): void {
    const can = (page: string, action: PageAction) => hasPagePermission(user.permissions, page, action);
    const scoped = (ids: string[]) => user.role === 'admin' || !user.projectScope || ids.some((p) => user.projectScope!.includes(p));
    if (mode === 'delete' && !user.permissions.deleteData && collection !== 'stock.adjustments') {
      // القراءة الأول عشان مانكشفش وجود سجل مش مسموح بيه
      this.check(user, collection, r, 'read');
      throw deny(NO_DELETE);
    }
    /** صفحة واحدة للمجموعة: عرض ثم وجود ثم نطاق ثم تعديل/سلة */
    const page = (p: string) => {
      if (!can(p, 'view')) throw deny();
      if (!r || !scoped(r.scope)) throw missing();
      if (mode !== 'read' && (!can(p, 'edit') || !user.permissions.editData)) throw deny(NO_EDIT);
      if (mode === 'delete' && !can(p, 'delete')) throw deny(NO_DELETE);
    };

    // إثبات المهام: أطراف المهمة (المكلَّف ولو «عرض فقط»، واللي كلّف) والمدير. الإثبات مابيتنقلش للسلة
    if (collection === 'dailyTasks' || collection === 'followUps') {
      const d = r?.data ?? {}, names = [user.name, user.username] as unknown[];
      const party = ([d.byUserId, d.whoUserId, d.ownerUserId, d.assignedBy] as unknown[]).includes(user.id) || names.includes(d.who) || names.includes(d.by);
      if (!(user.role === 'admin' || user.permissions.manageUsers || party)) throw deny();
      if (!r) throw missing('المهمة مش موجودة');
      return;
    }
    /** مستندات الشركة الرسمية والتراخيص (CO) */
    if (collection === 'company.docs') {
      if (!can('company.docs', 'view')) throw deny();
      if (!r) throw missing('المجلد غير موجود');
      if (mode !== 'read' && (!can('company.docs', 'edit') || !user.permissions.editData)) throw deny(NO_EDIT);
      if (mode === 'delete' && !can('company.docs', 'delete')) throw deny(NO_DELETE);
      return;
    }
    if (collection === 'safety.docs') return page('safety.items');
    if ((SUB_OWNERS as readonly string[]).includes(collection)) {
      page('subcontractors.home');
      if (mode !== 'read' && ['ملغي', 'ملغاة'].includes(r!.status ?? '')) throw bad('CANCELLED', 'المستند ملغي — مفيش إضافة مرفقات');
      return;
    }

    /** مرفقات القيد اليومي: القراءة لصاحب القيود أو تقارير المحاسبة، والإضافة لصاحب تعديل القيود على أي قيد مش ملغي (المرفق مابيغيّرش القيد المرحّل) */
    if (collection === 'gl-journals') {
      if (!(mode !== 'read' ? can('gl.journals', 'edit') : can('gl.journals', 'view') || can('gl.reports', 'view'))) throw deny();
      if (!r) throw missing('القيد غير موجود');
      if (mode !== 'read' && r.status === 'cancelled') throw bad('CANCELLED', 'القيد ملغي — مفيش إضافة مرفقات');
      if (mode === 'delete' && !can('gl.journals', 'delete')) throw deny(NO_DELETE);
      return;
    }
    /** مرفقات خطوة في مسار المشروع (المعرف projectId:stepKey): القراءة بصلاحية المشروعات في النطاق، والرفع بصلاحية تعديلها */
    if (collection === 'project-steps') {
      if (!can('projects', mode === 'read' ? 'view' : 'edit')) throw deny();
      if (!r || !scoped(r.scope)) throw missing();
      if (mode === 'delete' && !can('projects', 'delete')) throw deny(NO_DELETE);
      return;
    }
    /**
     * مرفقات التسوية المخزنية (B-51 §2.2 و§4: محضر الجرد/التلف والمستندات المؤيدة بتتحفظ).
     * القراءة: صاحب صفحة المخازن أو المدير أو المنشئ أو أي حد في مسار اعتمادها. الرفع والسلة: المنشئ وهي مسودة/مرتجعة بس.
     */
    if (collection === 'stock.adjustments') {
      if (!r) throw missing();
      const mine = r.data.createdBy === user.id;
      if (mode !== 'read') {
        if (!mine || !['draft', 'returned'].includes(r.status ?? '')) throw deny('المرفقات بيضيفها منشئ التسوية قبل الإرسال');
        return;
      }
      if (user.permissions.manageUsers || can('warehouses.home', 'view') || can('warehouses.reports', 'view') || mine || r.data.involved) return;
      throw missing();
    }
    /**
     * مرفقات بنود السلامة والجودة (9.1، DEC-0146): دليل الإغلاق والصور. القراءة بصلاحية عرض صفحة safety.items في نطاق المشروع،
     * والرفع بصلاحية التعديل وطول ما البند مش مقفول.
     */
    if (collection === 'safety.items') {
      if (!r || !can('safety.items', 'view') || !scoped(r.scope)) throw missing();
      if (mode !== 'read' && (!can('safety.items', 'edit') || !user.permissions.editData)) throw deny(NO_EDIT);
      if (mode !== 'read' && r.status === 'closed') throw bad('CLOSED', 'البند مقفول — افتحه الأول');
      if (mode === 'delete' && !can('safety.items', 'delete')) throw deny(NO_DELETE);
      return;
    }
    /**
     * مرفقات مستندات العملاء الجديدة (13م.6ح، DEC-0156 م-4): عقد/مستخلص/تحصيل/ضمان/مقايسة/حصر. الإضافة لا تعدّل المستند نفسه (المعتمد يفضل ثابت)،
     * فبتتقبل على أي مستند مش ملغي بصلاحية «تعديل» صفحته؛ والقراءة بصلاحية عرض صفحته أو صفحة الأرشيف، وفي نطاق المشروع. ما عدا كده 404.
     */
    const clientDoc = CLIENT_DOC_OWNERS[collection];
    if (clientDoc) {
      const all = user.permissions.manageUsers;
      if (!r || !scoped(r.scope) || !(all || can(clientDoc.page, 'view') || (!clientDoc.noArchive && can('clients.archive', 'view')))) throw missing();
      if (mode !== 'read' && !all && !can(clientDoc.page, 'edit')) throw deny(NO_EDIT);
      if (mode !== 'read' && r.status === 'ملغي') throw bad('CANCELLED', 'المستند ملغي — مفيش إضافة مرفقات');
      if (mode === 'delete' && !all && !can(clientDoc.page, 'delete')) throw deny(NO_DELETE);
      return;
    }

    // باقي المجموعات (records): السجل لازم يكون موجود ومش محذوف وفي نطاق المستخدم
    if (COLLECTIONS_MAP[collection] !== 'collection') throw bad('BAD_OWNER', 'مجموعة غير صالحة للمرفقات');
    if (!canRead(user, collection)) throw deny();
    if (mode === 'read' && PERSONNEL_OWNERS.has(collection) && !canWrite(user, collection, 'edit') && !can('archive', 'view')) throw deny('مستندات العاملين لأصحاب صلاحية التعديل أو أرشيف الموارد البشرية');
    if (mode !== 'read' && !canWrite(user, collection, 'edit')) throw deny(NO_EDIT);
    if (mode === 'delete' && !canWrite(user, collection, 'delete')) throw deny(NO_DELETE);
    if (!r) throw missing();
    if (!inProjectScope(user, collection, { ...r.data, id: r.id })) throw deny('السجل خارج نطاق مشروعاتك', 'OUT_OF_PROJECT_SCOPE');
  }
}

/** المجلدات اللي سجل قديم مستنداته بتظهر فيها: المورد والمخزن والصنف والمعدة والعميل والأفراد ومقاول الباطن، والمجلد اليدوي نفسه */
function legacyFolders(collection: string, id: string, d: J): string[] {
  const own: Record<string, string> = { 'ledger.suppliers': 'supplier', 'warehouses.locations': 'warehouse', equipment: 'equipment', drivers: 'driver', 'warehouses.items': 'item', 'clients.customers': 'customer', employees: 'employee', supervisors: 'supervisor', workers: 'worker' };
  const out = own[collection] ? [`${own[collection]}:${id}`] : [];
  const add = (kind: string, v: unknown) => { if (s(v)) out.push(`${kind}:${s(v)}`); };
  add('supplier', d.supplierId); add('subcontractor', d.subcontractorId);
  // السائق المسجّل على المعدة مايشيلش ورق المعدة في مجلده
  if (collection !== 'equipment') { add('equipment', d.equipmentId); add('driver', d.driverId); }
  if (collection.startsWith('warehouses.')) { add('warehouse', d.locationId); add('warehouse', d.toLocationId); }
  if (collection === 'warehouses.archiveFolders' || collection === 'accounts.archiveFolders') {
    const [kind, ref] = s(d.autoKey).split(':');
    if (kind) add(kind === 'loc' ? 'warehouse' : 'item', ref);
    else { const manual = hubKind(collection.split('.')[0], s(d.board)); if (manual) out.push(`${manual}:${id}`); }
  }
  // ورق الشخص وسجلاته (الإجازات والمرتبات والجزاءات…)
  const person = s(d.personKind) || s(d.kind);
  if (documentPrefix(collection) === 'HR' && PERSON_KINDS.includes(person)) add(person, d.personId);
  return [...new Set(out)];
}
