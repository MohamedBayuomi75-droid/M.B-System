import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { Idempotent } from '../common/idempotency';
import { CancelGuaranteeDto, CreateReceivedDto, EventActionDto, LiquidateDto, RenewReceivedDto, ReturnReceivedDto, UpdateReceivedDto } from './client-guarantees.dto';
import { GuaranteeAddGuard, GuaranteeApproveGuard, GuaranteeEditGuard, GuaranteeRejectGuard, GuaranteeViewGuard } from './client-guarantees.guards';
import { GuaranteeEventsService } from './guarantee-events.service';
import { ReceivedGuaranteesService } from './received-guarantees.service';

/** خطابات الضمان الواردة لصالحنا (الدفعة 5) */
@ApiTags('v1 received guarantees')
@ApiBearerAuth()
@Controller('v1/received-guarantees')
export class ReceivedGuaranteesController {
  constructor(private readonly svc: ReceivedGuaranteesService) {}
  @Get() @UseGuards(GuaranteeViewGuard) @ApiOperation({ summary: 'الخطابات الواردة + تنبيهات الانتهاء' }) list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }
  @Get('options') @UseGuards(GuaranteeViewGuard) @ApiOperation({ summary: 'الموردين ومقاولي الباطن والمشاريع' }) options(@CurrentUser() u: AuthUser) { return this.svc.options(u); }
  @Post() @UseGuards(GuaranteeAddGuard) @Idempotent() @ApiOperation({ summary: 'خطاب وارد جديد — RG-سنة-nnnnn بدون فجوات' }) create(@CurrentUser() u: AuthUser, @Body() dto: CreateReceivedDto, @Req() req: Request) { return this.svc.create(u, dto, req); }
  @Get(':id') @UseGuards(GuaranteeViewGuard) get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get(u, id); }
  @Patch(':id') @UseGuards(GuaranteeEditGuard) update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateReceivedDto, @Req() req: Request) { return this.svc.update(u, id, dto, req); }
  @Post(':id/renew') @HttpCode(200) @UseGuards(GuaranteeEditGuard) @Idempotent() renew(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RenewReceivedDto, @Req() req: Request) { return this.svc.renew(u, id, dto, req); }
  @Post(':id/return') @HttpCode(200) @UseGuards(GuaranteeEditGuard) @Idempotent() @ApiOperation({ summary: 'رد الخطاب لصاحبه (حالة نهائية)' }) giveBack(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReturnReceivedDto, @Req() req: Request) { return this.svc.giveBack(u, id, dto, req); }
  @Post(':id/liquidate') @HttpCode(200) @UseGuards(GuaranteeEditGuard) @Idempotent() @ApiOperation({ summary: 'تسييل لصالح الشركة — بانتظار الاعتماد، والاعتماد بيرحّل المتحصل' }) liquidate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: LiquidateDto, @Req() req: Request) { return this.svc.liquidate(u, id, dto, req); }
  @Post(':id/cancel') @HttpCode(200) @UseGuards(GuaranteeEditGuard) @Idempotent() cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelGuaranteeDto, @Req() req: Request) { return this.svc.cancel(u, id, dto, req); }
}

/** اعتماد الحركات المالية لخطابات الضمان الصادرة والواردة */
@ApiTags('v1 guarantee events')
@ApiBearerAuth()
@Controller('v1/guarantee-events')
export class GuaranteeEventsController {
  constructor(private readonly svc: GuaranteeEventsService) {}
  @Post(':id/approve') @HttpCode(200) @UseGuards(GuaranteeApproveGuard) @Idempotent() @ApiOperation({ summary: 'اعتماد الحركة: بتتطبّق على الخطاب ويترحّل قيدها (فصل المهام)' }) approve(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: EventActionDto, @Req() req: Request) { return this.svc.approve(u, id, dto, req); }
  @Post(':id/reject') @HttpCode(200) @UseGuards(GuaranteeRejectGuard) @Idempotent() reject(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: EventActionDto, @Req() req: Request) { return this.svc.reject(u, id, dto, req); }
  @Post(':id/cancel') @HttpCode(200) @UseGuards(GuaranteeEditGuard) @Idempotent() @ApiOperation({ summary: 'إلغاء حركة منتظرة، أو آخر حركة معتمدة بقيد عكسي' }) cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: EventActionDto, @Req() req: Request) { return this.svc.cancel(u, id, dto, req); }
}
