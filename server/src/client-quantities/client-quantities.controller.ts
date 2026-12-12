import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { Idempotent } from '../common/idempotency';
import { CancelDto, CreateBoqDto, CreateSurveyDto, SurveyStatusDto, UpdateBoqDto, UpdateSurveyDto } from './client-quantities.dto';
import { BoqAddGuard, BoqEditGuard, SurveyAddGuard, SurveyEditGuard } from './client-quantities.guards';
import { ClientQuantitiesService } from './client-quantities.service';

/** المقايسات (13م.6ب) */
@ApiTags('v1 client boqs')
@ApiBearerAuth()
@Controller('v1/client-boqs')
export class ClientBoqsController {
  constructor(private readonly svc: ClientQuantitiesService) {}
  @Get('options') options(@CurrentUser() u: AuthUser) { return this.svc.options('boq', u); }
  @Get('survey-codes') @ApiOperation({ summary: 'أكواد الحصر المتاحة للربط (لعميل)' }) surveyCodes(@CurrentUser() u: AuthUser, @Query('customerId') customerId: string) { return this.svc.surveyCodes(u, customerId ?? ''); }
  @Get() list(@CurrentUser() u: AuthUser, @Query('customerId') customerId?: string, @Query('status') status?: string) { return this.svc.list('boq', u, { customerId, status }); }
  @Post() @UseGuards(BoqAddGuard) @Idempotent() @ApiOperation({ summary: 'مقايسة جديدة — BQ-سنة-nnnnn بدون فجوات، الإجماليات بـ Money في الخادم' }) create(@CurrentUser() u: AuthUser, @Body() dto: CreateBoqDto, @Req() req: Request) { return this.svc.create('boq', u, dto, req); }
  @Post('auto-link') @HttpCode(200) @UseGuards(BoqEditGuard) @Idempotent() @ApiOperation({ summary: 'ربط تلقائي للمقايسات من غير عقد (عقد ساري وحيد لنفس العميل والمشروع) — إضافي بس، مبيعدّلش المربوط ولا الملغي' }) autoLink(@CurrentUser() u: AuthUser, @Req() req: Request) { return this.svc.autoLinkUnlinked(u, req); }
  @Get(':id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get('boq', u, id); }
  @Patch(':id') @UseGuards(BoqEditGuard) @ApiOperation({ summary: 'تعديل المقايسة وبنودها (rev إلزامي)' }) update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateBoqDto, @Req() req: Request) { return this.svc.update('boq', u, id, dto, req); }
  @Post(':id/cancel') @HttpCode(200) @UseGuards(BoqEditGuard) @Idempotent() @ApiOperation({ summary: 'إلغاء بسبب (مفيش حذف)' }) cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelDto, @Req() req: Request) { return this.svc.cancel('boq', u, id, dto, req); }
}

/** أعمال الحصر (13م.6ب) */
@ApiTags('v1 client surveys')
@ApiBearerAuth()
@Controller('v1/client-surveys')
export class ClientSurveysController {
  constructor(private readonly svc: ClientQuantitiesService) {}
  @Get('options') options(@CurrentUser() u: AuthUser) { return this.svc.options('survey', u); }
  @Get() list(@CurrentUser() u: AuthUser, @Query('customerId') customerId?: string, @Query('status') status?: string) { return this.svc.list('survey', u, { customerId, status }); }
  @Post() @UseGuards(SurveyAddGuard) @Idempotent() @ApiOperation({ summary: 'حصر جديد — WS-سنة-nnnnn بدون فجوات، الكميات بطرق الحصر (حجم/مساحة/طول/عدد) بـ Money' }) create(@CurrentUser() u: AuthUser, @Body() dto: CreateSurveyDto, @Req() req: Request) { return this.svc.create('survey', u, dto, req); }
  @Get(':id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get('survey', u, id); }
  @Patch(':id') @UseGuards(SurveyEditGuard) @ApiOperation({ summary: 'تعديل الحصر وبنوده (rev إلزامي)' }) update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateSurveyDto, @Req() req: Request) { return this.svc.update('survey', u, id, dto, req); }
  @Post(':id/status') @HttpCode(200) @UseGuards(SurveyEditGuard) @Idempotent() @ApiOperation({ summary: 'تغيير حالة الحصر (الإلغاء بسبب)' }) status(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SurveyStatusDto, @Req() req: Request) { return this.svc.setSurveyStatus(u, id, dto, req); }
}
