import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { smartMatch } from '../common/smart-search';
import { TransactionRunner } from '../common/transaction';
import { NotificationsService } from '../notifications/notifications.service';
import { NumberingService } from '../numbering/numbering.service';
import { cairoTodayIso } from '../parties/parties.service';
import { CAR_SOURCE_KINDS, CAR_TYPES, CHECK_RESULTS, DEFAULT_CHECKLIST, EFFECTIVENESS, HANDOVER_RESULTS, HANDOVER_STEPS, HANDOVER_TYPES, handoverWarning, IR_RESULTS, NCR_DISPOSITIONS, REMARK_SEVERITIES, ENABLED_KINDS, INCIDENT_TYPES, isOverdue, J, KINDS, kindTransitionError, labelOf, normalizeDetails, numberOf, PRIORITIES, Status, STATUSES, transitionError } from './field-item-rules';
import { FieldItemsQuery, FieldItemsReportQuery, HandoverCheckQuery, SaveFieldItemDto, TransitionDto, UpdateFieldItemDto, VerifyDto } from './field-items.dto';
import { FieldItemsRepository } from './field-items.repository';

const PAGE = 'safety.items';
const EDITABLE = ['project_id', 'project', 'date', 'title', 'description', 'owner_id', 'due_date', 'priority', 'details'] as const;

/**
 * بنود السلامة والجودة — الأساس المشترك (9.1، DEC-0146). جديد (مفيش أصل قديم ومفيش نقل).
 *  - كل الأنواع بنفس الشكل: رقم بالبادئة والسنة (NO_GAPS)، ومشروع، ومسؤول، وموعد، وأولوية، وحالة، وتفاصيل النوع، ومصدر.
 *  - الحالات بالانتقالات المسموحة بس، والرجوع بملاحظة، و**الإغلاق بدليل (مرفق) وملاحظة ومن شخص غير اللي فتح** (د-3) — والقاعدة بتمنعه كمان.
 *  - كل تغيير في field_item_history (إلحاق بس) وحدث في integration_events، وإشعار للمسؤول.
 *  - الصلاحيات: صفحة safety.items، ونطاق المشاريع (مدير المشروع ودور «سلامة وجودة»).
 */
@Injectable()
export class FieldItemsService {
  constructor(private readonly repo: FieldItemsRepository, private readonly tx: TransactionRunner, private readonly numbering: NumberingService, private readonly notifications: NotificationsService) {}

  private assert(u: AuthUser, action: 'view' | 'add' | 'edit' | 'delete') {
    if (!hasPagePermission(u.permissions, PAGE, action)) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية' });
  }
  private inScope(u: AuthUser, projectId: string | null) { return u.role === 'admin' || !u.projectScope || (!!projectId && u.projectScope.includes(projectId)); }
  private async scoped(u: AuthUser, id: string, em?: Parameters<FieldItemsRepository['one']>[1], lock = false) {
    const r = await this.repo.one(id, em, lock);
    if (!r || !this.inScope(u, r.project_id)) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'البند غير موجود' });
    return r;
  }
  private view(r: J, today: string, names: Map<string, string>, evidence: Map<string, number>, numbers?: Map<string, string>) {
    return {
      id: r.id, kind: r.kind, kindLabel: labelOf(KINDS, r.kind), number: r.number, projectId: r.project_id, project: r.project, date: r.date, title: r.title, description: r.description,
      ownerId: r.owner_id, owner: r.owner_id ? names.get(r.owner_id) || '' : '', dueDate: r.due_date, priority: r.priority, priorityLabel: labelOf(PRIORITIES, r.priority),
      status: r.status, statusLabel: labelOf(STATUSES, r.status), overdue: isOverdue(r as { status: string; due_date: string | null }, today), details: r.details, sourceKind: r.source_kind, sourceId: r.source_id, sourceKindLabel: r.source_kind ? labelOf(KINDS, r.source_kind) : '', sourceNumber: r.source_id ? numbers?.get(r.source_id) || '' : '',
      openedBy: names.get(r.opened_by) || '', openedById: r.opened_by, closedBy: r.closed_by ? names.get(r.closed_by) || '' : '', closedAt: r.closed_at, closureNote: r.closure_note,
      evidence: evidence.get(r.id) || 0, rev: r.row_version,
    };
  }
  private async names() { return new Map((await this.repo.users()).map((x) => [x.id, x.name || x.username])); }

  async list(u: AuthUser, q: FieldItemsQuery) {
    this.assert(u, 'view');
    const today = cairoTodayIso();
    const [rows, names, evidence] = await Promise.all([this.repo.list(), this.names(), this.repo.evidenceCounts()]);
    const mine = rows.filter((r) => this.inScope(u, r.project_id));
    const numbers = new Map(rows.map((r) => [r.id, r.number]));
    let list = mine;
    if (q.kind) list = list.filter((r) => r.kind === q.kind);
    if (q.projectId) list = list.filter((r) => r.project_id === q.projectId);
    if (q.status) list = list.filter((r) => r.status === q.status);
    if (q.openOnly === '1') list = list.filter((r) => r.status !== 'closed');
    if (q.priority) list = list.filter((r) => r.priority === q.priority);
    if (q.ownerId) list = list.filter((r) => r.owner_id === q.ownerId);
    if (q.overdue === '1') list = list.filter((r) => isOverdue(r as { status: string; due_date: string | null }, today));
    if (q.q && q.q.trim()) list = list.filter((r) => smartMatch([r.number, r.title, r.description, r.project, r.owner_id ? names.get(r.owner_id) : ''].join(' '), q.q!.trim()));
    // الكروت بتتبع فلتر النوع والمشروع (عشان تطابق تقرير المشروع — 9.6)
    const base = mine.filter((r) => (!q.kind || r.kind === q.kind) && (!q.projectId || r.project_id === q.projectId));
    return {
      cards: {
        open: base.filter((r) => r.status === 'open' || r.status === 'in_progress').length, pendingVerification: base.filter((r) => r.status === 'pending_verification').length,
        overdue: base.filter((r) => isOverdue(r as { status: string; due_date: string | null }, today)).length, closed: base.filter((r) => r.status === 'closed').length, total: base.length,
      },
      rows: list.map((r) => this.view(r, today, names, evidence, numbers)),
    };
  }
  async get(u: AuthUser, id: string) {
    this.assert(u, 'view');
    const r = await this.scoped(u, id);
    const [names, evidence, history] = await Promise.all([this.names(), this.repo.evidenceCounts(), this.repo.history(id)]);
    const children = (await this.repo.children(r.kind, id)).map((x) => ({ ...x, kindLabel: labelOf(KINDS, x.kind), statusLabel: labelOf(STATUSES, x.status) }));
    const src = r.source_id ? await this.repo.one(r.source_id) : null;
    const numbers = new Map(src ? [[src.id, src.number]] : []);
    const v = r.kind === 'car' && r.details?.verification?.by ? { ...r.details.verification, byName: names.get(r.details.verification.by) || '' } : null;
    return { ...this.view(r, cairoTodayIso(), names, evidence, numbers), ...(v ? { details: { ...r.details, verification: v } } : {}), history, next: this.nextStatuses(r.status as Status), children };
  }
  private nextStatuses(s: Status) { return (({ open: ['in_progress', 'pending_verification'], in_progress: ['pending_verification', 'open'], pending_verification: ['closed', 'in_progress'], closed: ['in_progress'] }) as Record<Status, Status[]>)[s].map((code) => ({ code, label: labelOf(STATUSES, code) })); }
  async formOptions(u: AuthUser) {
    this.assert(u, 'view');
    const [projects, users] = await Promise.all([this.repo.projects(), this.repo.users()]);
    return {
      today: cairoTodayIso(), kinds: KINDS.map((k) => ({ code: k.code, prefix: k.prefix, label: k.label, enabled: ENABLED_KINDS.includes(k.code) })), priorities: PRIORITIES, statuses: STATUSES,
      projects: projects.filter((p) => this.inScope(u, p.id)), users: users.map((x) => ({ id: x.id, name: x.name || x.username })),
      incidentTypes: INCIDENT_TYPES, checkResults: CHECK_RESULTS, defaultChecklist: DEFAULT_CHECKLIST, carTypes: CAR_TYPES, effectiveness: EFFECTIVENESS, irResults: IR_RESULTS, ncrDispositions: NCR_DISPOSITIONS, handoverTypes: HANDOVER_TYPES, handoverResults: HANDOVER_RESULTS, remarkSeverities: REMARK_SEVERITIES,
      carSources: (await this.repo.list()).filter((r) => (CAR_SOURCE_KINDS as readonly string[]).includes(r.kind) && r.status !== 'closed' && this.inScope(u, r.project_id))
        .map((r) => ({ id: r.id, kind: r.kind, kindLabel: labelOf(KINDS, r.kind), number: r.number, title: r.title, projectId: r.project_id, rootCause: r.details?.investigation?.rootCause || '' })),
      workers: (await this.repo.people('workers')).map((x) => ({ id: x.id, name: x.name, code: x.code })), equipment: (await this.repo.people('equipment')).map((x) => ({ id: x.id, name: x.name, code: x.code })),
    };
  }
  /** الحقول المشتركة بعد التحقق */
  private async fields(u: AuthUser, dto: SaveFieldItemDto) {
    const projects = await this.repo.projects();
    const p = projects.find((x) => x.id === dto.projectId);
    if (!p) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'اختار المشروع' });
    if (!this.inScope(u, p.id)) throw new ForbiddenException({ statusCode: 403, code: 'OUT_OF_PROJECT_SCOPE', message: 'المشروع خارج نطاق مشروعاتك' });
    if (!dto.title.trim()) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'اكتب العنوان' });
    if (dto.dueDate && dto.dueDate < dto.date) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'الموعد مايبقاش قبل التاريخ' });
    if (dto.ownerId && !(await this.repo.users()).some((x) => x.id === dto.ownerId)) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'المسؤول غير موجود' });
    if (dto.kind === 'car' && (!dto.ownerId || !dto.dueDate)) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'الإجراء التصحيحي لازم يبقى ليه مسؤول وموعد' });
    const [workers, equipment] = await Promise.all([this.repo.people('workers'), this.repo.people('equipment')]);
    const nd = normalizeDetails(dto.kind, (dto.details || {}) as J, { workerIds: new Set(workers.map((x) => x.id)), equipmentIds: new Set(equipment.map((x) => x.id)) });
    if (typeof nd === 'string') throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: nd });
    return { project_id: p.id, project: p.name, date: dto.date, title: dto.title.trim(), description: (dto.description || '').trim(), owner_id: dto.ownerId || null, due_date: dto.dueDate || null,
      priority: nd.priority || dto.priority || 'medium', details: nd.details };
  }
  async create(u: AuthUser, dto: SaveFieldItemDto) {
    this.assert(u, 'add');
    if (!ENABLED_KINDS.includes(dto.kind as (typeof ENABLED_KINDS)[number])) throw new BadRequestException({ statusCode: 400, code: 'KIND_NOT_ENABLED', message: 'النوع ده بيتفتح مع حزمته' });
    const f = await this.fields(u, dto);
    await this.checkSource(u, dto);
    const id = randomUUID();
    const number = await this.tx.run(async (em) => {
      const year = dto.date.slice(0, 4);
      const n = await this.numbering.issue(em, `safety.${dto.kind}.${year}`, `field-item.${dto.kind}`, id, u.id);
      const num = numberOf(dto.kind, year, n);
      await this.repo.insert(em, { id, kind: dto.kind, number: num, ...f, source_kind: dto.sourceKind || null, source_id: dto.sourceId || null, opened_by: u.id });
      await this.repo.addHistory(em, { item_id: id, by: u.id, action: 'created', to_status: 'open', changes: { number: num } });
      await this.spawnFollowUps(em, u, id, num, dto.kind, f);
      await this.repo.addEvent(em, 'created', id, { id, kind: dto.kind, number: num, projectId: f.project_id, priority: f.priority }, u.id);
      if (f.owner_id && f.owner_id !== u.id) await this.notifications.notify([{ userId: f.owner_id, kind: 'field-item', title: `${num}: ${f.title}`, body: 'بند جديد مسؤوليتك', entity: 'field-item', entityId: id }], em);
      return num;
    });
    void number;
    return this.get(u, id);
  }
  /** الإجراء التصحيحي لازم مصدر (ملاحظة، حادث، خطر، تفتيش، عدم مطابقة) مفتوح في نفس المشروع؛ والأنواع التانية مالهاش مصدر من النموذج */
  private async checkSource(u: AuthUser, dto: SaveFieldItemDto) {
    const bad = (message: string) => new BadRequestException({ statusCode: 400, code: 'VALIDATION', message });
    if (dto.kind !== 'car') { if (dto.sourceKind || dto.sourceId) throw bad('المصدر للإجراء التصحيحي بس'); return; }
    if (!dto.sourceKind || !dto.sourceId || !(CAR_SOURCE_KINDS as readonly string[]).includes(dto.sourceKind)) throw bad('اختار مصدر الإجراء (ملاحظة، أو حادث، أو خطر، أو تفتيش)');
    const src = await this.repo.one(dto.sourceId);
    if (!src || src.kind !== dto.sourceKind || !this.inScope(u, src.project_id)) throw bad('المصدر غير موجود');
    if (src.project_id !== dto.projectId) throw bad('الإجراء لازم يبقى في نفس مشروع المصدر');
    if (src.status === 'closed') throw bad('المصدر مقفول — افتحه الأول');
  }
  async update(u: AuthUser, id: string, dto: UpdateFieldItemDto) {
    this.assert(u, 'edit');
    const f = await this.fields(u, dto);
    await this.tx.run(async (em) => {
      const cur = await this.scoped(u, id, em, true);
      if (cur.row_version !== dto.rev) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'البند اتعدّل من مستخدم تاني — حدّث الصفحة' });
      if (cur.status === 'closed') throw new BadRequestException({ statusCode: 400, code: 'CLOSED', message: 'البند مقفول — افتحه الأول عشان تعدّله' });
      if (dto.kind !== cur.kind) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'نوع البند مايتغيّرش' });
      if (cur.kind === 'inspection' && Array.isArray((f.details as J).checklist)) {
        // الربط ببنود المتابعة بيفضل مع نفس البند (النموذج مابيبعتوش)
        const prev = new Map(((cur.details?.checklist || []) as J[]).map((x) => [x.item, x.linkedItemId]));
        (f.details as J).checklist = ((f.details as J).checklist as J[]).map((x) => ({ ...x, linkedItemId: x.linkedItemId || prev.get(x.item) || null }));
      }
      if (cur.kind === 'handover' && Array.isArray((f.details as J).remarks)) {
        const prev = new Map(((cur.details?.remarks || []) as J[]).map((x) => [x.text, x.linkedItemId]));
        (f.details as J).remarks = ((f.details as J).remarks as J[]).map((x) => ({ ...x, linkedItemId: x.linkedItemId || prev.get(x.text) || null }));
      }
      if (cur.kind === 'ir') (f.details as J).ncrId = cur.details?.ncrId || null; // الربط بعدم المطابقة بيفضل
      if (cur.kind === 'car') (f.details as J).verification = cur.details?.verification || (f.details as J).verification; // التحقق مابيتغيّرش من النموذج
      const set: J = {}; const changes: J = {};
      for (const k of EDITABLE) { const a = (f as J)[k], b = cur[k]; if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) { set[k] = a; changes[k] = { from: b ?? null, to: a ?? null }; } }
      if (!Object.keys(set).length) return;
      await this.repo.update(em, id, set);
      await this.repo.addHistory(em, { item_id: id, by: u.id, action: 'updated', changes });
      if (set.details) await this.spawnFollowUps(em, u, id, cur.number, cur.kind, { ...cur, ...set });
      await this.repo.addEvent(em, 'updated', id, { id, fields: Object.keys(set) }, u.id);
      if (set.owner_id && set.owner_id !== u.id) await this.notifications.notify([{ userId: set.owner_id, kind: 'field-item', title: `${cur.number}: ${f.title}`, body: 'بند اتحوّل لمسؤوليتك', entity: 'field-item', entityId: id }], em);
    });
    return this.get(u, id);
  }
  /** التفتيش: كل بند «مش مطابق» من غير متابعة بيفتح «ملاحظة ميدانية» مربوطة بالتفتيش (المصدر)، بنفس المشروع والمسؤول والموعد */
  private async spawnFollowUps(em: Parameters<FieldItemsRepository['insert']>[0], u: AuthUser, id: string, number: string, kind: string, f: J) {
    if (kind === 'ir') return this.spawnNcr(em, u, id, number, f);
    if (kind !== 'inspection' && kind !== 'handover') return;
    // التفتيش: كل «مش مطابق»؛ المحضر: كل ملاحظة — بتتفتح «ملاحظة ميدانية» مربوطة بالمصدر
    const field = kind === 'inspection' ? 'checklist' : 'remarks';
    const list = ((f.details?.[field] || []) as J[]).map((x) => ({ ...x }));
    let changed = false;
    for (const x of list) {
      if ((kind === 'inspection' ? x.result !== 'nok' : false) || x.linkedItemId) continue;
      const cid = randomUUID(), year = String(f.date).slice(0, 4);
      const n = await this.numbering.issue(em, `safety.obs.${year}`, 'field-item.obs', cid, u.id);
      const num = numberOf('obs', year, n);
      const isIns = kind === 'inspection';
      await this.repo.insert(em, { id: cid, kind: 'obs', number: num, project_id: f.project_id, project: f.project, date: f.date, title: isIns ? x.item : x.text,
        description: isIns ? x.note : `ملاحظة استلام ${f.details.handoverType === 'final' ? 'نهائي' : 'ابتدائي'} (${x.severity === 'major' ? 'مهمة' : 'بسيطة'})`, owner_id: f.owner_id, due_date: f.due_date,
        priority: isIns ? f.priority : x.severity === 'major' ? 'high' : 'medium', details: {}, source_kind: kind, source_id: id, opened_by: u.id });
      await this.repo.addHistory(em, { item_id: cid, by: u.id, action: 'created', to_status: 'open', note: `${isIns ? 'من التفتيش' : 'من محضر الاستلام'} ${number}`, changes: { number: num } });
      await this.repo.addEvent(em, 'created', cid, { id: cid, kind: 'obs', number: num, projectId: f.project_id, source: { kind, id } }, u.id);
      x.linkedItemId = cid; changed = true;
    }
    if (changed) await this.repo.update(em, id, { details: { ...f.details, [field]: list } });
  }
  /** طلب الفحص «مرفوض» بيفتح «عدم مطابقة» مربوطة بيه (مرة واحدة)، بنفس المشروع والمسؤول والموعد وملاحظات الفحص */
  private async spawnNcr(em: Parameters<FieldItemsRepository['insert']>[0], u: AuthUser, id: string, number: string, f: J) {
    if (f.details?.result !== 'rejected' || f.details?.ncrId) return;
    const cid = randomUUID(), year = String(f.date).slice(0, 4);
    const n = await this.numbering.issue(em, `safety.ncr.${year}`, 'field-item.ncr', cid, u.id);
    const num = numberOf('ncr', year, n);
    await this.repo.insert(em, { id: cid, kind: 'ncr', number: num, project_id: f.project_id, project: f.project, date: f.date, title: `عدم مطابقة: ${f.details.element}`, description: f.details.resultNote,
      owner_id: f.owner_id, due_date: f.due_date, priority: f.priority === 'low' ? 'medium' : f.priority, details: { spec: '', disposition: '', estimatedCost: null }, source_kind: 'ir', source_id: id, opened_by: u.id });
    await this.repo.addHistory(em, { item_id: cid, by: u.id, action: 'created', to_status: 'open', note: `من طلب الفحص ${number}`, changes: { number: num } });
    await this.repo.addEvent(em, 'created', cid, { id: cid, kind: 'ncr', number: num, projectId: f.project_id, source: { kind: 'ir', id } }, u.id);
    if (f.owner_id && f.owner_id !== u.id) await this.notifications.notify([{ userId: f.owner_id, kind: 'field-item', title: `${num}: ${f.details.element}`, body: `طلب الفحص ${number} اترفض`, entity: 'field-item', entityId: cid }], em);
    await this.repo.update(em, id, { details: { ...f.details, ncrId: cid } });
  }
  /** تغيير الحالة بالانتقالات المسموحة؛ الإغلاق بدليل وملاحظة ومن شخص تاني (د-3) */
  async transition(u: AuthUser, id: string, dto: TransitionDto) {
    this.assert(u, 'edit');
    await this.tx.run(async (em) => {
      const cur = await this.scoped(u, id, em, true);
      if (cur.row_version !== dto.rev) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'البند اتعدّل من مستخدم تاني — حدّث الصفحة' });
      const to = dto.to as Status, note = (dto.note || '').trim();
      const err = transitionError({ status: cur.status as Status, opened_by: cur.opened_by }, to, u.id, note, to === 'closed' ? await this.repo.evidenceCount(id, em) : 0);
      if (err) throw new BadRequestException({ statusCode: 400, code: 'TRANSITION', message: err });
      const kerr = kindTransitionError(cur.kind, cur.details, to, to === 'closed' ? (await this.repo.children(cur.kind, id, em)).filter((x) => x.status !== 'closed').length : 0);
      if (kerr) throw new BadRequestException({ statusCode: 400, code: 'TRANSITION', message: kerr });
      const set: J = { status: to };
      if (to === 'closed') Object.assign(set, { closed_by: u.id, closed_at: new Date(), closure_note: note });
      if (cur.status === 'closed') Object.assign(set, { closed_by: null, closed_at: null, closure_note: null });
      // الإجراء التصحيحي لما يرجع: التحقق القديم بيتشال ولازم يتعمل تاني (والقديم في السجل)
      if (cur.kind === 'car' && (to === 'in_progress' || to === 'open') && cur.details?.verification?.result) set.details = { ...cur.details, verification: { result: '', note: '', by: null, at: null } };
      await this.repo.update(em, id, set);
      await this.repo.addHistory(em, { item_id: id, by: u.id, action: to === 'closed' ? 'closed' : cur.status === 'closed' ? 'reopened' : 'status', from_status: cur.status, to_status: to, note: note || null });
      await this.repo.addEvent(em, to === 'closed' ? 'closed' : 'status', id, { id, from: cur.status, to }, u.id);
      const notify = [cur.owner_id, cur.opened_by].filter((x: string | null) => x && x !== u.id) as string[];
      if (notify.length) await this.notifications.notify([...new Set(notify)].map((userId) => ({ userId, kind: 'field-item', title: `${cur.number}: ${labelOf(STATUSES, to)}`, body: note || null, entity: 'field-item', entityId: id })), em);
    });
    return this.get(u, id);
  }
  /** التحقق من فعالية الإجراء التصحيحي (9.3): والإجراء «مستني تحقق»، بملاحظة؛ «فعّال» بيسمح بالإغلاق، و«مش فعّال» بيرجّعه للتنفيذ */
  async verify(u: AuthUser, id: string, dto: VerifyDto) {
    this.assert(u, 'edit');
    await this.tx.run(async (em) => {
      const cur = await this.scoped(u, id, em, true);
      if (cur.row_version !== dto.rev) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'البند اتعدّل من مستخدم تاني — حدّث الصفحة' });
      const bad = (message: string) => new BadRequestException({ statusCode: 400, code: 'VERIFY', message });
      if (cur.kind !== 'car') throw bad('التحقق من الفعالية للإجراء التصحيحي بس');
      if (cur.status !== 'pending_verification') throw bad('التحقق بيتسجّل والإجراء «مستني تحقق»');
      const note = (dto.note || '').trim();
      if (!note) throw bad('اكتب إزاي اتأكدت من الفعالية');
      const verification = { result: dto.result, note, by: u.id, at: new Date().toISOString() };
      const set: J = { details: { ...cur.details, verification } };
      if (dto.result === 'not_effective') set.status = 'in_progress';
      await this.repo.update(em, id, set);
      await this.repo.addHistory(em, { item_id: id, by: u.id, action: 'verified', from_status: cur.status, to_status: set.status || cur.status, note: `${labelOf(EFFECTIVENESS, dto.result)}: ${note}` });
      await this.repo.addEvent(em, 'verified', id, { id, result: dto.result }, u.id);
      if (cur.owner_id && cur.owner_id !== u.id) await this.notifications.notify([{ userId: cur.owner_id, kind: 'field-item', title: `${cur.number}: ${labelOf(EFFECTIVENESS, dto.result)}`, body: note, entity: 'field-item', entityId: id }], em);
    });
    return this.get(u, id);
  }
  /**
   * د-5: قبل تعليم «تسليم المشروع الابتدائي» / «التسليم النهائي» في مسار المشروع — تحذير بس (مش منع).
   * متاح لأي حد بيشوف المشاريع أو السجل، في نطاق مشروعاته؛ وبيرجّع أعداد بس.
   */
  async handoverCheck(u: AuthUser, q: HandoverCheckQuery) {
    if (!hasPagePermission(u.permissions, 'projects', 'view') && !hasPagePermission(u.permissions, PAGE, 'view')) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 ماعندكش صلاحية' });
    if (!this.inScope(u, q.projectId)) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المشروع غير موجود' });
    const type = HANDOVER_STEPS[q.step];
    const records = (await this.repo.list()).filter((r) => r.kind === 'handover' && r.project_id === q.projectId && r.details?.handoverType === type); // الأحدث الأول
    const latest = records[0] || null;
    const open = { major: 0, minor: 0 };
    if (latest) {
      const sev = new Map(((latest.details?.remarks || []) as J[]).map((x) => [x.linkedItemId, x.severity]));
      for (const c of await this.repo.children('handover', latest.id)) if (c.status !== 'closed') open[sev.get(c.id) === 'major' ? 'major' : 'minor'] += 1;
    }
    return { step: q.step, type, record: latest ? { id: latest.id, number: latest.number, status: latest.status, result: latest.details?.result || '' } : null, openRemarks: open, warning: handoverWarning(type, latest, open) };
  }
  /**
   * 9.6 — تقرير المشروع: لكل مشروع ونوع — الإجمالي، والمفتوح (مفتوح + قيد التنفيذ)، والمستني تحقق، والمتأخر، والمقفول، ومتوسط أيام الإغلاق
   * (من تاريخ البند لتاريخ قفله). في نطاق مشاريعك، وبفلتر المشروع والفترة (تاريخ البند).
   */
  async report(u: AuthUser, q: FieldItemsReportQuery) {
    this.assert(u, 'view');
    const today = cairoTodayIso();
    const rows = (await this.repo.list()).filter((r) => this.inScope(u, r.project_id) && (!q.projectId || r.project_id === q.projectId) && (!q.from || r.date >= q.from) && (!q.to || r.date <= q.to));
    type Acc = { total: number; open: number; pending: number; overdue: number; closed: number; closeDays: number[] };
    const blank = (): Acc => ({ total: 0, open: 0, pending: 0, overdue: 0, closed: 0, closeDays: [] });
    const add = (a: Acc, r: J) => {
      a.total += 1;
      if (r.status === 'open' || r.status === 'in_progress') a.open += 1;
      if (r.status === 'pending_verification') a.pending += 1;
      if (isOverdue(r as { status: string; due_date: string | null }, today)) a.overdue += 1;
      if (r.status === 'closed') { a.closed += 1; if (r.closed_at) a.closeDays.push(Math.max(0, Math.round((new Date(r.closed_at).getTime() - new Date(`${r.date}T00:00:00+02:00`).getTime()) / 86400000))); }
    };
    const out = (a: Acc) => ({ total: a.total, open: a.open, pending: a.pending, overdue: a.overdue, closed: a.closed, avgCloseDays: a.closeDays.length ? Math.round((a.closeDays.reduce((x, y) => x + y, 0) / a.closeDays.length) * 10) / 10 : null });
    const byPk = new Map<string, { projectId: string; project: string; kind: string; acc: Acc }>();
    const byKind = new Map<string, Acc>(); const byProject = new Map<string, { project: string; acc: Acc }>(); const all = blank();
    for (const r of rows) {
      const key = `${r.project_id}|${r.kind}`;
      if (!byPk.has(key)) byPk.set(key, { projectId: r.project_id, project: r.project, kind: r.kind, acc: blank() });
      add(byPk.get(key)!.acc, r);
      if (!byKind.has(r.kind)) byKind.set(r.kind, blank()); add(byKind.get(r.kind)!, r);
      if (!byProject.has(r.project_id)) byProject.set(r.project_id, { project: r.project, acc: blank() }); add(byProject.get(r.project_id)!.acc, r);
      add(all, r);
    }
    const kindOrder = (k: string) => KINDS.findIndex((x) => x.code === k);
    return {
      today, filter: { projectId: q.projectId || '', from: q.from || '', to: q.to || '' },
      rows: [...byPk.values()].sort((a, b) => a.project.localeCompare(b.project, 'ar') || kindOrder(a.kind) - kindOrder(b.kind))
        .map((x) => ({ projectId: x.projectId, project: x.project, kind: x.kind, kindLabel: labelOf(KINDS, x.kind), ...out(x.acc) })),
      byKind: [...byKind.entries()].sort((a, b) => kindOrder(a[0]) - kindOrder(b[0])).map(([kind, a]) => ({ kind, kindLabel: labelOf(KINDS, kind), ...out(a) })),
      byProject: [...byProject.entries()].sort((a, b) => a[1].project.localeCompare(b[1].project, 'ar')).map(([projectId, x]) => ({ projectId, project: x.project, ...out(x.acc) })),
      totals: out(all),
    };
  }
}
