import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequireAnyPerm, RequirePerms } from '../authz/decorators';
import { CompareQuery, LedgerQuery, LedgerReportQuery, PartiesQuery } from './gl.dto';
import { LedgerService } from './ledger.service';

/** دفتر الأستاذ وكشف الحساب وقائمة التدفقات النقدية، وقوايم الأطراف للقيد والدفتر */
@ApiTags('v1 gl')
@ApiBearerAuth()
@Controller('v1/gl')
export class LedgerController {
  constructor(private readonly svc: LedgerService) {}
  @Get('parties') @RequireAnyPerm({ page: 'gl.journals', action: 'view' }, { page: 'gl.reports', action: 'view' }) @ApiOperation({ summary: 'أطراف نوع معيّن (عملاء، موردين، مقاولي باطن، عمالة…) للاختيار في القيد ودفتر الأستاذ' })
  parties(@Query() q: PartiesQuery) { return this.svc.partyList(q.type); }
  @Get('reports/ledger') @RequirePerms({ page: 'gl.reports', action: 'view' }) @ApiOperation({ summary: 'دفتر الأستاذ: حساب أو طرف أو مركز تكلفة في فترة، بالرصيد الجاري وربط كل سطر بقيده ومستنده' })
  ledger(@CurrentUser() u: AuthUser, @Query() q: LedgerReportQuery) { return this.svc.ledger(u, q); }
  @Get('reports/statement/:accountId') @ApiOperation({ summary: 'كشف حساب بالرصيد الجاري (الأب = مجموع فروعه)' })
  statement(@CurrentUser() u: AuthUser, @Param('accountId') id: string, @Query() q: LedgerQuery) { return this.svc.statement(u, id, q); }
  @Get('reports/cash-flow') @RequirePerms({ page: 'gl.reports', action: 'view' }) @ApiOperation({ summary: 'قائمة التدفقات النقدية (تشغيل واستثمار وتمويل) من القيود المرحّلة، مع مقارنة بفترة تانية' })
  cashFlow(@CurrentUser() u: AuthUser, @Query() q: CompareQuery) { return this.svc.cashFlow(u, q); }
}
