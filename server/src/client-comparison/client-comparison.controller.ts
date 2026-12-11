import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { ClientComparisonService } from './client-comparison.service';

/** المقارنة وربط السلسلة (13م.6ز) — قراءة بس */
@ApiTags('v1 client comparison')
@ApiBearerAuth()
@Controller('v1/client-comparison')
export class ClientComparisonController {
  constructor(private readonly svc: ClientComparisonService) {}
  @Get('options') @ApiOperation({ summary: 'العملاء، ولعميل معيّن: عقوده وحصره ومقايساته' }) options(@CurrentUser() u: AuthUser, @Query('customerId') customerId?: string) { return this.svc.options(u, customerId); }
  @Get() @ApiOperation({ summary: 'مقارنة بند بند بين حصر ومقايسة + سلسلة العقد (مستخلصات/تحصيلات) بـ Money' }) compare(@CurrentUser() u: AuthUser, @Query('contractId') contractId?: string, @Query('surveyId') surveyId?: string, @Query('boqId') boqId?: string) { return this.svc.compare(u, { contractId, surveyId, boqId }); }
}
