import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import { isKind, KIND_META } from './party-status.rules';

/** صلاحية «حذف» على صفحة النوع قبل فحص الجسم (403 قبل 400) */
@Injectable()
export class PartyStatusGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest();
    const u: AuthUser | undefined = req.user;
    const kind = String(req.params?.kind ?? '');
    const ok = !!u && (u.permissions.manageUsers || (isKind(kind) && hasPagePermission(u.permissions, KIND_META[kind].page, 'delete')));
    if (!ok) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'مالكش صلاحية الحذف/الإيقاف على الشاشة دي' });
    return true;
  }
}
