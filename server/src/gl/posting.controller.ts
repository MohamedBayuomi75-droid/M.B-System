import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePerms } from '../authz/decorators';
import { Idempotent } from '../common/idempotency';
import { AutoPostingService } from './auto-posting.service';
import { AccrualMonthDto, BatchActionDto, GenerateBatchDto, ReconciliationQuery, ReviewTemplateDto } from './gl.dto';
import { PostingService } from './posting.service';

/** الترحيل من المستندات: القوالب وسجل تعديلها، واستحقاقات الشهر، ودفعات الترحيل للمستندات المتخطّاة (المستند العادي قيده بيترحّل مع اعتماده) */
@ApiTags('v1 gl')
@ApiBearerAuth()
@Controller('v1/gl/posting')
export class PostingController {
  constructor(private readonly svc: PostingService, private readonly auto: AutoPostingService) {}
  @Get('accruals') @RequirePerms({ page: 'gl.periods', action: 'view' }) @ApiOperation({ summary: 'استحقاقات شهر (أجور، معدات، إطفاء مدفوع مقدماً) اللي هتترحّل لو اتعتمد — قراءة بس' }) accruals(@CurrentUser() u: AuthUser, @Query() q: AccrualMonthDto) { return this.auto.accrualPreview(u, q.month); }
  @Post('accruals/approve') @RequirePerms({ page: 'gl.periods', action: 'edit' }) @Idempotent() @HttpCode(200) @ApiOperation({ summary: 'اعتماد استحقاقات شهر خلص: قيودها بتترحّل في نفس المعاملة (صلاحية الفترات) — Idempotency-Key إلزامي' })
  approveAccruals(@CurrentUser() u: AuthUser, @Body() dto: AccrualMonthDto) { return this.auto.approveAccruals(u, dto.month); }
  @Get('templates') @ApiOperation({ summary: 'قوالب الترحيل بسطورها وحساباتها وسجل تعديلها وعلامة «راجعه المحاسب»' }) templates(@CurrentUser() u: AuthUser) { return this.svc.templates(u); }
  @Post('templates/:docType/review') @RequirePerms({ page: 'gl.posting', action: 'edit' }) @HttpCode(200) @ApiOperation({ summary: 'علامة «راجعه المحاسب» على نسخة القالب أو شيلها — للتوثيق بس، القالب شغّال في الحالتين' })
  review(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Body() dto: ReviewTemplateDto) { return this.svc.reviewTemplate(u, docType, dto); }
  @Get('reconciliation') @ApiOperation({ summary: 'مطابقة الحسابات الفرعية (الموردين والعملاء ومقاولي الباطن والمستحقات) والمخزون بالأستاذ لحد تاريخ، بالفروق المفسّرة (افتتاحي، مش مترحّل، الشهر الجاري) والمش مفسّرة' })
  reconciliation(@CurrentUser() u: AuthUser, @Query() q: ReconciliationQuery) { return this.svc.reconciliationPage(u, q); }
  @Get('status') @ApiOperation({ summary: 'حالة القيد لمستندات من نوع واحد (docType + ids مفصولة بفاصلة): القيد الأصلي وقيد العكس' })
  status(@CurrentUser() u: AuthUser, @Query('docType') docType: string, @Query('ids') ids: string) { return this.svc.statusOf(u, docType, ids); }
  @Get('batches') @ApiOperation({ summary: 'دفعات الترحيل' }) list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }
  @Get('batches/:id') @ApiOperation({ summary: 'دفعة بقيودها والمستندات المتخطّاة بأسبابها' }) get(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.svc.get(u, id); }
  @Post('batches') @Idempotent() @ApiOperation({ summary: 'توليد دفعة: قيد مسودة لكل مستند في الفترة مالوش قيد، لكل أنواع القوالب — Idempotency-Key إلزامي' }) generate(@CurrentUser() u: AuthUser, @Body() dto: GenerateBatchDto) { return this.svc.generate(u, dto); }
  @Post('batches/:id/submit') @ApiOperation({ summary: 'إرسال الدفعة للاعتماد (كوحدة)' }) submit(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: BatchActionDto, @Req() req: Request) { return this.svc.submit(u, id, dto, req); }
  @Post('batches/:id/cancel') @ApiOperation({ summary: 'إلغاء دفعة مسودة بسبب (المستندات بترجع متاحة)' }) cancel(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: BatchActionDto) { return this.svc.cancel(u, id, dto); }
  @Post('batches/:id/post') @ApiOperation({ summary: 'ترحيل الدفعة المعتمدة كلها في معاملة واحدة (المدير المالي، غير اللي ولّدها)' }) post(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: BatchActionDto) { return this.svc.post(u, id, dto); }
}
