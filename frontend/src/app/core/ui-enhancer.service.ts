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
  private sliders() {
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
  private run() { this.cards(); this.tables(); this.filters(); this.countUps(); this.cardIcons(); }

  // ───── أيقونة دائرية فوق عنوان كروت الأرقام (عرض بس: attribute على العنوان والرسم من CSS) ─────
  private static readonly ICONS: [RegExp, string][] = [[/ضريب|دمغ|ق\.?م/, '🏷️'], [/مخصوم|خصم|استقطاع/, '➖'], [/دفع|مدفوع|تحصيل|مسدد/, '💰'], [/صافي|متبقي|رصيد/, '⚖️'], [/عميل|عملاء/, '🤝'], [/مورد/, '🚚'], [/مشروع|مشاريع/, '🏗️'], [/موظف|عامل|عمال|حضور|عمالة/, '👷'], [/معدة|معدات/, '🚜'], [/مخزن|صنف|مخزون/, '📦'], [/قيمة|إجمالي|اجمالي|تكلفة|مصروف|إيراد/, '🧾'], [/عدد/, '📄']];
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
      const m = text.match(/^(\D*?)(\d[\d,]*)(\.\d+)?(\D*)$/);
      if (!m) return;
      const end = parseFloat((m[2] + (m[3] ?? '')).replace(/,/g, ''));
      if (!end) return; // صفر: غالباً لسه بيحمّل، نستنى القيمة الحقيقية
      el.dataset['cu'] = '1';
      const dec = m[3] ? m[3].length - 1 : 0, group = m[2].includes(','), t0 = performance.now();
      const fmt = (v: number) => m[1] + v.toLocaleString('en', { minimumFractionDigits: dec, maximumFractionDigits: dec, useGrouping: group }) + m[4];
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
