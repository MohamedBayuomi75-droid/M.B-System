import { Body, Controller, Get, Param, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { Idempotent } from '../common/idempotency';
import { ApproveTemplateDto, BatchActionDto, GenerateBatchDto, ReconciliationQuery } from './gl.dto';
import { PostingService } from './posting.service';

/** الترحيل «الظل» من المستندات (10.4، DEC-0148 د-7): القوالب واعتمادها، ودفعات الترحيل (توليد ← اعتماد ← ترحيل) */
@ApiTags('v1 gl')
@ApiBearerAuth()
@Controller('v1/gl/posting')
export class PostingController {
  constructor(private readonly svc: PostingService) {}
  @Get('templates') @ApiOperation({ summary: 'قوالب الترحيل بسطورها وحساباتها وحالة اعتماد نسختها' }) templates(@CurrentUser() u: AuthUser) { return this.svc.templates(u); }
  @Post('templates/:docType/approve') @ApiOperation({ summary: 'اعتماد نسخة القالب (المدير المالي)' }) approve(@CurrentUser() u: AuthUser, @Param('docType') docType: string, @Body() dto: ApproveTemplateDto) { return this.svc.approveTemplate(u, docType, dto.note); }
  @Get('reconciliation') @ApiOperation({ summary: 'مطابقة الحسابات الفرعية (الموردين والمستحقات) بالأستاذ لحد تاريخ، بالفروق المفسّرة (افتتاحي، مش مترحّل، الشهر الجاري) والمش مفسّرة' })
  reconciliation(@CurrentUser() u: AuthUser, @Query() q: ReconciliationQuery) { return this.svc.reconciliation(u, q); }
  @Get('status') @ApiOperation({ summary: 'حالة القيد لمستندات من نوع واحد (docType + ids مفصولة بفاصلة): القيد الأصلي وقيد العكس' })
  status(@CurrentUser() u: AuthUser, @Query('docType') docType: string, @Query('ids') ids: string) { return this.svc.statusOf(u, docType, ids); }
  @Get('batches') @ApiOperation({ summary: 'دفعات الترحيل' }) list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }
  @Get('batches/:id') @ApiOperation({ summary: 'دفعة بقيودها والمستندات المتخطّاة بأسبابها' }) get(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.svc.get(u, id); }
  @Post('batches') @Idempotent() @ApiOperation({ summary: 'توليد دفعة: قيد مسودة لكل مستند في الفترة مالوش قيد (بقالب معتمد) — Idempotency-Key إلزامي' }) generate(@CurrentUser() u: AuthUser, @Body() dto: GenerateBatchDto) { return this.svc.generate(u, dto); }
  @Post('batches/:id/submit') @ApiOperation({ summary: 'إرسال الدفعة للاعتماد (كوحدة)' }) submit(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: BatchActionDto, @Req() req: Request) { return this.svc.submit(u, id, dto, req); }
  @Post('batches/:id/cancel') @ApiOperation({ summary: 'إلغاء دفعة مسودة بسبب (المستندات بترجع متاحة)' }) cancel(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: BatchActionDto) { return this.svc.cancel(u, id, dto); }
  @Post('batches/:id/post') @ApiOperation({ summary: 'ترحيل الدفعة المعتمدة كلها في معاملة واحدة (المدير المالي، غير اللي ولّدها)' }) post(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: BatchActionDto) { return this.svc.post(u, id, dto); }
}
