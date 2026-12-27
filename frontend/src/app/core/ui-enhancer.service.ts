import { Injectable, signal } from '@angular/core';

/**
 * تحسينات عرض عامة (شكل بس — مفيش أي حساب مالي ولا تغيير في البيانات):
 *  1) عرض مختصر للمبالغ في كروت الأرقام (خانتين بدل 6): تقريب نصّي HALF_UP على الأرقام نفسها من غير Number،
 *     والقيمة الكاملة بتفضل في tooltip. الاختيار بيتحفظ في المتصفح (uiCompactMoney) والافتراضي «مقفول».
 *  2) ترتيب الجداول بالضغط على عنوان العمود (على الصفوف المعروضة بس)، واختيار الترتيب بيتحفظ لكل صفحة.
 *  3) data-label على كل خلية (من عنوان العمود) — بيستخدمه عرض «الكروت» على الموبايل.
 * كلها بتشتغل على الـ DOM بعد ما Angular يرسم، وبتكرّر نفسها بأمان (idempotent) مع MutationObserver.
 */
const AR = '٠١٢٣٤٥٦٧٨٩';
const toLatin = (s: string) => s.replace(/[٠-٩]/g, (d) => String(AR.indexOf(d)));
const hasAr = (s: string) => /[٠-٩]/.test(s);
const toAr = (s: string) => s.replace(/[0-9]/g, (d) => AR[+d]);

/** تقريب نصّي HALF_UP لخانتين، من غير تحويل لـ Number. بيرجّع null لو النص مش مبلغ بخانات عشرية أكتر من 2 */
export function compactMoneyText(text: string): string | null {
  const m = text.match(/^(\s*[^0-9٠-٩]*?)([0-9٠-٩][0-9٠-٩,٬٬]*)([.٫٫])([0-9٠-٩]{3,8})([^0-9٠-٩]*)$/);
  if (!m) return null;
  const [, pre, intRaw, dec, fracRaw, post] = m;
  const arabic = hasAr(intRaw) || hasAr(fracRaw);
  const sep = (intRaw.match(/[,٬٬]/) ?? [''])[0];
  const intDigits = toLatin(intRaw).replace(/[,٬٬]/g, '');
  const frac = toLatin(fracRaw);
  const head = frac.slice(0, 2), rest = frac.slice(2);
  let n = BigInt(intDigits + head);
  if (rest[0] >= '5') n += 1n; // HALF_UP على القيمة المطلقة (الإشارة برّه الرقم)
  const s = n.toString().padStart(3, '0');
  let ip = s.slice(0, -2); const fp = s.slice(-2);
  if (sep) ip = ip.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
  const out = `${ip}${dec}${fp}`;
  return pre + (arabic ? toAr(out) : out) + post;
}

@Injectable({ providedIn: 'root' })
export class UiEnhancer {
  readonly compactMoney = signal(this.read('uiCompactMoney') === '1');
  private mo?: MutationObserver;
  private raf = 0;
  private readonly bound = new WeakSet<HTMLTableElement>();

  private read(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } }
  private write(k: string, v: string | null) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* التخزين مش متاح: التفضيل لجلسة الصفحة بس */ } }

  start() {
    if (this.mo || typeof document === 'undefined') return;
    // مع كل تغيير في الصفحة (وعدّ الأرقام بيغيّر النص كل فريم) بنستنى الهدوء 100ms وبعدين نشتغل مرة واحدة
    this.mo = new MutationObserver(() => this.later());
    this.mo.observe(document.body, { childList: true, subtree: true, characterData: true });
    this.schedule();
    // المؤشر المنزلق (شكل بس): بيتحسب مكانه من الزرار النشط ويتكتب كمتغيرات CSS على الحاوية
    this.so = new MutationObserver(() => this.slideLater());
    this.so.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    window.addEventListener('resize', () => this.slideLater());
    this.slideLater();
    // مزامنة وجوه القوائم بعد أي ضغطة (مثلاً «مسح الفلاتر» بيغيّر قيمة الـ select من غير حدث)
    document.addEventListener('click', () => setTimeout(() => this.schedule(), 60), true);
    // Ctrl+K / ⌘K: يفتح البحث الشامل (زي لوحة الأوامر في النموذج)
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        const gs = document.getElementById('gSearch') as HTMLInputElement | null;
        if (gs) { e.preventDefault(); gs.focus(); gs.select(); }
      }
    });
    document.addEventListener('change', (e) => { if ((e.target as HTMLElement)?.matches?.('.lx table input[type="checkbox"]')) this.selBar(); });
  }
  // شريط «تم تحديد N» (عرض بس): بيعدّ النقط المفعّلة في صفوف الجداول، وزرار «إلغاء التحديد» بيطفيها بضغطة حقيقية عشان Angular يعرف
  private bar?: HTMLElement;
  private selBar() {
    const on = Array.from(document.querySelectorAll<HTMLInputElement>('.lx table tbody input[type="checkbox"]:checked'));
    if (!this.bar) {
      const b = document.createElement('div'); b.className = 'mb-selbar'; b.setAttribute('role', 'status');
      b.innerHTML = '<span class="mb-n"></span><button type="button">إلغاء التحديد</button>';
      b.querySelector('button')!.addEventListener('click', () => { Array.from(document.querySelectorAll<HTMLInputElement>('.lx table input[type="checkbox"]:checked')).forEach((c) => c.click()); });
      document.body.appendChild(b); this.bar = b;
    }
    this.bar.querySelector('.mb-n')!.textContent = 'تم تحديد ' + on.length;
    this.bar.classList.toggle('on', on.length > 0);
  }
  private so?: MutationObserver;
  private sraf = 0;
  private slideLater() { if (this.sraf) return; this.sraf = requestAnimationFrame(() => { this.sraf = 0; this.sliders(); }); }
  // تلاشي هادي لجسم الجدول لما صفوفه تتغيّر (فلترة/ترتيب/صفحة): بيتقارن بتوقيع الصفوف، وأول ظهور من غير حركة
  private readonly bodySig = new WeakMap<HTMLTableSectionElement, string>();
  private fadeBodies() {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    document.querySelectorAll<HTMLTableSectionElement>('.lx .table-wrap tbody').forEach((tb) => {
      const sig = tb.rows.length + '|' + (tb.rows[0]?.textContent ?? '').slice(0, 40) + '|' + (tb.rows[tb.rows.length - 1]?.textContent ?? '').slice(0, 40);
      const prev = this.bodySig.get(tb);
      this.bodySig.set(tb, sig);
      if (prev !== undefined && prev !== sig) Array.from(tb.rows).slice(0, 12).forEach((r, i) => r.animate([{ transform: 'translateY(16px)' }, { transform: 'none' }], { duration: 480, delay: i * 35, easing: 'cubic-bezier(.22, .61, .36, 1)', fill: 'backwards' }));
    });
  }
  private sliders() {
    this.fadeBodies();
    document.querySelectorAll<HTMLElement>('.lx .nav.nav-sections, .lx .tabs, .lx .dz-presets').forEach((box) => {
      const a = box.querySelector<HTMLElement>('.nav-btn.active, .tab-btn.active, button.on');
      if (!a || !a.offsetWidth) { box.style.setProperty('--iw', '0px'); return; }
      const v = { '--ix': a.offsetLeft + 'px', '--iy': a.offsetTop + 'px', '--iw': a.offsetWidth + 'px', '--ih': a.offsetHeight + 'px' };
      for (const [k, val] of Object.entries(v)) if (box.style.getPropertyValue(k) !== val) box.style.setProperty(k, val);
      // أول مرة بدون حركة، وبعدها الانزلاق شغّال
      if (!box.dataset['ix']) requestAnimationFrame(() => requestAnimationFrame(() => { box.dataset['ix'] = '1'; }));
    });
  }
  setCompact(on: boolean) { this.compactMoney.set(on); this.write('uiCompactMoney', on ? '1' : null); this.schedule(); }

  private timer: ReturnType<typeof setTimeout> | undefined;
  private later() { clearTimeout(this.timer); this.timer = setTimeout(() => this.schedule(), 100); }
  private schedule() { if (this.raf) return; this.raf = requestAnimationFrame(() => { this.raf = 0; this.run(); }); }
  private run() { this.cards(); this.tables(); this.filters(); this.countUps(); this.cardIcons(); this.selects(); this.railFill(); this.boards(); }

  // ───── لوحات الأقسام: النجمة بتثبّت اللوحة المفضلة (بتبقى الكبيرة الغامقة)، والاختيار محفوظ على الجهاز لكل صفحة
  private pins(): Record<string, string> { try { return JSON.parse(this.read('mbPinnedBoards') ?? '{}') as Record<string, string>; } catch { return {}; } }
  private cardKey(c: HTMLElement, i: number): string { return c.getAttribute('data-board') || c.getAttribute('data-hrh-page') || c.id || c.getAttribute('href') || 'i' + i; }
  private boards() {
    const path = location.pathname;
    document.querySelectorAll<HTMLElement>('.lx .hrh-grid:not(#payTargets)').forEach((grid) => {
      const cards = Array.from(grid.querySelectorAll<HTMLElement>(':scope > .hrh-card'));
      if (!cards.length) return;
      const pin = this.pins()[path];
      const keys = cards.map((c, i) => this.cardKey(c, i));
      let big = pin ? keys.indexOf(pin) : -1; if (big < 0) big = 0;
      const few = cards.length < 3;
      cards.forEach((c, i) => {
        if (!c.querySelector(':scope > .mb-pin')) {
          const b = document.createElement('button'); b.type = 'button'; b.className = 'mb-pin'; b.textContent = '★';
          b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); const k = this.cardKey(c, cards.indexOf(c)); const all = this.pins(); if (all[path] === k) delete all[path]; else all[path] = k; this.write('mbPinnedBoards', JSON.stringify(all)); this.schedule(); });
          b.addEventListener('keydown', (e) => e.stopPropagation());
          c.appendChild(b);
        }
        const isBig = i === big, pinned = !!pin && keys[i] === pin;
        c.classList.toggle('mb-big', isBig);
        c.classList.toggle('mb-pinned', pinned);
        const btn = c.querySelector<HTMLElement>(':scope > .mb-pin')!;
        btn.setAttribute('aria-pressed', String(pinned)); btn.title = pinned ? 'إلغاء تثبيت اللوحة' : 'تثبيت كلوحة مفضلة'; btn.setAttribute('aria-label', btn.title);
        c.style.order = isBig ? '-1' : '';
        c.classList.remove('mb-wide', 'mb-w3');
      });
      // لو باقي اللوحات عددها فردي، آخر واحدة تتمدّد عشان مايفضلش مكان فاضي
      const rest = cards.filter((_, i) => i !== big);
      if (!few) {
        const last = rest[rest.length - 1], r = rest.length;
        if (r <= 4) { if (r % 2 === 1) last.classList.add('mb-wide'); }
        else { const rem = (r - 4) % 3; if (rem === 1 && r >= 8) { rest[r - 4].classList.add('mb-wide'); last.classList.add('mb-wide'); } else if (rem === 1) last.classList.add('mb-w3'); else if (rem === 2) last.classList.add('mb-wide'); }
      }
      grid.classList.add('mb-bento'); grid.classList.toggle('mb-few', few);
    });
  }

  // ───── خط المسار الذهبي: يوصل لحد مركز العقدة الحالية بالظبط (بالبكسل) بدل نسبة تقريبية
  private railFill() {
    document.querySelectorAll<HTMLElement>('.lx .ppt-rail').forEach((rail) => {
      const track = rail.parentElement; if (!track) return;
      const node = track.querySelector<HTMLElement>('.ppt-step.active .ppt-node') ?? track.querySelector<HTMLElement>('.ppt-stage.active .ppt-node');
      const rr = rail.getBoundingClientRect(); if (!rr.width) return;
      let w = 0;
      if (node) { const nr = node.getBoundingClientRect(); w = Math.max(0, Math.min(rr.width, rr.right - (nr.left + nr.width / 2))); }
      else if (track.querySelector('.ppt-item.done') && !track.querySelector('.ppt-item:not(.done):not(.skipped)')) w = rr.width;
      const v = Math.round(w) + 'px'; if (rail.style.getPropertyValue('--pw') !== v) rail.style.setProperty('--pw', v);
    });
  }

  // ───── قوائم الفلاتر المخصصة (شكل بس): الـ select الحقيقي فاضل في الصفحة (مخفي بصرياً) وهو اللي Angular بيقرأ منه ويكتب فيه،
  // والاختيار بيكتب select.value ويبعت input/change. بتشتغل على قوايم الفلاتر بس، مش على نماذج الإدخال
  private static readonly FSEL = '.lx :is(.filters-row, .filters-bar, .filters, .dly-filters, .filters-bar-inline) select:not([multiple]):not([size])';
  private panel?: HTMLElement;
  private panelFor?: HTMLSelectElement;
  private selects() {
    document.querySelectorAll<HTMLElement>('.mbx').forEach((f) => { const sel = (f as unknown as { _sel?: HTMLSelectElement })._sel; if (!sel || !sel.isConnected) { if (this.panelFor === sel) this.closePanel(); f.remove(); } });
    document.querySelectorAll<HTMLSelectElement>(UiEnhancer.FSEL).forEach((sel) => {
      if (sel.closest('.st-dup, mb-select')) return;
      let face = (sel as unknown as { _face?: HTMLButtonElement })._face;
      if (!face || !face.isConnected) {
        face = document.createElement('button'); face.type = 'button'; face.className = 'mbx'; face.setAttribute('role', 'combobox'); face.setAttribute('aria-haspopup', 'listbox');
        face.innerHTML = '<span class="mbx-v"></span><i class="mbx-chv" aria-hidden="true"></i>';
        (face as unknown as { _sel: HTMLSelectElement })._sel = sel; (sel as unknown as { _face: HTMLButtonElement })._face = face;
        const f = face; face.addEventListener('click', (e) => { e.stopPropagation(); this.panelFor === sel ? this.closePanel() : this.openPanel(sel, f); });
        face.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (this.panelFor !== sel) this.openPanel(sel, f); } });
        sel.classList.add('mbx-native'); sel.tabIndex = -1; sel.setAttribute('aria-hidden', 'true');
        sel.after(face);
      }
      const label = (sel.selectedOptions[0]?.textContent ?? '').trim();
      const v = face.querySelector('.mbx-v')!;
      if (v.textContent !== label) v.textContent = label;
      face.classList.toggle('mbx-ph', !sel.value);
      if (face.disabled !== sel.disabled) face.disabled = sel.disabled;
      const al = sel.getAttribute('aria-label') ?? sel.closest('.field')?.querySelector('label')?.textContent?.trim() ?? '';
      if (al && face.getAttribute('aria-label') !== al) face.setAttribute('aria-label', al);
    });
  }
  private closePanel() { this.panel?.remove(); this.panel = undefined; this.panelFor = undefined; }
  private openPanel(sel: HTMLSelectElement, face: HTMLButtonElement) {
    this.closePanel();
    const opts = Array.from(sel.options).filter((o) => !o.hidden);
    const p = document.createElement('div'); p.className = 'mbx-panel'; p.setAttribute('role', 'listbox'); p.tabIndex = -1;
    const search = opts.length > 5;
    p.innerHTML = (search ? '<div class="mbx-sb"><input type="text" autocomplete="off" placeholder="بحث..." aria-label="بحث في الخيارات"></div>' : '') + '<div class="mbx-lst"></div>';
    const lst = p.querySelector('.mbx-lst') as HTMLElement, inp = p.querySelector('input') as HTMLInputElement | null;
    let hi = Math.max(0, opts.findIndex((o) => o.value === sel.value)), shown = opts;
    const draw = () => {
      lst.innerHTML = '';
      shown.forEach((o, i) => { const d = document.createElement('div'); d.className = 'mbx-opt' + (i === hi ? ' hi' : '') + (o.value === sel.value ? ' so' : ''); d.setAttribute('role', 'option'); d.textContent = (o.textContent ?? '').trim() || '—'; if (o.value === sel.value) d.insertAdjacentHTML('beforeend', '<i class="mbx-ck">✓</i>'); d.addEventListener('mousemove', () => { if (hi !== i) { hi = i; lst.querySelectorAll('.mbx-opt').forEach((x, k) => x.classList.toggle('hi', k === i)); } }); d.addEventListener('click', () => pick(o)); lst.appendChild(d); });
      if (!shown.length) lst.innerHTML = '<div class="mbx-none">مفيش نتائج</div>';
    };
    const pick = (o: HTMLOptionElement) => { sel.value = o.value; sel.dispatchEvent(new Event('input', { bubbles: true })); sel.dispatchEvent(new Event('change', { bubbles: true })); this.closePanel(); face.focus(); this.schedule(); };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown') { hi = Math.min(shown.length - 1, hi + 1); draw(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { hi = Math.max(0, hi - 1); draw(); e.preventDefault(); }
      else if (e.key === 'Enter') { if (shown[hi]) pick(shown[hi]); e.preventDefault(); }
      else if (e.key === 'Escape') { this.closePanel(); face.focus(); e.stopPropagation(); }
    };
    p.addEventListener('keydown', key);
    inp?.addEventListener('input', () => { const q = inp.value.trim(); shown = q ? opts.filter((o) => (o.textContent ?? '').includes(q)) : opts; hi = 0; draw(); });
    draw();
    const r = face.getBoundingClientRect();
    p.style.minWidth = Math.max(r.width, 190) + 'px'; p.style.top = r.bottom + 6 + 'px';
    if (getComputedStyle(face).direction === 'rtl') p.style.right = Math.max(8, window.innerWidth - r.right) + 'px'; else p.style.left = Math.max(8, r.left) + 'px';
    document.body.appendChild(p); this.panel = p; this.panelFor = sel;
    const offClick = (e: Event) => { if (!p.contains(e.target as Node) && !face.contains(e.target as Node)) { this.closePanel(); document.removeEventListener('click', offClick, true); window.removeEventListener('resize', onResize); } };
    const onResize = () => { this.closePanel(); window.removeEventListener('resize', onResize); document.removeEventListener('click', offClick, true); };
    document.addEventListener('click', offClick, true); window.addEventListener('resize', onResize);
    (inp ?? p).focus();
  }

  // ───── أيقونة دائرية فوق عنوان كروت الأرقام (عرض بس: attribute على العنوان والرسم من CSS) ─────
  private static readonly ICONS: [RegExp, string][] = [[/ضريب|دمغ|ق\.?م/, '🏷️'], [/مخصوم|خصم|استقطاع/, '📉'], [/دفع|مدفوع|تحصيل|مسدد/, '💰'], [/صافي|متبقي|رصيد/, '⚖️'], [/عميل|عملاء/, '🤝'], [/مورد/, '🚚'], [/مشروع|مشاريع/, '🏗️'], [/موظف|عامل|عمال|حضور|عمالة/, '👷'], [/معدة|معدات/, '🚜'], [/مخزن|صنف|مخزون/, '📦'], [/قيمة|إجمالي|اجمالي|تكلفة|مصروف|إيراد/, '🧾'], [/عدد/, '📄']];
  private cardIcons() {
    document.querySelectorAll<HTMLElement>('.lx .stats-row > .stat-card > .lbl').forEach((l) => {
      if (l.dataset['ic']) return;
      const t = l.textContent ?? '';
      l.dataset['ic'] = UiEnhancer.ICONS.find(([re]) => re.test(t))?.[1] ?? '📊';
    });
  }

  // ───── عدّ الأرقام في كروت الأرقام (عرض بس): أول ظهور للكارت بس، والنص النهائي بيرجع بالظبط زي ما Angular كتبه ─────
  private countUps() {
    if (this.compactMoney() || navigator.webdriver || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    document.querySelectorAll<HTMLElement>('.lx .stat-card .num').forEach((el) => {
      if (el.dataset['cu']) return;
      const node = el.firstChild;
      if (el.childNodes.length !== 1 || node?.nodeType !== Node.TEXT_NODE) return;
      const text = node.nodeValue ?? '';
      const ar = hasAr(text), m = toLatin(text).match(/^(\D*?)(\d[\d,]*)(\.\d+)?(\D*)$/);
      if (!m) return;
      const end = parseFloat((m[2] + (m[3] ?? '')).replace(/,/g, ''));
      if (!end) return; // صفر: غالباً لسه بيحمّل، نستنى القيمة الحقيقية
      el.dataset['cu'] = '1';
      const dec = m[3] ? m[3].length - 1 : 0, group = m[2].includes(','), t0 = performance.now();
      const fmt = (v: number) => { const o = m[1] + v.toLocaleString('en', { minimumFractionDigits: dec, maximumFractionDigits: dec, useGrouping: group }) + m[4]; return ar ? toAr(o) : o; };
      let last = text;
      const step = (now: number) => {
        if (node.nodeValue !== last) return; // Angular كتب قيمة جديدة: نسيبها
        const p = Math.min(1, (now - t0) / 800);
        last = p === 1 ? text : fmt(end * (1 - Math.pow(1 - p, 3)));
        node.nodeValue = last;
        if (p < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }

  // ───── 1) كروت الأرقام المختصرة ─────
  private cards() {
    const on = this.compactMoney();
    document.querySelectorAll<HTMLElement>('.lx .stat-card .num, .lx .stat-card .kpi-main').forEach((el) => {
      if (el.childNodes.length !== 1 || el.firstChild?.nodeType !== Node.TEXT_NODE) return;
      const cur = el.textContent ?? '';
      const cmp = el.dataset['cmp'];
      if (cmp !== undefined && cur === cmp) { if (!on) { el.textContent = el.dataset['full'] ?? cur; delete el.dataset['cmp']; delete el.dataset['full']; el.removeAttribute('title'); } return; }
      if (cmp !== undefined) { delete el.dataset['cmp']; delete el.dataset['full']; el.removeAttribute('title'); } // Angular كتب قيمة جديدة
      if (!on) return;
      const c = compactMoneyText(cur);
      if (c === null || c === cur) return;
      el.dataset['full'] = cur; el.dataset['cmp'] = c; el.title = cur.trim(); el.textContent = c;
    });
  }

  // ───── 2/3) الجداول: ترتيب بالضغط + data-label ─────
  private tables() {
    document.querySelectorAll<HTMLTableElement>('.lx .table-wrap table, .lx table.data-table').forEach((t) => {
      const head = t.tHead; if (!head || head.rows.length !== 1) return;
      const ths = Array.from(head.rows[0].cells);
      if (!ths.length) return;
      // data-label لكل خلية (للموبايل)
      const body = t.tBodies[0];
      if (body) Array.from(body.rows).forEach((tr) => { if (tr.cells.length === ths.length) Array.from(tr.cells).forEach((td, i) => { const l = (ths[i].textContent ?? '').trim(); if (l && td.dataset['label'] !== l) td.dataset['label'] = l; }); });
      if (!this.bound.has(t)) {
        this.bound.add(t);
        head.addEventListener('click', (ev) => this.onHeadClick(t, ev));
      }
      const st = this.state(t); // مرة واحدة للجدول (كان بيتحسب لكل عمود)
      ths.forEach((th, i) => {
        const sortable = this.sortable(th);
        if (sortable && !th.dataset['sortable']) { th.dataset['sortable'] = '1'; th.title = th.title || 'اضغط للترتيب (على الصفوف المعروضة)'; }
        const dir = st && st.col === i ? (st.dir === 1 ? 'asc' : 'desc') : '';
        if ((th.dataset['sort'] ?? '') !== dir) { if (dir) th.dataset['sort'] = dir; else delete th.dataset['sort']; }
      });
      this.applySort(t);
    });
  }
  private sortable(th: HTMLTableCellElement) { return !!(th.textContent ?? '').trim() && !th.querySelector('input,button,select,a') && !th.classList.contains('no-sort'); }
  private key(t: HTMLTableElement) { const all = Array.from(document.querySelectorAll('.lx table')); return `tblSort:${location.pathname}|${t.id || all.indexOf(t)}`; }
  private state(t: HTMLTableElement): { col: number; dir: 1 | -1 } | null {
    const v = this.read(this.key(t)); if (!v) return null;
    try { const o = JSON.parse(v); return typeof o.col === 'number' && (o.dir === 1 || o.dir === -1) ? o : null; } catch { return null; }
  }
  private onHeadClick(t: HTMLTableElement, ev: Event) {
    const th = (ev.target as HTMLElement).closest('th') as HTMLTableCellElement | null;
    if (!th || !this.sortable(th) || !t.tHead) return;
    const col = Array.from(t.tHead.rows[0].cells).indexOf(th);
    const st = this.state(t);
    // ضغطة أولى: تصاعدي، تانية: تنازلي، تالتة: إلغاء الترتيب
    if (!st || st.col !== col) this.write(this.key(t), JSON.stringify({ col, dir: 1 }));
    else if (st.dir === 1) this.write(this.key(t), JSON.stringify({ col, dir: -1 }));
    else this.write(this.key(t), null);
    this.schedule();
  }
  private cellValue(td: HTMLElement): { n: number | null; s: string } {
    const s = (td.innerText ?? td.textContent ?? '').replace(/[‎‏⁦-⁩]/g, '').replace(/\s+/g, ' ').trim();
    const lat = toLatin(s).replace(/[,٬٬]/g, '').replace(/[٫٫]/g, '.');
    if (/^-?\d+(\.\d+)?(\s*[^\d\s]{0,6})?$/.test(lat)) return { n: parseFloat(lat), s };
    const d = lat.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (d) return { n: Date.UTC(+d[3], +d[2] - 1, +d[1]), s };
    const iso = lat.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return { n: Date.UTC(+iso[1], +iso[2] - 1, +iso[3]), s };
    return { n: null, s };
  }
  private applySort(t: HTMLTableElement) {
    const st = this.state(t); const body = t.tBodies[0];
    if (!body || !t.tHead) return;
    const nCols = t.tHead.rows[0].cells.length;
    const rows = Array.from(body.rows).filter((r) => r.cells.length === nCols);
    if (rows.length < 2 || (st && st.col >= nCols)) return;
    // لازم الصفوف متتالية (الإجماليات والصفوف الفاضية خارجها)
    for (let i = 0; i < rows.length - 1; i++) if (rows[i].nextElementSibling !== rows[i + 1]) return;
    // رقم الترتيب الأصلي بيتسجّل أول مرة عشان «إلغاء الترتيب» يرجّع الأصل
    if (!st && t.dataset['sorted'] !== '1') { rows.forEach((r) => delete r.dataset['ord']); return; }
    let next = rows.reduce((m, r) => Math.max(m, Number(r.dataset['ord'] ?? -1)), -1) + 1;
    rows.forEach((r) => { if (r.dataset['ord'] === undefined) r.dataset['ord'] = String(next++); });
    if (!st) {
      const orig = [...rows].sort((a, b) => Number(a.dataset['ord']) - Number(b.dataset['ord']));
      delete t.dataset['sorted'];
      if (orig.every((r, i) => r === rows[i])) { rows.forEach((r) => delete r.dataset['ord']); return; }
      const anc = rows[rows.length - 1].nextSibling;
      orig.forEach((r) => { body.insertBefore(r, anc); delete r.dataset['ord']; });
      return;
    }
    t.dataset['sorted'] = '1';
    const dec = rows.map((r, i) => ({ r, i, v: this.cellValue(r.cells[st.col]) }));
    dec.sort((a, b) => {
      const an = a.v.n, bn = b.v.n;
      let c: number;
      if (an !== null && bn !== null) c = an - bn;
      else if (an !== null) c = -1; else if (bn !== null) c = 1;
      else c = a.v.s.localeCompare(b.v.s, 'ar');
      return c * st.dir || a.i - b.i;
    });
    if (dec.every((x, i) => x.r === rows[i])) return;
    const anchor = rows[rows.length - 1].nextSibling;
    dec.forEach((x) => body.insertBefore(x.r, anchor));
  }

  // ───── 4) حفظ فلاتر التقارير (غير التواريخ) في المتصفح — زرارين اختياريين بس، مفيش تطبيق تلقائي ─────
  private static readonly REPORT_PATH = /^\/(reports\/|client-reports|accounts-reports|hr-reports|supplier-reports)/;
  private filters() {
    const path = location.pathname.replace(/^\/app(?=\/)/, '');
    if (!UiEnhancer.REPORT_PATH.test(path)) return;
    const first = document.querySelector<HTMLElement>('.lx .filters-row select, .lx .filters-row input, .lx .filters select, .lx .filters input, .lx .page select.input, .lx .page input.input');
    const row = first ? (first.closest('.filters-row, .filters') as HTMLElement | null) ?? first.closest('label')?.parentElement ?? first.parentElement : null;
    if (!row || row.dataset['fsave'] === path) return;
    row.dataset['fsave'] = path;
    row.querySelectorAll('.fsave-box').forEach((x) => x.remove());
    const key = `rptFilter:${path}`;
    const fields = () => Array.from(row.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')).filter((e) => !(e instanceof HTMLInputElement && ['date', 'month', 'week', 'checkbox', 'radio', 'button', 'submit', 'file'].includes(e.type)) && (e.id || e.name) && !e.closest('.fsave-box'));
    const box = document.createElement('span'); box.className = 'fsave-box';
    const mk = (id: string, label: string, title: string, fn: () => void) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-outline btn-sm'; b.id = id; b.textContent = label; b.title = title; b.addEventListener('click', fn); box.appendChild(b); return b; };
    mk('fSave', '💾 حفظ الفلتر', 'يحفظ الفلاتر الحالية (غير التواريخ) في المتصفح ده', () => {
      const o: Record<string, string> = {}; fields().forEach((e) => { o[e.id || e.name] = e.value; });
      this.write(key, JSON.stringify(o)); load.disabled = false; load.title = 'تطبيق الفلتر المحفوظ';
    });
    const load = mk('fLoad', '↩ المحفوظ', 'تطبيق الفلتر المحفوظ', () => {
      let o: Record<string, string> = {}; try { o = JSON.parse(this.read(key) ?? '{}'); } catch { /* */ }
      fields().forEach((e) => { const v = o[e.id || e.name]; if (v !== undefined && e.value !== v) { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); } });
    });
    load.disabled = !this.read(key);
    row.appendChild(box);
  }
}
