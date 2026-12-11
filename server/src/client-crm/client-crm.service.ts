import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { Money } from '../common/money';
import { TransactionRunner } from '../common/transaction';
import { NumberingService } from '../numbering/numbering.service';
import { CHANNELS, STAGES, codeOf, isDue, pipeline, todayISO, year } from './client-crm-rules';
import { CancelDto, CreateActivityDto, CreateOppDto, UpdateOppDto } from './client-crm.dto';
import { ActRow, ClientCrmRepository, OppRow, Tx } from './client-crm.repository';
import { PartyActiveService } from '../party-status/party-active.service';

export const PAGE = 'clients.crm';
const err = (s: number, code: string, message: string) => ({ statusCode: s, code, message });

/**
 * CRM العملاء (13م.6ز): فرص مبيعات وأنشطة تواصل. الأرقام NO_GAPS (OP-/AC-)، مفيش حذف: الإلغاء بسبب،
 * والمتابعة المنجزة بتتعلّم. القيمة المتوقعة بـ Money. كل تغيير في سجل التدقيق.
 */
@Injectable()
export class ClientCrmService {
  constructor(private readonly repo: ClientCrmRepository, private readonly tx: TransactionRunner, private readonly numbering: NumberingService, private readonly audit: AuditService, private readonly partyActive: PartyActiveService) {}

  private assert(u: AuthUser, action: 'view' | 'add' | 'edit') {
    if (!u.permissions.manageUsers && !hasPagePermission(u.permissions, PAGE, action)) throw new ForbiddenException(err(403, 'FORBIDDEN', 'مالكش صلاحية على CRM'));
  }
  private oppDto(o: OppRow, names: Map<string, string>) {
    return { id: o.id, code: o.code, customerId: o.customer_id, customerName: names.get(o.customer_id) ?? o.customer_id, title: o.title, stage: o.stage, expectedValue: o.expected_value, source: o.source, oppDate: o.opp_date,
      nextFollowUp: o.next_follow_up, notes: o.notes, status: o.status, cancelReason: o.cancel_reason, rev: o.rev, createdAt: o.created_at, updatedAt: o.updated_at };
  }
  private actDto(a: ActRow, names: Map<string, string>, today: string) {
    return { id: a.id, code: a.code, customerId: a.customer_id, customerName: names.get(a.customer_id) ?? a.customer_id, opportunityId: a.opportunity_id, channel: a.channel, activityDate: a.activity_date, note: a.note,
      nextDate: a.next_date, done: !!a.done_at, due: a.status === 'نشط' && isDue(a.next_date, a.done_at, today), status: a.status, cancelReason: a.cancel_reason, rev: a.rev, createdAt: a.created_at };
  }
  private async names() { return new Map((await this.repo.customerNames()).map((c) => [c.id, c.name])); }
  private async mustOpp(id: string, em?: Tx, lock = false) {
    const o = await this.repo.opp(id, em, lock);
    if (!o) throw new NotFoundException(err(404, 'NOT_FOUND', 'الفرصة غير موجودة'));
    return o;
  }
  private async mustAct(id: string, em?: Tx, lock = false) {
    const a = await this.repo.act(id, em, lock);
    if (!a) throw new NotFoundException(err(404, 'NOT_FOUND', 'النشاط غير موجود'));
    return a;
  }

  async options(u: AuthUser) {
    this.assert(u, 'view');
    return { customers: await this.repo.customerNames(), stages: STAGES, channels: CHANNELS,
      can: { add: u.permissions.manageUsers || hasPagePermission(u.permissions, PAGE, 'add'), edit: u.permissions.manageUsers || hasPagePermission(u.permissions, PAGE, 'edit') } };
  }

  async listOpps(u: AuthUser, f: { customerId?: string; stage?: string; q?: string }) {
    this.assert(u, 'view');
    const names = await this.names();
    const live = (await this.repo.opps(f.customerId)).filter((o) => o.status === 'نشط');
    const summary = pipeline(live);
    let rows = live;
    if (f.stage) rows = rows.filter((o) => o.stage === f.stage);
    if (f.q?.trim()) { const q = f.q.trim().toLowerCase(); rows = rows.filter((o) => [o.code, o.title, names.get(o.customer_id), o.stage, o.notes, o.source].join(' ').toLowerCase().includes(q)); }
    return { items: rows.map((o) => this.oppDto(o, names)), summary };
  }
  async getOpp(u: AuthUser, id: string) { this.assert(u, 'view'); return this.oppDto(await this.mustOpp(id), await this.names()); }

  async createOpp(u: AuthUser, dto: CreateOppDto, req: Request) {
    this.assert(u, 'add');
    if (!(await this.repo.customerExists(dto.customerId))) throw new BadRequestException(err(400, 'UNKNOWN_CUSTOMER', 'العميل غير موجود'));
    await this.partyActive.assertActive('customer', dto.customerId);
    if (!dto.title.trim()) throw new BadRequestException(err(400, 'BAD_TITLE', 'العنوان مطلوب'));
    const value = Money.of(dto.expectedValue ?? '0').round();
    if (value.isNegative()) throw new BadRequestException(err(400, 'BAD_VALUE', 'القيمة المتوقعة لا تكون سالبة'));
    const id = await this.tx.run(async (em) => {
      const id = await this.repo.newId(em);
      const y = year();
      const n = await this.numbering.issue(em, `client-opportunity:${y}`, 'client-opportunity', id, u.id);
      await this.repo.insert(em, 'client_opportunities', id, { code: codeOf('OP', y, n), customer_id: dto.customerId, title: dto.title.trim(), stage: dto.stage ?? STAGES[0], expected_value: value.toFixed(),
        source: dto.source ?? null, opp_date: dto.oppDate ?? todayISO(), next_follow_up: dto.nextFollowUp ?? null, notes: dto.notes ?? null, created_by: u.id });
      return id;
    });
    await this.audit.record({ action: 'client-opportunity.create', userId: u.id, username: u.username, entity: 'client_opportunities', entityId: id, details: { customerId: dto.customerId, value: value.toFixed() }, req });
    return this.oppDto(await this.mustOpp(id), await this.names());
  }

  async updateOpp(u: AuthUser, id: string, dto: UpdateOppDto, req: Request) {
    this.assert(u, 'edit');
    const before = await this.mustOpp(id);
    await this.tx.run(async (em) => {
      const o = await this.mustOpp(id, em, true);
      if (o.status !== 'نشط') throw new ConflictException(err(409, 'CANCELLED', 'الفرصة ملغية'));
      if (dto.rev !== o.rev) throw new ConflictException(err(409, 'CONFLICT', 'الفرصة اتعدّلت من حد تاني — حدّث الصفحة'));
      const set: Record<string, unknown> = {};
      if (dto.title !== undefined) { if (!dto.title.trim()) throw new BadRequestException(err(400, 'BAD_TITLE', 'العنوان مطلوب')); set.title = dto.title.trim(); }
      if (dto.stage !== undefined) set.stage = dto.stage;
      if (dto.source !== undefined) set.source = dto.source;
      if (dto.oppDate !== undefined) set.opp_date = dto.oppDate;
      if (dto.nextFollowUp !== undefined) set.next_follow_up = dto.nextFollowUp;
      if (dto.notes !== undefined) set.notes = dto.notes;
      if (dto.expectedValue !== undefined) {
        const v = Money.of(dto.expectedValue).round();
        if (v.isNegative()) throw new BadRequestException(err(400, 'BAD_VALUE', 'القيمة المتوقعة لا تكون سالبة'));
        set.expected_value = v.toFixed();
      }
      if (Object.keys(set).length) await this.repo.update(em, 'client_opportunities', id, set);
    });
    await this.audit.record({ action: 'client-opportunity.update', userId: u.id, username: u.username, entity: 'client_opportunities', entityId: id, details: { before: this.oppDto(before, new Map()), changes: { ...dto } }, req });
    return this.oppDto(await this.mustOpp(id), await this.names());
  }

  async cancelOpp(u: AuthUser, id: string, dto: CancelDto, req: Request) {
    this.assert(u, 'edit');
    if (!dto.reason?.trim()) throw new BadRequestException(err(400, 'REASON_REQUIRED', 'سبب الإلغاء إلزامي'));
    await this.tx.run(async (em) => {
      const o = await this.mustOpp(id, em, true);
      if (o.status !== 'نشط') throw new ConflictException(err(409, 'CANCELLED', 'الفرصة ملغية بالفعل'));
      if (dto.rev !== o.rev) throw new ConflictException(err(409, 'CONFLICT', 'الفرصة اتعدّلت من حد تاني — حدّث الصفحة'));
      await this.repo.update(em, 'client_opportunities', id, { status: 'ملغي', cancel_reason: dto.reason!.trim() });
    });
    await this.audit.record({ action: 'client-opportunity.cancel', userId: u.id, username: u.username, entity: 'client_opportunities', entityId: id, details: { reason: dto.reason }, req });
    return this.oppDto(await this.mustOpp(id), await this.names());
  }

  async listActs(u: AuthUser, f: { customerId?: string; q?: string; due?: string }) {
    this.assert(u, 'view');
    const names = await this.names(); const today = todayISO();
    const live = (await this.repo.acts(f.customerId)).filter((a) => a.status === 'نشط');
    const dueCount = live.filter((a) => isDue(a.next_date, a.done_at, today)).length;
    let rows = live;
    if (f.due === '1') rows = rows.filter((a) => isDue(a.next_date, a.done_at, today));
    if (f.q?.trim()) { const q = f.q.trim().toLowerCase(); rows = rows.filter((a) => [a.code, a.note, a.channel, names.get(a.customer_id)].join(' ').toLowerCase().includes(q)); }
    return { items: rows.map((a) => this.actDto(a, names, today)), total: live.length, dueCount };
  }

  async createAct(u: AuthUser, dto: CreateActivityDto, req: Request) {
    this.assert(u, 'add');
    if (!(await this.repo.customerExists(dto.customerId))) throw new BadRequestException(err(400, 'UNKNOWN_CUSTOMER', 'العميل غير موجود'));
    await this.partyActive.assertActive('customer', dto.customerId);
    if (!dto.note.trim()) throw new BadRequestException(err(400, 'BAD_NOTE', 'الملاحظة مطلوبة'));
    if (dto.opportunityId) {
      const o = await this.repo.opp(dto.opportunityId);
      if (!o || o.status !== 'نشط') throw new NotFoundException(err(404, 'NOT_FOUND', 'الفرصة غير موجودة'));
      if (o.customer_id !== dto.customerId) throw new BadRequestException(err(400, 'CUSTOMER_MISMATCH', 'الفرصة دي لعميل تاني'));
    }
    if (dto.nextDate && dto.nextDate < dto.activityDate) throw new BadRequestException(err(400, 'BAD_DATES', 'تاريخ المتابعة قبل تاريخ النشاط'));
    const id = await this.tx.run(async (em) => {
      const id = await this.repo.newId(em);
      const y = year();
      const n = await this.numbering.issue(em, `client-activity:${y}`, 'client-activity', id, u.id);
      await this.repo.insert(em, 'client_activities', id, { code: codeOf('AC', y, n), customer_id: dto.customerId, opportunity_id: dto.opportunityId ?? null, channel: dto.channel, activity_date: dto.activityDate, note: dto.note.trim(), next_date: dto.nextDate ?? null, created_by: u.id });
      return id;
    });
    await this.audit.record({ action: 'client-activity.create', userId: u.id, username: u.username, entity: 'client_activities', entityId: id, details: { customerId: dto.customerId, channel: dto.channel }, req });
    return this.actDto(await this.mustAct(id), await this.names(), todayISO());
  }

  async completeAct(u: AuthUser, id: string, dto: { rev: number }, req: Request) {
    this.assert(u, 'edit');
    await this.tx.run(async (em) => {
      const a = await this.mustAct(id, em, true);
      if (a.status !== 'نشط') throw new ConflictException(err(409, 'CANCELLED', 'النشاط ملغي'));
      if (dto.rev !== a.rev) throw new ConflictException(err(409, 'CONFLICT', 'النشاط اتعدّل من حد تاني — حدّث الصفحة'));
      if (a.done_at) throw new ConflictException(err(409, 'ALREADY_DONE', 'المتابعة منجزة بالفعل'));
      await this.repo.update(em, 'client_activities', id, { done_at: new Date() });
    });
    await this.audit.record({ action: 'client-activity.complete', userId: u.id, username: u.username, entity: 'client_activities', entityId: id, details: {}, req });
    return this.actDto(await this.mustAct(id), await this.names(), todayISO());
  }

  async cancelAct(u: AuthUser, id: string, dto: CancelDto, req: Request) {
    this.assert(u, 'edit');
    if (!dto.reason?.trim()) throw new BadRequestException(err(400, 'REASON_REQUIRED', 'سبب الإلغاء إلزامي'));
    await this.tx.run(async (em) => {
      const a = await this.mustAct(id, em, true);
      if (a.status !== 'نشط') throw new ConflictException(err(409, 'CANCELLED', 'النشاط ملغي بالفعل'));
      if (dto.rev !== a.rev) throw new ConflictException(err(409, 'CONFLICT', 'النشاط اتعدّل من حد تاني — حدّث الصفحة'));
      await this.repo.update(em, 'client_activities', id, { status: 'ملغي', cancel_reason: dto.reason!.trim() });
    });
    await this.audit.record({ action: 'client-activity.cancel', userId: u.id, username: u.username, entity: 'client_activities', entityId: id, details: { reason: dto.reason }, req });
    return this.actDto(await this.mustAct(id), await this.names(), todayISO());
  }
}
