import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { smartMatch } from '../common/smart-search';
import { TransactionRunner } from '../common/transaction';
import { NotificationsService } from '../notifications/notifications.service';
import { NumberingService } from '../numbering/numbering.service';
import { cairoTodayIso } from '../parties/parties.service';
import { ENABLED_KINDS, isOverdue, J, KINDS, labelOf, numberOf, PRIORITIES, Status, STATUSES, transitionError } from './field-item-rules';
import { FieldItemsQuery, SaveFieldItemDto, TransitionDto, UpdateFieldItemDto } from './field-items.dto';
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
  private view(r: J, today: string, names: Map<string, string>, evidence: Map<string, number>) {
    return {
      id: r.id, kind: r.kind, kindLabel: labelOf(KINDS, r.kind), number: r.number, projectId: r.project_id, project: r.project, date: r.date, title: r.title, description: r.description,
      ownerId: r.owner_id, owner: r.owner_id ? names.get(r.owner_id) || '' : '', dueDate: r.due_date, priority: r.priority, priorityLabel: labelOf(PRIORITIES, r.priority),
      status: r.status, statusLabel: labelOf(STATUSES, r.status), overdue: isOverdue(r as { status: string; due_date: string | null }, today), details: r.details, sourceKind: r.source_kind, sourceId: r.source_id,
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
    let list = mine;
    if (q.kind) list = list.filter((r) => r.kind === q.kind);
    if (q.projectId) list = list.filter((r) => r.project_id === q.projectId);
    if (q.status) list = list.filter((r) => r.status === q.status);
    if (q.openOnly === '1') list = list.filter((r) => r.status !== 'closed');
    if (q.priority) list = list.filter((r) => r.priority === q.priority);
    if (q.ownerId) list = list.filter((r) => r.owner_id === q.ownerId);
    if (q.overdue === '1') list = list.filter((r) => isOverdue(r as { status: string; due_date: string | null }, today));
    if (q.q && q.q.trim()) list = list.filter((r) => smartMatch([r.number, r.title, r.description, r.project, r.owner_id ? names.get(r.owner_id) : ''].join(' '), q.q!.trim()));
    const base = q.kind ? mine.filter((r) => r.kind === q.kind) : mine;
    return {
      cards: {
        open: base.filter((r) => r.status === 'open' || r.status === 'in_progress').length, pendingVerification: base.filter((r) => r.status === 'pending_verification').length,
        overdue: base.filter((r) => isOverdue(r as { status: string; due_date: string | null }, today)).length, closed: base.filter((r) => r.status === 'closed').length, total: base.length,
      },
      rows: list.map((r) => this.view(r, today, names, evidence)),
    };
  }
  async get(u: AuthUser, id: string) {
    this.assert(u, 'view');
    const r = await this.scoped(u, id);
    const [names, evidence, history] = await Promise.all([this.names(), this.repo.evidenceCounts(), this.repo.history(id)]);
    return { ...this.view(r, cairoTodayIso(), names, evidence), history, next: this.nextStatuses(r.status as Status) };
  }
  private nextStatuses(s: Status) { return (({ open: ['in_progress', 'pending_verification'], in_progress: ['pending_verification', 'open'], pending_verification: ['closed', 'in_progress'], closed: ['in_progress'] }) as Record<Status, Status[]>)[s].map((code) => ({ code, label: labelOf(STATUSES, code) })); }
  async formOptions(u: AuthUser) {
    this.assert(u, 'view');
    const [projects, users] = await Promise.all([this.repo.projects(), this.repo.users()]);
    return {
      today: cairoTodayIso(), kinds: KINDS.map((k) => ({ code: k.code, prefix: k.prefix, label: k.label, enabled: ENABLED_KINDS.includes(k.code) })), priorities: PRIORITIES, statuses: STATUSES,
      projects: projects.filter((p) => this.inScope(u, p.id)), users: users.map((x) => ({ id: x.id, name: x.name || x.username })),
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
    return { project_id: p.id, project: p.name, date: dto.date, title: dto.title.trim(), description: (dto.description || '').trim(), owner_id: dto.ownerId || null, due_date: dto.dueDate || null,
      priority: dto.priority || 'medium', details: dto.details || {} };
  }
  async create(u: AuthUser, dto: SaveFieldItemDto) {
    this.assert(u, 'add');
    if (!ENABLED_KINDS.includes(dto.kind as (typeof ENABLED_KINDS)[number])) throw new BadRequestException({ statusCode: 400, code: 'KIND_NOT_ENABLED', message: 'النوع ده بيتفتح مع حزمته' });
    const f = await this.fields(u, dto);
    const id = randomUUID();
    const number = await this.tx.run(async (em) => {
      const year = dto.date.slice(0, 4);
      const n = await this.numbering.issue(em, `safety.${dto.kind}.${year}`, `field-item.${dto.kind}`, id, u.id);
      const num = numberOf(dto.kind, year, n);
      await this.repo.insert(em, { id, kind: dto.kind, number: num, ...f, source_kind: dto.sourceKind || null, source_id: dto.sourceId || null, opened_by: u.id });
      await this.repo.addHistory(em, { item_id: id, by: u.id, action: 'created', to_status: 'open', changes: { number: num } });
      await this.repo.addEvent(em, 'created', id, { id, kind: dto.kind, number: num, projectId: f.project_id, priority: f.priority }, u.id);
      if (f.owner_id && f.owner_id !== u.id) await this.notifications.notify([{ userId: f.owner_id, kind: 'field-item', title: `${num}: ${f.title}`, body: 'بند جديد مسؤوليتك', entity: 'field-item', entityId: id }], em);
      return num;
    });
    void number;
    return this.get(u, id);
  }
  async update(u: AuthUser, id: string, dto: UpdateFieldItemDto) {
    this.assert(u, 'edit');
    const f = await this.fields(u, dto);
    await this.tx.run(async (em) => {
      const cur = await this.scoped(u, id, em, true);
      if (cur.row_version !== dto.rev) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'البند اتعدّل من مستخدم تاني — حدّث الصفحة' });
      if (cur.status === 'closed') throw new BadRequestException({ statusCode: 400, code: 'CLOSED', message: 'البند مقفول — افتحه الأول عشان تعدّله' });
      if (dto.kind !== cur.kind) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'نوع البند مايتغيّرش' });
      const set: J = {}; const changes: J = {};
      for (const k of EDITABLE) { const a = (f as J)[k], b = cur[k]; if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) { set[k] = a; changes[k] = { from: b ?? null, to: a ?? null }; } }
      if (!Object.keys(set).length) return;
      await this.repo.update(em, id, set);
      await this.repo.addHistory(em, { item_id: id, by: u.id, action: 'updated', changes });
      await this.repo.addEvent(em, 'updated', id, { id, fields: Object.keys(set) }, u.id);
      if (set.owner_id && set.owner_id !== u.id) await this.notifications.notify([{ userId: set.owner_id, kind: 'field-item', title: `${cur.number}: ${f.title}`, body: 'بند اتحوّل لمسؤوليتك', entity: 'field-item', entityId: id }], em);
    });
    return this.get(u, id);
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
      const set: J = { status: to };
      if (to === 'closed') Object.assign(set, { closed_by: u.id, closed_at: new Date(), closure_note: note });
      if (cur.status === 'closed') Object.assign(set, { closed_by: null, closed_at: null, closure_note: null });
      await this.repo.update(em, id, set);
      await this.repo.addHistory(em, { item_id: id, by: u.id, action: to === 'closed' ? 'closed' : cur.status === 'closed' ? 'reopened' : 'status', from_status: cur.status, to_status: to, note: note || null });
      await this.repo.addEvent(em, to === 'closed' ? 'closed' : 'status', id, { id, from: cur.status, to }, u.id);
      const notify = [cur.owner_id, cur.opened_by].filter((x: string | null) => x && x !== u.id) as string[];
      if (notify.length) await this.notifications.notify([...new Set(notify)].map((userId) => ({ userId, kind: 'field-item', title: `${cur.number}: ${labelOf(STATUSES, to)}`, body: note || null, entity: 'field-item', entityId: id })), em);
    });
    return this.get(u, id);
  }
}
