import { Controller, ForbiddenException, Get, Injectable, Module, Query } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { CurrentUser } from '../authz/decorators';
import { sharedRows } from '../common/coalesce';
import { canRead, inProjectScope } from '../data/policy';
import { buildReport, RepData, repRange, REPORT_TABS, ReportTab, TAB_LABEL } from './hr-reports-rules';

/** 13م.4هـ (DEC-0156 م-2، ق-4): تقارير الموارد البشرية محسوبة في السيرفر. قراءة بس، من غير جداول جديدة. الصلاحية: صفحة `reports`، وكل مجموعة بقراءتها ونطاق مشاريعها. */
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const deny = () => new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'ليس لديك صلاحية' });

export class HrReportQuery {
  @ApiProperty({ enum: REPORT_TABS }) @IsIn(REPORT_TABS as unknown as string[]) tab: ReportTab;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(2000) @Max(2100) year?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(12) month?: number;
  @ApiPropertyOptional() @IsOptional() @Matches(DAY) from?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(DAY) to?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(30) kind?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) q?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) type?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) project?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) status?: string;
}

const COLLS: Record<keyof RepData, string> = {
  expenses: 'expenses', projects: 'projects', departments: 'departments', performanceReviews: 'performanceReviews', resourceTransfers: 'resourceTransfers',
  leaves: 'leaves', attendance: 'attendance', workerAttendance: 'workerAttendance', equipmentLogs: 'equipmentLogs', workerPenalties: 'workerPenalties',
  employeePenalties: 'employeePenalties', workerPayments: 'workerPayments', employees: 'employees', workers: 'workers', supervisors: 'supervisors', drivers: 'drivers', equipment: 'equipment',
};
/** المجموعات اللازمة لكل تقرير (عشان ما نحمّلش الكل) */
const NEED: Record<ReportTab, (keyof RepData)[]> = {
  expenses: ['expenses', 'employees', 'workers', 'supervisors', 'drivers', 'equipment'], projects: ['projects'], departments: ['departments', 'employees', 'workers', 'supervisors', 'drivers', 'equipment'],
  performance: ['performanceReviews'], transfers: ['resourceTransfers'], penalties: ['workerPenalties', 'employeePenalties', 'workerPayments', 'employees', 'workers', 'supervisors', 'drivers'],
  leaves: ['leaves', 'employees'], attendance: ['attendance', 'employees'], daily: ['workerAttendance', 'equipmentLogs', 'workers', 'supervisors', 'drivers', 'equipment'],
};

@Injectable()
export class HrReportsService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  async report(u: AuthUser, q: HrReportQuery) {
    if (!hasPagePermission(u.permissions, 'reports', 'view')) throw deny();
    const need = NEED[q.tab];
    const data = Object.fromEntries((Object.keys(COLLS) as (keyof RepData)[]).map((k) => [k, [] as any[]])) as unknown as RepData;
    await Promise.all(need.map(async (k) => {
      const path = COLLS[k];
      if (!canRead(u, path)) return;
      const rows = await sharedRows(this.ds, path);
      (data as any)[k] = rows.filter((r: any) => inProjectScope(u, path, { ...r.data, id: r.id })).map((r: any) => ({ ...r.data, id: r.id }));
    }));
    const r = repRange(q.year || 0, q.month || 0, q.from, q.to);
    return { ...buildReport(q.tab, data, { from: r.from, to: r.to, kind: q.kind, q: q.q, type: q.type, project: q.project, status: q.status }), period: r, tabs: REPORT_TABS.map((t) => ({ id: t, label: TAB_LABEL[t] })) };
  }
}

@ApiTags('v1 hr-reports')
@ApiBearerAuth()
@Controller('v1')
export class HrReportsController {
  constructor(private readonly svc: HrReportsService) {}
  @Get('hr-reports') @ApiOperation({ summary: 'تقرير موارد بشرية (مصاريف، مشاريع، أقسام، أداء، حركة، جزاءات، إجازات، حضور، يوميات) محسوب في السيرفر بفلاتر الفترة' })
  report(@CurrentUser() u: AuthUser, @Query() q: HrReportQuery) { return this.svc.report(u, q); }
}

@Module({ controllers: [HrReportsController], providers: [HrReportsService] })
export class HrReportsModule {}
