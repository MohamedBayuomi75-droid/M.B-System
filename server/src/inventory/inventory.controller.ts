import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { Idempotent } from '../common/idempotency';
import { AddCountLineDto, CancelCountDto, ConversionDto, CreateCountDto, InvoiceReceiptDto, SupplierReturnOutDto, IssueDto, ReceiptDto, SaveCountLinesDto, TransferDocDto } from './inventory.dto';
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
  @Post('receipts/from-invoice') @HttpCode(201) @UseGuards(InvAddGuard) @Idempotent() @ApiOperation({ summary: 'استلام بنود فاتورة مورد في مخزن — الكمية والتكلفة من الفاتورة، والمستلم ماعدّيش كمية البند' })
  receiveFromInvoice(@CurrentUser() u: AuthUser, @Body() dto: InvoiceReceiptDto, @Req() req: Request) { return this.svc.receiveFromInvoice(u, dto, req); }
  @Get('invoices') @ApiOperation({ summary: 'فواتير الموردين السارية للاختيار في شاشة الاستلام' }) invoiceChoices(@CurrentUser() u: AuthUser) { return this.svc.invoiceChoices(u); }
  @Get('awaiting') @ApiOperation({ summary: 'فواتير بضاعة المخزن اللي لسه في انتظار الاستلام' }) awaiting(@CurrentUser() u: AuthUser) { return this.svc.awaiting(u); }
  @Get('item-sources') @ApiOperation({ summary: 'بيانات الأصناف من فواتير الموردين: الوصف وكود المورد وآخر مورد وسعر' }) itemSources(@CurrentUser() u: AuthUser) { return this.svc.itemSources(u); }
  @Get('invoice-lines/:id') @ApiOperation({ summary: 'بنود فاتورة مورد: الكمية والسعر والمستلم والباقي والصنف المقترح بالكود الداخلي' }) invoiceLines(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.svc.invoiceLinesOf(u, id); }
  @Post('supplier-returns') @HttpCode(201) @UseGuards(InvAddGuard) @Idempotent() @ApiOperation({ summary: 'خروج بضاعة مرتجع للمورد من المخزن: من المستلم على الفاتورة الأصلية وفي حدود قيمة المرتجع' })
  supplierReturn(@CurrentUser() u: AuthUser, @Body() dto: SupplierReturnOutDto, @Req() req: Request) { return this.svc.supplierReturn(u, dto, req); }
  @Post('conversions') @HttpCode(201) @UseGuards(InvAddGuard) @Idempotent() @ApiOperation({ summary: 'تحويل خامات لصنف: الخامات بتتصرف بتكلفة الأقدم والناتج بيدخل بإجمالي تكلفتها (كله أو لا شيء)' })
  convert(@CurrentUser() u: AuthUser, @Body() dto: ConversionDto, @Req() req: Request) { return this.svc.convert(u, dto, req); }
  @Post('transfers') @HttpCode(201) @UseGuards(InvAddGuard) @Idempotent() @ApiOperation({ summary: 'تحويل بين مخزنين بأكتر من صنف في مستند واحد — كله أو لا شيء، الرصيد السالب ممنوع (B-50)، والطبقات بتنتقل بتكلفتها' })
  transferMany(@CurrentUser() u: AuthUser, @Body() dto: TransferDocDto, @Req() req: Request) { return this.svc.transferMany(u, dto, req); }
  @Get('journals') @ApiOperation({ summary: 'دفاتر المخازن: purchases|transfers|conversions|items (مجمّعة)|item (حركة صنف برصيد جاري)' })
  journals(@CurrentUser() u: AuthUser, @Query('kind') kind?: string, @Query('from') from?: string, @Query('to') to?: string, @Query('locationId') locationId?: string, @Query('itemId') itemId?: string) { return this.svc.journals(u, { kind, from, to, locationId, itemId }); }
  @Get('layers') @ApiOperation({ summary: 'طبقات التكلفة الباقية لصنف (تاريخ الوارد والكمية والتكلفة) — الوارد أولاً يصرف أولاً' })
  layers(@CurrentUser() u: AuthUser, @Query('itemId') itemId?: string, @Query('locationId') locationId?: string, @Query('asOf') asOf?: string) { return this.svc.layers(u, itemId ?? '', locationId, asOf); }
  @Get('conversions') @ApiOperation({ summary: 'دفتر تحويلات الخامات' }) conversions(@CurrentUser() u: AuthUser) { return this.svc.conversions(u); }
  @Post('issues') @HttpCode(201) @UseGuards(InvAddGuard) @Idempotent() @ApiOperation({ summary: 'صرف بتكلفة المتوسط وقت الحركة (مثبّتة) — الرصيد السالب ممنوع (B-50)' })
  issue(@CurrentUser() u: AuthUser, @Body() dto: IssueDto, @Req() req: Request) { return this.svc.issue(u, dto, req); }
  @Get('valuation') @ApiOperation({ summary: 'تقييم المخزون: كمية × متوسط التكلفة (إجمالي أو مخزن واحد) — asOf=YYYY-MM-DD لتاريخ سابق' })
  valuation(@CurrentUser() u: AuthUser, @Query('locationId') locationId?: string, @Query('category') category?: string, @Query('asOf') asOf?: string) { return this.svc.valuation(u, locationId, category, asOf); }
  @Get('counts') @ApiOperation({ summary: 'مستندات الجرد' }) listCounts(@CurrentUser() u: AuthUser) { return this.svc.listCounts(u); }
  @Post('counts') @HttpCode(201) @UseGuards(InvAddGuard) @Idempotent() @ApiOperation({ summary: 'جرد جديد لمخزن — STK-سنة-nnnnn بدون فجوات، والكمية الدفترية بتتثبّت وقت الإنشاء' })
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
