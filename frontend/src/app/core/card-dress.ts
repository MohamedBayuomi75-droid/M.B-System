import { symbolsFor } from './card-symbols';

/**
 * شكل لوحات الأقسام وكروت الأرقام «شريط بني والكروت راكبة عليه» (شكل بس): رمز لكل كارت من card-symbols.ts، والشريط متوصل بهيدر الصفحة لو الكروت تحته على طول.
 * الرمز خلفية من CSS (`--ic`) مش عنصر، فنص الكارت ما بيتغيرش. التنسيق في styles.scss («لوحات الأقسام وكروت الأرقام»).
 */
const ROWS = '.lx :is(.stats-row:not(.dashboard-stats), .sc-row, .board-grid:not(.tk-secs), .entity-dept-boards, .oi-grid, .sp-cards)';
const CARD = ':is(.stat-card, .sc-card, .sp-card, .board-card:not(.arch-folder-card))';
const NAME = '.lbl, .sc-lbl, .board-card-title, :scope > b + span';
const put = (el: HTMLElement, k: string, v: string) => { if (el.dataset[k] !== v) el.dataset[k] = v; };

/** التبويب المختار يفضل باين لو التبويبات أعرض من الشاشة (بيتحرك الصف بس مش الصفحة) */
function showOn(row: HTMLElement) {
  const on = row.querySelector<HTMLElement>(':scope > .on'), key = on?.dataset['sym'] ?? '';
  if (!on || row.dataset['on'] === key) return;
  row.dataset['on'] = key;
  const a = on.getBoundingClientRect(), b = row.getBoundingClientRect();
  if (a.left < b.left) row.scrollLeft += a.left - b.left - 12; else if (a.right > b.right) row.scrollLeft += a.right - b.right + 12;
}

/** القوايم المنسدلة المفتوحة: رمز لكل اختيار لو أغلب الاختيارات ليها رموز معروفة (الأسامي والمشاريع بتفضل نص بس) */
export function dressLists() {
  document.querySelectorAll<HTMLElement>('.mbs-lst, .mbx-lst').forEach((list) => {
    const items = Array.from(list.querySelectorAll<HTMLElement>('.mbs-opt, .mbx-opt'));
    const names = items.map((o) => (o.querySelector('.mbs-ot') ?? o).textContent?.replace('✓', '').trim() ?? ''), sig = names.join('|');
    if (list.dataset['sig'] === sig && items.every((o) => 'sym' in o.dataset)) return;
    list.dataset['sig'] = sig;
    const s = symbolsFor(names), known = s.filter((x) => !x.key.startsWith('letters:')).length;
    const show = known * 2 > names.length && names.length < 25 && !list.querySelector('.mbs-av, .mbs-dot, .mbs-box');
    items.forEach((o, i) => { o.dataset['sym'] = show ? s[i].key : ''; if (show) o.style.setProperty('--ic', svgUrl(s[i].svg)); });
  });
}

const svgUrl = (svg: string) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;

export function dressCards(path = location.pathname) {
  const heads = new Set<Element>();
  document.querySelectorAll<HTMLElement>(ROWS).forEach((row) => {
    const cards = Array.from(row.children).filter((c): c is HTMLElement => c.matches(CARD));
    if (!cards.length) return;
    const names = cards.map((c) => c.querySelector(NAME)?.textContent ?? '');
    const sig = path + '|' + names.join('|');
    if (row.dataset['cardsSig'] !== sig || cards.some((c) => !c.dataset['sym'])) {
      row.dataset['cardsSig'] = sig;
      symbolsFor(names, path).forEach((s, i) => { cards[i].dataset['sym'] = s.key; cards[i].style.setProperty('--ic', svgUrl(s.svg)); });
    }
    const tabs = row.matches('.tk-tabs'), prev = row.previousElementSibling;
    const joined = !!prev && !row.closest('.modal') && (prev.matches('.page-header') || (prev.matches('.page > div, .page > div > div') && !!prev.querySelector(':scope > div > h2.page-title')));
    if (joined) heads.add(prev);
    if (tabs) { put(row, 'tabs', joined ? 'joined' : 'band'); showOn(row); return; }
    put(row, 'cards', joined ? 'joined' : row.parentElement?.querySelector(':scope > .tk-tabs') ? 'plain' : 'band');
  });
  document.querySelectorAll('[data-cards-head]').forEach((h) => { if (!heads.has(h)) h.removeAttribute('data-cards-head'); });
  heads.forEach((h) => { if (!h.hasAttribute('data-cards-head')) h.setAttribute('data-cards-head', ''); });
}
