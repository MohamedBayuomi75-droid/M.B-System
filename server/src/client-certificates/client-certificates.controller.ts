import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { Idempotent } from '../common/idempotency';
import { CancelCertificateDto, CreateCertificateDto, UpdateCertificateDto } from './client-certificates.dto';
import { CertAddGuard, CertEditGuard } from './client-certificates.guards';
import { ClientCertificatesService } from './client-certificates.service';

/** مستخلصات العملاء (13م.6ج) — الاعتماد من /api/v1/approvals */
@ApiTags('v1 client certificates')
@ApiBearerAuth()
@Controller('v1/client-certificates')
export class ClientCertificatesController {
  constructor(private readonly svc: ClientCertificatesService) {}
  @Get() @ApiOperation({ summary: 'قايمة المستخلصات (فلتر العميل/العقد/الحالة)' }) list(@CurrentUser() u: AuthUser, @Query('customerId') customerId?: string, @Query('contractId') contractId?: string, @Query('status') status?: string) { return this.svc.list(u, { customerId, contractId, status }); }
  @Get('options') @ApiOperation({ summary: 'العقود السارية + صلاحيات الشاشة' }) options(@CurrentUser() u: AuthUser) { return this.svc.options(u); }
  @Get('preview/:contractId') @ApiOperation({ summary: 'أساس «السابق» للعقد (آخر مستخلص معتمد) + نسب العقد' }) preview(@CurrentUser() u: AuthUser, @Param('contractId', ParseUUIDPipe) id: string, @Query('date') date?: string) { return this.svc.preview(u, id, date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined); }
  @Post() @UseGuards(CertAddGuard) @Idempotent() @ApiOperation({ summary: 'مستخلص جديد (مسودة) — CC-سنة-nnnnn بدون فجوات، Idempotency-Key إلزامي' }) create(@CurrentUser() u: AuthUser, @Body() dto: CreateCertificateDto, @Req() req: Request) { return this.svc.create(u, dto, req); }
  @Get(':id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get(u, id); }
  @Patch(':id') @UseGuards(CertEditGuard) @ApiOperation({ summary: 'تعديل مستخلص مسودة بس (rev إلزامي)' }) update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCertificateDto, @Req() req: Request) { return this.svc.update(u, id, dto, req); }
  @Post(':id/submit') @HttpCode(200) @UseGuards(CertEditGuard) @Idempotent() @ApiOperation({ summary: 'إرسال المستخلص لمحرك الاعتمادات (فصل المهام إلزامي)' }) submit(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) { return this.svc.submit(u, id, req); }
  @Post(':id/cancel') @HttpCode(200) @UseGuards(CertEditGuard) @Idempotent() @ApiOperation({ summary: 'إلغاء مستخلص بسبب (المعتمد: آخر مستخلص وغير محصّل)' }) cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelCertificateDto, @Req() req: Request) { return this.svc.cancel(u, id, dto, req); }
}
