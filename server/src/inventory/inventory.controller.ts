import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { Idempotent } from '../common/idempotency';
import { AddCountLineDto, CancelCountDto, CreateCountDto, IssueDto, ReceiptDto, SaveCountLinesDto } from './inventory.dto';
import { InvAddGuard, InvEditGuard } from './inventory.guards';
import { InventoryService } from './inventory.service';

/** تكلفة المخزون والتقييم والجرد (13م.8أ) — متوسط متحرك بـ Money، الجرد بتسويات B-51 */
@ApiTags('v1 inventory')
@ApiBearerAuth()
@Controller('v1/inventory')
export class InventoryController {
  constructor(private readonly svc: InventoryService) {}
  @Get('options') @ApiOperation({ summary: 'الأصناف بتكلفتها + المخازن + المشاريع + صلاحيات الشاشة' }) options(@CurrentUser() u: AuthUser) { return this.svc.options(u); }
  @Post('receipts') @HttpCode(201) @UseGuards(InvAddGuard) @Idempotent() @ApiOperation({ summary: 'استلام بتكلفة وحدة — المتوسط المتحرك بيتحسب على السيرفر (6 خانات HALF_UP)' })
  receive(@CurrentUser() u: AuthUser, @Body() dto: ReceiptDto, @Req() req: Request) { return this.svc.receive(u, dto, req); }
  @Post('issues') @HttpCode(201) @UseGuards(InvAddGuard) @Idempotent() @ApiOperation({ summary: 'صرف بتكلفة المتوسط وقت الحركة (مثبّتة) — الرصيد السالب ممنوع (B-50)' })
  issue(@CurrentUser() u: AuthUser, @Body() dto: IssueDto, @Req() req: Request) { return this.svc.issue(u, dto, req); }
  @Get('valuation') @ApiOperation({ summary: 'تقييم المخزون: كمية × متوسط التكلفة (إجمالي أو مخزن واحد) — asOf=YYYY-MM-DD لتاريخ سابق' })
  valuation(@CurrentUser() u: AuthUser, @Query('locationId') locationId?: string, @Query('category') category?: string, @Query('asOf') asOf?: string) { return this.svc.valuation(u, locationId, category, asOf); }
  @Get('counts') @ApiOperation({ summary: 'مستندات الجرد' }) listCounts(@CurrentUser() u: AuthUser) { return this.svc.listCounts(u); }
  @Post('counts') @HttpCode(201) @UseGuards(InvAddGuard) @Idempotent() @ApiOperation({ summary: 'جرد جديد لمخزن — SC-سنة-nnnnn بدون فجوات، والكمية الدفترية بتتثبّت وقت الإنشاء' })
  createCount(@CurrentUser() u: AuthUser, @Body() dto: CreateCountDto, @Req() req: Request) { return this.svc.createCount(u, dto, req); }
  @Get('counts/:id') getCount(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.svc.getCount(u, id); }
  @Post('counts/:id/lines') @HttpCode(200) @UseGuards(InvEditGuard) @Idempotent() @ApiOperation({ summary: 'إدخال الكميات الفعلية (مسودة، rev إلزامي)' })
  saveLines(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: SaveCountLinesDto, @Req() req: Request) { return this.svc.saveLines(u, id, dto, req); }
  @Post('counts/:id/add-line') @HttpCode(200) @UseGuards(InvEditGuard) @Idempotent() @ApiOperation({ summary: 'إضافة صنف رصيده الدفتري صفر' })
  addLine(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: AddCountLineDto, @Req() req: Request) { return this.svc.addLine(u, id, dto, req); }
  @Post('counts/:id/submit') @HttpCode(200) @UseGuards(InvEditGuard) @Idempotent() @ApiOperation({ summary: 'إرسال الفروق للاعتماد كتسويات B-51 (قابلة للإعادة)' })
  submit(@CurrentUser() u: AuthUser, @Param('id') id: string, @Req() req: Request) { return this.svc.submit(u, id, req); }
  @Post('counts/:id/cancel') @HttpCode(200) @UseGuards(InvEditGuard) @Idempotent() @ApiOperation({ summary: 'إلغاء مسودة جرد بسبب' })
  cancel(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: CancelCountDto, @Req() req: Request) { return this.svc.cancel(u, id, dto, req); }
}
