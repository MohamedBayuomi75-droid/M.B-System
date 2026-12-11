import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { ClientArchiveService } from './client-archive.service';

/** أرشيف العملاء (13م.6ح) — قراءة بس */
@ApiTags('v1 client archive')
@ApiBearerAuth()
@Controller('v1/client-archive')
export class ClientArchiveController {
  constructor(private readonly svc: ClientArchiveService) {}
  @Get('options') @ApiOperation({ summary: 'العملاء وأنواع المستندات والمستندات اللي ينفع الرفع عليها' }) options(@CurrentUser() u: AuthUser) { return this.svc.options(u); }
  @Get() @ApiOperation({ summary: 'كل مرفقات مستندات العملاء (آخر إصدار) بفلاتر العميل والنوع والبحث + عدّاد لكل نوع' }) list(@CurrentUser() u: AuthUser, @Query('customerId') customerId?: string, @Query('type') type?: string, @Query('q') q?: string) { return this.svc.list(u, { customerId, type, q }); }
}
