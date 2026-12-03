import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { ActivationService } from './activation.service';
import { ActivationRecordDto, ActivationSwitchDto } from './gl.dto';

/** بوابة التفعيل (10.8، DEC-0148 د-1): الفحوصات، والسجل (البروفة، والموافقة المهنية، والتوقيع الكتابي)، ومفتاح التفعيل للأدمن */
@ApiTags('v1 gl')
@ApiBearerAuth()
@Controller('v1/gl/activation')
export class ActivationController {
  constructor(private readonly svc: ActivationService) {}
  @Get('mode') @ApiOperation({ summary: 'حالة المحاسبة (وضع ظل / مفعّلة) — خفيفة' }) mode(@CurrentUser() u: AuthUser) { return this.svc.mode(u); }
  @Get() @ApiOperation({ summary: 'بوابة التفعيل: الحالة، وفحوصات الجاهزية بنتايجها، والسجل' }) status(@CurrentUser() u: AuthUser) { return this.svc.status(u); }
  @Post('records') @ApiOperation({ summary: 'تسجيل البروفة / الموافقة المهنية (المدير المالي)، أو التوقيع الكتابي (المدير المالي بنفسه، بعد البروفة)' }) record(@CurrentUser() u: AuthUser, @Body() dto: ActivationRecordDto) { return this.svc.record(u, dto); }
  @Post('activate') @ApiOperation({ summary: 'مفتاح التفعيل (مدير النظام بس، وكل الفحوصات عدّت، وبسبب) — مفيش ترحيل آلي حي' }) activate(@CurrentUser() u: AuthUser, @Body() dto: ActivationSwitchDto) { return this.svc.activate(u, dto); }
  @Post('deactivate') @ApiOperation({ summary: 'الرجوع لوضع الظل (مدير النظام، بسبب)' }) deactivate(@CurrentUser() u: AuthUser, @Body() dto: ActivationSwitchDto) { return this.svc.deactivate(u, dto); }
}
