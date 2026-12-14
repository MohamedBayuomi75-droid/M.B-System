import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Injectable, NotFoundException, Put, UseGuards } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { AnyViewGuard, DelegateGuard } from './tasks.guards';
import { IsOptional, IsString, IsUUID, Matches, ValidateIf } from 'class-validator';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { DataService } from '../data/data.service';
import { cairoDay } from '../kpis/kpis.service';

/**
 * التفويض (زي النموذج): «حد يعتمد مكانك وإنت غايب»، وكمان توزيع مواعيد القسم لرئيس القسم. من تاريخ لتاريخ.
 * كل واحد يفوّض عن نفسه، والمدير عن أي حد. تفويض واحد لكل شخص، ومن غير تسلسل (المفوَّض مايفوّضش اللي اتفوّض فيه).
 * التخزين في `delegations` (write: none) والقراية في محرك الاعتمادات (approvals.repository).
 */
const COLL = 'delegations';
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class SaveDelegationDto {
  @ApiPropertyOptional({ description: 'المدير بس يقدر يحدد حد غيره' }) @IsOptional() @IsUUID() fromUserId?: string;
  @ApiProperty({ description: 'فاضي = إلغاء التفويض' }) @ValidateIf((o) => o.toUserId !== '') @IsUUID() toUserId: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(DAY) since?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Matches(DAY) until?: string;
}

@Injectable()
export class DelegationsService {
  constructor(@InjectDataSource() private readonly ds: DataSource, private readonly data: DataService) {}
  private admin(u: AuthUser) { return u.role === 'admin' || !!u.permissions.manageUsers; }
  private async users(): Promise<{ id: string; name: string }[]> {
    const rs: { id: string; name: string; username: string }[] = await this.ds.query(`SELECT id, name, username FROM users WHERE active ORDER BY name, username`);
    return rs.map((r) => ({ id: r.id, name: r.name || r.username }));
  }
  private async rows(): Promise<{ from: string; to: string; since: string; until: string; rev: number }[]> {
    const rs: { data: { from: string; to: string; since: string; until: string }; rev: number }[] = await this.ds.query(`SELECT data, rev FROM records WHERE collection = $1 AND deleted_at IS NULL`, [COLL]);
    return rs.map((r) => ({ ...r.data, rev: Number(r.rev) }));
  }

  async list(u: AuthUser) {
    const [rows, users] = await Promise.all([this.rows(), this.users()]);
    const today = cairoDay(new Date());
    const name = (id: string) => users.find((x) => x.id === id)?.name ?? '';
    return {
      me: u.id, admin: this.admin(u), today, users,
      items: rows.filter((r) => r.to && r.until >= today && (this.admin(u) || r.from === u.id || r.to === u.id))
        .map((r) => ({ from: r.from, fromName: name(r.from), to: r.to, toName: name(r.to), since: r.since, until: r.until, active: r.since <= today })),
    };
  }

  async save(u: AuthUser, dto: SaveDelegationDto) {
    const from = dto.fromUserId || u.id;
    if (from !== u.id && !this.admin(u)) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 تفويض غيرك للمدير بس' });
    // المدير مايسحبش صلاحية حد لنفسه: يفوّض الغايب لشخص تالت بس
    if (from !== u.id && dto.toUserId === u.id) throw new ForbiddenException({ statusCode: 403, code: 'SELF_DELEGATION', message: '🔒 ماينفعش تفوّض صلاحية حد تاني لنفسك' });
    const users = await this.users();
    if (![from, dto.toUserId || from].every((id) => users.some((x) => x.id === id))) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'المستخدم مش موجود أو موقوف' });
    const today = cairoDay(new Date());
    const since = dto.since || today;
    const until = dto.toUserId ? dto.until || '' : '';
    if (dto.toUserId) {
      if (dto.toUserId === from) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'اختار حد غير صاحب التفويض' });
      if (!until || until < today || until < since) throw new BadRequestException({ statusCode: 400, code: 'VALIDATION', message: 'تاريخ النهاية لازم يكون النهارده أو بعده، وبعد البداية' });
    }
    const id = 'dg_' + from;
    const rev = (await this.rows()).find((r) => r.from === from)?.rev ?? 0;
    const res = await this.data.sync(u, { changes: [{ collection: COLL, id, op: 'upsert', baseRev: rev, set: { id, from, to: dto.toUserId, since, until } }] } as never, { trusted: true });
    if (res.conflicts.length) throw new ConflictException({ statusCode: 409, code: 'CONFLICT', message: 'التفويض اتعدّل من حد تاني — حدّث الصفحة' });
    return this.list(u);
  }
}

@ApiTags('v1 delegations')
@ApiBearerAuth()
@Controller('v1/delegations')
@UseGuards(AnyViewGuard)
export class DelegationsController {
  constructor(private readonly svc: DelegationsService) {}
  @Get() @ApiOperation({ summary: 'التفويضات السارية والجاية (بتاعتي، أو الكل للمدير)' })
  list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }
  @Put() @UseGuards(DelegateGuard) @ApiOperation({ summary: 'تفويض من تاريخ لتاريخ، أو إلغاؤه' })
  save(@CurrentUser() u: AuthUser, @Body() dto: SaveDelegationDto) { return this.svc.save(u, dto); }
}
