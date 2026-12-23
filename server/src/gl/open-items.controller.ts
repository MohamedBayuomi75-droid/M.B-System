import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePerms } from '../authz/decorators';
import { OpenItemsQuery } from './gl.dto';
import { OpenItemsService } from './open-items.service';

@ApiTags('v1 gl')
@ApiBearerAuth()
@Controller('v1/gl/open-items')
export class OpenItemsController {
  constructor(private readonly svc: OpenItemsService) {}
  @Get() @RequirePerms({ page: 'gl.reports', action: 'view' }) @ApiOperation({ summary: 'الذمم المفتوحة (لينا / علينا) بأعمار الديون' })
  summary(@CurrentUser() u: AuthUser, @Query() q: OpenItemsQuery) { return this.svc.summary(u, q.side, q.asOf || undefined); }
}
