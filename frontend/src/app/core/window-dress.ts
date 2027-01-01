import { BOARD_ART } from '../features/board-art';
import { PAGE_ROUTES } from './page-routes';

/**
 * شكل النوافذ «كارت فوق تيراكوتا» (شكل بس): رسمة الصفحة في الهيدر، واسم الخانة على حرفها.
 * بيتركّب على أي نافذة أول ما تظهر، فأي نافذة جديدة بتاخد نفس الشكل من غير أي كود. التنسيق في styles.scss («نظام واحد لكل النوافذ»).
 */
/** صفحات مالهاش رسمة بمفتاحها أو مسارها */
const ALIAS: Record<string, string> = {
  '/sites': 'site', '/warehouses': 'warehouse', '/warehouses/supply': 'warehouses.supply',
  '/accounting/journals': 'journals', '/receivables': 'parties', '/revenue': 'revenue', '/costs': 'costs', '/accounting/treasury': 'banks', '/accounting/assets': 'assets', '/subcontractor-certificates': 'subcontractors.certificates',
};
const KEY_BY_PATH = new Map(PAGE_ROUTES.filter((p) => p.path).map((p) => [p.path!, p.key]));

/** رسمة الصفحة من مسارها، ولو المسار جواه رقم سجل بنرجع للصفحة الأم */
export function windowArt(path: string): string {
  for (let p = path.replace(/^\/app(?=\/)/, '').replace(/\/$/, ''); p; p = p.slice(0, p.lastIndexOf('/'))) {
    const art = BOARD_ART[ALIAS[p] ?? ''] ?? BOARD_ART[p] ?? BOARD_ART[KEY_BY_PATH.get(p) ?? ''];
    if (art) return art.svg;
  }
  return '';
}

const CONTROL = 'input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]):not([type="file"]), select, textarea, mb-select, mb-job-select, app-tax-slice';

/** الخانة نفسها، أو سطر أوله خانة وجنبها زر أو خانة تانية */
const isControl = (e: Element | null): boolean => !!e && (e.matches(CONTROL) || (e.matches('div, span') && !e.firstChild?.nodeValue?.trim() && !e.querySelector('table, label') && isControl(e.firstElementChild)));

/** اسم الخانة: نص مكتوب جوه الـ label قبل الخانة (بيتلف في span)، أو عنوان لوحده قبلها */
function nameOnEdge(box: Element) {
  if (box.classList.contains('nb')) return;
  const nodes = Array.from(box.childNodes);
  const at = nodes.findIndex((n) => n instanceof Element);
  const first = nodes[at] as Element | undefined;
  if (!first) return;
  const lead = nodes.slice(0, at);
  const texts = lead.filter((n) => n.nodeType === Node.TEXT_NODE && n.nodeValue!.trim());
  if (texts.length === 1 && isControl(first)) {
    const t = document.createElement('span'); t.className = 'nb-t';
    box.insertBefore(t, texts[0]); t.appendChild(texts[0]); // نفس عقدة النص، فأنجيولار بيكمّل يحدّثها
  } else if (!texts.length && first.matches('label, span') && !first.children.length && first.textContent!.trim() && isControl(first.nextElementSibling)) {
    first.classList.add('nb-t');
  } else return;
  box.classList.add('nb');
}

export function dressWindows(path = location.pathname) {
  document.querySelectorAll('.lx .modal-overlay .modal').forEach((m) => {
    const head = m.querySelector('.modal-header'), x = head?.querySelector(':scope > .modal-close');
    // نافذة عرض المستند بتفتح فوق الصفحة كلها برأسها الداكن: الرسمة مالهاش مقاس هناك
    if (head && x && m.closest('.shell-body') && !m.matches('.app-confirm-modal, .party-deact-modal') && !head.querySelector('.win-art')) {
      const svg = windowArt(path);
      if (svg) { const a = document.createElement('span'); a.className = 'win-art'; a.setAttribute('aria-hidden', 'true'); a.innerHTML = svg; head.insertBefore(a, x); }
    }
    m.querySelectorAll('.modal-body :is(label, .field, .gx-f, .arc-f, .ss-cell, .fx-notes)').forEach((b) => { if (!b.closest('.inv-lines, .pay-inv-row, td')) nameOnEdge(b); });
  });
}

