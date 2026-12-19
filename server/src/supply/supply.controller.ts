import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { Idempotent } from '../common/idempotency';
import { CancelSupplyExtractDto, CreateSupplyExtractDto, CreateSupplyPriceDto } from './supply.dto';
import { SupplyAddGuard, SupplyEditGuard, SupplyViewGuard } from './supply.guards';
import { SupplyService } from './supply.service';

/** التوريدات (G8): أسعار التوريد للعملاء — صلاحية «المخازن» */
@ApiTags('v1 supply')
@ApiBearerAuth()
@Controller('v1/supply')
export class SupplyController {
  constructor(private readonly svc: SupplyService) {}
  @Get('prices') @UseGuards(SupplyViewGuard) @ApiOperation({ summary: 'أسعار التوريد للعملاء' }) prices() { return this.svc.list(); }
  @Post('prices') @HttpCode(201) @UseGuards(SupplyAddGuard) @Idempotent() @ApiOperation({ summary: 'سعر توريد لعميل وصنف بتاريخ سريان' })
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateSupplyPriceDto, @Req() req: Request) { return this.svc.createPrice(u, dto, req); }
  @Get('extracts') @UseGuards(SupplyViewGuard) @ApiOperation({ summary: 'مستخلصات التوريد' }) extracts(@CurrentUser() u: AuthUser) { return this.svc.extracts(u); }
  @Get('reports') @UseGuards(SupplyViewGuard) @ApiOperation({ summary: 'تقارير التوريد الثمانية بفلتر فترة' })
  reports(@CurrentUser() u: AuthUser, @Query('from') from = '0000-01-01', @Query('to') to = '9999-12-31') { return this.svc.reports(u, /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : '0000-01-01', /^\d{4}-\d{2}-\d{2}$/.test(to) ? to : '9999-12-31'); }
  @Get('unbilled') @UseGuards(SupplyViewGuard) @ApiOperation({ summary: 'صرفات التوريد غير المفوترة لعميل ومشروع لحد تاريخ' })
  unbilled(@CurrentUser() u: AuthUser, @Query('customerId') c = '', @Query('projectId') p = '', @Query('to') to = '9999-12-31') { return this.svc.unbilled(u, c, p, to); }
  @Post('extracts') @HttpCode(201) @UseGuards(SupplyAddGuard) @Idempotent() @ApiOperation({ summary: 'مستخلص توريد (مسودة) — TSE-سنة-nnnnn' })
  createExtract(@CurrentUser() u: AuthUser, @Body() dto: CreateSupplyExtractDto, @Req() req: Request) { return this.svc.createExtract(u, dto, req); }
  @Post('extracts/:id/approve') @HttpCode(200) @UseGuards(SupplyEditGuard) @Idempotent() @ApiOperation({ summary: 'اعتماد مستخلص توريد (مش ترحيل)' })
  approve(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) { return this.svc.approveExtract(u, id, req); }
  @Post('extracts/:id/cancel') @HttpCode(200) @UseGuards(SupplyEditGuard) @Idempotent() @ApiOperation({ summary: 'إلغاء مستخلص لسه مالوش قيد' })
  cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelSupplyExtractDto, @Req() req: Request) { return this.svc.cancelExtract(u, id, dto, req); }
  @Post('prices/:id/expire') @HttpCode(200) @UseGuards(SupplyEditGuard) @Idempotent() @ApiOperation({ summary: 'إنهاء سعر (مش حذف)' })
  expire(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) { return this.svc.expirePrice(u, id, req); }
}
