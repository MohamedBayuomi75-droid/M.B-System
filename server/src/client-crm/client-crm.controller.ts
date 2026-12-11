import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { Idempotent } from '../common/idempotency';
import { CancelDto, CreateActivityDto, CreateOppDto, RevDto, UpdateOppDto } from './client-crm.dto';
import { CrmAddGuard, CrmEditGuard } from './client-crm.guards';
import { ClientCrmService } from './client-crm.service';

/** CRM العملاء (13م.6ز): فرص + أنشطة تواصل */
@ApiTags('v1 client crm')
@ApiBearerAuth()
@Controller('v1/client-crm')
export class ClientCrmController {
  constructor(private readonly svc: ClientCrmService) {}
  @Get('options') @ApiOperation({ summary: 'العملاء والمراحل والقنوات + صلاحيات الشاشة' }) options(@CurrentUser() u: AuthUser) { return this.svc.options(u); }
  @Get('opportunities') @ApiOperation({ summary: 'فرص المبيعات + ملخص المسار لكل مرحلة (قيمة بـ Money)' }) listOpps(@CurrentUser() u: AuthUser, @Query('customerId') customerId?: string, @Query('stage') stage?: string, @Query('q') q?: string) { return this.svc.listOpps(u, { customerId, stage, q }); }
  @Post('opportunities') @UseGuards(CrmAddGuard) @Idempotent() @ApiOperation({ summary: 'فرصة جديدة — OP-سنة-nnnnn بدون فجوات' }) createOpp(@CurrentUser() u: AuthUser, @Body() dto: CreateOppDto, @Req() req: Request) { return this.svc.createOpp(u, dto, req); }
  @Get('opportunities/:id') getOpp(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.getOpp(u, id); }
  @Patch('opportunities/:id') @UseGuards(CrmEditGuard) @ApiOperation({ summary: 'تعديل فرصة/نقلها بين المراحل (rev إلزامي)' }) updateOpp(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateOppDto, @Req() req: Request) { return this.svc.updateOpp(u, id, dto, req); }
  @Post('opportunities/:id/cancel') @HttpCode(200) @UseGuards(CrmEditGuard) @Idempotent() @ApiOperation({ summary: 'إلغاء فرصة بسبب بدل الحذف' }) cancelOpp(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelDto, @Req() req: Request) { return this.svc.cancelOpp(u, id, dto, req); }
  @Get('activities') @ApiOperation({ summary: 'أنشطة التواصل + عدد المتابعات المستحقة' }) listActs(@CurrentUser() u: AuthUser, @Query('customerId') customerId?: string, @Query('q') q?: string, @Query('due') due?: string) { return this.svc.listActs(u, { customerId, q, due }); }
  @Post('activities') @UseGuards(CrmAddGuard) @Idempotent() @ApiOperation({ summary: 'نشاط تواصل جديد — AC-سنة-nnnnn بدون فجوات' }) createAct(@CurrentUser() u: AuthUser, @Body() dto: CreateActivityDto, @Req() req: Request) { return this.svc.createAct(u, dto, req); }
  @Post('activities/:id/complete') @HttpCode(200) @UseGuards(CrmEditGuard) @Idempotent() @ApiOperation({ summary: 'تعليم المتابعة كمنجزة' }) completeAct(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RevDto, @Req() req: Request) { return this.svc.completeAct(u, id, dto, req); }
  @Post('activities/:id/cancel') @HttpCode(200) @UseGuards(CrmEditGuard) @Idempotent() @ApiOperation({ summary: 'إلغاء نشاط بسبب بدل الحذف' }) cancelAct(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelDto, @Req() req: Request) { return this.svc.cancelAct(u, id, dto, req); }
}
