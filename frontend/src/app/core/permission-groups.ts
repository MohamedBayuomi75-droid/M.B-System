import { hubOfPage } from './hubs';
import { NAV_SECTIONS } from './nav-sections';
import { pageLabel } from './page-labels';
import { searchKey } from './search-key';

export interface PermissionGroup { id: string; label: string; keys: string[] }
/** صفحات مالهاش مكان مباشر في القايمة: بقسمها حسب بداية المفتاح */
const BY_PREFIX: [RegExp, string][] = [[/^gl\./, 'accounts'], [/^ledger\./, 'warehouses'], [/^warehouses\./, 'warehouses'], [/^clients\./, 'clients'], [/^subcontractors\./, 'subcontractors'], [/^(general|dashboard)/, 'general'], [/^tasks\./, 'tasks'], [/^safety/, 'safety']];
const SECTION_OF = new Map(NAV_SECTIONS.flatMap((s) => s.pages.map(([k]) => [k, s.id] as const)));
const sectionOf = (key: string): string => SECTION_OF.get(key) ?? SECTION_OF.get(hubOfPage(key) ?? '') ?? BY_PREFIX.find(([re]) => re.test(key))?.[1] ?? 'hr';

/** مفاتيح الصلاحيات متجمّعة بأقسام البرنامج وبترتيبها. البحث في اسم الصفحة أو القسم */
export function permissionGroups(keys: readonly string[], query = ''): PermissionGroup[] {
  const q = searchKey(query);
  return NAV_SECTIONS.map((s) => ({ id: s.id, label: s.label, keys: keys.filter((k) => sectionOf(k) === s.id && (!q || searchKey(`${pageLabel(k)} ${s.label}`).includes(q))) })).filter((g) => g.keys.length);
}
