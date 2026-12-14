import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../auth/auth.types';

const userOf = (ctx: ExecutionContext): AuthUser => ctx.switchToHttp().getRequest().user;
const deny = () => new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 مالكش صلاحية على المتابعة والتفويضات' });

/** المتابعة والتفويضات: لازم المستخدم يكون عنده صلاحية عرض على صفحة واحدة على الأقل */
@Injectable()
export class AnyViewGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const u = userOf(ctx);
    if (u.role === 'admin' || Object.values(u.permissions.pages).some((p) => p.view)) return true;
    throw deny();
  }
}

/** التفويض: لازم يكون فيه حاجة تتفوّض — يقدر يعدّل، أو معتمِد (باسمه أو بدوره) */
@Injectable()
export class DelegateGuard implements CanActivate {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const u = userOf(ctx);
    if (u.role === 'admin' || u.permissions.manageUsers || u.permissions.editData) return true;
    const rs = await this.ds.query(`SELECT 1 FROM approval_level_approvers WHERE (approver_type = 'USER' AND approver_ref = $1) OR (approver_type = 'ROLE' AND approver_ref = $2) LIMIT 1`, [u.id, u.role]);
    if (rs.length) return true;
    throw deny();
  }
}
