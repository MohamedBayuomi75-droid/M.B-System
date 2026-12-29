import { ARCHIVE_SECTIONS } from '../core/archive-sections';
import { NAV_SECTIONS } from '../core/nav-sections';
import { EXTRA_PAGES } from '../core/nav.service';
import { SCREENS } from './accounts-home.component';
import { BOARD_ART, boardArt } from './board-art';

/** كل لوحة كروت في البرنامج ومفاتيح كروتها (نفس اللي الصفحات بتبعته لـ app-boards) */
const HIDDEN = ['hrHome', 'dashboard', 'tasks.my'];
const pages = (id: string) => NAV_SECTIONS.find((s) => s.id === id)!.pages.map(([k]) => k).filter((k) => !HIDDEN.includes(k));
const extra = (id: string) => EXTRA_PAGES.filter((x) => x.section === id).map((x) => x.path);
const BOARDS: Record<string, string[]> = {
  ...Object.fromEntries(['hr', 'equipment', 'clients', 'projects', 'subcontractors', 'safety', 'reports'].map((id) => [id, pages(id)])),
  settings: [...pages('settings'), ...extra('settings')],
  warehouses: [...pages('warehouses'), 'warehouse', 'site', 'warehouses.supply', 'warehouses.items'],
  accounts: SCREENS.map((s) => s.id),
  archive: [...ARCHIVE_SECTIONS.map((s) => s.key), 'clients.archive', 'archive', 'accounts.archive', 'archive.trash'],
};

describe('page card drawings', () => {
  for (const [board, keys] of Object.entries(BOARDS)) {
    it(`gives every card on «${board}» its own drawing`, () => {
      expect(keys.length).toBeGreaterThan(0);
      expect(keys.filter((k) => !BOARD_ART[k])).toEqual([]);
      expect(new Set(keys.map((k) => BOARD_ART[k].svg)).size).toBe(keys.length); // مفيش كارتين جنب بعض بنفس الرسمة
    });
  }
  it('finds the drawing by its name, then the page path, then the key', () => {
    expect(boardArt({ key: 'loc-7', path: '/warehouses', art: 'site' })).toBe(BOARD_ART['site']);
    expect(boardArt({ key: 'departments', path: '/job-titles' })).toBe(BOARD_ART['/job-titles']);
    expect(boardArt({ key: 'projects', path: '/projects' })).toBe(BOARD_ART['projects']);
    expect(boardArt({ key: 'new.page', path: '/new' })).toBeUndefined();
  });
  // الرسومات بتتحط innerHTML من غير تنقية: أشكال وألوان الكلاسات بس
  it('contains shapes only', () => {
    for (const { svg } of Object.values(BOARD_ART)) {
      expect([...svg.matchAll(/<\/?([a-z]+)/gi)].map((m) => m[1]).filter((t) => !['svg', 'g', 'path', 'rect', 'circle'].includes(t))).toEqual([]);
      expect(svg).not.toMatch(/\son\w+=|href|style=|NaN|undefined/);
    }
  });
});
