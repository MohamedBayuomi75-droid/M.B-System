import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { BankMatchDto, BankRecQuery, BankStatementBalanceDto, BankUnmatchDto } from './bank-rec.dto';
import { BankRecBalanceGuard, BankRecMatchGuard, BankRecViewGuard } from './bank-rec.guards';
import { BankRecService } from './bank-rec.service';

/** المطابقة البنكية: حركات البنك في الدفاتر وعلامة وجودها في الكشف، ورصيد الكشف المحفوظ */
@ApiTags('v1 gl')
@ApiBearerAuth()
@Controller('v1/gl/bank-rec')
export class BankRecController {
  constructor(private readonly svc: BankRecService) {}
  @Get(':treasuryId') @UseGuards(BankRecViewGuard) @ApiOperation({ summary: 'حركات البنك المرحّلة وحالة مطابقتها، ورصيد الكشف المحفوظ' })
  view(@CurrentUser() u: AuthUser, @Param('treasuryId') id: string, @Query() q: BankRecQuery) { return this.svc.view(u, id, q); }
  @Post(':treasuryId/match') @HttpCode(200) @UseGuards(BankRecMatchGuard) @ApiOperation({ summary: 'تعليم سطور إنها موجودة في كشف البنك (من غير أي تغيير في القيود)' })
  match(@CurrentUser() u: AuthUser, @Param('treasuryId') id: string, @Body() dto: BankMatchDto, @Req() req: Request) { return this.svc.match(u, id, dto, req); }
  @Post(':treasuryId/unmatch') @HttpCode(200) @UseGuards(BankRecMatchGuard) @ApiOperation({ summary: 'فك مطابقة سطور (المطابقة القديمة بتفضل في السجل)' })
  unmatch(@CurrentUser() u: AuthUser, @Param('treasuryId') id: string, @Body() dto: BankUnmatchDto, @Req() req: Request) { return this.svc.unmatch(u, id, dto, req); }
  @Post(':treasuryId/balance') @HttpCode(200) @UseGuards(BankRecBalanceGuard) @ApiOperation({ summary: 'حفظ رصيد كشف البنك في يوم معيّن' })
  balance(@CurrentUser() u: AuthUser, @Param('treasuryId') id: string, @Body() dto: BankStatementBalanceDto, @Req() req: Request) { return this.svc.saveBalance(u, id, dto, req); }
}
