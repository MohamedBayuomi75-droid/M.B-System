import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePerms } from '../authz/decorators';
import { RevenueQuery } from './gl.dto';
import { RevenueService } from './revenue.service';

/** ملخص الإيرادات (قراءة بس، صلاحية تقارير المحاسبة) */
@ApiTags('v1 gl')
@ApiBearerAuth()
@Controller('v1/gl/revenue')
export class RevenueController {
  constructor(private readonly svc: RevenueService) {}
  @Get('summary') @RequirePerms({ page: 'gl.reports', action: 'view' }) @ApiOperation({ summary: 'الإيرادات: المستحق والمحصّل لكل مصدر، وحركاتها' })
  summary(@CurrentUser() u: AuthUser, @Query() q: RevenueQuery) { return this.svc.summary(u, q); }
}
