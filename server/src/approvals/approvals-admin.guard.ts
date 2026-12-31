import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';

/** تعديل مسارات الاعتماد لمدير النظام نفسه بس: المتفوّض في إدارة المستخدمين مايعيّنش معتمدين (وقبل فحص الجسم) */
@Injectable()
export class ApprovalsAdminGuard implements CanActivate {
  canActivate(c: ExecutionContext): boolean {
    if (c.switchToHttp().getRequest<{ user?: AuthUser }>().user?.role === 'admin') return true;
    throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: 'تعديل مسارات الاعتماد لمدير النظام بس' });
  }
}
