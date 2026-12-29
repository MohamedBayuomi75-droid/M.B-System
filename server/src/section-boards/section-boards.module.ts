import { Controller, ForbiddenException, Get, Injectable, Module } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { CurrentUser } from '../authz/decorators';
import { sharedRows } from '../common/coalesce';
import { canRead, inProjectScope } from '../data/policy';

/**
 * أعداد لوحات الأقسام: عدد السجلات لكل صفحة المستخدم يقدر يشوفها، في نطاق مشاريعه. أعداد بس، من غير أي بيانات.
 * الصفحة اللي مالهاش عدد واضح (تقارير، مقارنة، محاسبة، أرشيف) لوحتها بتظهر من غير رقم.
 */
type J = Record<string, unknown>;
interface Count { page: string; collection: string; scopedUsersHidden?: true; keep?: (d: J) => boolean }
const COUNTS: readonly Count[] = [
  { page: 'projects', collection: 'projects' },
  { page: 'equipment', collection: 'equipment' },
  // العملاء مايظهروش لمستخدم بنطاق مشاريع (زي البحث وأرشيف العملاء)
  { page: 'clients.customers', collection: 'clients.customers', scopedUsersHidden: true },
  { page: 'clients.workSurveys', collection: 'clients.workSurveys' },
  { page: 'clients.boqs', collection: 'clients.boqs' },
  { page: 'clients.contracts', collection: 'clients.contracts' },
  { page: 'clients.invoices', collection: 'clients.invoices' },
  { page: 'clients.guarantees', collection: 'clients.guarantees' },
  { page: 'clients.crm', collection: 'clients.opportunities' },
  { page: 'clients.collections', collection: 'clients.collections' },
  { page: 'ledger.suppliers', collection: 'ledger.suppliers' },
  { page: 'ledger.invoices', collection: 'ledger.invoices', keep: (d) => !d.isReturn },
  { page: 'ledger.returns', collection: 'ledger.invoices', keep: (d) => !!d.isReturn },
  { page: 'ledger.payments', collection: 'ledger.payments' },
  { page: 'expenses', collection: 'expenses' },
  { page: 'costs', collection: 'costs' },
];

@Injectable()
export class SectionBoardsService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  private allowed(u: AuthUser, c: Count) {
    if (!hasPagePermission(u.permissions, c.page, 'view') || !canRead(u, c.collection)) return false;
    return !(c.scopedUsersHidden && u.projectScope && u.role !== 'admin');
  }
  /** الأصول الثابتة في جدولها المباشر: النشطة بس وفي نطاق مشاريع المستخدم، نفس رقم «أصول نشطة» في السجل */
  private async activeAssets(u: AuthUser): Promise<number> {
    const scope = u.role !== 'admin' && u.projectScope ? u.projectScope : null;
    const [r] = await this.ds.query(`SELECT count(*)::int AS n FROM fixed_assets WHERE status = 'نشط' AND ($1::text[] IS NULL OR project_id = ANY($1::text[]))`, [scope]);
    return r.n;
  }
  async counts(u: AuthUser) {
    const mine = COUNTS.filter((c) => this.allowed(u, c)), assets = hasPagePermission(u.permissions, 'gl.assets', 'view');
    if (!mine.length && !assets) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'ليس لديك صلاحية' });
    const entries = await Promise.all(mine.map(async (c): Promise<readonly [string, number]> => {
      const rows = await sharedRows(this.ds, c.collection);
      const visible = rows.filter((r) => inProjectScope(u, c.collection, { ...r.data, id: r.id }) && (!c.keep || c.keep(r.data as J)));
      return [c.page, visible.length];
    }));
    if (assets) entries.push(['gl.assets', await this.activeAssets(u)]);
    return { counts: Object.fromEntries(entries) };
  }
}

@ApiTags('v1 section-boards')
@ApiBearerAuth()
@Controller('v1/section-boards')
export class SectionBoardsController {
  constructor(private readonly svc: SectionBoardsService) {}
  @Get() @ApiOperation({ summary: 'أعداد لوحات الأقسام: عدد السجلات لكل صفحة المستخدم يقدر يشوفها (أعداد بس، بنطاق مشاريعه)' })
  counts(@CurrentUser() u: AuthUser) { return this.svc.counts(u); }
}

@Module({ controllers: [SectionBoardsController], providers: [SectionBoardsService] })
export class SectionBoardsModule {}
