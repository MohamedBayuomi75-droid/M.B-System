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
}
export class UpdateTaskDto {
  @ApiProperty() @IsInt() @Min(1) rev: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() done?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(1) @MaxLength(1000) text?: string;
}

@Injectable()
export class MyTasksService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly data: DataService, private readonly projects: ProjectsService) {}

  private today() { return cairoDay(new Date()); }
  private myNames(u: AuthUser) { return new Set([u.name, u.username].map((x) => String(x || '').trim()).filter(Boolean)); }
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
  /** المشاريع اللي عليها «مسؤول»، بصلاحيات شاشة المشاريع ونطاقها (اللي مالوش المشاريع مابيشوفهاش) */
  private async assigned(u: AuthUser): Promise<J[]> {
    if (!u.permissions.pages.projects?.view) return [];
    const r = (await this.projects.list(u, {} as never)) as { rows: J[] };
    return r.rows.filter((p) => String(p.assignedTo || '').trim()).map((p) => ({
      kind: 'مشروع', id: p.id, code: p.code || '', title: p.name || p.code || p.id, status: p.status || '', stage: p.stage || '',
      assignedTo: String(p.assignedTo).trim(), customerName: p.customerName || p.customer || '', done: DONE.includes(String(p.status || '')), path: '/projects',
    }));
  }

  async list(u: AuthUser, q: MyTasksQuery) {
    const date = q.date || this.today();
    const scope = q.scope || 'mine';
    const [all, users, items] = await Promise.all([this.rows(), this.users(), this.assigned(u)]);
    const mineItem = (t: J) => this.myNames(u).has(t.assignedTo);
    const day: J[] = all.filter((t) => t.date === date).map((t) => ({ ...t, mine: this.isMine(u, t) }));
    const its: J[] = items.map((t) => ({ ...t, mine: mineItem(t) }));
    const people = [...new Set([...day.map((t) => String(t.who || '').trim() || 'بدون اسم'), ...its.map((t) => t.assignedTo)])].sort((a, b) => a.localeCompare(b, 'ar'));
    const pick = (xs: J[], name: (t: J) => string) => (scope === 'mine' ? xs.filter((t) => t.mine) : q.who ? xs.filter((t) => name(t) === q.who) : xs);
    const daily = pick(day, (t) => String(t.who || '').trim() || 'بدون اسم').sort((a, b) => Number(!!a.done) - Number(!!b.done) || String(b.at || '').localeCompare(String(a.at || '')));
    const assigned = pick(its, (t) => t.assignedTo).sort((a, b) => Number(a.done) - Number(b.done));
    const mineOpen = day.filter((t) => t.mine && !t.done).length + its.filter((t) => t.mine && !t.done).length;
    return {
      today: this.today(), date, scope, who: q.who || '', me: { id: u.id, name: u.name || u.username }, users, people,
      counts: { daily: day.length, open: day.filter((t) => !t.done).length, assigned: its.length, people: people.length, mineOpen },
      daily, assigned,
    };
  }

  /** نفس قاعدة dailyTasks في collection-pages (write: anyEditor) — قبل أي تحقق تاني، عشان اللي مالوش تعديل ياخد 403 على طول */
  private assertEditor(u: AuthUser) {
    if (!isAnyEditor(u)) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'مالكش صلاحية تكتب مهام' });
  }

  private async write(u: AuthUser, change: J) {
    const res = await this.data.sync(u, { changes: [change] } as never);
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
    const set: J = { id, who, text, date: dto.date, done: false, by: u.name || u.username, at: new Date().toISOString() };
    if (dto.whoUserId) set.whoUserId = dto.whoUserId;
    await this.write(u, { collection: COLL, id, op: 'upsert', baseRev: 0, set });
    return this.one(id);
  }

  async update(u: AuthUser, id: string, dto: UpdateTaskDto) {
    this.assertEditor(u);
    const cur = await this.one(id);
    // صارم: أي نسخة قديمة مرفوضة (حتى لو حقل تاني اللي اتغيّر)، عشان محدش يعلّم «خلصت» على مهمة اتعدّلت قدامه
    if (dto.rev !== cur.rev) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'المهمة اتعدّلت من حد تاني — حدّث الصفحة' });
    const set: J = {};
    if (dto.done !== undefined && dto.done !== !!cur.done) set.done = dto.done;
    if (dto.text !== undefined && dto.text.trim() !== cur.text) set.text = dto.text.trim();
    if (!Object.keys(set).length) return cur;
    await this.write(u, { collection: COLL, id, op: 'upsert', baseRev: dto.rev, set });
    return this.one(id);
  }

  async remove(u: AuthUser, id: string, rev: number) {
    this.assertEditor(u);
    const cur = await this.one(id);
    if (rev !== cur.rev) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'المهمة اتعدّلت من حد تاني — حدّث الصفحة' });
    await this.write(u, { collection: COLL, id, op: 'delete', baseRev: rev });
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

@Module({ imports: [DataModule, ProjectsModule], controllers: [MyTasksController], providers: [MyTasksService] })
export class MyTasksModule {}
