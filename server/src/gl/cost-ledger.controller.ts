import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { CostLedgerService } from './cost-ledger.service';
import { CostLedgerLinesQuery, CostLedgerQuery } from './gl.dto';

/** تقرير التكاليف من الأستاذ (قراءة بس، صلاحية تقارير المحاسبة) */
@ApiTags('v1 gl')
@ApiBearerAuth()
@Controller('v1/gl/cost-ledger')
export class CostLedgerController {
  constructor(private readonly svc: CostLedgerService) {}
  @Get('summary') @ApiOperation({ summary: 'كروت 511–515 من الأستاذ، وتسوية الفرع 51، والاستثناءات، والملتزم بيه ولسه ماترحّلش' }) summary(@CurrentUser() u: AuthUser, @Query() q: CostLedgerQuery) { return this.svc.summary(u, q); }
  @Get('lines') @ApiOperation({ summary: 'دفتر المصادر: سطور التكلفة المرحّلة برقم القيد ومستنده ومركز التكلفة' }) lines(@CurrentUser() u: AuthUser, @Query() q: CostLedgerLinesQuery) { return this.svc.lines(u, q); }
}
