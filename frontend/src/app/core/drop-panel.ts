/**
 * مكان القائمة المنسدلة وهي مفتوحة (شكل بس) — واحد لكل قوايم البرنامج (mb-select وقوايم UiEnhancer):
 * في الطبقة العليا للمتصفح (popover) فمابتتقصّش جوه النوافذ ولا بتستخبى ورا الفوتر، تحت الخانة أو فوقها لو مفيش مكان،
 * وبتمشي مع الخانة لو الصفحة اتحركت، وبتقفل لو الخانة نفسها خرجت بره المساحة الظاهرة.
 */
export function dockPanel(panel: HTMLElement, anchor: HTMLElement, close: () => void): () => void {
  panel.setAttribute('popover', 'manual');
  try { panel.showPopover?.(); } catch { /* اتفتحت قبل كده */ }
  const list = panel.querySelector<HTMLElement>('.mbs-lst, .mbx-lst');
  const natural = panel.offsetWidth;
  const place = (first = false) => {
    const r = anchor.getBoundingClientRect(); if (first && !r.width) return; // لسه من غير مقاسات
    const box = anchor.closest('.modal-body, .table-wrap')?.getBoundingClientRect();
    const vw = document.documentElement.clientWidth, vh = window.innerHeight;
    if (!anchor.isConnected || !r.width || r.bottom < 0 || r.top > vh || (box && (r.bottom < box.top || r.top > box.bottom))) { close(); return; }
    const zoom = (panel as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom ?? 1; // تكبير العرض من شريط الأدوات
    const below = vh - r.bottom - 14, above = r.top - 14, up = below < 260 && above > below;
    if (list) list.style.maxHeight = Math.max(96, Math.min(260, (up ? above : below) / zoom - (panel.querySelector('.mbs-sb, .mbx-sb') ? 62 : 16))) + 'px';
    const w = Math.min(Math.max(r.width / zoom, natural, 190), 440, (vw - 16) / zoom);
    const rtl = getComputedStyle(anchor).direction === 'rtl';
    const left = Math.min(Math.max(8, rtl ? r.right - w * zoom : r.left), Math.max(8, vw - w * zoom - 8));
    Object.assign(panel.style, { width: w + 'px', left: left / zoom + 'px', right: 'auto', top: up ? 'auto' : (r.bottom + 6) / zoom + 'px', bottom: up ? (vh - r.top + 6) / zoom + 'px' : 'auto' });
  };
  const onScroll = (e: Event) => { if (!panel.contains(e.target as Node)) place(); };
  const onResize = () => place();
  place(true);
  window.addEventListener('scroll', onScroll, true); window.addEventListener('resize', onResize);
  return () => { window.removeEventListener('scroll', onScroll, true); window.removeEventListener('resize', onResize); };
}

/** يظهر العنصر المختار جوه القائمة نفسها بس (من غير ما الصفحة أو النافذة تتحرك) */
export function revealIn(item: Element | null | undefined): void {
  const list = item?.closest<HTMLElement>('.mbs-lst, .mbx-lst'); if (!item || !list) return;
  const a = item.getBoundingClientRect(), b = list.getBoundingClientRect();
  if (a.top < b.top) list.scrollTop -= b.top - a.top; else if (a.bottom > b.bottom) list.scrollTop += a.bottom - b.bottom;
}
