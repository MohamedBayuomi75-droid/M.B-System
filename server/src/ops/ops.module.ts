import { Controller, Get, MiddlewareConsumer, Module, NestModule, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsISO8601, IsOptional } from 'class-validator';
import { RequirePerms } from '../authz/decorators';
import { OpsService } from './ops.service';
import { RequestStatsMiddleware, RequestStatsService } from './request-stats.service';

export class WeeklyQuery {
  @ApiPropertyOptional({ example: '2026-12-01T00:00:00Z', description: 'بداية الفترة (افتراضي: to − 7 أيام)' }) @IsOptional() @IsISO8601() from?: string;
  @ApiPropertyOptional({ example: '2026-12-08T00:00:00Z', description: 'نهاية الفترة (افتراضي: دلوقتي)' }) @IsOptional() @IsISO8601() to?: string;
}

/** 13.2 (DEC-0155 د-7): ملخص التشغيل للمتابعة الأسبوعية — لمدير النظام بس */
@ApiTags('v1 ops')
@ApiBearerAuth()
@Controller('v1/ops')
@RequirePerms({ flag: 'manageUsers' })
export class OpsController {
  constructor(private readonly svc: OpsService) {}
  @Get('weekly') @ApiOperation({ summary: 'ملخص التشغيل للفترة (افتراضي آخر 7 أيام): الطلبات وp95 والأخطاء، والدخول، والنشاط لكل مجموعة، والنسخ، وفحوص السلامة. أعداد بس' })
  weekly(@Query() q: WeeklyQuery) { return this.svc.weekly(q); }
}

@Module({ controllers: [OpsController], providers: [RequestStatsService, OpsService], exports: [RequestStatsService] })
export class OpsModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestStatsMiddleware).forRoutes('*');
  }
}
