import { Body, Controller, Get, Param, Post, Put, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { Idempotent } from '../common/idempotency';
import { CreateOpeningDto, OpeningActionDto, OpeningLinesDto } from './gl.dto';
import { OpeningService } from './opening.service';

/** الأرصدة الافتتاحية (10.6، DEC-0148 د-10، Policy F): النموذج، والسطور من Excel، والمطابقة بالبرنامج، والاعتماد، والقيد الافتتاحي */
@ApiTags('v1 gl')
@ApiBearerAuth()
@Controller('v1/gl/opening')
export class OpeningController {
  constructor(private readonly svc: OpeningService) {}
  @Get() @ApiOperation({ summary: 'مجموعات الأرصدة الافتتاحية' }) list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }
  @Post() @Idempotent() @ApiOperation({ summary: 'مجموعة افتتاحية جديدة (افتراضي 2027-01-01) — واحدة شغّالة لكل تاريخ' }) create(@CurrentUser() u: AuthUser, @Body() dto: CreateOpeningDto) { return this.svc.create(u, dto.asOf); }
  @Get(':id') @ApiOperation({ summary: 'المجموعة بسطورها ومجاميعها ومطابقتها بأرصدة البرنامج' }) get(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.svc.get(u, id); }
  @Get(':id/template') @ApiOperation({ summary: 'نموذج Excel مقترح بأرصدة البرنامج يوم قبل التاريخ (والخزاين فاضية للجرد)' }) template(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.svc.template(u, id); }
  @Put(':id/lines') @ApiOperation({ summary: 'استبدال السطور من الملف (الأكواد ← المعرّفات، والطرف إلزامي على حسابات المراقبة)' }) setLines(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: OpeningLinesDto) { return this.svc.setLines(u, id, dto); }
  @Post(':id/submit') @ApiOperation({ summary: 'إرسال للاعتماد (متوازنة، والفروق محتاجة قبول صريح بسبب)' }) submit(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: OpeningActionDto, @Req() req: Request) { return this.svc.submit(u, id, dto, req); }
  @Post(':id/cancel') @ApiOperation({ summary: 'إلغاء مسودة بسبب' }) cancel(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: OpeningActionDto) { return this.svc.cancel(u, id, dto); }
  @Post(':id/post') @ApiOperation({ summary: 'ترحيل القيد الافتتاحي (المدير المالي، غير اللي جهّزها)' }) post(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: OpeningActionDto) { return this.svc.post(u, id, dto); }
}
