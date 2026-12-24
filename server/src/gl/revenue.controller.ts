import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequireAnyPerm } from '../authz/decorators';
import { RevenueQuery } from './gl.dto';
import { REVENUE_PAGES, RevenueService } from './revenue.service';

/** ملخص الإيرادات (قراءة بس): تقارير المحاسبة، أو التحصيلات وحسابات العملاء (من غير قيود الدفتر) */
@ApiTags('v1 gl')
@ApiBearerAuth()
@Controller('v1/gl/revenue')
export class RevenueController {
  constructor(private readonly svc: RevenueService) {}
  @Get('summary') @RequireAnyPerm(...REVENUE_PAGES.map((page) => ({ page, action: 'view' as const }))) @ApiOperation({ summary: 'الإيرادات: المستحق والمحصّل لكل مصدر، وحركاتها' })
  summary(@CurrentUser() u: AuthUser, @Query() q: RevenueQuery) { return this.svc.summary(u, q); }
}
