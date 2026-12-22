import { NotificationsModule } from '../notifications/notifications.module';
import { NotificationsService } from '../notifications/notifications.service';
import { BadRequestException, Body, ConflictException, ForbiddenException, Controller, Delete, Get, Injectable, Module, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, MaxLength, Min, MinLength } from 'class-validator';
import { randomBytes } from 'crypto';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { DataModule } from '../data/data.module';
import { DataService } from '../data/data.service';
import { isAnyEditor } from '../data/policy';
import { cairoDay } from '../kpis/kpis.service';
import { ProjectsModule } from '../projects/projects.module';
import { ProjectsService } from '../projects/projects.service';

/**
 * «مهامي» (13م.2، DEC-0156 م-6): نفس كارت «مهام كل موظف» وصفحة tasks.my في الواجهة القديمة (follow-center.js، pages-tasks.js).
 * - المهام اليومية في نفس مجموعة `dailyTasks` اللي القديمة بتقرا وتكتب فيها، وبنفس الشكل ({ who, text, date, done, by, at }).
 *   الكتابة من DataService.sync بصلاحيات المستخدم نفسه (collection-pages: قراية للكل، وكتابة لأي حد عنده تعديل)، وكلها في سجل التدقيق.
 * - ق-1: المسؤول يتختار من المستخدمين (whoUserId) أو يتكتب بإيده زي القديمة. «بتاعتي» = مربوطة بحسابي، أو مكتوبة باسمي بالظبط.
 * - ق-2: الكل بيشوف الكل زي القديمة؛ الشاشة بتفتح على «بتاعتي».
 * - الحاجات المعيّنة: المشاريع اللي عليها «مسؤول» (assignedTo) بصلاحيات شاشة المشاريع ونطاقها. العقود والمستخلصات… مع 13م.4.
 */
const COLL = 'dailyTasks';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** حالات «خلصت» في القديمة (follow-center.js doneSet) */
const DONE = ['مكتمل', 'معتمد', 'مدفوع', 'مغلق', 'ملغي', 'مرفوض', 'مسدد', 'منتهي', 'Won', 'Lost', 'completed', 'closed', 'cancelled'];
type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export class MyTasksQuery {
  @ApiPropertyOptional({ description: 'اليوم (افتراضي النهارده بتوقيت القاهرة)' }) @IsOptional() @Matches(DAY, { message: 'التاريخ لازم YYYY-MM-DD' }) date?: string;
  @ApiPropertyOptional({ enum: ['mine', 'all'], description: 'افتراضي «بتاعتي»' }) @IsOptional() @IsIn(['mine', 'all']) scope?: 'mine' | 'all';
  @ApiPropertyOptional({ description: 'اسم مسؤول واحد (مع scope=all)' }) @IsOptional() @IsString() @MaxLength(200) who?: string;
}
export class CreateTaskDto {
  @ApiPropertyOptional({ description: 'مستخدم من القايمة (الاسم بيتاخد منه)' }) @IsOptional() @IsUUID() whoUserId?: string;
  @ApiPropertyOptional({ description: 'اسم مكتوب باليد (لو مفيش whoUserId)' }) @IsOptional() @IsString() @MaxLength(200) who?: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(1000) text: string;
  @ApiProperty() @Matches(DAY, { message: 'التاريخ لازم YYYY-MM-DD' }) date: string;
  @ApiPropertyOptional({ description: '«خلصت» محتاجة صورة أو مستند' }) @IsOptional() @IsBoolean() needProof?: boolean;
}
export class UpdateTaskDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() done?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(1) @MaxLength(1000) text?: string;
  @ApiPropertyOptional({ description: 'المكلَّف بيقول «خلصت» ومستني التأكيد (الملاحظة إلزامية)' }) @IsOptional() @IsBoolean() claim?: boolean;
  @ApiPropertyOptional({ description: 'ملاحظة «خلصت» أو سبب الإرجاع' }) @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

@Injectable()
export class MyTasksService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly data: DataService, private readonly projects: ProjectsService,
    private readonly notifications: NotificationsService) {}

  private today() { return cairoDay(new Date()); }
  private myNames(u: AuthUser) { return new Set([u.name, u.username].map((x) => String(x || '').trim()).filter(Boolean)); }
  private boss(u: AuthUser) { return u.role === 'admin' || !!u.permissions.manageUsers; }
  private gave(u: AuthUser, t: J) { return t.byUserId ? t.byUserId === u.id : this.myNames(u).has(String(t.by || '').trim()); }
  /** مين يقدر إيه: اللي كلّف (أو المدير) يأكّد ويعدّل ويمسح؛ المكلَّف يقول «خلصت» بس */
  private rights(u: AuthUser, t: J) {
    const manage = this.boss(u) || this.gave(u, t);
    return { canManage: manage, canClaim: !manage && this.isMine(u, t) && !t.done && !t.claim };
  }
  private isMine(u: AuthUser, t: J) { return t.whoUserId ? t.whoUserId === u.id : this.myNames(u).has(String(t.who || '').trim()); }

  private async rows(): Promise<J[]> {
    const rs: { id: string; data: J; rev: number }[] = await this.ds.query(`SELECT id, data, rev FROM records WHERE collection = $1 AND deleted_at IS NULL`, [COLL]);
    return rs.map((r) => ({ ...r.data, id: r.id, rev: r.rev }));
  }
  private async one(id: string): Promise<J> {
    const [r] = await this.ds.query(`SELECT id, data, rev FROM records WHERE collection = $1 AND id = $2 AND deleted_at IS NULL`, [COLL, id]);
    if (!r) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المهمة مش موجودة' });
    return { ...r.data, id: r.id, rev: r.rev };
  }
  private async users(): Promise<{ id: string; name: string }[]> {
    const rs: { id: string; name: string; username: string }[] = await this.ds.query(`SELECT id, name, username FROM users WHERE active ORDER BY name, username`);
    return rs.map((r) => ({ id: r.id, name: r.name || r.username }));
  }
  private async followUps(u: AuthUser): Promise<J[]> {
    // من غير مسؤول: بتظهر لرئيس القسم هو يوزّعها
    const heads: { data: J }[] = await this.ds.query(`SELECT data FROM records WHERE collection = 'followDepts' AND deleted_at IS NULL AND data->>'head' = 'true'`);
    const rs: { id: string; data: J }[] = await this.ds.query(`SELECT id, data FROM records WHERE collection = 'followUps' AND deleted_at IS NULL`);
    return rs.map((r) => r.data).map((f): J => ({ ...f, head: f.ownerUserId ? null : heads.find((h) => h.data.dept === f.dept)?.data })).filter((f) => (f.ownerUserId || f.head) && f.status !== 'done').map((f) => ({
      kind: 'متابعة', id: f.id, code: '', title: `${f.title}: ${f.subject}${f.extra ? ' — ' + f.extra : ''}`, status: '', stage: f.due || f.date ? `الميعاد ${f.due || f.date}` : '',
      assignedTo: f.owner || 'رئيس القسم', ownerUserId: f.ownerUserId || f.head.userId, forMe: !f.ownerUserId && f.head.userId === u.id, customerName: '', done: false, path: '/section/tasks',
    }));
  }
  /** المشاريع اللي عليها «مسؤول»، بصلاحيات شاشة المشاريع ونطاقها (اللي مالوش المشاريع مابيشوفهاش) */
  private async assigned(u: AuthUser): Promise<J[]> {
    if (!u.permissions.pages.projects?.view) return [];
    const r = (await this.projects.list(u, {} as never)) as { rows: J[] };
    return r.rows.filter((p) => String(p.assignedTo || '').trim()).map((p) => ({
      kind: 'مشروع', id: p.id, code: p.code || '', title: p.name || p.code || p.id, status: p.status || '', stage: p.stage || '',
      assignedTo: String(p.assignedTo).trim(), customerName: p.customerName || p.customer || '', done: DONE.includes(String(p.status || '')), path: '/projects',
    }));
  }

  /** خطوات مسار المشروع اللي المسؤول عنها متحدد في تفاصيل الخطوة */
  private async pathSteps(u: AuthUser): Promise<J[]> {
    return (await this.projects.pathTasks(u)).map((x) => ({
      kind: 'خطوة مسار', id: `${x.projectId}:${x.key}`, code: x.code, title: `${x.label} — ${x.project}`, status: '',
      stage: x.status === 'review' ? 'مستنية اعتماد المدير' : x.status === 'late' ? `متأخرة — ميعادها ${x.dueDate}` : x.dueDate ? `الميعاد ${x.dueDate}` : x.status === 'in_progress' ? 'قيد التنفيذ' : 'لم تبدأ',
      assignedTo: x.responsible, customerName: '', done: false, path: `/projects/${x.projectId}`,
    }));
  }

  async list(u: AuthUser, q: MyTasksQuery) {
    const date = q.date || this.today();
    const scope = q.scope || 'mine';
    const [all, users, projects, steps] = await Promise.all([this.rows(), this.users(), this.assigned(u), this.pathSteps(u)]);
    const items = [...projects, ...steps];
    const mineItem = (t: J) => this.myNames(u).has(t.assignedTo);
    const today = this.today();
    const late = (t: J) => (!t.done && String(t.date) < today ? Math.round((Date.parse(today) - Date.parse(t.date)) / 86400000) : 0);
    const withLate = (t: J): J => (late(t) ? { ...t, lateDays: late(t) } : t);
    // المهمة اللي ما خلصتش بتفضل ظاهرة في النهارده لحد ما تتعلّم «خلصت»
    const day: J[] = all.filter((t) => t.date === date || (date === today && late(t) > 0)).map((t) => ({ ...withLate(t), mine: this.isMine(u, t), ...this.rights(u, t) }));
    // «كلّفت بيها»: اللي كتبته لغيري — المفتوح كله، واللي خلص من تاريخ آخر أسبوع
    const weekAgo = new Date(Date.parse(today) - 7 * 86400000).toISOString().slice(0, 10);
    const given = all.filter((t) => (t.byUserId ? t.byUserId === u.id : this.myNames(u).has(String(t.by || '').trim())) && !this.isMine(u, t) && (!t.done || String(t.date) >= weekAgo))
      .map((t): J => ({ ...withLate(t), ...this.rights(u, t) })).sort((a, b) => Number(!!a.done) - Number(!!b.done) || String(a.date).localeCompare(String(b.date)));
    // متابعات المواعيد المكلّف بيها حد (كلّفها من مركز المواعيد) — بتفضل لحد ما تتعلّم «خلصت»
    const follow = await this.followUps(u);
    const its: J[] = [...items, ...follow].map((t) => ({ ...t, mine: t.kind === 'متابعة' ? t.forMe === true || t.ownerUserId === u.id : t.ownerUserId ? t.ownerUserId === u.id : mineItem(t) }));
    const people = [...new Set([...day.map((t) => String(t.who || '').trim() || 'بدون اسم'), ...its.map((t) => t.assignedTo)])].sort((a, b) => a.localeCompare(b, 'ar'));
    const pick = (xs: J[], name: (t: J) => string) => (scope === 'mine' ? xs.filter((t) => t.mine) : q.who ? xs.filter((t) => name(t) === q.who) : xs);
    const daily = pick(day, (t) => String(t.who || '').trim() || 'بدون اسم').sort((a, b) => Number(!!a.done) - Number(!!b.done) || String(b.at || '').localeCompare(String(a.at || '')));
    const assigned = pick(its, (t) => t.assignedTo).sort((a, b) => Number(a.done) - Number(b.done));
    const mineOpen = day.filter((t) => t.mine && !t.done).length + its.filter((t) => t.mine && !t.done).length;
    return {
      today: this.today(), date, scope, who: q.who || '', me: { id: u.id, name: u.name || u.username }, users, people,
      counts: { daily: day.length, open: day.filter((t) => !t.done).length, assigned: its.length, people: people.length, mineOpen },
      daily, assigned, given,
    };
  }

  /** نفس قاعدة dailyTasks في collection-pages (write: anyEditor) — قبل أي تحقق تاني، عشان اللي مالوش تعديل ياخد 403 على طول */
  private assertEditor(u: AuthUser) {
    if (!isAnyEditor(u)) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'مالكش صلاحية تكتب مهام' });
  }

  private async write(u: AuthUser, change: J, trusted = false) {
    const res = await this.data.sync(u, { changes: [change] } as never, { trusted });
    if (res.conflicts.length) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'المهمة اتعدّلت من حد تاني — حدّث الصفحة' });
    return res;
  }

  async create(u: AuthUser, dto: CreateTaskDto) {
    this.assertEditor(u);
    let who = String(dto.who || '').trim();
    if (dto.whoUserId) {
      const usr = (await this.users()).find((x) => x.id === dto.whoUserId);
      if (!usr) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المستخدم مش موجود أو موقوف' });
      who = usr.name;
    }
    const text = dto.text.trim();
    if (!who || !text) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'اكتب اسم الموظف والمهمة' });
    const id = 'dt_' + Date.now().toString(36) + randomBytes(3).toString('hex');
    const set: J = { id, who, text, date: dto.date, done: false, by: u.name || u.username, byUserId: u.id, at: new Date().toISOString() };
    if (dto.whoUserId) set.whoUserId = dto.whoUserId;
    if (dto.needProof) set.needProof = true;
    await this.write(u, { collection: COLL, id, op: 'upsert', baseRev: 0, set });
    if (dto.whoUserId && dto.whoUserId !== u.id) await this.notifications.notify([{ userId: dto.whoUserId, kind: 'task', title: `مهمة جديدة من ${set.by}`, body: text, entity: 'dailyTasks', entityId: id }]);
    return this.one(id);
  }

  /** 403 قبل 404: اللي مالوش أي علاقة بالمهمة ومالوش تعديل مايعرفش هي موجودة ولا لأ */
  private async owned(u: AuthUser, id: string): Promise<J> {
    const cur = await this.one(id).catch((e) => { this.assertEditor(u); throw e; });
    if (!this.boss(u) && !this.gave(u, cur) && !this.isMine(u, cur)) this.deny();
    return cur;
  }
  private deny(): never { throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'دي مش من صلاحياتك على المهمة دي' }); }
  private stale(cur: J, rev: number) { if (rev !== cur.rev) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'المهمة اتعدّلت من حد تاني — حدّث الصفحة' }); }
  private bad(code: string, message: string): never { throw new BadRequestException({ statusCode: 400, code, message }); }

  async update(u: AuthUser, id: string, dto: UpdateTaskDto) {
    const cur = await this.owned(u, id);
    const manage = this.boss(u) || this.gave(u, cur);
    if (!manage && (dto.text !== undefined || dto.done !== undefined)) this.deny();
    // صارم: أي نسخة قديمة مرفوضة (حتى لو حقل تاني اللي اتغيّر)، عشان محدش يعلّم «خلصت» على مهمة اتعدّلت قدامه
    this.stale(cur, dto.rev);
    const set: J = {}, unset: string[] = [], note = String(dto.note || '').trim(), me = u.name || u.username;
    const notes: { userId?: string; title: string }[] = [];
    if (dto.claim && !cur.done) {
      if (!note) this.bad('NOTE_REQUIRED', 'اكتب إنت عملت إيه');
      if (cur.needProof) {
        const [{ n }] = await this.ds.query(`SELECT count(*)::int AS n FROM attachments WHERE owner_collection = $1 AND owner_id = $2 AND deleted_at IS NULL`, [COLL, id]);
        if (!n) this.bad('PROOF_REQUIRED', 'المهمة دي محتاجة صورة أو مستند');
      }
      set.claim = { by: me, byUserId: u.id, at: new Date().toISOString(), note };
      if (cur.returned) unset.push('returned');
      notes.push({ userId: cur.byUserId, title: `${me} بيقول خلّص — مستنية تأكيدك` });
    }
    if (dto.done !== undefined && dto.done !== !!cur.done) {
      set.done = dto.done;
      if (dto.done) notes.push({ userId: cur.whoUserId, title: `${me} أكّد إن مهمتك خلصت` });
    }
    // إرجاع «خلصت» (أو إعادة فتح) للمكلَّف بالسبب
    if (dto.done === false && (cur.claim || cur.done)) {
      if (cur.claim) { if (!note) this.bad('NOTE_REQUIRED', 'اكتب سبب الإرجاع'); unset.push('claim'); }
      if (note) set.returned = note;
      notes.push({ userId: cur.whoUserId, title: `${me} رجّعلك المهمة${note ? ': ' + note : ''}` });
    }
    if (dto.text !== undefined && dto.text.trim() && dto.text.trim() !== cur.text) set.text = dto.text.trim();
    if (!Object.keys(set).length && !unset.length) return { ...cur, ...this.rights(u, cur) };
    // الصلاحية اتفحصت فوق (المكلَّف ممكن يكون «عرض فقط»)
    await this.write(u, { collection: COLL, id, op: 'upsert', baseRev: dto.rev, set, ...(unset.length ? { unset } : {}) }, true);
    await this.notifications.notify(notes.filter((x) => x.userId && x.userId !== u.id).map((x) => ({ userId: x.userId!, kind: 'task', title: x.title, body: cur.text, entity: 'dailyTasks', entityId: id })));
    const next = await this.one(id);
    return { ...next, ...this.rights(u, next) };
  }

  async remove(u: AuthUser, id: string, rev: number) {
    const cur = await this.owned(u, id);
    if (!this.boss(u) && !this.gave(u, cur)) this.deny();
    this.stale(cur, rev);
    await this.write(u, { collection: COLL, id, op: 'delete', baseRev: rev }, true);
    return { ok: true };
  }
}

@ApiTags('v1 my-tasks')
@ApiBearerAuth()
@Controller('v1/my-tasks')
export class MyTasksController {
  constructor(private readonly svc: MyTasksService) {}
  @Get() @ApiOperation({ summary: '«مهامي»: المهام اليومية لليوم، والحاجات المعيّنة (المشاريع)، بتاعتي أو الكل' })
  list(@CurrentUser() u: AuthUser, @Query() q: MyTasksQuery) { return this.svc.list(u, q); }
  @Post() @ApiOperation({ summary: 'مهمة يومية جديدة لشخص في يوم (نفس dailyTasks في القديمة)' })
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateTaskDto) { return this.svc.create(u, dto); }
  @Patch(':id') @ApiOperation({ summary: 'تعليم «خلصت» أو تعديل النص (برقم النسخة)' })
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateTaskDto) { return this.svc.update(u, id, dto); }
  @Delete(':id') @ApiOperation({ summary: 'حذف مهمة يومية (برقم النسخة)' })
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string, @Query('rev') rev: string) { return this.svc.remove(u, id, Number(rev) || 0); }
}

@Module({ imports: [DataModule, ProjectsModule, NotificationsModule], controllers: [MyTasksController], providers: [MyTasksService] })
export class MyTasksModule {}
