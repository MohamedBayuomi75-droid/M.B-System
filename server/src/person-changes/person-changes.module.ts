import { createHash } from 'node:crypto';
import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Injectable, Module, NotFoundException, OnModuleInit, Post, Put, Query, Req, UnprocessableEntityException } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { Request } from 'express';
import { ApprovalsModule } from '../approvals/approvals.module';
import { ApprovalsService } from '../approvals/approvals.service';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { hasPagePermission } from '../authz/effective-permissions';
import { Idempotent } from '../common/idempotency';
import { IsMoneyString } from '../common/money.validators';
import { DataModule } from '../data/data.module';
import { DataService } from '../data/data.service';
import type { RecordChangeDto } from '../data/data.dto';
import { canRead, hiddenFields, inProjectScope } from '../data/policy';
import { cairoTodayIso } from '../parties/parties.service';
import { PeopleRepository, Row } from '../people/people.repository';
import { isResignedStatus, stampMembership, toInt } from '../workers/worker-rules';

export const PERSON_CHANGE_DOC = 'person-change';
const KINDS = ['worker', 'supervisor', 'employee', 'driver'] as const;
type Kind = (typeof KINDS)[number];
type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const PERM_DEPT = '__core_workers_perm__';
const TEMP_DEPT = '__core_workers_temp__';

export interface ChangeLine { field: string; from: string; to: string }
interface JobChange { id: string; status: string; reason: string; at: string; by: string; decidedBy?: string; effectiveFrom: string; changes: ChangeLine[]; set: J; documentId: string }

/** كل الحقول اختيارية على مستوى التحقق عشان فحص الصلاحية يسبق (403 قبل 400)؛ الإلزامي بيتفحص في الخدمة */
export class PersonChangeDto {
  @ApiProperty({ enum: KINDS }) @IsOptional() @IsIn(KINDS as unknown as string[]) kind: Kind;
  @ApiProperty() @IsOptional() @IsString() @MaxLength(100) id: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) departmentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) position?: string;
  @ApiPropertyOptional() @IsOptional() @IsMoneyString() salary?: string;
  @ApiPropertyOptional() @IsOptional() @IsMoneyString() dailyWage?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) supervisorId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) project?: string;
  @ApiProperty() @IsOptional() @IsString() @MaxLength(1000) reason: string;
}
export class ChangeApproverDto {
  @ApiProperty() @IsOptional() @IsString() @MaxLength(64) userId: string;
}

const bad = (message: string) => new BadRequestException({ statusCode: 400, code: 'VALIDATION', message });
const forbidden = (message = '🔒 ماعندكش صلاحية') => new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message });

/**
 * طلب التغيير الوظيفي (قرار المستخدم 2026-12-13): القسم/الوظيفة/الأجر/المشرف/المشروع بيتغيّروا بعد اعتماد رئيس الموارد
 * البشرية على نظام الاعتمادات. الطلب متسجّل على الشخص (jobChanges) كسجل وظيفي، وبصمته محفوظة في طلب الاعتماد فأي
 * تعديل عليه بعد الإرسال بيمنع التنفيذ. السريان من أول الشهر اللي اتعمل فيه الطلب.
 */
@Injectable()
export class PersonChangesService implements OnModuleInit {
  constructor(private readonly approvals: ApprovalsService, private readonly data: DataService, private readonly repo: PeopleRepository) {}

  onModuleInit() {
    this.approvals.onFinalStatus(PERSON_CHANGE_DOC, (e) => this.finish(e));
  }

  private async person(u: AuthUser, kind: Kind, id: string): Promise<Row> {
    const coll = `${kind}s`;
    const row = (await this.repo.rows(coll)).find((r) => r.id === id);
    if (!row || !inProjectScope(u, coll, { ...row.data, id })) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'الشخص غير موجود' });
    return row;
  }

  private async departments(kind: Kind): Promise<{ id: string; name: string }[]> {
    if (kind === 'worker') return [{ id: PERM_DEPT, name: 'عمال الشركة' }, { id: TEMP_DEPT, name: 'عمالة مؤقتة' }];
    if (kind !== 'employee') return [];
    const own = (await this.repo.rows('departments')).filter((d) => d.data.userAdded === true && d.data.kind === 'employees' && d.data.active !== false);
    return [{ id: '__core_employees__', name: 'الموظفين' }, ...own.map((d) => ({ id: d.id, name: String(d.data.name) }))];
  }

  private async approverId(): Promise<string> {
    const wfs: J[] = await this.approvals.listWorkflows(PERSON_CHANGE_DOC);
    const cur = wfs.find((w) => w.active);
    return String(cur?.levels?.[0]?.approvers?.find((a: J) => a.type === 'USER')?.ref ?? '');
  }

  async info(u: AuthUser, kind: Kind, id: string) {
    if (!KINDS.some((k) => canRead(u, `${k}s`))) throw forbidden();
    if (!KINDS.includes(kind)) throw bad('الفئة غير معروفة');
    if (!canRead(u, `${kind}s`)) throw forbidden();
    const row = await this.person(u, kind, String(id));
    const hidden = hiddenFields(u, `${kind}s`);
    const wage = !hidden.includes('salary') && !hidden.includes('dailyWage');
    const history = ((row.data.jobChanges as JobChange[] | undefined) ?? []).slice().reverse()
      .map(({ set: _set, documentId: _doc, changes, ...h }) => ({ ...h, changes: wage ? changes : changes.filter((c) => !['الراتب', 'اليومية'].includes(c.field)) }));
    const supervisors = kind === 'worker' ? (await this.repo.rows('supervisors')).filter((r) => !isResignedStatus(r.data.status)).map((r) => ({ id: r.id, name: String(r.data.name ?? r.id) })) : [];
    const projects = kind === 'worker' ? (await this.repo.rows('projects')).map((r) => String(r.data.name ?? '')).filter(Boolean) : [];
    const p = row.data;
    return {
      person: {
        name: String(p.name ?? ''), departmentId: String(p.departmentId ?? p.categoryId ?? ''), position: String(p.position || p.skill || ''),
        supervisorId: String(p.supervisorId ?? ''), project: String(p.project ?? ''), workerType: String(p.workerType ?? p.type ?? ''),
        ...(wage ? { salary: String(p.salary ?? p.basicSalary ?? ''), dailyWage: String(p.dailyWage ?? '') } : {}),
      },
      departments: await this.departments(kind), supervisors, projects, history, hiddenWage: !wage,
      approverId: await this.approverId(), canRequest: hasPagePermission(u.permissions, `${kind}s`, 'edit'), canSetApprover: !!u.permissions.manageUsers,
    };
  }

  async setApprover(u: AuthUser, userId: string, req: Request) {
    if (!u.permissions.manageUsers) throw forbidden('تحديد المعتمِد لمدير النظام بس');
    if (!userId) throw bad('المعتمِد مطلوب');
    const types: J[] = await this.approvals.listDocumentTypes();
    if (!types.some((t) => t.code === PERSON_CHANGE_DOC)) await this.approvals.createDocumentType({ code: PERSON_CHANGE_DOC, name: 'تغيير وظيفي', module: 'workers' }, u, req);
    await this.approvals.createWorkflow({ documentType: PERSON_CHANGE_DOC, levels: [{ mode: 'ANY', approvers: [{ type: 'USER', ref: userId }] }] }, u, req);
    return { approverId: userId };
  }

  async request(u: AuthUser, dto: PersonChangeDto, req: Request) {
    // الصلاحية قبل أي تحقق من المحتوى
    if (!KINDS.some((k) => hasPagePermission(u.permissions, `${k}s`, 'edit'))) throw forbidden();
    if (!dto.kind || !dto.id) throw bad('الشخص مطلوب');
    const coll = `${dto.kind}s`;
    if (!hasPagePermission(u.permissions, coll, 'edit')) throw forbidden();
    const hidden = hiddenFields(u, coll);
    if (hidden.length && ((dto.salary ?? '') !== '' || (dto.dailyWage ?? '') !== '')) throw forbidden('مالكش صلاحية على الأجور');
    const row = await this.person(u, dto.kind, dto.id);
    const p = row.data;
    if (isResignedStatus(p.status)) throw bad('الشخص مستقيل أو على المعاش');
    const reason = String(dto.reason ?? '').trim();
    if (!reason) throw bad('السبب مطلوب');
    const types: J[] = await this.approvals.listDocumentTypes();
    if (!types.some((t) => t.code === PERSON_CHANGE_DOC)) throw new UnprocessableEntityException({ statusCode: 422, code: 'NO_WORKFLOW', message: 'لسه ما اتحددش معتمِد التغيير الوظيفي (رئيس الموارد البشرية)' });

    const list = (p.jobChanges as JobChange[] | undefined) ?? [];
    if (list.some((c) => c.status === 'pending')) throw new ConflictException({ statusCode: 409, code: 'ALREADY_PENDING', message: 'عليه طلب تغيير مستني الاعتماد' });
    const { set, changes } = await this.diffOf(dto.kind, p, dto);
    if (!changes.length) throw bad('مفيش أي تغيير في الطلب');

    const id = createHash('sha256').update(`${row.id}:${Date.now()}:${Math.random()}`).digest('hex').slice(0, 8);
    const change: JobChange = { id, status: 'pending', reason, at: cairoTodayIso(), by: u.username, effectiveFrom: `${cairoTodayIso().slice(0, 7)}-01`, changes, set, documentId: '' };
    // المستند اللي المعتمِد بيشوفه في صندوق الاعتماد (≤200 حرف): من غير أجر، وآخره بصمة محتوى الطلب (بتتأكد وقت التنفيذ)
    const summary = changes.filter((c) => !['الراتب', 'اليومية'].includes(c.field)).map((c) => `${c.field}: ${c.to || '—'}`).join('، ');
    change.documentId = `${`${String(p.code ?? '')} ${String(p.name ?? '')} — ${summary || 'تعديل أجر'}`.slice(0, 170)} #${this.hash(dto.kind, row.id, change)}`;
    // الطلب بيتسجّل على الشخص الأول، ولو الإرسال للاعتماد فشل بيتشال
    await this.write(u, coll, row, [...list, change]);
    try {
      const r: J = await this.approvals.submit({ documentType: PERSON_CHANGE_DOC, documentId: change.documentId }, u, req);
      return { id, requestId: String(r.id), changes };
    } catch (e) {
      await this.write(u, coll, await this.person(u, dto.kind, row.id), list);
      throw e;
    }
  }

  private async diffOf(kind: Kind, p: J, dto: PersonChangeDto) {
    const set: J = {};
    const changes: ChangeLine[] = [];
    const add = (field: string, from: unknown, to: unknown) => changes.push({ field, from: String(from ?? ''), to: String(to ?? '') });
    const curDept = String(p.departmentId ?? p.categoryId ?? '');
    if (dto.departmentId && dto.departmentId !== curDept) {
      const depts = await this.departments(kind);
      const to = depts.find((d) => d.id === dto.departmentId);
      if (!to) throw bad('القسم غير موجود أو موقوف');
      set.departmentId = to.id; set.categoryId = to.id;
      add('القسم', depts.find((d) => d.id === curDept)?.name ?? '', to.name);
      if (kind === 'worker') {
        const temp = to.id === TEMP_DEPT;
        set.workerType = temp ? 'temporary' : 'company'; set.type = set.workerType;
        if (temp && !dto.dailyWage) throw bad('اليومية مطلوبة للعامل المؤقت');
        if (!temp && !dto.salary) throw bad('الراتب مطلوب لعامل الشركة');
      }
    }
    const pos = String(dto.position ?? '').trim();
    const curPos = String(p.position || p.skill || '');
    if (pos && pos !== curPos) { set.position = pos; if (kind === 'worker' || kind === 'supervisor') set.skill = pos; add('الوظيفة', curPos, pos); }
    if (dto.salary && toInt(dto.salary) !== toInt(p.salary ?? p.basicSalary ?? 0)) { set.salary = toInt(dto.salary); set.basicSalary = set.salary; add('الراتب', p.salary ?? p.basicSalary, set.salary); }
    if (dto.dailyWage && toInt(dto.dailyWage) !== toInt(p.dailyWage ?? 0)) { set.dailyWage = toInt(dto.dailyWage); add('اليومية', p.dailyWage, set.dailyWage); }
    if (kind === 'worker' && dto.supervisorId && dto.supervisorId !== String(p.supervisorId ?? '')) {
      const sups = await this.repo.rows('supervisors');
      const to = sups.find((s) => s.id === dto.supervisorId);
      if (!to) throw bad('المشرف غير موجود');
      set.supervisorId = to.id;
      add('المشرف', sups.find((s) => s.id === p.supervisorId)?.data.name ?? '', to.data.name);
    }
    const project = String(dto.project ?? '').trim();
    if (kind === 'worker' && project && project !== String(p.project ?? '')) { set.project = project; add('المشروع', p.project, project); }
    return { set, changes };
  }

  private hash(kind: Kind, personId: string, c: JobChange) {
    return createHash('sha256').update(JSON.stringify([kind, personId, c.id, Object.keys(c.set).sort().map((k) => [k, c.set[k]]), c.effectiveFrom])).digest('hex').slice(0, 16);
  }

  /** كتابة سجل التغييرات (ومعاه الحقول الجديدة عند التنفيذ) على سجل الشخص */
  private async write(u: AuthUser, collection: string, row: Row, jobChanges: JobChange[], extra: J = {}) {
    const change = { collection, id: row.id, op: 'upsert', baseRev: row.rev, set: { ...extra, jobChanges } } as RecordChangeDto;
    await this.data.sync(u, { changes: [change] }, { trusted: true });
  }

  /** قرار الاعتماد النهائي: التنفيذ عند الموافقة بس، ولو محتوى الطلب هو هو اللي اتبعت */
  private async finish(e: { documentId: string; status: string; actor: AuthUser }) {
    for (const kind of KINDS) {
      const coll = `${kind}s`;
      for (const row of await this.repo.rows(coll)) {
        const list = (row.data.jobChanges as JobChange[] | undefined) ?? [];
        const cur = list.find((c) => c.documentId === e.documentId && c.status === 'pending');
        if (!cur) continue;
        // المحتوى اتغيّر على السجل بعد الإرسال → مابيتنفّذش
        const status = e.status === 'Approved' && !e.documentId.endsWith(`#${this.hash(kind, row.id, cur)}`) ? 'Tampered' : e.status;
        const extra: J = status === 'Approved' ? { ...cur.set } : {};
        if (status === 'Approved' && 'project' in extra) {
          const next = { ...row.data, ...extra };
          stampMembership(row.data, next, cairoTodayIso());
          extra.projectSince = next.projectSince ?? '';
        }
        await this.write(e.actor, coll, row, list.map((c) => (c === cur ? { ...c, status, decidedBy: e.actor.username } : c)), extra);
        return;
      }
    }
  }
}

@ApiTags('v1 person changes')
@ApiBearerAuth()
@Controller('v1/person-changes')
export class PersonChangesController {
  constructor(private readonly svc: PersonChangesService) {}
  @Get() @ApiOperation({ summary: 'بيانات طلب التغيير الوظيفي للشخص وسجله الوظيفي' })
  info(@CurrentUser() u: AuthUser, @Query('kind') kind: Kind, @Query('id') id: string) { return this.svc.info(u, kind, id); }
  @Post() @Idempotent() @ApiOperation({ summary: 'طلب تغيير وظيفي — بيتنفّذ بعد اعتماد رئيس الموارد البشرية' })
  create(@CurrentUser() u: AuthUser, @Body() dto: PersonChangeDto, @Req() req: Request) { return this.svc.request(u, dto, req); }
  @Put('approver') @ApiOperation({ summary: 'تحديد معتمِد التغيير الوظيفي (مدير النظام)' })
  approver(@CurrentUser() u: AuthUser, @Body() dto: ChangeApproverDto, @Req() req: Request) { return this.svc.setApprover(u, dto.userId, req); }
}

@Module({ imports: [ApprovalsModule, DataModule], controllers: [PersonChangesController], providers: [PersonChangesService, PeopleRepository] })
export class PersonChangesModule {}
