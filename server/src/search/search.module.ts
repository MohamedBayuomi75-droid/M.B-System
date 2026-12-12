import { BadRequestException, Controller, ForbiddenException, Get, Injectable, Module, Query } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { CurrentUser } from '../authz/decorators';
import { sharedRows } from '../common/coalesce';
import { arBase } from '../common/collate';
import { inProjectScope } from '../data/policy';

/**
 * بحث شامل من الهيدر (اقتراح 8): عملاء، مشاريع، موردين، موظفين، مواقع.
 * - الصلاحية على كل نوع لوحده (صفحة العرض بتاعته)، والنتيجة بتتفلتر بنطاق المشاريع. مفيش بيانات حساسة في النتيجة (اسم + كود + حالة بس).
 * - قراءة بس، ومفيش جداول جديدة. 403 قبل 400 (مستخدم مالوش أي صفحة بحث ماياخدش حتى رسالة الإدخال).
 */
type J = Record<string, unknown>;
type Row = { id: string; rev: number; data: J };
const s = (v: unknown) => (v == null ? '' : String(v));
const deny = () => new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'ليس لديك صلاحية' });

interface Kind { type: string; label: string; collection: string; page: string; route: string; open: boolean; scoped: boolean; sub: (d: J) => string }
export const SEARCH_KINDS: readonly Kind[] = [
  { type: 'customers', label: 'العملاء', collection: 'clients.customers', page: 'clients.customers', route: '/customers', open: false, scoped: true, sub: (d) => s(d.phone) },
  { type: 'projects', label: 'المشاريع', collection: 'projects', page: 'projects', route: '/projects', open: true, scoped: false, sub: (d) => s(d.status) },
  { type: 'suppliers', label: 'الموردين', collection: 'ledger.suppliers', page: 'ledger.suppliers', route: '/suppliers', open: false, scoped: false, sub: (d) => s(d.phone) },
  { type: 'employees', label: 'الموظفين', collection: 'employees', page: 'employees', route: '/employees', open: true, scoped: false, sub: (d) => s(d.job ?? d.title) },
  { type: 'sites', label: 'المواقع', collection: 'sites', page: 'projects', route: '/sites', open: false, scoped: false, sub: (d) => s(d.status) },
];
const LIMIT = 5;

export class SearchQuery {
  @ApiPropertyOptional({ description: 'نص البحث (حرفين على الأقل)' }) @IsOptional() @IsString() @MaxLength(100) q?: string;
}

@Injectable()
export class SearchService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  /** العملاء مربوطين بمشاريع بقواعد خاصة: مستخدم بنطاق مشاريع (مش مدير) مايشوفهمش (زي أرشيف العملاء) */
  private allowed(u: AuthUser, k: Kind) {
    if (!hasPagePermission(u.permissions, k.page, 'view')) return false;
    if (k.scoped && u.projectScope && u.role !== 'admin') return false;
    return true;
  }
  async search(u: AuthUser, q?: string) {
    const kinds = SEARCH_KINDS.filter((k) => this.allowed(u, k));
    if (!kinds.length) throw deny();
    const needle = s(q).trim().toLowerCase();
    if (needle.length < 2) throw new BadRequestException({ statusCode: 400, code: 'QUERY_TOO_SHORT', message: 'اكتب حرفين على الأقل' });
    const groups = await Promise.all(kinds.map(async (k) => {
      const rows = (await sharedRows(this.ds, k.collection)) as Row[];
      const hits = rows
        .filter((r) => inProjectScope(u, k.collection, { ...r.data, id: r.id }))
        .filter((r) => `${s(r.data.name)} ${s(r.data.code)} ${r.id}`.toLowerCase().includes(needle))
        .map((r) => ({ id: r.id, name: s(r.data.name) || r.id, code: s(r.data.code), sub: k.sub(r.data) }))
        .sort((a, b) => arBase(a.name, b.name));
      return { type: k.type, label: k.label, route: k.route, open: k.open, total: hits.length, items: hits.slice(0, LIMIT) };
    }));
    return { q: needle, groups: groups.filter((g) => g.total > 0) };
  }
}

@ApiTags('v1 search')
@ApiBearerAuth()
@Controller('v1/search')
export class SearchController {
  constructor(private readonly svc: SearchService) {}
  @Get() @ApiOperation({ summary: 'بحث شامل: عملاء/مشاريع/موردين/موظفين/مواقع — بصلاحية كل نوع ونطاق المشاريع (اسم وكود وحالة بس)' })
  search(@CurrentUser() u: AuthUser, @Query() q: SearchQuery) { return this.svc.search(u, q.q); }
}

@Module({ controllers: [SearchController], providers: [SearchService] })
export class SearchModule {}
