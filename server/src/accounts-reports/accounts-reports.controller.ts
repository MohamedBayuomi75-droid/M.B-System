import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { AccountsReportsService } from './accounts-reports.service';

/** تقارير الحسابات (13م.6ح) — قراءة بس */
@ApiTags('v1 accounts reports')
@ApiBearerAuth()
@Controller('v1/accounts-reports')
export class AccountsReportsController {
  constructor(private readonly svc: AccountsReportsService) {}
  @Get('summary') @ApiOperation({ summary: 'ربحية المشاريع من جهة العملاء: عقود/معتمد/محصّل/متبقي/محتجز + التكلفة والهامش لو الصلاحية متاحة (Money)' }) summary(@CurrentUser() u: AuthUser) { return this.svc.summary(u); }
}
