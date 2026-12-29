/**
 * الجداول العريضة (شكل بس): الصفحة هي اللي بتتحرك لفوق وتحت، والجدول بيتحرك يمين وشمال جوه إطاره.
 * - رأس الجدول بيفضل ظاهر فوق وانت نازل (نسخة عرض من الرأس بتمشي مع الحركة الأفقية، والضغط عليها بيوصل للرأس الأصلي)
 * - أول عمود تعريفي ثابت، وشريط السكرول ثابت تحت الشاشة من أول ما الجدول يبان لحد آخره (قبل كده كان بيغطي الكروت اللي فوقه)
 */
interface Parts { head: HTMLElement; bar: HTMLElement; sync: () => void }
const parts = new Map<HTMLElement, Parts>();

/** عمود رقم الصف أو نقطة التحديد: بيتثبّت ومعاه العمود اللي بعده */
const isIndex = (th: HTMLElement) => !!th.querySelector('input[type="checkbox"]') || ['', '#', 'م', '✓'].includes((th.textContent ?? '').trim());

function build(wrap: HTMLElement): Parts {
  const head = document.createElement('div'); head.className = 'tw-head'; head.setAttribute('aria-hidden', 'true'); head.hidden = true;
  const bar = document.createElement('div'); bar.className = 'tw-bar'; bar.setAttribute('aria-hidden', 'true'); bar.tabIndex = -1; bar.innerHTML = '<i></i>';
  wrap.before(head); wrap.after(bar);
  const sync = () => {
    const table = wrap.querySelector<HTMLTableElement>(':scope > table'), th = table?.tHead; if (!table || !th) return;
    const w = wrap.getBoundingClientRect(), show = w.top < 0 && w.bottom > th.offsetHeight * 2;
    if (show) {
      let box = head.firstElementChild as HTMLElement | null;
      const sig = th.outerHTML.length + '|' + table.offsetWidth;
      if (!box || head.dataset['sig'] !== sig) {
        head.dataset['sig'] = sig;
        const t = document.createElement('table'); t.className = table.className; t.style.width = table.offsetWidth + 'px';
        const copy = th.cloneNode(true) as HTMLElement; copy.querySelectorAll('[id]').forEach((x) => x.removeAttribute('id'));
        const src = th.querySelectorAll<HTMLElement>('th'); copy.querySelectorAll<HTMLElement>('th').forEach((c, i) => { c.style.width = src[i].offsetWidth + 'px'; c.style.boxSizing = 'border-box'; c.addEventListener('click', () => src[i].click()); });
        t.appendChild(copy); box = document.createElement('div'); box.className = 'table-wrap tw-wide'; box.appendChild(t); head.replaceChildren(box);
      }
      box.style.width = wrap.clientWidth + 'px'; box.scrollLeft = wrap.scrollLeft;
    }
    if (head.hidden === show) head.hidden = !show;
    const seen = w.top + th.offsetHeight + bar.offsetHeight < window.innerHeight ? '' : 'hidden';
    if (bar.style.visibility !== seen) bar.style.visibility = seen;
    if (bar.scrollLeft !== wrap.scrollLeft) bar.scrollLeft = wrap.scrollLeft;
  };
  wrap.addEventListener('scroll', sync, { passive: true });
  bar.addEventListener('scroll', () => { if (wrap.scrollLeft !== bar.scrollLeft) wrap.scrollLeft = bar.scrollLeft; }, { passive: true });
  const p = { head, bar, sync }; parts.set(wrap, p); return p;
}
function drop(wrap: HTMLElement) { const p = parts.get(wrap); if (!p) return; p.head.remove(); p.bar.remove(); parts.delete(wrap); }

let listening = false;
export function wideTables() {
  if (!listening) { listening = true; const all = () => parts.forEach((p) => p.sync()); window.addEventListener('scroll', all, { passive: true }); window.addEventListener('resize', () => { wideTables(); all(); }); }
  for (const wrap of [...parts.keys()]) if (!wrap.isConnected) drop(wrap);
  document.querySelectorAll<HTMLElement>('.lx .table-wrap').forEach((wrap) => {
    if (wrap.parentElement?.classList.contains('tw-head')) return;
    const table = wrap.querySelector<HTMLTableElement>(':scope > table'); if (!table) return;
    const wide = wrap.clientWidth > 0 && table.offsetWidth > wrap.clientWidth + 1;
    if (wrap.classList.contains('tw-wide') !== wide) wrap.classList.toggle('tw-wide', wide);
    const ths = table.tHead?.rows.length === 1 ? Array.from(table.tHead.rows[0].cells) : [];
    if (!wide || !ths.length) { drop(wrap); return; }
    const n = ths.length > 1 && isIndex(ths[0]) ? 2 : 1, first = n === 2 ? ths[0].offsetWidth + 'px' : '';
    for (const row of Array.from(table.rows)) {
      if (row.cells.length !== ths.length) continue;
      for (let i = 0; i < n; i++) {
        const c = row.cells[i]; if (!c.classList.contains('stk')) c.classList.add('stk');
        if (i === n - 1 && !c.classList.contains('stk-end')) c.classList.add('stk-end');
        if (i === 1 && c.style.getPropertyValue('--stk') !== first) c.style.setProperty('--stk', first);
      }
    }
    if (wrap.closest('.modal')) { drop(wrap); return; }
    const p = parts.get(wrap) ?? build(wrap), inner = p.bar.firstElementChild as HTMLElement, w = table.offsetWidth + 'px';
    if (inner.style.width !== w) inner.style.width = w;
    p.sync();
  });
}
