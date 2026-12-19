import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { ClientAccountsService } from './client-accounts.service';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const d = (v?: string) => (v && DATE.test(v) ? v : undefined);

/** حسابات العملاء (13م.6و) — قراءة بس */
@ApiTags('v1 client accounts')
@ApiBearerAuth()
@Controller('v1/client-accounts')
export class ClientAccountsController {
  constructor(private readonly svc: ClientAccountsService) {}
  @Get() @ApiOperation({ summary: 'ملخص أرصدة العملاء: افتتاحي + مستخلصات معتمدة − تحصيلات، والمحتجز لوحده' }) summary(@CurrentUser() u: AuthUser) { return this.svc.summary(u); }
  @Get(':customerId/statement') @ApiOperation({ summary: 'كشف حساب عميل (مدين/دائن/رصيد جاري) بفلتر تاريخ' }) statement(@CurrentUser() u: AuthUser, @Param('customerId') id: string, @Query('from') from?: string, @Query('to') to?: string) { return this.svc.statement(u, id, d(from), d(to)); }
}

/** تقارير العملاء (13م.6و) — قراءة بس */
@ApiTags('v1 client reports')
@ApiBearerAuth()
@Controller('v1/client-reports')
export class ClientReportsController {
  constructor(private readonly svc: ClientAccountsService) {}
  @Get('by-project') @ApiOperation({ summary: 'أرصدة العملاء حسب المشروع (مستخلصات − تحصيلات) والمحتجز، وسطر «من غير مشروع»' }) byProject(@CurrentUser() u: AuthUser, @Query('projectId') projectId?: string) { return this.svc.byProject(u, projectId); }
  @Get('summary') @ApiOperation({ summary: 'ملخص الدورة التجارية للعملاء (عقود، مستخلصات، تحصيلات، متبقي، محتجز) + ملخص لكل عميل' }) summary(@CurrentUser() u: AuthUser) { return this.svc.reports(u); }
}
