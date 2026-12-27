import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';

/**
 * 403 قبل أي فحص تاني: السجل المركزي مالوش صفحة واحدة (الصلاحية من السجل الأصلي لكل مستند)، فاللي مالوش
 * عرض على أي صفحة مايقراش القايمة، واللي مالوش تعديل على أي صفحة مايعدّلش (حتى من غير ما نكشف وجود المستند).
 */
@Injectable()
export class DocumentsGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<{ method: string; user: AuthUser }>();
    const action = req.method === 'GET' ? 'view' : 'edit';
    const p = req.user.permissions;
    if (p.manageUsers || Object.keys(p.pages).some((page) => hasPagePermission(p, page, action))) return true;
    throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'ليس لديك صلاحية' });
  }
}
