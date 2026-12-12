import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { TransactionRunner } from '../common/transaction';
import { NumberingService } from '../numbering/numbering.service';
import { calcItem, codeOf, ItemIn, SURVEY_STATUSES, totalOf, year } from './client-quantities-rules';
import { dateOnly } from '../common/date-only';
import { CancelDto, CreateBoqDto, CreateSurveyDto, SurveyStatusDto, UpdateBoqDto, UpdateSurveyDto } from './client-quantities.dto';
import { ClientQuantitiesRepository, HeadRow, ItemRow, Kind, Tx } from './client-quantities.repository';
import { PartyActiveService } from '../party-status/party-active.service';

const CFG = {
  boq: { page: 'clients.boqs', prefix: 'BQ' as const, scope: 'client-boq', doc: 'client-boq', audit: 'client-boq', label: 'المقايسة' },
  survey: { page: 'clients.workSurveys', prefix: 'WS' as const, scope: 'client-survey', doc: 'client-survey', audit: 'client-survey', label: 'الحصر' },
};
const err = (s: number, code: string, message: string) => ({ statusCode: s, code, message });

/**
 * المقايسات وأعمال الحصر (13م.6ب): بنود (كمية × سعر) بالحساب في الخادم بـ Money، والإجمالي = مجموع البنود (العناوين الفرعية صفر).
 * الصلاحية على صفحة clients.boqs / clients.workSurveys. الإلغاء بسبب بدل الحذف (مفيش مسح)، وrev إلزامي للتعديل.
 */
@Injectable()
export class ClientQuantitiesService {
  constructor(private readonly repo: ClientQuantitiesRepository, private readonly tx: TransactionRunner, private readonly numbering: NumberingService, private readonly audit: AuditService, private readonly partyActive: PartyActiveService) {}

  private assert(k: Kind, u: AuthUser, action: 'view' | 'add' | 'edit') {
    if (!u.permissions.manageUsers && !hasPagePermission(u.permissions, CFG[k].page, action)) throw new ForbiddenException(err(403, 'FORBIDDEN', `مالكش صلاحية على ${CFG[k].label}`));
  }
  private inScope(u: AuthUser, projectId: string | null) { return u.role === 'admin' || !u.projectScope || (!!projectId && u.projectScope.includes(projectId)); }
  private async must(k: Kind, u: AuthUser, id: string, em?: Tx, lock = false): Promise<HeadRow> {
    const h = await this.repo.get(k, id, em, lock);
    if (!h || !this.inScope(u, h.project_id)) throw new NotFoundException(err(404, 'NOT_FOUND', `${CFG[k].label} غير موجودة`));
    return h;
  }
  private head(k: Kind, h: HeadRow) {
    const base = { id: h.id, code: h.code, customerId: h.customer_id, projectId: h.project_id, notes: h.notes, status: h.status, total: h.total, cancelReason: h.cancel_reason, rev: h.rev, createdAt: h.created_at, updatedAt: h.updated_at };
    return k === 'boq' ? { ...base, title: h.title, surveyIds: h.survey_ids ?? [], contractId: h.contract_id ?? null, contractLink: h.contract_link ?? null }
      : { ...base, workType: h.work_type, location: h.location, officer: h.officer, supervisor: h.supervisor, execDate: dateOnly(h.exec_date ?? null) };
  }
  private item(k: Kind, i: ItemRow) {
    const b = { lineNo: i.line_no, code: i.code, name: i.name, unit: i.unit, qty: i.qty, price: i.price, total: i.total };
    return k === 'boq' ? b : { ...b, method: i.method, length: i.length, width: i.width, height: i.height, count: i.count_n, notes: i.notes, isHeader: i.is_header };
  }
  private calc(k: Kind, items: ItemIn[] | undefined) {
    const out = (items ?? []).filter((i) => (i.name && i.name.trim()) || (i.code && i.code.trim()) || (i.qty && i.qty !== '0') || i.isHeader).map((i) => calcItem(i, k === 'survey'));
    return { items: out, total: totalOf(out) };
  }
  private async checkProject(k: Kind, u: AuthUser, projectId?: string) {
    if (projectId) {
      if (!(await this.repo.exists('projects', projectId))) throw new BadRequestException(err(400, 'UNKNOWN_PROJECT', 'المشروع غير موجود'));
      if (!this.inScope(u, projectId)) throw new ForbiddenException(err(403, 'FORBIDDEN', 'المشروع خارج نطاقك'));
    } else if (u.projectScope && u.role !== 'admin') throw new ForbiddenException(err(403, 'FORBIDDEN', 'لازم تحدد مشروع من نطاقك'));
  }

  async options(k: Kind, u: AuthUser) {
    this.assert(k, u, 'view');
    const projects = (await this.repo.names('projects')).filter((p) => this.inScope(u, p.id));
    const can = (a: 'add' | 'edit') => u.permissions.manageUsers || hasPagePermission(u.permissions, CFG[k].page, a);
    return { customers: await this.repo.names('clients.customers'), projects, can: { add: can('add'), edit: can('edit') } };
  }
  async list(k: Kind, u: AuthUser, f: { customerId?: string; status?: string }) {
    this.assert(k, u, 'view');
    return (await this.repo.list(k, f)).filter((h) => this.inScope(u, h.project_id)).map((h) => this.head(k, h));
  }
  async get(k: Kind, u: AuthUser, id: string) {
    this.assert(k, u, 'view');
    const h = await this.must(k, u, id);
    const code = k === 'boq' && h.contract_id ? (await this.repo.contractCodes([h.contract_id])).get(h.contract_id) ?? null : null;
    return { ...this.head(k, h), ...(k === 'boq' ? { contractCode: code } : {}), items: (await this.repo.items(k, id)).map((i) => this.item(k, i)) };
  }
  /** أكواد الحصر المتاحة للربط بمقايسة لعميل معين */
  async surveyCodes(u: AuthUser, customerId: string) { this.assert('boq', u, 'view'); return this.repo.surveyCodes(customerId); }

  /** ربط المقايسة بعقد (backlog #8): يدوي = لازم عقد غير ملغي لنفس العميل (ونفس المشروع لو الاتنين متحددين)؛ تلقائي = عقد ساري وحيد لنفس العميل والمشروع، غير كده من غير ربط */
  private async resolveContract(customerId: string, projectId: string | null, manualId: string | undefined, em?: Tx): Promise<{ id: string | null; link: 'auto' | 'manual' | null }> {
    if (manualId) {
      const [c] = await this.repo.contract(manualId, em);
      if (!c) throw new BadRequestException(err(400, 'UNKNOWN_CONTRACT', 'العقد غير موجود'));
      if (c.customer_id !== customerId) throw new BadRequestException(err(400, 'CONTRACT_CUSTOMER_MISMATCH', 'العقد بتاع عميل تاني'));
      if (projectId && c.project_id && c.project_id !== projectId) throw new BadRequestException(err(400, 'CONTRACT_PROJECT_MISMATCH', 'العقد بتاع مشروع تاني'));
      if (c.status === 'ملغي') throw new BadRequestException(err(400, 'CONTRACT_CANCELLED', 'العقد ملغي'));
      return { id: c.id, link: 'manual' };
    }
    const found = await this.repo.activeContracts(customerId, projectId, em);
    return found.length === 1 ? { id: found[0].id, link: 'auto' } : { id: null, link: null };
  }

  async create(k: Kind, u: AuthUser, dto: CreateBoqDto | CreateSurveyDto, req: Request) {
    this.assert(k, u, 'add');
    if (!(await this.repo.exists('clients.customers', dto.customerId))) throw new BadRequestException(err(400, 'UNKNOWN_CUSTOMER', 'العميل غير موجود'));
    await this.partyActive.assertActive('customer', dto.customerId);
    await this.checkProject(k, u, dto.projectId);
    const { items, total } = this.calc(k, dto.items);
    const surveyIds = k === 'boq' ? await this.validSurveys(dto.customerId, (dto as CreateBoqDto).surveyIds) : [];
    const link = k === 'boq' ? await this.resolveContract(dto.customerId, dto.projectId ?? null, (dto as CreateBoqDto).contractId) : null;
    const id = await this.tx.run(async (em) => {
      const id = await this.repo.newId(em);
      const y = year();
      const n = await this.numbering.issue(em, `${CFG[k].scope}:${y}`, CFG[k].doc, id, u.id);
      const base = { code: codeOf(CFG[k].prefix, y, n), customer_id: dto.customerId, project_id: dto.projectId ?? null, notes: dto.notes ?? null, total, created_by: u.id };
      if (k === 'boq') await this.repo.insert(em, k, id, { ...base, title: (dto as CreateBoqDto).title.trim(), survey_ids: surveyIds, contract_id: link?.id ?? null, contract_link: link?.link ?? null });
      else { const s = dto as CreateSurveyDto; await this.repo.insert(em, k, id, { ...base, work_type: s.workType ?? null, location: s.location ?? null, officer: s.officer ?? null, supervisor: s.supervisor ?? null, exec_date: s.execDate ?? null }); }
      await this.repo.replaceItems(em, k, id, items);
      return id;
    });
    await this.audit.record({ action: `${CFG[k].audit}.create`, userId: u.id, username: u.username, entity: CFG[k].doc, entityId: id, details: { customerId: dto.customerId, total, items: items.length, ...(link ? { contractId: link.id, contractLink: link.link } : {}) }, req });
    return this.get(k, u, id);
  }
  private async validSurveys(customerId: string, ids?: string[]) {
    if (!ids?.length) return [];
    const ok = new Set(await this.repo.surveyCodes(customerId));
    const bad = ids.filter((x) => !ok.has(x));
    if (bad.length) throw new BadRequestException(err(400, 'UNKNOWN_SURVEY', `أعمال حصر غير موجودة للعميل: ${bad.join('، ')}`));
    return [...new Set(ids)];
  }

  async update(k: Kind, u: AuthUser, id: string, dto: UpdateBoqDto | UpdateSurveyDto, req: Request) {
    this.assert(k, u, 'edit');
    const before = await this.must(k, u, id);
    if (before.status === 'ملغي') throw new ConflictException(err(409, 'CANCELLED', `${CFG[k].label} ملغاة`));
    await this.checkProject(k, u, dto.projectId);
    const surveyIds = k === 'boq' && (dto as UpdateBoqDto).surveyIds ? await this.validSurveys(before.customer_id, (dto as UpdateBoqDto).surveyIds) : undefined;
    const calc = dto.items ? this.calc(k, dto.items) : null;
    const beforeItems = (await this.repo.items(k, id)).map((i) => this.item(k, i));
    await this.tx.run(async (em) => {
      const cur = await this.must(k, u, id, em, true);
      if (dto.rev !== cur.rev) throw new ConflictException(err(409, 'CONFLICT', `${CFG[k].label} اتعدّلت من حد تاني — حدّث الصفحة`));
      const set: Record<string, unknown> = {};
      if (dto.projectId !== undefined) set.project_id = dto.projectId;
      if (dto.notes !== undefined) set.notes = dto.notes;
      if (k === 'boq') {
        const b = dto as UpdateBoqDto; if (b.title !== undefined) set.title = b.title.trim(); if (surveyIds) set.survey_ids = surveyIds;
        const proj = dto.projectId !== undefined ? dto.projectId : cur.project_id;
        if (b.contractId !== undefined) {
          if (b.contractId === '') { set.contract_id = null; set.contract_link = null; }
          else { if (!/^[0-9a-f-]{36}$/i.test(b.contractId)) throw new BadRequestException(err(400, 'UNKNOWN_CONTRACT', 'العقد غير موجود')); const r = await this.resolveContract(cur.customer_id, proj ?? null, b.contractId, em); set.contract_id = r.id; set.contract_link = r.link; }
        } else if (dto.projectId !== undefined && cur.contract_link !== 'manual') { const r = await this.resolveContract(cur.customer_id, proj ?? null, undefined, em); set.contract_id = r.id; set.contract_link = r.link; }
      }
      else { const s = dto as UpdateSurveyDto; for (const [f, c] of [['workType', 'work_type'], ['location', 'location'], ['officer', 'officer'], ['supervisor', 'supervisor'], ['execDate', 'exec_date']] as const) if (s[f] !== undefined) set[c] = s[f]; }
      if (calc) { set.total = calc.total; await this.repo.replaceItems(em, k, id, calc.items); }
      if (Object.keys(set).length) await this.repo.update(em, k, id, set);
    });
    await this.audit.record({ action: `${CFG[k].audit}.update`, userId: u.id, username: u.username, entity: CFG[k].doc, entityId: id, details: { before: { ...this.head(k, before), items: beforeItems }, changes: { ...dto } }, req });
    return this.get(k, u, id);
  }

  /** ربط تلقائي صريح للمقايسات اللي لسه من غير عقد (بعد ما اتعملت قبل الميزة دي): بيربط بس الحالات الواضحة (عقد ساري وحيد)، ومبيلمسش أي مقايسة مربوطة أو ملغاة */
  async autoLinkUnlinked(u: AuthUser, req: Request) {
    this.assert('boq', u, 'edit');
    let linked = 0; let skipped = 0;
    await this.tx.run(async (em) => {
      for (const b of await this.repo.unlinkedBoqs(em)) {
        if (!this.inScope(u, b.project_id)) { skipped += 1; continue; }
        const r = await this.resolveContract(b.customer_id, b.project_id, undefined, em);
        if (!r.id) { skipped += 1; continue; }
        await this.repo.update(em, 'boq', b.id, { contract_id: r.id, contract_link: 'auto' });
        linked += 1;
      }
    });
    await this.audit.record({ action: 'client-boq.auto-link', userId: u.id, username: u.username, entity: 'client-boq', entityId: 'bulk', details: { linked, skipped }, req });
    return { linked, skipped };
  }

  async cancel(k: Kind, u: AuthUser, id: string, dto: CancelDto, req: Request) {
    this.assert(k, u, 'edit');
    if (!dto.reason?.trim()) throw new BadRequestException(err(400, 'REASON_REQUIRED', 'سبب الإلغاء إلزامي'));
    const before = await this.must(k, u, id);
    if (before.status === 'ملغي') throw new ConflictException(err(409, 'CANCELLED', 'ملغاة بالفعل'));
    await this.tx.run(async (em) => {
      const cur = await this.must(k, u, id, em, true);
      if (dto.rev !== cur.rev) throw new ConflictException(err(409, 'CONFLICT', 'اتعدّلت من حد تاني — حدّث الصفحة'));
      await this.repo.update(em, k, id, { status: 'ملغي', cancel_reason: dto.reason!.trim() });
      await this.numbering.cancel(em, CFG[k].doc, id, u.id, dto.reason!);
    });
    await this.audit.record({ action: `${CFG[k].audit}.cancel`, userId: u.id, username: u.username, entity: CFG[k].doc, entityId: id, details: { from: before.status, reason: dto.reason }, req });
    return this.get(k, u, id);
  }

  async setSurveyStatus(u: AuthUser, id: string, dto: SurveyStatusDto, req: Request) {
    if (dto.status === 'ملغي') return this.cancel('survey', u, id, { rev: dto.rev, reason: dto.reason }, req);
    this.assert('survey', u, 'edit');
    if (!(SURVEY_STATUSES as readonly string[]).includes(dto.status)) throw new BadRequestException(err(400, 'BAD_STATUS', 'حالة غير معروفة'));
    const before = await this.must('survey', u, id);
    if (before.status === 'ملغي') throw new ConflictException(err(409, 'CANCELLED', 'الحصر ملغي'));
    await this.tx.run(async (em) => {
      const cur = await this.must('survey', u, id, em, true);
      if (dto.rev !== cur.rev) throw new ConflictException(err(409, 'CONFLICT', 'الحصر اتعدّل من حد تاني — حدّث الصفحة'));
      await this.repo.update(em, 'survey', id, { status: dto.status });
    });
    await this.audit.record({ action: 'client-survey.status', userId: u.id, username: u.username, entity: 'client-survey', entityId: id, details: { from: before.status, to: dto.status }, req });
    return this.get('survey', u, id);
  }
}
