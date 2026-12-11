import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { Idempotent } from '../common/idempotency';
import { CancelGuaranteeDto, CloseDto, CreateGuaranteeDto, RenewDto, StatusDto, UpdateGuaranteeDto } from './client-guarantees.dto';
import { GuaranteeAddGuard, GuaranteeEditGuard } from './client-guarantees.guards';
import { ClientGuaranteesService } from './client-guarantees.service';

/** خطابات ضمان العملاء (13م.6هـ) */
@ApiTags('v1 client guarantees')
@ApiBearerAuth()
@Controller('v1/client-guarantees')
export class ClientGuaranteesController {
  constructor(private readonly svc: ClientGuaranteesService) {}
  @Get() @ApiOperation({ summary: 'قايمة الضمانات + الإجماليات (ساري/منتهي/قريب الانتهاء/محرَّر/مصادَر)' }) list(@CurrentUser() u: AuthUser, @Query('customerId') customerId?: string, @Query('contractId') contractId?: string, @Query('type') type?: string, @Query('status') status?: string) { return this.svc.list(u, { customerId, contractId, type, status }); }
  @Get('options') @ApiOperation({ summary: 'العملاء والمشاريع والعقود + صلاحيات الشاشة' }) options(@CurrentUser() u: AuthUser) { return this.svc.options(u); }
  @Post() @UseGuards(GuaranteeAddGuard) @Idempotent() @ApiOperation({ summary: 'ضمان جديد — GR-سنة-nnnnn بدون فجوات، Idempotency-Key إلزامي' }) create(@CurrentUser() u: AuthUser, @Body() dto: CreateGuaranteeDto, @Req() req: Request) { return this.svc.create(u, dto, req); }
  @Get(':id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get(u, id); }
  @Patch(':id') @UseGuards(GuaranteeEditGuard) @ApiOperation({ summary: 'تعديل بيانات ضمان ساري (rev إلزامي)' }) update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateGuaranteeDto, @Req() req: Request) { return this.svc.update(u, id, dto, req); }
  @Post(':id/status') @HttpCode(200) @UseGuards(GuaranteeEditGuard) @ApiOperation({ summary: 'ساري ⇄ قيد التجديد' }) status(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StatusDto, @Req() req: Request) { return this.svc.setStatus(u, id, dto, req); }
  @Post(':id/renew') @HttpCode(200) @UseGuards(GuaranteeEditGuard) @Idempotent() @ApiOperation({ summary: 'تجديد: تاريخ انتهاء جديد + سجل تجديد' }) renew(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RenewDto, @Req() req: Request) { return this.svc.renew(u, id, dto, req); }
  @Post(':id/release') @HttpCode(200) @UseGuards(GuaranteeEditGuard) @Idempotent() @ApiOperation({ summary: 'تحرير (حالة نهائية)' }) release(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CloseDto, @Req() req: Request) { return this.svc.close(u, id, dto, 'محرَّر', req); }
  @Post(':id/seize') @HttpCode(200) @UseGuards(GuaranteeEditGuard) @Idempotent() @ApiOperation({ summary: 'مصادرة (حالة نهائية، السبب إلزامي)' }) seize(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CloseDto, @Req() req: Request) { return this.svc.close(u, id, dto, 'مصادَر', req); }
  @Post(':id/cancel') @HttpCode(200) @UseGuards(GuaranteeEditGuard) @Idempotent() @ApiOperation({ summary: 'إلغاء بسبب بدل الحذف (الرقم بيفضل)' }) cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelGuaranteeDto, @Req() req: Request) { return this.svc.cancel(u, id, dto, req); }
}
