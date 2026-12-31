import { ForbiddenException } from '@nestjs/common';
import { AuthErrorCode, AuthUser } from '../auth/auth.types';
import { DOC_ACTIONS, DocAction, DocActions } from '../authz/doc-actions';
import { PAGE_ACTIONS, PAGES, Permissions } from '../authz/roles';

/**
 * فصل المهام في إدارة المستخدمين: اللي متفوّض في إدارة المستخدمين (مش مدير النظام) مايدّيش حد — ولا نفسه — حاجة هو مش معاه،
 * ومايدّيش اعتماد أو صرف أو ترحيل خالص، ومايلمسش دخول حد صلاحياته أعلى منه. مدير النظام مش داخل في القيود دي.
 */
export const SENSITIVE_ACTIONS: readonly DocAction[] = ['approve', 'pay', 'post'];
/** أدوار ليها حق اعتماد بحكم الدور نفسه (مش بصلاحية صفحة) */
const APPROVER_ROLES: readonly string[] = ['admin', 'financeManager'];
const FLAGS = ['editData', 'deleteData', 'manageUsers'] as const;

export interface Grants { role: string; permissions: Permissions; projectScope: string[] | null; docActions?: DocActions }
type Actor = Pick<AuthUser, 'role' | 'permissions' | 'projectScope' | 'docActions'>;

const forbid = (message: string, details?: unknown) => new ForbiddenException({ statusCode: 403, code: AuthErrorCode.FORBIDDEN, message, ...(details ? { details } : {}) });

/** الصلاحيات اللي في `after` ومش في `before` ومش عند صاحب الطلب */
export function widened(actor: Actor, before: Grants | null, after: Grants): string[] {
  const out: string[] = [];
  for (const p of PAGES) for (const a of PAGE_ACTIONS) if (after.permissions.pages[p]?.[a] && !before?.permissions.pages[p]?.[a] && !actor.permissions.pages[p]?.[a]) out.push(`${p}:${a}`);
  for (const f of FLAGS) if (after.permissions[f] && !before?.permissions[f] && !actor.permissions[f]) out.push(f);
  if (APPROVER_ROLES.includes(after.role) && before?.role !== after.role) out.push(`role:${after.role}`);
  if (actor.projectScope) {
    const known = new Set([...actor.projectScope, ...(before?.projectScope ?? [])]);
    if (after.projectScope === null ? !!before?.projectScope || !before : after.projectScope.some((x) => !known.has(x))) out.push('projectScope');
  }
  return out;
}

export function assertNoWidening(actor: Actor, before: Grants | null, after: Grants): void {
  if (actor.role === 'admin') return;
  const w = widened(actor, before, after);
  if (w.length) throw forbid('مينفعش تدّي صلاحيات مش معاك — مدير النظام بس يقدر يدّيها', w.slice(0, 50));
}

/** المستخدم ده صلاحياته أعلى من صاحب الطلب (أي صلاحية أو فعل مش عنده) ← دخوله (كلمة المرور والتحقق بخطوتين) لمدير النظام بس */
export function assertNotHigher(actor: Actor, target: Grants, what: string): void {
  if (actor.role === 'admin') return;
  const more = target.role === 'admin' || target.permissions.manageUsers || widened(actor, null, { ...target, projectScope: actor.projectScope ? target.projectScope : null }).length > 0
    || DOC_ACTIONS.some((a) => target.docActions?.[a] && !actor.docActions?.[a]);
  if (more) throw forbid(`${what} لمستخدم صلاحياته أعلى من صلاحياتك لمدير النظام بس`);
}

/** أفعال المستندات: المتفوّض مايعدّلش لنفسه، ومايمنحش الحساس، وأي فعل تاني لازم يكون معاه */
export function assertDocGrants(actor: AuthUser, targetId: string, current: DocActions, grants: Partial<Record<DocAction, boolean | null>>): void {
  if (actor.role === 'admin') return;
  const added = DOC_ACTIONS.filter((a) => grants[a] === true && !current[a]);
  if (!added.length) return;
  if (targetId === actor.id) throw forbid('مينفعش تدّي نفسك أفعال على المستندات');
  const sensitive = added.filter((a) => SENSITIVE_ACTIONS.includes(a));
  if (sensitive.length) throw forbid('منح الاعتماد أو الصرف أو الترحيل لمدير النظام بس', sensitive);
  const missing = added.filter((a) => !actor.docActions[a]);
  if (missing.length) throw forbid('مينفعش تدّي فعل مش معاك', missing);
}

/** صورة مختصرة من صلاحيات الصفحات اللي اتغيّرت (قبل/بعد) لسجل المراجعة */
export function pagesDiff(before: Permissions, after: Permissions): { before: Record<string, string>; after: Record<string, string> } | null {
  const b: Record<string, string> = {}, a: Record<string, string> = {};
  const txt = (p: Permissions, k: string) => PAGE_ACTIONS.filter((x) => p.pages[k]?.[x]).join(',');
  for (const k of PAGES) { const x = txt(before, k), y = txt(after, k); if (x !== y) { b[k] = x; a[k] = y; } }
  return Object.keys(b).length ? { before: b, after: a } : null;
}
