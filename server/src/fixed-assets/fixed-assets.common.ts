import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.types';
import { hasPagePermission } from '../authz/effective-permissions';
import type { AssetRow } from './fixed-assets.repository';
import { ACTIVE, DepAsset, depreciable, FULLY, PENDING, remainingOf } from './fixed-assets-rules';

export const bad = (message: string, code = 'VALIDATION') => new BadRequestException({ statusCode: 400, code, message });
export const conflict = (message = 'السجل اتعدّل من حد تاني — حدّث الصفحة', code = 'CONFLICT') => new ConflictException({ statusCode: 409, code, message });
export const forbid = (message = '🔒 ماعندكش صلاحية', code = 'FORBIDDEN') => new ForbiddenException({ statusCode: 403, code, message });
export const notFound = (message = 'الأصل غير موجود') => new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message });
export const can = (u: AuthUser, a: 'view' | 'add' | 'edit') => hasPagePermission(u.permissions, 'gl.assets', a);
export const scoped = (u: AuthUser, projectId: string | null) => u.role === 'admin' || !u.projectScope || (!!projectId && u.projectScope.includes(projectId));
export const reasonOf = (reason: string | undefined, what: string) => { const r = (reason || '').trim(); if (r.length < 3) throw bad(`${what} إلزامي`, 'REASON_REQUIRED'); return r; };
export const depOf = (a: AssetRow): DepAsset => ({ cost: a.cost, salvage: a.salvage, opening: a.opening_accumulated, lifeMonths: a.life_months, annualRate: a.annual_rate, from: a.depreciation_from });
export const statusOf = (a: AssetRow) => (a.status === ACTIVE && depreciable(depOf(a)) && remainingOf(depOf(a), a.depreciated).isZero() ? FULLY : a.status);
/** اللي كتب المستند أو آخر واحد عدّله مايعتمدوش */
export function assertDecider(u: AuthUser, r: { created_by: string; updated_by?: string | null; status: string; rev: number }, rev: number, verb: string) {
  if (r.status !== PENDING) throw bad('المستند مش بانتظار الاعتماد', 'NOT_PENDING');
  if (r.rev !== rev) throw conflict();
  if (r.created_by === u.id || r.updated_by === u.id) throw forbid(`اللي سجّل المستند ما${verb}وش (فصل المهام)`, 'SEPARATION_OF_DUTIES');
}
