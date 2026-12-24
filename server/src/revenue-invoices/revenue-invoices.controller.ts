import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequireAnyPerm, RequirePerms } from '../authz/decorators';
import { Idempotent } from '../common/idempotency';
import { CreateRevenueInvoiceDto, RevenueInvoiceActionDto } from './revenue-invoices.dto';
import { REVENUE_PAGES } from '../gl/revenue.service';
import { RevenueInvoicesService } from './revenue-invoices.service';

@ApiTags('v1 revenue')
@ApiBearerAuth()
@Controller('v1/revenue-invoices')
export class RevenueInvoicesController {
  constructor(private readonly svc: RevenueInvoicesService) {}
  @Get() @RequireAnyPerm(...REVENUE_PAGES.map((page) => ({ page, action: 'view' as const }))) @ApiOperation({ summary: 'فواتير إيرادات غير المقاولات' }) list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }
  @Get('options') @RequireAnyPerm({ page: 'gl.reports', action: 'view' }, { page: 'gl.journals', action: 'add' }) @ApiOperation({ summary: 'حسابات الإيراد لكل نوع' }) options() { return this.svc.options(); }
  @Post() @RequirePerms({ page: 'gl.journals', action: 'add' }) @Idempotent() @ApiOperation({ summary: 'فاتورة إيراد جديدة (مسودة)' })
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateRevenueInvoiceDto, @Req() req: Request) { return this.svc.create(u, dto, req); }
  @Post(':id/approve') @RequirePerms({ page: 'gl.journals', action: 'edit' }) @ApiOperation({ summary: 'اعتماد (غير اللي سجّلها)؛ بيع الخامات بيصرف من المخزن' })
  approve(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: RevenueInvoiceActionDto, @Req() req: Request) { return this.svc.approve(u, id, dto, req); }
  @Post(':id/cancel') @RequirePerms({ page: 'gl.journals', action: 'edit' }) @ApiOperation({ summary: 'إلغاء بسبب (قبل الترحيل ومن غير تحصيل)' })
  cancel(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: RevenueInvoiceActionDto, @Req() req: Request) { return this.svc.cancel(u, id, dto, req); }
}
