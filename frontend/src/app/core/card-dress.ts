import { symbolsFor } from './card-symbols';

/**
 * شكل لوحات الأقسام وكروت الأرقام «شريط بني والكروت راكبة عليه» (شكل بس): رمز لكل كارت من card-symbols.ts، والشريط متوصل بهيدر الصفحة لو الكروت تحته على طول.
 * الرمز خلفية من CSS (`--ic`) مش عنصر، فنص الكارت ما بيتغيرش. التنسيق في styles.scss («لوحات الأقسام وكروت الأرقام»).
 */
const ROWS = '.lx :is(.stats-row:not(.dashboard-stats), .sc-row, .board-grid:not(.tk-secs, .tk-tabs), .entity-dept-boards:not(.tk-tabs), .oi-grid, .sp-cards)';
const CARD = ':is(.stat-card, .sc-card, .sp-card, .board-card:not(.arch-folder-card))';
const NAME = '.lbl, .sc-lbl, .board-card-title, :scope > b + span', NUMBER = '.num, .sc-num, :scope > b';
const put = (el: HTMLElement, k: string, v: string) => { if (el.dataset[k] !== v) el.dataset[k] = v; };

/** التبويب المفتوح بأي علامة الصفحة بتستخدمها (نفس القايمة في styles.scss) */
const ON = ':scope > :is(.on, .active, .btn-primary, [aria-selected="true"])';

/** التبويب المختار يفضل باين لو التبويبات أعرض من الشاشة (بيتحرك الصف بس مش الصفحة) */
function showOn(row: HTMLElement) {
  const on = row.querySelector<HTMLElement>(ON), key = on?.dataset['sym'] ?? '';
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

/**
 * كام كارت في صف كل كارت، لو الشريط بيساع من 2 لـ 5 كروت: الصفوف بتفرق كارت واحد بالكتير، فآخر صف مليان زي اللي فوقه (5 كروت في مساحة 4 = 3+2).
 * الـ CSS بيختار من الأربعة على حسب عرض الشريط نفسه («كام كارت في الصف» في styles.scss).
 */
function spread(cards: HTMLElement[]) {
  for (const fit of [2, 3, 4, 5]) {
    const rows = Math.ceil(cards.length / fit), base = Math.floor(cards.length / rows), longer = cards.length % rows;
    cards.forEach((c, i) => c.style.setProperty('--k' + fit, String(i < longer * (base + 1) ? base + 1 : base)));
  }
}

/** أطول مبلغ (بالحروف) بيتقري في كارت عرضه نص الموبايل: 125,000,000.00 */
const HALF_PHONE = 14;

/**
 * طول الأرقام بالحروف، والـ CSS بيصغّرها لو الكارت أضيق منها («الرقم» في styles.scss): `--len` أطول رقم في الشريط، و`--own` رقم الكارت نفسه.
 * و`--k1` كام كارت في الصف على الموبايل: كارتين كارتين، والمبلغ الطويل في صف لوحده.
 */
function measure(row: HTMLElement, cards: HTMLElement[]) {
  const put = (e: HTMLElement, name: string, v: number) => { if (e.style.getPropertyValue(name) !== String(v)) e.style.setProperty(name, String(v)); };
  const len = cards.map((c) => (c.querySelector(NUMBER)?.textContent ?? '').trim().replace(/\s+/g, ' ').length);
  put(row, '--len', Math.max(...len));
  for (let i = 0; i < cards.length;) {
    const k = i + 1 < cards.length && len[i] <= HALF_PHONE && len[i + 1] <= HALF_PHONE ? 2 : 1;
    for (const end = i + k; i < end; i++) { put(cards[i], '--k1', k); put(cards[i], '--own', len[i]); }
  }
}

const svgUrl = (svg: string) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;

/** هيدر الصفحة لو الصف تحته على طول، حتى لو الصف جوه مكوّن لوحده */
function headOf(row: HTMLElement): Element | null {
  let at: Element = row;
  while (!at.previousElementSibling && at.parentElement && !at.parentElement.matches('.page, .modal, .shell-body')) at = at.parentElement;
  const prev = at.previousElementSibling;
  if (!prev || row.closest('.modal')) return null;
  return prev.matches('.page-header') || (prev.matches('.page > div, .page > div > div') && !!prev.querySelector(':scope > div > h2.page-title')) ? prev : null;
}

/** الشريط على الكمبيوتر مابيتسحبش بالصباع: لو التبويبات أعرض منه بتقرّب من بعض (1)، ولو لسه أعرض بتسيب الرمز وتخلي الاسم والعدد (2) */
function fit(row: HTMLElement) {
  const key = `${window.innerWidth}|${row.textContent}`;
  if (row.dataset['fit'] === key) return;
  row.dataset['fit'] = key; delete row.dataset['tight'];
  if (window.innerWidth <= 900) return;
  for (const step of ['1', '2']) if (row.scrollWidth > row.clientWidth) row.dataset['tight'] = step;
}

/** التبويبات «متصلة بالصفحة»: رمز لكل تبويب، والشريط لازق في هيدر الصفحة لو تحته على طول */
function dressTabs(path: string, heads: Set<Element>) {
  document.querySelectorAll<HTMLElement>('.lx .tk-tabs').forEach((row) => {
    const tabs = Array.from(row.children).filter((c): c is HTMLElement => c.matches('button, a'));
    if (!tabs.length) { // الأقسام لسه جاية: الشريط بياخد مكانه وشكله من الأول
      const head = headOf(row);
      if (head) heads.add(head);
      put(row, 'tabs', head ? 'joined' : 'band'); return;
    }
    const names = tabs.map((t) => (t.querySelector(NAME)?.textContent ?? t.textContent ?? '').replace(/\(.*?\)|\d+/g, '').trim()), sig = path + '|' + names.join('|');
    if (row.dataset['cardsSig'] !== sig || tabs.some((t) => !t.dataset['sym'])) {
      row.dataset['cardsSig'] = sig;
      symbolsFor(names, path).forEach((s, i) => { tabs[i].dataset['sym'] = s.key; tabs[i].style.setProperty('--ic', svgUrl(s.svg)); });
    }
    const head = headOf(row);
    if (head) heads.add(head);
    put(row, 'tabs', head ? 'joined' : 'band'); fit(row); showOn(row);
  });
}

export function dressCards(path = location.pathname) {
  const heads = new Set<Element>();
  dressTabs(path, heads);
  document.querySelectorAll<HTMLElement>(ROWS).forEach((row) => {
    const cards = Array.from(row.children).filter((c): c is HTMLElement => c.matches(CARD));
    if (!cards.length) { // مكان محجوز (hold-place): الهيدر بيلزق فيه من الأول زي ما هيبقى والكروت موجودة
      const head = row.hasAttribute('data-hold') ? headOf(row) : null;
      if (head) heads.add(head);
      return;
    }
    const names = cards.map((c) => c.querySelector(NAME)?.textContent ?? '');
    const sig = path + '|' + names.join('|');
    if (row.dataset['cardsSig'] !== sig || cards.some((c) => !c.dataset['sym'])) {
      row.dataset['cardsSig'] = sig;
      symbolsFor(names, path).forEach((s, i) => { cards[i].dataset['sym'] = s.key; cards[i].style.setProperty('--ic', svgUrl(s.svg)); });
      spread(cards);
    }
    measure(row, cards);
    const head = headOf(row);
    if (head) heads.add(head);
    put(row, 'cards', head ? 'joined' : row.closest('.modal, .page, .main-panel, .shell-body')?.querySelector('.tk-tabs') ? 'plain' : 'band');
  });
  document.querySelectorAll('[data-cards-head]').forEach((h) => { if (!heads.has(h)) h.removeAttribute('data-cards-head'); });
  heads.forEach((h) => { if (!h.hasAttribute('data-cards-head')) h.setAttribute('data-cards-head', ''); });
}
