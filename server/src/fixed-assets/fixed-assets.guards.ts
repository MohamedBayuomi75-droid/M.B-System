import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import type { DocAction } from '../authz/doc-actions';

/** الصلاحية قبل فحص الجسم والسجل: من غير صلاحية = 403 مش 400 ولا 404 */
function check(ctx: ExecutionContext, action: 'view' | 'add' | 'edit', doc?: DocAction): boolean {
  const u: AuthUser | undefined = ctx.switchToHttp().getRequest().user;
  if (!u || !hasPagePermission(u.permissions, 'gl.assets', action) || (doc && !u.docActions?.[doc])) throw new ForbiddenException({ statusCode: 403, code: 'FORBIDDEN', message: '🔒 مالكش صلاحية على الأصول الثابتة' });
  return true;
}
@Injectable() export class AssetViewGuard implements CanActivate { canActivate(c: ExecutionContext) { return check(c, 'view'); } }
@Injectable() export class AssetAddGuard implements CanActivate { canActivate(c: ExecutionContext) { return check(c, 'add'); } }
@Injectable() export class AssetEditGuard implements CanActivate { canActivate(c: ExecutionContext) { return check(c, 'edit'); } }
@Injectable() export class AssetApproveGuard implements CanActivate { canActivate(c: ExecutionContext) { return check(c, 'view', 'approve'); } }
@Injectable() export class AssetRejectGuard implements CanActivate { canActivate(c: ExecutionContext) { return check(c, 'view', 'reject'); } }
