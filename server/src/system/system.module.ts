import { Body, CanActivate, Controller, ExecutionContext, ForbiddenException, Get, HttpCode, Injectable, Module, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiForbiddenResponse, ApiOkResponse, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { pipeline } from 'node:stream/promises';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePerms } from '../authz/decorators';
import { BackupDto } from './system.dto';
import { SystemService } from './system.service';

/** النسخة الكاملة لمدير النظام نفسه بس (مش المتفوّض في إدارة المستخدمين)، وقبل فحص الجسم */
@Injectable()
export class RealAdminGuard implements CanActivate {
  canActivate(c: ExecutionContext): boolean {
    if (c.switchToHttp().getRequest<{ user?: AuthUser }>().user?.role === 'admin') return true;
    throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'لمدير النظام بس' });
  }
}

@ApiTags('v1 system')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'مفيش صلاحية manageUsers' })
@RequirePerms({ flag: 'manageUsers' })
@Controller('v1/system')
export class SystemController {
  constructor(private readonly svc: SystemService) {}
  @Get('status') @ApiOperation({ summary: 'حالة النسخ الاحتياطي، والترقيم، وثوابت البرنامج (قراية بس)' })
  status(@CurrentUser() u: AuthUser) { return this.svc.status(u); }
  @Get('numbering/audit') @ApiOperation({ summary: 'فحص فجوات الترقيم في كل العدّادات' })
  numberingAudit() { return this.svc.numberingAudit(); }

  @Post('backup') @HttpCode(200) @UseGuards(RealAdminGuard)
  @ApiOperation({ summary: 'نسخة كاملة دلوقتي: القاعدة بالمرفقات في ملف مشفّر', description: 'لمدير النظام بس. واحدة في نفس الوقت (409). بتتسجّل في سجل التدقيق.' })
  @ApiProduces('application/octet-stream') @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async backup(@CurrentUser() u: AuthUser, @Body() dto: BackupDto, @Req() req: Request, @Res() res: Response): Promise<void> {
    const { name, stream } = await this.svc.backup(u, dto.password, req);
    res.set({ 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
    await pipeline(stream, res).catch(() => { res.destroy(); });
  }
}

@Module({ controllers: [SystemController], providers: [SystemService, RealAdminGuard] })
export class SystemModule {}
