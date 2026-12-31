import { Body, CanActivate, Controller, ExecutionContext, Get, Headers, Injectable, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../authz/decorators';
import { AlertsService } from './alerts.service';
import { AlertsQuery, AuditQuery, KpisQuery, ThresholdsDto, WarehousesReportQuery } from './kpis.dto';
import { KpisService } from './kpis.service';

/** 403 قبل فحص البيانات: صلاحية تعديل الحدود بتتشاف قبل الـ body */
@Injectable()
export class ThresholdsGuard implements CanActivate {
  constructor(private readonly svc: AlertsService) {}
  canActivate(ctx: ExecutionContext): boolean { this.svc.assertEdit(ctx.switchToHttp().getRequest().user); return true; }
}

/** 11.8: معرّف تحميل اللوحة — الشاشة بتبعته مع طلباتها المتوازية عشان الحساب المشترك يتعمل مرة جوه التحميل ده بس */
const LOAD_HEADER = { name: 'x-load-id', required: false, description: 'معرّف تحميل اللوحة (8–64 حرف/رقم/-/_): الطلبات بنفس المعرّف بتشارك الحساب المشترك جوه التحميل ده بس' };

/** 11.1 (DEC-0150): محرك المؤشرات — وقت الطلب، وكل مؤشر بصلاحية شاشة مصدره ونطاق المشاريع */
@ApiTags('v1 kpis')
@ApiBearerAuth()
@Controller('v1/kpis')
export class KpisController {
  constructor(private readonly svc: KpisService) {}
  @Get() @ApiHeader(LOAD_HEADER) @ApiOperation({ summary: 'المؤشرات (K-01…K-22) بالفترة والمشروع: لكل مؤشر kpiId والقيم، وasOf والفلتر. اللي مالكش صلاحية على مصدره مابيرجعش' })
  list(@CurrentUser() u: AuthUser, @Query() q: KpisQuery, @Headers('x-load-id') load?: string) { this.svc.bindLoad(u, load); return this.svc.compute(u, q); }
  @Get('catalog') @ApiOperation({ summary: 'كتالوج المؤشرات (التعريفات والمسؤول والمصدر)' }) catalog() { return this.svc.catalog(); }
}

/** 11.3: التقارير الإدارية (من نفس محرك المؤشرات) */
@ApiTags('v1 reports')
@ApiBearerAuth()
@Controller('v1/reports')
export class ReportsController {
  constructor(private readonly svc: KpisService) {}
  @Get('projects') @ApiOperation({ summary: 'تقرير المشاريع: الموقف والتنفيذ والتأخير والتكلفة والميزانية والربحية لكل مشروع وللمحفظة (= مؤشرات K-01…K-08)' })
  projects(@CurrentUser() u: AuthUser, @Query() q: KpisQuery) { return this.svc.projectsReport(u, q); }
  @Get('suppliers') @ApiOperation({ summary: 'تقرير الموردين: الرصيد وأعمار الفواتير المفتوحة وفواتير ومدفوعات الفترة لكل مورد (= مؤشرات K-09…K-11)' })
  suppliers(@CurrentUser() u: AuthUser, @Query() q: KpisQuery) { return this.svc.suppliersReport(u, q); }
  @Get('warehouses') @ApiOperation({ summary: 'تقرير المخازن: الرصيد والحد الأدنى وحركة الفترة لكل صنف، كل المخازن أو مخزن واحد (= مؤشر K-12)' })
  warehouses(@CurrentUser() u: AuthUser, @Query() q: WarehousesReportQuery) { return this.svc.warehousesReport(u, q); }
  @Get('labor') @ApiOperation({ summary: 'تقرير العمالة: الحضور والأجر في الفترة، والمستحق والمصروف، والرصيد لكل عامل ومشرف وسواق (= مؤشرات K-13 وK-14)' })
  labor(@CurrentUser() u: AuthUser, @Query() q: KpisQuery) { return this.svc.laborReport(u, q); }
  @Get('equipment') @ApiOperation({ summary: 'تقرير المعدات: الحالة وأيام وساعات التشغيل والوقود والتكلفة لكل معدة في الفترة (= مؤشر K-15)' })
  equipment(@CurrentUser() u: AuthUser, @Query() q: KpisQuery) { return this.svc.equipmentReport(u, q); }
  @Get('finance') @ApiHeader(LOAD_HEADER) @ApiOperation({ summary: 'القوائم المالية للوحة: ملخص قائمة الدخل والميزانية، والخزاين، وفحوص التوازن والمطابقة (= K-08 وK-18 وK-19)' })
  finance(@CurrentUser() u: AuthUser, @Query() q: KpisQuery, @Headers('x-load-id') load?: string) { this.svc.bindLoad(u, load); return this.svc.financeReport(u, q); }
  @Get('approvals') @ApiOperation({ summary: 'الاعتمادات المستنية قراري: الأقدم الأول بعمر كل طلب والمتأخر (= K-20)' })
  approvals(@CurrentUser() u: AuthUser) { return this.svc.approvalsReport(u); }
  @Get('audit') @ApiOperation({ summary: 'تقرير سجل التدقيق: مين عمل إيه وإمتى (تعديلات البيانات، وأحداث الموديولات، وأحداث الأمان والإدارة) — للمدير' })
  audit(@CurrentUser() u: AuthUser, @Query() q: AuditQuery) { return this.svc.auditReport(u, q); }
}

/** 11.7 (د-9): مركز التنبيهات — القواعد بحدودها من الإعدادات، وكل تنبيه بيفتح المستند */
@ApiTags('v1 alerts')
@ApiBearerAuth()
@Controller('v1/alerts')
export class AlertsController {
  constructor(private readonly svc: AlertsService) {}
  @Get() @ApiHeader(LOAD_HEADER) @ApiOperation({ summary: 'التنبيهات: الميزانية، ومستحقات الموردين القديمة، والاعتمادات المتأخرة، وخطوات المشاريع، وبنود السلامة والجودة، ومستندات الأشخاص، ومستندات الأرشيف المنتهية والقريبة من الانتهاء، والأصناف تحت الحد الأدنى — كل قاعدة بصلاحية مصدرها' })
  list(@CurrentUser() u: AuthUser, @Query() q: AlertsQuery, @Headers('x-load-id') load?: string) { this.svc.bindLoad(u, load); return this.svc.list(u, q); }
  @Get('thresholds') @ApiOperation({ summary: 'مدد التنبيه والحدود السارية (المدير أو المدير المالي أو إدارة المستخدمين)' })
  getThresholds(@CurrentUser() u: AuthUser) { return this.svc.getThresholds(u); }
  @Get('periods') @ApiOperation({ summary: 'مدد قرب الانتهاء اللي الشاشات بتعرض بيها (أي مستخدم مسجّل دخول)' })
  periods() { return this.svc.periods(); }
  @Put('thresholds') @UseGuards(ThresholdsGuard) @ApiOperation({ summary: 'حفظ حدود التنبيهات في الإعدادات (المدير أو المدير المالي)' })
  thresholds(@CurrentUser() u: AuthUser, @Body() dto: ThresholdsDto) { return this.svc.saveThresholds(u, dto); }
}
