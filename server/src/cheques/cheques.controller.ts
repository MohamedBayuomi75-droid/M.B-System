import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { Idempotent } from '../common/idempotency';
import { CancelChequeNoticeDto, CreateChequeNoticeDto } from './cheques.dto';
import { ChequeAddGuard, ChequeEditGuard, ChequeViewGuard } from './cheques.guards';
import { ChequesService } from './cheques.service';

/** دورة الشيكات: واردة تحت التحصيل وصادرة تحت الصرف، وإشعارات البنك (تحصيل/صرف أو ارتداد) — صلاحية «الخزاين والبنوك» */
@ApiTags('v1 cheques')
@ApiBearerAuth()
@Controller('v1/cheques')
export class ChequesController {
  constructor(private readonly svc: ChequesService) {}
  @Get('pending') @UseGuards(ChequeViewGuard) @ApiOperation({ summary: 'بيان الشيكات تحت التحصيل (direction=in) أو تحت الصرف (direction=out)' })
  pending(@Query('direction') direction?: string) { return this.svc.pending(direction ?? ''); }
  @Get('transfers') @UseGuards(ChequeViewGuard) @ApiOperation({ summary: 'التحويلات البنكية الواردة والصادرة (تحصيلات ودفعات بطريقة تحويل بنكي)' }) transfers() { return this.svc.transfers(); }
  @Get('notices') @UseGuards(ChequeViewGuard) @ApiOperation({ summary: 'دفتر إشعارات الشيكات' }) list() { return this.svc.list(); }
  @Post('notices') @HttpCode(201) @UseGuards(ChequeAddGuard) @Idempotent() @ApiOperation({ summary: 'إشعار شيكات: اتحصّل/اتصرف من البنك أو ارتد — CHQ-سنة-nnnnn' })
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateChequeNoticeDto, @Req() req: Request) { return this.svc.create(u, dto, req); }
  @Post('notices/:id/cancel') @HttpCode(200) @UseGuards(ChequeEditGuard) @Idempotent() @ApiOperation({ summary: 'إلغاء إشعار لسه مالوش قيد' })
  cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelChequeNoticeDto, @Req() req: Request) { return this.svc.cancel(u, id, dto, req); }
}
