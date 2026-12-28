import { NotificationsService } from '../notifications/notifications.service';
import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Injectable, NotFoundException, Put, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { AnyViewGuard } from './tasks.guards';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, MaxLength, Min, ValidateIf } from 'class-validator';
import { createHash } from 'crypto';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePerms } from '../authz/decorators';
import { hasPagePermission } from '../authz/effective-permissions';
import { DataService } from '../data/data.service';
import { AlertsService } from '../kpis/alerts.service';
import { KpisService } from '../kpis/kpis.service';
import { UsersService } from '../users/users.service';

/**
 * متابعة المواعيد (زي النموذج): لكل موعد/تنبيه مسؤول وأولوية وميعاد مهمة وتعليمات وحالة وسجل.
 * - التخزين في مجموعة `followUps` (write: none) — الكتابة من هنا بس، وكل تغيير بيتسجل في سجل التدقيق.
 * - «يوزّع» (مسؤول/أولوية/ميعاد/تعليمات): المدير، أو اللي عنده «تعديل» على صفحة نوع الموعد وشايف الموعد نفسه.
 * - «الحالة والملاحظة»: اللي يوزّع، أو المسؤول المكلّف (حتى لو مالوش صفحة الموعد).
 * - الأقسام زي النموذج: `followDepts` (سجل لكل مستخدم { userId, dept, head }) يحدده المدير. رئيس القسم يوزّع مواعيد قسمه على أعضائه.
 */
const COLL = 'followUps';
const COLL_D = 'followDepts';
const DEPTS: Record<string, string> = { eng: 'المشاريع', sales: 'العملاء والعقود', fin: 'الإدارة المالية', acc: 'الحسابات', store: 'المخازن', hr: 'الموارد البشرية', fleet: 'الحركة والمعدات', safety: 'السلامة' };
/** القسم الافتراضي لكل نوع موعد (المدير يقدر يغيّره) */
const RULE_DEPT: Record<string, string> = {
  budget: 'fin', 'supplier-age': 'acc', approval: 'fin', 'project-steps': 'eng', 'project-end': 'eng', 'field-item': 'safety', 'person-doc': 'hr', 'equip-doc': 'fleet', 'stock-min': 'store', 'cheque-due': 'acc',
  'document:CO': 'fin', 'document:PRJ': 'eng', 'document:ACC': 'acc', 'document:SUP': 'store', 'document:SUB': 'eng', 'document:EQP': 'fleet', 'document:HR': 'hr', 'document:CLI': 'sales', 'document:HSE': 'safety',
};
const deptOfKey = (key: string) => RULE_DEPT[prefixOf(key)] ?? RULE_DEPT[key.split(':')[0]] ?? 'eng';
type Member = { userId: string; dept: string; head: boolean; rev: number };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const STATUS: Record<string, string> = { todo: 'لسه', doing: 'شغال فيها', done: 'خلصت', review: 'مستنية تأكيد' };
const PRIO: Record<string, string> = { urgent: 'عاجل', high: 'مهم', normal: 'عادي' };
/** بادئة مفتاح الموعد → الصفحة اللي «تعديل» عليها يخوّل التوزيع (approval للمدير بس) */
const RULE_PAGE: Record<string, string> = {
  budget: 'projects', 'project-steps': 'projects', 'project-end': 'projects', 'supplier-age': 'ledger.invoices',
  'field-item': 'safety.items', 'equip-doc': 'equipment', 'stock-min': 'warehouses.home', 'cheque-due': 'gl.treasury',
  'person-doc:employees': 'employees', 'person-doc:workers': 'workers', 'person-doc:supervisors': 'supervisors', 'person-doc:drivers': 'drivers',
  // مستندات الأرشيف بقسم المستند (بادئة رقمه)
  'document:CO': 'company.docs', 'document:PRJ': 'projects', 'document:ACC': 'gl.journals', 'document:SUP': 'warehouses.home', 'document:SUB': 'subcontractors.home', 'document:EQP': 'equipment', 'document:HR': 'employees',
  'document:CLI': 'clients.contracts', 'document:HSE': 'safety.items',
};
const prefixOf = (key: string) => { const p = key.split(':'); return p[0] === 'person-doc' || p[0] === 'document' ? `${p[0]}:${p[1]}` : p[0]; };
const isDocument = (key: string) => key.startsWith('document:');
const idOf = (key: string) => 'fu_' + createHash('sha1').update(key).digest('hex').slice(0, 24);
const forbidden = () => new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 مالكش صلاحية على متابعة الموعد ده' });
type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export class SaveMemberDto {
  @ApiProperty() @IsUUID() userId: string;
  @ApiProperty({ enum: ['', ...Object.keys(DEPTS)], description: 'فاضي = من غير قسم' }) @IsIn(['', ...Object.keys(DEPTS)]) dept: string;
  @ApiProperty() @IsBoolean() head: boolean;
}

export class SaveFollowUpDto {
  @ApiProperty({ example: 'project-end:p1' }) @IsString() @MaxLength(300) key: string;
  @ApiProperty({ description: '0 لأول حفظ' }) @IsInt() @Min(0) rev: number;
  @ApiPropertyOptional({ enum: Object.keys(DEPTS), description: 'المدير بس' }) @IsOptional() @IsIn(Object.keys(DEPTS)) dept?: string;
  @ApiPropertyOptional({ description: 'فاضي = من غير مسؤول محدد' }) @IsOptional() @ValidateIf((o) => o.ownerUserId !== '') @IsUUID() ownerUserId?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() needProof?: boolean;
  @ApiPropertyOptional({ enum: Object.keys(PRIO) }) @IsOptional() @IsIn(Object.keys(PRIO)) priority?: string;
  @ApiPropertyOptional() @IsOptional() @ValidateIf((o) => o.due !== '') @Matches(DAY) due?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) extra?: string;
  @ApiPropertyOptional({ enum: Object.keys(STATUS) }) @IsOptional() @IsIn(Object.keys(STATUS)) status?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string;
}

@Injectable()
export class FollowUpsService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly data: DataService,
    private readonly alerts: AlertsService, private readonly kpis: KpisService,
    private readonly notifications: NotificationsService, private readonly authUsers: UsersService) {}

  private all(u: AuthUser) { return u.role === 'admin' || !!u.permissions.manageUsers; }
  private async members(): Promise<Member[]> {
    const rs: { data: J; rev: number }[] = await this.ds.query(`SELECT data, rev FROM records WHERE collection = $1 AND deleted_at IS NULL`, [COLL_D]);
    return rs.map((r) => ({ userId: r.data.userId, dept: r.data.dept, head: !!r.data.head, rev: Number(r.rev) }));
  }
  private headOf(ids: string[], members: Member[]) { return members.filter((m) => ids.includes(m.userId) && m.head && m.dept).map((m) => m.dept); }
  /** أنا + اللي فوّضوني (التفويض الساري) */
  private async acting(u: AuthUser): Promise<{ id: string; name: string }[]> {
    const rs: { id: string; name: string }[] = await this.ds.query(`SELECT x.id::text AS id, coalesce(nullif(x.name, ''), x.username) AS name FROM records r JOIN users x ON x.id::text = r.data->>'from' AND x.active
      WHERE r.collection = 'delegations' AND r.deleted_at IS NULL AND r.data->>'to' = $1 AND (now() AT TIME ZONE 'Africa/Cairo')::date::text BETWEEN r.data->>'since' AND r.data->>'until'`, [u.id]);
    return [{ id: u.id, name: '' }, ...rs];
  }
  private canAssign(u: AuthUser, prefix: string) {
    if (this.all(u)) return true;
    const page = RULE_PAGE[prefix];
    return !!page && !!u.permissions.editData && hasPagePermission(u.permissions, page, 'edit');
  }

  /** المواعيد اللي المستخدم شايفها (نفس مصادر وصلاحيات التنبيهات وتقرير المشاريع): المفتاح → وصفه */
  private async visible(u: AuthUser): Promise<Map<string, { title: string; subject: string; date: string }>> {
    const out = new Map<string, { title: string; subject: string; date: string }>();
    const [al, pj] = await Promise.all([this.alerts.list(u, {}), this.kpis.projectsReport(u, {}).catch(() => null)]);
    for (const a of al.rows) out.set(a.key, { title: a.title, subject: a.subject, date: a.date });
    for (const p of (pj?.rows ?? []) as J[]) if (p.active && p.end) out.set(`project-end:${p.id}`, { title: 'ميعاد تسليم المشروع', subject: p.name || p.code, date: String(p.end).slice(0, 10) });
    return out;
  }

  private async rows(): Promise<J[]> {
    const rs: { id: string; data: J; rev: number }[] = await this.ds.query(`SELECT id, data, rev FROM records WHERE collection = $1 AND deleted_at IS NULL`, [COLL]);
    return rs.map((r) => ({ ...r.data, id: r.id, rev: Number(r.rev) }));
  }
  private async users(): Promise<{ id: string; name: string }[]> {
    const rs: { id: string; name: string; username: string }[] = await this.ds.query(`SELECT id, name, username FROM users WHERE active ORDER BY name, username`);
    return rs.map((r) => ({ id: r.id, name: r.name || r.username }));
  }

  async list(u: AuthUser) {
    const [rows, visible, users, members] = await Promise.all([this.rows(), this.visible(u), this.users(), this.members()]);
    const headOf = this.headOf((await this.acting(u)).map((x) => x.id), members);
    const assignable = Object.keys(RULE_PAGE).concat('approval').filter((p) => this.canAssign(u, p));
    return {
      me: u.id, admin: this.all(u), assignable, headOf, users: assignable.length || headOf.length ? users : [],
      departments: Object.entries(DEPTS).map(([id, name]) => ({ id, name })), ruleDept: RULE_DEPT,
      members: assignable.length || headOf.length ? members.filter((m) => m.dept) : [],
      // اسم المستند نفسه سري: متابعته بتظهر للي يقدر يفتحه بس، حتى لو مكلّف أو رئيس قسم
      items: rows.filter((r) => visible.has(r.key) || (isDocument(r.key) ? this.all(u) : r.ownerUserId === u.id || headOf.includes(r.dept))),
    };
  }

  async saveMember(u: AuthUser, dto: SaveMemberDto) {
    if (!(await this.users()).some((x) => x.id === dto.userId)) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المستخدم مش موجود أو موقوف' });
    const rev = (await this.members()).find((m) => m.userId === dto.userId)?.rev ?? 0;
    const id = 'fd_' + dto.userId;
    const res = await this.data.sync(u, { changes: [{ collection: COLL_D, id, op: 'upsert', baseRev: rev, set: { id, userId: dto.userId, dept: dto.dept, head: !!dto.dept && dto.head } }] } as never, { trusted: true });
    if (res.conflicts.length) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'القسم اتعدّل من حد تاني — حدّث الصفحة' });
    return { ok: true };
  }

  async save(u: AuthUser, dto: SaveFollowUpDto) {
    const prefix = prefixOf(dto.key);
    const cur = (await this.rows()).find((r) => r.id === idOf(dto.key));
    const mine = !!cur && cur.ownerUserId === u.id;
    const members = await this.members();
    const dept: string = cur?.dept || deptOfKey(dto.key);
    const acting = await this.acting(u);
    const heads = this.headOf(acting.map((x) => x.id), members);
    const assigner = this.canAssign(u, prefix) || heads.includes(dept);
    // لو التوزيع بالتفويض بس: السجل بيقول عن مين
    const via = !this.canAssign(u, prefix) && !this.headOf([u.id], members).includes(dept)
      ? acting.find((x) => x.name && this.headOf([x.id], members).includes(dept))?.name : undefined;
    if (!assigner && !mine) throw forbidden();
    const assignFields = (['ownerUserId', 'priority', 'due', 'extra', 'needProof'] as const).filter((f) => dto[f] !== undefined);
    if (!assigner && assignFields.length) throw forbidden();
    // تغيير القسم للمدير بس
    if (dto.dept !== undefined && dto.dept !== dept && !this.all(u)) throw forbidden();
    const seen = (await this.visible(u)).get(dto.key);
    if (!seen && !mine && !(cur && heads.includes(dept))) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'الموعد ده مش موجود' });
    if (dto.rev !== (cur?.rev ?? 0)) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'المتابعة اتعدّلت من حد تاني — حدّث الصفحة' });

    const next: J = { key: dto.key, dept, ownerUserId: '', owner: '', priority: 'normal', due: '', extra: '', status: 'todo', log: [], ...(cur ?? {}), ...(seen ?? {}) };
    next.dept = next.dept || dept;
    const changes: string[] = [];
    // أعضاء القسم (لو لسه من غير أعضاء: أي مستخدم)
    const inDept = (d: string) => members.filter((m) => m.dept === d).map((m) => m.userId);
    if (dto.dept !== undefined && dto.dept !== next.dept) {
      next.dept = dto.dept; changes.push('القسم: ' + DEPTS[dto.dept]);
      if (dto.ownerUserId === undefined && next.ownerUserId && inDept(dto.dept).length && !inDept(dto.dept).includes(next.ownerUserId)) { next.ownerUserId = ''; next.owner = ''; }
    }
    if (dto.ownerUserId !== undefined && dto.ownerUserId !== next.ownerUserId) {
      const owner = dto.ownerUserId ? (await this.users()).find((x) => x.id === dto.ownerUserId) : null;
      if (dto.ownerUserId && !owner) throw new BadRequestException({ statusCode: 400, code: 'UNKNOWN_USER', message: 'المستخدم مش موجود أو موقوف' });
      const pool = inDept(next.dept);
      if (owner && pool.length && !pool.includes(owner.id)) throw new BadRequestException({ statusCode: 400, code: 'NOT_IN_DEPT', message: 'المسؤول لازم يكون من قسم ' + DEPTS[next.dept] });
      if (owner && isDocument(dto.key)) {
        const target = await this.authUsers.loadAuthUser(owner.id);
        if (!target || !(await this.visible(target)).has(dto.key)) throw new BadRequestException({ statusCode: 400, code: 'OWNER_NO_ACCESS', message: 'المسؤول ده مالوش صلاحية يفتح المستند' });
      }
      next.ownerUserId = dto.ownerUserId; next.owner = owner?.name ?? ''; next.assignedBy = u.id;
      changes.push('المسؤول: ' + (next.owner || 'من غير'));
    }
    if (dto.priority !== undefined && dto.priority !== next.priority) { next.priority = dto.priority; changes.push('الأولوية: ' + PRIO[dto.priority]); }
    if (dto.due !== undefined && dto.due !== next.due) { next.due = dto.due; changes.push('ميعاد المهمة: ' + (dto.due || 'اتشال')); }
    if (dto.extra !== undefined && dto.extra.trim() !== next.extra) { next.extra = dto.extra.trim(); changes.push('عدّل التعليمات'); }
    if (dto.needProof !== undefined && dto.needProof !== !!next.needProof) { next.needProof = dto.needProof; changes.push(dto.needProof ? 'محتاجة إثبات' : 'من غير إثبات'); }
    // المكلَّف «خلصت» منه طلب تأكيد: اللي كلّفه أو المدير هو اللي يقفلها
    let status: string | undefined = dto.status;
    if (status === 'done' && next.ownerUserId === u.id && next.assignedBy !== u.id && !this.all(u)) {
      if (next.status === 'review') status = undefined;
      else {
        if (!dto.note?.trim()) throw new BadRequestException({ statusCode: 400, code: 'NOTE_REQUIRED', message: 'اكتب إنت عملت إيه' });
        if (next.needProof) {
          const [{ n }] = await this.ds.query(`SELECT count(*)::int AS n FROM attachments WHERE owner_collection = $1 AND owner_id = $2 AND deleted_at IS NULL`, [COLL, idOf(dto.key)]);
          if (!n) throw new BadRequestException({ statusCode: 400, code: 'PROOF_REQUIRED', message: 'المتابعة دي محتاجة صورة أو مستند' });
        }
        status = 'review';
      }
    }
    if (status !== undefined && status !== next.status) { next.status = status; changes.push('الحالة: ' + STATUS[status as keyof typeof STATUS]); }
    if (dto.note?.trim()) changes.push('ملاحظة: ' + dto.note.trim());
    if (!changes.length) return cur ?? next;
    next.log = [{ by: (u.name || u.username) + (via ? ` (بالتفويض عن ${via})` : ''), at: new Date().toISOString(), what: changes.join('، ') }, ...next.log].slice(0, 50);

    const { id: _id, rev: _rev, ...set } = next;
    const id = idOf(dto.key);
    // الصلاحية اتفحصت فوق (المكلّف ممكن مايكونش محرّر)
    const res = await this.data.sync(u, { changes: [{ collection: COLL, id, op: 'upsert', baseRev: dto.rev, set: { ...set, id } }] } as never, { trusted: true });
    if (res.conflicts.length) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'المتابعة اتعدّلت من حد تاني — حدّث الصفحة' });
    const what = `${next.title ?? ''}: ${next.subject ?? ''}`;
    const note = (userId: string, title: string) => this.notifications.notify([{ userId, kind: 'follow-up', title, body: what, entity: 'followUps', entityId: id }]);
    if (next.ownerUserId && next.ownerUserId !== (cur?.ownerUserId ?? '') && next.ownerUserId !== u.id) await note(next.ownerUserId, `متابعة جديدة من ${u.name || u.username}`);
    const before = cur?.status;
    if (next.status === 'review' && before !== 'review' && next.assignedBy) await note(next.assignedBy, `${u.name || u.username} بيقول خلّص — مستنية تأكيدك`);
    if (next.ownerUserId && next.ownerUserId !== u.id && before !== next.status && (before === 'review' || next.status === 'done')) await note(next.ownerUserId, next.status === 'done' ? `${u.name || u.username} أكّد إن متابعتك خلصت` : `${u.name || u.username} رجّعلك المتابعة`);
    return (await this.rows()).find((r) => r.id === id)!;
  }
}

@ApiTags('v1 follow-ups')
@ApiBearerAuth()
@Controller('v1/follow-ups')
@UseGuards(AnyViewGuard)
export class FollowUpsController {
  constructor(private readonly svc: FollowUpsService) {}
  @Get() @ApiOperation({ summary: 'متابعة المواعيد: المسؤول والحالة والسجل (اللي تشوفه أو المكلّف بيه)' })
  list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }
  @Put('members') @RequirePerms({ flag: 'manageUsers' }) @ApiOperation({ summary: 'قسم المستخدم ورئيس القسم (المدير)' })
  saveMember(@CurrentUser() u: AuthUser, @Body() dto: SaveMemberDto) { return this.svc.saveMember(u, dto); }
  @Put() @ApiOperation({ summary: 'توزيع موعد أو تغيير حالته (برقم النسخة)' })
  save(@CurrentUser() u: AuthUser, @Body() dto: SaveFollowUpDto) { return this.svc.save(u, dto); }
}
