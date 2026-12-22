import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePerms } from '../authz/decorators';
import { SpendQuery } from './gl.dto';
import { SpendService } from './spend.service';

/** ملخص المصروفات أو التكاليف (قراءة بس، صلاحية تقارير المحاسبة) */
@ApiTags('v1 gl')
@ApiBearerAuth()
@Controller('v1/gl/spend')
export class SpendController {
  constructor(private readonly svc: SpendService) {}
  @Get('summary') @RequirePerms({ page: 'gl.reports', action: 'view' }) @ApiOperation({ summary: 'المصروفات أو التكاليف: المستحق والمدفوع لكل فرع، وحركاتها' })
  summary(@CurrentUser() u: AuthUser, @Query() q: SpendQuery) { return this.svc.summary(u, q); }
}
