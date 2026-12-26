import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { Idempotent } from '../common/idempotency';
import { AssetPaymentsService } from './asset-payments.service';
import { AssetActionDto, AssetListQuery, AssetPaymentDto, CreateAssetDto, DepreciationQuery, DepreciationRunDto, DisposalDto, DisposalQuery, UpdateAssetDto } from './fixed-assets.dto';
import { AssetAddGuard, AssetApproveGuard, AssetEditGuard, AssetRejectGuard, AssetViewGuard } from './fixed-assets.guards';
import { DepreciationService } from './depreciation.service';
import { FixedAssetsService } from './fixed-assets.service';

/** سجل الأصول الثابتة والإهلاك الشهري والبيع (الدفعة 5) */
@ApiTags('v1 fixed assets')
@ApiBearerAuth()
@Controller('v1/fixed-assets')
export class FixedAssetsController {
  constructor(private readonly svc: FixedAssetsService, private readonly dep: DepreciationService, private readonly pay: AssetPaymentsService) {}
  @Get() @UseGuards(AssetViewGuard) @ApiOperation({ summary: 'سجل الأصول: التكلفة ومجمع الإهلاك وصافي القيمة الدفترية والحالة' }) list(@CurrentUser() u: AuthUser, @Query() q: AssetListQuery) { return this.svc.list(u, q); }
  @Get('options') @UseGuards(AssetViewGuard) @ApiOperation({ summary: 'الفئات ومراكز التكلفة والمعدات والموردين' }) options(@CurrentUser() u: AuthUser) { return this.svc.options(u); }
  @Post() @HttpCode(201) @UseGuards(AssetAddGuard) @Idempotent() @ApiOperation({ summary: 'أصل جديد بانتظار الاعتماد (FA-nnnnn بدون فجوات)' }) create(@CurrentUser() u: AuthUser, @Body() dto: CreateAssetDto) { return this.svc.create(u, dto); }

  @Get('depreciation/preview') @UseGuards(AssetViewGuard) @ApiOperation({ summary: 'معاينة إهلاك شهر: قسط كل أصل والمجموع (من غير حفظ)' }) preview(@CurrentUser() u: AuthUser, @Query() q: DepreciationQuery) { return this.dep.preview(u, q.month); }
  @Get('depreciation/runs') @UseGuards(AssetViewGuard) @ApiOperation({ summary: 'تشغيلات الإهلاك وقيودها' }) runs(@CurrentUser() u: AuthUser) { return this.dep.runs(u); }
  @Get('depreciation/runs/:id') @UseGuards(AssetViewGuard) run(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.dep.run(u, id); }
  @Post('depreciation/runs') @HttpCode(201) @UseGuards(AssetAddGuard) @Idempotent() @ApiOperation({ summary: 'تشغيل إهلاك الشهر بانتظار الاعتماد (الشهر لنفس الأصل مرة واحدة)' }) createRun(@CurrentUser() u: AuthUser, @Body() dto: DepreciationRunDto) { return this.dep.create(u, dto); }
  @Post('depreciation/runs/:id/approve') @HttpCode(200) @UseGuards(AssetApproveGuard) @Idempotent() @ApiOperation({ summary: 'اعتماد التشغيل: بيرحّل قيد الإهلاك (فصل المهام)' }) approveRun(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AssetActionDto) { return this.dep.approve(u, id, dto); }
  @Post('depreciation/runs/:id/reject') @HttpCode(200) @UseGuards(AssetRejectGuard) @Idempotent() rejectRun(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AssetActionDto) { return this.dep.reject(u, id, dto); }
  @Post('depreciation/runs/:id/cancel') @HttpCode(200) @UseGuards(AssetEditGuard) @Idempotent() @ApiOperation({ summary: 'إلغاء آخر تشغيل بسبب (المعتمد بقيد عكسي)' }) cancelRun(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AssetActionDto) { return this.dep.cancel(u, id, dto); }

  @Post('disposals/:id/approve') @HttpCode(200) @UseGuards(AssetApproveGuard) @Idempotent() @ApiOperation({ summary: 'اعتماد البيع/الاستبعاد: بيقفل التكلفة والمجمع ويرحّل الربح أو الخسارة' }) approveDisposal(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AssetActionDto) { return this.svc.approveDisposal(u, id, dto); }
  @Post('disposals/:id/reject') @HttpCode(200) @UseGuards(AssetRejectGuard) @Idempotent() rejectDisposal(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AssetActionDto) { return this.svc.rejectDisposal(u, id, dto); }
  @Post('disposals/:id/cancel') @HttpCode(200) @UseGuards(AssetEditGuard) @Idempotent() cancelDisposal(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AssetActionDto) { return this.svc.cancelDisposal(u, id, dto); }

  @Get('payments') @UseGuards(AssetViewGuard) @ApiOperation({ summary: 'سدادات موردي الأصول (2216) والمتبقي لكل مورد وأصل' }) payments(@CurrentUser() u: AuthUser) { return this.pay.list(u); }
  @Post('payments') @HttpCode(201) @UseGuards(AssetAddGuard) @Idempotent() @ApiOperation({ summary: 'سداد التزام شراء أصل بالآجل — بانتظار الاعتماد (AP بدون فجوات، ومن غير تجاوز المتبقي)' }) createPayment(@CurrentUser() u: AuthUser, @Body() dto: AssetPaymentDto) { return this.pay.create(u, dto); }
  @Post('payments/:id/approve') @HttpCode(200) @UseGuards(AssetApproveGuard) @Idempotent() @ApiOperation({ summary: 'اعتماد السداد: مدين 2216 / دائن الخزنة أو البنك (فصل المهام)' }) approvePayment(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AssetActionDto) { return this.pay.approve(u, id, dto); }
  @Post('payments/:id/reject') @HttpCode(200) @UseGuards(AssetRejectGuard) @Idempotent() rejectPayment(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AssetActionDto) { return this.pay.reject(u, id, dto); }
  @Post('payments/:id/cancel') @HttpCode(200) @UseGuards(AssetEditGuard) @Idempotent() @ApiOperation({ summary: 'إلغاء السداد بسبب (المعتمد بقيد عكسي)' }) cancelPayment(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AssetActionDto) { return this.pay.cancel(u, id, dto); }

  @Get(':id') @UseGuards(AssetViewGuard) @ApiOperation({ summary: 'بطاقة الأصل بأقساطه وقيوده وحركة استبعاده' }) get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get(u, id); }
  @Patch(':id') @UseGuards(AssetEditGuard) @ApiOperation({ summary: 'تعديل البطاقة (rev إلزامي؛ بعد الاعتماد: العمر والنسبة والتخريدية والمركز والمعدة والاسم بس)' }) update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateAssetDto) { return this.svc.update(u, id, dto); }
  @Post(':id/approve') @HttpCode(200) @UseGuards(AssetApproveGuard) @Idempotent() @ApiOperation({ summary: 'اعتماد الأصل: بيرحّل قيد الشراء (فصل المهام)' }) approve(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AssetActionDto) { return this.svc.approve(u, id, dto); }
  @Post(':id/reject') @HttpCode(200) @UseGuards(AssetRejectGuard) @Idempotent() reject(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AssetActionDto) { return this.svc.reject(u, id, dto); }
  @Post(':id/cancel') @HttpCode(200) @UseGuards(AssetEditGuard) @Idempotent() @ApiOperation({ summary: 'إلغاء بسبب (الرقم بيفضل، والمعتمد بقيد عكسي)' }) cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AssetActionDto) { return this.svc.cancel(u, id, dto); }
  @Get(':id/disposal-preview') @UseGuards(AssetViewGuard) @ApiOperation({ summary: 'صافي القيمة الدفترية والربح أو الخسارة لو الأصل خرج في التاريخ ده' }) disposalPreview(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() q: DisposalQuery) { return this.svc.disposalPreview(u, id, q); }
  @Post(':id/disposals') @HttpCode(201) @UseGuards(AssetEditGuard) @Idempotent() @ApiOperation({ summary: 'بيع أو استبعاد أصل — بانتظار الاعتماد' }) dispose(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DisposalDto) { return this.svc.dispose(u, id, dto); }
}
