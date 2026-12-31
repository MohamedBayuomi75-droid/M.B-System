import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { randomBytes } from 'crypto';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { CurrentUser } from '../authz/decorators';
import { sharedRows } from '../common/coalesce';
import { docSoonDays } from '../common/alert-periods';
import { workDaysAt } from '../common/work-rules';
import { DataModule } from '../data/data.module';
import { DataService } from '../data/data.service';
import { canRead, inProjectScope } from '../data/policy';
import { DuesModule } from '../dues/dues.module';
import { expenseAmount } from '../dues/dues-rules';
import { DuesService } from '../dues/dues.service';
import { toInt } from '../dailies/dailies-rules';
import { LeavesModule } from '../leaves/leaves.module';
import { LeavesService } from '../leaves/leaves.service';
import { cairoTodayIso } from '../parties/parties.service';
import { PeopleModule } from '../people/people.module';
import { PeopleService } from '../people/people.service';
import { WorkersModule } from '../workers/workers.module';
import { WorkersService } from '../workers/workers.service';
import { Ctx, deptName, EMPLOYEE_STATUS, J, notesIssues, personAge, supName } from '../workers/worker-rules';
import { hrHomeCards, notesLogOf, periodRange, personDocsList, PERIODS, PKind } from './person-page-rules';

/**
 * 13م.4أ (DEC-0156 م-2): صفحة الشخص (pages-person-detail.js) ولوحات الموارد البشرية (boards.js renderHrHomePage).
 * - **مفيش جداول جديدة (ق-2):** البيانات من نفس السجلات. الملاحظات اليدوية (notesLog + notes) والتنبيهات المخفاة (dismissedNotes)
 *   بتتكتب في سجل الشخص نفسه من DataService.sync بصلاحية تعديل صفحته ونطاق مشروعه، ومع الـ rev، وكله في سجل التدقيق.
 * - البيانات من نفس خدمة القايمة (الصلاحية، والنطاق، والأجور المحمية B-48)، والحساب المالي من خدمة المستحقات بنفس صفوفها
 *   (DEC-0129)، وبيظهر بس لو المستخدم شايف المستحقات.
 */
const COLL: Record<PKind, string> = { worker: 'workers', supervisor: 'supervisors', driver: 'drivers', employee: 'employees' };
const LABEL: Record<PKind, string> = { worker: 'عامل', supervisor: 'مشرف', driver: 'سائق', employee: 'موظف' };
const KINDS = Object.keys(COLL) as PKind[];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const uid = () => `id_${Date.now().toString(36)}${randomBytes(4).toString('hex').slice(0, 7)}`;

export class PersonPageQuery {
  @ApiPropertyOptional({ enum: PERIODS, description: 'فترة الحساب المالي (افتراضي الشهر الحالي، بتوقيت القاهرة)' }) @IsOptional() @IsIn(PERIODS) period?: (typeof PERIODS)[number];
  @ApiPropertyOptional() @IsOptional() @Matches(DAY, { message: 'التاريخ لازم YYYY-MM-DD' }) from?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DAY, { message: 'التاريخ لازم YYYY-MM-DD' }) to?: string;
}
export class PersonNoteDto {
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(2000) text: string;
}

@Injectable()
export class PersonPageService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly data: DataService, private readonly workers: WorkersService,
    private readonly people: PeopleService, private readonly dues: DuesService, private readonly leaves: LeavesService) {}

  /** النوع؛ ولو مش معروف: 403 لو المستخدم مالوش صلاحية على أي نوع (القراية أو التعديل)، وإلا 404 — مايكشفش حاجة لحد مالوش صلاحية */
  private kindOf(u: AuthUser, k: string, write = false): PKind {
    if (KINDS.includes(k as PKind)) return k as PKind;
    const any = KINDS.some((x) => (write ? hasPagePermission(u.permissions, COLL[x], 'edit') : canRead(u, COLL[x])));
    if (!any) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'ليس لديك صلاحية' });
    throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'نوع غير معروف' });
  }
  private async ctx(): Promise<Ctx> {
    const doc = async (key: string) => { const [r] = await this.ds.query(`SELECT data FROM docs WHERE key = $1`, [key]); return r?.data && typeof r.data === 'object' ? r.data : {}; };
    const flat = async (c: string) => (await sharedRows(this.ds, c)).map((r) => ({ ...r.data, id: r.id }));
    const [departments, supervisors, leaves, personDocuments, settings, reqDocs, reqEmpty] = await Promise.all([
      flat('departments'), flat('supervisors'), flat('leaves'), flat('personDocuments'), doc('settings'), doc('requiredDocsByKind'), doc('requiredDocsEmpty')]);
    return { today: cairoTodayIso(), soonDays: docSoonDays(settings as Record<string, unknown>), departments, supervisors, leaves, personDocuments,
      requiredDocsByKind: reqDocs as Record<string, J[]>, requiredDocsEmpty: reqEmpty as Record<string, boolean>, workDaysPerMonth: workDaysAt(settings as Record<string, unknown>, cairoTodayIso()) };
  }
  /** السجل بنفس قراية صفحة القايمة: الصلاحية والنطاق والحقول المحمية */
  private record(kind: PKind, u: AuthUser, id: string): Promise<J> {
    return kind === 'worker' ? this.workers.get(u, id) : this.people.get(kind, u, id);
  }

  async page(u: AuthUser, k: string, id: string, q: PersonPageQuery) {
    const kind = this.kindOf(u, k);
    const [p, c] = await Promise.all([this.record(kind, u, id), this.ctx()]);
    const { events: _e, ...rec } = p; // eslint-disable-line @typescript-eslint/no-unused-vars
    const range = periodRange(q.period || 'month', cairoTodayIso(), q.from, q.to);
    if (range.from && range.to && range.from > range.to) throw new BadRequestException({ statusCode: 400, code: 'BAD_RANGE', message: 'تاريخ البداية بعد النهاية' });
    const acc = this.dues.canViewAccount(u) ? await this.dues.personAccount(u, kind, id, range.from || undefined, range.to || undefined) : null;
    const finance = acc && (({ expenses_, costs_, payments_, ...rest }) => ({
      ...rest,
      expensesList: expenses_.map((e) => ({ id: e.id, date: e.date || '', item: e.item || e.category || e.type || 'مصروف', project: e.project || '', amount: expenseAmount(e) })),
      costsList: costs_.map((x) => ({ id: x.id, date: x.date || '', item: x.item || 'تكلفة', project: x.project || '', amount: toInt(x.amount) })),
      payments: payments_.map((x) => ({ id: x.id, date: x.date || '', item: `${x.payCategory || x.reason || 'صرف'}${x.chequeBounced ? ' — شيك مرتد' : ''}`, notes: x.notes || '', amount: toInt(x.amount) })),
    }))(acc);
    const leaveBalance = kind === 'employee' && (canRead(u, 'employees') || canRead(u, 'leaves')) ? ((await this.leaves.balances(u, [id])).balances[id] ?? null) : null;
    const status = EMPLOYEE_STATUS.find((s) => s.code === rec.status);
    return {
      kind, kindLabel: LABEL[kind], today: c.today, person: rec,
      view: {
        departmentName: deptName(c, rec.departmentId || rec.categoryId), supervisorName: rec.supervisorId ? supName(c, rec.supervisorId) : '',
        statusLabel: status ? status.label : rec.status || 'نشط', age: personAge(rec, c.today),
      },
      issues: notesIssues(c, rec, kind), dismissed: Array.isArray(rec.dismissedNotes) ? rec.dismissedNotes.map(String) : [], notesLog: notesLogOf(rec),
      documents: personDocsList(canRead(u, 'personDocuments') ? c.personDocuments : [], rec), leaveBalance,
      range, finance,
      can: { edit: hasPagePermission(u.permissions, COLL[kind], 'edit'), pay: this.dues.canViewAccount(u) && hasPagePermission(u.permissions, 'workerDues', 'add') },
    };
  }

  /** كتابة على سجل الشخص نفسه: بنفس الـ rev اللي اتقرا (تعديل من حد تاني في النص = 409)، وبصلاحيات /api/sync */
  private async write(u: AuthUser, kind: PKind, id: string, make: (p: J) => J | null) {
    if (!hasPagePermission(u.permissions, COLL[kind], 'edit')) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: `🔒 ماعندكش صلاحية تعديل بيانات ال${LABEL[kind]}` });
    const p = await this.record(kind, u, id);
    const set = make(p);
    if (!set) return { ok: true, changed: false };
    const res = await this.data.sync(u, { changes: [{ collection: COLL[kind], id, op: 'upsert', baseRev: p.rev, set } as never] });
    if (res.conflicts?.length) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'السجل اتعدّل من حد تاني — حدّث الصفحة' });
    return { ok: true, changed: true };
  }
  /** «حفظ» ملاحظة يدوية (btnPersonDetSaveNote): notesLog + notes = النصوص سطر سطر. الملاحظة القديمة (notes من غير notesLog) بتفضل أول سطر */
  addNote(u: AuthUser, k: string, id: string, text: string) {
    const t = String(text || '').trim();
    if (!t) throw new BadRequestException({ statusCode: 400, code: 'EMPTY', message: 'اكتب ملاحظة' });
    return this.write(u, this.kindOf(u, k, true), id, (p) => {
      const log = [...notesLogOf(p), { id: uid(), text: t, at: new Date().toISOString() }];
      return { notesLog: log, notes: log.map((n) => n.text).join('\n') };
    });
  }
  deleteNote(u: AuthUser, k: string, id: string, nid: string) {
    return this.write(u, this.kindOf(u, k, true), id, (p) => {
      const cur = notesLogOf(p);
      const log = cur.filter((n) => n.id !== nid);
      if (log.length === cur.length) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'الملاحظة مش موجودة' });
      return { notesLog: log, notes: log.map((n) => n.text).join('\n') };
    });
  }
  /** «إخفاء» تنبيه: لازم يكون من تنبيهات البرنامج الحالية (زي القديمة: بالنص من القايمة) */
  async dismiss(u: AuthUser, k: string, id: string, text: string) {
    const kind = this.kindOf(u, k, true);
    const c = await this.ctx();
    return this.write(u, kind, id, (p) => {
      const t = String(text || '').trim();
      if (!notesIssues(c, p, kind).includes(t)) throw new BadRequestException({ statusCode: 400, code: 'NOT_AN_ISSUE', message: 'تعذر إخفاء التنبيه' });
      const cur: string[] = Array.isArray(p.dismissedNotes) ? p.dismissedNotes.map(String) : [];
      return cur.includes(t) ? null : { dismissedNotes: [...cur, t] };
    });
  }
  /** «إظهار» تنبيه مخفي */
  restore(u: AuthUser, k: string, id: string, text: string) {
    return this.write(u, this.kindOf(u, k, true), id, (p) => {
      const cur: string[] = Array.isArray(p.dismissedNotes) ? p.dismissedNotes.map(String) : [];
      const i = cur.indexOf(String(text || '').trim());
      if (i < 0) return null;
      return { dismissedNotes: cur.filter((_x, j) => j !== i) };
    });
  }

  /** لوحات الموارد البشرية (renderHrHomePage): كارت لكل مجموعة يقدر يقراها، بأقسامها وعدد كل قسم، في نطاق مشاريعه */
  async hrHome(u: AuthUser) {
    const c = await this.ctx();
    const read = async (coll: string) => (canRead(u, coll) ? (await sharedRows(this.ds, coll)).filter((r) => inProjectScope(u, coll, { ...r.data, id: r.id })).map((r) => ({ ...r.data, id: r.id })) : null);
    const colls = ['employees', 'supervisors', 'workers', 'drivers', 'equipment', 'attendance', 'workerAttendance', 'leaves', 'performanceReviews'];
    const lists = Object.fromEntries(await Promise.all(colls.map(async (k) => [k, await read(k)] as const)));
    const cards = hrHomeCards(c.departments, lists);
    if (!cards.length) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'ليس لديك صلاحية على الموارد البشرية' });
    return { cards };
  }
}

@ApiTags('v1 person-page')
@ApiBearerAuth()
@Controller('v1')
export class PersonPageController {
  constructor(private readonly svc: PersonPageService) {}
  @Get('hr-home') @ApiOperation({ summary: 'لوحات الموارد البشرية: كارت لكل صفحة بعددها، وأقسام الأشخاص والمعدات بعدد كل قسم (renderHrHomePage)' })
  hrHome(@CurrentUser() u: AuthUser) { return this.svc.hrHome(u); }
  @Get('person-page/:kind/:id') @ApiOperation({ summary: 'صفحة الشخص (عامل/مشرف/سائق/موظف): البيانات، والتنبيهات والملاحظات، والمستندات، والحساب المالي للفترة' })
  page(@CurrentUser() u: AuthUser, @Param('kind') kind: string, @Param('id') id: string, @Query() q: PersonPageQuery) { return this.svc.page(u, kind, id, q); }
  @Post('person-page/:kind/:id/notes') @ApiOperation({ summary: 'إضافة ملاحظة يدوية (notesLog)' })
  addNote(@CurrentUser() u: AuthUser, @Param('kind') kind: string, @Param('id') id: string, @Body() dto: PersonNoteDto) { return this.svc.addNote(u, kind, id, dto.text); }
  @Delete('person-page/:kind/:id/notes/:nid') @ApiOperation({ summary: 'حذف ملاحظة يدوية' })
  deleteNote(@CurrentUser() u: AuthUser, @Param('kind') kind: string, @Param('id') id: string, @Param('nid') nid: string) { return this.svc.deleteNote(u, kind, id, nid); }
  @Post('person-page/:kind/:id/dismiss') @ApiOperation({ summary: 'إخفاء تنبيه من تنبيهات البرنامج (dismissedNotes)' })
  dismiss(@CurrentUser() u: AuthUser, @Param('kind') kind: string, @Param('id') id: string, @Body() dto: PersonNoteDto) { return this.svc.dismiss(u, kind, id, dto.text); }
  @Post('person-page/:kind/:id/restore') @ApiOperation({ summary: 'إظهار تنبيه مخفي' })
  restore(@CurrentUser() u: AuthUser, @Param('kind') kind: string, @Param('id') id: string, @Body() dto: PersonNoteDto) { return this.svc.restore(u, kind, id, dto.text); }
}

@Module({ imports: [DataModule, WorkersModule, PeopleModule, DuesModule, LeavesModule], controllers: [PersonPageController], providers: [PersonPageService] })
export class PersonPageModule {}
